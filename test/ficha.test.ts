// Ficha de jogo (migração 0011): sem ficha, o plantel inteiro; com ficha, só quem está nela (o
// servidor recusa os outros); "Outro jogador do plantel" junta à ficha; suspenso só com confirmação;
// só a mesa e o admin mexem; os dados de teste apagam-se com o resto; a página pública recebe a ficha.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { contar, darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const MESA = { email: 'mesa@exemplo.pt' };
const BAR = { email: 'bar@exemplo.pt' };
const chave = () => crypto.randomUUID().replaceAll('-', '');

interface Contexto {
  jogo: number;
  casa: number;
  fora: number;
  /** Quatro jogadores reais a fingir da equipa da casa. */
  j: number[];
  /** Um jogador da equipa de fora. */
  adversario: number;
}
let c: Contexto;

const ficha = (corpo: Record<string, unknown>, quem = MESA) => escrever('/api/admin/ficha', { jogo_id: c.jogo, equipa_id: c.casa, ...corpo }, quem);
const evento = (tipo: string, jogador: number | null, jogo = c.jogo, equipa = c.casa) =>
  escrever('/api/admin/eventos', { chave: chave(), jogo_id: jogo, tipo, equipa_id: equipa, jogador_id: jogador, minuto: 5 }, MESA);
const corpo = async (r: Response) => (await r.json()) as { erro?: string; suspensos?: number[]; repetido?: boolean };
const mesa = async (jogo = c.jogo) =>
  (await (await pedir(`/api/admin/mesa?jogo=${jogo}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(MESA) } })).json()) as {
    fichas: { equipa: number; jogador: number; numero: number | null; suspensoConfirmado: boolean }[];
    suspensos: number[];
  };
const auditoria = async (acao: string) =>
  (await env.DB.prepare('SELECT antes, depois FROM auditoria WHERE acao = ?1 ORDER BY id').bind(acao).all<{ antes: string | null; depois: string | null }>()).results;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await darPerfil('bar@exemplo.pt', 'bar');
  const g = (await env.DB.prepare("SELECT id, casa_id, fora_id FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number; casa_id: number; fora_id: number }>())!;
  // Os jogadores reais não estão nas migrações (ficam fora do git): jogadores a fingir, reais.
  await env.DB.batch([
    ...[1, 2, 3, 4].map((i) =>
      env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES (?1, ?2, ?3, NULL)").bind(`FX${i}`, g.casa_id, `Jogador ${i}`),
    ),
    env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES ('FY1', ?1, 'Adversário Um', 9)").bind(g.fora_id),
  ]);
  const ids = (await env.DB.prepare("SELECT id FROM jogadores WHERE ref LIKE 'FX%' ORDER BY ref").all<{ id: number }>()).results.map((r) => r.id);
  const adv = (await env.DB.prepare("SELECT id FROM jogadores WHERE ref = 'FY1'").first<{ id: number }>())!.id;
  c = { jogo: g.id, casa: g.casa_id, fora: g.fora_id, j: ids, adversario: adv };
  await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(c.jogo).run();
});
afterEach(() => vi.restoreAllMocks());

describe('Ficha de jogo', () => {
  it('sem ficha, funciona com o plantel inteiro (como antes)', async () => {
    expect((await mesa()).fichas).toEqual([]);
    for (const id of c.j) expect((await evento('amarelo', id)).status).toBe(201);
  });

  it('com ficha, só os jogadores da ficha; o número é o deste jogo', async () => {
    const r = await ficha({ jogadores: [{ id: c.j[0], numero: 7 }, { id: c.j[1], numero: 10 }] });
    expect(r.status).toBe(201);
    expect((await mesa()).fichas).toEqual([
      { equipa: c.casa, jogador: c.j[0], numero: 7, suspensoConfirmado: false },
      { equipa: c.casa, jogador: c.j[1], numero: 10, suspensoConfirmado: false },
    ]);
    // Fora da ficha: o servidor recusa golo, autogolo, cartões (e penáltis, pela mesma regra).
    for (const tipo of ['golo', 'autogolo', 'amarelo', 'vermelho']) {
      const x = await evento(tipo, c.j[2]);
      expect(x.status, tipo).toBe(409);
      expect((await corpo(x)).erro).toBe('Esse jogador não está na ficha de jogo: junta-o com "Outro jogador do plantel".');
    }
    expect((await evento('golo', c.j[0])).status).toBe(201);
    // A outra equipa ainda não tem ficha: plantel inteiro.
    expect((await evento('golo', c.adversario, c.jogo, c.fora)).status).toBe(201);
    // Golo sem marcador não depende da ficha.
    expect((await evento('golo-sem-marcador', null)).status).toBe(201);
    // Auditoria: ids e números, sem nomes.
    const [a] = await auditoria('ficha/guardar');
    expect(JSON.parse(a.depois!)).toEqual({ jogo_id: c.jogo, equipa_id: c.casa, jogadores: [{ id: c.j[0], numero: 7 }, { id: c.j[1], numero: 10 }] });
    expect(a.depois).not.toContain('Jogador');
  });

  it('"Guardar ficha" substitui a da equipa; "apagar" volta ao plantel inteiro', async () => {
    await ficha({ jogadores: [{ id: c.j[0], numero: 7 }, { id: c.j[1], numero: 10 }] });
    expect((await ficha({ jogadores: [{ id: c.j[2], numero: 4 }] })).status).toBe(201);
    expect((await mesa()).fichas.map((l) => l.jogador)).toEqual([c.j[2]]);
    expect(JSON.parse((await auditoria('ficha/guardar'))[1].antes!).jogadores).toEqual([
      { id: c.j[0], numero: 7 },
      { id: c.j[1], numero: 10 },
    ]);
    expect((await evento('golo', c.j[0])).status).toBe(409);
    expect((await ficha({ apagar: true })).status).toBe(200);
    expect((await mesa()).fichas).toEqual([]);
    expect((await evento('golo', c.j[0])).status).toBe(201);
    expect(await auditoria('ficha/apagar')).toHaveLength(1);
  });

  it('"Outro jogador do plantel" junta à ficha (sem duplicar) e passa a poder registar', async () => {
    await ficha({ jogadores: [{ id: c.j[0], numero: 7 }] });
    expect((await evento('golo', c.j[3])).status).toBe(409);
    expect((await ficha({ juntar: { id: c.j[3], numero: 11 } })).status).toBe(201);
    expect((await evento('golo', c.j[3])).status).toBe(201);
    const outra = await ficha({ juntar: { id: c.j[3], numero: 11 } });
    expect(outra.status).toBe(200);
    expect((await corpo(outra)).repetido).toBe(true);
    expect((await mesa()).fichas.map((l) => [l.jogador, l.numero])).toEqual([
      [c.j[0], 7],
      [c.j[3], 11],
    ]);
    expect(await auditoria('ficha/juntar')).toHaveLength(1);
    // Número já usado na ficha: recusado.
    expect((await ficha({ juntar: { id: c.j[1], numero: 7 } })).status).toBe(409);
  });

  it('"Outro jogador" sem ficha guardada é recusado (não reduz o plantel a um jogador)', async () => {
    const r = await ficha({ juntar: { id: c.j[0], numero: null } });
    expect(r.status).toBe(409);
    expect((await mesa()).fichas).toEqual([]);
  });

  it('recusa números repetidos, jogadores de outra equipa, repetidos e ficha vazia', async () => {
    expect((await ficha({ jogadores: [{ id: c.j[0], numero: 7 }, { id: c.j[1], numero: 7 }] })).status).toBe(400);
    expect((await ficha({ jogadores: [{ id: c.adversario, numero: 1 }] })).status).toBe(400);
    expect((await ficha({ jogadores: [{ id: c.j[0], numero: 1 }, { id: c.j[0], numero: 2 }] })).status).toBe(400);
    expect((await ficha({ jogadores: [] })).status).toBe(400);
    expect((await ficha({ jogadores: [{ id: c.j[0], numero: 100 }] })).status).toBe(400);
    // Equipa que não joga neste jogo.
    const outraEquipa = (await env.DB.prepare('SELECT id FROM equipas WHERE id NOT IN (?1, ?2) AND teste = 0 LIMIT 1').bind(c.casa, c.fora).first<{ id: number }>())!.id;
    expect((await escrever('/api/admin/ficha', { jogo_id: c.jogo, equipa_id: outraEquipa, jogadores: [{ id: c.j[0], numero: 1 }] }, MESA)).status).toBe(400);
    expect(await contar('auditoria')).toBe(0);
  });

  it('suspenso (vermelho direto ou 2.º amarelo no jogo anterior) só entra com "Marcar mesmo assim"', async () => {
    // G01: vermelho direto ao j[0] e dois amarelos (2.º = expulsão) ao j[1]; depois termina.
    expect((await evento('vermelho', c.j[0])).status).toBe(201);
    expect((await evento('amarelo', c.j[1])).status).toBe(201);
    expect((await evento('amarelo', c.j[1])).status).toBe(201);
    await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(c.jogo).run();
    const seguinte = (await env.DB.prepare(
      `SELECT id FROM jogos WHERE (casa_id = ?1 OR fora_id = ?1) AND teste = 0 AND inicio > (SELECT inicio FROM jogos WHERE id = ?2) ORDER BY inicio LIMIT 1`,
    )
      .bind(c.casa, c.jogo)
      .first<{ id: number }>())!.id;
    await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(seguinte).run();
    c.jogo = seguinte;
    expect((await mesa()).suspensos.sort()).toEqual([c.j[0], c.j[1]].sort());

    const sem = await ficha({ jogadores: [{ id: c.j[0], numero: 7 }, { id: c.j[1], numero: 8 }, { id: c.j[2], numero: 9 }] });
    expect(sem.status).toBe(409);
    expect((await corpo(sem)).suspensos?.sort()).toEqual([c.j[0], c.j[1]].sort());
    // Só um confirmado: ainda recusa (o outro continua por confirmar).
    expect((await ficha({ jogadores: [{ id: c.j[0], numero: 7 }, { id: c.j[1], numero: 8 }], confirmar_suspensos: [c.j[0]] })).status).toBe(409);
    expect((await ficha({ jogadores: [{ id: c.j[0], numero: 7 }, { id: c.j[2], numero: 9 }], confirmar_suspensos: [c.j[0]] })).status).toBe(201);
    const f = (await mesa()).fichas;
    expect(f.find((l) => l.jogador === c.j[0])?.suspensoConfirmado).toBe(true);
    expect(f.find((l) => l.jogador === c.j[2])?.suspensoConfirmado).toBe(false);
    expect(JSON.parse((await auditoria('ficha/guardar'))[0].depois!).suspensos_confirmados).toEqual([c.j[0]]);

    // "Outro jogador" suspenso: recusado sem confirmação; com ela, entra e fica na auditoria.
    expect((await ficha({ juntar: { id: c.j[1], numero: 8 } })).status).toBe(409);
    expect((await ficha({ juntar: { id: c.j[1], numero: 8 }, confirmar_suspenso: true })).status).toBe(201);
    expect(JSON.parse((await auditoria('ficha/juntar'))[0].depois!).suspenso_confirmado).toBe(true);
  });

  it('só a mesa e o admin editam; sem sessão: 401; jogo terminado: só o admin', async () => {
    expect((await ficha({ jogadores: [{ id: c.j[0], numero: 1 }] }, BAR)).status).toBe(403);
    expect(
      (await pedir('/api/admin/ficha', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jogo_id: c.jogo, equipa_id: c.casa, apagar: true }) })).status,
    ).toBe(401);
    await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(c.jogo).run();
    expect((await ficha({ jogadores: [{ id: c.j[0], numero: 1 }] })).status).toBe(409);
    expect((await ficha({ jogadores: [{ id: c.j[0], numero: 1 }] }, { email: 'admin@exemplo.pt' })).status).toBe(201);
    expect(await contar('auditoria')).toBe(1);
  });

  it('o mesmo pedido repetido (Idempotency-Key) não grava duas vezes', async () => {
    const k = chave();
    const corpoF = { jogo_id: c.jogo, equipa_id: c.casa, jogadores: [{ id: c.j[0], numero: 1 }] };
    expect((await escrever('/api/admin/ficha', corpoF, { ...MESA, chave: k })).status).toBe(201);
    const r = await escrever('/api/admin/ficha', corpoF, { ...MESA, chave: k });
    expect(r.headers.get('Idempotent-Replayed')).toBe('true');
    expect(await auditoria('ficha/guardar')).toHaveLength(1);
  });

  it('página pública do jogo: recebe a ficha (id e número; o nome curto vem do /api/torneio)', async () => {
    await ficha({ jogadores: [{ id: c.j[0], numero: 7 }] });
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    esquecerFase();
    const r = (await (await pedir(`/api/jogo/g01?v=${Date.now()}`)).json()) as { fichas: unknown[] };
    expect(r.fichas).toEqual([{ equipa: c.casa, jogador: c.j[0], numero: 7 }]);
    // O /api/torneio leva a versão da ficha: muda a cada alteração (a página do jogo redesenha pelo direto).
    let volta = 0;
    const versao = async () =>
      ((await (await pedir(`/api/torneio?v=${Date.now() + ++volta}`)).json()) as { jogos: { id: number; ficha?: string }[] }).jogos.find((j) => j.id === c.jogo)?.ficha;
    const v1 = await versao();
    expect(v1).toMatch(/^1:/);
    await ficha({ juntar: { id: c.j[1], numero: 8 } });
    const v2 = await versao();
    expect(v2).toMatch(/^2:/);
    await ficha({ apagar: true });
    expect(await versao()).toBeUndefined();
  });
});

describe('Ficha de jogo nos dados de teste', () => {
  // Os dados de teste não se carregam com um jogo real a decorrer: o G01 da preparação volta a "agendado".
  beforeEach(async () => {
    await env.DB.prepare("UPDATE jogos SET estado = 'agendado' WHERE id = ?1").bind(c.jogo).run();
  });
  it('as fichas de teste contam nos dados de teste e apagam-se com eles', async () => {
    // Base sem os dados reais (só o esquema) para o jogo a fingir.
    expect((await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' })).status).toBe(200);
    const t = (await env.DB.prepare("SELECT id, casa_id FROM jogos WHERE ref = 'T01' AND teste = 1").first<{ id: number; casa_id: number }>())!;
    const js = (await env.DB.prepare('SELECT id FROM jogadores WHERE equipa_id = ?1 ORDER BY id').bind(t.casa_id).all<{ id: number }>()).results;
    expect(
      (await escrever('/api/admin/ficha', { jogo_id: t.id, equipa_id: t.casa_id, jogadores: js.slice(0, 3).map((j, i) => ({ id: j.id, numero: i + 1 })) }, MESA)).status,
    ).toBe(201);
    expect((await env.DB.prepare('SELECT count(*) AS n FROM fichas WHERE teste = 1').first<{ n: number }>())!.n).toBe(3);
    const apagar = await escrever('/api/admin/teste/apagar', {});
    expect(apagar.status).toBe(200);
    expect((await env.DB.prepare('SELECT count(*) AS n FROM fichas').first<{ n: number }>())!.n).toBe(0);
    expect(await contar('jogos')).toBe(22);
  });

  it('uma ficha real não pode apontar para um jogo de teste (gatilho)', async () => {
    await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' });
    const t = (await env.DB.prepare("SELECT id, casa_id FROM jogos WHERE ref = 'T01' AND teste = 1").first<{ id: number; casa_id: number }>())!;
    const j = (await env.DB.prepare('SELECT id FROM jogadores WHERE equipa_id = ?1 LIMIT 1').bind(t.casa_id).first<{ id: number }>())!;
    await expect(
      env.DB.prepare("INSERT INTO fichas (jogo_id, equipa_id, jogador_id, criado_em, criado_por, teste) VALUES (?1, ?2, ?3, 'x', 'x', 0)").bind(t.id, t.casa_id, j.id).run(),
    ).rejects.toThrow();
  });
});
