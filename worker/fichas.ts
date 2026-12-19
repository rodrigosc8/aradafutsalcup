// Ficha de jogo (migração 0011): quem vai a jogo em cada equipa e com que número.
//   POST /api/admin/ficha  mesa e admin
//     { jogo_id, equipa_id, jogadores: [{ id, numero }], confirmar_suspensos: [id] }  "Guardar ficha" (substitui a da equipa)
//     { jogo_id, equipa_id, juntar: { id, numero }, confirmar_suspenso }               "Outro jogador do plantel" (junta à ficha)
//     { jogo_id, equipa_id, apagar: true }                                              volta ao plantel inteiro
// Regras:
// - sem ficha, a mesa usa o plantel inteiro; com ficha, só os jogadores da ficha (o servidor recusa os outros);
// - suspenso (vermelho direto ou 2.º amarelo no jogo anterior da equipa) só entra com confirmação,
//   que fica na ficha (suspenso_confirmado) e na auditoria;
// - com o jogo terminado, só o administrador muda a ficha (como os acontecimentos).
// Na auditoria ficam só ids e números (nunca nomes).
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

/**
 * Suspensos num jogo: jogadores com vermelho (direto ou 2.º amarelo, não anulado) no jogo anterior da
 * mesma equipa (o último que começou antes deste).
 */
export async function suspensosDoJogo(env: Env, jogo: { id: number; inicio: string; casa: number | null; fora: number | null }): Promise<number[]> {
  const r = await env.DB.prepare(
    `SELECT DISTINCT e.jogador_id AS jogador FROM eventos e
     WHERE e.tipo = 'vermelho' AND e.jogador_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id)
       AND e.jogo_id IN (
         SELECT (SELECT p.id FROM jogos p
                 WHERE (p.casa_id = t.equipa OR p.fora_id = t.equipa) AND p.inicio < ?2 AND p.id <> ?1
                 ORDER BY p.inicio DESC LIMIT 1)
         FROM (SELECT ?3 AS equipa UNION ALL SELECT ?4) t)`,
  )
    .bind(jogo.id, jogo.inicio, jogo.casa ?? -1, jogo.fora ?? -1)
    .all<{ jogador: number }>();
  return r.results.map((s) => s.jogador);
}

/** As fichas de um jogo (as duas equipas), pela ordem do número. */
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
    env.DB.prepare('SELECT jogador_id AS id, numero FROM fichas WHERE jogo_id = ?1 AND equipa_id = ?2 ORDER BY numero IS NULL, numero, jogador_id').bind(
      jogo.id,
      d.equipa_id,
    ),
  ]);
  const plantel = new Map((plantelR.results as { id: number; numero: number | null }[]).map((p) => [p.id, p.numero]));
  const antes = fichaR.results as { id: number; numero: number | null }[];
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
  const inserir = (linhas: { id: number; numero: number | null; suspenso: boolean }[]) =>
    env.DB.prepare(
      `INSERT INTO fichas (jogo_id, equipa_id, jogador_id, numero, suspenso_confirmado, criado_em, criado_por, teste)
       SELECT ?1, ?2, json_extract(value, '$.id'), json_extract(value, '$.numero'), json_extract(value, '$.suspenso'), ?3, ?4, ?5
       FROM json_each(?6)`,
    ).bind(jogo.id, d.equipa_id, agora, u.email, jogo.teste, JSON.stringify(linhas.map((l) => ({ ...l, suspenso: l.suspenso ? 1 : 0 }))));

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
      declaracoes: [inserir([{ id: j.id, numero: j.numero, suspenso }])],
      registo: { acao: 'ficha/juntar', depois: { ...base, jogador: { id: j.id, numero: j.numero }, ...(suspenso ? { suspenso_confirmado: true } : {}) } },
    };
  }

  // Guardar a ficha inteira (substitui a da equipa).
  const ids = d.jogadores.map((l) => l.id);
  if (new Set(ids).size !== ids.length) return recusa(400, 'Há jogadores repetidos na ficha.');
  if (ids.some((x) => !plantel.has(x))) return recusa(400, 'Há jogadores que não são desta equipa.');
  const numeros = d.jogadores.map((l) => l.numero).filter((n): n is number => n !== null);
  const repetido = numeros.find((n, i) => numeros.indexOf(n) !== i);
  if (repetido !== undefined) return recusa(400, `O número ${repetido} está repetido na ficha.`);
  const confirmados = new Set(d.confirmar_suspensos);
  const porConfirmar = ids.filter((x) => suspensos.has(x) && !confirmados.has(x));
  if (porConfirmar.length) {
    return recusa(409, 'Há jogadores suspensos na ficha: só entram com "Marcar mesmo assim".', { suspensos: porConfirmar });
  }
  const linhas = d.jogadores.map((l) => ({ id: l.id, numero: l.numero, suspenso: suspensos.has(l.id) }));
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
