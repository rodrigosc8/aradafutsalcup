// Cache das páginas que dependem da fase: quem já tem uma versão guardada (boa ou antiga) tem de
// receber sempre a da fase atual, e nenhum 404 pode ser reaproveitado pelo navegador.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CACHE_CURTA, CACHE_PAGINAS } from '../worker/cache-paginas';
import { esquecerFase } from '../worker/fase';
import { pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const PAGINAS = ['/', '/jogos/', '/grupos/', '/equipas/', '/taca-da-cerveja/', '/regulamento/'];
async function mudarFase(fase: string) {
  await env.DB.prepare("UPDATE config SET valor = ?1 WHERE chave = 'fase'").bind(fase).run();
  esquecerFase();
}
const ver = (c: string, etag?: string | null) => pedir(c, { redirect: 'manual', headers: etag ? { 'If-None-Match': etag } : {} });
const titulo = (h: string) => /<title>([^<]*)/.exec(h)?.[1];

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  for (const c of ['/equipas/nagana-fc', '/jogos/g01', '/api/torneio', '/api/jogo/g01']) await caches.default.delete(`https://aradafutsalcup.pt${c}`);
});
afterEach(() => vi.restoreAllMocks());

describe('Cache das páginas', () => {
  it('404 na fase "torneio": desenho do torneio, código 404, sem ETag e max-age=0; "Antes do sorteio" fica como estava', async () => {
    const rotas = ['/nao-existe', '/jogos/zz9', '/equipas/nao-ha-esta', '/jogos/g99', '/v/torneio/', '/v/torneio/404', '/grupos/a/b'];
    await mudarFase('torneio');
    const etagAntigo = (await env.ASSETS.fetch(new Request('https://aradafutsalcup.pt/v/torneio/404'))).headers.get('ETag');
    for (const c of rotas) {
      const r = await ver(c, etagAntigo);
      expect(r.status, c).toBe(404);
      expect(r.headers.get('Cache-Control'), c).toBe(CACHE_PAGINAS);
      expect(r.headers.get('ETag'), c).toBeNull();
      expect(r.headers.get('Content-Security-Policy'), c).toBeTruthy();
      const html = await r.text();
      expect(html, c).toContain('Esta página não existe');
      for (const href of ['href="/"', 'href="/jogos"', 'href="/equipas"']) expect(html, `${c} ${href}`).toContain(href);
      expect(html, c).not.toContain('Fora de jogo');
      expect(html, c).not.toContain('/api/torneio'); // não pede dados
      expect(html, c).toMatch(/<meta name="robots" content="noindex/);
    }
    const h = await pedir('/nao-existe', { method: 'HEAD' });
    expect(h.status).toBe(404);
    // Em "Antes do sorteio", a 404 de sempre.
    await mudarFase('pre-sorteio');
    for (const c of ['/nao-existe', '/jogos/g01', '/v/torneio/404']) {
      const r = await ver(c);
      expect(r.status, c).toBe(404);
      const html = await r.text();
      expect(html, c).toContain('Fora de jogo');
      expect(html, c).not.toContain('O endereço pode estar errado');
    }
  });

  it('quem volta com a página atual guardada recebe 304, nunca a versão de outra fase', async () => {
    await mudarFase('torneio');
    for (const c of PAGINAS) {
      const r = await ver(c);
      expect(r.status, c).toBe(200);
      expect(r.headers.get('Cache-Control'), c).toBe(CACHE_PAGINAS);
      await r.text();
      const etag = r.headers.get('ETag')!;
      for (const e of [etag, `W/${etag}`, `"outra", ${etag}`]) {
        const de_novo = await ver(c, e);
        expect(de_novo.status, `${c} ${e}`).toBe(304);
        expect(de_novo.headers.get('ETag')).toBe(etag);
        expect(de_novo.headers.get('Cache-Control')).toBe(CACHE_PAGINAS);
        expect(de_novo.headers.get('Content-Security-Policy')).toBe(r.headers.get('Content-Security-Policy'));
      }
    }
  });

  it('quem tem guardada a versão da outra fase recebe logo a nova, nos dois sentidos', async () => {
    for (const [antes, depois] of [['pre-sorteio', 'torneio'], ['torneio', 'pre-sorteio']]) {
      for (const c of PAGINAS) {
        await mudarFase(antes);
        const velha = await ver(c);
        const tVelho = titulo(await velha.text());
        const etag = velha.headers.get('ETag') ?? (await env.ASSETS.fetch(new Request(`https://aradafutsalcup.pt${c}`, { redirect: 'manual' }))).headers.get('ETag');
        await mudarFase(depois);
        const nova = await ver(c, etag);
        const limpa = await ver(c);
        expect(nova.status, `${c} ${antes}→${depois}`).toBe(limpa.status);
        const corpo = await nova.text();
        expect(corpo, c).toBe(await limpa.text());
        if (nova.status === 200 && velha.status === 200 && c === '/') expect(titulo(corpo)).not.toBe(tVelho);
      }
    }
  });

  it('os 404 não se guardam nem se confirmam: sem ETag, e abrem assim que a fase muda', async () => {
    const naoHa = await env.ASSETS.fetch(new Request('https://aradafutsalcup.pt/nao-existe'));
    const etag404 = naoHa.headers.get('ETag');
    await naoHa.text();
    const rotas = ['/equipas', '/equipas/nagana-fc', '/jogos/g01', '/taca-da-cerveja', '/nao-existe', '/v/torneio/'];
    for (const c of rotas) {
      const r = await ver(c, etag404);
      expect(r.status, c).toBe(404);
      expect(r.headers.get('Cache-Control'), c).toBe(CACHE_PAGINAS);
      expect(r.headers.get('ETag'), c).toBeNull();
      await r.text();
    }
    await mudarFase('torneio');
    for (const c of ['/equipas/', '/equipas/nagana-fc', '/jogos/g01', '/taca-da-cerveja/']) {
      const r = await ver(c, etag404);
      expect(r.status, c).toBe(200);
      await r.text();
    }
  });

  it('páginas de equipa e de jogo e a API: no navegador, 30 s no máximo', async () => {
    await mudarFase('torneio');
    for (const c of ['/equipas/nagana-fc', '/jogos/g01', '/api/torneio', '/api/jogo/g01']) {
      const r = await ver(c);
      expect(r.status, c).toBe(200);
      expect(r.headers.get('Cache-Control'), c).toBe(CACHE_CURTA);
      await r.text();
    }
  });

  it('da cache da Cloudflare sai sempre a cache curta, mesmo que a zona a troque por 4 h', async () => {
    await mudarFase('torneio');
    for (const c of ['/equipas/nagana-fc', '/jogos/g01', '/api/torneio', '/api/estado', '/api/jogo/g01']) {
      const chave = new Request(`https://aradafutsalcup.pt${c}`);
      await caches.default.put(chave, new Response('guardada', { headers: { 'Cache-Control': 'public, max-age=14400, stale-while-revalidate=25' } }));
      // ?c= não cria outra entrada na cache; só o ?v= do direto.
      const r = await ver(c.startsWith('/api/') ? `${c}?c=2` : c);
      expect(await r.text(), c).toBe('guardada');
      expect(r.headers.get('Cache-Control'), c).toBe(CACHE_CURTA);
      await caches.default.delete(chave);
    }
  });

  it('/jogos e /equipas abrem logo, sem redirecionar', async () => {
    await mudarFase('torneio');
    for (const c of ['/jogos', '/grupos', '/equipas', '/taca-da-cerveja', '/regulamento']) {
      const r = await ver(c);
      expect(r.status, c).toBe(200);
      await r.text();
      expect((await ver(c, r.headers.get('ETag'))).status, c).toBe(304);
    }
  });
});
