// GET /api/torneio e /api/cores.css: dados públicos do torneio, calculados a partir da base de dados.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { classificar } from '../worker/torneio';
import { darPerfil, escrever, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

interface Resposta {
  fase: string;
  previsualizacao: boolean;
  equipas?: { id: number; nome: string; sigla: string; grupo: string }[];
  jogos?: { id: number; ref: string; estado: string; golos: [number, number] | null; casa: number; fora: number; cartoes?: [number, number] }[];
  grupos?: { grupo: string; apurados: number | null; linhas: { equipa: number; pontos: number; jogos: number; porSortear?: boolean }[] }[];
  jogadores?: Record<string, unknown>[];
  eliminatorias?: unknown;
}

async function mudarFase(fase: string) {
  await env.DB.prepare("UPDATE config SET valor = ?1 WHERE chave = 'fase'").bind(fase).run();
  esquecerFase();
}
const ler = async (init: RequestInit = {}) => (await (await pedir('/api/torneio', init)).json()) as Resposta;
const idDe = async (ref: string) =>
  (await env.DB.prepare('SELECT id FROM equipas WHERE ref = ?1 AND teste = 0').bind(ref).first<{ id: number }>())!.id;
const jogo = async (ref: string) =>
  (await env.DB.prepare('SELECT id, casa_id, fora_id FROM jogos WHERE ref = ?1').bind(ref).first<{ id: number; casa_id: number; fora_id: number }>())!;

async function golos(ref: string, casa: number, fora: number, terminar = true) {
  const j = await jogo(ref);
  const ev = env.DB.prepare(
    "INSERT INTO eventos (jogo_id, tipo, equipa_id, criado_em, criado_por) VALUES (?1, 'golo-sem-marcador', ?2, 'x', 'mesa')",
  );
  const d = [...Array(casa).fill(j.casa_id), ...Array(fora).fill(j.fora_id)].map((e) => ev.bind(j.id, e));
  if (d.length) await env.DB.batch(d);
  if (terminar) await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(j.id).run();
}

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /api/torneio', () => {
  it('antes da troca de fase não mostra dados (nem as equipas reais)', async () => {
    const r = await ler();
    expect(r.fase).toBe('pre-sorteio');
    expect(r.equipas).toBeUndefined();
    expect(r.jogos).toBeUndefined();
  });

  it('na fase torneio: 13 equipas, 22 jogos e 3 grupos, tudo a partir dos dados', async () => {
    await mudarFase('torneio');
    const resposta = await pedir('/api/torneio');
    expect(resposta.headers.get('Cache-Control')).toBe('public, max-age=5, stale-while-revalidate=25');
    const r = (await resposta.json()) as Resposta;
    expect(r.equipas).toHaveLength(13);
    expect(r.jogos).toHaveLength(22);
    expect(r.grupos!.map((g) => [g.grupo, g.linhas.length])).toEqual([['A', 5], ['B', 4], ['C', 4]]);
    expect(r.grupos!.every((g) => g.apurados === null)).toBe(true);
    expect(r.eliminatorias).toBeNull();
    expect(r.jogos!.every((j) => j.golos === null && j.estado === 'agendado')).toBe(true);
  });

  it('não expõe dados que não são públicos (responsável, quem registou, dados de teste)', async () => {
    await mudarFase('torneio');
    await env.DB.prepare("UPDATE equipas SET responsavel_nome = 'Nome Privado' WHERE ref = 'A1'").run();
    await env.DB.prepare(
      "INSERT INTO jogadores (equipa_id, nome, numero) VALUES ((SELECT id FROM equipas WHERE ref = 'A1'), 'Jogador Real', 7)",
    ).run();
    expect((await escrever('/api/admin/fase', { fase: 'pre-sorteio', confirmar: 'pre-sorteio' })).status).toBe(200);
    expect((await escrever('/api/admin/teste/carregar', {})).status).toBe(200);
    await mudarFase('torneio');
    const texto = await (await pedir('/api/torneio')).text();
    expect(texto).not.toContain('Nome Privado');
    expect(texto).not.toContain('mesa');
    expect(texto).not.toContain('Javalis'); // equipa dos dados de teste
    const r = JSON.parse(texto) as Resposta;
    expect(r.equipas).toHaveLength(13);
    expect(Object.keys(r.jogadores![0]).sort()).toEqual(['amarelos', 'equipa', 'foto', 'golos', 'id', 'nome', 'numero', 'vermelhos']);
  });

  it('resultado e classificação a partir dos acontecimentos (autogolo e anulações incluídos)', async () => {
    await mudarFase('torneio');
    const j = await jogo('G01'); // A1–A2
    const ev = (tipo: string, equipa: number) =>
      env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, criado_em, criado_por) VALUES (?1, ?2, ?3, 'x', 'mesa') RETURNING id")
        .bind(j.id, tipo, equipa)
        .first<{ id: number }>();
    await ev('golo-sem-marcador', j.casa_id);
    await ev('autogolo', j.casa_id); // conta para A2
    const anulado = await ev('golo-sem-marcador', j.fora_id);
    await env.DB.prepare(
      "INSERT INTO eventos (jogo_id, tipo, criado_em, criado_por, anula_id) VALUES (?1, 'anulacao', 'x', 'mesa', ?2)",
    ).bind(j.id, anulado!.id).run();
    await ev('golo-sem-marcador', j.fora_id);
    await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(j.id).run();

    let r = await ler();
    expect(r.jogos!.find((x) => x.ref === 'G01')!.golos).toEqual([1, 2]);
    // A decorrer: ainda não conta para a classificação.
    expect(r.grupos![0].linhas.every((l) => l.jogos === 0)).toBe(true);

    await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(j.id).run();
    await caches.default.delete('https://aradafutsalcup.pt/api/torneio');
    r = await ler();
    const a = r.grupos![0];
    expect(a.linhas[0]).toMatchObject({ equipa: await idDe('A2'), pontos: 3, jogos: 1 });
    // A5 folga nesta jornada: continua com 0 jogos.
    expect(a.linhas.find((l) => l.equipa === -1)).toBeUndefined();
    expect(a.linhas.filter((l) => l.jogos === 0)).toHaveLength(3);
  });

  it('cartões por jogo [amarelos, vermelhos]: 2.º amarelo conta como amarelo; anulados não contam; sem cartões, sem campo', async () => {
    await mudarFase('torneio');
    const j = await jogo('G01');
    const ev = (tipo: string, segundo = 0) =>
      env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, criado_em, criado_por, segundo_amarelo) VALUES (?1, ?2, ?3, 'x', 'mesa', ?4) RETURNING id")
        .bind(j.id, tipo, j.casa_id, segundo)
        .first<{ id: number }>();
    await ev('amarelo');
    await ev('vermelho', 1);
    await ev('vermelho');
    const anulado = await ev('amarelo');
    await env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, criado_em, criado_por, anula_id) VALUES (?1, 'anulacao', 'x', 'mesa', ?2)").bind(j.id, anulado!.id).run();
    await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(j.id).run();
    const r = await ler();
    expect(r.jogos!.find((x) => x.ref === 'G01')!.cartoes).toEqual([2, 1]);
    expect(r.jogos!.find((x) => x.ref === 'G02')).not.toHaveProperty('cartoes');
  });

  it('com o cookie de pré-visualização: inclui os dados de teste e nunca a cache partilhada', async () => {
    expect((await escrever('/api/admin/teste/carregar', {})).status).toBe(200);
    const v = await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, { chave: null });
    const cookie = (v.headers.get('Set-Cookie') ?? '').split(';')[0];
    const resposta = await pedir('/api/torneio', { headers: { Cookie: cookie } });
    expect(resposta.headers.get('Cache-Control')).toBe('private, no-store');
    const r = (await resposta.json()) as Resposta;
    expect(r.previsualizacao).toBe(true);
    expect(r.equipas!.length).toBe(13 + 16);
    // Sem cookie, o público continua sem dados (a fase é 'pre-sorteio').
    expect((await ler()).equipas).toBeUndefined();
  });

  it('só aceita GET e HEAD', async () => {
    for (const method of ['POST', 'PUT', 'DELETE']) expect((await pedir('/api/torneio', { method })).status).toBe(405);
  });
});

describe('Classificação: desempates', () => {
  const eq = [1, 2, 3, 4].map((id) => ({ id, posicao: id, nome: `E${id}` }));
  const j = (id: number, casa: number, fora: number, golos: [number, number]) =>
    ({ id, casa, fora, estado: 'terminado', golos }) as const;

  it('confronto direto antes da diferença de golos', () => {
    // 1 e 2 com 3 pontos; 2 ganhou a 1, mas 1 tem melhor diferença de golos.
    const jogos = [j(1, 1, 3, [9, 0]), j(2, 2, 1, [1, 0]), j(3, 2, 4, [0, 5])];
    const l = classificar(eq, jogos.map((x) => ({ ...x, golos: [...x.golos] as [number, number] })), new Map(), null);
    expect(l.map((x) => x.equipa).slice(0, 3)).toEqual([4, 2, 1]);
  });

  it('fair-play: menos cartões passa à frente; empate total fica "por sortear"', () => {
    const jogos = [j(1, 1, 2, [1, 1])];
    const cartoes = new Map([[1, [{ jogo_id: 1, tipo: 'amarelo', equipa_id: 1, jogador_id: null }]]]);
    expect(classificar(eq, jogos.map((x) => ({ ...x, golos: [...x.golos] as [number, number] })), cartoes, null).map((x) => x.equipa).slice(0, 2)).toEqual([2, 1]);
    const empate = classificar(eq, jogos.map((x) => ({ ...x, golos: [...x.golos] as [number, number] })), new Map(), null);
    expect(empate[0].porSortear).toBe(true);
    const sorteado = classificar(eq, jogos.map((x) => ({ ...x, golos: [...x.golos] as [number, number] })), new Map(), [2, 1]);
    expect(sorteado.map((x) => x.equipa).slice(0, 2)).toEqual([2, 1]);
    expect(sorteado[0].porSortear).toBeUndefined();
  });

  it('fair-play: dois amarelos no mesmo jogo contam 1 + 1 (não como vermelho); vermelho direto conta 3', () => {
    const jogos = [j(1, 1, 2, [1, 1]), j(2, 3, 4, [0, 0])];
    const g = () => jogos.map((x) => ({ ...x, golos: [...x.golos] as [number, number] }));
    const ev = (jogo: number, tipo: string, equipa: number, segundo = 0) => ({ jogo_id: jogo, tipo, equipa_id: equipa, jogador_id: 10 * equipa, segundo_amarelo: segundo });
    // 1: amarelo + 2.º amarelo (expulsão) = 2; 2: vermelho direto = 3. Tudo o resto igual: 1 passa à frente.
    const cartoes = new Map([
      [1, [ev(1, 'amarelo', 1), ev(1, 'vermelho', 1, 1), ev(1, 'vermelho', 2)]],
      // 3: três amarelos (3) contra 4: dois amarelos com expulsão (2): 4 passa à frente de 3.
      [2, [ev(2, 'amarelo', 3), ev(2, 'amarelo', 3), ev(2, 'amarelo', 3), ev(2, 'amarelo', 4), ev(2, 'vermelho', 4, 1)]],
    ]);
    const l = classificar(eq, g(), cartoes, null);
    const fp = new Map(l.map((x) => [x.equipa, x.fairPlay]));
    expect([fp.get(1), fp.get(2), fp.get(3), fp.get(4)]).toEqual([2, 3, 3, 2]);
    // 1–1 (mais golos marcados) à frente de 0–0; dentro de cada par, decide o fair-play.
    expect(l.map((x) => x.equipa)).toEqual([1, 2, 4, 3]);
  });
});

describe('GET /api/cores.css', () => {
  it('uma classe por equipa, com a cor e a sigla legível (escura nas cores claras)', async () => {
    expect((await (await pedir('/api/cores.css')).text()).trim()).toBe('');
    await mudarFase('torneio');
    // Até 5 s depois da troca de fase ainda pode vir a versão em cache; aqui limpa-se já.
    await caches.default.delete('https://aradafutsalcup.pt/api/cores.css');
    const r = await pedir('/api/cores.css');
    expect(r.headers.get('Content-Type')).toBe('text/css; charset=utf-8');
    const css = await r.text();
    expect(css.trim().split('\n')).toHaveLength(13);
    expect(css).toContain(`.eq-${await idDe('C2')}.eq-${await idDe('C2')}{--cor:#FFFFFF!important;color:#2A1418!important;outline:1px solid var(--linha)!important;outline-offset:-1px;}`);
    // Amarelo (sigla escura, mas não tão claro): sem contorno.
    expect(css).toContain(`.eq-${await idDe('A2')}.eq-${await idDe('A2')}{--cor:#F2C230!important;color:#2A1418!important;}`);
    expect(css).toContain(`.eq-${await idDe('B3')}.eq-${await idDe('B3')}{--cor:#0D2F6E!important;color:#FFFFFF!important;}`);
  });
});
