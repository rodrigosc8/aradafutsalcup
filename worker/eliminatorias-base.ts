// Eliminatórias: o formato é configuração (config "eliminatorias-rascunho" no admin; "eliminatorias"
// depois de publicado). Nada aqui sabe quantas equipas passam nem quem joga com quem: tudo vem da regra.
//
// Regra (versão 1):
//   apurados    quantos passam diretamente de cada grupo, ex.: { A: 3, B: 2, C: 2 }
//   repescagem  os melhores N classificados numa posição, entre alguns grupos (ex.: o melhor 3.º de
//               B e C), comparados por pontos, diferença de golos, golos marcados, golos sofridos,
//               fair-play e sorteio (sem confronto direto: não jogaram entre si)
//   jogos       por ordem; cada lado é um lugar: { grupo, posicao } | { melhor: n } | { vencedor: ref }
//               | { vencido: ref }. inicio "AAAA-MM-DDTHH:MM:00Z", ou só "AAAA-MM-DD" (hora por confirmar)
//   provisorio  o site diz que cruzamentos e horários ainda estão por confirmar
//
// Os lugares preenchem-se sozinhos: os de um grupo quando o último jogo desse grupo termina (e não
// há empate por sortear nessa posição); os da repescagem quando terminam todos os grupos dela; os de
// "vencedor"/"vencido" quando o jogo de onde vêm termina. Um empate que só se resolve por sorteio
// fica à espera da escolha do administrador (registada na auditoria).
// Parte pura (sem valibot): usada pelo Worker, pelos testes e pelo admin no navegador.
import type { ModoDesempate } from './relogio-base';
import type { GrupoPublico, JogoPublico, LinhaClassificacao } from './torneio';

export const FASES_ELIMINATORIAS = ['oitavos', 'quartos', 'meias', 'terceiro', 'final'] as const;
export const CHAVE_REPESCAGEM = 'repescagem';

export type Lugar = { grupo: string; posicao: number } | { melhor: number } | { vencedor: string } | { vencido: string };
export interface JogoRegra {
  ref: string;
  fase: (typeof FASES_ELIMINATORIAS)[number];
  /** "AAAA-MM-DDTHH:MM:00Z", ou só "AAAA-MM-DD" (hora por confirmar). */
  inicio: string;
  casa: Lugar;
  fora: Lugar;
}
export interface Regra {
  versao: 1;
  provisorio: boolean;
  apurados: Record<string, number>;
  repescagem: { grupos: string[]; posicao: number; quantos: number } | null;
  jogos: JogoRegra[];
  /** Por fase: penáltis diretos ou prolongamento e penáltis (o que faltar: ver modoDesempate). */
  desempate?: Partial<Record<(typeof FASES_ELIMINATORIAS)[number], ModoDesempate>>;
}

/**
 * Como se desempata um jogo empatado no fim do tempo: o que a regra disser para a fase; sem regra,
 * a final e o 3.º/4.º lugar têm prolongamento (2×5 min) e as outras vão direto a penáltis
 * (regulamento, art. 4). null na fase de grupos.
 */
export function modoDesempate(r: Regra | null, fase: string): ModoDesempate | null {
  if (!(FASES_ELIMINATORIAS as readonly string[]).includes(fase)) return null;
  return r?.desempate?.[fase as (typeof FASES_ELIMINATORIAS)[number]] ?? (fase === 'final' || fase === 'terceiro' ? 'prolongamento' : 'penaltis');
}

/** Sem hora ("AAAA-MM-DD"): o jogo tem dia mas a hora ainda está por confirmar. */
export const semHora = (inicio: string) => inicio.length === 10;

/**
 * Cruzamentos oficiais (20/12): é o rascunho enquanto o admin não guardar outro; quem publica é o
 * admin. As horas dos quartos (sábado, 26) são provisórias; domingo, 27: hora por confirmar.
 */
export const PROPOSTA: Regra = {
  versao: 1,
  provisorio: true,
  apurados: { A: 3, B: 2, C: 2 },
  repescagem: { grupos: ['B', 'C'], posicao: 3, quantos: 1 },
  jogos: [
    { ref: 'Q1', fase: 'quartos', inicio: '2026-12-26T19:00:00Z', casa: { grupo: 'B', posicao: 1 }, fora: { grupo: 'C', posicao: 2 } },
    { ref: 'Q2', fase: 'quartos', inicio: '2026-12-26T20:00:00Z', casa: { grupo: 'A', posicao: 1 }, fora: { melhor: 1 } },
    { ref: 'Q3', fase: 'quartos', inicio: '2026-12-26T21:00:00Z', casa: { grupo: 'C', posicao: 1 }, fora: { grupo: 'A', posicao: 3 } },
    { ref: 'Q4', fase: 'quartos', inicio: '2026-12-26T22:00:00Z', casa: { grupo: 'A', posicao: 2 }, fora: { grupo: 'B', posicao: 2 } },
    { ref: 'M1', fase: 'meias', inicio: '2026-12-27', casa: { vencedor: 'Q1' }, fora: { vencedor: 'Q2' } },
    { ref: 'M2', fase: 'meias', inicio: '2026-12-27', casa: { vencedor: 'Q3' }, fora: { vencedor: 'Q4' } },
    { ref: 'T', fase: 'terceiro', inicio: '2026-12-27', casa: { vencido: 'M1' }, fora: { vencido: 'M2' } },
    { ref: 'F', fase: 'final', inicio: '2026-12-27', casa: { vencedor: 'M1' }, fora: { vencedor: 'M2' } },
  ],
  // Regulamento (art. 4): quartos e meias vão direto a penáltis; a final e o 3.º/4.º lugar têm
  // prolongamento de 2×5 min e depois penáltis.
  desempate: { quartos: 'penaltis', meias: 'penaltis', terceiro: 'prolongamento', final: 'prolongamento' },
};

const chaveLugar = (l: Lugar) =>
  'grupo' in l ? `g:${l.grupo}${l.posicao}` : 'melhor' in l ? `m:${l.melhor}` : 'vencedor' in l ? `v:${l.vencedor}` : `p:${l.vencido}`;

/** Coerência da regra com os grupos que existem (nº de equipas por grupo). Devolve o erro ou null. */
export function verificarRegra(r: Regra, grupos: Map<string, number>): string | null {
  for (const [g, n] of Object.entries(r.apurados)) {
    if (!grupos.has(g)) return `Não existe o grupo ${g}.`;
    if (n > grupos.get(g)!) return `O grupo ${g} só tem ${grupos.get(g)} equipas.`;
  }
  for (const g of grupos.keys()) if (!(g in r.apurados)) return `Falta dizer quantos passam do grupo ${g}.`;
  const rep = r.repescagem;
  if (rep) {
    if (new Set(rep.grupos).size !== rep.grupos.length) return 'Repescagem: grupo repetido.';
    for (const g of rep.grupos) {
      if (!grupos.has(g)) return `Repescagem: não existe o grupo ${g}.`;
      if (rep.posicao <= r.apurados[g]) return `Repescagem: o ${rep.posicao}.º do grupo ${g} já passa diretamente.`;
      if (rep.posicao > grupos.get(g)!) return `Repescagem: o grupo ${g} não tem ${rep.posicao}.º lugar.`;
    }
    if (rep.quantos >= rep.grupos.length) return 'Repescagem: passam tantos como os grupos comparados.';
  }
  const refs = new Set<string>();
  const usados = new Set<string>();
  for (const j of r.jogos) {
    if (refs.has(j.ref)) return `Jogo ${j.ref} repetido.`;
    for (const l of [j.casa, j.fora]) {
      const k = chaveLugar(l);
      if (usados.has(k)) return `${textoLugar(l, r)} aparece em mais de um jogo.`;
      usados.add(k);
      if ('grupo' in l && !(l.grupo in r.apurados && l.posicao <= r.apurados[l.grupo]))
        return `${textoLugar(l, r)} não passa às eliminatórias.`;
      if ('melhor' in l && !(rep && l.melhor <= rep.quantos)) return `${textoLugar(l, r)}: não há essa repescagem.`;
      const origem = 'vencedor' in l ? l.vencedor : 'vencido' in l ? l.vencido : null;
      if (origem !== null && !refs.has(origem)) return `${j.ref}: o jogo ${origem} tem de vir antes.`;
    }
    refs.add(j.ref);
  }
  for (const [g, n] of Object.entries(r.apurados))
    for (let p = 1; p <= n; p++) if (!usados.has(`g:${g}${p}`)) return `Falta o lugar do ${p}.º do grupo ${g}.`;
  if (rep) for (let m = 1; m <= rep.quantos; m++) if (!usados.has(`m:${m}`)) return `Falta o lugar ${textoLugar({ melhor: m }, r)}.`;
  return null;
}

/** "Q1", "Meia 1", "3.º lugar", "Final" (a partir da fase e da ordem dos jogos dessa fase). */
export function nomeJogo(r: Regra, ref: string): string {
  const j = r.jogos.find((x) => x.ref === ref);
  if (!j) return ref;
  const mesmos = r.jogos.filter((x) => x.fase === j.fase);
  const n = mesmos.indexOf(j) + 1;
  const sufixo = mesmos.length > 1 ? ` ${n}` : '';
  return { oitavos: `O${n}`, quartos: `Q${n}`, meias: `Meia${sufixo}`, terceiro: `3.º lugar${sufixo}`, final: `Final${sufixo}` }[j.fase];
}

/** Texto de um lugar ainda por preencher: "1.º Grupo A", "Melhor 3.º (B/C)", "Vencedor Q1". */
export function textoLugar(l: Lugar, r: Regra): string {
  if ('grupo' in l) return `${l.posicao}.º Grupo ${l.grupo}`;
  if ('melhor' in l) {
    const rep = r.repescagem;
    const quem = rep ? `${rep.posicao}.º (${rep.grupos.join('/')})` : '?';
    return rep && rep.quantos > 1 ? `${l.melhor}.º melhor ${quem}` : `Melhor ${quem}`;
  }
  if ('vencedor' in l) return `Vencedor ${nomeJogo(r, l.vencedor)}`;
  return `Vencido ${nomeJogo(r, l.vencido)}`;
}

/** Quem ganhou um jogo terminado (golos; empate: penáltis). null se ainda não se sabe. */
export function vencedorDe(j: Pick<JogoPublico, 'estado' | 'casa' | 'fora' | 'golos' | 'penaltis'>): { vencedor: number; vencido: number } | null {
  if (j.estado !== 'terminado' || j.casa === null || j.fora === null || !j.golos) return null;
  let [c, f] = j.golos;
  if (c === f && j.penaltis) [c, f] = j.penaltis;
  if (c === f) return null;
  return c > f ? { vencedor: j.casa, vencido: j.fora } : { vencedor: j.fora, vencido: j.casa };
}

export interface LinhaRepescagem extends LinhaClassificacao {
  grupo: string;
}
export interface Pendente {
  /** Letra do grupo, ou "repescagem". */
  chave: string;
  equipas: number[];
  /** Muda quem passa ou com quem joga (um empate em lugares que não contam não precisa de sorteio). */
  contaParaApuramento: boolean;
}
export interface Lado {
  equipa: number | null;
  origem: string;
}
export interface Resolucao {
  lugares: Map<string, { casa: Lado; fora: Lado }>;
  repescagem: { grupos: string[]; posicao: number; quantos: number; decidida: boolean; linhas: LinhaRepescagem[] } | null;
  pendentes: Pendente[];
}

const iguaisSemSorteio = (a: LinhaClassificacao, b: LinhaClassificacao) =>
  a.pontos === b.pontos &&
  a.golosMarcados - a.golosSofridos === b.golosMarcados - b.golosSofridos &&
  a.golosMarcados === b.golosMarcados &&
  a.golosSofridos === b.golosSofridos &&
  a.fairPlay === b.fairPlay;

/** Grupos de linhas seguidas empatadas e ainda por sortear (porSortear liga uma linha à seguinte). */
function empatesPorSortear(linhas: LinhaClassificacao[]): { inicio: number; equipas: number[] }[] {
  const r: { inicio: number; equipas: number[] }[] = [];
  for (let i = 0; i < linhas.length; i++) {
    if (!linhas[i].porSortear) continue;
    const inicio = i;
    const equipas = [linhas[i].equipa];
    while (i < linhas.length - 1 && linhas[i].porSortear) equipas.push(linhas[++i].equipa);
    r.push({ inicio, equipas });
  }
  return r;
}

/** Lugar decidido: sem empate por sortear com a linha de cima nem com a de baixo. */
const decidida = (linhas: LinhaClassificacao[], i: number) =>
  i < linhas.length && !linhas[i].porSortear && !(i > 0 && linhas[i - 1].porSortear);

export function resolver(
  r: Regra,
  grupos: GrupoPublico[],
  jogos: JogoPublico[],
  sorteio: Record<string, number[]> | null,
): Resolucao {
  const porGrupo = new Map(grupos.map((g) => [g.grupo, g.linhas]));
  const doGrupo = (g: string) => jogos.filter((j) => j.fase === 'grupos' && j.grupo === g);
  const completo = (g: string) => {
    const js = doGrupo(g);
    return js.length > 0 && js.every((j) => j.estado === 'terminado');
  };
  const pendentes: Pendente[] = [];

  // Empates por sortear nos grupos já terminados.
  for (const g of grupos) {
    if (!completo(g.grupo)) continue;
    const ate = r.repescagem?.grupos.includes(g.grupo) ? Math.max(r.repescagem.posicao, r.apurados[g.grupo] ?? 0) : (r.apurados[g.grupo] ?? 0);
    for (const e of empatesPorSortear(g.linhas))
      pendentes.push({ chave: g.grupo, equipas: e.equipas, contaParaApuramento: e.inicio < ate });
  }

  // Repescagem: a linha da posição pedida em cada grupo, comparada sem confronto direto.
  let repescagem: Resolucao['repescagem'] = null;
  if (r.repescagem) {
    const rep = r.repescagem;
    const ordem = new Map((sorteio?.[CHAVE_REPESCAGEM] ?? []).map((id, i) => [id, i]));
    const candidatas: LinhaRepescagem[] = [];
    let prontas = true;
    for (const g of rep.grupos) {
      const linhas = porGrupo.get(g) ?? [];
      const l = linhas[rep.posicao - 1];
      if (!completo(g) || !decidida(linhas, rep.posicao - 1)) prontas = false;
      if (l) candidatas.push({ ...l, porSortear: undefined, grupo: g });
    }
    const chave = (l: LinhaClassificacao) => [-l.pontos, -(l.golosMarcados - l.golosSofridos), -l.golosMarcados, l.golosSofridos, l.fairPlay];
    const comparar = (a: LinhaClassificacao, b: LinhaClassificacao) => {
      const ka = chave(a);
      const kb = chave(b);
      for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
      return 0;
    };
    candidatas.sort((a, b) => comparar(a, b) || (ordem.get(a.equipa) ?? 99) - (ordem.get(b.equipa) ?? 99) || a.grupo.localeCompare(b.grupo));
    for (let i = 0; i < candidatas.length - 1; i++) {
      const a = candidatas[i];
      const b = candidatas[i + 1];
      if (a.jogos > 0 && iguaisSemSorteio(a, b) && !(ordem.has(a.equipa) && ordem.has(b.equipa))) a.porSortear = true;
      else delete a.porSortear;
    }
    if (candidatas.length) delete candidatas[candidatas.length - 1].porSortear;
    if (prontas)
      for (const e of empatesPorSortear(candidatas))
        pendentes.push({ chave: CHAVE_REPESCAGEM, equipas: e.equipas, contaParaApuramento: e.inicio < rep.quantos });
    let todas = prontas;
    for (let m = 0; m < rep.quantos; m++) if (!decidida(candidatas, m)) todas = false;
    repescagem = { ...rep, decidida: todas, linhas: candidatas };
  }

  const porRef = new Map(jogos.filter((j) => j.fase !== 'grupos' && j.ref).map((j) => [j.ref!, j]));
  const equipaDe = (l: Lugar): number | null => {
    if ('grupo' in l) {
      const linhas = porGrupo.get(l.grupo) ?? [];
      return completo(l.grupo) && decidida(linhas, l.posicao - 1) ? linhas[l.posicao - 1].equipa : null;
    }
    if ('melhor' in l) {
      const rp = repescagem;
      if (!rp || !rp.linhas.length) return null;
      const i = l.melhor - 1;
      const prontas = rp.grupos.every((g) => completo(g) && decidida(porGrupo.get(g) ?? [], rp.posicao - 1));
      return prontas && decidida(rp.linhas, i) ? rp.linhas[i].equipa : null;
    }
    const origem = porRef.get('vencedor' in l ? l.vencedor : l.vencido);
    const v = origem ? vencedorDe(origem) : null;
    return v ? ('vencedor' in l ? v.vencedor : v.vencido) : null;
  };
  const lugares = new Map<string, { casa: Lado; fora: Lado }>();
  for (const j of r.jogos) {
    lugares.set(j.ref, {
      casa: { equipa: equipaDe(j.casa), origem: textoLugar(j.casa, r) },
      fora: { equipa: equipaDe(j.fora), origem: textoLugar(j.fora, r) },
    });
  }
  return { lugares, repescagem, pendentes };
}
