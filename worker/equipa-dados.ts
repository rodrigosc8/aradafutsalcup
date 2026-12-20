// Contas de uma equipa a partir dos jogos (páginas do jogo e da equipa). Sem DOM: também nos testes.
export interface JogoEquipa {
  id: number;
  inicio: string;
  fase: string;
  casa: number | null;
  fora: number | null;
  estado: string;
  golos: [number, number] | null;
  penaltis: [number, number] | null;
}
export type Letra = 'V' | 'E' | 'D';
export const NOME_LETRA: Record<Letra, string> = { V: 'Vitória', E: 'Empate', D: 'Derrota' };

/** Golos (e penáltis) vistos do lado da equipa: [os dela, os do adversário]. */
const lado = (j: JogoEquipa, equipa: number, v: [number, number]): [number, number] => (j.casa === equipa ? v : [v[1], v[0]]);

/** Resultado de um jogo terminado para a equipa; nos penáltis, segue quem os ganhou. */
export function resultado<J extends JogoEquipa>(j: J, equipa: number): { letra: Letra; golos: [number, number] } | null {
  if (j.estado !== 'terminado' || !j.golos || (j.casa !== equipa && j.fora !== equipa)) return null;
  const golos = lado(j, equipa, j.golos);
  const [pm, ps] = j.penaltis ? lado(j, equipa, j.penaltis) : [0, 0];
  const saldo = golos[0] - golos[1] || pm - ps;
  return { letra: saldo > 0 ? 'V' : saldo < 0 ? 'D' : 'E', golos };
}

const daEquipa = <J extends JogoEquipa>(jogos: J[], equipa: number) =>
  jogos.filter((j) => j.casa === equipa || j.fora === equipa).sort((a, b) => a.inicio.localeCompare(b.inicio) || a.id - b.id);

/** Últimos jogos terminados, do mais antigo para o mais recente (no máximo `n`), sem contar com `exceto`. */
export function forma<J extends JogoEquipa>(jogos: J[], equipa: number, n = 5, exceto?: number) {
  return daEquipa(jogos, equipa)
    .filter((j) => j.id !== exceto)
    .flatMap((j) => {
      const r = resultado(j, equipa);
      return r ? [{ jogo: j, ...r }] : [];
    })
    .slice(-n);
}

/** Próximo jogo por jogar da equipa (sem contar com `exceto`). */
export const proximoJogo = <J extends JogoEquipa>(jogos: J[], equipa: number, exceto?: number): J | null =>
  daEquipa(jogos, equipa).find((j) => j.estado === 'agendado' && j.id !== exceto) ?? null;

/** Golos marcados e sofridos em todos os jogos já começados (grupos e eliminatórias). */
export function golosEquipa(jogos: JogoEquipa[], equipa: number): { marcados: number; sofridos: number } {
  let marcados = 0;
  let sofridos = 0;
  for (const j of daEquipa(jogos, equipa)) {
    if (!j.golos || j.estado === 'agendado') continue;
    const [m, s] = lado(j, equipa, j.golos);
    marcados += m;
    sofridos += s;
  }
  return { marcados, sofridos };
}
