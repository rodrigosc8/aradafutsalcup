// Suspensões por expulsão (regulamento, art. 8; regra corrigida a 26/12):
// - 2.º amarelo no mesmo jogo (vermelho com segundo_amarelo): 1 jogo de suspensão;
// - vermelho direto: 2 jogos.
// Os jogos da suspensão são os seguintes da equipa (por hora de início) depois do jogo da expulsão,
// pela lista de jogos da equipa que existe agora (os das eliminatórias contam quando a equipa lá está).
// "Faltam" (etiqueta pública): o total menos os jogos da equipa já terminados depois da expulsão,
// enquanto a equipa estiver em prova (eliminada, não tem etiqueta).
// Puro: usa-se no Worker (D1 e cópia pronta) e nos testes.

export interface JogoSuspensao {
  id: number;
  ref: string | null;
  inicio: string;
  casa: number | null;
  fora: number | null;
  estado: string;
}
export interface Expulsao {
  /** Jogo em que foi expulso. */
  jogo: number;
  jogador: number;
  equipa: number;
  segundoAmarelo: boolean;
}
export interface Suspensao {
  jogador: number;
  equipa: number;
  /** Jogo da expulsão (id e referência, ex.: "G05"). */
  expulsoEm: number;
  expulsoRef: string | null;
  /** 1 (2.º amarelo) ou 2 (vermelho direto). */
  total: 1 | 2;
  /** Os jogos da suspensão que existem (podem ser menos que `total`, se a equipa não tiver mais). */
  jogos: number[];
}

export const jogosDaSuspensaoTotal = (e: Pick<Expulsao, 'segundoAmarelo'>): 1 | 2 => (e.segundoAmarelo ? 1 : 2);

const porInicio = (a: JogoSuspensao, b: JogoSuspensao) => (a.inicio < b.inicio ? -1 : a.inicio > b.inicio ? 1 : a.id - b.id);

/** As suspensões de cada expulsão, com os jogos (seguintes da equipa) em que o jogador não pode jogar. */
export function suspensoes(jogos: readonly JogoSuspensao[], expulsoes: readonly Expulsao[]): Suspensao[] {
  const daEquipa = new Map<number, JogoSuspensao[]>();
  const ordenados = [...jogos].sort(porInicio);
  const porId = new Map(jogos.map((j) => [j.id, j]));
  for (const j of ordenados)
    for (const e of [j.casa, j.fora]) if (e !== null) daEquipa.set(e, [...(daEquipa.get(e) ?? []), j]);
  const vistos = new Set<string>();
  const out: Suspensao[] = [];
  for (const x of expulsoes) {
    // Um jogador só é expulso uma vez por jogo (a mesa recusa outro cartão depois do vermelho).
    const k = `${x.jogo}:${x.jogador}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    const lista = daEquipa.get(x.equipa) ?? [];
    const i = lista.findIndex((j) => j.id === x.jogo);
    if (i < 0) continue;
    const total = jogosDaSuspensaoTotal(x);
    out.push({
      jogador: x.jogador,
      equipa: x.equipa,
      expulsoEm: x.jogo,
      expulsoRef: porId.get(x.jogo)?.ref ?? null,
      total,
      jogos: lista.slice(i + 1, i + 1 + total).map((j) => j.id),
    });
  }
  return out;
}

/** Suspensões que apanham este jogo (o jogador não pode jogar nele). */
export const suspensosNoJogo = (s: readonly Suspensao[], jogo: number) => s.filter((x) => x.jogos.includes(jogo));

/**
 * Jogos de suspensão que ainda faltam cumprir, por jogador (só os que têm algum): o total menos os jogos
 * da equipa já terminados depois da expulsão. Conta também os jogos das eliminatórias que a equipa ainda
 * vai jogar mas que ainda não têm as equipas definidas, por isso só conta se `emProva(equipa)`: uma equipa
 * eliminada (ou sem mais jogos) não tem etiqueta.
 */
export function jogosEmFalta(s: readonly Suspensao[], jogos: readonly JogoSuspensao[], emProva: (equipa: number) => boolean): Map<number, number> {
  const ordenados = [...jogos].sort(porInicio);
  const out = new Map<number, number>();
  for (const x of s) {
    if (!emProva(x.equipa)) continue;
    const daEquipa = ordenados.filter((j) => j.casa === x.equipa || j.fora === x.equipa);
    const i = daEquipa.findIndex((j) => j.id === x.expulsoEm);
    const cumpridos = daEquipa.slice(i + 1).filter((j) => j.estado === 'terminado').length;
    const faltam = x.total - cumpridos;
    if (faltam > 0) out.set(x.jogador, Math.max(out.get(x.jogador) ?? 0, faltam));
  }
  return out;
}

/** "Suspenso · 2 jogos" / "Suspenso · 1 jogo". */
export const textoSuspenso = (faltam: number) => `Suspenso · ${faltam} ${faltam === 1 ? 'jogo' : 'jogos'}`;
