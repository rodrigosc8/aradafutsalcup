// Textos de um jogo partilhados pelo Worker (títulos de partilha, .ics) e pelo site no navegador.
// Sem DOM e sem dependências: só datas (hora de Lisboa) e nomes das fases.

export const FUSO = 'Europe/Lisbon';
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** Jogo com dia mas sem hora ("AAAA-MM-DD"): a hora ainda está por confirmar. */
export const semHora = (iso: string) => iso.length === 10;

const fPartes = new Intl.DateTimeFormat('en-GB', {
  timeZone: FUSO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** Data e hora em Lisboa (números). Um dia sem hora fica às 00:00 desse dia. */
export function partesLisboa(iso: string) {
  if (semHora(iso)) {
    const [a, m, d] = iso.split('-').map(Number);
    const semana = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
    return { ano: a, mes: m, dia: d, hora: 0, minuto: 0, segundo: 0, semana };
  }
  const p = Object.fromEntries(fPartes.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const ano = Number(p.year);
  const mes = Number(p.month);
  const dia = Number(p.day);
  return { ano, mes, dia, hora: Number(p.hour), minuto: Number(p.minute), segundo: Number(p.second), semana: new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay() };
}

const dois = (n: number) => String(n).padStart(2, '0');

/** "Seg 21 dez, 19:30" ou "Dom 27 dez, hora a confirmar". */
export function quandoCurto(iso: string): string {
  const p = partesLisboa(iso);
  const dia = `${DIAS[p.semana]} ${p.dia} ${MESES[p.mes - 1]}`;
  return semHora(iso) ? `${dia}, hora a confirmar` : `${dia}, ${dois(p.hora)}:${dois(p.minuto)}`;
}

export const NOMES_FASE: Record<string, string> = {
  grupos: 'Fase de grupos',
  oitavos: 'Oitavos de final',
  quartos: 'Quartos de final',
  meias: 'Meias-finais',
  terceiro: '3.º e 4.º lugar',
  final: 'Final',
};

/** "Grupo A", "Quartos de final", "Final"… */
export const faseDoJogo = (j: { grupo: string | null; fase: string }) => (j.grupo ? `Grupo ${j.grupo}` : (NOMES_FASE[j.fase] ?? j.fase));
