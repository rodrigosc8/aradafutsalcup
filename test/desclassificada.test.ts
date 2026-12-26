// 26/12: equipa desclassificada pela organização (migração 0017). Os jogos dos grupos dela ficam
// anulados (sem apagar nada): não contam para nada e não aparecem no site; a equipa aparece marcada
// "Desclassificada", sem números; os jogadores dela dão 404. Reverter devolve tudo.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const ADMIN = { email: 'admin@exemplo.pt' };
const MESA = { email: 'mesa@exemplo.pt' };

interface Torneio {
  equipas: { id: number; desclassificada?: true }[];
  jogos: { id: number; ref: string; casa: number | null; fora: number | null }[];
  grupos: { grupo: string; linhas: { equipa: number; jogos: number; pontos: number; golosMarcados: number }[]; desclassificadas?: number[] }[];
  jogadores: { id: number; equipa: number; golos: number; suspenso?: number }[];
  taca: { equipa: number }[];
}

let alvo: number; // a equipa desclassificada (casa do G01)
let adv: number; // o adversário no G01
let g01: { id: number; ref: string };
let jAlvo: number; // jogador da equipa desclassificada
let jAdv: number; // jogador do adversário

async function semCache(...caminhos: string[]) {
  for (const c of ['/api/torneio', ...caminhos]) await caches.default.delete(`https://aradafutsalcup.pt${c}`);
}
const torneio = async () => (await semCache(), (await (await pedir('/api/torneio')).json()) as Torneio);
const mudar = (desclassificada: boolean, quem = ADMIN) => escrever('/api/admin/desclassificar', { equipa_id: alvo, desclassificada }, quem);

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
  esquecerFase();
  const g = (await env.DB.prepare("SELECT id, ref, casa_id AS c, fora_id AS f FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number; ref: string; c: number; f: number }>())!;
  g01 = { id: g.id, ref: g.ref };
  [alvo, adv] = [g.c, g.f];
  await env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES ('DQ1', ?1, 'Jogador Alvo Exemplo', 9), ('DQ2', ?2, 'Jogador Adversario Exemplo', 10)").bind(alvo, adv).run();
  const ids = (await env.DB.prepare("SELECT id FROM jogadores WHERE ref IN ('DQ1', 'DQ2') ORDER BY ref").all<{ id: number }>()).results;
  [jAlvo, jAdv] = ids.map((x) => x.id);
  // G01: o adversário ganha 0–2 (dois golos de jAdv) e jAdv leva vermelho direto (suspensão de 2 jogos).
  const ev = env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, jogador_id, minuto, criado_em, criado_por) VALUES (?1, ?2, ?3, ?4, ?5, 'x', 'mesa')");
  await env.DB.batch([
    ev.bind(g.id, 'golo', adv, jAdv, 3),
    ev.bind(g.id, 'golo', adv, jAdv, 9),
    ev.bind(g.id, 'golo', alvo, jAlvo, 12),
    ev.bind(g.id, 'vermelho', adv, jAdv, 20),
    env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(g.id),
    env.DB.prepare("INSERT INTO cervejas (equipa_id, quantidade, criado_em, criado_por) VALUES (?1, 5, 'x', 'bar')").bind(alvo),
  ]);
});

describe('Equipa desclassificada', () => {
  it('só o admin desclassifica; fica na auditoria', async () => {
    expect((await mudar(true, MESA)).status).toBe(403);
    expect((await mudar(true)).status).toBe(200);
    const a = await env.DB.prepare("SELECT acao FROM auditoria WHERE acao LIKE 'equipa/%'").all<{ acao: string }>();
    expect(a.results.map((x) => x.acao)).toEqual(['equipa/desclassificar']);
    // Nada foi apagado: o jogo e os acontecimentos continuam na D1.
    expect((await env.DB.prepare('SELECT count(*) AS n FROM eventos WHERE jogo_id = ?1').bind(g01.id).first<{ n: number }>())!.n).toBe(4);
  });

  it('classificação, golos, cartões e suspensões sem os jogos anulados; jogos e jogadores dão 404; reverter devolve tudo', async () => {
    const antes = await torneio();
    const grupo = antes.grupos.find((x) => x.linhas.some((l) => l.equipa === alvo))!;
    const linhaAdv = (t: Torneio) => t.grupos.find((x) => x.grupo === grupo.grupo)!.linhas.find((l) => l.equipa === adv)!;
    expect(linhaAdv(antes)).toMatchObject({ jogos: 1, pontos: 3, golosMarcados: 2 });
    expect(antes.jogadores.find((p) => p.id === jAdv)).toMatchObject({ golos: 2, suspenso: 2 });

    expect((await mudar(true)).status).toBe(200);
    const d = await torneio();
    // A equipa: marcada, fora da classificação (à parte), sem Taça do Bar.
    expect(d.equipas.find((e) => e.id === alvo)).toMatchObject({ desclassificada: true });
    const g = d.grupos.find((x) => x.grupo === grupo.grupo)!;
    expect(g.linhas.map((l) => l.equipa)).not.toContain(alvo);
    expect(g.desclassificadas).toEqual([alvo]);
    expect(d.taca.map((l) => l.equipa)).not.toContain(alvo);
    // O jogo anulado não conta para o adversário (pontos, golos, marcador, cartões, suspensão).
    expect(linhaAdv(d)).toMatchObject({ jogos: 0, pontos: 0, golosMarcados: 0 });
    expect(d.jogadores.find((p) => p.id === jAdv)).toMatchObject({ golos: 0 });
    expect(d.jogadores.find((p) => p.id === jAdv)!.suspenso).toBeUndefined();
    // Os jogos da equipa e os jogadores dela desaparecem.
    expect(d.jogos.some((j) => j.casa === alvo || j.fora === alvo)).toBe(false);
    expect(d.jogos.some((j) => j.id === g01.id)).toBe(false);
    expect(d.jogadores.some((p) => p.equipa === alvo)).toBe(false);
    await semCache(`/jogos/${g01.ref.toLowerCase()}`, `/api/jogo/${g01.ref.toLowerCase()}`, `/jogadores/${jAlvo}`, `/api/jogador/${jAlvo}`);
    expect((await pedir(`/jogos/${g01.ref.toLowerCase()}`)).status).toBe(404);
    expect((await pedir(`/api/jogo/${g01.ref.toLowerCase()}`)).status).toBe(404);
    expect((await pedir(`/jogadores/${jAlvo}`)).status).toBe(404);
    expect((await pedir(`/api/jogador/${jAlvo}`)).status).toBe(404);
    // A página da equipa continua a existir.
    const slug = (await env.DB.prepare('SELECT slug FROM equipas WHERE id = ?1').bind(alvo).first<{ slug: string }>())!.slug;
    expect((await pedir(`/equipas/${slug}`)).status).toBe(200);
    // Cartões anulados não suspendem (nem na receção do jogo seguinte do adversário).
    const prox = (await env.DB.prepare("SELECT id FROM jogos WHERE (casa_id = ?1 OR fora_id = ?1) AND teste = 0 AND id <> ?2 ORDER BY inicio LIMIT 1").bind(adv, g01.id).first<{ id: number }>())!;
    const rec = (await (await pedir(`/api/admin/rececao?jogo=${prox.id}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(ADMIN) } })).json()) as { suspensos: number[] };
    expect(rec.suspensos).toEqual([]);

    // Reverter: tudo volta.
    expect((await mudar(false)).status).toBe(200);
    const depois = await torneio();
    expect(linhaAdv(depois)).toEqual(linhaAdv(antes));
    expect(depois.jogadores.find((p) => p.id === jAdv)).toEqual(antes.jogadores.find((p) => p.id === jAdv));
    expect(depois.equipas.find((e) => e.id === alvo)!.desclassificada).toBeUndefined();
    expect(depois.jogos.length).toBe(antes.jogos.length);
    expect(depois.grupos).toEqual(antes.grupos);
    expect(depois.taca).toEqual(antes.taca);
    await semCache(`/api/jogador/${jAlvo}`);
    expect((await pedir(`/api/jogador/${jAlvo}`)).status).toBe(200);
  });
});
