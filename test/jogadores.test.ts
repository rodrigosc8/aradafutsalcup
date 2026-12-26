// Páginas dos jogadores (/jogadores/<id>) e /api/jogador/<id>: 404 para ids que não existem ou mal
// feitos, jogadores de teste nunca públicos (só na pré-visualização), só o nome curto nas meta, e as
// contas a bater com os acontecimentos (anulações fora; 2.º amarelo conta como amarelo).
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { totaisJogador, type DadosJogador } from '../worker/jogador-dados';
import { darPerfil, escrever, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

async function mudarFase(fase: string) {
  await env.DB.prepare("UPDATE config SET valor = ?1 WHERE chave = 'fase'").bind(fase).run();
  esquecerFase();
}
const titulo = (h: string) => /<title>([^<]*)/.exec(h)?.[1];

async function limparCache(...ids: number[]) {
  for (const id of ids) for (const c of [`/jogadores/${id}`, `/api/jogador/${id}`]) await caches.default.delete(`https://aradafutsalcup.pt${c}`);
  await caches.default.delete('https://aradafutsalcup.pt/api/torneio');
}

/** Um jogador real (criado aqui) na equipa da casa do primeiro jogo real. */
async function umJogador() {
  const g = (await env.DB.prepare("SELECT id, casa_id FROM jogos WHERE teste = 0 AND casa_id IS NOT NULL ORDER BY inicio LIMIT 1").first<{ id: number; casa_id: number }>())!;
  const nome = 'Joana Exemplo Completo da Silva';
  const j = (await env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, nome_curto, numero) VALUES ('JX1', ?1, ?2, 'Joana Silva', 10) RETURNING id")
    .bind(g.casa_id, nome)
    .first<{ id: number }>())!;
  const e = (await env.DB.prepare('SELECT nome FROM equipas WHERE id = ?1').bind(g.casa_id).first<{ nome: string }>())!;
  return { id: j.id, nome, nome_curto: 'Joana Silva', equipa: g.casa_id, equipaNome: e.nome, jogo: g.id };
}

describe('Rota /jogadores/<id>', () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
    simularAccess();
    await darPerfil('admin@exemplo.pt', 'admin');
    await mudarFase('torneio');
  });

  it('jogador que existe: 200, noindex, título com o nome curto e a equipa (nunca o nome completo)', async () => {
    const p = await umJogador();
    await limparCache(p.id);
    const r = await pedir(`/jogadores/${p.id}`);
    expect(r.status).toBe(200);
    const h = await r.text();
    expect(h).toMatch(/<meta name="robots" content="noindex/);
    const t = titulo(h)!;
    expect(t).toContain(p.equipaNome);
    if (p.nome_curto && p.nome_curto !== p.nome) {
      expect(t).toContain(p.nome_curto);
      expect(h).not.toContain(p.nome);
    }
  });

  it('ids que não existem e endereços mal feitos: 404 (página e API)', async () => {
    for (const c of ['/jogadores/999999', '/jogadores/0', '/jogadores/01', '/jogadores/abc', '/jogadores/modelo', '/jogadores/1/x', '/jogadores/-1']) {
      expect((await pedir(c)).status, c).toBe(404);
    }
    for (const c of ['/api/jogador/999999', '/api/jogador/abc', '/api/jogador/0']) expect((await pedir(c)).status, c).toBe(404);
  });

  it('antes do sorteio: 404 na API e sem página', async () => {
    const p = await umJogador();
    await mudarFase('pre-sorteio');
    await limparCache(p.id);
    expect((await pedir(`/api/jogador/${p.id}`)).status).toBe(404);
    expect((await pedir(`/jogadores/${p.id}`, { redirect: 'manual' })).status).not.toBe(200);
  });

  it('jogador de teste: nunca público; só na pré-visualização', async () => {
    expect((await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' })).status).toBe(200);
    const t = (await env.DB.prepare('SELECT id FROM jogadores WHERE teste = 1 LIMIT 1').first<{ id: number }>())!;
    await limparCache(t.id);
    expect((await pedir(`/jogadores/${t.id}`)).status).toBe(404);
    expect((await pedir(`/api/jogador/${t.id}`)).status).toBe(404);
    const cookie = ((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, { chave: null })).headers.get('Set-Cookie') ?? '').split(';')[0];
    expect((await pedir(`/jogadores/${t.id}`, { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await pedir(`/api/jogador/${t.id}`, { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await escrever('/api/admin/teste/apagar', {})).status).toBe(200);
  });

  it('contas a bater com os acontecimentos: fichas, golos com minuto, cartões, anulações e suspensão', async () => {
    const p = await umJogador();
    const ev = (tipo: string, minuto: number, segundo = 0) =>
      env.DB.prepare(
        "INSERT INTO eventos (jogo_id, tipo, equipa_id, jogador_id, minuto, segundo_amarelo, criado_em, criado_por) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'x', 'mesa') RETURNING id",
      )
        .bind(p.jogo, tipo, p.equipa, p.id, minuto, segundo)
        .first<{ id: number }>();
    await limparCache(p.id);
    let d = (await (await pedir(`/api/jogador/${p.id}`)).json()) as DadosJogador;
    expect(d).toMatchObject({ jogador: p.id, fichasEquipa: 0, jogos: [], acontecimentos: [], suspenso: 0 });

    await env.DB.prepare("INSERT INTO fichas (jogo_id, equipa_id, jogador_id, numero, criado_em, criado_por) VALUES (?1, ?2, ?3, 7, 'x', 'mesa')")
      .bind(p.jogo, p.equipa, p.id)
      .run();
    await ev('golo', 3);
    await ev('golo', 12);
    const anulado = await ev('golo', 14);
    await env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, criado_em, criado_por, anula_id) VALUES (?1, 'anulacao', 'x', 'mesa', ?2)").bind(p.jogo, anulado!.id).run();
    await ev('amarelo', 20);
    await ev('vermelho', 30, 1);
    await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(p.jogo).run();
    await limparCache(p.id);

    d = (await (await pedir(`/api/jogador/${p.id}`)).json()) as DadosJogador;
    expect(d.jogos).toEqual([{ jogo: p.jogo, numero: 7 }]);
    expect(d.fichasEquipa).toBe(1);
    expect(d.acontecimentos.map((a) => [a.tipo, a.minuto])).toEqual([
      ['golo', 3],
      ['golo', 12],
      ['amarelo', 20],
      ['vermelho', 30],
    ]);
    // Os totais da página são os do /api/torneio (a mesma regra).
    const t = (await (await pedir('/api/torneio')).json()) as { jogadores: { id: number; golos: number; amarelos: number; vermelhos: number }[] };
    const doTorneio = t.jogadores.find((x) => x.id === p.id)!;
    expect(totaisJogador(d)).toEqual({ jogos: 1, golos: doTorneio.golos, amarelos: doTorneio.amarelos, vermelhos: doTorneio.vermelhos, brancos: 0 });
    expect(totaisJogador(d)).toMatchObject({ golos: 2, amarelos: 2, vermelhos: 0 });
    // Expulso por 2.º amarelo: 1 jogo de suspensão, se a equipa ainda tiver um jogo por jogar (o /api/torneio diz o mesmo).
    const proximo = await env.DB.prepare("SELECT count(*) AS n FROM jogos WHERE (casa_id = ?1 OR fora_id = ?1) AND estado = 'agendado' AND teste = 0")
      .bind(p.equipa)
      .first<{ n: number }>();
    expect(d.suspenso).toBe(proximo!.n > 0 ? 1 : 0);
    expect((doTorneio as { suspenso?: number }).suspenso ?? 0).toBe(d.suspenso);
  });

  it('jogos sem ficha com golo ou cartão também contam (com semFicha); só ficha sem golos também', async () => {
    const p = await umJogador();
    const outro = (await env.DB.prepare('SELECT id FROM jogos WHERE (casa_id = ?1 OR fora_id = ?1) AND teste = 0 AND id <> ?2 ORDER BY inicio LIMIT 1')
      .bind(p.equipa, p.jogo)
      .first<{ id: number }>())!;
    // Ficha no 1.º jogo, sem golos; golo no outro jogo, sem ficha (antes do check-in).
    await env.DB.prepare("INSERT INTO fichas (jogo_id, equipa_id, jogador_id, numero, criado_em, criado_por) VALUES (?1, ?2, ?3, 9, 'x', 'mesa')")
      .bind(p.jogo, p.equipa, p.id)
      .run();
    await env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, jogador_id, minuto, criado_em, criado_por) VALUES (?1, 'golo', ?2, ?3, 5, 'x', 'mesa')")
      .bind(outro.id, p.equipa, p.id)
      .run();
    await limparCache(p.id);
    const d = (await (await pedir(`/api/jogador/${p.id}`)).json()) as DadosJogador;
    expect(d.jogos).toEqual([
      { jogo: p.jogo, numero: 9 },
      { jogo: outro.id, numero: null, semFicha: true },
    ]);
    expect(totaisJogador(d)).toMatchObject({ jogos: 2, golos: 1 });
  });

  it('não expõe o nome completo, posição de outra pessoa nem dados da receção', async () => {
    const p = await umJogador();
    await limparCache(p.id);
    const corpo = await (await pedir(`/api/jogador/${p.id}`)).text();
    expect(Object.keys(JSON.parse(corpo)).sort()).toEqual(['acontecimentos', 'fichasEquipa', 'jogador', 'jogos', 'posicao', 'suspenso']);
    expect(corpo).not.toContain(p.nome);
  });
});
