// Cartão bordô de um jogo (componente CartaoJogo): equipas (com link para a página de cada uma),
// placar ou hora, minuto ou dia, etiqueta. Usado no destaque do Início e no topo da página do jogo.
import type { Equipa, Jogo } from './dados';
import { aDecorrer, caberNome, diaLongo, emblema, etiquetaJogo, horaLisboa, largarMinuto, marcarMinuto, nomeEquipa, nomeLado, penaltisTexto, placar, semHora } from './ui';

/** Um lado do cartão: o nome da equipa com link, ou a origem ("Vencedor Q1") sem link. */
function lado(el: Element, equipas: Map<number, Equipa>, id: number | null, origem: string | null) {
  const e = id !== null ? equipas.get(id) : undefined;
  el.replaceChildren(e ? nomeEquipa(e) : document.createTextNode(nomeLado(equipas, id, origem)));
}

/** `comParte`: junto ao minuto, a parte do jogo ("12'" e "2.ª parte" por baixo), na página do jogo. */
export function desenharCartao(raiz: HTMLElement, j: Jogo, equipas: Map<number, Equipa>, etiqueta = etiquetaJogo(j), comParte = false) {
  raiz.classList.toggle('vivo', aDecorrer(j));
  const [ec, ef] = raiz.querySelectorAll('.emblema');
  emblema(ec, j.casa !== null ? equipas.get(j.casa) : undefined, 88, false);
  emblema(ef, j.fora !== null ? equipas.get(j.fora) : undefined, 88, false);
  lado(raiz.querySelector('[data-casa]')!, equipas, j.casa, j.casaOrigem);
  lado(raiz.querySelector('[data-fora]')!, equipas, j.fora, j.foraOrigem);
  // Placar: animação curta quando muda no mesmo jogo (sem animação com "reduzir movimento").
  const marcador = raiz.querySelector<HTMLElement>('[data-marcador]')!;
  const texto = placar(j) ?? horaLisboa(j.inicio);
  // Sem hora: "a confirmar" em letra pequena no lugar do marcador.
  marcador.classList.toggle('sem-hora', !placar(j) && semHora(j.inicio));
  if (marcador.dataset.jogo === String(j.id) && marcador.textContent !== texto && placar(j)) {
    marcador.classList.remove('mudou');
    void marcador.offsetWidth;
    marcador.classList.add('mudou');
  }
  marcador.dataset.jogo = String(j.id);
  marcador.textContent = texto;
  // "Segunda-feira" numa linha e "21 de dezembro" na outra (sem partir no hífen).
  const [semana, resto = ''] = diaLongo(j.inicio).split(', ');
  const dia = `${semana}\n${resto}`;
  const quando = raiz.querySelector('[data-quando]')!;
  if (aDecorrer(j)) marcarMinuto(quando, j, comParte);
  else {
    largarMinuto(quando);
    const pen = penaltisTexto(j);
    // Terminado: o estado já está na etiqueta de cima; por baixo, só os penáltis (se houve).
    quando.textContent = j.estado === 'terminado' ? (pen ?? '') : dia.charAt(0).toUpperCase() + dia.slice(1);
  }
  raiz.querySelector('[data-etiqueta]')!.textContent = `${etiqueta} · ${j.local ?? 'Pavilhão de Arada'}`;
  // No fim: a largura das colunas dos nomes depende do que ficou no centro.
  raiz.querySelectorAll<HTMLElement>('.nome-equipa').forEach((el) => caberNome(el, 2, 12));
}
