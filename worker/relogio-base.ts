// Relógio do jogo: regras puras, sem dependências. Usadas pelo Worker (worker/relogio.ts) e pela
// mesa no telemóvel (src/scripts/mesa.ts), para mostrar logo o que ainda está na fila sem rede.
// O tempo de jogo é contínuo entre partes e para nas pausas e no intervalo.

export const PERIODOS = ['primeira', 'intervalo', 'segunda', 'prolongamento', 'penaltis', 'fim'] as const;
export type Periodo = (typeof PERIODOS)[number];
export const ACOES_RELOGIO = ['comecar', 'pausar', 'retomar', 'intervalo', 'segunda', 'prolongamento', 'penaltis', 'terminar', 'reabrir'] as const;
export type AcaoRelogio = (typeof ACOES_RELOGIO)[number];

export interface Relogio {
  periodo: Periodo;
  /** Tempo de jogo já contado, em ms (sem a corrida atual). */
  acumulado: number;
  /** Desde quando está a contar (ms desde 1970), ou null se parado. */
  desde: number | null;
  /** Parte antes de terminar (para reabrir). */
  antes?: Periodo;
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

/** Minuto de jogo (0 a 120) num dado momento. */
export function minutoDe(r: Relogio | null, agora: number): number | null {
  if (!r) return null;
  const ms = r.acumulado + (r.desde !== null ? Math.max(0, agora - r.desde) : 0);
  return Math.min(120, Math.floor(ms / 60000));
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
): { relogio: Relogio; estado: EstadoJogo } | { erro: string } {
  const parar = (x: Relogio): Relogio => ({ ...x, acumulado: x.acumulado + (x.desde !== null ? Math.max(0, agora - x.desde) : 0), desde: null });
  const corre = (x: Relogio) => x.desde !== null;
  const jogavel = (p: Periodo) => p === 'primeira' || p === 'segunda' || p === 'prolongamento';
  switch (acao) {
    case 'comecar':
      if (r) return { erro: 'O jogo já começou.' };
      return { relogio: { periodo: 'primeira', acumulado: 0, desde: agora }, estado: 'a-decorrer' };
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
      return { relogio: { ...r, periodo: 'segunda', desde: agora }, estado: 'a-decorrer' };
    case 'prolongamento':
      if (!desempate) return { erro: 'Na fase de grupos não há prolongamento.' };
      if (desempate !== 'prolongamento') return { erro: 'Neste jogo, um empate vai direto a penáltis (sem prolongamento).' };
      if (!r || r.periodo !== 'segunda') return { erro: 'O prolongamento é depois da 2.ª parte.' };
      return { relogio: { ...parar(r), periodo: 'prolongamento', desde: agora }, estado: 'a-decorrer' };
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
      return { relogio: { periodo: r.antes ?? 'segunda', acumulado: r.acumulado, desde: null }, estado: r.antes === 'intervalo' ? 'intervalo' : 'a-decorrer' };
  }
}

/** Minuto como se mostra ("1'" no primeiro minuto), de 1 a 120; null antes de começar. */
export function minutoMostrado(r: Relogio | null, agora: number): number | null {
  const m = minutoDe(r, agora);
  return m === null ? null : Math.min(120, m + 1);
}
