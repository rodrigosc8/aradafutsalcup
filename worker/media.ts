// Fotos dos jogadores: GET /media/<id>-<96|192|384>.<avif|webp>, do bucket R2 privado.
// Só saem:
// - na fase 'torneio' (ou 'terminado'), ou com a pré-visualização de um administrador;
// - com o nome exatamente neste formato (o pedido nunca escolhe outra chave do bucket);
// - se o id for a foto atual de um jogador com autorização de imagem. Tirar a foto na D1 (ou a
//   autorização) basta para deixar de ser servida, mesmo que o ficheiro ainda exista.
// O id muda com o conteúdo: o navegador pode guardar a foto durante muito tempo.
import { lerCopia } from './copia';
import { faseAtual } from './fase';
import { previsualizacao, temCookiePrevisualizacao } from './previsualizacao';
import { CABECALHOS_SEGURANCA, erro } from './respostas';
import type { Env } from './tipos';

export const PREFIXO_MEDIA = '/media/';
const RE_MEDIA = /^\/media\/([0-9a-f]{32})-(96|192|384)\.(avif|webp)$/;
const TIPOS = { avif: 'image/avif', webp: 'image/webp' } as const;
const CACHE_S = 7 * 24 * 3600;
const TTL_MS = 30_000;

let validas: { ids: Set<string>; ate: number } | null = null;
/** Só para os testes. */
export function esquecerFotos() {
  validas = null;
}

/**
 * Fotos válidas: as da cópia pronta do torneio (só jogadores públicos com autorização de imagem; a
 * cópia muda a cada alteração e caduca ao fim de 30 min), guardadas 30 s nesta instância — nenhuma
 * leitura à D1. Na pré-visualização (só administradores), a D1, como antes (inclui as de teste).
 */
async function fotoValida(env: Env, id: string, previsualizacao: boolean): Promise<boolean> {
  if (previsualizacao) {
    const r = await env.DB.prepare('SELECT 1 FROM jogadores WHERE foto = ?1 AND autoriza_imagem = 1').bind(id).first();
    return !!r;
  }
  if (!validas || Date.now() >= validas.ate) {
    const { dados } = await lerCopia(env, false);
    validas = { ids: new Set(dados.jogadores.flatMap((j) => (j.foto ? [j.foto] : []))), ate: Date.now() + TTL_MS };
  }
  return validas.ids.has(id);
}

const naoExiste = () => erro(404, 'Essa imagem não existe.');

export async function media(pedido: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (pedido.method !== 'GET' && pedido.method !== 'HEAD') return erro(405, 'Método não permitido.', { Allow: 'GET, HEAD' });
  const url = new URL(pedido.url);
  const m = RE_MEDIA.exec(url.pathname);
  if (!m || !env.MEDIA) return naoExiste();
  const [, id, tamanho, formato] = m as unknown as [string, string, string, keyof typeof TIPOS];
  const ver = temCookiePrevisualizacao(pedido) ? await previsualizacao(env, pedido) : null;
  if (!ver && (await faseAtual(env)) === 'pre-sorteio') return naoExiste();
  if (!(await fotoValida(env, id, !!ver))) return naoExiste();

  const chave = new Request(`${url.origin}${url.pathname}`, { method: 'GET' });
  let r = ver ? undefined : await caches.default.match(chave);
  if (!r) {
    const objeto = await env.MEDIA.get(`jogadores/${id}-${tamanho}.${formato}`);
    if (!objeto) return naoExiste();
    r = new Response(objeto.body, {
      headers: {
        ...CABECALHOS_SEGURANCA,
        'Content-Type': TIPOS[formato],
        'Content-Length': String(objeto.size),
        'Cache-Control': ver ? 'private, no-store' : `public, max-age=${CACHE_S}, immutable`,
        // As fotos são para ver no site, não para aparecerem em pesquisas de imagens.
        'X-Robots-Tag': 'noindex, noimageindex',
      },
    });
    if (!ver) ctx.waitUntil(caches.default.put(chave, r.clone()));
  }
  return pedido.method === 'HEAD' ? new Response(null, r) : r;
}
