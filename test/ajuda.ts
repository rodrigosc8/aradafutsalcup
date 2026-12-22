// Ajudas dos testes: um "Cloudflare Access" falso (par de chaves RSA e /cdn-cgi/access/certs
// simulado), JWTs assinados e pedidos ao Worker.
import { env, exports } from 'cloudflare:workers';
import { vi } from 'vitest';
import { esquecerCerts } from '../worker/acesso';
import { esquecerFase } from '../worker/fase';

export const ORIGEM = 'https://aradafutsalcup.pt';
export const EQUIPA = 'https://equipa-teste.cloudflareaccess.com';
export const AUD = 'aud-de-teste';

const b64url = (b: ArrayBuffer | Uint8Array | string) =>
  btoa(typeof b === 'string' ? b : String.fromCharCode(...new Uint8Array(b)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

const ALG = { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' };
const parValido = (await crypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as CryptoKeyPair;
const parIntruso = (await crypto.subtle.generateKey(ALG, true, ['sign', 'verify'])) as CryptoKeyPair;
const jwkPublica = { ...((await crypto.subtle.exportKey('jwk', parValido.publicKey)) as JsonWebKey), kid: 'chave-1' };

const fetchOriginal = globalThis.fetch;
/** Simula os certificados do Access; todos os outros pedidos de saída seguem normalmente. */
export function simularAccess() {
  esquecerCerts();
  esquecerFase();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada, init) => {
    const url = entrada instanceof Request ? entrada.url : String(entrada);
    if (url === `${EQUIPA}/cdn-cgi/access/certs`) {
      return new Response(JSON.stringify({ keys: [jwkPublica] }), { headers: { 'Content-Type': 'application/json' } });
    }
    return fetchOriginal(entrada as RequestInfo, init);
  });
}

interface OpcoesJwt {
  email?: string;
  aud?: string | string[];
  iss?: string;
  exp?: number;
  alg?: string;
  kid?: string;
  intruso?: boolean;
}
export async function jwt(o: OpcoesJwt = {}): Promise<string> {
  const agora = Math.floor(Date.now() / 1000);
  const cabeca = b64url(JSON.stringify({ alg: o.alg ?? 'RS256', kid: o.kid ?? 'chave-1', typ: 'JWT' }));
  const corpo = b64url(
    JSON.stringify({
      aud: o.aud ?? [AUD],
      email: o.email ?? 'admin@exemplo.pt',
      iss: o.iss ?? EQUIPA,
      iat: agora,
      nbf: agora,
      exp: o.exp ?? agora + 3600,
      type: 'app',
    }),
  );
  const chave = (o.intruso ? parIntruso : parValido).privateKey;
  const assinatura = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', chave, new TextEncoder().encode(`${cabeca}.${corpo}`));
  return `${cabeca}.${corpo}.${b64url(assinatura)}`;
}

export async function darPerfil(email: string, perfil: 'admin' | 'mesa' | 'bar' | 'rececao') {
  await env.DB.prepare('INSERT OR REPLACE INTO permissoes (email, perfil) VALUES (?1, ?2)').bind(email, perfil).run();
}

/**
 * Pedido ao Worker. Muitos testes escrevem diretamente na D1 (sem passar pelo Worker): antes de cada
 * pedido, a cópia pronta do torneio é deitada fora, como faria uma escrita pelo admin. Para testar a
 * própria cópia, `pedirComCopia`.
 */
export async function pedir(caminho: string, init: RequestInit = {}) {
  await env.AO_VIVO.get(env.AO_VIVO.idFromName('torneio')).esquecerCopia();
  return pedirComCopia(caminho, init);
}
export const pedirComCopia = (caminho: string, init: RequestInit = {}) => exports.default.fetch(new Request(`${ORIGEM}${caminho}`, init));

/** POST de escrita do admin, com tudo o que é obrigatório (cada campo pode ser trocado). */
export async function escrever(
  caminho: string,
  corpo: unknown,
  o: { email?: string; chave?: string | null; origem?: string | null; xrw?: string | null; token?: string } = {},
) {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = o.token ?? (await jwt({ email: o.email ?? 'admin@exemplo.pt' }));
  h['Cf-Access-Jwt-Assertion'] = token;
  if (o.origem !== null) h.Origin = o.origem ?? ORIGEM;
  if (o.xrw !== null) h['X-Requested-With'] = o.xrw ?? 'aradafutsalcup-admin';
  if (o.chave !== null) h['Idempotency-Key'] = o.chave ?? crypto.randomUUID().replaceAll('-', '');
  return pedirComCopia(caminho, { method: 'POST', headers: h, body: JSON.stringify(corpo) });
}

export async function lerFase(): Promise<string> {
  const r = await env.DB.prepare("SELECT valor FROM config WHERE chave = 'fase'").first<{ valor: string }>();
  return r!.valor;
}

export async function contar(tabela: 'auditoria' | 'equipas' | 'jogadores' | 'jogos' | 'eventos' | 'cervejas'): Promise<number> {
  const r = await env.DB.prepare(`SELECT count(*) AS n FROM ${tabela}`).first<{ n: number }>();
  return r!.n;
}
