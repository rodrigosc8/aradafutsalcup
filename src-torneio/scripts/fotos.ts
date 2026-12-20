// Fotos dos jogadores (R2, por /media/), com a silhueta para quem não tem.
import { imagem } from '../../src/scripts/logos';
import type { Jogador } from './dados';

/** Foto do jogador (AVIF, com WebP como alternativa) ou a silhueta "sem foto", sempre quadrada. */
export function foto(p: Pick<Jogador, 'nome' | 'foto'> | undefined, largura: number, classe = ''): HTMLElement {
  const caixa = document.createElement('picture');
  caixa.className = `foto-jogador ${classe}`.trim();
  const img = imagem(largura, p?.nome ?? '', true);
  const silhueta = () => {
    caixa.querySelectorAll('source').forEach((s) => s.remove());
    img.removeAttribute('srcset');
    img.src = '/sem-foto.svg';
  };
  const id = p?.foto;
  if (id && /^[0-9a-f]{32}$/.test(id)) {
    const conjunto = (x: string) => [96, 192, 384].map((t) => `/media/${id}-${t}.${x} ${t}w`).join(', ');
    const s = document.createElement('source');
    s.type = 'image/avif';
    s.sizes = `${largura}px`;
    s.srcset = conjunto('avif');
    img.addEventListener('error', silhueta, { once: true });
    img.sizes = `${largura}px`;
    img.srcset = conjunto('webp');
    img.src = `/media/${id}-192.webp`;
    caixa.append(s, img);
  } else {
    silhueta();
    caixa.append(img);
  }
  return caixa;
}
