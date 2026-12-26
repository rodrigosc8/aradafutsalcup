// Ficha de jogo (migração 0011): quem vai a jogo em cada equipa e com que número.
//   POST /api/admin/ficha  mesa e admin
//     { jogo_id, equipa_id, jogadores: [{ id, numero }], confirmar_suspensos: [id] }  "Guardar ficha" (substitui a da equipa)
//     { jogo_id, equipa_id, juntar: { id, numero }, confirmar_suspenso }               "Outro jogador do plantel" (junta à ficha)
//     { jogo_id, equipa_id, apagar: true }                                              volta ao plantel inteiro
// Regras:
// - sem ficha, a mesa usa o plantel inteiro; com ficha, só os jogadores da ficha (o servidor recusa os outros);
// - suspenso (2.º amarelo: o jogo seguinte da equipa; vermelho direto: os 2 seguintes) só entra com confirmação,
//   que fica na ficha (suspenso_confirmado) e na auditoria;
// - com o jogo terminado, só o administrador muda a ficha (como os acontecimentos).
// - capitão (C) e guarda-redes (GR) vêm da receção (worker/rececao.ts, migração 0013): a mesa não os
//   muda, e "Guardar ficha" na mesa mantém os de quem continua na ficha.
// Na auditoria ficam só ids e números (nunca nomes).
import { suspensoes, suspensosNoJogo, type JogoSuspensao } from './suspensoes';
import * as v from 'valibot';
import type { ResultadoEscrita } from './escrita';
import { agoraIso } from './respostas';
import type { Env, Utilizador } from './tipos';

const id = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2 ** 31));
const numero = v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(99)));
const linha = v.strictObject({ id, numero });
/** Máximo de jogadores numa ficha (o futsal leva 12; folga para plantéis maiores). */
export const MAX_FICHA = 30;

export const esquemaFicha = v.union([
  v.strictObject({
    jogo_id: id,
    equipa_id: id,
    jogadores: v.pipe(v.array(linha), v.minLength(1, 'A ficha precisa de pelo menos um jogador.'), v.maxLength(MAX_FICHA)),
    confirmar_suspensos: v.optional(v.pipe(v.array(id), v.maxLength(MAX_FICHA)), []),
  }),
  v.strictObject({ jogo_id: id, equipa_id: id, juntar: linha, confirmar_suspenso: v.optional(v.boolean(), false) }),
  v.strictObject({ jogo_id: id, equipa_id: id, apagar: v.literal(true) }),
]);
export type DadosFicha = v.InferOutput<typeof esquemaFicha>;

export interface LinhaFicha {
  equipa: number;
  jogador: number;
  numero: number | null;
  suspensoConfirmado: boolean;
}

/** Um jogador suspenso num jogo: onde foi expulso (para o aviso "expulso em G12") e quantos jogos são. */
export interface SuspensoNoJogo {
  jogador: number;
  expulsoEm: string | null;
  total: 1 | 2;
}

/**
 * Suspensos num jogo (art. 8, regra de 26/12 em suspensoes.ts): 2.º amarelo suspende o jogo seguinte da
 * equipa; vermelho direto, os 2 seguintes. Expulsões não anuladas. Jogos reais só contam para jogos reais
 * (e os de teste para os de teste).
 */
export async function suspensoesDoJogo(env: Env, jogo: { id: number; casa: number | null; fora: number | null }): Promise<SuspensoNoJogo[]> {
  const [jg, ex] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, ref, inicio, casa_id AS casa, fora_id AS fora, estado FROM jogos
       WHERE teste = (SELECT teste FROM jogos WHERE id = ?1) AND (casa_id IN (?2, ?3) OR fora_id IN (?2, ?3))
         -- Jogos anulados (equipa desclassificada, migração 0017) não contam.
         AND NOT EXISTS (SELECT 1 FROM jogos x JOIN equipas q ON q.id IN (x.casa_id, x.fora_id)
                      WHERE x.id = jogos.id AND x.fase = 'grupos' AND q.desclassificada = 1)`,
    ).bind(jogo.id, jogo.casa ?? -1, jogo.fora ?? -1),
    env.DB.prepare(
      `SELECT e.jogo_id AS jogo, e.jogador_id AS jogador, e.equipa_id AS equipa, e.segundo_amarelo AS s FROM eventos e
       WHERE e.tipo = 'vermelho' AND e.jogador_id IS NOT NULL AND e.equipa_id IN (?2, ?3)
         AND e.teste = (SELECT teste FROM jogos WHERE id = ?1)
         AND NOT EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id)
         AND NOT EXISTS (SELECT 1 FROM jogos x JOIN equipas q ON q.id IN (x.casa_id, x.fora_id)
                      WHERE x.id = e.jogo_id AND x.fase = 'grupos' AND q.desclassificada = 1)
       ORDER BY e.id`,
    ).bind(jogo.id, jogo.casa ?? -1, jogo.fora ?? -1),
  ]);
  const expulsoes = (ex.results as { jogo: number; jogador: number; equipa: number; s: number }[]).map((e) => ({ ...e, segundoAmarelo: e.s === 1 }));
  return suspensosNoJogo(suspensoes(jg.results as unknown as JogoSuspensao[], expulsoes), jogo.id).map((x) => ({
    jogador: x.jogador,
    expulsoEm: x.expulsoRef,
    total: x.total,
  }));
}

/** Os ids dos suspensos num jogo. */
export async function suspensosDoJogo(env: Env, jogo: { id: number; casa: number | null; fora: number | null }): Promise<number[]> {
  return [...new Set((await suspensoesDoJogo(env, jogo)).map((s) => s.jogador))];
}

/** As fichas de um jogo (as duas equipas), pela ordem do número. */
/** Ficha com capitão e guarda-redes (receção e boletim; nunca no site público). */
export interface LinhaFichaCompleta extends LinhaFicha {
  capitao: boolean;
  gr: boolean;
}
export async function lerFichasCompletas(env: Env, jogoId: number): Promise<LinhaFichaCompleta[]> {
  const r = await env.DB.prepare(
    `SELECT equipa_id AS equipa, jogador_id AS jogador, numero, suspenso_confirmado AS s, capitao AS c, guarda_redes AS g FROM fichas
     WHERE jogo_id = ?1 ORDER BY equipa_id, numero IS NULL, numero, jogador_id`,
  )
    .bind(jogoId)
    .all<{ equipa: number; jogador: number; numero: number | null; s: number; c: number; g: number }>();
  return r.results.map(({ s, c, g, ...l }) => ({ ...l, suspensoConfirmado: s === 1, capitao: c === 1, gr: g === 1 }));
}

export async function lerFichas(env: Env, jogoId: number): Promise<LinhaFicha[]> {
  const r = await env.DB.prepare(
    `SELECT equipa_id AS equipa, jogador_id AS jogador, numero, suspenso_confirmado AS s FROM fichas
     WHERE jogo_id = ?1 ORDER BY equipa_id, numero IS NULL, numero, jogador_id`,
  )
    .bind(jogoId)
    .all<{ equipa: number; jogador: number; numero: number | null; s: number }>();
  return r.results.map(({ s, ...l }) => ({ ...l, suspensoConfirmado: s === 1 }));
}

const recusa = (estado: number, mensagem: string, extra: Record<string, unknown> = {}): ResultadoEscrita => ({
  estado,
  corpo: { erro: mensagem, ...extra },
  declaracoes: [],
});

export async function mudarFicha(env: Env, u: Utilizador, d: DadosFicha): Promise<ResultadoEscrita> {
  const jogo = await env.DB.prepare('SELECT id, inicio, casa_id AS casa, fora_id AS fora, estado, teste FROM jogos WHERE id = ?1')
    .bind(d.jogo_id)
    .first<{ id: number; inicio: string; casa: number | null; fora: number | null; estado: string; teste: number }>();
  if (!jogo) return recusa(404, 'Esse jogo não existe.');
  if (jogo.casa === null || jogo.fora === null) return recusa(409, 'As equipas deste jogo ainda não estão definidas.');
  if (d.equipa_id !== jogo.casa && d.equipa_id !== jogo.fora) return recusa(400, 'Essa equipa não joga neste jogo.');
  if (jogo.estado === 'terminado' && u.perfil !== 'admin') return recusa(409, 'O jogo já terminou: pede a correção ao administrador.');

  const [plantelR, fichaR] = await env.DB.batch([
    env.DB.prepare('SELECT id, numero FROM jogadores WHERE equipa_id = ?1').bind(d.equipa_id),
    env.DB.prepare('SELECT jogador_id AS id, numero, capitao, guarda_redes FROM fichas WHERE jogo_id = ?1 AND equipa_id = ?2 ORDER BY numero IS NULL, numero, jogador_id').bind(
      jogo.id,
      d.equipa_id,
    ),
  ]);
  const plantel = new Map((plantelR.results as { id: number; numero: number | null }[]).map((p) => [p.id, p.numero]));
  const papeisAntes = fichaR.results as { id: number; numero: number | null; capitao: number; guarda_redes: number }[];
  // Na auditoria, só ids e números (como antes da receção).
  const antes = papeisAntes.map(({ id: i, numero: n }) => ({ id: i, numero: n }));
  const base = { jogo_id: jogo.id, equipa_id: d.equipa_id };
  const agora = agoraIso();

  if ('apagar' in d) {
    if (!antes.length) return { estado: 200, corpo: { ficha: null, mudou: false }, declaracoes: [] };
    return {
      estado: 200,
      corpo: { ficha: null, mudou: true },
      declaracoes: [env.DB.prepare('DELETE FROM fichas WHERE jogo_id = ?1 AND equipa_id = ?2').bind(jogo.id, d.equipa_id)],
      registo: { acao: 'ficha/apagar', antes: { ...base, jogadores: antes } },
    };
  }

  const suspensos = new Set(await suspensosDoJogo(env, jogo));
  const inserir = (linhas: LinhaGravar[]) => inserirFicha(env, jogo, d.equipa_id, agora, u.email, linhas);

  if ('juntar' in d) {
    const j = d.juntar;
    if (!plantel.has(j.id)) return recusa(400, 'Esse jogador não é desta equipa.');
    if (!antes.length) return recusa(409, 'Esta equipa ainda não tem ficha de jogo: guarda primeiro a ficha.');
    // Já está (ex.: o telemóvel voltou a enviar): não junta duas vezes.
    if (antes.some((l) => l.id === j.id)) return { estado: 200, corpo: { juntado: j.id, repetido: true }, declaracoes: [] };
    if (j.numero !== null && antes.some((l) => l.numero === j.numero)) return recusa(409, `O número ${j.numero} já está na ficha desta equipa.`);
    const suspenso = suspensos.has(j.id);
    if (suspenso && !d.confirmar_suspenso) {
      return recusa(409, 'Esse jogador está suspenso: só entra com "Marcar mesmo assim".', { suspensos: [j.id] });
    }
    return {
      estado: 201,
      corpo: { juntado: j.id },
      declaracoes: [inserir([{ id: j.id, numero: j.numero, suspenso, capitao: false, gr: false }])],
      registo: { acao: 'ficha/juntar', depois: { ...base, jogador: { id: j.id, numero: j.numero }, ...(suspenso ? { suspenso_confirmado: true } : {}) } },
    };
  }

  // Guardar a ficha inteira (substitui a da equipa).
  const invalida = validarFicha(d.jogadores, new Set(plantel.keys()), suspensos, new Set(d.confirmar_suspensos));
  if (invalida) return invalida;
  // Capitão e guarda-redes (da receção) ficam com quem continua na ficha.
  const papeis = new Map(papeisAntes.map((l) => [l.id, l]));
  const linhas = d.jogadores.map((l) => ({
    id: l.id,
    numero: l.numero,
    suspenso: suspensos.has(l.id),
    capitao: papeis.get(l.id)?.capitao === 1,
    gr: papeis.get(l.id)?.guarda_redes === 1,
  }));
  const confirmadosAgora = linhas.filter((l) => l.suspenso).map((l) => l.id);
  return {
    estado: 201,
    corpo: { guardada: linhas.length },
    declaracoes: [env.DB.prepare('DELETE FROM fichas WHERE jogo_id = ?1 AND equipa_id = ?2').bind(jogo.id, d.equipa_id), inserir(linhas)],
    registo: {
      acao: 'ficha/guardar',
      antes: antes.length ? { ...base, jogadores: antes } : undefined,
      depois: {
        ...base,
        jogadores: linhas.map(({ id: i, numero: n }) => ({ id: i, numero: n })),
        ...(confirmadosAgora.length ? { suspensos_confirmados: confirmadosAgora } : {}),
      },
    },
  };
}

export interface LinhaGravar {
  id: number;
  numero: number | null;
  suspenso: boolean;
  capitao: boolean;
  gr: boolean;
}
/** INSERT das linhas da ficha de uma equipa (mesa e receção). */
export function inserirFicha(env: Env, jogo: { id: number; teste: number }, equipaId: number, agora: string, email: string, linhas: LinhaGravar[]) {
  return env.DB.prepare(
    `INSERT INTO fichas (jogo_id, equipa_id, jogador_id, numero, suspenso_confirmado, capitao, guarda_redes, criado_em, criado_por, teste)
     SELECT ?1, ?2, json_extract(value, '$.id'), json_extract(value, '$.numero'), json_extract(value, '$.s'),
            json_extract(value, '$.c'), json_extract(value, '$.g'), ?3, ?4, ?5
     FROM json_each(?6)`,
  ).bind(
    jogo.id,
    equipaId,
    agora,
    email,
    jogo.teste,
    JSON.stringify(linhas.map((l) => ({ id: l.id, numero: l.numero, s: l.suspenso ? 1 : 0, c: l.capitao ? 1 : 0, g: l.gr ? 1 : 0 }))),
  );
}

/**
 * Validação comum da ficha inteira (mesa e receção): jogadores da equipa, sem repetidos, números
 * diferentes e suspensos só com confirmação. Devolve a recusa, ou null.
 */
export function validarFicha(
  jogadores: { id: number; numero: number | null }[],
  plantel: Set<number>,
  suspensos: Set<number>,
  confirmados: Set<number>,
): ResultadoEscrita | null {
  const ids = jogadores.map((l) => l.id);
  if (new Set(ids).size !== ids.length) return recusa(400, 'Há jogadores repetidos na ficha.');
  if (ids.some((x) => !plantel.has(x))) return recusa(400, 'Há jogadores que não são desta equipa.');
  const numeros = jogadores.map((l) => l.numero).filter((n): n is number => n !== null);
  const repetido = numeros.find((n, i) => numeros.indexOf(n) !== i);
  if (repetido !== undefined) return recusa(400, `O número ${repetido} está repetido na ficha.`);
  const porConfirmar = ids.filter((x) => suspensos.has(x) && !confirmados.has(x));
  if (porConfirmar.length) {
    return recusa(409, 'Há jogadores suspensos na ficha: só entram com "Marcar mesmo assim".', { suspensos: porConfirmar });
  }
  return null;
}

/**
 * Para os acontecimentos: com ficha da equipa neste jogo, o jogador tem de estar nela.
 * Devolve a mensagem de recusa, ou null se pode.
 */
export async function foraDaFicha(env: Env, jogoId: number, equipaId: number, jogadorId: number): Promise<string | null> {
  const r = await env.DB.prepare(
    `SELECT count(*) AS n, coalesce(sum(jogador_id = ?3), 0) AS esta FROM fichas WHERE jogo_id = ?1 AND equipa_id = ?2`,
  )
    .bind(jogoId, equipaId, jogadorId)
    .first<{ n: number; esta: number }>();
  if (!r || r.n === 0 || r.esta > 0) return null;
  return 'Esse jogador não está na ficha de jogo: junta-o com "Outro jogador do plantel".';
}
