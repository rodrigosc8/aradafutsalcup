// Páginas de equipa (/equipas/<slug>) e de jogo (/jogos/<ref>): um modelo por tipo, servido pelo
// Worker com o título e as meta de partilha da D1; 404 para o que não existe, para endereços mal
// formados e antes da fase 'torneio'. Também: cronologia pública (/api/jogo/<ref>) e o .ics.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { caminhoJogo, refDeCaminho, slugDe, slugValido } from '../worker/enderecos';
import { esquecerFase } from '../worker/fase';
import { calendarioJogo } from '../worker/paginas';
import { lerTorneioCompleto } from '../worker/torneio';
import { darPerfil, escrever, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

async function mudarFase(fase: string) {
  await env.DB.prepare("UPDATE config SET valor = ?1 WHERE chave = 'fase'").bind(fase).run();
  esquecerFase();
}
const limparCache = async (...caminhos: string[]) => {
  for (const c of caminhos) await caches.default.delete(`https://aradafutsalcup.pt${c}`);
};
const jogo = async (ref: string) =>
  (await env.DB.prepare('SELECT id, casa_id, fora_id FROM jogos WHERE ref = ?1 AND teste = 0').bind(ref).first<{ id: number; casa_id: number; fora_id: number }>())!;
const equipa = async (ref: string) =>
  (await env.DB.prepare('SELECT id, nome, sigla, slug FROM equipas WHERE ref = ?1 AND teste = 0').bind(ref).first<{ id: number; nome: string; sigla: string; slug: string }>())!;
const titulo = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1];
const meta = (html: string, prop: string) => new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`).exec(html)?.[1];

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Endereços', () => {
  it('slug a partir do nome: minúsculas, sem acentos nem pontos, hífenes', () => {
    expect(slugDe('Arada Atlético Clube')).toBe('arada-atletico-clube');
    expect(slugDe('Últimos do Bar')).toBe('ultimos-do-bar');
    expect(slugDe('G.D.C. Guilhovai')).toBe('gdc-guilhovai');
    expect(slugDe('  Teste -- "<b>" & Cª  ')).toBe('teste-b-ca');
    expect(slugValido('arada-atletico-clube')).toBe(true);
    for (const mau of ['', 'Arada', 'a--b', '-a', 'a-', 'a_b', 'a.b', 'a/b', 'á', 'x'.repeat(61)]) expect(slugValido(mau)).toBe(false);
  });
  it('referência do jogo <-> endereço, um só endereço por jogo', () => {
    const pares: [string, string][] = [['G01', 'g01'], ['G22', 'g22'], ['Q1', 'q1'], ['Q4', 'q4'], ['M1', 'meia-1'], ['M2', 'meia-2'], ['T', '3-lugar'], ['F', 'final']];
    for (const [ref, c] of pares) {
      expect(caminhoJogo(ref)).toBe(c);
      expect(refDeCaminho(c)).toBe(ref);
    }
    for (const mau of ['G01', 'm1', 'f', 't', 'meia1', 'final-', '3lugar', 'g01/', '', 'g%30']) expect(refDeCaminho(mau)).toBeNull();
  });
  it('as 13 equipas reais têm slug único, igual ao calculado a partir do nome', async () => {
    const r = await env.DB.prepare('SELECT nome, slug FROM equipas WHERE teste = 0').all<{ nome: string; slug: string }>();
    expect(r.results).toHaveLength(13);
    expect(new Set(r.results.map((e) => e.slug)).size).toBe(13);
    for (const e of r.results) expect(e.slug).toBe(slugDe(e.nome));
  });
  it('a D1 recusa slugs repetidos ou mal formados', async () => {
    const a1 = await equipa('A1');
    await expect(env.DB.prepare("UPDATE equipas SET slug = 'Arada' WHERE id = ?1").bind(a1.id).run()).rejects.toThrow();
    await expect(env.DB.prepare("UPDATE equipas SET slug = 'a--b' WHERE id = ?1").bind(a1.id).run()).rejects.toThrow();
    await expect(env.DB.prepare("UPDATE equipas SET slug = 'soccerbock' WHERE id = ?1").bind(a1.id).run()).rejects.toThrow();
  });
});

describe('Antes da fase torneio', () => {
  it("em 'pre-sorteio' as páginas, a cronologia e o .ics dão 404", async () => {
    for (const c of ['/equipas/arada-atletico-clube', '/jogos/g01', '/jogos/final', '/api/jogo/g01', '/api/calendario/g01.ics']) {
      const r = await pedir(c);
      expect(r.status, c).toBe(404);
      expect(await r.text()).not.toContain('Arada Atlético Clube');
    }
  });
  it('com a pré-visualização do torneio, abrem (privadas e com a faixa)', async () => {
    const cookie = ((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, { chave: null })).headers.get('Set-Cookie') ?? '').split(';')[0];
    const r = await pedir('/equipas/arada-atletico-clube', { headers: { Cookie: cookie } });
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toBe('private, no-store');
    const html = await r.text();
    expect(titulo(html)).toBe('Arada Atlético Clube · Abílio Pinto Futsal Cup');
    expect(html).toContain('faixa-previsualizacao');
    // Sem o cookie, continua 404.
    expect((await pedir('/equipas/arada-atletico-clube')).status).toBe(404);
  });
});

describe('Fase torneio', () => {
  beforeEach(async () => {
    await mudarFase('torneio');
    await limparCache('/equipas/arada-atletico-clube', '/jogos/g01', '/api/jogo/g01', '/api/calendario/g01.ics', '/jogos/final');
  });

  it('página de uma equipa: título, descrição, canonical e a CSP das páginas do torneio', async () => {
    const r = await pedir('/equipas/arada-atletico-clube');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toContain('text/html');
    expect(r.headers.get('Cache-Control')).toMatch(/^public, max-age=5\b/);
    const html = await r.text();
    expect(titulo(html)).toBe('Arada Atlético Clube · Abílio Pinto Futsal Cup');
    expect(meta(html, 'og:title')).toBe('Arada Atlético Clube · Abílio Pinto Futsal Cup');
    expect(meta(html, 'og:description')).toBe('Grupo A · Jogos, resultados e plantel.');
    expect(meta(html, 'og:url')).toBe('https://aradafutsalcup.pt/equipas/arada-atletico-clube');
    expect(html).toContain('<link rel="canonical" href="https://aradafutsalcup.pt/equipas/arada-atletico-clube">');
    // A mesma CSP (com os mesmos hashes) que as outras páginas do torneio: os scripts não mudaram.
    const indice = await pedir('/equipas');
    expect(r.headers.get('Content-Security-Policy')).toBe(indice.headers.get('Content-Security-Policy'));
    expect(r.headers.get('Content-Security-Policy')).not.toContain('unsafe-inline');
    // Com barra final, a mesma página.
    expect((await pedir('/equipas/arada-atletico-clube/')).status).toBe(200);
  });

  it('o modelo é o mesmo ficheiro para todas: só o título e as meta mudam', async () => {
    const a = await (await pedir('/equipas/arada-atletico-clube')).text();
    const b = await (await pedir('/equipas/soccerbock')).text();
    const sem = (h: string) => h.replace(/<title>[^<]*<\/title>/, '').replace(/<meta (?:property|name)="(?:og:title|og:description|og:url|description)" content="[^"]*"/g, '').replace(/<link rel="canonical" href="[^"]*">/, '');
    expect(sem(a)).toBe(sem(b));
    const scripts = (h: string) => [...h.matchAll(/<script[^>]*>[\s\S]*?<\/script>|<style[^>]*>[\s\S]*?<\/style>/g)].map((m) => m[0]);
    const modelo = await (await env.ASSETS.fetch(new Request('https://aradafutsalcup.pt/v/torneio/equipas/modelo/'))).text();
    expect(scripts(a)).toEqual(scripts(modelo));
  });

  it('slug ou ref inexistente ou mal formado: 404', async () => {
    const maus = [
      '/equipas/nao-existe',
      '/equipas/modelo',
      '/equipas/Arada-Atletico-Clube',
      '/equipas/arada--atletico-clube',
      '/equipas/arada-atletico-clube/plantel',
      '/equipas/arada-atl%C3%A9tico-clube',
      '/equipas/%61rada-atletico-clube',
      '/equipas/..%2Fadmin',
      '/jogos/g99',
      '/jogos/g00',
      '/jogos/modelo',
      '/jogos/G01',
      '/jogos/m1',
      '/jogos/meia-3',
      '/jogos/f',
      '/jogos/q1', // as eliminatórias ainda não estão publicadas: o jogo não existe
      '/jogos/g01.ics',
      '/jogos/g01/x',
      '/api/jogo/g99',
      '/api/jogo/G01',
      '/api/calendario/g99.ics',
      '/api/calendario/..%2Fg01.ics',
    ];
    for (const c of maus) {
      const r = await pedir(c);
      expect(r.status, c).toBe(404);
    }
  });

  it('caracteres estranhos no endereço não entram no HTML', async () => {
    for (const c of ['/equipas/%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E', '/jogos/%3Cimg%20src%3Dx%3E', "/equipas/a'onmouseover='x", '/jogos/g01%22%3E']) {
      const r = await pedir(c);
      expect(r.status, c).toBe(404);
      const html = await r.text();
      expect(html).not.toMatch(/<script>alert|<img src=x>|onmouseover='x|g01">/);
    }
  });

  it('nomes vindos da D1 entram escapados nas meta e no título', async () => {
    const a1 = await equipa('A1');
    await env.DB.prepare('UPDATE equipas SET nome = ?1 WHERE id = ?2').bind('Arada "<b>x</b>" & Cª', a1.id).run();
    const html = await (await pedir('/equipas/arada-atletico-clube')).text();
    expect(html).not.toContain('<b>x</b>');
    expect(html).not.toMatch(/content="Arada "/);
    expect(titulo(html)).toBe('Arada "&lt;b&gt;x&lt;/b&gt;" &amp; Cª · Abílio Pinto Futsal Cup');
    expect(meta(html, 'og:title')).toBe('Arada &quot;&lt;b&gt;x&lt;/b&gt;&quot; &amp; Cª · Abílio Pinto Futsal Cup');
  });

  it('página de um jogo: título e descrição de partilha mudam com o resultado', async () => {
    const [a1, a2] = [await equipa('A1'), await equipa('A2')];
    let html = await (await pedir('/jogos/g01')).text();
    expect(titulo(html)).toBe(`${a1.nome} × ${a2.nome} · Abílio Pinto Futsal Cup`);
    expect(meta(html, 'og:description')).toBe('Seg 21 dez, 19:30 · Grupo A · Pavilhão de Arada');
    expect(meta(html, 'og:url')).toBe('https://aradafutsalcup.pt/jogos/g01');

    const j = await jogo('G01');
    const ev = env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, criado_em, criado_por) VALUES (?1, 'golo-sem-marcador', ?2, 'x', 'mesa')");
    await env.DB.batch([ev.bind(j.id, j.casa_id), ev.bind(j.id, j.casa_id), ev.bind(j.id, j.fora_id)]);
    await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(j.id).run();
    await limparCache('/jogos/g01');
    html = await (await pedir('/jogos/g01')).text();
    expect(titulo(html)).toBe(`${a1.sigla} 2–1 ${a2.sigla} (a decorrer) · Abílio Pinto Futsal Cup`);
    // Jogo começado: a contagem e o calendário saem escondidos do servidor (sem saltos de layout).
    expect(html).toMatch(/data-contagem[^>]* hidden/);
    expect(html).toMatch(/data-calendario[^>]* hidden/);

    await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(j.id).run();
    await limparCache('/jogos/g01');
    html = await (await pedir('/jogos/g01')).text();
    expect(titulo(html)).toBe(`${a1.sigla} 2–1 ${a2.sigla} · Abílio Pinto Futsal Cup`);
    expect(meta(html, 'og:title')).toBe(`${a1.sigla} 2–1 ${a2.sigla} · Abílio Pinto Futsal Cup`);
    // A página da equipa também: posição e pontos na descrição.
    await limparCache('/equipas/arada-atletico-clube');
    const eq = await (await pedir('/equipas/arada-atletico-clube')).text();
    expect(meta(eq, 'og:description')).toBe('Grupo A · 1.º lugar, 3 pontos · Jogos, resultados e plantel.');
  });

  it('cronologia pública: sem anulações nem acontecimentos anulados', async () => {
    const j = await jogo('G01');
    await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(j.id).run();
    const ins = (tipo: string, equipaId: number, minuto: number, anula: number | null = null) =>
      env.DB.prepare('INSERT INTO eventos (jogo_id, tipo, equipa_id, minuto, criado_em, criado_por, anula_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING id')
        .bind(j.id, tipo, equipaId, minuto, 'x', 'mesa', anula)
        .first<{ id: number }>();
    const g1 = await ins('golo-sem-marcador', j.casa_id, 3);
    const amarelo = await ins('amarelo', j.fora_id, 7);
    await ins('anulacao', j.fora_id, 7, amarelo!.id);
    await ins('autogolo', j.fora_id, 12);
    const r = await pedir('/api/jogo/g01');
    expect(r.status).toBe(200);
    const corpo = (await r.json()) as { cronologia: { id: number; tipo: string; minuto: number }[] };
    expect(corpo.cronologia.map((a) => [a.tipo, a.minuto])).toEqual([
      ['golo-sem-marcador', 3],
      ['autogolo', 12],
    ]);
    expect(corpo.cronologia[0].id).toBe(g1!.id);
    expect(JSON.stringify(corpo)).not.toMatch(/criado_por|mesa|anula/);
  });

  it('.ics: hora de Lisboa, duração da fase, texto escapado', async () => {
    const r = await pedir('/api/calendario/g01.ics');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toBe('text/calendar; charset=utf-8');
    expect(r.headers.get('Content-Disposition')).toBe('attachment; filename="jogo-g01.ics"');
    const ics = await r.text();
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('\r\nTZID:Europe/Lisbon\r\n');
    // 21/12 às 19:30 em Lisboa (UTC+0 no inverno); grupos: 40 minutos.
    expect(ics).toContain('\r\nDTSTART;TZID=Europe/Lisbon:20261221T193000\r\n');
    expect(ics).toContain('\r\nDTEND;TZID=Europe/Lisbon:20261221T201000\r\n');
    expect(ics).toContain('\r\nUID:jogo-g01@aradafutsalcup.pt\r\n');
    expect(ics).toContain('\r\nURL:https://aradafutsalcup.pt/jogos/g01\r\n');
    // Linhas de até 75 octetos.
    for (const l of ics.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);

    // No verão, Lisboa é UTC+1; um jogo sem hora fica o dia inteiro; vírgulas e ponto e vírgula escapados.
    const lidos = await lerTorneioCompleto(env, false);
    const base = lidos.dados.jogos.find((x) => x.ref === 'G01')!;
    const verao = calendarioJogo(lidos, { ...base, inicio: '2026-07-01T18:00:00Z', local: 'Pavilhão; sala 1, piso 0' });
    expect(verao).toContain('DTSTART;TZID=Europe/Lisbon:20260701T190000');
    expect(verao).toContain('LOCATION:Pavilhão\\; sala 1\\, piso 0');
    const semHora = calendarioJogo(lidos, { ...base, inicio: '2026-12-27' });
    expect(semHora).toContain('DTSTART;VALUE=DATE:20261227');
    expect(semHora).toContain('DTEND;VALUE=DATE:20261228');
  });

  it('jogos das eliminatórias publicadas: endereços estáveis e origens no título', async () => {
    const r = await escrever('/api/admin/eliminatorias/guardar', { publicar: true, regra: (await import('../worker/eliminatorias')).PROPOSTA });
    expect(r.status).toBe(200);
    await limparCache('/jogos/final', '/jogos/meia-1');
    const meia = await pedir('/jogos/meia-1');
    expect(meia.status).toBe(200);
    const html = await meia.text();
    expect(titulo(html)).toBe('Meia 1: Vencedor Q1 × Vencedor Q2 · Abílio Pinto Futsal Cup');
    expect(meta(html, 'og:description')).toBe('Dom 27 dez, hora a confirmar · Meias-finais (Meia 1) · Pavilhão de Arada');
    for (const c of ['/jogos/q1', '/jogos/q4', '/jogos/meia-2', '/jogos/3-lugar', '/jogos/final']) expect((await pedir(c)).status, c).toBe(200);
    const ics = await (await pedir('/api/calendario/final.ics')).text();
    expect(ics).toContain('DTSTART;VALUE=DATE:20261227');
  });
});
