// "Jogo a fingir" na fase "Torneio" (ensaio da mesa, receção e bar com o site já no ar):
// só o jogo a fingir (o exemplo completo continua só em "Antes do sorteio"), nunca com um jogo real
// a decorrer, nunca no site público, sem contar para os jogos reais, e "Apagar" leva tudo.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { suspensosDoJogo } from '../worker/fichas';
import { darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const ADMIN = { email: 'admin@exemplo.pt' };
const MESA = { email: 'mesa@exemplo.pt' };
const BAR = { email: 'bar@exemplo.pt' };
const RECECAO = { email: 'rececao@exemplo.pt' };

const carregarJogo = () => escrever('/api/admin/teste/carregar', { conjunto: 'jogo' }, ADMIN);
const ler = async (caminho: string, quem: { email: string }) =>
  pedir(caminho, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(quem) } });
const contarTeste = async () =>
  (await env.DB.prepare(
    `SELECT (SELECT count(*) FROM equipas WHERE teste = 1) + (SELECT count(*) FROM jogadores WHERE teste = 1) +
            (SELECT count(*) FROM jogos WHERE teste = 1) + (SELECT count(*) FROM eventos WHERE teste = 1) +
            (SELECT count(*) FROM cervejas WHERE teste = 1) + (SELECT count(*) FROM fichas WHERE teste = 1) +
            (SELECT count(*) FROM rececao WHERE teste = 1) AS n`,
  ).first<{ n: number }>())!.n;
const reais = async () =>
  env.DB.prepare(
    `SELECT (SELECT count(*) FROM equipas WHERE teste = 0) AS equipas, (SELECT count(*) FROM jogadores WHERE teste = 0) AS jogadores,
            (SELECT count(*) FROM jogos WHERE teste = 0) AS jogos, (SELECT count(*) FROM eventos WHERE teste = 0) AS eventos,
            (SELECT count(*) FROM cervejas WHERE teste = 0) AS cervejas`,
  ).first();
let n = 0;
/** /api/torneio sem a cache de 5 s (cada pedido com outro endereço). */
const torneio = async (cookie?: string) =>
  (await pedir(`/api/torneio?t=${++n}`, cookie ? { headers: { Cookie: cookie } } : {})).text();

interface Fingir {
  jogo: number;
  azul: number;
  laranja: number;
  /** Jogadores da equipa azul. */
  ja: number[];
}
async function fingir(): Promise<Fingir> {
  expect((await carregarJogo()).status).toBe(200);
  const j = (await env.DB.prepare("SELECT id, casa_id, fora_id FROM jogos WHERE teste = 1").first<{ id: number; casa_id: number; fora_id: number }>())!;
  const ja = (await env.DB.prepare('SELECT id FROM jogadores WHERE equipa_id = ?1 ORDER BY numero').bind(j.casa_id).all<{ id: number }>()).results.map((r) => r.id);
  return { jogo: j.id, azul: j.casa_id, laranja: j.fora_id, ja };
}
/** Usa o jogo a fingir como na manhã de ensaio: check-in e ficha, relógio, golo, vermelho e cervejas. */
async function jogar(f: Fingir) {
  expect((await escrever('/api/admin/rececao/gravar', { jogo_id: f.jogo, equipa_id: f.azul, checkin: true }, RECECAO)).status).toBe(201);
  const ficha = { jogo_id: f.jogo, equipa_id: f.azul, jogadores: f.ja.map((id, i) => ({ id, numero: i + 1, capitao: i === 0, gr: i === 1 })), treinador: 'Treinador Teste', delegado: null, extras: 2 };
  expect([200, 201]).toContain((await escrever('/api/admin/rececao/gravar', ficha, RECECAO)).status);
  expect((await escrever('/api/admin/relogio', { jogo_id: f.jogo, acao: 'comecar' }, MESA)).status).toBe(200);
  for (const tipo of ['golo', 'golo', 'amarelo', 'vermelho'])
    expect((await escrever('/api/admin/eventos', { jogo_id: f.jogo, tipo, equipa_id: f.azul, jogador_id: f.ja[2], minuto: 3 }, MESA)).status).toBe(201);
  expect((await escrever('/api/admin/cervejas', { equipa_id: f.azul, quantidade: 7 }, BAR)).status).toBe(201);
  expect((await escrever('/api/admin/relogio', { jogo_id: f.jogo, acao: 'terminar' }, MESA)).status).toBe(200);
}

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil(ADMIN.email, 'admin');
  await darPerfil(MESA.email, 'mesa');
  await darPerfil(BAR.email, 'bar');
  await darPerfil(RECECAO.email, 'rececao');
  await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
});

describe('Jogo a fingir na fase "Torneio"', () => {
  it('carrega só o jogo a fingir; o exemplo completo continua só em "Antes do sorteio"', async () => {
    expect((await escrever('/api/admin/teste/carregar', { conjunto: 'exemplo' }, ADMIN)).status).toBe(409);
    expect(await contarTeste()).toBe(0);
    const r = await carregarJogo();
    expect(r.status).toBe(200);
    const t = await env.DB.prepare('SELECT (SELECT count(*) FROM equipas WHERE teste = 1) e, (SELECT count(*) FROM jogos WHERE teste = 1) j').first<{ e: number; j: number }>();
    expect(t).toEqual({ e: 2, j: 1 });
    // Só uma vez; e só o admin.
    expect((await carregarJogo()).status).toBe(409);
    expect((await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' }, MESA)).status).toBe(403);
    // Noutra fase (ex.: terminado), não.
    expect((await escrever('/api/admin/teste/apagar', {}, ADMIN)).status).toBe(200);
    await env.DB.prepare("UPDATE config SET valor = 'terminado' WHERE chave = 'fase'").run();
    expect((await carregarJogo()).status).toBe(409);
  });

  it('não carrega enquanto um jogo real está a decorrer (nem ao intervalo)', async () => {
    const g01 = (await env.DB.prepare("SELECT id FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number }>())!.id;
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'comecar' }, MESA)).status).toBe(200);
    let r = await carregarJogo();
    expect(r.status).toBe(409);
    expect((await r.json<{ erro: string }>()).erro).toMatch(/jogo real a decorrer \(G01\)/);
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'intervalo' }, MESA)).status).toBe(200);
    expect((await carregarJogo()).status).toBe(409);
    expect(await contarTeste()).toBe(0);
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'terminar' }, MESA)).status).toBe(200);
    expect((await carregarJogo()).status).toBe(200);
    // Um jogo a fingir a decorrer não bloqueia nada (é só ensaio); apagar funciona com ele a decorrer.
    const f = (await env.DB.prepare('SELECT id FROM jogos WHERE teste = 1').first<{ id: number }>())!.id;
    expect((await escrever('/api/admin/relogio', { jogo_id: f, acao: 'comecar' }, MESA)).status).toBe(200);
    expect((await escrever('/api/admin/teste/apagar', {}, ADMIN)).status).toBe(200);
    expect(await contarTeste()).toBe(0);
  });

  it('nunca aparece no site público nem na /api/torneio; só na pré-visualização do admin', async () => {
    const antes = await torneio();
    const f = await fingir();
    await jogar(f);
    const depois = await torneio();
    // A /api/torneio pública fica exatamente igual (classificações, marcadores, Taça, eliminatórias).
    expect(JSON.parse(depois)).toEqual({ ...JSON.parse(antes), atualizado: JSON.parse(depois).atualizado });
    for (const s of ['Teste Azul', 'Teste Laranja', 'TAZ', 'TLR', 'teste-azul', '"T01"', 'Azul 3']) expect(depois).not.toContain(s);
    const estado = await (await pedir(`/api/estado?t=${++n}`)).json<{ equipas: number; jogos: number }>();
    expect(estado.equipas).toBe(13);
    expect(estado.jogos).toBe(22);
    // Páginas, API do jogo e Open Graph: o público não vê o jogo nem as equipas de teste.
    for (const c of ['/jogos/t01', '/equipas/teste-azul', '/api/jogo/t01']) expect((await pedir(c)).status).toBe(404);
    for (const c of ['/', '/jogos', '/grupos', '/equipas', '/taca-da-cerveja', '/jogos/g01', '/equipas/nagana-fc']) {
      const html = await (await pedir(c)).text();
      for (const s of ['Teste Azul', 'Teste Laranja', 'TAZ', 'Grupo H']) expect(html, `${c}: ${s}`).not.toContain(s);
    }
    // Pré-visualização do admin: vê o jogo a fingir.
    const cookie = ((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, { chave: null })).headers.get('Set-Cookie') ?? '').split(';')[0];
    expect(await torneio(cookie)).toContain('Teste Azul');
    expect((await pedir('/jogos/t01', { headers: { Cookie: cookie } })).status).toBe(200);
  });

  it('na receção, na mesa e no bar aparece marcado como teste e separado dos reais', async () => {
    await fingir();
    const mesa = await (await ler('/api/admin/mesa', MESA)).json<{ jogos: { teste: number; ref: string }[] }>();
    expect(mesa.jogos[0]).toMatchObject({ teste: 1, ref: 'T01' });
    expect(mesa.jogos.slice(1).every((j) => j.teste === 0)).toBe(true);
    // Receção: o jogo a fingir aparece em qualquer dia, à frente e marcado.
    for (const dia of ['2026-12-21', '2026-12-27']) {
      const rec = await (await ler(`/api/admin/rececao?dia=${dia}`, RECECAO)).json<{ jogos: { teste: number; ref: string }[] }>();
      expect(rec.jogos[0]).toMatchObject({ teste: 1, ref: 'T01' });
      expect(rec.jogos.slice(1).every((j) => j.teste === 0)).toBe(true);
    }
    const bar = await (await ler('/api/admin/bar', BAR)).json<{ equipas: { teste: boolean; nome: string }[] }>();
    expect(bar.equipas.slice(0, 2).map((e) => [e.nome, e.teste])).toEqual([
      ['Teste Azul', true],
      ['Teste Laranja', true],
    ]);
    expect(bar.equipas.slice(2).every((e) => !e.teste)).toBe(true);
    expect(bar.equipas.length).toBe(15);
  });

  it('não conta para suspensões, fair-play, desempates nem eliminatórias dos jogos reais', async () => {
    const real = (await env.DB.prepare("SELECT id, inicio, casa_id AS casa, fora_id AS fora FROM jogos WHERE ref = 'G05' AND teste = 0").first<{ id: number; inicio: string; casa: number; fora: number }>())!;
    const antesTorneio = JSON.parse(await torneio());
    const antesSusp = await suspensosDoJogo(env, real);
    const elimAntes = await env.DB.prepare("SELECT ref, casa_id, fora_id FROM jogos WHERE teste = 0 AND fase <> 'grupos' ORDER BY ref").all();
    const f = await fingir();
    await jogar(f); // com um vermelho no jogo a fingir
    // Jogos de teste nunca juntam equipas reais (a base de dados recusa).
    await expect(
      env.DB.prepare("INSERT INTO jogos (ref, fase, grupo, inicio, casa_id, fora_id, teste) VALUES ('T99', 'grupos', 'A', '2026-12-21T10:00:00Z', ?1, ?2, 1)").bind(real.casa, f.azul).run(),
    ).rejects.toThrow(/não coincide/);
    expect(await suspensosDoJogo(env, real)).toEqual(antesSusp);
    // A preencher as eliminatórias (corre a seguir a cada acontecimento e ao relógio): nada muda.
    expect((await env.DB.prepare("SELECT ref, casa_id, fora_id FROM jogos WHERE teste = 0 AND fase <> 'grupos' ORDER BY ref").all()).results).toEqual(elimAntes.results);
    const depois = JSON.parse(await torneio());
    expect(depois.grupos).toEqual(antesTorneio.grupos); // pontos, fair-play e desempates
    expect(depois.taca).toEqual(antesTorneio.taca);
    expect(depois.eliminatorias).toEqual(antesTorneio.eliminatorias);
    // O vermelho do jogo a fingir só suspende no próprio mundo de teste.
    const segundo = { id: 999_999, inicio: '2099-01-01T00:00:00Z', casa: f.azul, fora: f.laranja };
    await env.DB.prepare("INSERT INTO jogos (id, ref, fase, grupo, inicio, casa_id, fora_id, teste) VALUES (?1, 'T02', 'grupos', 'H', ?2, ?3, ?4, 1)").bind(segundo.id, segundo.inicio, segundo.casa, segundo.fora).run();
    expect(await suspensosDoJogo(env, segundo)).toEqual([f.ja[2]]);
  });

  it('"Apagar dados de teste" leva tudo (equipas, jogadores, jogo, ficha, check-in, acontecimentos e cervejas); os reais ficam', async () => {
    const r0 = await reais();
    const f = await fingir();
    await jogar(f);
    const p = await (await ler('/api/admin/painel', ADMIN)).json<{ teste: Record<string, number> }>();
    // O painel conta tudo (o admin mostra o aviso enquanto houver alguma coisa).
    expect(p.teste).toMatchObject({ equipas: 2, jogadores: 12, jogos: 1, fichas: 6, rececao: 1, cervejas: 1 });
    expect(p.teste.eventos).toBeGreaterThanOrEqual(4);
    expect(p.teste.total).toBe(await contarTeste());
    // Com dados de teste não se muda de fase.
    const fase = await escrever('/api/admin/fase', { fase: 'terminado', confirmar: 'terminado' }, ADMIN);
    expect(fase.status).toBe(409);
    expect((await fase.json<{ erro: string }>()).erro).toMatch(/Apaga-os antes de mudar de fase/);
    const a = await escrever('/api/admin/teste/apagar', {}, ADMIN);
    expect(a.status).toBe(200);
    expect(await contarTeste()).toBe(0);
    expect(await reais()).toEqual(r0);
    expect((await (await ler('/api/admin/painel', ADMIN)).json<{ teste: { total: number } }>()).teste.total).toBe(0);
    expect((await escrever('/api/admin/teste/apagar', {}, ADMIN)).status).toBe(200);
    expect((await escrever('/api/admin/teste/apagar', {}, MESA)).status).toBe(403);
  });
});
