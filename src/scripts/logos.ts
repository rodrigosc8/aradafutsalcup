// Logótipos das equipas (public/logos/, gerados por scripts/media.mjs): site do torneio, mesa e bar.

/**
 * Equipas com logótipo; as outras (e as de teste) ficam com a sigla na cor da equipa.
 * Nagana: 'nagana' desde 26/12 ('nagana-fc' fica para as cópias locais e os testes, com o slug antigo).
 */
const COM_LOGO = new Set([
  'arada-atletico-clube', 'soccerbock', 'peixaria-cardoso', 'fc-ortiz-haircuts', 'ultimos-do-bar', 'desportivo-ressaca', 'nagana', 'nagana-fc',
  'campo-grande-fc', 'gdc-guilhovai', 'legacy-fc', 'd-henrique', 'cansados-fc', 'squadra-tuga-by-just-club',
]);
export interface ComLogo {
  slug?: string | null;
  sigla: string;
}
export const temLogo = (e: ComLogo | null | undefined) => !!e?.slug && COM_LOGO.has(e.slug);

/** Imagem quadrada com o espaço já reservado. */
export function imagem(largura: number, alt: string, lazy: boolean) {
  const img = document.createElement('img');
  // loading e tamanho antes do src: o navegador decide logo se espera e reserva o espaço.
  if (lazy) img.loading = 'lazy';
  img.decoding = 'async';
  img.width = largura;
  img.height = largura;
  img.alt = alt;
  return img;
}

/** Logótipo da equipa; se não carregar (por exemplo, sem rede), `falhou` repõe a sigla. */
export function logo(e: ComLogo, largura: number, lazy: boolean, falhou: () => void) {
  const img = imagem(largura, e.sigla, lazy);
  img.addEventListener('error', falhou, { once: true });
  img.sizes = `${largura}px`;
  img.srcset = [64, 160, 320].map((t) => `/logos/${e.slug}-${t}.webp ${t}w`).join(', ');
  img.src = `/logos/${e.slug}-160.webp`;
  return img;
}
