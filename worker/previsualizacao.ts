// Pré-visualização: um administrador escolhe "ver como: torneio / terminado" e o Worker
// grava um cookie assinado (HMAC-SHA256 com SEGREDO_PREVISUALIZACAO), HttpOnly, Secure e
// SameSite=Strict, preso ao email e com validade de 12 h. Só o Worker o lê. Em cada pedido o email
// tem de continuar a ser administrador (tirar a linha de `permissoes` corta logo a pré-visualização).
import { perfilDe } from './acesso';
import { FASES_PREVISUALIZAVEIS, type Env, type FasePrevisualizavel } from './tipos';

export const COOKIE = '__Host-ver-como';
export const DURACAO_S = 12 * 60 * 60;
const TAMANHO_MIN_SEGREDO = 32;

const enc = new TextEncoder();
const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
function deB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function chave(env: Env): Promise<CryptoKey | null> {
  const s = env.SEGREDO_PREVISUALIZACAO ?? '';
  if (s.length < TAMANHO_MIN_SEGREDO) return null;
  return crypto.subtle.importKey('raw', enc.encode(s), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

interface Conteudo {
  f: FasePrevisualizavel;
  e: string;
  x: number;
}

export const previsualizacaoDisponivel = async (env: Env) => (await chave(env)) !== null;

export async function cookieCriar(env: Env, fase: FasePrevisualizavel, email: string): Promise<string | null> {
  const k = await chave(env);
  if (!k) return null;
  const dados = b64url(enc.encode(JSON.stringify({ f: fase, e: email, x: Math.floor(Date.now() / 1000) + DURACAO_S })));
  const assinatura = b64url(await crypto.subtle.sign('HMAC', k, enc.encode(dados)));
  return `${COOKIE}=${dados}.${assinatura}; Path=/; Max-Age=${DURACAO_S}; HttpOnly; Secure; SameSite=Strict`;
}

export const cookieApagar = () => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`;

function lerCookie(pedido: Request): string | null {
  const c = pedido.headers.get('Cookie');
  if (!c) return null;
  for (const parte of c.split(';')) {
    const [nome, ...resto] = parte.trim().split('=');
    if (nome === COOKIE) return resto.join('=');
  }
  return null;
}

/** Só verifica a assinatura e a validade (sem ir à base de dados). */
export async function previsualizacaoAssinada(env: Env, pedido: Request): Promise<Conteudo | null> {
  const valor = lerCookie(pedido);
  if (!valor || valor.length > 512) return null;
  const [dados, assinatura, ...mais] = valor.split('.');
  if (!dados || !assinatura || mais.length) return null;
  const k = await chave(env);
  if (!k) return null;
  try {
    if (!(await crypto.subtle.verify('HMAC', k, deB64url(assinatura), enc.encode(dados)))) return null;
    const c = JSON.parse(new TextDecoder().decode(deB64url(dados))) as Conteudo;
    if (!FASES_PREVISUALIZAVEIS.includes(c.f) || typeof c.e !== 'string' || typeof c.x !== 'number') return null;
    if (c.x < Math.floor(Date.now() / 1000)) return null;
    return c;
  } catch {
    return null;
  }
}

/** A fase a pré-visualizar neste pedido, ou null (visitante normal). */
export async function previsualizacao(env: Env, pedido: Request): Promise<FasePrevisualizavel | null> {
  const c = await previsualizacaoAssinada(env, pedido);
  if (!c) return null;
  try {
    return (await perfilDe(env, c.e)) === 'admin' ? c.f : null;
  } catch {
    return null;
  }
}

/** Há um cookie de pré-visualização no pedido (válido ou não): nunca usar a cache partilhada. */
export const temCookiePrevisualizacao = (pedido: Request) => lerCookie(pedido) !== null;

export const NOMES_FASE: Record<string, string> = {
  'pre-sorteio': 'Antes do sorteio',
  torneio: 'Torneio',
  terminado: 'Terminado',
};

// Faixa "PRÉ-VISUALIZAÇÃO" no topo das páginas (só com o cookie). O CSS vem de um ficheiro
// (/api/previsualizacao.css), por isso a CSP de cada página continua igual: style-src 'self'.
// A faixa ocupa o seu lugar no topo da página (sticky: empurra o conteúdo, não fica por cima) e, no
// computador, a navegação sticky desce a altura dela. Só existe na pré-visualização.
export const CSS_FAIXA = `.faixa-previsualizacao{position:sticky;top:0;z-index:2147483647;display:flex;gap:12px;justify-content:center;align-items:center;height:32px;padding:0 12px;overflow:hidden;white-space:nowrap;background:#c98e2b;color:#2a1418;font:800 15px/1.1 'Barlow Condensed','Arial Narrow',sans-serif;letter-spacing:.06em;text-transform:uppercase;box-shadow:0 2px 8px rgb(0 0 0/.25)}.faixa-previsualizacao a{color:inherit;text-decoration:underline;text-underline-offset:3px}html:has(.faixa-previsualizacao){scroll-padding-top:40px}@media (min-width:1024px){body:has(.faixa-previsualizacao) .topo{top:32px}html:has(.faixa-previsualizacao){scroll-padding-top:120px}}\n`;

export function htmlFaixa(fase: FasePrevisualizavel): string {
  return `<div class="faixa-previsualizacao" role="status"><span>Pré-visualização · ${NOMES_FASE[fase]}</span><a href="/admin/">Admin</a></div>`;
}
