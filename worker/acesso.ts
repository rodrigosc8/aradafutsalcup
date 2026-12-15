// Segunda camada do admin: valida o JWT que o Cloudflare Access põe em cada pedido
// (cabeçalho Cf-Access-Jwt-Assertion) e lê o perfil do email na tabela `permissoes`.
// Mesmo que o Access esteja mal configurado (ou desligado), sem um JWT válido não se passa daqui.
//
// Verifica: algoritmo RS256 (e só esse), assinatura com os certificados da equipa
// (<equipa>.cloudflareaccess.com/cdn-cgi/access/certs), emissor (iss), audiência (aud) da aplicação,
// validade (exp, nbf, iat) e email. Sem configuração (ACCESS_TEAM_DOMAIN/ACCESS_AUD) recusa tudo.
import type { Env, Perfil, Utilizador } from './tipos';

const FOLGA_RELOGIO_S = 30;
const CERTS_TTL_MS = 60 * 60 * 1000;
const CERTS_REPETIR_MS = 60 * 1000;
const TAMANHO_MAX_JWT = 8192;

interface Certs {
  equipa: string;
  chaves: Map<string, CryptoKey>;
  ate: number;
  ultimoPedido: number;
}
let certs: Certs | null = null;

/** Só para os testes: esquece os certificados guardados. */
export function esquecerCerts() {
  certs = null;
}

function b64urlBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const b64urlJson = (s: string): unknown => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

/** "https://equipa.cloudflareaccess.com" (sem barra final), ou null se a configuração for inválida. */
export function equipaAccess(env: Env): string | null {
  const v = (env.ACCESS_TEAM_DOMAIN ?? '').trim().replace(/\/+$/, '');
  return /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(v) ? v : null;
}

async function carregarCerts(equipa: string): Promise<Certs> {
  const r = await fetch(`${equipa}/cdn-cgi/access/certs`, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error(`certs do Access: HTTP ${r.status}`);
  const corpo = (await r.json()) as { keys?: (JsonWebKey & { kid?: string })[] };
  const chaves = new Map<string, CryptoKey>();
  for (const jwk of corpo.keys ?? []) {
    if (!jwk.kid || jwk.kty !== 'RSA') continue;
    chaves.set(
      jwk.kid,
      await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']),
    );
  }
  const agora = Date.now();
  return { equipa, chaves, ate: agora + CERTS_TTL_MS, ultimoPedido: agora };
}

async function chave(equipa: string, kid: string): Promise<CryptoKey | null> {
  const agora = Date.now();
  if (!certs || certs.equipa !== equipa || agora > certs.ate) certs = await carregarCerts(equipa);
  let k = certs.chaves.get(kid);
  // Chave nova (rotação): volta a pedir os certificados, no máximo uma vez por minuto.
  if (!k && agora - certs.ultimoPedido > CERTS_REPETIR_MS) {
    certs = await carregarCerts(equipa);
    k = certs.chaves.get(kid);
  }
  return k ?? null;
}

/** Email (minúsculas) do JWT do Access, ou null se o JWT não for válido. */
export async function validarJwt(env: Env, jwt: string | null): Promise<string | null> {
  const equipa = equipaAccess(env);
  const aud = (env.ACCESS_AUD ?? '').trim();
  if (!equipa || !aud || !jwt || jwt.length > TAMANHO_MAX_JWT) return null;
  const partes = jwt.split('.');
  if (partes.length !== 3) return null;
  try {
    const cabeca = b64urlJson(partes[0]) as { alg?: unknown; kid?: unknown };
    if (cabeca.alg !== 'RS256' || typeof cabeca.kid !== 'string') return null;
    const k = await chave(equipa, cabeca.kid);
    if (!k) return null;
    const ok = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      k,
      b64urlBytes(partes[2]),
      new TextEncoder().encode(`${partes[0]}.${partes[1]}`),
    );
    if (!ok) return null;
    const c = b64urlJson(partes[1]) as Record<string, unknown>;
    const agora = Math.floor(Date.now() / 1000);
    if (c.iss !== equipa) return null;
    const auds = Array.isArray(c.aud) ? c.aud : [c.aud];
    if (!auds.includes(aud)) return null;
    if (typeof c.exp !== 'number' || c.exp + FOLGA_RELOGIO_S < agora) return null;
    if (typeof c.nbf === 'number' && c.nbf - FOLGA_RELOGIO_S > agora) return null;
    if (typeof c.iat === 'number' && c.iat - FOLGA_RELOGIO_S > agora) return null;
    // Só pessoas (os "service tokens" não têm email).
    if (typeof c.email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(c.email)) return null;
    return c.email.toLowerCase();
  } catch {
    return null;
  }
}

export async function perfilDe(env: Env, email: string): Promise<Perfil | null> {
  const linha = await env.DB.prepare('SELECT perfil FROM permissoes WHERE email = ?1')
    .bind(email.toLowerCase())
    .first<{ perfil: Perfil }>();
  return linha?.perfil ?? null;
}

export type ResultadoAcesso = { ok: true; utilizador: Utilizador } | { ok: false; estado: 401 | 403 };

/** 401 sem JWT válido; 403 se o email não tiver perfil (ou não tiver um dos perfis pedidos). */
export async function autenticar(env: Env, pedido: Request, perfis?: readonly Perfil[]): Promise<ResultadoAcesso> {
  const email = await validarJwt(env, pedido.headers.get('Cf-Access-Jwt-Assertion'));
  if (!email) return { ok: false, estado: 401 };
  const perfil = await perfilDe(env, email);
  if (!perfil || (perfis && !perfis.includes(perfil))) return { ok: false, estado: 403 };
  return { ok: true, utilizador: { email, perfil } };
}
