// Contas de um grupo (página /grupos/<letra>) a partir dos dados públicos. Sem DOM: também nos testes.
import { forma, type JogoEquipa } from './equipa-dados';

export interface JogoGrupo extends JogoEquipa {
  grupo: string | null;
  jornada: number | null;
  cartoes?: [number, number];
}
interface LinhaGrupo {
  equipa: number;
  jogos: number;
  pontos: number;
  golosMarcados: number;
  golosSofridos: number;
}
interface GrupoDados {
  grupo: string;
  apurados: number | null;
  repescagem: number | null;
  linhas: LinhaGrupo[];
}

/** Letra do grupo no endereço ("a") -> letra ("A"); null se não for uma letra minúscula só. */
export const letraDeCaminho = (c: string): string | null => (/^[a-z]$/.test(c) ? c.toUpperCase() : null);
export const enderecoGrupo = (grupo: string) => `/grupos/${grupo.toLowerCase()}`;

export const jogosDoGrupo = <J extends JogoGrupo>(jogos: J[], grupo: string) =>
  jogos.filter((j) => j.fase === 'grupos' && j.grupo === grupo).sort((a, b) => (a.jornada ?? 0) - (b.jornada ?? 0) || a.inicio.localeCompare(b.inicio) || a.id - b.id);

/** Jornadas do grupo: as já jogadas (todos os jogos terminados) e as que faltam. */
export function jornadas(jogos: JogoGrupo[], grupo: string): { jogadas: number; porJogar: number; lista: { jornada: number; jogos: number[] }[] } {
  const porJornada = new Map<number, JogoGrupo[]>();
  for (const j of jogosDoGrupo(jogos, grupo)) {
    const n = j.jornada ?? 0;
    porJornada.set(n, [...(porJornada.get(n) ?? []), j]);
  }
  const lista = [...porJornada].sort((a, b) => a[0] - b[0]).map(([jornada, js]) => ({ jornada, jogos: js.map((j) => j.id) }));
  const jogadas = [...porJornada.values()].filter((js) => js.every((j) => j.estado === 'terminado')).length;
  return { jogadas, porJogar: porJornada.size - jogadas, lista };
}

export type Selo = 'apurado' | 'eliminado';

/**
 * "Apurado" ou "Eliminado" só quando é matematicamente certo, contando só pontos (sem critérios de
 * desempate: um empate em pontos conta sempre contra a equipa). Pela classificação definitiva (jogos
 * terminados). Apurado: no máximo apurados−1 outras equipas ainda podem chegar aos seus pontos.
 * Eliminado: pelo menos N outras já têm mais pontos do que o máximo que ela pode fazer, sendo N o
 * último lugar que ainda passa (a repescagem, ex.: melhor 3.º, se houver). Sem regra publicada, nada.
 */
export function selos(g: GrupoDados, jogos: JogoGrupo[]): Map<number, Selo> {
  const r = new Map<number, Selo>();
  if (!g.apurados) return r;
  const doGrupo = jogosDoGrupo(jogos, g.grupo);
  const faltam = (e: number) => doGrupo.filter((j) => j.estado !== 'terminado' && (j.casa === e || j.fora === e)).length;
  const maximo = new Map(g.linhas.map((l) => [l.equipa, l.pontos + 3 * faltam(l.equipa)]));
  const ultimoQuePassa = Math.max(g.apurados, g.repescagem ?? 0);
  for (const l of g.linhas) {
    const outras = g.linhas.filter((o) => o.equipa !== l.equipa);
    const podemChegar = outras.filter((o) => maximo.get(o.equipa)! >= l.pontos).length;
    const jaAcima = outras.filter((o) => o.pontos > maximo.get(l.equipa)!).length;
    if (podemChegar <= g.apurados - 1) r.set(l.equipa, 'apurado');
    else if (jaAcima >= ultimoQuePassa) r.set(l.equipa, 'eliminado');
  }
  return r;
}

/**
 * Números do grupo. Golos e cartões contam da mesma maneira: jogos do grupo terminados e a decorrer
 * (`aDecorrer` diz se algum está a decorrer, para a nota "inclui o jogo a decorrer"). A média é por
 * jogo começado; a maior vitória, só entre os terminados.
 */
export function numerosGrupo<J extends JogoGrupo>(g: GrupoDados, jogos: J[]) {
  const doGrupo = jogosDoGrupo(jogos, g.grupo);
  const comecados = doGrupo.filter((j) => j.estado !== 'agendado' && j.golos);
  const terminados = comecados.filter((j) => j.estado === 'terminado');
  const golos = comecados.reduce((s, j) => s + j.golos![0] + j.golos![1], 0);
  const amarelos = comecados.reduce((s, j) => s + (j.cartoes?.[0] ?? 0), 0);
  const vermelhos = comecados.reduce((s, j) => s + (j.cartoes?.[1] ?? 0), 0);
  let maior: J | null = null;
  for (const j of terminados) {
    const d = Math.abs(j.golos![0] - j.golos![1]);
    if (d > 0 && (!maior || d > Math.abs(maior.golos![0] - maior.golos![1]))) maior = j;
  }
  const comJogos = g.linhas.filter((l) => l.jogos > 0);
  const melhor = (f: (l: LinhaGrupo) => number) => {
    if (!comJogos.length) return [];
    const alvo = Math.max(...comJogos.map(f));
    return comJogos.filter((l) => f(l) === alvo).map((l) => l.equipa);
  };
  return {
    jogos: comecados.length,
    aDecorrer: comecados.length - terminados.length,
    golos,
    amarelos,
    vermelhos,
    media: comecados.length ? golos / comecados.length : null,
    maiorVitoria: maior,
    maisMarcados: { equipas: melhor((l) => l.golosMarcados), golos: comJogos.length ? Math.max(...comJogos.map((l) => l.golosMarcados)) : 0 },
    menosSofridos: { equipas: melhor((l) => -l.golosSofridos), golos: comJogos.length ? Math.min(...comJogos.map((l) => l.golosSofridos)) : 0 },
  };
}

/** Forma (V/E/D) de cada equipa nos jogos do grupo, do mais antigo para o mais recente. */
export const formaNoGrupo = (jogos: JogoGrupo[], grupo: string, equipa: number) => forma(jogosDoGrupo(jogos, grupo), equipa, 10);
