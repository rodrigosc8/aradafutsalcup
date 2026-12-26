// Ordem dos acontecimentos de um jogo (cronologia pública, boletim e mesa): parte do jogo (1.ª,
// intervalo, 2.ª, prolongamento, penáltis) e, dentro da parte, o minuto. O minuto conta desde o início
// do jogo, por isso também separa a 1.ª da 2.ª parte do prolongamento. No desempate por penáltis (e com
// o mesmo minuto), a ordem de registo. Sem dependências: usa-se no Worker e no telemóvel da mesa.

const RANK: Record<string, number> = { primeira: 1, intervalo: 2, segunda: 3, prolongamento: 4, fim: 5, penaltis: 6 };

export interface Ordenavel {
  tipo: string;
  minuto: number | null;
  /** Parte do jogo em que foi registado (null nos registos antigos, antes da migração 0013). */
  periodo?: string | null;
  /** Ordem de registo (id na D1); undefined num registo ainda por enviar (fica depois dos outros). */
  id?: number;
}

const ePenalti = (e: Ordenavel) => e.tipo === 'penalti-marcado' || e.tipo === 'penalti-falhado' || e.periodo === 'penaltis';

/** Comparação crescente (o mais antigo primeiro). */
export function compararEventos(a: Ordenavel, b: Ordenavel): number {
  const pa = ePenalti(a);
  const pb = ePenalti(b);
  // Desempate por penáltis: sempre no fim, pela ordem de registo.
  if (pa !== pb) return pa ? 1 : -1;
  if (!pa) {
    const ra = a.periodo ? (RANK[a.periodo] ?? 0) : 0;
    const rb = b.periodo ? (RANK[b.periodo] ?? 0) : 0;
    // Registos antigos (sem parte): só o minuto.
    if (ra && rb && ra !== rb) return ra - rb;
    const ma = a.minuto ?? Number.MAX_SAFE_INTEGER;
    const mb = b.minuto ?? Number.MAX_SAFE_INTEGER;
    if (ma !== mb) return ma - mb;
  }
  return (a.id ?? Number.MAX_SAFE_INTEGER) - (b.id ?? Number.MAX_SAFE_INTEGER);
}

/** Cópia ordenada (o sort é estável: registos por enviar ficam pela ordem em que foram feitos). */
export const ordenarEventos = <T extends Ordenavel>(lista: readonly T[]): T[] => [...lista].sort(compararEventos);
