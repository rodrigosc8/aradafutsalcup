// Bar e Taça da Cerveja: só 'bar' e 'admin' registam; até 20 por pedido; limite de volume por conta;
// desfazer pela chave (também sem resposta); anulação única; idempotência; dados de teste à parte;
// no público só os totais por equipa (nunca a hora nem cada venda).
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { lerTorneio } from '../worker/torneio';
import { MAX_CERVEJAS_5_MIN } from '../worker/registos';
import { contar, darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const BAR = { email: 'bar@exemplo.pt' };
const MESA = { email: 'mesa@exemplo.pt' };
const chave = () => crypto.randomUUID().replaceAll('-', '');
let equipas: { id: number; nome: string }[];

const cerveja = (equipa_id: number, quantidade: number, o: { chave?: string; email?: string } = {}) =>
  escrever('/api/admin/cervejas', { equipa_id, quantidade, ...(o.chave ? { chave: o.chave } : {}) }, { email: o.email ?? BAR.email });
const soma = async (teste = 0) =>
  (await env.DB.prepare('SELECT coalesce(sum(quantidade), 0) AS s FROM cervejas WHERE teste = ?1').bind(teste).first<{ s: number }>())!.s;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await darPerfil('bar@exemplo.pt', 'bar');
  equipas = (await env.DB.prepare('SELECT id, nome FROM equipas WHERE teste = 0 ORDER BY id').all<{ id: number; nome: string }>()).results;
});
afterEach(() => vi.restoreAllMocks());

describe('Bar: registar cervejas', () => {
  it("só 'bar' e 'admin' registam e veem o ecrã do bar; a mesa não", async () => {
    expect((await cerveja(equipas[0].id, 3)).status).toBe(201);
    expect((await cerveja(equipas[0].id, 2, { email: 'admin@exemplo.pt' })).status).toBe(201);
    expect((await cerveja(equipas[0].id, 1, MESA)).status).toBe(403);
    expect(await soma()).toBe(5);
    const ver = async (email: string) => pedir('/api/admin/bar', { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email }) } });
    expect((await ver(BAR.email)).status).toBe(200);
    expect((await ver('admin@exemplo.pt')).status).toBe(200);
    expect((await ver(MESA.email)).status).toBe(403);
    const painel = (await (await ver(BAR.email)).json()) as {
      equipas: { id: number; total: number; teste: boolean }[];
      historico: { equipa: number; quantidade: number; anulado: boolean }[];
    };
    expect(painel.equipas).toHaveLength(13);
    expect(painel.equipas.find((e) => e.id === equipas[0].id)!.total).toBe(5);
    expect(painel.historico.map((h) => h.quantidade)).toEqual([2, 3]);
  });

  it('quantidade fora dos limites (1 a 20 por pedido) é recusada', async () => {
    for (const q of [0, -3, 21, 100, 2.5]) expect((await cerveja(equipas[0].id, q)).status, String(q)).toBe(400);
    expect((await cerveja(equipas[0].id, 20)).status).toBe(201);
    expect(await soma()).toBe(20);
  });

  it(`no máximo ${MAX_CERVEJAS_5_MIN} cervejas por conta em 5 minutos (um toque preso não estraga a classificação)`, async () => {
    for (let i = 0; i < MAX_CERVEJAS_5_MIN / 15; i++) expect((await cerveja(equipas[i % 13].id, 15)).status).toBe(201);
    const r = await cerveja(equipas[0].id, 1);
    expect(r.status).toBe(409);
    expect(((await r.json()) as { erro: string }).erro).toMatch(/Demasiadas cervejas seguidas/);
    // As outras contas não são afetadas.
    expect((await cerveja(equipas[0].id, 1, { email: 'admin@exemplo.pt' })).status).toBe(201);
    expect(await soma()).toBe(MAX_CERVEJAS_5_MIN + 1);
  });

  it('cada registo só se anula uma vez (pelo id ou pela chave); uma anulação não se anula', async () => {
    const k = chave();
    expect((await cerveja(equipas[1].id, 3, { chave: k })).status).toBe(201);
    expect((await escrever('/api/admin/cervejas', { anula_chave: k }, BAR)).status).toBe(201);
    expect((await escrever('/api/admin/cervejas', { anula_chave: k }, BAR)).status).toBe(409);
    const original = (await env.DB.prepare('SELECT id FROM cervejas WHERE chave = ?1').bind(k).first<{ id: number }>())!.id;
    expect((await escrever('/api/admin/cervejas', { anula: original }, BAR)).status).toBe(409);
    const anulacao = (await env.DB.prepare('SELECT id FROM cervejas WHERE anula_id = ?1').bind(original).first<{ id: number }>())!.id;
    expect((await escrever('/api/admin/cervejas', { anula: anulacao }, BAR)).status).toBe(409);
    expect((await escrever('/api/admin/cervejas', { anula_chave: chave() }, BAR)).status).toBe(404);
    expect(await soma()).toBe(0);
  });

  it('idempotência: a mesma Idempotency-Key ou a mesma chave não contam duas vezes', async () => {
    const k = chave();
    expect((await escrever('/api/admin/cervejas', { equipa_id: equipas[2].id, quantidade: 4, chave: k }, { ...BAR, chave: 'pedido-bar-0000001' })).status).toBe(201);
    const outra = await escrever('/api/admin/cervejas', { equipa_id: equipas[2].id, quantidade: 4, chave: k }, { ...BAR, chave: 'pedido-bar-0000001' });
    expect(outra.headers.get('Idempotent-Replayed')).toBe('true');
    // Outro pedido com a mesma chave do registo (ex.: a fila repetiu com outra Idempotency-Key): também não conta.
    const repetido = await cerveja(equipas[2].id, 4, { chave: k });
    expect(repetido.status).toBe(200);
    expect(await repetido.json()).toMatchObject({ repetido: true });
    expect(await contar('cervejas')).toBe(1);
    expect(await soma()).toBe(4);
  });

  it('dados de teste à parte: cervejas das equipas de teste ficam marcadas e o público não as vê', async () => {
    expect((await escrever('/api/admin/teste/carregar', {})).status).toBe(200);
    const deTeste = (await env.DB.prepare('SELECT id FROM equipas WHERE teste = 1 LIMIT 1').first<{ id: number }>())!.id;
    expect((await cerveja(deTeste, 7)).status).toBe(201);
    expect((await cerveja(equipas[0].id, 2)).status).toBe(201);
    expect(await soma(1)).toBe(7);
    expect(await soma(0)).toBe(2);
    const publico = await lerTorneio(env, false);
    expect(publico.taca.find((l) => l.equipa === deTeste)).toBeUndefined();
    expect(publico.taca.find((l) => l.equipa === equipas[0].id)!.pontos).toBe(2);
    const comTeste = await lerTorneio(env, true);
    expect(comTeste.taca.find((l) => l.equipa === deTeste)!.pontos).toBe(7);
    // Apagar os dados de teste leva as cervejas de teste; as reais ficam.
    expect((await escrever('/api/admin/teste/apagar', {})).status).toBe(200);
    expect(await soma(1)).toBe(0);
    expect(await soma(0)).toBe(2);
  });
});

describe('Taça da Cerveja no público', () => {
  it('só totais por equipa, ordenados; anulações descontam; antes do torneio não aparece', async () => {
    const antes = (await (await pedir(`/api/torneio?v=${Date.now()}`)).json()) as Record<string, unknown>;
    expect(antes.taca).toBeUndefined();

    await cerveja(equipas[3].id, 5);
    await cerveja(equipas[5].id, 2);
    const k = chave();
    await cerveja(equipas[5].id, 9, { chave: k });
    await escrever('/api/admin/cervejas', { anula_chave: k }, BAR);
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    esquecerFase();
    const t = (await (await pedir(`/api/torneio?v=${Date.now()}`)).json()) as { taca: Record<string, unknown>[] };
    expect(t.taca).toHaveLength(13);
    expect(t.taca.slice(0, 2)).toEqual([
      { equipa: equipas[3].id, pontos: 5 },
      { equipa: equipas[5].id, pontos: 2 },
    ]);
    // Nunca a hora nem cada venda: só equipa e pontos.
    for (const l of t.taca) expect(Object.keys(l).sort()).toEqual(['equipa', 'pontos']);
    expect(JSON.stringify(t)).not.toMatch(/criado_em|criado_por|quantidade/);
  });
});
