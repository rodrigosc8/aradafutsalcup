// Ajudas de desenho no browser: só textContent, classes e atributos (nunca innerHTML).
import { enderecoGrupo } from '../../worker/grupo-dados';
import { enderecoJogador } from '../../worker/jogador-dados';
import { minutoMostrado } from '../../worker/relogio-base';
import { enderecoEquipa, enderecoJogo } from '../../worker/enderecos';
import { NOME_LETRA, type Letra } from '../../worker/equipa-dados';
import { contagem } from '../../worker/textos-jogo';
import type { Equipa, Jogo, Linha, LinhaDireto } from './dados';
import { logo, temLogo } from '../../src/scripts/logos';

const FUSO = 'Europe/Lisbon';
const fHora = new Intl.DateTimeFormat('pt-PT', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' });
const fDia = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
const fDiaLongo = new Intl.DateTimeFormat('pt-PT', { timeZone: FUSO, weekday: 'long', day: 'numeric', month: 'long' });

/** Jogo com dia mas sem hora ("AAAA-MM-DD"): a hora ainda está por confirmar. */
export const semHora = (iso: string) => iso.length === 10;
export const horaLisboa = (iso: string) => (semHora(iso) ? 'a confirmar' : fHora.format(new Date(iso)));
/** Para ler em voz alta: "às 19:30" ou "hora a confirmar". */
export const horaFalada = (iso: string) => (semHora(iso) ? 'hora a confirmar' : `às ${horaLisboa(iso)}`);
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

/**
 * Emblema (componente EmblemaEquipa): o logótipo da equipa ou, sem ele, o círculo com a sigla e a cor
 * (classe .eq-<id> de /api/cores.css). `largura`: px a que aparece; `lazy` = false no topo da página.
 */
export function emblema(el: Element | null, e: Equipa | undefined, largura = 32, lazy = true) {
  if (!el) return;
  const chave = e ? `${e.id}/${e.slug}/${e.sigla}` : '';
  // Já desenhado: não volta a pedir a imagem a cada atualização do direto.
  if (chave && (el as HTMLElement).dataset.equipa === chave) return;
  (el as HTMLElement).dataset.equipa = chave;
  for (const c of [...el.classList]) if (c.startsWith('eq-')) el.classList.remove(c);
  const circulo = () => {
    el.classList.remove('com-logo');
    el.textContent = e ? e.sigla : '?';
    el.classList.toggle('neutro', !e);
    if (e) el.classList.add(`eq-${e.id}`);
  };
  if (!e || !temLogo(e)) return circulo();
  el.classList.remove('neutro');
  el.classList.add('com-logo');
  el.replaceChildren(logo(e, largura, lazy, circulo));
}

/** Troca o texto que vem a seguir aos elementos de um contentor (ex.: "<emblema> Nome"). */
export function textoFinal(el: Element | null, valor: string) {
  if (!el) return;
  for (const n of [...el.childNodes]) if (n.nodeType === Node.TEXT_NODE) n.remove();
  el.append(document.createTextNode(valor));
}

/** Endereço da página de um jogo (/jogos/g01, /jogos/meia-1…). */
export const hrefJogo = (j: Pick<Jogo, 'id' | 'ref'>) => (j.ref ? enderecoJogo(j.ref) : `/jogos#jogo-${j.id}`);
/** Endereço da página de uma equipa, ou null se não tiver. */
export const hrefEquipa = (e: Pick<Equipa, 'slug'> | undefined) => (e?.slug ? enderecoEquipa(e.slug) : null);

/** Título com "Grupo X" a ligar à página do grupo (ex.: "Classificação do " + link). */
/** Liga um nome de jogador à sua página (/jogadores/<id>); sem jogador, devolve o próprio nome. */
export function ligarJogador<T extends Node>(nome: T, p: { id: number } | undefined): T | HTMLAnchorElement {
  if (!p) return nome;
  const a = document.createElement('a');
  a.className = 'ligacao-jogador';
  a.href = enderecoJogador(p.id);
  a.append(nome);
  return a;
}

export function tituloGrupo(el: Element | null, grupo: string, antes = '') {
  if (!el) return;
  const a = document.createElement('a');
  a.className = 'ligacao-equipa';
  a.href = enderecoGrupo(grupo);
  a.textContent = `Grupo ${grupo}`;
  el.replaceChildren(...(antes ? [antes] : []), a);
}

/** Nome de equipa com link para a página dela (ou só o texto, se não tiver página). */
export function nomeEquipa(e: Equipa | undefined, texto = e?.nome ?? '?'): Node {
  const href = hrefEquipa(e);
  if (!href) return document.createTextNode(texto);
  const a = document.createElement('a');
  a.className = 'ligacao-equipa';
  a.href = href;
  a.textContent = texto;
  return a;
}

/** Troca o texto que vem a seguir aos elementos de um contentor pelo nome da equipa, com link. */
export function nomeFinal(el: Element | null, e: Equipa | undefined, texto?: string) {
  if (!el) return;
  for (const n of [...el.childNodes]) if (n.nodeType === Node.TEXT_NODE || (n as Element).classList?.contains('ligacao-equipa')) n.remove();
  el.append(nomeEquipa(e, texto));
}

export function substituir(contentor: Element, filhos: Node[]) {
  contentor.replaceChildren(...filhos);
  contentor.removeAttribute('aria-busy');
}

/** Nome de um lado do jogo: a equipa, ou a origem ("1.º Grupo A") enquanto não se sabe. */
export const nomeLado = (equipas: Map<number, Equipa>, id: number | null, origem: string | null) =>
  (id !== null ? equipas.get(id)?.nome : undefined) ?? (origem ? colarFim(origem) : 'Por definir');
/**
 * Origens ("Vencedor Meia 1", "Vencedor Q1", "1.º Grupo A"): espaço não separável antes da última
 * palavra curta, para o número (ou a letra) nunca ficar sozinho na linha de baixo.
 */
export const colarFim = (t: string) => t.replace(/ (?=\S{1,5}$)/, '\u00a0');

export const etiquetaJogo = (j: Jogo) =>
  j.grupo
    ? `Grupo ${j.grupo}`
    : ({ oitavos: 'Oitavos', quartos: 'Quartos', meias: 'Meia-final', terceiro: '3.º lugar', final: 'Final' } as Record<string, string>)[
        j.fase
      ] ?? j.fase;

export const aDecorrer = (j: Jogo) => j.estado === 'a-decorrer' || j.estado === 'intervalo';

/** "12'" com o relógio a contar ou parado; "Intervalo"; "Penáltis"; null se não está a decorrer. */
export function minutoTexto(j: Jogo): string | null {
  if (!aDecorrer(j)) return null;
  if (j.estado === 'intervalo' || j.relogio?.periodo === 'intervalo') return 'Intervalo';
  if (j.relogio?.periodo === 'penaltis') return j.penaltis ? `Penáltis ${j.penaltis[0]}–${j.penaltis[1]}` : 'Penáltis';
  const m = minutoMostrado(j.relogio, Date.now());
  return m === null ? 'A decorrer' : `${m}'`;
}

/** Parte do jogo a decorrer: "1.ª parte", "2.ª parte", "Prolongamento"; null nas outras. */
export function parteTexto(j: Jogo): string | null {
  if (!aDecorrer(j) || j.estado === 'intervalo') return null;
  return ({ primeira: '1.ª parte', segunda: '2.ª parte', prolongamento: 'Prolongamento' } as Record<string, string>)[j.relogio?.periodo ?? ''] ?? null;
}
/** Minuto e, com `comParte`, a parte por baixo: "12'\n2.ª parte" (o cartão tem white-space: pre). */
const minutoComParte = (j: Jogo, comParte: boolean) => {
  const m = minutoTexto(j);
  const p = comParte ? parteTexto(j) : null;
  return m && p && /'$/.test(m) ? `${m}\n${p}` : m;
};

/** Elementos com o minuto de um jogo a decorrer: atualizados a cada 5 s, sem novo pedido. */
const relogios = new Map<Element, { jogo: Jogo; comParte: boolean }>();
let tique: ReturnType<typeof setInterval> | undefined;
export function marcarMinuto(el: Element, j: Jogo, comParte = false) {
  relogios.set(el, { jogo: j, comParte });
  el.textContent = minutoComParte(j, comParte) ?? el.textContent;
  tique ??= setInterval(() => {
    for (const [e, r] of relogios) {
      if (!e.isConnected) relogios.delete(e);
      else e.textContent = minutoComParte(r.jogo, r.comParte) ?? e.textContent;
    }
  }, 5000);
}
export function largarMinuto(el: Element) {
  relogios.delete(el);
}
export const placar = (j: Jogo) => (j.golos ? `${j.golos[0]}–${j.golos[1]}` : null);
/** Desempate por penáltis: "(4–3 g.p.)", ou null se não houve. */
export const penaltisTexto = (j: Jogo) => (j.penaltis ? `(${j.penaltis[0]}–${j.penaltis[1]} g.p.)` : null);

/** Mostra a mensagem de erro de um contentor (data-erro) e tira o esqueleto. */
export function mostrarErro(contentor: Element | null) {
  if (!contentor) return;
  const p = document.createElement('p');
  p.className = 'erro-dados';
  p.textContent = 'Não foi possível carregar os dados. A página tenta outra vez dentro de momentos.';
  contentor.replaceChildren(p);
  contentor.removeAttribute('aria-busy');
}

/**
 * Ajusta o tamanho da letra de um nome de equipa para caber na coluna: quebra só entre palavras
 * (sem partir palavras), no máximo `linhas` linhas. Começa no tamanho do CSS e desce 1px de cada
 * vez até caber (ou até `minimo`). O elemento tem de ter a largura da coluna (não a do texto).
 */
export function caberNome(el: HTMLElement, linhas = 2, minimo = 11) {
  el.style.removeProperty('font-size');
  const texto = el.firstChild;
  if (!texto || !el.textContent?.trim()) return;
  const intervalo = document.createRange();
  intervalo.selectNodeContents(el);
  const cabe = () => {
    const largura = el.clientWidth;
    const rects = [...intervalo.getClientRects()].filter((r) => r.width > 0);
    if (rects.some((r) => r.width > largura + 0.5)) return false; // uma palavra não cabe na coluna
    return new Set(rects.map((r) => Math.round(r.top))).size <= linhas;
  };
  let tamanho = parseFloat(getComputedStyle(el).fontSize);
  while (!cabe() && tamanho > minimo) {
    tamanho -= 1;
    el.style.fontSize = `${tamanho}px`;
  }
}

/** Volta a ajustar os nomes quando chegam as letras e quando muda a largura da janela (rodar o telemóvel, por exemplo). */
export function caberNomesAoRedimensionar(seletor: string, linhas = 2, minimo = 11) {
  let pendente = 0;
  let largura = window.innerWidth;
  // A letra Barlow pode chegar depois da primeira medida: medir outra vez quando estiver pronta.
  void document.fonts?.ready.then(() => document.querySelectorAll<HTMLElement>(seletor).forEach((el) => caberNome(el, linhas, minimo)));
  window.addEventListener('resize', () => {
    if (window.innerWidth === largura) return;
    largura = window.innerWidth;
    cancelAnimationFrame(pendente);
    pendente = requestAnimationFrame(() => document.querySelectorAll<HTMLElement>(seletor).forEach((el) => caberNome(el, linhas, minimo)));
  });
}

/**
 * Uma linha de jogo (componente LinhaJogo, do <template id="modelo-jogo"> da página): equipas ou
 * origem ("1.º Grupo A"), hora ou minuto a contar, placar e etiqueta (por omissão, o grupo ou a fase).
 */
export function linhaJogo(j: Jogo, equipas: Map<number, Equipa>, etiqueta = etiquetaJogo(j)): HTMLLIElement {
  const li = clonar<HTMLLIElement>('modelo-jogo');
  li.id = `jogo-${j.id}`;
  const a = li.querySelector<HTMLAnchorElement>('a')!;
  const casa = nomeLado(equipas, j.casa, j.casaOrigem);
  const fora = nomeLado(equipas, j.fora, j.foraOrigem);
  const p = placar(j);
  const pen = penaltisTexto(j);
  const estado = j.estado === 'terminado' ? 'terminado' : aDecorrer(j) ? 'a-decorrer' : 'por-jogar';
  a.classList.remove('por-jogar', 'a-decorrer', 'terminado');
  a.classList.add(estado);
  a.href = hrefJogo(j);
  a.setAttribute(
    'aria-label',
    estado === 'terminado' && p
      ? `${casa} ${p} ${fora}${pen ? ` ${pen}` : ''}, terminado`
      : estado === 'a-decorrer'
        ? `${casa} contra ${fora}, a decorrer${p ? `, ${p}` : ''}${pen ? `, penáltis ${pen}` : ''}`
        : `${casa} contra ${fora}, ${horaFalada(j.inicio)}`,
  );
  // A decorrer: o minuto no lugar da hora (atualiza sozinho).
  const hora = a.querySelector('.g-hora')!;
  if (estado === 'a-decorrer') marcarMinuto(hora, j);
  else hora.textContent = horaLisboa(j.inicio);
  // Sem hora: "a confirmar" em letra pequena no lugar da hora.
  hora.classList.toggle('sem-hora', estado === 'por-jogar' && semHora(j.inicio));
  const [nc, nf] = a.querySelectorAll('.g-nome');
  nc.textContent = casa;
  nf.textContent = fora;
  const [ec, ef] = a.querySelectorAll('.emblema');
  emblema(ec, j.casa !== null ? equipas.get(j.casa) : undefined);
  emblema(ef, j.fora !== null ? equipas.get(j.fora) : undefined);
  const x = a.querySelector('.g-x')!;
  x.textContent = p ?? '×';
  x.classList.toggle('placar', !!p);
  // Penáltis: numa linha pequena por baixo do resultado (a coluna do resultado é estreita).
  a.querySelector('.g-pen')?.remove();
  if (pen) {
    const linhaPen = document.createElement('span');
    linhaPen.className = 'g-pen';
    linhaPen.setAttribute('aria-hidden', 'true');
    linhaPen.textContent = pen;
    a.append(linhaPen);
  }
  const et = a.querySelector('.g-etiqueta')!;
  et.textContent = estado === 'a-decorrer' ? (j.estado === 'intervalo' ? 'Intervalo' : 'A decorrer') : etiqueta;
  et.classList.toggle('ao-vivo', estado === 'a-decorrer');
  return li;
}

// ---- Classificação em direto ------------------------------------------------------------------

/**
 * Marca uma linha da tabela: equipa em jogo agora (ponto a pulsar e linha realçada) e lugares
 * ganhos ou perdidos face à definitiva (↑/↓). Chamar depois de nomeFinal (fica a seguir ao nome).
 */
export function marcarDireto(tr: HTMLTableRowElement, l: Linha | LinhaDireto, emJogo: Set<number>) {
  const jogaAgora = emJogo.has(l.equipa);
  tr.classList.toggle('em-jogo', jogaAgora);
  const nome = tr.querySelector('.equipa');
  nome?.querySelector('.marcas-direto')?.remove();
  const variacao = 'variacao' in l ? l.variacao : 0;
  if (!nome || (!jogaAgora && !variacao)) return;
  const marcas = document.createElement('span');
  marcas.className = 'marcas-direto';
  if (jogaAgora) {
    const p = document.createElement('span');
    p.className = 'ponto-vivo';
    p.setAttribute('aria-hidden', 'true');
    const t = document.createElement('span');
    t.className = 'visually-hidden';
    t.textContent = ' (a jogar agora)';
    marcas.append(p, t);
  }
  if (variacao) {
    const v = document.createElement('span');
    v.className = `variacao ${variacao > 0 ? 'sobe' : 'desce'}`;
    v.setAttribute('aria-hidden', 'true');
    v.textContent = `${variacao > 0 ? '↑' : '↓'}${Math.abs(variacao)}`;
    const t = document.createElement('span');
    t.className = 'visually-hidden';
    const n = Math.abs(variacao);
    t.textContent = ` (${variacao > 0 ? 'sobe' : 'desce'} ${n} ${n === 1 ? 'lugar' : 'lugares'} em direto)`;
    marcas.append(v, t);
  }
  nome.append(marcas);
}

/**
 * Equipas desclassificadas numa tabela de classificação (componente TabelaGrupo): na última linha,
 * esbatidas, com a etiqueta "Desclassificada", "–" em todas as colunas, sem posição e fora da ordenação
 * e dos apurados. A mesma para /grupos e /grupos/<letra>.
 */
export function juntarDesclassificadas(corpo: HTMLElement, modeloLinha: HTMLTableRowElement, ids: number[] | undefined, equipas: Map<number, Equipa>) {
  for (const id of ids ?? []) {
    const e = equipas.get(id);
    if (!e) continue;
    const tr = modeloLinha.cloneNode(true) as HTMLTableRowElement;
    tr.classList.remove('vago', 'apurado', 'pode-passar', 'em-jogo');
    tr.classList.add('desclassificada');
    tr.querySelectorAll('td').forEach((c, k) => k !== 1 && (c.textContent = '–'));
    const nome = tr.querySelector('.equipa');
    emblema(nome?.querySelector('.emblema') ?? null, e);
    nomeFinal(nome, e, e.nome);
    const selo = document.createElement('span');
    selo.className = 'selo desclassificada';
    selo.textContent = 'Desclassificada';
    nome?.append(selo);
    tr.setAttribute('aria-label', `${e.nome}: desclassificada`);
    corpo.append(tr);
  }
}

/** Põe (ou tira) a nota "Em direto · Classificação provisória…" logo a seguir a `depois`. */
export function notaDireto(depois: Element | null, direto: boolean) {
  if (!depois) return;
  const seguinte = depois.nextElementSibling;
  if (seguinte?.classList.contains('nota-direto')) seguinte.remove();
  if (!direto) return;
  const p = document.createElement('p');
  p.className = 'nota-direto';
  const e = document.createElement('span');
  e.className = 'etiqueta-vivo';
  e.textContent = 'Em direto';
  p.append(e, ' Classificação provisória, com o resultado em direto.');
  depois.after(p);
}

// ---- Forma e contagem decrescente --------------------------------------------------------------

/** Quadradinhos V / E / D dos últimos jogos (do mais antigo para o mais recente). */
export function formaRecente(lista: { letra: Letra }[]): HTMLElement {
  const s = document.createElement('span');
  s.className = 'forma';
  s.setAttribute('role', 'img');
  s.setAttribute('aria-label', `Últimos jogos: ${lista.map((f) => NOME_LETRA[f.letra].toLowerCase()).join(', ')}`);
  s.append(
    ...lista.map((f) => {
      const b = document.createElement('span');
      b.className = `ved ${f.letra.toLowerCase()}`;
      b.textContent = f.letra;
      b.setAttribute('aria-hidden', 'true');
      return b;
    }),
  );
  return s;
}

/** Contagem decrescente de um jogo por jogar, atualizada a cada 15 s; null tira-a. */
const contagens = new Map<HTMLElement, string>();
let relogioContagens = false;
export function marcarContagem(el: HTMLElement | null, inicio: string | null) {
  if (!el) return;
  const escrever = (e: HTMLElement, i: string) => {
    const t = contagem(i, new Date());
    if (e.textContent !== t) e.textContent = t;
    e.hidden = !t;
  };
  if (inicio === null) {
    contagens.delete(el);
    el.hidden = true;
    return;
  }
  if (!relogioContagens) setInterval(() => contagens.forEach((i, e) => escrever(e, i)), 15_000);
  relogioContagens = true;
  contagens.set(el, inicio);
  escrever(el, inicio);
}
