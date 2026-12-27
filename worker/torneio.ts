// Dados públicos do torneio (GET /api/torneio): equipas, jogos com resultado, classificações dos
// grupos, marcadores e plantéis. Tudo é calculado a partir da base de dados: nenhum número
// (equipas, grupos, jornadas, jogadores) está escrito à mão.
//
// Resultado de um jogo: calculado a partir dos acontecimentos não anulados.
// - golo e golo-sem-marcador contam para a equipa do acontecimento; autogolo conta para a outra.
// - penalti-marcado / penalti-falhado são do desempate por penáltis (eliminatórias): não são golos.
// Classificação: só os jogos terminados. Vitória 3, empate 1, derrota 0. Desempate, pela ordem do
// regulamento: pontos, confronto direto (mini-liga entre as equipas empatadas em pontos),
// diferença de golos, golos marcados, menos golos sofridos, fair-play (amarelo 1, vermelho direto 3;
// o 2.º amarelo no mesmo jogo é expulsão mas conta como amarelo: 1 + 1; menos é melhor) e sorteio (ordem guardada na configuração "sorteio-desempate"; sem ela, a
// linha fica marcada como empate por decidir).
import { comNomesCurtos } from './nomes';
import { mvpNaFicha } from './mvp';
import { ordenarEventos } from './ordem-eventos';
import * as v from 'valibot';
import { suspensoes, jogosEmFalta } from './suspensoes';
import { esquemaRegra, nomeJogo, resolver, vencedorDe, type LinhaRepescagem, type Regra, type Resolucao } from './eliminatorias';
import { lerRelogio, type Relogio } from './relogio';
import type { Env } from './tipos';

export interface EquipaPublica {
  id: number;
  nome: string;
  /** Endereço da página da equipa (/equipas/<slug>); null se ainda não tiver. */
  slug: string | null;
  sigla: string;
  cor: string;
  grupo: string | null;
  posicao: number | null;
  /** Desclassificada pela organização (migração 0017): sem jogos, números nem plantel no site. */
  desclassificada?: true;
  /** Cartões brancos dados à equipa (sem jogador); só se houver. Só na página da equipa. */
  brancos?: number;
}
export interface JogoPublico {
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
  estado: 'agendado' | 'a-decorrer' | 'intervalo' | 'terminado';
  local: string | null;
  /** Golos [casa, fora]; null se ainda não começou. */
  golos: [number, number] | null;
  /** Desempate por penáltis [casa, fora], se houve. */
  penaltis: [number, number] | null;
  /** Relógio do jogo (mesa): parte, tempo contado (ms) e desde quando conta (ms), ou null. */
  relogio: Pick<Relogio, 'periodo' | 'acumulado' | 'desde'> | null;
  /** Cartões do jogo [amarelos, vermelhos] (2.º amarelo conta como amarelo, como nos jogadores); só se houver. */
  cartoes?: [number, number];
  /** Versão da ficha de jogo ("linhas:última gravação"), só nos jogos com ficha: a página do jogo volta a lê-la quando muda. */
  ficha?: string;
  /**
   * MVP do jogo (id do jogador). SÓ nas eliminatórias: o dos jogos dos grupos nunca sai da D1 nesta
   * leitura (CASE no SQL), por isso não chega à cópia pronta, à API, às páginas nem às meta de partilha.
   */
  mvp?: number;
}
export interface LinhaClassificacao {
  equipa: number;
  jogos: number;
  vitorias: number;
  empates: number;
  derrotas: number;
  golosMarcados: number;
  golosSofridos: number;
  pontos: number;
  fairPlay: number;
  /** Empatada com a seguinte em todos os critérios até ao sorteio, sem ordem de sorteio definida. */
  porSortear?: boolean;
}
/** Linha da classificação provisória: lugares ganhos (positivo) ou perdidos (negativo) face à definitiva. */
export interface LinhaProvisoria extends LinhaClassificacao {
  variacao: number;
}
export interface GrupoPublico {
  grupo: string;
  /** Quantas equipas passam diretamente (regra publicada das eliminatórias); null enquanto não houver. */
  apurados: number | null;
  /** Posição que ainda pode passar na repescagem (ex.: 3 = o melhor 3.º entre grupos); null se não há. */
  repescagem: number | null;
  /** Classificação definitiva: só os jogos terminados (é a que conta para as eliminatórias). */
  linhas: LinhaClassificacao[];
  /**
   * Classificação provisória, com o resultado do momento dos jogos a decorrer (ou no intervalo) e os
   * mesmos desempates; null quando não há jogo do grupo a decorrer.
   */
  provisoria: LinhaProvisoria[] | null;
  /** Equipas do grupo em jogo agora (vazio sem jogo a decorrer). */
  emJogo: number[];
  /** Equipas do grupo desclassificadas: fora da classificação, mostradas à parte e sem números. */
  desclassificadas?: number[];
}
/** Resumo público da regra publicada (null = "em breve"). Os jogos são linhas de "jogos". */
export interface EliminatoriasPublicas {
  provisorio: boolean;
  apurados: Record<string, number>;
  repescagem: {
    grupos: string[];
    posicao: number;
    quantos: number;
    decidida: boolean;
    linhas: LinhaRepescagem[];
    /** Com jogos a decorrer nalgum destes grupos: a comparação com o resultado do momento; senão null. */
    provisoria: (LinhaRepescagem & { variacao: number })[] | null;
  } | null;
  jogos: { ref: string; nome: string; fase: string }[];
}
export interface JogadorPublico {
  id: number;
  equipa: number;
  nome: string;
  numero: number | null;
  /** Identificador da foto (/media/<foto>-96.webp); null sem foto ou sem autorização de imagem. */
  foto: string | null;
  golos: number;
  amarelos: number;
  vermelhos: number;
  /** Suspenso por expulsão: jogos da suspensão que ainda faltam (só com a equipa em prova). */
  suspenso?: number;
  /** Cartões brancos (fair-play); só se houver. Só no perfil do jogador e no plantel da equipa. */
  brancos?: number;
}
export interface DadosTorneio {
  equipas: EquipaPublica[];
  jogos: JogoPublico[];
  grupos: GrupoPublico[];
  jogadores: JogadorPublico[];
  /** Eliminatórias publicadas no admin (configuração "eliminatorias"); null = "em breve". */
  eliminatorias: EliminatoriasPublicas | null;
  /** Taça do Bar: só o total de cada equipa (nunca a hora nem o número de cada venda). */
  taca: LinhaTaca[];
}
export interface LinhaTaca {
  equipa: number;
  pontos: number;
}

interface Evento {
  id?: number;
  minuto?: number | null;
  periodo?: string | null;
  jogo_id: number;
  tipo: string;
  equipa_id: number | null;
  jogador_id: number | null;
  /** 1 num vermelho por 2.º amarelo: expulsão, mas conta como amarelo (fair-play e estatísticas). */
  segundo_amarelo?: number;
}
/** Cartão para as contas: o 2.º amarelo (guardado como vermelho, por ser expulsão) conta como amarelo. */
export const cartao = (e: Pick<Evento, 'tipo' | 'segundo_amarelo'>) =>
  e.tipo === 'amarelo' || (e.tipo === 'vermelho' && e.segundo_amarelo) ? 'amarelo' : e.tipo === 'vermelho' ? 'vermelho' : null;

/** Filtro das linhas de teste: o público só vê dados reais; a pré-visualização vê também os de teste. */
/** Comparação como a do SQLite (BINARY; NULL primeiro). */
const binario = (a: string | null | undefined, b: string | null | undefined) => (a === b ? 0 : a == null ? -1 : b == null ? 1 : a < b ? -1 : 1);
/** Números de camisola: sem número no fim (como "numero IS NULL, numero"). */
const porNumero = (a: number | null, b: number | null) => (a === null ? (b === null ? 0 : 1) : b === null ? -1 : a - b);

const filtro = (comTeste: boolean) => (comTeste ? '' : ' AND teste = 0');

export async function lerTorneio(env: Env, comTeste: boolean): Promise<DadosTorneio> {
  return (await lerTorneioCompleto(env, comTeste)).dados;
}

/** Regra publicada, se for válida (uma regra estragada não pode deitar abaixo o site: fica "em breve"). */
export function lerRegra(valor: string | undefined | null): Regra | null {
  const r = v.safeParse(esquemaRegra, lerJson(valor ?? undefined));
  return r.success ? r.output : null;
}

/**
 * O que vem na mesma leitura mas não sai no /api/torneio: acontecimentos com minuto, fichas de jogo e
 * posições. Serve a página de cada jogo (/api/jogo) e de cada jogador (/api/jogador) sem outras consultas.
 */
export interface Extras {
  /** Acontecimentos não anulados, pela ordem em que foram registados. */
  eventos: { id: number; jogo: number; tipo: string; equipa: number | null; jogador: number | null; minuto: number | null; periodo: string | null; segundo: number }[];
  /** Fichas de jogo: [jogo, equipa, jogador, número], pela ordem do número. */
  fichas: [number, number, number, number | null][];
  /** Posição de cada jogador que a tem. */
  posicoes: Record<number, string>;
  /** Cartões brancos não anulados (só para o perfil do jogador; nunca na cronologia nem nas contas). */
  brancos: { jogo: number; jogador: number }[];
  /** Cartões brancos dados à equipa, sem jogador (para os prémios). */
  brancosEquipa: { jogo: number; equipa: number }[];
}
export interface TorneioLido {
  dados: DadosTorneio;
  regra: Regra | null;
  resolucao: Resolucao | null;
  sorteio: Record<string, number[]> | null;
  jogosReais: JogoPublico[];
  extras: Extras;
}

/** Os dados públicos e, para o admin e o preenchimento das eliminatórias, a regra e a resolução. */
export async function lerTorneioCompleto(env: Env, comTeste: boolean): Promise<TorneioLido> {
  const f = filtro(comTeste);
  const [eq, jo, ev, jg, cfg, cv, fi] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, nome, slug, sigla, cor, grupo, posicao_grupo AS posicao, desclassificada FROM equipas WHERE 1 = 1${f}`,
    ),
    env.DB.prepare(
      `SELECT id, ref, fase, grupo, jornada, inicio, casa_id AS casa, fora_id AS fora, casa_origem AS casaOrigem,
              fora_origem AS foraOrigem, estado, local, relogio, teste,
              CASE WHEN fase <> 'grupos' THEN mvp_id END AS mvp FROM jogos WHERE 1 = 1${f} ORDER BY inicio, id`,
    ),
    // Acontecimentos não anulados (uma anulação anula exatamente um acontecimento).
    env.DB.prepare(
      `SELECT e.id, e.jogo_id, e.tipo, e.equipa_id, e.jogador_id, e.minuto, e.periodo, e.segundo_amarelo FROM eventos e
       WHERE e.tipo <> 'anulacao'${comTeste ? '' : ' AND e.teste = 0'}
         AND NOT EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id)
       ORDER BY e.id`,
    ),
    env.DB.prepare(
      `SELECT id, equipa_id AS equipa, nome, nome_curto, numero, CASE WHEN autoriza_imagem = 1 THEN foto END AS foto, posicao FROM jogadores WHERE 1 = 1${f}`,
    ),
    env.DB.prepare(`SELECT chave, valor FROM config WHERE chave IN ('eliminatorias', 'sorteio-desempate')`),
    // Taça do Bar: soma por equipa (as anulações são linhas negativas).
    env.DB.prepare(`SELECT equipa_id AS equipa, sum(quantidade) AS pontos FROM cervejas WHERE 1 = 1${f} GROUP BY equipa_id`),
    // Fichas de jogo (a versão por jogo vai no /api/torneio; os jogadores, no /api/jogo/<ref>).
    env.DB.prepare(
      `SELECT jogo_id AS jogo, equipa_id AS equipa, jogador_id AS jogador, numero, criado_em AS em FROM fichas WHERE 1 = 1${f}`,
    ),
  ]);
  // Equipas desclassificadas (migração 0017): os jogos dos grupos delas ficam anulados e não contam
  // para nada (classificação, golos, cartões, suspensões, fair-play, estatísticas); os jogadores e a
  // Taça do Bar delas saem; nas eliminatórias, o lugar fica por definir (o preenchimento recalcula).
  const desc = new Set((eq.results as { id: number; desclassificada: number }[]).filter((e) => e.desclassificada === 1).map((e) => e.id));
  if (desc.size) {
    const tem = (x: number | null) => x !== null && desc.has(x);
    const anulados = new Set(
      (jo.results as { id: number; fase: string; casa: number | null; fora: number | null }[]).filter((j) => j.fase === 'grupos' && (tem(j.casa) || tem(j.fora))).map((j) => j.id),
    );
    jo.results = (jo.results as { id: number; casa: number | null; fora: number | null }[])
      .filter((j) => !anulados.has(j.id))
      .map((j) => ({ ...j, casa: tem(j.casa) ? null : j.casa, fora: tem(j.fora) ? null : j.fora }));
    const deles = new Set((jg.results as { id: number; equipa: number }[]).filter((p) => desc.has(p.equipa)).map((p) => p.id));
    jg.results = (jg.results as { equipa: number }[]).filter((p) => !desc.has(p.equipa));
    ev.results = (ev.results as { jogo_id: number; equipa_id: number | null; jogador_id: number | null }[]).filter(
      (e) => !anulados.has(e.jogo_id) && !tem(e.equipa_id) && !(e.jogador_id !== null && deles.has(e.jogador_id)),
    );
    fi.results = (fi.results as { jogo: number; equipa: number }[]).filter((l) => !anulados.has(l.jogo) && !desc.has(l.equipa));
    cv.results = (cv.results as { equipa: number }[]).filter((l) => !desc.has(l.equipa));
  }
  // As ordenações fazem-se aqui (um ORDER BY sem índice conta as linhas duas vezes na D1).
  const linhasFicha = (fi.results as { jogo: number; equipa: number; jogador: number; numero: number | null; em: string }[]).sort(
    (a, b) => a.jogo - b.jogo || a.equipa - b.equipa || porNumero(a.numero, b.numero) || a.jogador - b.jogador,
  );
  const versaoFicha = new Map<number, string>();
  {
    const porJogoFicha = new Map<number, { n: number; max: string }>();
    for (const l of linhasFicha) {
      const x = porJogoFicha.get(l.jogo) ?? { n: 0, max: '' };
      x.n++;
      if (l.em > x.max) x.max = l.em;
      porJogoFicha.set(l.jogo, x);
    }
    for (const [jogo, x] of porJogoFicha) versaoFicha.set(jogo, `${x.n}:${x.max}`);
  }
  const fichasDoJogo = new Map<number, { jogador: number }[]>();
  for (const l of linhasFicha) fichasDoJogo.set(l.jogo, [...(fichasDoJogo.get(l.jogo) ?? []), l]);
  const equipas = (eq.results as unknown as (Omit<EquipaPublica, 'desclassificada'> & { desclassificada: number })[])
    .map(({ desclassificada, ...e }): EquipaPublica => (desclassificada === 1 ? { ...e, desclassificada: true } : e))
    .sort(
    (a, b) => binario(a.grupo, b.grupo) || (a.posicao ?? -1) - (b.posicao ?? -1) || binario(a.nome, b.nome),
  );
  const todosEventos = ev.results as unknown as Evento[];
  // Cartão branco (fair-play, 26/12): não conta para nada (fair-play, classificação, cartões das equipas)
  // nem entra na cronologia pública; fica à parte e só o perfil do jogador o mostra (extras.brancos).
  const eventos = todosEventos.filter((e) => e.tipo !== 'branco');
  const brancos = todosEventos.filter((e) => e.tipo === 'branco' && e.jogador_id !== null).map((e) => ({ jogo: e.jogo_id, jogador: e.jogador_id! }));
  // Brancos à equipa (sem jogador, 27/12): contam só na página da equipa e nos prémios.
  const brancosEquipa = todosEventos.filter((e) => e.tipo === 'branco' && e.jogador_id === null && e.equipa_id !== null).map((e) => ({ jogo: e.jogo_id, equipa: e.equipa_id! }));
  const contar = (ids: number[]) => ids.reduce((m, id) => m.set(id, (m.get(id) ?? 0) + 1), new Map<number, number>());
  const nBrancosJogador = contar(brancos.map((b) => b.jogador));
  const nBrancosEquipa = contar(brancosEquipa.map((b) => b.equipa));
  for (const e of equipas) if (nBrancosEquipa.get(e.id)) e.brancos = nBrancosEquipa.get(e.id);
  const config = new Map((cfg.results as { chave: string; valor: string }[]).map((c) => [c.chave, c.valor]));
  const regra = lerRegra(config.get('eliminatorias'));
  const sorteio = lerJson(config.get('sorteio-desempate')) as Record<string, number[]> | null;

  const porJogo = new Map<number, Evento[]>();
  for (const e of eventos) porJogo.set(e.jogo_id, [...(porJogo.get(e.jogo_id) ?? []), e]);

  const reais = new Set<number>();
  const jogos = (jo.results as unknown as (Omit<JogoPublico, 'golos' | 'penaltis' | 'relogio' | 'mvp'> & { relogio: string | null; teste: number; mvp: number | null })[]).map(({ teste, mvp: mvpLido, ...j }) => {
    if (!teste) reais.add(j.id);
    const evs = porJogo.get(j.id) ?? [];
    const comecou = j.estado !== 'agendado' || evs.length > 0;
    const r = lerRelogio(j.relogio);
    // Só o necessário para o site mostrar o minuto (sem a parte "antes" interna).
    const relogio = r ? { periodo: r.periodo, acumulado: r.acumulado, desde: r.desde } : null;
    const ficha = versaoFicha.get(j.id);
    // Segunda barreira: nunca nos grupos, e só se o jogador estiver na ficha deste jogo.
    const mvp = j.fase === 'grupos' ? null : mvpNaFicha(mvpLido, fichasDoJogo.get(j.id) ?? []);
    const cartoes: [number, number] = [evs.filter((e) => cartao(e) === 'amarelo').length, evs.filter((e) => cartao(e) === 'vermelho').length];
    return {
      ...j,
      relogio,
      golos: comecou ? contarGolos(j, evs) : null,
      penaltis: contarPenaltis(j, evs),
      ...(cartoes[0] + cartoes[1] ? { cartoes } : {}),
      ...(ficha ? { ficha } : {}),
      ...(mvp !== null ? { mvp } : {}),
    };
  });

  const grupos: GrupoPublico[] = [...new Set(equipas.map((e) => e.grupo).filter((g): g is string => !!g))].sort().map((g) => {
    const doGrupo = equipas.filter((e) => e.grupo === g && !e.desclassificada);
    const fora = equipas.filter((e) => e.grupo === g && e.desclassificada).map((e) => e.id);
    const jogosGrupo = jogos.filter((j) => j.fase === 'grupos' && j.grupo === g);
    const linhas = classificar(doGrupo, jogosGrupo, porJogo, sorteio?.[g] ?? null);
    const vivos = jogosGrupo.filter(emDireto);
    return {
      grupo: g,
      apurados: regra?.apurados[g] ?? null,
      repescagem: regra?.repescagem?.grupos.includes(g) ? regra.repescagem.posicao : null,
      linhas,
      provisoria: vivos.length ? comVariacao(linhas, classificar(doGrupo, jogosGrupo, porJogo, sorteio?.[g] ?? null, true)) : null,
      emJogo: vivos.flatMap((j) => [j.casa, j.fora]).filter((e): e is number => e !== null),
      ...(fora.length ? { desclassificadas: fora } : {}),
    };
  });

  const estat = new Map<number, { golos: number; amarelos: number; vermelhos: number }>();
  for (const e of eventos) {
    if (e.jogador_id === null) continue;
    const s = estat.get(e.jogador_id) ?? { golos: 0, amarelos: 0, vermelhos: 0 };
    if (e.tipo === 'golo') s.golos++;
    else if (cartao(e) === 'amarelo') s.amarelos++;
    else if (cartao(e) === 'vermelho') s.vermelhos++;
    estat.set(e.jogador_id, s);
  }
  // Só o nome curto sai para o público (o completo fica no admin).
  const posicoes: Record<number, string> = {};
  (jg.results as { id: number; equipa: number; numero: number | null; nome: string; posicao: string | null }[]).sort(
    (a, b) => a.equipa - b.equipa || porNumero(a.numero, b.numero) || binario(a.nome, b.nome),
  );
  for (const p of jg.results as { id: number; posicao: string | null }[]) if (p.posicao) posicoes[p.id] = p.posicao;
  const jogadores = comNomesCurtos(
    (jg.results as unknown as (Omit<JogadorPublico, 'golos' | 'amarelos' | 'vermelhos'> & { nome_curto: string | null; posicao?: string | null })[]).map(
      ({ posicao: _p, ...x }) => x,
    ),
  ).map((p) => ({
    ...p,
    ...(estat.get(p.id) ?? { golos: 0, amarelos: 0, vermelhos: 0 }),
    ...(nBrancosJogador.get(p.id) ? { brancos: nBrancosJogador.get(p.id) } : {}),
  }));

  // As eliminatórias só usam jogos reais (os dados de teste podem ter as mesmas referências).
  const jogosReais = jogos.filter((j) => reais.has(j.id));
  // As eliminatórias usam só a classificação definitiva (jogos terminados).
  const resolucao = regra ? resolver(regra, grupos, jogosReais, sorteio) : null;
  // Repescagem provisória: a mesma comparação, com as classificações provisórias dos grupos em jogo.
  const repProvisoria =
    regra?.repescagem && resolucao?.repescagem && grupos.some((g) => g.provisoria && regra.repescagem!.grupos.includes(g.grupo))
      ? resolver(regra, grupos.map((g) => ({ ...g, linhas: g.provisoria ?? g.linhas })), jogosReais, sorteio).repescagem
      : null;
  const eliminatorias: EliminatoriasPublicas | null =
    regra && resolucao
      ? {
          provisorio: regra.provisorio,
          apurados: regra.apurados,
          repescagem: resolucao.repescagem
            ? {
                ...resolucao.repescagem,
                provisoria: repProvisoria
                  ? repProvisoria.linhas.map(({ variacao: _v, ...l }: LinhaRepescagem & { variacao?: number }, i) => {
                      const antes = resolucao.repescagem!.linhas.findIndex((x) => x.equipa === l.equipa);
                      return { ...l, variacao: antes >= 0 ? antes - i : 0 };
                    })
                  : null,
              }
            : null,
          jogos: regra.jogos.map((j) => ({ ref: j.ref, nome: nomeJogo(regra, j.ref), fase: j.fase })),
        }
      : null;
  const pontosCerveja = new Map((cv.results as unknown as LinhaTaca[]).map((l) => [l.equipa, l.pontos]));
  const taca: LinhaTaca[] = equipas
    .filter((e) => !e.desclassificada)
    .map((e) => ({ equipa: e.id, pontos: Math.max(0, pontosCerveja.get(e.id) ?? 0), nome: e.nome }))
    .sort((a, b) => b.pontos - a.pontos || a.nome.localeCompare(b.nome, 'pt'))
    .map(({ equipa, pontos }) => ({ equipa, pontos }));
  const extras: Extras = {
    eventos: eventos.map((e) => ({
      id: e.id!,
      jogo: e.jogo_id,
      tipo: e.tipo,
      equipa: e.equipa_id,
      jogador: e.jogador_id,
      minuto: e.minuto ?? null,
      periodo: e.periodo ?? null,
      segundo: e.segundo_amarelo ?? 0,
    })),
    fichas: linhasFicha.map((l) => [l.jogo, l.equipa, l.jogador, l.numero]),
    posicoes,
    brancos,
    brancosEquipa,
  };
  // Suspensões por expulsão (art. 8): a etiqueta "Suspenso · N jogos" com os que ainda faltam.
  const expulsoes = eventos
    .filter((e) => e.tipo === 'vermelho' && e.jogador_id !== null && e.equipa_id !== null)
    .map((e) => ({ jogo: e.jogo_id, jogador: e.jogador_id!, equipa: e.equipa_id!, segundoAmarelo: !!e.segundo_amarelo }));
  if (expulsoes.length) {
    const emProva = equipasEmProva(jogos, grupos, regra, resolucao);
    const faltam = jogosEmFalta(suspensoes(jogos, expulsoes), jogos, emProva);
    for (const p of jogadores) {
      const n = faltam.get(p.id);
      if (n) (p as JogadorPublico).suspenso = n;
    }
  }
  return { dados: { equipas, jogos, grupos, jogadores, eliminatorias, taca }, regra, resolucao, sorteio, jogosReais, extras };
}

/** Um acontecimento na cronologia pública de um jogo (sem anulações nem acontecimentos anulados). */
export interface AcontecimentoPublico {
  id: number;
  tipo: 'golo' | 'autogolo' | 'golo-sem-marcador' | 'amarelo' | 'vermelho' | 'penalti-marcado' | 'penalti-falhado';
  equipa: number | null;
  jogador: number | null;
  minuto: number | null;
  /** Vermelho por 2.º amarelo ("2.º amarelo · expulsão"). */
  segundoAmarelo?: true;
}

/**
 * Cronologia pública de um jogo a partir da leitura do torneio (sem consultas), pela ordem do jogo:
 * parte e minuto; nos penáltis, a ordem de registo (worker/ordem-eventos.ts).
 */
export function cronologiaDe(x: Extras, jogoId: number): AcontecimentoPublico[] {
  return ordenarEventos(x.eventos.filter((e) => e.jogo === jogoId && e.tipo !== 'anulacao'))
    .map(({ id, tipo, equipa, jogador, minuto, segundo }) => ({
      id,
      tipo: tipo as AcontecimentoPublico['tipo'],
      equipa,
      jogador,
      minuto,
      ...(segundo ? { segundoAmarelo: true as const } : {}),
    }));
}
/** Ficha de jogo pública (só id, equipa e número), pela ordem do número. */
export function fichasDe(x: Extras, jogoId: number) {
  return x.fichas.filter((f) => f[0] === jogoId).map(([, equipa, jogador, numero]) => ({ equipa, jogador, numero }));
}

function lerJson(v: string | undefined): unknown {
  if (!v) return null;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}


export function contarGolos(j: { casa: number | null; fora: number | null }, evs: Pick<Evento, 'tipo' | 'equipa_id'>[]): [number, number] {
  let c = 0;
  let f = 0;
  for (const e of evs) {
    if (e.tipo !== 'golo' && e.tipo !== 'golo-sem-marcador' && e.tipo !== 'autogolo') continue;
    const daCasa = e.equipa_id === j.casa;
    // Autogolo: a equipa do acontecimento é a de quem o marcou; o golo conta para a outra.
    const paraCasa = e.tipo === 'autogolo' ? !daCasa : daCasa;
    if (paraCasa) c++;
    else f++;
  }
  return [c, f];
}

export function contarPenaltis(j: { casa: number | null }, evs: Pick<Evento, 'tipo' | 'equipa_id'>[]): [number, number] | null {
  const p = evs.filter((e) => e.tipo === 'penalti-marcado' || e.tipo === 'penalti-falhado');
  if (!p.length) return null;
  const marcados = p.filter((e) => e.tipo === 'penalti-marcado');
  const c = marcados.filter((e) => e.equipa_id === j.casa).length;
  return [c, marcados.length - c];
}

type JogoClass = Pick<JogoPublico, 'id' | 'casa' | 'fora' | 'estado' | 'golos'>;

/** Jogo a decorrer (ou no intervalo), já com resultado: conta para a classificação provisória. */
export const emDireto = (j: JogoClass) => (j.estado === 'a-decorrer' || j.estado === 'intervalo') && j.golos !== null && j.casa !== null && j.fora !== null;

/** A provisória com os lugares ganhos (positivo) ou perdidos face à definitiva. */
export function comVariacao(definitiva: LinhaClassificacao[], provisoria: LinhaClassificacao[]): LinhaProvisoria[] {
  const antes = new Map(definitiva.map((l, i) => [l.equipa, i]));
  return provisoria.map((l, i) => ({ ...l, variacao: (antes.get(l.equipa) ?? i) - i }));
}

/**
 * Classificação de um grupo. Por omissão só com os jogos terminados (a definitiva); com `comDireto`,
 * conta também o resultado do momento dos jogos a decorrer (a provisória), com os mesmos desempates.
 */
export function classificar(
  equipas: Pick<EquipaPublica, 'id' | 'posicao' | 'nome'>[],
  jogos: JogoClass[],
  porJogo: Map<number, Evento[]>,
  ordemSorteio: number[] | null,
  comDireto = false,
): LinhaClassificacao[] {
  const terminados = jogos.filter(
    (j) => (j.estado === 'terminado' && j.golos && j.casa !== null && j.fora !== null) || (comDireto && emDireto(j)),
  );
  const linha = new Map<number, LinhaClassificacao>(
    equipas.map((e) => [
      e.id,
      { equipa: e.id, jogos: 0, vitorias: 0, empates: 0, derrotas: 0, golosMarcados: 0, golosSofridos: 0, pontos: 0, fairPlay: 0 },
    ]),
  );
  for (const j of terminados) {
    const [gc, gf] = j.golos!;
    const c = linha.get(j.casa!);
    const f = linha.get(j.fora!);
    if (!c || !f) continue;
    c.jogos++;
    f.jogos++;
    c.golosMarcados += gc;
    c.golosSofridos += gf;
    f.golosMarcados += gf;
    f.golosSofridos += gc;
    if (gc > gf) {
      c.vitorias++;
      c.pontos += 3;
      f.derrotas++;
    } else if (gc < gf) {
      f.vitorias++;
      f.pontos += 3;
      c.derrotas++;
    } else {
      c.empates++;
      f.empates++;
      c.pontos++;
      f.pontos++;
    }
    for (const e of porJogo.get(j.id) ?? []) {
      const l = e.equipa_id === null ? undefined : linha.get(e.equipa_id);
      if (!l) continue;
      // Fair-play (decisão da comissão): amarelo 1; dois amarelos no mesmo jogo 1 + 1; vermelho direto 3.
      if (cartao(e) === 'amarelo') l.fairPlay += 1;
      else if (cartao(e) === 'vermelho') l.fairPlay += 3;
    }
  }

  // Confronto direto: pontos entre as equipas empatadas em pontos (mini-liga).
  const h2h = new Map<number, number>();
  const porPontos = new Map<number, number[]>();
  for (const l of linha.values()) porPontos.set(l.pontos, [...(porPontos.get(l.pontos) ?? []), l.equipa]);
  for (const ids of porPontos.values()) {
    if (ids.length < 2) continue;
    const conjunto = new Set(ids);
    for (const j of terminados) {
      if (!conjunto.has(j.casa!) || !conjunto.has(j.fora!)) continue;
      const [gc, gf] = j.golos!;
      const pc = gc > gf ? 3 : gc === gf ? 1 : 0;
      const pf = gf > gc ? 3 : gc === gf ? 1 : 0;
      h2h.set(j.casa!, (h2h.get(j.casa!) ?? 0) + pc);
      h2h.set(j.fora!, (h2h.get(j.fora!) ?? 0) + pf);
    }
  }
  const sorteio = new Map((ordemSorteio ?? []).map((id, i) => [id, i]));
  const posicao = new Map(equipas.map((e) => [e.id, e.posicao ?? 99]));
  const chave = (l: LinhaClassificacao) => [
    -l.pontos,
    -(h2h.get(l.equipa) ?? 0),
    -(l.golosMarcados - l.golosSofridos),
    -l.golosMarcados,
    l.golosSofridos,
    l.fairPlay,
  ];
  const comparar = (a: LinhaClassificacao, b: LinhaClassificacao) => {
    const ka = chave(a);
    const kb = chave(b);
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return 0;
  };
  const ordenadas = [...linha.values()].sort(
    (a, b) =>
      comparar(a, b) ||
      (sorteio.get(a.equipa) ?? 99) - (sorteio.get(b.equipa) ?? 99) ||
      posicao.get(a.equipa)! - posicao.get(b.equipa)!,
  );
  // Empate total até ao sorteio, sem ordem de sorteio: só interessa depois de haver jogos.
  for (let i = 0; i < ordenadas.length - 1; i++) {
    const a = ordenadas[i];
    const b = ordenadas[i + 1];
    if (a.jogos > 0 && comparar(a, b) === 0 && !(sorteio.has(a.equipa) && sorteio.has(b.equipa))) a.porSortear = true;
  }
  return ordenadas;
}

/**
 * Equipa ainda em prova (para a etiqueta de suspenso): tem um jogo marcado por acabar, ou ainda não ficou
 * de fora. Fica de fora quem acaba o grupo fora dos lugares de apuramento (e da repescagem, quando
 * decidida), quem perde um jogo a eliminar (a meia-final dá o jogo do 3.º lugar) e quem já jogou a final
 * ou o 3.º lugar. Sem regra das eliminatórias, ninguém fica de fora antes de acabar os jogos marcados.
 */
export function equipasEmProva(
  jogos: JogoPublico[],
  grupos: GrupoPublico[],
  regra: Regra | null,
  resolucao: Resolucao | null,
): (equipa: number) => boolean {
  const comJogo = new Set<number>();
  const fora = new Set<number>();
  for (const j of jogos) {
    if (j.estado !== 'terminado') {
      for (const e of [j.casa, j.fora]) if (e !== null) comJogo.add(e);
      continue;
    }
    if (j.fase === 'grupos') continue;
    if (j.fase === 'final' || j.fase === 'terceiro') {
      for (const e of [j.casa, j.fora]) if (e !== null) fora.add(e);
      continue;
    }
    const r = vencedorDe(j);
    if (r && j.fase !== 'meias') fora.add(r.vencido);
  }
  if (regra) {
    for (const g of grupos) {
      const doGrupo = jogos.filter((j) => j.fase === 'grupos' && j.grupo === g.grupo);
      if (!doGrupo.length || doGrupo.some((j) => j.estado !== 'terminado')) continue;
      const rep = resolucao?.repescagem && resolucao.repescagem.grupos.includes(g.grupo) ? resolucao.repescagem : null;
      g.linhas.forEach((l, i) => {
        if (i < (regra.apurados[g.grupo] ?? 0)) return;
        if (rep && i === rep.posicao - 1) {
          const k = rep.linhas.findIndex((x) => x.equipa === l.equipa);
          if (!rep.decidida || (k >= 0 && k < rep.quantos)) return;
        }
        fora.add(l.equipa);
      });
    }
  } else {
    // Sem eliminatórias publicadas: em prova só quem ainda tem jogos marcados.
    return (e) => comJogo.has(e);
  }
  return (e) => comJogo.has(e) || !fora.has(e);
}
