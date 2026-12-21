// Worker do site (aradafutsalcup.pt). Corre antes dos static assets só nas páginas, no /api e no
// /admin (ver run_worker_first em wrangler.jsonc); os ficheiros (/_astro, imagens, PDF) continuam a
// ser servidos diretamente.
//
// Páginas públicas:
// - Fase 'pre-sorteio' sem pré-visualização: devolve o static asset tal e qual (os mesmos bytes e
//   os cabeçalhos do _headers, com a cache de cache-paginas.ts).
// - Outras fases: se o build tiver a versão da página para essa fase (/v/<fase>/…), serve essa;
//   se não, a página normal. As versões por fase chegam nas fases seguintes do trabalho.
// - Com o cookie de pré-visualização de um administrador: a fase escolhida, a faixa
//   "PRÉ-VISUALIZAÇÃO" no topo e nunca em cache partilhada.
// Se alguma coisa falhar aqui, a página pública é servida como hoje (plano B).
import { autenticar } from './acesso';
import { api } from './api';
import { faseAtual } from './fase';
import { htmlFaixa, previsualizacao, temCookiePrevisualizacao } from './previsualizacao';
import { media, PREFIXO_MEDIA } from './media';
import { comCacheDePagina, semCondicoes } from './cache-paginas';
import { eVersaoInterna, PREFIXO_VERSOES } from './caminhos';
import { naoExiste, paginaDinamica, rotaDinamica } from './paginas';
import { erro, paginaSimples } from './respostas';
import type { Env, Fase } from './tipos';

export { AoVivo } from './aovivo';


async function versaoDaFase(env: Env, pedido: Request, fase: Fase): Promise<Response | null> {
  if (fase === 'pre-sorteio') return null;
  const url = new URL(pedido.url);
  const prefixo = `${PREFIXO_VERSOES}${fase}`;
  url.pathname = `${prefixo}${url.pathname}`;
  const r = await env.ASSETS.fetch(semCondicoes(pedido, url, 'follow'));
  if (r.status === 200) return r;
  // Barra final (/jogos → /jogos/): o redirecionamento dos assets aponta para o endereço interno;
  // devolve-se o mesmo redirecionamento para o endereço público.
  const destino = r.headers.get('Location');
  if (r.status >= 300 && r.status < 400 && destino) {
    const d = new URL(destino, url);
    if (d.origin === url.origin && d.pathname.startsWith(`${prefixo}/`)) {
      const h = new Headers(r.headers);
      h.set('Location', d.pathname.slice(prefixo.length) + d.search);
      return new Response(null, { status: r.status, headers: h });
    }
  }
  return null;
}

function comFaixa(resposta: Response, fase: Parameters<typeof htmlFaixa>[0]): Response {
  const h = new Headers(resposta.headers);
  h.set('Cache-Control', 'private, no-store');
  h.set('Vary', 'Cookie');
  h.delete('ETag');
  h.delete('Content-Length');
  const r = new Response(resposta.body, { status: resposta.status, statusText: resposta.statusText, headers: h });
  if (!(h.get('Content-Type') ?? '').startsWith('text/html')) return r;
  return new HTMLRewriter()
    .on('head', {
      element(e) {
        e.append('<link rel="stylesheet" href="/api/previsualizacao.css">', { html: true });
      },
    })
    .on('body', {
      element(e) {
        e.prepend(htmlFaixa(fase), { html: true });
      },
    })
    .transform(r);
}

async function publico(pedido: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(pedido.url);
  // As versões por fase só se servem através do Worker.
  if (eVersaoInterna(url.pathname)) {
    return comCacheDePagina(pedido, await naoExiste(pedido, env, await faseAtual(env)));
  }
  if (pedido.method !== 'GET' && pedido.method !== 'HEAD') return env.ASSETS.fetch(pedido);
  // Taça da Cerveja → Taça do Bar (21/12): o endereço antigo leva ao novo, em qualquer fase.
  if (url.pathname === '/taca-da-cerveja' || url.pathname === '/taca-da-cerveja/') {
    return new Response(null, { status: 301, headers: { Location: `/taca-do-bar${url.search}`, 'Cache-Control': 'public, max-age=86400' } });
  }

  const ver = temCookiePrevisualizacao(pedido) ? await previsualizacao(env, pedido) : null;
  const fase = ver ?? (await faseAtual(env));
  if (fase === 'pre-sorteio' && !ver) return comCacheDePagina(pedido, await env.ASSETS.fetch(semCondicoes(pedido)));

  // Página de uma equipa ou de um jogo: um modelo por tipo, preenchido pelo Worker (ou 404).
  const rota = rotaDinamica(url.pathname);
  if (rota) {
    const r = await paginaDinamica(pedido, env, ctx, fase, ver !== null, rota);
    // As que existem já saem com a cache curta do /api/torneio; as outras (404), como as páginas.
    return ver ? comFaixa(r, ver) : r.status === 200 ? r : comCacheDePagina(pedido, r);
  }

  let resposta = (await versaoDaFase(env, pedido, fase)) ?? (await env.ASSETS.fetch(semCondicoes(pedido)));
  // Endereço que não existe: a 404 da fase (com o desenho do site do torneio), sempre com o código 404.
  if (resposta.status === 404) {
    void resposta.body?.cancel();
    resposta = await naoExiste(pedido, env, fase);
  }
  return ver ? comFaixa(resposta, ver) : comCacheDePagina(pedido, resposta);
}

/** /admin: só com JWT válido do Access e um perfil na tabela de permissões. */
async function paginasAdmin(pedido: Request, env: Env): Promise<Response> {
  const acesso = await autenticar(env, pedido);
  if (!acesso.ok) {
    return acesso.estado === 401
      ? paginaSimples(401, 'Sem acesso', 'Entra pelo Cloudflare Access com o teu email autorizado.')
      : paginaSimples(403, 'Sem permissão', 'O teu email não tem perfil no admin. Fala com a organização.');
  }
  if (pedido.method !== 'GET' && pedido.method !== 'HEAD') return erro(405, 'Método não permitido.', { Allow: 'GET' });
  // /admin/boletim/<jogo>: uma só página (o jogo lê-se do endereço, no navegador).
  const url = new URL(pedido.url);
  const boletim = /^\/admin\/boletim\/[a-z0-9-]{1,12}\/?$/.test(url.pathname);
  const r = await env.ASSETS.fetch(boletim ? new Request(new URL('/admin/boletim/', url), pedido) : pedido);
  const h = new Headers(r.headers);
  h.set('Cache-Control', 'private, no-store');
  h.set('X-Robots-Tag', 'noindex, nofollow');
  h.delete('ETag');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}

export default {
  async fetch(pedido, env, ctx): Promise<Response> {
    const { pathname } = new URL(pedido.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      try {
        return await api(pedido, env, ctx);
      } catch (e) {
        console.error('api', e);
        return erro(500, 'Erro interno.');
      }
    }
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      try {
        return await paginasAdmin(pedido, env);
      } catch (e) {
        console.error('admin', e);
        return paginaSimples(500, 'Erro', 'Tenta outra vez dentro de momentos.');
      }
    }
    if (pathname.startsWith(PREFIXO_MEDIA)) {
      try {
        return await media(pedido, env, ctx);
      } catch (e) {
        console.error('media', e);
        return erro(500, 'Erro interno.');
      }
    }
    try {
      return await publico(pedido, env, ctx);
    } catch (e) {
      console.error('público: plano B (static asset tal e qual)', e);
      // Sem ser GET/HEAD, o pedido segue como veio (pode trazer corpo).
      if (pedido.method !== 'GET' && pedido.method !== 'HEAD') return env.ASSETS.fetch(pedido);
      return comCacheDePagina(pedido, await env.ASSETS.fetch(semCondicoes(pedido)));
    }
  },
} satisfies ExportedHandler<Env>;
