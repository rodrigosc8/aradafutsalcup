// Expulsões na mesa: um jogador com vermelho (não anulado) no jogo não marca nem bate penáltis; o
// 2.º amarelo do mesmo jogador no mesmo jogo fica registado como expulsão (vermelho, "2.º amarelo")
// — expulsão e suspensão, mas no fair-play e no plantel conta como amarelo (1 + 1); se o vermelho for
// anulado, o jogador volta.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const MESA = { email: 'mesa@exemplo.pt' };
const chave = () => crypto.randomUUID().replaceAll('-', '');

interface Contexto {
  jogo: number;
  casa: number;
  fora: number;
  jogador: number;
  outro: number;
}
let c: Contexto;

const evento = (tipo: string, jogador: number | null, o: Partial<{ jogo: number; equipa: number }> = {}) =>
  escrever('/api/admin/eventos', { chave: chave(), jogo_id: o.jogo ?? c.jogo, tipo, equipa_id: o.equipa ?? c.casa, jogador_id: jogador, minuto: 10 }, MESA);
const erro = async (r: Response) => ((await r.json()) as { erro?: string }).erro;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  const j = (await env.DB.prepare("SELECT id, casa_id, fora_id FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number; casa_id: number; fora_id: number }>())!;
  const jogadores = (await env.DB.prepare('SELECT id FROM jogadores WHERE equipa_id = ?1 ORDER BY id LIMIT 2').bind(j.casa_id).all<{ id: number }>()).results;
  // Os jogadores reais não estão nas migrações (ficam fora do git): dois jogadores a fingir, reais.
  if (jogadores.length < 2) {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES ('X1', ?1, 'Jogador Um', 7)").bind(j.casa_id),
      env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES ('X2', ?1, 'Jogador Dois', 8)").bind(j.casa_id),
    ]);
  }
  const js = (await env.DB.prepare('SELECT id FROM jogadores WHERE equipa_id = ?1 ORDER BY id LIMIT 2').bind(j.casa_id).all<{ id: number }>()).results;
  c = { jogo: j.id, casa: j.casa_id, fora: j.fora_id, jogador: js[0].id, outro: js[1].id };
  await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(c.jogo).run();
});
afterEach(() => vi.restoreAllMocks());

describe('Expulsões', () => {
  it('com vermelho, o jogador não marca, não faz autogolo, não leva mais cartões nem bate penáltis (também no desempate)', async () => {
    expect((await evento('vermelho', c.jogador)).status).toBe(201);
    for (const tipo of ['golo', 'autogolo']) {
      const r = await evento(tipo, c.jogador);
      expect(r.status, tipo).toBe(409);
      expect(await erro(r)).toBe('Esse jogador foi expulso neste jogo (cartão vermelho): não pode marcar nem bater penáltis.');
    }
    for (const tipo of ['amarelo', 'vermelho']) {
      const r = await evento(tipo, c.jogador);
      expect(r.status, tipo).toBe(409);
      expect(await erro(r)).toBe('Esse jogador já foi expulso neste jogo.');
    }
    // Os outros jogadores continuam.
    expect((await evento('golo', c.outro)).status).toBe(201);

    // Num jogo das eliminatórias, também não bate penáltis (no desempate).
    const elim = (await env.DB.prepare(
      "INSERT INTO jogos (ref, fase, inicio, casa_id, fora_id, estado) VALUES ('Q1', 'quartos', '2026-12-26T19:00:00Z', ?1, ?2, 'a-decorrer') RETURNING id",
    )
      .bind(c.casa, c.fora)
      .first<{ id: number }>())!.id;
    expect((await evento('vermelho', c.jogador, { jogo: elim })).status).toBe(201);
    for (const tipo of ['penalti-marcado', 'penalti-falhado']) {
      const r = await evento(tipo, c.jogador, { jogo: elim });
      expect(r.status, tipo).toBe(409);
    }
    expect((await evento('penalti-marcado', c.outro, { jogo: elim })).status).toBe(201);
  });

  it('2.º amarelo no mesmo jogo: expulsão (fora da escolha, suspensão), mas conta 1 + 1 no fair-play e no plantel', async () => {
    expect((await evento('amarelo', c.jogador)).status).toBe(201);
    const r = await evento('amarelo', c.jogador);
    expect(r.status).toBe(201);
    expect(await r.json()).toMatchObject({ registado: true, expulsao: '2.º amarelo' });
    const linhas = (
      await env.DB.prepare('SELECT tipo, segundo_amarelo FROM eventos WHERE jogo_id = ?1 AND jogador_id = ?2 ORDER BY id').bind(c.jogo, c.jogador).all()
    ).results;
    expect(linhas).toEqual([
      { tipo: 'amarelo', segundo_amarelo: 0 },
      { tipo: 'vermelho', segundo_amarelo: 1 },
    ]);
    // Expulso: já não marca.
    expect((await evento('golo', c.jogador)).status).toBe(409);
    // A mesa vê o registo marcado como 2.º amarelo.
    const mesa = (await (
      await pedir(`/api/admin/mesa?jogo=${c.jogo}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(MESA) } })
    ).json()) as { eventos: { tipo: string; segundoAmarelo: boolean }[] };
    expect(mesa.eventos.map((e) => [e.tipo, e.segundoAmarelo])).toEqual([
      ['amarelo', false],
      ['vermelho', true],
    ]);

    // Público (fase torneio): "2.º amarelo · expulsão" na cronologia; fair-play: amarelo 1 + vermelho 3.
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    esquecerFase();
    await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(c.jogo).run();
    const cron = (await (await pedir(`/api/jogo/g01?v=${Date.now()}`)).json()) as { cronologia: { tipo: string; segundoAmarelo?: true }[] };
    expect(cron.cronologia.map((a) => [a.tipo, a.segundoAmarelo ?? false])).toEqual([
      ['amarelo', false],
      ['vermelho', true],
    ]);
    const t = (await (await pedir(`/api/torneio?v=${Date.now()}`)).json()) as {
      grupos: { linhas: { equipa: number; fairPlay: number }[] }[];
      jogadores: { id: number; amarelos: number; vermelhos: number }[];
    };
    const linha = t.grupos.flatMap((g) => g.linhas).find((l) => l.equipa === c.casa)!;
    // Decisão da comissão: dois amarelos no mesmo jogo contam 1 + 1 (não como vermelho).
    expect(linha.fairPlay).toBe(2);
    expect(t.jogadores.find((j) => j.id === c.jogador)).toMatchObject({ amarelos: 2, vermelhos: 0 });

    // Expulsão para tudo o resto: suspenso no jogo seguinte da equipa.
    const seguinte = (await env.DB.prepare(
      'SELECT id FROM jogos WHERE (casa_id = ?1 OR fora_id = ?1) AND inicio > (SELECT inicio FROM jogos WHERE id = ?2) AND teste = 0 ORDER BY inicio LIMIT 1',
    )
      .bind(c.casa, c.jogo)
      .first<{ id: number }>())!.id;
    const mesaSeguinte = (await (
      await pedir(`/api/admin/mesa?jogo=${seguinte}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(MESA) } })
    ).json()) as { suspensos: number[] };
    expect(mesaSeguinte.suspensos).toContain(c.jogador);
  });

  it('vermelho anulado: o jogador volta (marca e pode levar cartões)', async () => {
    const r = await evento('vermelho', c.jogador);
    const k = (await r.json()) as { chave: string };
    expect((await evento('golo', c.jogador)).status).toBe(409);
    expect((await escrever('/api/admin/eventos', { anula_chave: k.chave }, MESA)).status).toBe(201);
    expect((await evento('golo', c.jogador)).status).toBe(201);
    // 2.º amarelo anulado: volta também, e o amarelo seguinte volta a ser o 2.º.
    await evento('amarelo', c.jogador);
    const seg = (await (await evento('amarelo', c.jogador)).json()) as { chave: string; expulsao?: string };
    expect(seg.expulsao).toBe('2.º amarelo');
    expect((await escrever('/api/admin/eventos', { anula_chave: seg.chave }, MESA)).status).toBe(201);
    expect((await evento('golo', c.jogador)).status).toBe(201);
    expect(((await (await evento('amarelo', c.jogador)).json()) as { expulsao?: string }).expulsao).toBe('2.º amarelo');
  });

  it('a D1 recusa "2.º amarelo" num registo que não é vermelho', async () => {
    await expect(
      env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, criado_em, criado_por, segundo_amarelo) VALUES (?1, 'amarelo', ?2, 'x', 'mesa', 1)")
        .bind(c.jogo, c.casa)
        .run(),
    ).rejects.toThrow();
  });
});
