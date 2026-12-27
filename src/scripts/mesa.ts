// Mesa do jogo. Sem dependências de outros scripts do site (só as regras puras do relógio, as mesmas
// do servidor). Todas as escritas entram numa fila guardada no telemóvel (localStorage):
// - saem pela ordem, uma de cada vez, com Idempotency-Key fixo (repetir não duplica);
// - sem rede (ou com o servidor em baixo) ficam "por enviar" e voltam a tentar sozinhas;
// - cada golo/cartão tem uma chave própria, por isso pode desfazer-se mesmo antes de sair.
// O ecrã mostra o estado do servidor com a fila por cima (o que a mesa fez aparece logo).
import { ouvirDireto } from './direto-admin';
import { enviarPedidos, type FimEnvio } from './fila';
import { logo, temLogo } from './logos';
import { avisoSessao, pedidoAdmin, semSessao, sessaoValida } from './sessao';
import { caminhoJogo } from '../../worker/enderecos';
import { ordenarEventos } from '../../worker/ordem-eventos';
import { perguntar, textoSuspenso, type SuspensaoAviso } from './pergunta';
import {
  avisoTolerancia,
  duracaoParte,
  minutoMostrado,
  mmss,
  nomeParte,
  tempoDaParte,
  transicao,
  type AcaoRelogio,
  type ModoDesempate,
  type Periodo,
  type Relogio,
} from '../../worker/relogio-base';

type Tipo = 'golo' | 'autogolo' | 'golo-sem-marcador' | 'amarelo' | 'vermelho' | 'penalti-marcado' | 'penalti-falhado' | 'branco';
type Estado = 'agendado' | 'a-decorrer' | 'intervalo' | 'terminado';
interface Equipa {
  id: number;
  nome: string;
  slug?: string | null;
  sigla: string;
  cor: string;
}
interface Jogador {
  id: number;
  equipa: number;
  nome: string;
  numero: number | null;
}
interface Evento {
  id?: number;
  chave: string | null;
  tipo: Tipo;
  equipa: number;
  jogador: number | null;
  minuto: number | null;
  /** Parte do jogo em que foi registado (o servidor guarda-a; por enviar, a parte do momento). */
  periodo?: string | null;
  anulado: boolean;
  porEnviar?: boolean;
  /** Vermelho por 2.º amarelo (o servidor converte o 2.º amarelo do mesmo jogador). */
  segundoAmarelo?: boolean;
}
interface DadosJogo {
  agora: number;
  jogo: {
    id: number;
    ref: string | null;
    fase: string;
    grupo: string | null;
    inicio: string;
    estado: Estado;
    relogio: Relogio | null;
    teste: number;
    casa: number | null;
    fora: number | null;
    casaOrigem: string | null;
    foraOrigem: string | null;
    /** Empate no fim do tempo: null (grupos), penáltis diretos, ou prolongamento e penáltis (final e 3.º/4.º). */
    desempate: ModoDesempate | null;
  };
  equipas: Equipa[];
  jogadores: Jogador[];
  eventos: Evento[];
  suspensos: number[];
  /** Os suspensos com o jogo da expulsão (para o aviso). */
  suspensoes?: SuspensaoAviso[];
  /** Ficha de jogo de cada equipa (sem linhas de uma equipa = plantel inteiro). */
  fichas: LinhaFicha[];
  /** Hora do check-in de cada equipa (receção). */
  checkin?: { equipa: number; checkin: string | null }[];
  /** MVP do jogo (nome completo), ou null. */
  mvp?: { id: number; equipa: number; nome: string; por: string | null; em: string | null } | null;
  /** Quem pode ser MVP (jogo terminado): os jogadores da ficha, com o nome completo. */
  opcoesMvp?: Jogador[];
  toleranciaMin?: number;
}
interface LinhaFicha {
  equipa: number;
  jogador: number;
  numero: number | null;
  suspensoConfirmado: boolean;
}
type LinhaEnvio = { id: number; numero: number | null };
type CorpoFicha =
  | { jogo_id: number; equipa_id: number; jogadores: LinhaEnvio[]; confirmar_suspensos: number[] }
  | { jogo_id: number; equipa_id: number; juntar: LinhaEnvio; confirmar_suspenso: boolean }
  | { jogo_id: number; equipa_id: number; apagar: true };
interface JogoLista {
  /** Jogo dos grupos de uma equipa desclassificada: não conta e não aparece no site. */
  anulado?: number;
  id: number;
  ref: string | null;
  fase: string;
  grupo: string | null;
  inicio: string;
  estado: Estado;
  teste: number;
  casaNome: string | null;
  casaSigla: string | null;
  casaSlug?: string | null;
  foraNome: string | null;
  foraSigla: string | null;
  foraSlug?: string | null;
  casaOrigem: string | null;
  foraOrigem: string | null;
  casaCheckin?: string | null;
  foraCheckin?: string | null;
}
type Pedido =
  | { id: string; jogo: number; tipo: 'evento'; corpo: { chave: string; jogo_id: number; tipo: Tipo; equipa_id: number; jogador_id: number | null; minuto: number | null } }
  | { id: string; jogo: number; tipo: 'anular'; corpo: { anula_chave: string } | { anula: number } }
  | {
      id: string;
      jogo: number;
      tipo: 'relogio';
      corpo: { jogo_id: number; acao: AcaoRelogio; quando: number; tempo?: number; periodo?: Periodo; prolongamento2?: boolean };
    }
  | { id: string; jogo: number; tipo: 'ficha'; corpo: CorpoFicha }
  | { id: string; jogo: number; tipo: 'mvp'; corpo: { jogo_id: number; jogador_id: number | null } };

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const novaChave = () => crypto.randomUUID().replaceAll('-', '');
const CHAVE_FILA = 'mesa-fila-v1';
const CHAVE_JOGO = 'mesa-jogo';
const DESFAZER_MS = 10000;

const NOMES_TIPO: Record<Tipo, string> = {
  golo: 'Golo',
  autogolo: 'Autogolo',
  'golo-sem-marcador': 'Golo (sem marcador)',
  amarelo: 'Amarelo',
  vermelho: 'Vermelho',
  'penalti-marcado': 'Penálti marcado',
  'penalti-falhado': 'Penálti falhado',
  branco: 'Cartão branco',
};
const PERIODOS: Record<string, string> = {
  primeira: '1.ª parte',
  intervalo: 'Intervalo',
  segunda: '2.ª parte',
  prolongamento: 'Prolongamento',
  penaltis: 'Penáltis',
  fim: 'Terminado',
};

// ---- Estado -----------------------------------------------------------------------------------

let servidor: DadosJogo | null = null;
/** Diferença entre o relógio do servidor e o do telemóvel (ms). */
let desvio = 0;
let fila: Pedido[] = lerFila();
let aEnviar = false;
let semRede = false;
let sessaoExpirada = false;
let repetirEm: ReturnType<typeof setTimeout> | undefined;
let jogoAberto: number | null = null;

function lerFila(): Pedido[] {
  try {
    const f = JSON.parse(localStorage.getItem(CHAVE_FILA) ?? '[]');
    return Array.isArray(f) ? f : [];
  } catch {
    return [];
  }
}
function gravarFila() {
  localStorage.setItem(CHAVE_FILA, JSON.stringify(fila));
}
const agoraServidor = () => Date.now() + desvio;

// ---- Avisos -----------------------------------------------------------------------------------

function avisar(texto: string | null, ok = false) {
  const a = jogoAberto !== null ? $('[data-aviso]') : $('[data-aviso-lista]');
  a.hidden = !texto;
  a.textContent = texto ?? '';
  a.classList.toggle('ok', ok);
}

// ---- Pedidos ----------------------------------------------------------------------------------

async function ler<T>(caminho: string): Promise<{ estado: number; dados: T }> {
  const r = await pedidoAdmin(caminho, { headers: { Accept: 'application/json' } });
  if (semSessao(r)) throw new Error('sessão');
  return { estado: r.status, dados: (await r.json().catch(() => ({}))) as T };
}

/** Envia a fila, pela ordem. Pára no primeiro que falhar por rede (e volta a tentar mais tarde). */
async function enviarFila() {
  if (aEnviar || sessaoExpirada) return;
  aEnviar = true;
  clearTimeout(repetirEm);
  let fim: FimEnvio;
  try {
    fim = await enviarPedidos(fila, {
      pedir: pedidoAdmin,
      semSessao,
      caminho: (p) =>
        p.tipo === 'relogio' ? '/api/admin/relogio' : p.tipo === 'ficha' ? '/api/admin/ficha' : p.tipo === 'mvp' ? '/api/admin/mvp' : '/api/admin/eventos',
      saiu: () => {
        semRede = false;
        gravarFila();
        desenhar();
      },
      // Recusado (ex.: jogo já terminado): sai da fila e a mesa vê porquê.
      recusado: (erro) => avisar(`Não foi registado: ${erro}`),
    });
  } finally {
    aEnviar = false;
  }
  semRede = fim.motivo === 'sem-rede';
  if (fim.motivo === 'sessao') {
    sessaoExpirada = true;
    avisoSessao(true);
  }
  desenhar();
  if (fila.length && !sessaoExpirada) repetirEm = setTimeout(enviarFila, semRede ? 4000 : 1500);
  else if (jogoAberto !== null) void atualizar();
}

function juntar(p: Pedido) {
  fila.push(p);
  gravarFila();
  desenhar();
  void enviarFila();
}

// ---- Vista (servidor + fila) ------------------------------------------------------------------

interface Vista {
  estado: Estado;
  relogio: Relogio | null;
  eventos: Evento[];
  fichas: LinhaFicha[];
  /** MVP (id) e se a mudança ainda está por enviar. */
  mvp: number | null;
  mvpPorEnviar: boolean;
}
/** Fichas da última vista desenhada (para o número de cada jogador neste jogo). */
let fichasVista: LinhaFicha[] = [];

function vista(): Vista | null {
  if (!servidor) return null;
  let relogio = servidor.jogo.relogio;
  let estado = servidor.jogo.estado;
  const eventos = servidor.eventos.map((e) => ({ ...e }));
  let fichas = (servidor.fichas ?? []).map((l) => ({ ...l }));
  let mvp = servidor.mvp?.id ?? null;
  let mvpPorEnviar = false;
  const desempate = servidor.jogo.desempate ?? null;
  for (const p of fila) {
    if (p.jogo !== servidor.jogo.id) continue;
    if (p.tipo === 'relogio') {
      const c = p.corpo;
      const acerto =
        c.acao === 'acertar' && c.tempo !== undefined && c.periodo
          ? { tempo: c.tempo, periodo: c.periodo, prolongamento2: c.prolongamento2 ?? false, fase: servidor.jogo.fase }
          : undefined;
      const t = transicao(relogio, c.acao, c.quando, desempate, true, acerto);
      if (!('erro' in t)) ({ relogio, estado } = t);
    } else if (p.tipo === 'mvp') {
      mvp = p.corpo.jogador_id;
      mvpPorEnviar = true;
    } else if (p.tipo === 'ficha') {
      // A ficha por enviar já conta (a escolha de jogadores usa-a logo).
      const c = p.corpo;
      if ('apagar' in c) fichas = fichas.filter((l) => l.equipa !== c.equipa_id);
      else if ('juntar' in c) {
        if (!fichas.some((l) => l.jogador === c.juntar.id) && fichas.some((l) => l.equipa === c.equipa_id))
          fichas.push({ equipa: c.equipa_id, jogador: c.juntar.id, numero: c.juntar.numero, suspensoConfirmado: c.confirmar_suspenso });
      } else
        fichas = [
          ...fichas.filter((l) => l.equipa !== c.equipa_id),
          ...c.jogadores.map((l) => ({ equipa: c.equipa_id, jogador: l.id, numero: l.numero, suspensoConfirmado: c.confirmar_suspensos.includes(l.id) })),
        ];
    } else if (p.tipo === 'evento') {
      if (!eventos.some((e) => e.chave === p.corpo.chave)) {
        const c = p.corpo;
        eventos.push({ chave: c.chave, tipo: c.tipo, equipa: c.equipa_id, jogador: c.jogador_id, minuto: c.minuto, periodo: relogio?.periodo ?? null, anulado: false, porEnviar: true });
      }
    } else {
      const alvo = eventos.find((e) => ('anula_chave' in p.corpo ? e.chave === p.corpo.anula_chave : e.id === p.corpo.anula));
      if (alvo) {
        alvo.anulado = true;
        alvo.porEnviar = true;
      }
    }
  }
  fichasVista = fichas;
  return { estado, relogio, eventos, fichas, mvp, mvpPorEnviar };
}

/** A ficha de uma equipa neste jogo, pela ordem do número; null = sem ficha (plantel inteiro). */
function fichaDe(v: Vista | null, equipa: number): LinhaFicha[] | null {
  const l = (v?.fichas ?? []).filter((x) => x.equipa === equipa);
  return l.length ? l.sort((a, b) => (a.numero ?? 999) - (b.numero ?? 999)) : null;
}

function golos(v: Vista): [number, number] {
  const j = servidor!.jogo;
  let c = 0;
  let f = 0;
  for (const e of v.eventos) {
    if (e.anulado) continue;
    const paraCasa =
      e.tipo === 'golo' || e.tipo === 'golo-sem-marcador' ? e.equipa === j.casa : e.tipo === 'autogolo' ? e.equipa === j.fora : null;
    if (paraCasa === true) c++;
    else if (paraCasa === false) f++;
  }
  return [c, f];
}
function penaltis(v: Vista): [number, number] | null {
  const marcados = v.eventos.filter((e) => !e.anulado && e.tipo === 'penalti-marcado');
  if (!v.eventos.some((e) => !e.anulado && e.tipo.startsWith('penalti-'))) return null;
  const j = servidor!.jogo;
  return [marcados.filter((e) => e.equipa === j.casa).length, marcados.filter((e) => e.equipa === j.fora).length];
}

const equipaPorId = (id: number | null) => servidor?.equipas.find((e) => e.id === id);
const jogadorPorId = (id: number | null) => servidor?.jogadores.find((j) => j.id === id);
/**
 * Cartões deste jogo (sem os anulados; com os que ainda estão por enviar): quem já tem amarelo, quem
 * foi expulso (vermelho ou 2.º amarelo) e quais os amarelos por enviar que são o 2.º (o servidor
 * regista-os como expulsão). Um vermelho anulado deixa de contar: o jogador volta à escolha.
 */
function cartoes(v: Vista | null) {
  const comAmarelo = new Set<number>();
  const expulsos = new Set<number>();
  const segundos = new Set<Evento>();
  for (const e of v?.eventos ?? []) {
    if (e.anulado || e.jogador === null) continue;
    if (e.tipo === 'vermelho') expulsos.add(e.jogador);
    else if (e.tipo === 'amarelo') {
      if (comAmarelo.has(e.jogador)) {
        segundos.add(e);
        expulsos.add(e.jogador);
      } else comAmarelo.add(e.jogador);
    }
  }
  return { comAmarelo, expulsos, segundos };
}
const SEGUNDO_AMARELO = '2.º amarelo · expulsão';
const nomeEvento = (e: Evento, segundos: Set<Evento>) => (e.segundoAmarelo || segundos.has(e) ? SEGUNDO_AMARELO : NOMES_TIPO[e.tipo]);

/** Número neste jogo: o da ficha, se o jogador estiver nela; senão, o do plantel. */
function numeroDe(j: Jogador): number | null {
  const l = fichasVista.find((x) => x.jogador === j.id);
  return l ? l.numero : j.numero;
}
const nomeJogador = (j: Jogador | undefined) => {
  if (!j) return '';
  const n = numeroDe(j);
  return `${n !== null ? `n.º ${n} ` : ''}${j.nome}`;
};

/** Cor de texto (branco ou escuro) com mais contraste sobre a cor da equipa. */
function corTexto(cor: string) {
  const m = /^#([0-9a-f]{6})$/i.exec(cor);
  if (!m) return '#ffffff';
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Contraste com o branco (luminância 1) e com o escuro #16090b (luminância ≈ 0,004).
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.054 ? '#ffffff' : '#16090b';
}
function pintar(el: HTMLElement, e: Equipa | undefined) {
  if (!e || !/^#[0-9a-f]{6}$/i.test(e.cor)) return;
  // CSSOM (permitido pela CSP; não são atributos style no HTML).
  el.style.setProperty('--cor', e.cor);
  el.style.setProperty('--cor-texto', corTexto(e.cor));
}

/** Logótipo num quadrado branco; sem logótipo (ou se falhar), o lugar desaparece e fica só a sigla. */
function porLogo(el: HTMLElement, e: { slug?: string | null; sigla: string } | undefined, largura: number) {
  const chave = e && temLogo(e) ? e.slug! : '';
  if (el.dataset.logo === chave) return;
  el.dataset.logo = chave;
  el.hidden = !chave;
  el.replaceChildren(...(chave ? [logo(e!, largura, false, () => (el.hidden = true))] : []));
}

function botao(texto: string, classe: string, acao: () => void, desativado = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = classe;
  b.textContent = texto;
  b.disabled = desativado;
  b.addEventListener('click', acao);
  return b;
}

function desenhar() {
  const rede = $('[data-rede]');
  const pendentes = fila.length;
  rede.classList.toggle('pendente', pendentes > 0 && !semRede);
  rede.classList.toggle('sem-rede', semRede || sessaoExpirada);
  rede.textContent = sessaoExpirada
    ? 'Sessão expirou'
    : semRede
      ? `Sem rede · ${pendentes} por enviar`
      : pendentes
        ? `A enviar ${pendentes}…`
        : 'Tudo enviado ✓';

  const v = vista();
  if (!v || !servidor) return;
  const j = servidor.jogo;
  const casa = equipaPorId(j.casa);
  const fora = equipaPorId(j.fora);
  // Receção: sem check-in 10 min depois da hora do jogo (regulamento, art. 8).
  const tol = servidor.toleranciaMin ?? 10;
  const semCheckin = [casa, fora].filter(
    (e) => e && !servidor!.checkin?.find((c) => c.equipa === e.id)?.checkin && avisoTolerancia(j.inicio, v.estado, v.relogio, agoraServidor(), tol),
  );
  const aTol = $('[data-tolerancia]');
  aTol.hidden = !semCheckin.length;
  aTol.textContent = semCheckin.length
    ? `Tolerância de ${tol} min ultrapassada (regulamento, art. 8): ${semCheckin.map((e) => e!.sigla).join(' e ')} sem check-in na receção.`
    : '';
  $<HTMLAnchorElement>('[data-boletim]').href = j.ref && !j.teste ? `/admin/boletim/${caminhoJogo(j.ref)}` : `/admin/boletim/?jogo=${j.id}`;
  const [gc, gf] = golos(v);
  $('[data-sigla-casa]').textContent = casa?.sigla ?? '?';
  $('[data-sigla-fora]').textContent = fora?.sigla ?? '?';
  pintar($('[data-sigla-casa]'), casa);
  pintar($('[data-sigla-fora]'), fora);
  porLogo($('[data-logo-casa]'), casa, 36);
  porLogo($('[data-logo-fora]'), fora, 36);
  $('[data-nome-casa]').textContent = casa?.nome ?? j.casaOrigem ?? '';
  $('[data-nome-fora]').textContent = fora?.nome ?? j.foraOrigem ?? '';
  $('[data-golos-casa]').textContent = String(gc);
  $('[data-golos-fora]').textContent = String(gf);
  const pen = penaltis(v);
  $('[data-penaltis]').hidden = !pen;
  if (pen) $('[data-penaltis]').textContent = `Penáltis: ${pen[0]}–${pen[1]}`;
  $('[data-teste]').hidden = !j.teste;
  desenharTempo(v);

  // Relógio: só os botões que fazem sentido agora.
  const r = v.relogio;
  const corre = r?.desde != null;
  const b: HTMLButtonElement[] = [];
  const rel = (acao: AcaoRelogio, texto: string, classe = 'botao secundario') => b.push(botao(texto, classe, () => relogio(acao)));
  if (!r) rel('comecar', 'Começar o jogo', 'botao primario');
  else if (r.periodo === 'intervalo') rel('segunda', 'Começar a 2.ª parte', 'botao primario');
  else if (r.periodo === 'fim') {
    if (eu?.perfil === 'admin') rel('reabrir', 'Reabrir o jogo (administrador)');
  } else {
    if (r.periodo !== 'penaltis') rel(corre ? 'pausar' : 'retomar', corre ? 'Pausar' : 'Retomar', corre ? 'botao secundario' : 'botao primario');
    if (r.periodo !== 'penaltis') b.push(botao('Acertar tempo', 'botao secundario', abrirAcertar));
    if (r.periodo === 'primeira') rel('intervalo', 'Intervalo');
    if (r.periodo === 'prolongamento' && !r.prolongamento2) rel('prolongamento-2', '2.ª parte do prolongamento', corre ? 'botao secundario' : 'botao primario');
    // Eliminatórias, só com o jogo empatado: quartos, meias (e 3.º lugar por omissão) vão direto a
    // penáltis; a final e o 3.º/4.º têm prolongamento (2×5 min) e só depois penáltis.
    const [g1, g2] = golos(v);
    const empatado = g1 === g2;
    const modo = j.desempate ?? null;
    if (empatado && modo === 'prolongamento' && r.periodo === 'segunda') rel('prolongamento', 'Prolongamento (2×5 min)', 'botao primario');
    if (empatado && ((modo === 'penaltis' && r.periodo === 'segunda') || (modo === 'prolongamento' && r.periodo === 'prolongamento')))
      rel('penaltis', 'Penáltis', 'botao primario');
    if (r.periodo !== 'primeira') b.push(botao('Terminar o jogo', 'botao perigo', abrirFim));
  }
  $('[data-botoes-relogio]').replaceChildren(...b);

  // Botões por equipa.
  const terminado = v.estado === 'terminado';
  const emPenaltis = r?.periodo === 'penaltis';
  for (const [lado, eq, adv] of [
    ['casa', casa, fora],
    ['fora', fora, casa],
  ] as const) {
    const el = $(`[data-lado="${lado}"]`);
    if (!eq || !adv) {
      el.replaceChildren();
      continue;
    }
    const titulo = document.createElement('p');
    titulo.className = 'lado-titulo';
    titulo.textContent = eq.sigla;
    titulo.title = eq.nome;
    pintar(titulo, eq);
    const filhos: HTMLElement[] = [titulo];
    if (emPenaltis) {
      filhos.push(
        botao('Penálti marcado', 'acao golo', () => escolher('penalti-marcado', eq), terminado),
        botao('Penálti falhado', 'acao', () => escolher('penalti-falhado', eq), terminado),
      );
    } else {
      filhos.push(
        botao('Golo', 'acao golo', () => escolher('golo', eq), terminado),
        botao('Amarelo', 'acao amarelo', () => escolher('amarelo', eq), terminado),
        botao('Vermelho', 'acao vermelho', () => escolher('vermelho', eq), terminado),
        // Autogolo a favor desta equipa: marcado por um jogador do adversário.
        botao(`Autogolo do ${adv.sigla}`, 'acao pequena', () => escolher('autogolo', adv, eq), terminado),
      );
    }
    // Cartão branco (fair-play): a mesa durante o jogo; o admin também depois de terminado (sem reabrir).
    filhos.push(botao('Branco', 'acao pequena branco', () => escolher('branco', eq), terminado && eu?.perfil !== 'admin'));
    // Ficha de jogo: quem vai a jogo e com que número (sem ficha, o plantel inteiro).
    const ficha = fichaDe(v, eq.id);
    const bf = botao(ficha ? `Ficha · ${ficha.length} jogadores` : 'Ficha por entregar', `acao pequena ficha${ficha ? ' entregue' : ''}`, () => abrirFicha(eq), terminado && eu?.perfil !== 'admin');
    filhos.push(bf);
    el.replaceChildren(...filhos);
  }

  // Cronologia (mais recente primeiro), pela ordem do jogo: parte e minuto; nos penáltis, a de registo.
  const lista = ordenarEventos(v.eventos).reverse();
  const { segundos } = cartoes(v);
  $('[data-sem-eventos]').hidden = lista.length > 0;
  $('[data-cronologia]').replaceChildren(
    ...lista.map((e) => {
      const li = document.createElement('li');
      li.className = `registo${e.anulado ? ' anulado' : ''}`;
      const min = document.createElement('span');
      min.className = 'min';
      min.textContent = e.minuto !== null ? `${e.minuto}'` : '–';
      const oque = document.createElement('span');
      oque.className = 'o-que';
      const eq = equipaPorId(e.equipa);
      const favor = e.tipo === 'autogolo' ? equipaPorId(e.equipa === j.casa ? j.fora : j.casa) : undefined;
      oque.textContent = `${nomeEvento(e, segundos)} · ${favor ? `a favor de ${favor.sigla}` : eq?.sigla ?? ''}`;
      const det = document.createElement('small');
      det.textContent = [e.tipo === 'branco' && e.jogador === null ? 'À equipa' : nomeJogador(jogadorPorId(e.jogador)), e.anulado ? 'anulado' : ''].filter(Boolean).join(' · ');
      if (e.porEnviar) {
        const s = document.createElement('span');
        s.className = 'pendente';
        s.textContent = ' · por enviar';
        det.append(s);
      }
      oque.append(det);
      li.append(min, oque);
      if (!e.anulado && !terminado) li.append(botao('Anular', 'anular', () => anular(e)));
      // Jogo terminado: o admin ainda anula um cartão branco (com confirmação).
      else if (!e.anulado && e.tipo === 'branco' && eu?.perfil === 'admin')
        li.append(
          botao('Anular', 'anular', () =>
            void perguntar('Anular o cartão branco?', `${e.jogador === null ? 'À equipa' : nomeJogador(jogadorPorId(e.jogador)) || 'Jogador'} · ${eq?.sigla ?? ''}`, 'O jogo já terminou: só o administrador anula.').then(
              (sim) => sim && anular(e),
            ),
          ),
        );
      else li.append(document.createElement('span'));
      return li;
    }),
  );
  desenharMvp(v);
}

// ---- MVP do jogo ------------------------------------------------------------------------------

/** O MVP com o nome completo e a sigla da equipa ("Nome Completo · AAC"). */
function nomeMvp(id: number | null): string | null {
  if (id === null || !servidor) return null;
  const p = servidor.opcoesMvp?.find((x) => x.id === id) ?? (servidor.mvp?.id === id ? servidor.mvp : undefined);
  if (!p) return null;
  return `${p.nome} · ${equipaPorId(p.equipa)?.sigla ?? ''}`;
}

function desenharMvp(v: Vista) {
  const bloco = $('[data-bloco-mvp]');
  bloco.hidden = v.estado !== 'terminado';
  if (bloco.hidden || !servidor) return;
  const nome = nomeMvp(v.mvp);
  const atual = $('[data-mvp-atual]');
  atual.textContent = nome ?? 'Por escolher';
  if (v.mvpPorEnviar) {
    const s = document.createElement('span');
    s.className = 'pendente';
    s.textContent = ' · por enviar';
    atual.append(s);
  }
  const opcoes = servidor.opcoesMvp ?? [];
  $('[data-mvp-publico]').textContent = !opcoes.length
    ? 'Sem ficha de jogo: o MVP escolhe-se entre os jogadores da ficha.'
    : servidor.jogo.fase === 'grupos'
      ? 'Jogo dos grupos: o MVP fica só no admin, na mesa e no boletim (não sai no site).'
      : 'Eliminatória: o MVP aparece no site, com o nome curto e a equipa.';
  const escolher = $<HTMLButtonElement>('[data-mvp-escolher]');
  escolher.textContent = v.mvp === null ? 'Escolher MVP' : 'Trocar MVP';
  escolher.disabled = !opcoes.length;
  $('[data-mvp-tirar]').hidden = v.mvp === null;
}

/** null: escolher; número: confirmar esse jogador; 'tirar': confirmar tirar. */
let mvpEscolha: number | 'tirar' | null = null;

function abrirMvp(modo: 'escolher' | 'tirar') {
  const v = vista();
  if (!v || !servidor) return;
  mvpEscolha = modo === 'tirar' ? 'tirar' : null;
  desenharFolhaMvp(v);
  $<HTMLDialogElement>('[data-mvp]').showModal();
}

function desenharFolhaMvp(v: Vista) {
  if (!servidor) return;
  const j = servidor.jogo;
  const opcoes = servidor.opcoesMvp ?? [];
  const confirmar = mvpEscolha !== null;
  $('[data-mvp-titulo]').textContent = mvpEscolha === 'tirar' ? 'Tirar o MVP?' : confirmar ? 'Confirmar o MVP' : 'MVP do jogo';
  $('[data-mvp-nota]').textContent = confirmar ? '' : 'Toca no jogador (só os da ficha de jogo das duas equipas).';
  $('[data-mvp-nota]').hidden = confirmar;
  const equipas = $('[data-mvp-equipas]');
  equipas.hidden = confirmar;
  if (!confirmar) {
    equipas.replaceChildren(
      ...[j.casa, j.fora].flatMap((id) => {
        const eq = equipaPorId(id);
        const daEquipa = opcoes.filter((o) => o.equipa === id);
        if (!eq || !daEquipa.length) return [];
        const t = document.createElement('p');
        t.className = 'mvp-equipa';
        t.textContent = eq.nome;
        const grelha = document.createElement('div');
        grelha.className = 'jogadores';
        grelha.append(
          ...daEquipa.map((o) =>
            botaoJogador(o, v.mvp === o.id ? 'MVP ATUAL' : null, `jogador${v.mvp === o.id ? ' escolhido' : ''}`, () => {
              mvpEscolha = o.id;
              desenharFolhaMvp(v);
            }),
          ),
        );
        return [t, grelha];
      }),
    );
  }
  const pergunta = $('[data-mvp-pergunta]');
  pergunta.hidden = !confirmar;
  const sim = $<HTMLButtonElement>('[data-mvp-sim]');
  sim.hidden = !confirmar;
  if (mvpEscolha === 'tirar') {
    pergunta.textContent = `Tirar ${nomeMvp(v.mvp) ?? 'o MVP'}? O jogo fica sem MVP.`;
    sim.textContent = 'Sim, tirar';
    sim.className = 'botao perigo';
  } else if (mvpEscolha !== null) {
    const antes = nomeMvp(v.mvp);
    pergunta.textContent = `MVP: ${nomeMvp(mvpEscolha)}${antes && v.mvp !== mvpEscolha ? ` (em vez de ${antes})` : ''}?`;
    sim.textContent = 'Sim, gravar';
    sim.className = 'botao primario';
  }
  $('[data-mvp-cancelar]').textContent = confirmar && mvpEscolha !== 'tirar' ? 'Voltar' : 'Cancelar';
}

function gravarMvp() {
  if (!servidor || mvpEscolha === null) return;
  const jogador = mvpEscolha === 'tirar' ? null : mvpEscolha;
  $<HTMLDialogElement>('[data-mvp]').close();
  juntar({ id: novaChave(), jogo: servidor.jogo.id, tipo: 'mvp', corpo: { jogo_id: servidor.jogo.id, jogador_id: jogador } });
}

function desenharTempo(v = vista()) {
  if (!v || !servidor) return;
  const r = v.relogio;
  // Tempo da parte ao segundo, a subir: "12:47 · 1.ª parte de 15:00" (o site público só mostra o minuto).
  const t = tempoDaParte(r, agoraServidor(), servidor.jogo.fase);
  $('[data-minuto]').textContent = t ? mmss(t.ms) : '';
  $('[data-periodo]').textContent =
    r && t ? `${nomeParte(r)} de ${mmss(t.duracao)}${r.desde === null ? ' · parado' : ''}` : r ? PERIODOS[r.periodo] : 'Por começar';
  $('.tempo').classList.toggle('a-contar', r?.desde != null);
  desenharAcertar(v);
}

// ---- Acertar tempo ----------------------------------------------------------------------------
// A folha mostra o tempo atual (a contar, se o relógio contar) e o novo tempo: os botões somam ao
// tempo atual (o novo continua a contar com ele); escrever mm:ss fixa o valor. Aplicar manda o
// tempo da parte nesse instante, com a parte em que foi pedido (a fila e o servidor recusam se a
// parte mudou entretanto). Nunca abaixo de 00:00 nem acima da duração da parte.

let acerto: { ajuste: number; fixo: number | null; periodo: Periodo; prolongamento2: boolean } | null = null;
const folhaAcertar = () => $<HTMLDialogElement>('[data-acertar]');

function abrirAcertar() {
  const v = vista();
  const r = v?.relogio;
  if (!v || !r || !servidor || !tempoDaParte(r, agoraServidor(), servidor.jogo.fase)) return;
  acerto = { ajuste: 0, fixo: null, periodo: r.periodo, prolongamento2: !!r.prolongamento2 };
  $<HTMLInputElement>('[data-acertar-input]').value = '';
  $('[data-acertar-erro]').hidden = true;
  desenharAcertar(v);
  folhaAcertar().showModal();
}

/** Tempo atual da parte, duração, e o novo tempo (já dentro dos limites). */
function contasAcertar(v = vista()) {
  const r = v?.relogio;
  if (!acerto || !r || !servidor) return null;
  const t = tempoDaParte(r, agoraServidor(), servidor.jogo.fase);
  if (!t || r.periodo !== acerto.periodo || !!r.prolongamento2 !== acerto.prolongamento2) return null;
  const limitar = (ms: number) => Math.min(t.duracao, Math.max(0, ms));
  return { atual: t.ms, duracao: t.duracao, novo: limitar(acerto.fixo ?? t.ms + acerto.ajuste), limitar };
}

function desenharAcertar(v = vista()) {
  if (!acerto || !folhaAcertar().open) return;
  const c = contasAcertar(v);
  if (!c) {
    // A parte mudou (ou o jogo terminou) com a folha aberta: o acerto já não vale.
    acerto = null;
    folhaAcertar().close();
    avisar('O relógio mudou de parte: abre outra vez "Acertar tempo".');
    return;
  }
  const r = v!.relogio!;
  $('[data-acertar-parte]').textContent = `${nomeParte(r)} de ${mmss(c.duracao)}${r.desde === null ? ' · parado' : ' · a contar'}`;
  $('[data-acertar-atual]').textContent = mmss(c.atual);
  const entrada = $<HTMLInputElement>('[data-acertar-input]');
  // Enquanto se escreve, o campo fica como está; fora dele, mostra o novo tempo (a contar).
  if (document.activeElement !== entrada) entrada.value = mmss(c.novo);
  $('[data-acertar-novo]').textContent = mmss(c.novo);
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-ajuste]')) {
    const d = Number(b.dataset.ajuste);
    b.disabled = d < 0 ? c.novo <= 0 : c.novo >= c.duracao;
  }
}

/** "12:47", "12.47", "1247" ou "7" (minutos) → ms; null se não se percebe. */
function lerMmss(texto: string): number | null {
  const t = texto.trim();
  let m = /^(\d{1,2})[:.,h ](\d{1,2})$/.exec(t);
  if (m && Number(m[2]) < 60) return (Number(m[1]) * 60 + Number(m[2])) * 1000;
  m = /^(\d{3,4})$/.exec(t);
  if (m && Number(t.slice(-2)) < 60) return (Number(t.slice(0, -2)) * 60 + Number(t.slice(-2))) * 1000;
  m = /^(\d{1,2})$/.exec(t);
  if (m) return Number(m[1]) * 60_000;
  return null;
}

function ligarAcertar() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-ajuste]')) {
    b.addEventListener('click', () => {
      const c = contasAcertar();
      if (!acerto || !c) return;
      const novo = c.limitar(c.novo + Number(b.dataset.ajuste));
      if (acerto.fixo !== null) acerto.fixo = novo;
      else acerto.ajuste = novo - c.atual;
      $('[data-acertar-erro]').hidden = true;
      desenharAcertar();
    });
  }
  const entrada = $<HTMLInputElement>('[data-acertar-input]');
  entrada.addEventListener('input', () => {
    const c = contasAcertar();
    if (!acerto || !c) return;
    const ms = lerMmss(entrada.value);
    const erro = $('[data-acertar-erro]');
    if (ms === null) {
      erro.textContent = 'Escreve o tempo como mm:ss (ex.: 12:47).';
      erro.hidden = entrada.value.trim() === '';
      return;
    }
    erro.hidden = ms <= c.duracao;
    erro.textContent = `O máximo desta parte é ${mmss(c.duracao)}.`;
    acerto.fixo = c.limitar(ms);
    desenharAcertar();
  });
  entrada.addEventListener('blur', () => desenharAcertar());
  $('[data-acertar-cancelar]').addEventListener('click', () => {
    acerto = null;
    folhaAcertar().close();
  });
  folhaAcertar().addEventListener('close', () => (acerto = null));
  $('[data-acertar-form]').addEventListener('submit', (e) => {
    e.preventDefault();
    const c = contasAcertar();
    if (!servidor || !acerto || !c) return;
    const tempo = Math.round(c.novo);
    const { periodo, prolongamento2 } = acerto;
    acerto = null;
    folhaAcertar().close();
    avisar(null);
    juntar({
      id: novaChave(),
      jogo: servidor.jogo.id,
      tipo: 'relogio',
      corpo: { jogo_id: servidor.jogo.id, acao: 'acertar', quando: agoraServidor(), tempo, periodo, prolongamento2 },
    });
    avisar(`Tempo acertado: ${mmss(tempo)}.`, true);
  });
}

// ---- Ações ------------------------------------------------------------------------------------

function relogio(acao: AcaoRelogio) {
  if (!servidor) return;
  avisar(null);
  juntar({ id: novaChave(), jogo: servidor.jogo.id, tipo: 'relogio', corpo: { jogo_id: servidor.jogo.id, acao, quando: agoraServidor() } });
}

let toastAte: ReturnType<typeof setTimeout> | undefined;
function mostrarToast(texto: string, desfazer: () => void) {
  const t = $('[data-toast]');
  $('[data-toast-texto]').textContent = texto;
  t.hidden = false;
  const b = $<HTMLButtonElement>('[data-toast-desfazer]');
  const novo = b.cloneNode(true) as HTMLButtonElement;
  b.replaceWith(novo);
  novo.addEventListener('click', () => {
    desfazer();
    t.hidden = true;
  });
  clearTimeout(toastAte);
  toastAte = setTimeout(() => (t.hidden = true), DESFAZER_MS);
}

function registar(tipo: Tipo, equipa: Equipa, jogador: Jogador | null, aFavor?: Equipa) {
  if (!servidor) return;
  const v = vista();
  const chave = novaChave();
  // Jogo terminado (cartão branco lançado depois pelo admin): sem minuto.
  const minuto = v?.relogio && v.relogio.periodo !== 'penaltis' && v.estado !== 'terminado' ? minutoMostrado(v.relogio, agoraServidor()) : null;
  juntar({
    id: chave,
    jogo: servidor.jogo.id,
    tipo: 'evento',
    corpo: { chave, jogo_id: servidor.jogo.id, tipo, equipa_id: equipa.id, jogador_id: jogador?.id ?? null, minuto },
  });
  const quem = jogador ? ` · ${nomeJogador(jogador)}` : tipo === 'branco' ? ' · à equipa' : '';
  // 2.º amarelo do mesmo jogador: a mesa avisa (o servidor regista a expulsão).
  const segundo = tipo === 'amarelo' && jogador !== null && cartoes(v).comAmarelo.has(jogador.id);
  if (segundo) avisar(`2.º amarelo: expulsão · ${nomeJogador(jogador)}`);
  mostrarToast(`${segundo ? '2.º amarelo: expulsão ·' : NOMES_TIPO[tipo]} ${aFavor ? `a favor de ${aFavor.sigla}` : equipa.sigla}${minuto !== null ? ` · ${minuto}'` : ''}${quem}`, () =>
    anular({ chave, tipo, equipa: equipa.id, jogador: jogador?.id ?? null, minuto, anulado: false }),
  );
}

function anular(e: Evento) {
  if (!servidor) return;
  // Ainda não saiu (sem rede): tira-se da fila e pronto.
  const i = fila.findIndex((p) => p.tipo === 'evento' && p.corpo.chave === e.chave);
  if (i >= 0 && !(i === 0 && aEnviar)) {
    fila.splice(i, 1);
    gravarFila();
    desenhar();
    return;
  }
  const corpo = e.chave ? { anula_chave: e.chave } : { anula: e.id! };
  juntar({ id: novaChave(), jogo: servidor.jogo.id, tipo: 'anular', corpo });
}

// Folha "escolher o jogador"
let escolha: { tipo: Tipo; equipa: Equipa; aFavor?: Equipa } | null = null;

/** Botão de um jogador na folha (número deste jogo, nome curto e marca: expulso, suspenso, 2.º amarelo). */
function botaoJogador(j: Jogador, marca: string | null, classe: string, acao: (b: HTMLButtonElement) => void, desativado = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = classe;
  const n = document.createElement('span');
  n.className = 'n';
  const num = numeroDe(j);
  n.textContent = num !== null ? String(num) : j.nome.split(' ')[0];
  const nome = document.createElement('span');
  nome.className = 'nome-j';
  nome.textContent = j.nome;
  b.append(n, nome);
  if (marca) {
    const s = document.createElement('span');
    s.className = 'susp';
    s.textContent = marca;
    b.append(s);
  }
  b.disabled = desativado;
  b.addEventListener('click', () => acao(b));
  return b;
}

function escolher(tipo: Tipo, equipa: Equipa, aFavor?: Equipa) {
  if (!servidor) return;
  escolha = { tipo, equipa, aFavor };
  const folha = $<HTMLDialogElement>('[data-folha]');
  $('[data-folha-titulo]').textContent = aFavor ? `Autogolo a favor de ${aFavor.sigla}` : `${NOMES_TIPO[tipo]} · ${equipa.sigla}`;
  $('[data-folha-nota]').textContent = aFavor ? `Quem marcou na própria baliza (${equipa.nome})?` : `Toca no jogador do ${equipa.nome}.`;
  const suspensos = new Set(servidor.suspensos);
  const v = vista();
  const { comAmarelo, expulsos } = cartoes(v);
  // Expulsos neste jogo: não marcam nem batem penáltis (não aparecem); nos cartões, aparecem desativados.
  // O branco (fair-play) pode ir a qualquer jogador da ficha, mesmo expulso.
  const branco = tipo === 'branco';
  const cartao = tipo === 'amarelo' || tipo === 'vermelho' || branco;
  const plantel = servidor.jogadores.filter((j) => j.equipa === equipa.id && (cartao || !expulsos.has(j.id)));
  // Com ficha: só os da ficha (pelo número), e os outros do plantel atrás de "Outro jogador do plantel".
  const ficha = fichaDe(v, equipa.id);
  const naFicha = ficha ? ficha.map((l) => plantel.find((j) => j.id === l.jogador)).filter((j): j is Jogador => !!j) : plantel;
  const outros = ficha ? plantel.filter((j) => !ficha.some((l) => l.jogador === j.id)) : [];
  const marcaDe = (j: Jogador) =>
    expulsos.has(j.id) ? 'EXPULSO' : suspensos.has(j.id) ? 'SUSPENSO' : tipo === 'amarelo' && comAmarelo.has(j.id) ? '2.º AMARELO' : null;
  $('[data-folha-jogadores]').replaceChildren(
    ...naFicha.map((j) =>
      botaoJogador(j, marcaDe(j), `jogador${suspensos.has(j.id) || expulsos.has(j.id) ? ' suspenso' : ''}`, () => {
        folha.close();
        registar(tipo, equipa, j, aFavor);
      }, expulsos.has(j.id) && !branco),
    ),
  );
  // "Outro jogador do plantel": junta-o à ficha e regista. Suspenso: aviso com "Continuar"/"Cancelar".
  const outrosEl = $('[data-folha-outros]');
  const abrirOutros = $<HTMLButtonElement>('[data-folha-outro]');
  outrosEl.hidden = true;
  abrirOutros.hidden = !outros.length;
  abrirOutros.textContent = `Outro jogador do plantel (${outros.length})`;
  outrosEl.replaceChildren(
    ...outros.map((j) => {
      const suspenso = suspensos.has(j.id);
      return botaoJogador(j, marcaDe(j), `jogador outro${suspenso || expulsos.has(j.id) ? ' suspenso' : ''}`, async () => {
        if (suspenso && !(await perguntarSuspenso(j))) return;
        folha.close();
        juntarFicha(equipa, j, suspenso);
        registar(tipo, equipa, j, aFavor);
      }, expulsos.has(j.id) && !branco);
    }),
  );
  const sem = $<HTMLButtonElement>('[data-folha-sem]');
  // Golo sem marcador (não se sabe quem marcou), penálti sem jogador e branco à equipa.
  sem.hidden = !(tipo === 'golo' || tipo.startsWith('penalti-') || branco);
  sem.textContent = tipo === 'golo' ? 'Golo sem marcador' : branco ? 'À equipa' : 'Sem jogador';
  folha.showModal();
}

/** Aviso de jogador suspenso posto na ficha: não bloqueia, quem decide é a organização. */
function perguntarSuspenso(j: Jogador): Promise<boolean> {
  const s = servidor?.suspensoes?.find((x) => x.jogador === j.id);
  return perguntar(j.nome, textoSuspenso(s), 'Não bloqueia: quem decide é a organização.');
}

/** "Outro jogador do plantel": junta à ficha da equipa (com o número do plantel). */
function juntarFicha(equipa: Equipa, j: Jogador, confirmarSuspenso: boolean) {
  if (!servidor) return;
  const jogo = servidor.jogo.id;
  juntar({ id: novaChave(), jogo, tipo: 'ficha', corpo: { jogo_id: jogo, equipa_id: equipa.id, juntar: { id: j.id, numero: j.numero }, confirmar_suspenso: confirmarSuspenso } });
}

// ---- Ficha de jogo ----------------------------------------------------------------------------

let fichaAberta: Equipa | null = null;

function abrirFicha(eq: Equipa) {
  if (!servidor) return;
  fichaAberta = eq;
  const v = vista();
  const ficha = fichaDe(v, eq.id);
  const suspensos = new Set(servidor.suspensos);
  $('[data-ficha-titulo]').textContent = `Ficha de jogo · ${eq.sigla}`;
  $('[data-ficha-nota]').textContent = ficha
    ? `${eq.nome}: ${ficha.length} jogadores na ficha. Muda e guarda para substituir.`
    : `${eq.nome}: marca quem vai a jogo e o número da camisola neste jogo. Sem ficha, a mesa usa o plantel inteiro.`;
  $('[data-ficha-erro]').hidden = true;
  $<HTMLButtonElement>('[data-ficha-apagar]').hidden = !ficha;
  const naFicha = new Map((ficha ?? []).map((l) => [l.jogador, l]));
  const plantel = servidor.jogadores
    .filter((j) => j.equipa === eq.id)
    .sort((a, b) => (naFicha.get(a.id)?.numero ?? a.numero ?? 999) - (naFicha.get(b.id)?.numero ?? b.numero ?? 999) || a.nome.localeCompare(b.nome, 'pt'));
  $('[data-ficha-linhas]').replaceChildren(
    ...plantel.map((j) => {
      const suspenso = suspensos.has(j.id);
      const linha = document.createElement('div');
      linha.className = `linha-ficha${suspenso ? ' suspenso' : ''}`;
      linha.dataset.jogador = String(j.id);
      const marcar = document.createElement('label');
      marcar.className = 'marcar';
      const caixa = document.createElement('input');
      caixa.type = 'checkbox';
      caixa.dataset.vai = '';
      // Por omissão: a ficha guardada; sem ficha, todos menos os suspensos.
      caixa.checked = ficha ? naFicha.has(j.id) : !suspenso;
      const nome = document.createElement('span');
      nome.className = 'nome-j';
      nome.textContent = j.nome;
      marcar.append(caixa, nome);
      if (suspenso) {
        const s = document.createElement('span');
        s.className = 'susp';
        s.textContent = 'SUSPENSO';
        marcar.append(s);
      }
      const num = document.createElement('input');
      num.type = 'text';
      num.inputMode = 'numeric';
      num.maxLength = 2;
      num.className = 'num';
      num.dataset.numero = '';
      num.setAttribute('aria-label', `Número de ${j.nome}`);
      num.placeholder = 'n.º';
      const n = naFicha.has(j.id) ? naFicha.get(j.id)!.numero : j.numero;
      num.value = n === null ? '' : String(n);
      linha.append(marcar, num);
      if (suspenso) {
        // Suspenso só entra com "Marcar mesmo assim" (fica na ficha e na auditoria).
        const mesmo = document.createElement('label');
        mesmo.className = 'mesmo-assim';
        const c = document.createElement('input');
        c.type = 'checkbox';
        c.dataset.confirmar = '';
        c.checked = naFicha.get(j.id)?.suspensoConfirmado ?? false;
        mesmo.append(c, ' Marcar mesmo assim');
        const mostrar = () => (mesmo.hidden = !caixa.checked);
        // Marcar um suspenso: aviso com "Continuar" (fica marcado "mesmo assim") ou "Cancelar" (sai).
        caixa.addEventListener('change', async () => {
          if (caixa.checked && !c.checked) {
            const sim = await perguntarSuspenso(j);
            caixa.checked = sim;
            c.checked = sim;
          }
          mostrar();
        });
        mostrar();
        linha.append(mesmo);
      }
      return linha;
    }),
  );
  $<HTMLDialogElement>('[data-ficha]').showModal();
}

function erroFicha(texto: string) {
  const e = $('[data-ficha-erro]');
  e.textContent = texto;
  e.hidden = false;
}

function guardarFicha() {
  if (!servidor || !fichaAberta) return;
  const jogadores: LinhaEnvio[] = [];
  const confirmar: number[] = [];
  for (const linha of document.querySelectorAll<HTMLElement>('[data-ficha-linhas] .linha-ficha')) {
    if (!linha.querySelector<HTMLInputElement>('[data-vai]')!.checked) continue;
    const id = Number(linha.dataset.jogador);
    const nome = linha.querySelector('.nome-j')!.textContent;
    const bruto = linha.querySelector<HTMLInputElement>('[data-numero]')!.value.trim();
    if (bruto !== '' && !/^\d{1,2}$/.test(bruto)) return erroFicha(`Número inválido em ${nome} (0 a 99).`);
    const c = linha.querySelector<HTMLInputElement>('[data-confirmar]');
    if (c && !c.checked) return erroFicha(`${nome} está suspenso: marca "Marcar mesmo assim" ou tira-o da ficha.`);
    if (c) confirmar.push(id);
    jogadores.push({ id, numero: bruto === '' ? null : Number(bruto) });
  }
  if (!jogadores.length) return erroFicha('Marca pelo menos um jogador.');
  const nums = jogadores.map((l) => l.numero).filter((n): n is number => n !== null);
  const rep = nums.find((n, i) => nums.indexOf(n) !== i);
  if (rep !== undefined) return erroFicha(`O número ${rep} está repetido.`);
  const jogo = servidor.jogo.id;
  $<HTMLDialogElement>('[data-ficha]').close();
  juntar({ id: novaChave(), jogo, tipo: 'ficha', corpo: { jogo_id: jogo, equipa_id: fichaAberta.id, jogadores, confirmar_suspensos: confirmar } });
  avisar(`Ficha do ${fichaAberta.sigla} guardada: ${jogadores.length} jogadores.`, true);
}

function apagarFicha(b: HTMLButtonElement) {
  if (!servidor || !fichaAberta) return;
  // Dois toques: o primeiro pede confirmação no próprio botão.
  if (!b.classList.contains('confirmar')) {
    b.classList.add('confirmar');
    b.textContent = 'Toca outra vez para apagar';
    return;
  }
  const jogo = servidor.jogo.id;
  $<HTMLDialogElement>('[data-ficha]').close();
  juntar({ id: novaChave(), jogo, tipo: 'ficha', corpo: { jogo_id: jogo, equipa_id: fichaAberta.id, apagar: true } });
  avisar(`Ficha do ${fichaAberta.sigla} apagada: a mesa volta a usar o plantel inteiro.`, true);
}

function abrirFim() {
  const v = vista();
  if (!v || !servidor) return;
  const j = servidor.jogo;
  const [gc, gf] = golos(v);
  // Eliminatórias: só termina com vencedor (o servidor também recusa).
  const pen = penaltis(v);
  if (j.desempate && gc === gf && !(pen && pen[0] !== pen[1])) {
    const r = v.relogio;
    avisar(
      j.desempate === 'prolongamento' && r?.periodo === 'segunda'
        ? 'Empate: segue-se o prolongamento (2×5 min) e, se continuar empatado, penáltis.'
        : 'Empate: nas eliminatórias o jogo só termina com um vencedor. Passa aos penáltis.',
    );
    return;
  }
  const casa = equipaPorId(j.casa);
  const fora = equipaPorId(j.fora);
  $('[data-fim-resultado]').textContent = `${casa?.sigla} ${gc}–${gf} ${fora?.sigla}`;
  const { segundos } = cartoes(v);
  const linhas = ordenarEventos(v.eventos)
    .filter((e) => !e.anulado && e.tipo !== 'penalti-falhado')
    .map((e) => {
      const p = document.createElement('p');
      const favor = e.tipo === 'autogolo' ? equipaPorId(e.equipa === j.casa ? j.fora : j.casa) : undefined;
      p.textContent = `${e.minuto !== null ? `${e.minuto}' ` : ''}${nomeEvento(e, segundos)} · ${favor ? `a favor de ${favor.sigla}` : equipaPorId(e.equipa)?.sigla ?? ''}${e.jogador ? ` · ${nomeJogador(jogadorPorId(e.jogador))}` : ''}`;
      return p;
    });
  if (pen) {
    const p = document.createElement('p');
    p.textContent = `Penáltis: ${pen[0]}–${pen[1]}`;
    linhas.push(p);
  }
  if (!linhas.length) {
    const p = document.createElement('p');
    p.textContent = 'Sem golos nem cartões.';
    linhas.push(p);
  }
  $('[data-fim-resumo]').replaceChildren(...linhas);
  $<HTMLDialogElement>('[data-fim]').showModal();
}

// ---- Leitura e ecrãs --------------------------------------------------------------------------

/** Passou a tolerância (minutos depois da hora do jogo) e o jogo ainda não começou? */
function foraDaTolerancia(inicio: string, estado: Estado, tolerancia: number) {
  return avisoTolerancia(inicio, estado, null, agoraServidor(), tolerancia);
}

let eu: { email: string; perfil: string } | null = null;
let toleranciaLista = 10;

async function atualizar() {
  if (jogoAberto === null || document.visibilityState !== 'visible') return;
  try {
    const { estado, dados } = await ler<DadosJogo & { erro?: string }>(`/api/admin/mesa?jogo=${jogoAberto}`);
    if (estado !== 200) {
      avisar(dados.erro ?? `Não foi possível ler o jogo (erro ${estado}).`);
      return;
    }
    desvio = dados.agora - Date.now();
    servidor = dados;
    if (!fila.length) semRede = false;
    desenhar();
  } catch (e) {
    if ((e as Error).message === 'sessão') {
      sessaoExpirada = true;
      avisoSessao(true);
    } else semRede = true;
    desenhar();
  }
}

async function abrirJogo(id: number) {
  jogoAberto = id;
  servidor = null;
  localStorage.setItem(CHAVE_JOGO, String(id));
  $('[data-ecra-lista]').hidden = true;
  $('[data-ecra-jogo]').hidden = false;
  avisar(null);
  await atualizar();
  void manterEcraLigado();
  void enviarFila();
}

const DIA = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', weekday: 'long', day: 'numeric', month: 'long' });
const HORA = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit' });

async function mostrarLista() {
  jogoAberto = null;
  localStorage.removeItem(CHAVE_JOGO);
  $('[data-ecra-jogo]').hidden = true;
  $('[data-ecra-lista]').hidden = false;
  const { estado, dados } = await ler<{ agora?: number; jogos: JogoLista[]; toleranciaMin?: number; erro?: string }>('/api/admin/mesa');
  if (estado !== 200) {
    avisar(dados.erro ?? `Não foi possível ler os jogos (erro ${estado}).`);
    return;
  }
  if (dados.agora) desvio = dados.agora - Date.now();
  toleranciaLista = dados.toleranciaMin ?? 10;
  const filhos: HTMLElement[] = [];
  let diaAntes = '';
  for (const j of dados.jogos) {
    const dia = j.teste ? 'Jogos a fingir (teste)' : DIA.format(new Date(j.inicio));
    if (dia !== diaAntes) {
      const h = document.createElement('h2');
      h.className = 'dia-jogos';
      h.textContent = dia;
      filhos.push(h);
      diaAntes = dia;
    }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'jogo-lista';
    const hora = document.createElement('span');
    hora.className = 'hora';
    // Só o dia ("AAAA-MM-DD"): a hora ainda está por confirmar.
    hora.textContent = j.inicio.length === 10 ? 'a confirmar' : HORA.format(new Date(j.inicio));
    hora.classList.toggle('sem-hora', j.inicio.length === 10);
    const quem = document.createElement('span');
    // Origem ("Vencedor Meia 1"): o número não fica sozinho na linha de baixo.
    const lado = (sigla: string | null, origem: string | null) => sigla ?? origem?.replace(/ (?=\S{1,5}$)/, '\u00a0') ?? '?';
    const comLogo = (sigla: string | null, slug: string | null | undefined) => {
      const q = document.createElement('span');
      q.className = 'logo pequeno';
      porLogo(q, sigla ? { sigla, slug } : undefined, 24);
      const img = q.querySelector('img');
      if (img) img.alt = ''; // a sigla já está escrita ao lado
      return img ? [q] : [];
    };
    // Cada equipa numa só linha: se não couber, parte-se entre as duas.
    const equipaLista = (sigla: string | null, slug: string | null | undefined, origem: string | null, depois: string) => {
      const s = document.createElement('span');
      s.className = sigla ? 'equipa-lista' : '';
      s.append(...comLogo(sigla, slug), `${lado(sigla, origem)}${depois}`);
      return s;
    };
    quem.append(equipaLista(j.casaSigla, j.casaSlug, j.casaOrigem, ' ×'), ' ', equipaLista(j.foraSigla, j.foraSlug, j.foraOrigem, ''));
    if (j.teste) {
      const t = document.createElement('span');
      t.className = 'etiqueta-teste';
      t.textContent = 'TESTE';
      quem.append(t);
    }
    const atrasadas = (['casa', 'fora'] as const).filter(
      (l) => j[`${l}Sigla`] && !j[`${l}Checkin`] && foraDaTolerancia(j.inicio, j.estado, toleranciaLista),
    );
    if (atrasadas.length) {
      const t = document.createElement('span');
      t.className = 'etiqueta-tolerancia';
      t.textContent = `Sem check-in: ${atrasadas.map((l) => j[`${l}Sigla`]).join(', ')}`;
      quem.append(t);
    }
    const det = document.createElement('small');
    det.className = 'estado';
    det.textContent = ` ${j.grupo ? `Grupo ${j.grupo}` : ({ oitavos: 'Oitavos', quartos: 'Quartos', meias: 'Meia-final', terceiro: '3.º lugar', final: 'Final' } as Record<string, string>)[j.fase] ?? j.fase}${j.ref && !j.grupo ? ` · ${j.ref}` : ''}`;
    quem.append(document.createElement('br'), det);
    const est = document.createElement('span');
    est.className = `estado${j.estado === 'a-decorrer' || j.estado === 'intervalo' ? ' vivo' : ''}`;
    est.textContent = j.anulado ? 'Anulado' : { agendado: 'Por jogar', 'a-decorrer': 'A decorrer', intervalo: 'Intervalo', terminado: 'Terminado' }[j.estado];
    b.append(hora, quem, est);
    b.addEventListener('click', () => void abrirJogo(j.id));
    filhos.push(b);
  }
  if (!filhos.length) {
    const p = document.createElement('p');
    p.className = 'vazio';
    p.textContent = 'Não há jogos.';
    filhos.push(p);
  }
  $('[data-jogos]').replaceChildren(...filhos);
}

// Ecrã sempre ligado durante o jogo (se o navegador deixar).
let bloqueio: { release(): Promise<void> } | null = null;
async function manterEcraLigado() {
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (wl && jogoAberto !== null && !bloqueio) {
      bloqueio = await wl.request('screen');
      (bloqueio as unknown as EventTarget).addEventListener?.('release', () => (bloqueio = null));
    }
  } catch {
    // sem permissão (ex.: bateria fraca): continua sem
  }
}

/** Entrou outra vez (ex.: noutro separador): esconde o aviso e a fila sai. */
async function voltouSessao() {
  if (!sessaoExpirada || !(await sessaoValida())) return;
  sessaoExpirada = false;
  avisoSessao(false);
  desenhar();
  void enviarFila();
}

async function iniciar() {
  try {
    const r = await ler<{ email: string; perfil: string; erro?: string }>('/api/admin/eu');
    if (r.estado !== 200) throw new Error(r.dados.erro ?? `erro ${r.estado}`);
    eu = r.dados;
  } catch (e) {
    $('[data-ecra-lista]').hidden = false;
    if ((e as Error).message === 'sessão') {
      sessaoExpirada = true;
      avisoSessao(true);
    } else avisar(`Não foi possível entrar: ${(e as Error).message}`);
    return;
  }
  $('[data-quem]').textContent = `${eu.email} · ${eu.perfil === 'admin' ? 'Administrador' : eu.perfil === 'mesa' ? 'Mesa' : eu.perfil}`;
  if (eu.perfil !== 'mesa' && eu.perfil !== 'admin') {
    $('[data-ecra-lista]').hidden = false;
    avisar('O teu perfil não usa a mesa do jogo.');
    return;
  }

  $('[data-trocar]').addEventListener('click', () => void mostrarLista());
  $('[data-folha-cancelar]').addEventListener('click', () => $<HTMLDialogElement>('[data-folha]').close());
  $('[data-folha-sem]').addEventListener('click', () => {
    $<HTMLDialogElement>('[data-folha]').close();
    if (!escolha) return;
    registar(escolha.tipo === 'golo' ? 'golo-sem-marcador' : escolha.tipo, escolha.equipa, null);
  });
  $('[data-fim-nao]').addEventListener('click', () => $<HTMLDialogElement>('[data-fim]').close());
  ligarAcertar();
  $('[data-folha-outro]').addEventListener('click', (e) => {
    $('[data-folha-outros]').hidden = false;
    (e.currentTarget as HTMLElement).hidden = true;
  });
  $('[data-ficha-guardar]').addEventListener('click', guardarFicha);
  $('[data-ficha-cancelar]').addEventListener('click', () => $<HTMLDialogElement>('[data-ficha]').close());
  $('[data-ficha-apagar]').addEventListener('click', (e) => apagarFicha(e.currentTarget as HTMLButtonElement));
  $<HTMLDialogElement>('[data-ficha]').addEventListener('close', () => {
    const b = $<HTMLButtonElement>('[data-ficha-apagar]');
    b.classList.remove('confirmar');
    b.textContent = 'Apagar ficha';
  });
  $('[data-mvp-escolher]').addEventListener('click', () => abrirMvp('escolher'));
  $('[data-mvp-tirar]').addEventListener('click', () => abrirMvp('tirar'));
  $('[data-mvp-sim]').addEventListener('click', gravarMvp);
  $('[data-mvp-cancelar]').addEventListener('click', () => {
    const v = vista();
    // "Voltar" (da confirmação de um jogador): à lista; senão fecha.
    if (v && typeof mvpEscolha === 'number') {
      mvpEscolha = null;
      desenharFolhaMvp(v);
    } else $<HTMLDialogElement>('[data-mvp]').close();
  });
  $('[data-fim-sim]').addEventListener('click', () => {
    $<HTMLDialogElement>('[data-fim]').close();
    relogio('terminar');
  });

  window.addEventListener('online', () => {
    semRede = false;
    void enviarFila();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void voltouSessao();
      void atualizar();
      void manterEcraLigado();
      void enviarFila();
    }
  });
  // Atualiza quando alguém grava (aviso do direto); consulta de recurso só com o direto em baixo.
  ouvirDireto(() => void atualizar());
  setInterval(() => desenharTempo(), 250);

  const guardado = Number(localStorage.getItem(CHAVE_JOGO));
  if (guardado > 0) await abrirJogo(guardado);
  else await mostrarLista();
  void enviarFila();
}

void iniciar();
