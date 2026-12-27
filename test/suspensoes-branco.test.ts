// 26/12. Suspensão por expulsão (art. 8): 2.º amarelo = 1 jogo; vermelho direto = os 2 jogos seguintes
// da equipa. A etiqueta pública ("Suspenso · 2 jogos") conta os que faltam e desaparece no fim (ou se a
// equipa não tiver mais jogos); a receção e a mesa avisam em todos os jogos da suspensão.
// Cartão branco (fair-play, migração 0016): mesa durante o jogo, admin também depois de terminado; não
// conta para nada e no site só aparece no perfil do jogador.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { suspensoes, jogosEmFalta, textoSuspenso } from '../worker/suspensoes';
import { totaisJogador, type DadosJogador } from '../worker/jogador-dados';
import { darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const MESA = { email: 'mesa@exemplo.pt' };
const ADMIN = { email: 'admin@exemplo.pt' };
const RECECAO = { email: 'rececao@exemplo.pt' };

/** A equipa (casa do G01), os seus jogos por ordem e dois jogadores dela. */
let equipa: number;
let jogos: { id: number; ref: string }[];
let jogador: number;
let outro: number;

const terminar = (id: number) => env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(id).run();
const expulsar = (jogo: number, quem: number, segundoAmarelo: boolean) =>
  env.DB.prepare(
    "INSERT INTO eventos (jogo_id, tipo, equipa_id, jogador_id, minuto, criado_em, criado_por, segundo_amarelo) VALUES (?1, 'vermelho', ?2, ?3, 12, 'x', 'mesa', ?4)",
  )
    .bind(jogo, equipa, quem, segundoAmarelo ? 1 : 0)
    .run();
/** Sem a cache das respostas públicas (cada leitura vê o estado da D1). */
async function semCache() {
  for (const c of ['/api/torneio', `/api/jogador/${jogador}`, `/api/jogador/${outro}`]) await caches.default.delete(`https://aradafutsalcup.pt${c}`);
}
const lerJogador = async () => {
  await semCache();
  return (await (await pedir(`/api/jogador/${jogador}`)).json()) as DadosJogador;
};
const publico = async () =>
  (await semCache(), await (await pedir('/api/torneio')).json()) as {
    jogadores: { id: number; suspenso?: number; amarelos: number; vermelhos: number }[];
    jogos: { id: number; cartoes?: [number, number] }[];
    grupos: { linhas: { equipa: number; fairPlay: number }[] }[];
  };
const etiqueta = async (id = jogador) => (await publico()).jogadores.find((p) => p.id === id)!.suspenso ?? 0;
const rececao = async (jogo: number) =>
  (await (await pedir(`/api/admin/rececao?jogo=${jogo}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(RECECAO) } })).json()) as {
    suspensos: number[];
    suspensoes: { jogador: number; expulsoEm: string | null; total: number }[];
  };
const mesa = async (jogo: number) =>
  (await (await pedir(`/api/admin/mesa?jogo=${jogo}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(MESA) } })).json()) as {
    suspensos: number[];
    eventos: { tipo: string; jogador: number | null }[];
  };

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await darPerfil('rececao@exemplo.pt', 'rececao');
  await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
  esquecerFase();
  equipa = (await env.DB.prepare("SELECT casa_id AS e FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ e: number }>())!.e;
  jogos = (
    await env.DB.prepare('SELECT id, ref FROM jogos WHERE (casa_id = ?1 OR fora_id = ?1) AND teste = 0 ORDER BY inicio, id').bind(equipa).all<{ id: number; ref: string }>()
  ).results;
  await env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES ('SX1', ?1, 'Expulso Exemplo', 4), ('SX2', ?1, 'Colega Exemplo', 5)").bind(equipa).run();
  const ids = (await env.DB.prepare("SELECT id FROM jogadores WHERE ref IN ('SX1', 'SX2') ORDER BY ref").all<{ id: number }>()).results;
  [jogador, outro] = ids.map((x) => x.id);
});

describe('Suspensão por expulsão (art. 8)', () => {
  it('a equipa tem jogos suficientes para os testes', () => {
    expect(jogos.length).toBeGreaterThanOrEqual(3);
  });

  it('2.º amarelo: suspenso no jogo seguinte da equipa (1 jogo), e a etiqueta desaparece quando esse termina', async () => {
    const [j1, j2, j3] = jogos;
    await expulsar(j1.id, jogador, true);
    await terminar(j1.id);
    expect(await etiqueta()).toBe(1);
    expect(await etiqueta(outro)).toBe(0);
    const r2 = await rececao(j2.id);
    expect(r2.suspensos).toEqual([jogador]);
    expect(r2.suspensoes).toEqual([{ jogador, expulsoEm: j1.ref, total: 1 }]);
    expect((await mesa(j2.id)).suspensos).toEqual([jogador]);
    expect((await rececao(j3.id)).suspensos).toEqual([]);
    await terminar(j2.id);
    expect(await etiqueta()).toBe(0);
  });

  it('vermelho direto: suspenso nos 2 jogos seguintes; a contagem desce (2, 1) até desaparecer', async () => {
    const [j1, j2, j3, j4] = jogos;
    await expulsar(j1.id, jogador, false);
    // Ainda durante o jogo da expulsão: já conta.
    expect(await etiqueta()).toBe(2);
    await terminar(j1.id);
    expect(await etiqueta()).toBe(2);
    // O aviso aparece na receção (e na mesa) em todos os jogos da suspensão, e só nesses.
    for (const j of [j2, j3]) {
      const r = await rececao(j.id);
      expect(r.suspensos).toEqual([jogador]);
      expect(r.suspensoes).toEqual([{ jogador, expulsoEm: j1.ref, total: 2 }]);
      expect((await mesa(j.id)).suspensos).toEqual([jogador]);
    }
    if (j4) expect((await rececao(j4.id)).suspensos).toEqual([]);
    await terminar(j2.id);
    expect(await etiqueta()).toBe(1);
    await terminar(j3.id);
    expect(await etiqueta()).toBe(0);
  });

  it('um vermelho anulado não suspende', async () => {
    const [j1, j2] = jogos;
    await expulsar(j1.id, jogador, false);
    const v = (await env.DB.prepare("SELECT id FROM eventos WHERE tipo = 'vermelho' AND jogador_id = ?1").bind(jogador).first<{ id: number }>())!;
    await env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, criado_em, criado_por, anula_id) VALUES (?1, 'anulacao', 'x', 'mesa', ?2)").bind(j1.id, v.id).run();
    expect(await etiqueta()).toBe(0);
    expect((await rececao(j2.id)).suspensos).toEqual([]);
  });

  it('equipa sem mais jogos (eliminada): não mostra a etiqueta', async () => {
    for (const j of jogos) await terminar(j.id);
    await expulsar(jogos.at(-1)!.id, jogador, false);
    expect(await etiqueta()).toBe(0);
    expect((await lerJogador()).suspenso).toBe(0);
  });

  it('regra pura: eliminatórias por definir contam enquanto a equipa está em prova', () => {
    const J = (id: number, inicio: string, estado: string, casa: number | null, fora: number | null) => ({ id, ref: `J${id}`, inicio, estado, casa, fora });
    const lista = [J(1, '2026-12-20', 'terminado', 7, 8), J(2, '2026-12-26', 'terminado', 7, 9), J(3, '2026-12-27', 'agendado', null, null)];
    const s = suspensoes(lista, [{ jogo: 1, jogador: 2, equipa: 7, segundoAmarelo: false }]);
    expect(s[0].jogos).toEqual([2]);
    expect(jogosEmFalta(s, lista, () => true).get(2)).toBe(1);
    expect(jogosEmFalta(s, lista, () => false).get(2)).toBeUndefined();
    // Quando o quarto ganha as equipas, entra na suspensão (a receção avisa).
    const comQuarto = lista.map((j) => (j.id === 3 ? { ...j, casa: 7, fora: 10 } : j));
    expect(suspensoes(comQuarto, [{ jogo: 1, jogador: 2, equipa: 7, segundoAmarelo: false }])[0].jogos).toEqual([2, 3]);
    expect(textoSuspenso(2)).toBe('Suspenso · 2 jogos');
    expect(textoSuspenso(1)).toBe('Suspenso · 1 jogo');
  });
});

describe('Cartão branco (fair-play)', () => {
  const branco = (jogo: number, quem: { email: string }, jog: number | null = jogador) =>
    escrever('/api/admin/eventos', { jogo_id: jogo, tipo: 'branco', equipa_id: equipa, jogador_id: jog, minuto: null }, quem);

  it('a mesa regista durante o jogo; depois de terminado só o admin (sem reabrir); a um jogador ou à equipa', async () => {
    const [j1, j2] = jogos;
    await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(j1.id).run();
    expect((await branco(j1.id, MESA)).status).toBe(201);
    // À equipa (sem jogador, 27/12).
    expect((await branco(j1.id, MESA, null)).status).toBe(201);
    await terminar(j2.id);
    expect((await branco(j2.id, MESA)).status).toBe(409);
    expect((await branco(j2.id, ADMIN)).status).toBe(201);
    expect((await env.DB.prepare('SELECT estado FROM jogos WHERE id = ?1').bind(j2.id).first<{ estado: string }>())!.estado).toBe('terminado');
    expect((await mesa(j2.id)).eventos.filter((e) => e.tipo === 'branco')).toEqual([expect.objectContaining({ jogador })]);
  });

  it('não conta para nada e no site só aparece no perfil do jogador; o boletim mostra-o; anula-se', async () => {
    const j = jogos[0];
    await terminar(j.id);
    const antes = await publico();
    const r = await branco(j.id, ADMIN);
    expect(r.status).toBe(201);
    const depois = await publico();
    // Sem efeito: cartões do jogador e da equipa, fair-play e classificação iguais.
    // (só o contador "brancos" do jogador, para o perfil e o plantel da equipa).
    expect(depois.jogadores.find((p) => p.id === jogador)).toEqual({ ...antes.jogadores.find((p) => p.id === jogador), brancos: 1 });
    expect(depois.jogos.find((x) => x.id === j.id)).toEqual(antes.jogos.find((x) => x.id === j.id));
    expect(depois.grupos).toEqual(antes.grupos);
    expect(JSON.stringify(depois.jogos)).not.toContain('branco');
    // Cronologia pública e página do jogo: nada.
    const ref = j.ref.toLowerCase();
    await caches.default.delete(`https://aradafutsalcup.pt/api/jogo/${ref}`);
    const rj = await pedir(`/api/jogo/${ref}`);
    expect(rj.status).toBe(200);
    expect(await rj.text()).not.toContain("branco");
    // Perfil do jogador: o contador e o jogo.
    const d = await lerJogador();
    expect(d.acontecimentos).toEqual([{ jogo: j.id, tipo: 'branco', minuto: null }]);
    expect(totaisJogador(d)).toMatchObject({ brancos: 1, amarelos: 0, vermelhos: 0 });
    // Boletim (admin): na disciplina.
    const b = (await (await pedir(`/api/admin/boletim?jogo=${j.id}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(ADMIN) } })).json()) as {
      eventos: { tipo: string; jogador: number }[];
    };
    expect(b.eventos).toEqual([expect.objectContaining({ tipo: 'branco', jogador })]);
    // Anular (admin, jogo terminado): desaparece do perfil.
    const ev = (await env.DB.prepare("SELECT id FROM eventos WHERE tipo = 'branco'").first<{ id: number }>())!;
    expect((await escrever('/api/admin/eventos', { anula: ev.id }, MESA)).status).toBe(409);
    expect((await escrever('/api/admin/eventos', { anula: ev.id }, ADMIN)).status).toBe(201);
    const d2 = await lerJogador();
    expect(totaisJogador(d2).brancos).toBe(0);
  });
});
