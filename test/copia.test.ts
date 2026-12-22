// Cópia pronta do torneio (Durable Object do direto): as leituras públicas não vão à D1 enquanto
// nada muda; cada escrita pelo admin deita-a fora e muda a versão; a pré-visualização lê sempre a D1;
// o direto diz a versão a quem liga (para todos pedirem o mesmo /api/torneio?v=…).
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { darPerfil, escrever, pedirComCopia, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const MESA = { email: 'mesa@exemplo.pt' };
const limpar = () => caches.default.delete('https://aradafutsalcup.pt/api/torneio');
const golos = async (ref: string) => {
  await limpar();
  const d = (await (await pedirComCopia('/api/torneio')).json()) as { jogos: { ref: string; golos: [number, number] | null }[] };
  return d.jogos.find((j) => j.ref === ref)!.golos;
};

describe('Cópia pronta do torneio', () => {
  let jogo: { id: number; casa_id: number };
  beforeEach(async () => {
    await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    esquecerFase();
    simularAccess();
    await darPerfil('admin@exemplo.pt', 'admin');
    await darPerfil('mesa@exemplo.pt', 'mesa');
    jogo = (await env.DB.prepare("SELECT id, casa_id FROM jogos WHERE ref = 'G01'").first<{ id: number; casa_id: number }>())!;
    await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(jogo.id).run();
  });

  it('sem escritas pelo admin, serve a cópia (uma escrita direta na D1 não aparece)', async () => {
    expect(await golos('G01')).toEqual([0, 0]);
    await env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, criado_em, criado_por) VALUES (?1, 'golo-sem-marcador', ?2, 'x', 'mesa')").bind(jogo.id, jogo.casa_id).run();
    expect(await golos('G01')).toEqual([0, 0]);
  });

  it('uma escrita pelo admin deita a cópia fora: a leitura seguinte já a inclui', async () => {
    expect(await golos('G01')).toEqual([0, 0]);
    const r = await escrever('/api/admin/eventos', { chave: crypto.randomUUID(), jogo_id: jogo.id, tipo: 'golo-sem-marcador', equipa_id: jogo.casa_id, jogador_id: null, minuto: 2 }, MESA);
    expect(r.status).toBe(201);
    expect(await golos('G01')).toEqual([1, 0]);
  });

  it('a pré-visualização lê sempre a D1', async () => {
    expect(await golos('G01')).toEqual([0, 0]);
    await env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, criado_em, criado_por) VALUES (?1, 'golo-sem-marcador', ?2, 'x', 'mesa')").bind(jogo.id, jogo.casa_id).run();
    const cookie = ((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, { chave: null })).headers.get('Set-Cookie') ?? '').split(';')[0];
    const d = (await (await pedirComCopia('/api/torneio', { headers: { Cookie: cookie } })).json()) as { jogos: { ref: string; golos: [number, number] }[] };
    expect(d.jogos.find((j) => j.ref === 'G01')!.golos).toEqual([1, 0]);
  });

  it('o direto diz a versão a quem liga; uma escrita muda-a e avisa com a nova', async () => {
    const ws = (await pedirComCopia('/api/aovivo', { headers: { Upgrade: 'websocket' } })).webSocket!;
    ws.accept();
    const mensagens: { tipo: string; v?: number }[] = [];
    ws.addEventListener('message', (e) => mensagens.push(JSON.parse(e.data as string)));
    for (let i = 0; i < 50 && !mensagens.length; i++) await new Promise((r) => setTimeout(r, 10));
    expect(mensagens[0]).toMatchObject({ tipo: 'ola', v: expect.any(Number) });
    const v0 = mensagens[0].v!;
    await escrever('/api/admin/eventos', { chave: crypto.randomUUID(), jogo_id: jogo.id, tipo: 'golo-sem-marcador', equipa_id: jogo.casa_id, jogador_id: null, minuto: 2 }, MESA);
    for (let i = 0; i < 50 && mensagens.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
    expect(mensagens[1]).toMatchObject({ tipo: 'mudou' });
    expect(mensagens[1].v!).toBeGreaterThan(v0);
    ws.close();
  });

  it('a cópia tem tudo o que as páginas de jogo e de jogador precisam (cronologia e fichas iguais às da D1)', async () => {
    await escrever('/api/admin/eventos', { chave: crypto.randomUUID(), jogo_id: jogo.id, tipo: 'golo-sem-marcador', equipa_id: jogo.casa_id, jogador_id: null, minuto: 7 }, MESA);
    const c = (await (await pedirComCopia('/api/jogo/g01')).json()) as { cronologia: { tipo: string; minuto: number }[]; fichas: unknown[] };
    expect(c.cronologia).toEqual([expect.objectContaining({ tipo: 'golo-sem-marcador', minuto: 7, equipa: jogo.casa_id })]);
    expect(c.fichas).toEqual([]);
  });
});
