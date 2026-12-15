// Respostas geradas pelo Worker. O _headers só se aplica aos static assets, por isso as respostas
// do Worker levam aqui os mesmos cabeçalhos de segurança, com uma CSP ainda mais fechada (JSON).

export const CABECALHOS_SEGURANCA: Record<string, string> = {
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Frame-Options': 'DENY',
};

export function json(estado: number, corpo: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(corpo), {
    status: estado,
    headers: {
      ...CABECALHOS_SEGURANCA,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extra,
    },
  });
}

export const erro = (estado: number, mensagem: string, extra: Record<string, string> = {}) =>
  json(estado, { erro: mensagem }, extra);

export function texto(estado: number, corpo: string, tipo: string, extra: Record<string, string> = {}): Response {
  return new Response(corpo, {
    status: estado,
    headers: { ...CABECALHOS_SEGURANCA, 'Content-Type': tipo, 'Cache-Control': 'no-store', ...extra },
  });
}

/** Página HTML mínima (401/403 do admin), sem estilos nem scripts. */
export function paginaSimples(estado: number, titulo: string, mensagem: string): Response {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return texto(
    estado,
    `<!doctype html><html lang="pt-PT"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${esc(titulo)}</title><h1>${esc(titulo)}</h1><p>${esc(mensagem)}</p><p><a href="/">Voltar ao site</a></p></html>`,
    'text/html; charset=utf-8',
    { 'X-Robots-Tag': 'noindex, nofollow' },
  );
}

export const agoraIso = () => new Date().toISOString();
