// Páginas dos grupos (/grupos/<letra>): o Worker serve o modelo só para grupos que existem, com o
// título e as meta do grupo; o grupo de teste (H) nunca aparece ao público. E as contas da página:
// jornadas, selos "Apurado" / "Eliminado" (só quando é certo, só pelos pontos) e números do grupo.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { jornadas, numerosGrupo, selos, type JogoGrupo } from '../worker/grupo-dados';
import { darPerfil, escrever, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

async function mudarFase(fase: string) {
  await env.DB.prepare("UPDATE config SET valor = ?1 WHERE chave = 'fase'").bind(fase).run();
  esquecerFase();
}
const titulo = (h: string) => /<title>([^<]*)/.exec(h)?.[1];
const meta = (h: string, p: string) => new RegExp(`<meta property="${p}" content="([^"]*)"`).exec(h)?.[1];

describe('Rota /grupos/<letra>', () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
    simularAccess();
    await darPerfil('admin@exemplo.pt', 'admin');
    for (const c of ['/grupos/a', '/grupos/b', '/grupos/h']) await caches.default.delete(`https://aradafutsalcup.pt${c}`);
    await mudarFase('torneio');
  });

  it('grupos que existem: 200, com título, descrição e endereço do grupo', async () => {
    const grupos = (await env.DB.prepare("SELECT DISTINCT grupo FROM equipas WHERE teste = 0 AND grupo IS NOT NULL ORDER BY grupo").all<{ grupo: string }>()).results.map((g) => g.grupo);
    expect(grupos.length).toBeGreaterThan(0);
    for (const g of grupos) {
      for (const c of [`/grupos/${g.toLowerCase()}`, `/grupos/${g.toLowerCase()}/`]) {
        const r = await pedir(c);
        expect(r.status, c).toBe(200);
        expect(r.headers.get('Content-Security-Policy'), c).toBeTruthy();
        const h = await r.text();
        expect(titulo(h)).toBe(`Grupo ${g} · Abílio Pinto Futsal Cup`);
        expect(meta(h, 'og:url')).toBe(`https://aradafutsalcup.pt/grupos/${g.toLowerCase()}`);
        expect(meta(h, 'og:description')).toMatch(new RegExp(`^Classificação, jogos, marcadores e números do Grupo ${g}: `));
      }
    }
  });

  it('grupos que não existem e endereços mal feitos: 404', async () => {
    for (const c of ['/grupos/z', '/grupos/A', '/grupos/ab', '/grupos/modelo', '/grupos/1', '/grupos/a/b', '/grupos/%61']) {
      expect((await pedir(c)).status, c).toBe(404);
    }
  });

  it('antes do sorteio não há páginas de grupo', async () => {
    await mudarFase('pre-sorteio');
    expect((await pedir('/grupos/a', { redirect: 'manual' })).status).not.toBe(200);
  });

  it('o grupo do jogo a fingir (H) nunca é público; só na pré-visualização', async () => {
    expect((await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' })).status).toBe(200);
    expect((await pedir('/grupos/h')).status).toBe(404);
    const a = await (await pedir('/grupos/a')).text();
    for (const s of ['Teste Azul', 'Teste Laranja']) expect(a).not.toContain(s);
    const cookie = ((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, { chave: null })).headers.get('Set-Cookie') ?? '').split(';')[0];
    expect((await pedir('/grupos/h', { headers: { Cookie: cookie } })).status).toBe(200);
    expect((await escrever('/api/admin/teste/apagar', {})).status).toBe(200);
  });
});

describe('Contas do grupo', () => {
  let id = 0;
  const jogo = (jornada: number, casa: number, fora: number, golos: [number, number] | null): JogoGrupo => ({
    id: ++id,
    inicio: `2026-12-2${jornada}T19:00:00Z`,
    fase: 'grupos',
    grupo: 'A',
    jornada,
    casa,
    fora,
    estado: golos ? 'terminado' : 'agendado',
    golos,
    penaltis: null,
  });
  // 4 equipas (1 a 4), todos contra todos em 3 jornadas.
  const linha = (equipa: number, jogos: number, pontos: number, gm = 0, gs = 0) => ({ equipa, jogos, pontos, golosMarcados: gm, golosSofridos: gs });

  it('jornadas jogadas e por jogar', () => {
    const js = [jogo(1, 1, 2, [1, 0]), jogo(1, 3, 4, [2, 2]), jogo(2, 1, 3, [3, 0]), jogo(2, 2, 4, null), jogo(3, 1, 4, null), jogo(3, 2, 3, null)];
    expect(jornadas(js, 'A')).toMatchObject({ jogadas: 1, porJogar: 2 });
    expect(jornadas(js, 'B')).toMatchObject({ jogadas: 0, porJogar: 0 });
  });

  it('Apurado só quando nenhuma combinação de resultados o tira (empates em pontos contam contra)', () => {
    // Depois de 2 jornadas: 1 tem 6, 2 tem 3, 3 tem 1, 4 tem 1. Falta 1 jogo a cada. Passam 2.
    const js = [jogo(1, 1, 2, [1, 0]), jogo(1, 3, 4, [2, 2]), jogo(2, 1, 3, [3, 0]), jogo(2, 2, 4, [1, 0]), jogo(3, 1, 4, null), jogo(3, 2, 3, null)];
    const g = { grupo: 'A', apurados: 2, repescagem: null, linhas: [linha(1, 2, 6), linha(2, 2, 3), linha(3, 2, 1), linha(4, 2, 1)] };
    const s = selos(g, js);
    // 1: só a 2 pode chegar aos 6 (máx. 6) -> apurado. 2: 3 e 4 chegam a 4 -> nada. 3 e 4 (máx. 4): só a 1 tem mais -> nada.
    expect(Object.fromEntries(s)).toEqual({ 1: 'apurado' });
  });

  it('Eliminado quando já há equipas suficientes com mais pontos do que o máximo possível; a repescagem conta', () => {
    // Fim da 2.ª jornada: 1 e 2 com 6, 3 e 4 com 0; falta 1 jogo a cada (1x2 e 3x4).
    const js = [jogo(1, 1, 3, [1, 0]), jogo(1, 2, 4, [2, 0]), jogo(2, 1, 4, [3, 0]), jogo(2, 2, 3, [1, 0]), jogo(3, 1, 2, null), jogo(3, 3, 4, null)];
    const linhas = [linha(1, 2, 6), linha(2, 2, 6), linha(3, 2, 0), linha(4, 2, 0)];
    expect(Object.fromEntries(selos({ grupo: 'A', apurados: 2, repescagem: null, linhas }, js))).toEqual({ 1: 'apurado', 2: 'apurado', 3: 'eliminado', 4: 'eliminado' });
    // Com repescagem do 3.º: o 3.º lugar ainda pode passar, por isso 3 e 4 não estão eliminados.
    expect(Object.fromEntries(selos({ grupo: 'A', apurados: 2, repescagem: 3, linhas }, js))).toEqual({ 1: 'apurado', 2: 'apurado' });
    // Sem regra das eliminatórias publicada: nenhum selo.
    expect(selos({ grupo: 'A', apurados: null, repescagem: null, linhas }, js).size).toBe(0);
  });

  it('números: golos, média, maior vitória, mais marcados e menos sofridos (só jogos terminados do grupo)', () => {
    const js = [jogo(1, 1, 2, [5, 1]), jogo(1, 3, 4, [2, 2]), jogo(2, 1, 3, [1, 0]), jogo(2, 2, 4, null)];
    const g = { grupo: 'A', apurados: 2, repescagem: null, linhas: [linha(1, 2, 6, 6, 1), linha(3, 2, 1, 2, 3), linha(4, 1, 1, 2, 2), linha(2, 1, 0, 1, 5)] };
    const n = numerosGrupo(g, js);
    expect(n).toMatchObject({ jogos: 3, golos: 11, maisMarcados: { equipas: [1], golos: 6 }, menosSofridos: { equipas: [1], golos: 1 } });
    expect(n.media).toBeCloseTo(11 / 3);
    expect(n.maiorVitoria?.golos).toEqual([5, 1]);
    expect(n.aDecorrer).toBe(0);
  });

  it('golos e cartões contam da mesma maneira: terminados e a decorrer (com a nota), nunca os por jogar', () => {
    const vivo = { ...jogo(2, 2, 4, [2, 0]), estado: 'a-decorrer', cartoes: [1, 1] as [number, number] };
    const js = [{ ...jogo(1, 1, 2, [5, 1]), cartoes: [3, 0] as [number, number] }, vivo, { ...jogo(3, 1, 4, null), cartoes: [9, 9] as [number, number] }];
    const g = { grupo: 'A', apurados: 2, repescagem: null, linhas: [linha(1, 1, 3, 5, 1), linha(2, 1, 0, 1, 5), linha(4, 0, 0)] };
    const n = numerosGrupo(g, js);
    expect(n).toMatchObject({ jogos: 2, aDecorrer: 1, golos: 8, amarelos: 4, vermelhos: 1, media: 4 });
    // A maior vitória só entre os terminados.
    expect(n.maiorVitoria?.golos).toEqual([5, 1]);
  });
});
