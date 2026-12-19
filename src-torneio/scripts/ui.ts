// Ajudas de desenho no browser: só textContent, classes e atributos (nunca innerHTML).
import type { Equipa, Jogo } from './dados';

const FUSO = 'Europe/Lisbon';
const fHora = new Intl.DateTimeFormat('pt-PT', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
const fDia = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
const fDiaLongo = new Intl.DateTimeFormat('pt-PT', { timeZone: FUSO, weekday: 'long', day: 'numeric', month: 'long' });

export const horaLisboa = (iso: string) => fHora.format(new Date(iso));
/** AAAA-MM-DD em Lisboa. */
export const diaLisboa = (iso: string | Date) => fDia.format(typeof iso === 'string' ? new Date(iso) : iso);
export const diaLongo = (iso: string) => fDiaLongo.format(new Date(iso));

/** Cópia do primeiro elemento de um <template id="…">. */
export function clonar<T extends Element = HTMLElement>(id: string): T {
  const t = document.getElementById(id) as HTMLTemplateElement | null;
  if (!t?.content.firstElementChild) throw new Error(`Falta o modelo ${id}`);
  return t.content.firstElementChild.cloneNode(true) as T;
}

export function texto(raiz: ParentNode, seletor: string, valor: string) {
  const el = raiz.querySelector(seletor);
  if (el) el.textContent = valor;
}

/** Emblema (componente EmblemaEquipa): sigla e cor da equipa (classe .eq-<id> de /api/cores.css). */
export function emblema(el: Element | null, e: Equipa | undefined) {
  if (!el) return;
  for (const c of [...el.classList]) if (c.startsWith('eq-')) el.classList.remove(c);
  el.textContent = e ? e.sigla : '?';
  el.classList.toggle('neutro', !e);
  if (e) el.classList.add(`eq-${e.id}`);
}

/** Troca o texto que vem a seguir aos elementos de um contentor (ex.: "<emblema> Nome"). */
export function textoFinal(el: Element | null, valor: string) {
  if (!el) return;
  for (const n of [...el.childNodes]) if (n.nodeType === Node.TEXT_NODE) n.remove();
  el.append(document.createTextNode(valor));
}

export function substituir(contentor: Element, filhos: Node[]) {
  contentor.replaceChildren(...filhos);
  contentor.removeAttribute('aria-busy');
}

/** Nome de um lado do jogo: a equipa, ou a origem ("1.º Grupo A") enquanto não se sabe. */
export const nomeLado = (equipas: Map<number, Equipa>, id: number | null, origem: string | null) =>
  (id !== null ? equipas.get(id)?.nome : undefined) ?? origem ?? 'Por definir';

export const etiquetaJogo = (j: Jogo) =>
  j.grupo
    ? `Grupo ${j.grupo}`
    : ({ oitavos: 'Oitavos', quartos: 'Quartos', meias: 'Meia-final', terceiro: '3.º lugar', final: 'Final' } as Record<string, string>)[
        j.fase
      ] ?? j.fase;

export const aDecorrer = (j: Jogo) => j.estado === 'a-decorrer' || j.estado === 'intervalo';
export const placar = (j: Jogo) => (j.golos ? `${j.golos[0]}–${j.golos[1]}` : null);

/** Mostra a mensagem de erro de um contentor (data-erro) e tira o esqueleto. */
export function mostrarErro(contentor: Element | null) {
  if (!contentor) return;
  const p = document.createElement('p');
  p.className = 'erro-dados';
  p.textContent = 'Não foi possível carregar os dados. A página tenta outra vez dentro de momentos.';
  contentor.replaceChildren(p);
  contentor.removeAttribute('aria-busy');
}
