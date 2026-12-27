// 27/12: prémios no admin (clean sheets, fair-play, marcadores, MVPs, Taça do Bar, brancos), branco à
// equipa e jogos anulados (equipa desclassificada) fora das contas.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { esquecerFase } from '../worker/fase';
import type { Premios } from '../worker/premios';
import { darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const ADMIN = { email: 'admin@exemplo.pt' };
const MESA = { email: 'mesa@exemplo.pt' };

let c1: number; // casa do G01
let f1: number; // fora do G01
let o2: number; // adversário de c1 no 2.º jogo dele
let x: number; // um jogo sem c1, f1 nem o2: x × y
let y: number;
let g01: number;
let g2: number;
let g3: number;
const p: Record<string, number> = {};

const ins = (sql: string, ...v: unknown[]) => env.DB.prepare(sql).bind(...v);
const ev = (jogo: number, tipo: string, equipa: number, jogador: number | null, extra: { periodo?: string; segundo?: number } = {}) =>
  ins(
    "INSERT INTO eventos (jogo_id, tipo, equipa_id, jogador_id, minuto, periodo, segundo_amarelo, criado_em, criado_por) VALUES (?1, ?2, ?3, ?4, 5, ?5, ?6, 'x', 'mesa')",
    jogo, tipo, equipa, jogador, extra.periodo ?? null, extra.segundo ?? 0,
  );
const ficha = (jogo: number, equipa: number, jogador: number, gr = 0) =>
  ins("INSERT INTO fichas (jogo_id, equipa_id, jogador_id, numero, criado_em, criado_por, guarda_redes) VALUES (?1, ?2, ?3, NULL, 'x', 'mesa', ?4)", jogo, equipa, jogador, gr);
const premios = async (quem = ADMIN) => pedir('/api/admin/premios', { headers: { 'Cf-Access-Jwt-Assertion': await jwt(quem) } });
const lerPremios = async () => (await (await premios()).json()) as Premios;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
  esquecerFase();
  const j1 = (await env.DB.prepare("SELECT id, casa_id AS c, fora_id AS f FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number; c: number; f: number }>())!;
  [g01, c1, f1] = [j1.id, j1.c, j1.f];
  const j2 = (await ins("SELECT id, casa_id AS c, fora_id AS f FROM jogos WHERE fase = 'grupos' AND teste = 0 AND id <> ?1 AND (casa_id = ?2 OR fora_id = ?2) AND ?3 NOT IN (casa_id, fora_id) ORDER BY inicio LIMIT 1", g01, c1, f1).first<{ id: number; c: number; f: number }>())!;
  [g2, o2] = [j2.id, j2.c === c1 ? j2.f : j2.c];
  const j3 = (await ins("SELECT id, casa_id AS c, fora_id AS f FROM jogos WHERE fase = 'grupos' AND teste = 0 AND casa_id NOT IN (?1, ?2, ?3) AND fora_id NOT IN (?1, ?2, ?3) ORDER BY inicio LIMIT 1", c1, f1, o2).first<{ id: number; c: number; f: number }>())!;
  [g3, x, y] = [j3.id, j3.c, j3.f];
  // Jogadores fictícios: GR e jogador de campo de c1 e f1, um GR de c1 fora da ficha e o GR de o2.
  const jog = [['GRC', c1, 'Guarda Casa Exemplo'], ['GRB', c1, 'Suplente Casa Exemplo'], ['CMP', c1, 'Campo Casa Exemplo'], ['GRF', f1, 'Guarda Fora Exemplo'], ['FWD', f1, 'Avancado Fora Exemplo'], ['GRO', o2, 'Guarda Outro Exemplo']] as const;
  for (const [ref, eq, nome] of jog) {
    const r = await ins("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES (?1, ?2, ?3, NULL) RETURNING id", ref, eq, nome).first<{ id: number }>();
    p[ref] = r!.id;
  }
  await env.DB.batch([
    // G01: f1 ganha 0–1 (golo de FWD); c1 leva amarelo + 2.º amarelo (2 pontos); f1 vermelho direto (3).
    // Um penálti "do desempate" de c1 não tira o clean sheet ao GR de f1.
    ficha(g01, c1, p.GRC, 1), ficha(g01, c1, p.CMP), ficha(g01, f1, p.GRF, 1), ficha(g01, f1, p.FWD),
    ev(g01, 'golo', f1, p.FWD),
    ev(g01, 'amarelo', c1, p.CMP),
    ev(g01, 'vermelho', c1, p.CMP, { segundo: 1 }),
    ev(g01, 'vermelho', f1, p.FWD),
    ev(g01, 'penalti-marcado', c1, p.CMP, { periodo: 'penaltis' }),
    ins("UPDATE jogos SET estado = 'terminado', mvp_id = ?2 WHERE id = ?1", g01, p.GRF),
    // G2: c1 0–0 o2 (clean sheet para os dois GR); MVP de um jogo dos grupos também conta.
    ficha(g2, c1, p.GRC, 1), ficha(g2, o2, p.GRO, 1),
    ins("UPDATE jogos SET estado = 'terminado', mvp_id = ?2 WHERE id = ?1", g2, p.GRC),
    // G3: x 0–0 y, sem cartões; y leva um branco à equipa (desempata o fair-play).
    ev(g3, 'branco', y, null),
    ins("UPDATE jogos SET estado = 'terminado' WHERE id = ?1", g3),
  ]);
});

describe('Prémios (admin)', () => {
  it('só o admin', async () => {
    expect((await premios(MESA)).status).toBe(403);
    expect((await premios()).status).toBe(200);
  });

  it('clean sheets: só quem é GR na ficha; os penáltis do desempate não contam', async () => {
    const d = await lerPremios();
    const gr = (id: number) => d.guardaRedes.find((g) => g.jogador === id);
    expect(gr(p.GRF)).toMatchObject({ jogos: 1, cleanSheets: 1, sofridos: 0, nome: 'Guarda Fora Exemplo' });
    expect(gr(p.GRC)).toMatchObject({ jogos: 2, cleanSheets: 1, sofridos: 1 });
    expect(gr(p.GRO)).toMatchObject({ jogos: 1, cleanSheets: 1 });
    // Não marcados como GR (ou fora da ficha): não aparecem.
    expect(gr(p.GRB)).toBeUndefined();
    expect(gr(p.CMP)).toBeUndefined();
    expect(gr(p.FWD)).toBeUndefined();
    // G3 sem GR marcado: avisado, sem clean sheet.
    expect(d.semGuardaRedes.map((s) => s.equipa).sort()).toEqual([x, y].sort());
    // Ordem: mais clean sheets; empatados com 1 (média de sofridos só ordena a lista).
    expect(d.guardaRedes.at(-1)!.jogador).toBe(p.GRC);
  });

  it('fair-play: pontos por jogo do menor para o maior, mais brancos desempata; 2.º amarelo = 1 + 1', async () => {
    const d = await lerPremios();
    const fp = (id: number) => d.fairPlay.find((f) => f.equipa === id)!;
    expect(fp(c1)).toMatchObject({ jogos: 2, amarelos: 2, vermelhos: 0, pontos: 2, brancos: 0 });
    expect(fp(f1)).toMatchObject({ jogos: 1, amarelos: 0, vermelhos: 1, pontos: 3 });
    expect(fp(y)).toMatchObject({ jogos: 1, pontos: 0, brancos: 1 });
    const ordem = d.fairPlay.map((f) => f.equipa);
    expect(ordem[0]).toBe(y); // 0/1 com um branco
    expect(ordem.slice(1, 3).sort()).toEqual([o2, x].sort()); // 0/1 sem brancos: empatados
    expect(ordem.slice(3)).toEqual([c1, f1]); // 1 por jogo, 3 por jogo
    // Quem ainda não jogou não entra.
    expect(ordem).toHaveLength(5);
  });

  it('marcadores, MVPs (também dos grupos) e brancos', async () => {
    const d = await lerPremios();
    expect(d.marcadores).toEqual([{ jogador: p.FWD, nome: 'Avancado Fora Exemplo', equipa: f1, golos: 1, jogos: 1 }]);
    expect(d.mvps.map((m) => [m.jogador, m.mvps]).sort()).toEqual([[p.GRF, 1], [p.GRC, 1]].sort());
    expect(d.semMvp).toHaveLength(1);
    expect(d.brancosEquipas).toEqual([{ equipa: y, aEquipa: 1, dosJogadores: 0, total: 1 }]);
    expect(d.brancosJogadores).toEqual([]);
  });

  it('jogos anulados (equipa desclassificada) ficam fora dos prémios', async () => {
    expect((await escrever('/api/admin/desclassificar', { equipa_id: f1, desclassificada: true }, ADMIN)).status).toBe(200);
    const d = await lerPremios();
    // G01 anulado: o GR, o golo, o vermelho e o MVP de f1 saem; os cartões de c1 nesse jogo também.
    expect(d.guardaRedes.some((g) => g.jogador === p.GRF)).toBe(false);
    expect(d.guardaRedes.find((g) => g.jogador === p.GRC)).toMatchObject({ jogos: 1, cleanSheets: 1, sofridos: 0 });
    expect(d.marcadores).toEqual([]);
    expect(d.mvps.map((m) => m.jogador)).toEqual([p.GRC]);
    expect(d.fairPlay.some((f) => f.equipa === f1)).toBe(false);
    expect(d.fairPlay.find((f) => f.equipa === c1)).toMatchObject({ jogos: 1, amarelos: 0, pontos: 0 });
    expect(d.taca.some((t) => t.equipa === f1)).toBe(false);
    expect(d.semGuardaRedes.some((s) => s.jogo === 'G01')).toBe(false);
  });
});

describe('Cartão branco à equipa', () => {
  it('a mesa dá o branco à equipa; o boletim e a página da equipa contam-no; não entra no jogo nem nas contas', async () => {
    await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(g2).run();
    const antes = (await (await pedir('/api/torneio')).json()) as { grupos: unknown; jogos: { id: number }[] };
    const r = await escrever('/api/admin/eventos', { jogo_id: g2, tipo: 'branco', equipa_id: o2, jogador_id: null, minuto: null }, MESA);
    expect(r.status).toBe(201);
    const b = (await (await pedir(`/api/admin/boletim?jogo=${g2}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(ADMIN) } })).json()) as {
      eventos: { tipo: string; jogador: number | null }[];
    };
    expect(b.eventos).toEqual([expect.objectContaining({ tipo: 'branco', jogador: null })]);
    await caches.default.delete('https://aradafutsalcup.pt/api/torneio');
    const d = (await (await pedir('/api/torneio')).json()) as { equipas: { id: number; brancos?: number }[]; grupos: unknown; jogos: { id: number }[] };
    expect(d.equipas.find((e) => e.id === o2)!.brancos).toBe(1);
    expect(d.grupos).toEqual(antes.grupos);
    expect(JSON.stringify(d.jogos)).not.toContain('branco');
    const ref = (await ins('SELECT lower(ref) AS r FROM jogos WHERE id = ?1', g2).first<{ r: string }>())!.r;
    await caches.default.delete(`https://aradafutsalcup.pt/api/jogo/${ref}`);
    expect(await (await pedir(`/api/jogo/${ref}`)).text()).not.toContain('branco');
  });
});
