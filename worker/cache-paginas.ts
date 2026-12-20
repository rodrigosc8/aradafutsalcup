// Cache das páginas públicas. O mesmo endereço mostra versões diferentes conforme a fase, por isso:
// - o navegador pode guardar a página, mas pergunta sempre se mudou antes de a usar (max-age=0);
// - os static assets são pedidos sem condições (If-None-Match…). Com elas, uma página boa já guardada
//   dava 304 e o Worker tomava-a por inexistente, servindo a versão de outra fase (ou o 404);
// - o 304 é decidido aqui, e só quando o ETag é o da versão que esta fase serve;
// - os 404 e os redirecionamentos saem sem ETag: nunca são confirmados como válidos.
export const CACHE_PAGINAS = 'public, max-age=0, must-revalidate';

const CONDICOES = ['If-None-Match', 'If-Modified-Since', 'If-Match', 'If-Unmodified-Since', 'If-Range', 'Range'];

/**
 * O pedido (para outro endereço, se for dado) sem cabeçalhos condicionais. `redirect` fica o normal (segue): /jogos
 * responde logo com a página de /jogos/, sem uma volta a mais; os endereços públicos usam 'manual'.
 */
export function semCondicoes(pedido: Request, url: URL | string = pedido.url, redirect: 'follow' | 'manual' = 'manual'): Request {
  const h = new Headers(pedido.headers);
  for (const c of CONDICOES) h.delete(c);
  return new Request(url, { method: pedido.method, headers: h, redirect });
}

/** Comparação fraca (RFC 9110): W/"x" e "x" são a mesma versão. */
const igual = (a: string, b: string) => a.trim().replace(/^W\//, '') === b.trim().replace(/^W\//, '');

/** Cabeçalhos de cache finais de uma página; 304 se o navegador já tem exatamente esta versão. */
export function comCacheDePagina(pedido: Request, r: Response): Response {
  const h = new Headers(r.headers);
  h.set('Cache-Control', CACHE_PAGINAS);
  if (r.status !== 200) {
    h.delete('ETag');
    h.delete('Last-Modified');
    return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
  }
  const etag = h.get('ETag');
  const condicao = pedido.headers.get('If-None-Match');
  if (etag && condicao?.split(',').some((c) => igual(c, etag))) {
    void r.body?.cancel();
    h.delete('Content-Length');
    return new Response(null, { status: 304, headers: h });
  }
  return new Response(r.body, { status: 200, headers: h });
}

// ---- Respostas guardadas 5 s na cache da Cloudflare (API pública e páginas de equipa e de jogo) ----

/** No navegador: 5 s, e até mais 25 s enquanto pede a nova. */
export const CACHE_CURTA = 'public, max-age=5, stale-while-revalidate=25';

/**
 * Resposta da cache da Cloudflare com o Cache-Control que o Worker quer. Ao ler da cache, a opção
 * "Browser Cache TTL" da zona (4 h por omissão) troca o max-age por 14400, e o navegador ficava com
 * resultados antigos durante horas.
 */
export async function daCache(chave: Request): Promise<Response | undefined> {
  const r = await caches.default.match(chave);
  if (!r) return undefined;
  const h = new Headers(r.headers);
  h.set('Cache-Control', CACHE_CURTA);
  return new Response(r.body, { status: r.status, headers: h });
}
