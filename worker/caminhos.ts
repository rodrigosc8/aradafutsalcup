// Caminhos internos do Worker (fora do módulo principal, que só pode exportar handlers).

/** Prefixo interno das versões das páginas por fase (nunca acessível diretamente). */
export const PREFIXO_VERSOES = '/v/';

/**
 * O endereço pede uma versão interna (/v/…)? Compara o caminho já descodificado, em minúsculas e
 * sem barras repetidas, para "/%76/…", "//v/…" ou "/V/…" não passarem ao lado.
 */
export function eVersaoInterna(pathname: string): boolean {
  let p = pathname;
  try {
    p = decodeURIComponent(pathname);
  } catch {
    return true; // codificação inválida: não se arrisca
  }
  p = p.replace(/\\/g, '/').replace(/\/{2,}/g, '/').toLowerCase();
  return p === PREFIXO_VERSOES.slice(0, -1) || p.startsWith(PREFIXO_VERSOES);
}

