// Relógio do jogo: regras puras, sem dependências. Usadas pelo Worker (worker/relogio.ts) e pela
// mesa no telemóvel (src/scripts/mesa.ts), para mostrar logo o que ainda está na fila sem rede.
// O tempo de jogo é contínuo entre partes e para nas pausas e no intervalo.

export const PERIODOS = ['primeira', 'intervalo', 'segunda', 'prolongamento', 'penaltis', 'fim'] as const;
export type Periodo = (typeof PERIODOS)[number];
export const ACOES_RELOGIO = [
  'comecar',
  'pausar',
  'retomar',
  'intervalo',
  'segunda',
  'prolongamento',
  'prolongamento-2',
  'penaltis',
  'terminar',
  'reabrir',
  'acertar',
] as const;
export type AcaoRelogio = (typeof ACOES_RELOGIO)[number];

export interface Relogio {
  periodo: Periodo;
  /** Tempo de jogo já contado, em ms (sem a corrida atual). */
  acumulado: number;
  /** Desde quando está a contar (ms desde 1970), ou null se parado. */
  desde: number | null;
  /** Parte antes de terminar (para reabrir). */
  antes?: Periodo;
  /**
   * Tempo de jogo (ms) quando começou a parte atual: o tempo da parte é o total menos isto. Sem ele
   * (relógios de antes de 21/12), conta-se a partir da duração regulamentar das partes anteriores.
   */
  base?: number;
  /** No prolongamento (2×5 min): já vai na 2.ª parte. */
  prolongamento2?: boolean;
}

/** Minutos de cada parte, por fase (regulamento: 2×15 nos grupos, 2×20 nas eliminatórias). */
const MINUTOS_PARTE: Record<string, number> = { grupos: 15, quartos: 20, meias: 20, terceiro: 20, final: 20 };
const MIN = 60_000;
export const PRORROGACAO_MS = 5 * MIN;

/** Duração (ms) da parte atual: 15:00 ou 20:00; 5:00 no prolongamento. */
export function duracaoParte(fase: string, periodo: Periodo): number {
  if (periodo === 'prolongamento') return PRORROGACAO_MS;
  return (MINUTOS_PARTE[fase] ?? 15) * MIN;
}

/** Tempo total de jogo (ms) num dado momento. */
export const tempoTotal = (r: Relogio, agora: number) => r.acumulado + (r.desde !== null ? Math.max(0, agora - r.desde) : 0);

/** Início (em tempo total) da parte atual. */
function baseDa(r: Relogio, fase: string): number {
  if (r.base !== undefined) return r.base;
  const parte = duracaoParte(fase, 'primeira');
  if (r.periodo === 'segunda') return parte;
  if (r.periodo === 'prolongamento') return 2 * parte + (r.prolongamento2 ? PRORROGACAO_MS : 0);
  return 0;
}

/** Partes com relógio a contar (onde se pode acertar o tempo). */
export const jogavel = (p: Periodo) => p === 'primeira' || p === 'segunda' || p === 'prolongamento';

/** Tempo da parte atual (ms, nunca negativo) e a sua duração; null fora das partes jogáveis. */
export function tempoDaParte(r: Relogio | null, agora: number, fase: string): { ms: number; duracao: number } | null {
  if (!r || !jogavel(r.periodo)) return null;
  return { ms: Math.max(0, tempoTotal(r, agora) - baseDa(r, fase)), duracao: duracaoParte(fase, r.periodo) };
}

/** "12:47" (minutos e segundos, para baixo). */
export function mmss(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Nome da parte para o relógio: "1.ª parte", "2.ª parte", "1.ª parte do prolongamento"… */
export function nomeParte(r: Relogio): string {
  if (r.periodo === 'primeira') return '1.ª parte';
  if (r.periodo === 'segunda') return '2.ª parte';
  if (r.periodo === 'prolongamento') return `${r.prolongamento2 ? '2.ª' : '1.ª'} parte do prolongamento`;
  return '';
}

/** Pedido de "Acertar tempo": o tempo da parte (ms) no momento `quando`, e a parte em que foi pedido. */
export interface Acerto {
  tempo: number;
  periodo: Periodo;
  prolongamento2: boolean;
  fase: string;
}
type EstadoJogo = 'agendado' | 'a-decorrer' | 'intervalo' | 'terminado';

export function lerRelogio(texto: string | null): Relogio | null {
  if (!texto) return null;
  try {
    const r = JSON.parse(texto) as Relogio;
    return PERIODOS.includes(r.periodo) ? r : null;
  } catch {
    return null;
  }
}

/**
 * Aviso de tolerância na mesa (regulamento, art. 8): passou a hora do jogo + tolerância e o jogo
 * ainda não começou. Desaparece mal o jogo começa (a decorrer, intervalo ou terminado), também
 * quando o "Começar" ainda está na fila (o relógio já existe). A receção tem o seu próprio aviso.
 */
export function avisoTolerancia(inicio: string, estado: string, relogio: Relogio | null, agora: number, toleranciaMin: number): boolean {
  if (estado !== 'agendado' || relogio) return false;
  const t = Date.parse(inicio);
  return inicio.length > 10 && Number.isFinite(t) && agora > t + toleranciaMin * 60_000;
}

/** Minuto de jogo (0 a 120) num dado momento. */
export function minutoDe(r: Relogio | null, agora: number): number | null {
  if (!r) return null;
  return Math.min(120, Math.floor(tempoTotal(r, agora) / 60000));
}

/**
 * Desempate de um jogo das eliminatórias empatado no fim da 2.ª parte: penáltis diretos, ou
 * prolongamento e depois penáltis. null na fase de grupos (o empate fica).
 */
export type ModoDesempate = 'penaltis' | 'prolongamento';

/** A transição pedida, ou a razão da recusa. Função pura (testada à parte). */
export function transicao(
  r: Relogio | null,
  acao: AcaoRelogio,
  agora: number,
  desempate: ModoDesempate | null,
  admin: boolean,
  acerto?: Acerto,
): { relogio: Relogio; estado: EstadoJogo } | { erro: string } {
  const parar = (x: Relogio): Relogio => ({ ...x, acumulado: tempoTotal(x, agora), desde: null });
  const corre = (x: Relogio) => x.desde !== null;
  switch (acao) {
    case 'comecar':
      if (r) return { erro: 'O jogo já começou.' };
      return { relogio: { periodo: 'primeira', acumulado: 0, desde: agora, base: 0 }, estado: 'a-decorrer' };
    case 'pausar':
      if (!r || !corre(r)) return { erro: 'O relógio não está a contar.' };
      return { relogio: parar(r), estado: 'a-decorrer' };
    case 'retomar':
      if (!r || corre(r) || !jogavel(r.periodo)) return { erro: 'Não há nada para retomar.' };
      return { relogio: { ...r, desde: agora }, estado: 'a-decorrer' };
    case 'intervalo':
      if (!r || r.periodo !== 'primeira') return { erro: 'O intervalo é depois da 1.ª parte.' };
      return { relogio: { ...parar(r), periodo: 'intervalo' }, estado: 'intervalo' };
    case 'segunda':
      if (!r || r.periodo !== 'intervalo') return { erro: 'A 2.ª parte começa depois do intervalo.' };
      return { relogio: { ...r, periodo: 'segunda', desde: agora, base: r.acumulado }, estado: 'a-decorrer' };
    case 'prolongamento':
      if (!desempate) return { erro: 'Na fase de grupos não há prolongamento.' };
      if (desempate !== 'prolongamento') return { erro: 'Neste jogo, um empate vai direto a penáltis (sem prolongamento).' };
      if (!r || r.periodo !== 'segunda') return { erro: 'O prolongamento é depois da 2.ª parte.' };
      return { relogio: { ...parar(r), periodo: 'prolongamento', desde: agora, base: tempoTotal(r, agora) }, estado: 'a-decorrer' };
    case 'prolongamento-2':
      if (!r || r.periodo !== 'prolongamento' || r.prolongamento2) return { erro: 'A 2.ª parte do prolongamento é depois da 1.ª.' };
      return { relogio: { ...parar(r), desde: agora, base: tempoTotal(r, agora), prolongamento2: true }, estado: 'a-decorrer' };
    case 'acertar': {
      if (!r || !jogavel(r.periodo)) return { erro: 'Só se acerta o tempo durante uma parte do jogo.' };
      if (!acerto) return { erro: 'Falta o tempo a acertar.' };
      // O pedido vale para a parte em que foi feito (com a fila, pode chegar depois de a parte mudar).
      if (acerto.periodo !== r.periodo || acerto.prolongamento2 !== !!r.prolongamento2) {
        return { erro: 'O relógio mudou de parte entretanto: acerta o tempo outra vez.' };
      }
      const duracao = duracaoParte(acerto.fase, r.periodo);
      if (!Number.isInteger(acerto.tempo) || acerto.tempo < 0 || acerto.tempo > duracao) {
        return { erro: `O tempo tem de ficar entre 00:00 e ${mmss(duracao)}.` };
      }
      const base = baseDa(r, acerto.fase);
      return { relogio: { ...r, base, acumulado: base + acerto.tempo, desde: corre(r) ? agora : null }, estado: 'a-decorrer' };
    }
    case 'penaltis':
      if (!desempate) return { erro: 'Na fase de grupos não há penáltis.' };
      if (desempate === 'prolongamento' && r?.periodo !== 'prolongamento') return { erro: 'Neste jogo, os penáltis são depois do prolongamento.' };
      if (!r || (r.periodo !== 'segunda' && r.periodo !== 'prolongamento')) return { erro: 'Os penáltis são depois do tempo de jogo.' };
      return { relogio: { ...parar(r), periodo: 'penaltis' }, estado: 'a-decorrer' };
    case 'terminar':
      if (!r || r.periodo === 'fim') return { erro: r ? 'O jogo já terminou.' : 'O jogo ainda não começou.' };
      return { relogio: { ...parar(r), periodo: 'fim', antes: r.periodo }, estado: 'terminado' };
    case 'reabrir':
      if (!admin) return { erro: 'Só o administrador reabre um jogo.' };
      if (!r || r.periodo !== 'fim') return { erro: 'O jogo não está terminado.' };
      return {
        relogio: {
          periodo: r.antes ?? 'segunda',
          acumulado: r.acumulado,
          desde: null,
          ...(r.base !== undefined ? { base: r.base } : {}),
          ...(r.prolongamento2 ? { prolongamento2: true } : {}),
        },
        estado: r.antes === 'intervalo' ? 'intervalo' : 'a-decorrer',
      };
  }
}

/** Minuto como se mostra ("1'" no primeiro minuto), de 1 a 120; null antes de começar. */
export function minutoMostrado(r: Relogio | null, agora: number): number | null {
  const m = minutoDe(r, agora);
  return m === null ? null : Math.min(120, m + 1);
}
