// Endereços das páginas de equipa e de jogo (Worker, testes e site no navegador).
//   /equipas/<slug>   slug guardado na D1 (equipas.slug), feito a partir do nome
//   /jogos/<ref>      a referência estável do jogo: g01…g22, q1…q4, meia-1, meia-2, 3-lugar, final

/** Slug a partir do nome: minúsculas, sem acentos, só letras, números e hífenes. */
export function slugDe(nome: string): string {
  return nome
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    // Pontos e apóstrofos não separam palavras ("G.D.C." -> "gdc").
    .replace(/[.'’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

/** Formato aceite de um slug (antes de perguntar à D1). */
export const RE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const slugValido = (s: string) => s.length <= 60 && RE_SLUG.test(s);

/** Referência do jogo (G01, Q1, M1, T, F) -> parte do endereço (g01, q1, meia-1, 3-lugar, final). */
export function caminhoJogo(ref: string): string {
  if (/^M\d$/.test(ref)) return `meia-${ref.slice(1)}`;
  if (ref === 'T') return '3-lugar';
  if (ref === 'F') return 'final';
  return ref.toLowerCase();
}

/** Formato aceite da parte do endereço de um jogo. */
export const RE_JOGO = /^(?:[a-z][a-z0-9]{0,3}|meia-\d|3-lugar|final)$/;

/** Parte do endereço -> referência; null se o formato não for válido. */
export function refDeCaminho(c: string): string | null {
  if (!RE_JOGO.test(c)) return null;
  const ref = c.startsWith('meia-') ? `M${c.slice(5)}` : c === '3-lugar' ? 'T' : c === 'final' ? 'F' : c.toUpperCase();
  // Um só endereço por jogo ("/jogos/f" não é a final; "/jogos/m1" não é a meia-1).
  return caminhoJogo(ref) === c ? ref : null;
}

export const enderecoJogo = (ref: string) => `/jogos/${caminhoJogo(ref)}`;
export const enderecoEquipa = (slug: string) => `/equipas/${slug}`;
/**
 * Slugs antigos de equipas que mudaram de nome (links já partilhados): 301 para o novo, mas só quando
 * o antigo já não é de nenhuma equipa e o novo existe (funciona antes e depois de mudar a D1).
 * - nagana-fc -> nagana (26/12, a pedido da equipa)
 */
export const SLUGS_ANTIGOS: Readonly<Record<string, string>> = { 'nagana-fc': 'nagana' };
