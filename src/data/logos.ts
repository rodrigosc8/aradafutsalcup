// Logótipos tratados (cópias geradas por scripts/logos.py a partir de public/patrocinadores/).
// O site serve-os em AVIF/WebP com srcset (astro:assets).
import type { ImageMetadata } from 'astro';

const ficheiros = import.meta.glob<{ default: ImageMetadata }>('../assets/patrocinadores/*.png', { eager: true });

export const logos: Record<string, ImageMetadata> = Object.fromEntries(
  Object.entries(ficheiros).map(([caminho, m]) => [caminho.split('/').at(-1)!.replace(/\.png$/, ''), m.default]),
);

/**
 * Peso visual igual: cada logótipo ocupa (mais ou menos) a mesma área ótica.
 * Devolve a fração da altura máxima do cartão: 1 para logótipos quadrados ou altos, menos para os
 * largos e baixos (a área cresce com a largura). Ex.: proporção 3,5:1 → 0,69 da altura máxima.
 */
export function fatorAltura(img: ImageMetadata): number {
  const proporcao = img.width / img.height;
  return Math.min(1, 1.3 / Math.sqrt(proporcao));
}
