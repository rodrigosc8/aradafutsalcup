// Taça do Bar — registo do dia (só o administrador): soma por equipa, limites (0 a 1000), equipas
// reais e uma vez cada, idempotência (o mesmo lote e a mesma Idempotency-Key), anulação do lote
// inteiro (uma só vez) e totais públicos certos depois de cada passo.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { contar, darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const lote = () => crypto.randomUUID().replaceAll('-', '').slice(0, 24);
let equipas: { id: number }[];
const dia = (corpo: unknown, o: { email?: string; chave?: string } = {}) => escrever('/api/admin/cervejas/dia', corpo, { email: o.email ?? 'admin@exemplo.pt', ...(o.chave ? { chave: o.chave } : {}) });
const total = async (equipa: number) =>
  (await env.DB.prepare('SELECT coalesce(sum(quantidade), 0) AS s FROM cervejas WHERE equipa_id = ?1').bind(equipa).first<{ s: number }>())!.s;
const tacaPublica = async () => {
  await caches.default.delete('https://aradafutsalcup.pt/api/torneio');
  return ((await (await pedir('/api/torneio')).json()) as { taca: { equipa: number; pontos: number }[] }).taca;
};

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
  esquecerFase();
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('bar@exemplo.pt', 'bar');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  equipas = (await env.DB.prepare('SELECT id FROM equipas WHERE teste = 0 ORDER BY id').all<{ id: number }>()).results;
});
afterEach(() => vi.restoreAllMocks());

describe('Taça do Bar: registo do dia', () => {
  it('soma ao total de cada equipa (os zeros não contam) e aparece no público', async () => {
    const [a, b, c] = equipas;
    const l = lote();
    const r = await dia({ lote: l, linhas: [{ equipa_id: a.id, quantidade: 23 }, { equipa_id: b.id, quantidade: 41 }, { equipa_id: c.id, quantidade: 0 }] });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ registado: true, linhas: 2, total: 64 });
    expect([await total(a.id), await total(b.id), await total(c.id)]).toEqual([23, 41, 0]);
    // Outro dia soma por cima.
    expect((await dia({ lote: lote(), linhas: [{ equipa_id: a.id, quantidade: 7 }] })).status).toBe(201);
    expect(await total(a.id)).toBe(30);
    const taca = await tacaPublica();
    expect(taca.find((x) => x.equipa === a.id)!.pontos).toBe(30);
    expect(taca.find((x) => x.equipa === b.id)!.pontos).toBe(41);
    // Na auditoria fica o resumo do lote.
    const aud = await env.DB.prepare("SELECT acao, depois FROM auditoria WHERE acao = 'cerveja/dia' ORDER BY id").all<{ depois: string }>();
    expect(aud.results).toHaveLength(2);
    expect(JSON.parse(aud.results[0].depois).linhas).toEqual([{ equipa_id: a.id, quantidade: 23 }, { equipa_id: b.id, quantidade: 41 }]);
  });

  it('limites: 0 a 1000 por equipa, inteiros, pelo menos uma quantidade, cada equipa uma vez, só equipas reais', async () => {
    const a = equipas[0].id;
    for (const linhas of [
      [{ equipa_id: a, quantidade: 1001 }],
      [{ equipa_id: a, quantidade: -1 }],
      [{ equipa_id: a, quantidade: 2.5 }],
      [],
    ]) expect((await dia({ lote: lote(), linhas })).status, JSON.stringify(linhas)).toBe(400);
    expect((await dia({ lote: lote(), linhas: [{ equipa_id: a, quantidade: 0 }] })).status).toBe(400);
    expect((await dia({ lote: lote(), linhas: [{ equipa_id: a, quantidade: 1 }, { equipa_id: a, quantidade: 2 }] })).status).toBe(400);
    expect((await dia({ lote: lote(), linhas: [{ equipa_id: 999999, quantidade: 1 }] })).status).toBe(404);
    expect((await dia({ lote: lote(), linhas: [{ equipa_id: a, quantidade: 1000 }] })).status).toBe(201);
    expect(await total(a)).toBe(1000);
  });

  it('só o administrador: o bar e a mesa não', async () => {
    expect((await dia({ lote: lote(), linhas: [{ equipa_id: equipas[0].id, quantidade: 5 }] }, { email: 'bar@exemplo.pt' })).status).toBe(403);
    expect((await dia({ lote: lote(), linhas: [{ equipa_id: equipas[0].id, quantidade: 5 }] }, { email: 'mesa@exemplo.pt' })).status).toBe(403);
    expect(await total(equipas[0].id)).toBe(0);
  });

  it('idempotência: o mesmo lote (outra Idempotency-Key) e a mesma Idempotency-Key não somam duas vezes', async () => {
    const a = equipas[0].id;
    const l = lote();
    const corpo = { lote: l, linhas: [{ equipa_id: a, quantidade: 12 }] };
    const k = crypto.randomUUID().replaceAll('-', '');
    expect((await dia(corpo, { chave: k })).status).toBe(201);
    const repetida = await dia(corpo, { chave: k });
    expect(repetida.headers.get('Idempotent-Replayed')).toBeTruthy();
    const outraChave = await dia(corpo);
    expect(outraChave.status).toBe(200);
    expect(await outraChave.json()).toMatchObject({ repetido: true });
    expect(await total(a)).toBe(12);
  });

  it('anular um registo do dia tira-o do total (todas as equipas), uma só vez; o resto fica', async () => {
    const [a, b] = equipas;
    const l1 = lote();
    const l2 = lote();
    await dia({ lote: l1, linhas: [{ equipa_id: a.id, quantidade: 10 }, { equipa_id: b.id, quantidade: 4 }] });
    await dia({ lote: l2, linhas: [{ equipa_id: a.id, quantidade: 3 }] });
    const antes = await contar('cervejas');
    const r = await dia({ anula_lote: l1 });
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ anulado: l1, linhas: 2 });
    // Só acrescenta (as linhas originais ficam, com as anulações ao lado).
    expect(await contar('cervejas')).toBe(antes + 2);
    expect([await total(a.id), await total(b.id)]).toEqual([3, 0]);
    expect((await dia({ anula_lote: l1 })).status).toBe(409);
    expect((await dia({ anula_lote: lote() })).status).toBe(404);
    const taca = await tacaPublica();
    expect(taca.find((x) => x.equipa === a.id)!.pontos).toBe(3);
    // O painel mostra os registos do dia, com o anulado marcado.
    const p = (await (await pedir('/api/admin/bar', { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email: 'admin@exemplo.pt' }) } })).json()) as {
      lotes: { lote: string; anulado: boolean; linhas: { equipa: number; quantidade: number }[] }[];
    };
    expect(p.lotes.find((x) => x.lote === l1)).toMatchObject({ anulado: true });
    expect(p.lotes.find((x) => x.lote === l2)).toMatchObject({ anulado: false, linhas: [{ equipa: a.id, quantidade: 3 }] });
  });
});
