// Dados do torneio para as páginas da fase "torneio": GET /api/torneio (o mesmo pedido que o
// <link rel="preload"> do <head> já adiantou). O pedido parte logo que o módulo é avaliado.
// Direto: um WebSocket (/api/aovivo) avisa quando a mesa regista alguma coisa; a página volta a
// pedir /api/torneio?v=<versão> (outra entrada na cache, por isso chega logo o novo). Se o direto
// cair, volta a ligar sozinho; enquanto isso, a página consulta a cada 15 s (só com o separador
// visível). Só redesenha quando os dados mudam.

export interface Equipa {
  id: number;
  nome: string;
  /** Página da equipa: /equipas/<slug> (null: sem página). */
  slug: string | null;
  sigla: string;
  cor: string;
  grupo: string | null;
  posicao: number | null;
  /** Desclassificada pela organização: sem jogos, números nem plantel. */
  desclassificada?: true;
  /** Cartões brancos dados à equipa (sem jogador). */
  brancos?: number;
}
export type EstadoJogo = 'agendado' | 'a-decorrer' | 'intervalo' | 'terminado';
export interface Jogo {
  id: number;
  ref: string | null;
  fase: string;
  grupo: string | null;
  jornada: number | null;
  inicio: string;
  casa: number | null;
  fora: number | null;
  casaOrigem: string | null;
  foraOrigem: string | null;
  estado: EstadoJogo;
  local: string | null;
  golos: [number, number] | null;
  penaltis: [number, number] | null;
  /** Relógio da mesa: parte, tempo contado (ms) e desde quando conta (ms), ou null. */
  relogio: Pick<Relogio, 'periodo' | 'acumulado' | 'desde'> | null;
  /** Cartões do jogo [amarelos, vermelhos]; só se houver. */
  cartoes?: [number, number];
  /** MVP (id do jogador): só nas eliminatórias (o servidor nunca o envia nos grupos). */
  mvp?: number;
}
export interface Linha {
  equipa: number;
  jogos: number;
  vitorias: number;
  empates: number;
  derrotas: number;
  golosMarcados: number;
  golosSofridos: number;
  pontos: number;
  fairPlay: number;
  porSortear?: boolean;
}
/** Linha da classificação provisória (em direto): lugares ganhos (positivo) ou perdidos face à definitiva. */
export interface LinhaDireto extends Linha {
  variacao: number;
}
export interface Grupo {
  grupo: string;
  apurados: number | null;
  /** Posição que ainda pode passar como "melhor N.º" entre grupos (null se não há). */
  repescagem: number | null;
  /** Definitiva: só jogos terminados. */
  linhas: Linha[];
  /** Provisória, com o resultado dos jogos a decorrer; null sem jogo do grupo a decorrer. */
  provisoria: LinhaDireto[] | null;
  /** Equipas do grupo em jogo agora. */
  emJogo: number[];
  /** Desclassificadas: à parte, sem números. */
  desclassificadas?: number[];
}
/** Eliminatórias publicadas no admin (null: "em breve"). Os jogos estão em Dados.jogos (pela ref). */
export interface Eliminatorias {
  provisorio: boolean;
  apurados: Record<string, number>;
  repescagem: {
    grupos: string[];
    posicao: number;
    quantos: number;
    decidida: boolean;
    linhas: (Linha & { grupo: string })[];
    /** Com jogos a decorrer nestes grupos: a comparação com o resultado do momento. */
    provisoria: (LinhaDireto & { grupo: string })[] | null;
  } | null;
  jogos: { ref: string; nome: string; fase: string }[];
}
export interface Jogador {
  id: number;
  equipa: number;
  nome: string;
  numero: number | null;
  /** Identificador da foto (/media/<foto>-96.webp); null: silhueta. */
  foto: string | null;
  golos: number;
  amarelos: number;
  vermelhos: number;
  /** Suspenso por expulsão: jogos da suspensão que ainda faltam. */
  suspenso?: number;
  /** Cartões brancos (fair-play): só no perfil e no plantel da equipa. */
  brancos?: number;
}
export interface Dados {
  fase: string;
  previsualizacao: boolean;
  atualizado: string;
  equipas: Equipa[];
  jogos: Jogo[];
  grupos: Grupo[];
  jogadores: Jogador[];
  eliminatorias: Eliminatorias | null;
  /** Taça do Bar: pontos por equipa, já ordenados (só totais). */
  taca?: { equipa: number; pontos: number }[];
}

import type { Relogio } from '../../worker/relogio-base';

// ?c=2: até 20/12 a Cloudflare mandava guardar /api/torneio 4 h; com outro endereço, as cópias antigas
// que ficaram nos navegadores não contam. Igual ao do preload em Torneio.astro (o Worker ignora o c).
const URL_DADOS = '/api/torneio?c=2';
const INTERVALO_MS = 15_000;

async function ler(versao?: number): Promise<Dados | null> {
  try {
    const r = await fetch(versao ? `${URL_DADOS}&v=${versao}` : URL_DADOS, { credentials: 'same-origin' });
    if (!r.ok) return null;
    const d = (await r.json()) as Partial<Dados>;
    if (!Array.isArray(d.equipas) || !Array.isArray(d.jogos)) return null;
    versaoLida = versao;
    return d as Dados;
  } catch {
    return null;
  }
}

let versaoLida: number | undefined;
/**
 * Versão do direto dos últimos dados lidos (undefined se vieram da consulta normal): outros pedidos
 * da página (ex.: /api/jogo/<ref>) usam-na para não apanharem a resposta de antes da mudança.
 */
export const versaoDados = () => versaoLida;

const primeiro = ler();
let ultimos: Dados | null = null;
let ultimaChave = '';
let falhouPrimeira = false;
const assinantes: { desenhar: (d: Dados) => void; falhou: () => void }[] = [];
let consulta: ReturnType<typeof setInterval> | undefined;

function aplicar(d: Dados | null) {
  if (!d) {
    if (!ultimos && !falhouPrimeira) {
      falhouPrimeira = true;
      for (const a of assinantes) a.falhou();
    }
    return;
  }
  const chave = JSON.stringify({ ...d, atualizado: '' });
  if (chave === ultimaChave) return;
  ultimaChave = chave;
  ultimos = d;
  for (const a of assinantes) a.desenhar(d);
}
void primeiro.then(aplicar);

/**
 * Chama `desenhar` com os dados (e de novo sempre que mudarem); `falhou` se a primeira leitura
 * falhar. Um só pedido e uma só consulta a cada 15 s por página, para todos os componentes.
 */
export function aoReceber(desenhar: (d: Dados) => void, falhou: () => void) {
  assinantes.push({ desenhar, falhou });
  if (ultimos) desenhar(ultimos);
  else if (falhouPrimeira) falhou();
  consulta ??= setInterval(() => {
    // Com o direto ligado, a consulta só serve de rede de segurança (a cada 4 voltas, 1 min).
    voltas++;
    if (document.visibilityState === 'visible' && (!ligado || voltas % 4 === 0)) void ler().then(aplicar);
  }, INTERVALO_MS);
  ligar();
}

// ---- Direto -----------------------------------------------------------------------------------

let ws: WebSocket | null = null;
let ligado = false;
let voltas = 0;
let espera = 2000;
const ouvintesLigacao: ((ligado: boolean) => void)[] = [];

/** Avisa quando o direto liga ou cai (para mostrar "a atualizar" em vez de dados velhos). */
export function aoMudarLigacao(f: (ligado: boolean) => void) {
  ouvintesLigacao.push(f);
  f(ligado);
}
function marcarLigado(v: boolean) {
  if (v === ligado) return;
  ligado = v;
  for (const f of ouvintesLigacao) f(v);
}

function ligar() {
  if (ws || !('WebSocket' in window)) return;
  try {
    ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/aovivo`);
  } catch {
    ws = null;
    return;
  }
  ws.addEventListener('open', () => {
    espera = 2000;
    marcarLigado(true);
  });
  ws.addEventListener('message', (e) => {
    try {
      const m = JSON.parse(String(e.data)) as { tipo?: string; v?: number };
      // "ola" (ao ligar) e "mudou" trazem a versão do servidor: todas as páginas pedem o mesmo
      // /api/torneio?v=<versão> e a cache serve-o (só o primeiro pedido de cada versão chega à D1).
      // Ao ligar, pode ter mudado alguma coisa enquanto esteve desligado.
      if ((m.tipo === 'mudou' || m.tipo === 'ola') && typeof m.v === 'number') void ler(m.v).then(aplicar);
      else if (m.tipo === 'ola') void ler().then(aplicar);
    } catch {
      // mensagem desconhecida: ignora
    }
  });
  ws.addEventListener('close', () => {
    ws = null;
    marcarLigado(false);
    // Volta a ligar, cada vez mais devagar (até 30 s); só com o separador visível.
    const tentar = () => (document.visibilityState === 'visible' ? ligar() : document.addEventListener('visibilitychange', tentar, { once: true }));
    setTimeout(tentar, espera);
    espera = Math.min(espera * 2, 30_000);
  });
}

/** Índice das equipas por id. */
export const porId = <T extends { id: number }>(lista: T[]) => new Map(lista.map((x) => [x.id, x]));
