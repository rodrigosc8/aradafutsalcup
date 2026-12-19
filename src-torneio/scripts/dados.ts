// Dados do torneio para as páginas da fase "torneio": GET /api/torneio (o mesmo pedido que o
// <link rel="preload"> do <head> já adiantou). O pedido parte logo que o módulo é avaliado.
// Enquanto o direto por WebSocket não chega, a página volta a consultar a cada 15 s (só com o
// separador visível) e só redesenha quando os dados mudam.

export interface Equipa {
  id: number;
  nome: string;
  sigla: string;
  cor: string;
  grupo: string | null;
  posicao: number | null;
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
export interface Grupo {
  grupo: string;
  apurados: number | null;
  linhas: Linha[];
}
export interface Jogador {
  id: number;
  equipa: number;
  nome: string;
  numero: number | null;
  golos: number;
  amarelos: number;
  vermelhos: number;
}
export interface Dados {
  fase: string;
  previsualizacao: boolean;
  atualizado: string;
  equipas: Equipa[];
  jogos: Jogo[];
  grupos: Grupo[];
  jogadores: Jogador[];
  eliminatorias: unknown;
}

const URL_DADOS = '/api/torneio';
const INTERVALO_MS = 15_000;

async function ler(): Promise<Dados | null> {
  try {
    const r = await fetch(URL_DADOS, { credentials: 'same-origin' });
    if (!r.ok) return null;
    const d = (await r.json()) as Partial<Dados>;
    return Array.isArray(d.equipas) && Array.isArray(d.jogos) ? (d as Dados) : null;
  } catch {
    return null;
  }
}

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
    if (document.visibilityState === 'visible') void ler().then(aplicar);
  }, INTERVALO_MS);
}

/** Índice das equipas por id. */
export const porId = <T extends { id: number }>(lista: T[]) => new Map(lista.map((x) => [x.id, x]));
