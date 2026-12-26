// Receção (check-in) das equipas (migração 0013).
//   GET  /api/admin/rececao[?dia=AAAA-MM-DD]  receção, mesa e admin: jogos do dia (por omissão, hoje ou o
//                                              próximo dia com jogos), com o check-in de cada equipa
//   GET  /api/admin/rececao?jogo=ID           o jogo: plantéis (nome curto), ficha, dados da receção, suspensos
//   POST /api/admin/rececao                   receção, mesa e admin
//     { jogo_id, equipa_id, checkin: true, quando? }   "Fazer check-in": a hora fica a primeira (repetir não muda)
//     { jogo_id, equipa_id, jogadores: [{ id, numero, capitao, gr }], treinador, delegado, extras,
//       confirmar_suspensos? }                         "Guardar": a ficha de jogo (a mesma da mesa) e o resto
// Regras:
// - até 12 jogadores (regulamento, art. 5), no máximo um capitão; números diferentes; suspensos só
//   com confirmação (como na mesa);
// - com o jogo terminado, só o administrador muda;
// - treinador, delegado, pessoas extra e hora do check-in só no admin e no boletim (nunca no site
//   público); na auditoria ficam só ids, números e se há treinador/delegado (nunca os nomes).
import * as v from 'valibot';
import { declaracaoAuditoria, type ResultadoEscrita } from './escrita';
import { inserirFicha, lerFichasCompletas, suspensoesDoJogo, suspensosDoJogo, validarFicha } from './fichas';
import { comNomesCurtos } from './nomes';
import { agoraIso } from './respostas';
import type { Env, Utilizador } from './tipos';

/** Máximo de jogadores que vão a jogo (regulamento, art. 5). */
export const MAX_JOGADORES = 12;
export const MAX_EXTRAS = 20;
export const MAX_NOME = 80;
/** Tolerância para o início dos jogos (regulamento, art. 8). */
export const TOLERANCIA_MIN = 10;
/** Hora do check-in vinda do telemóvel (fila sem rede): aceita até 6 h para trás. */
const ATRASO_MAX_MS = 6 * 3600_000;

const id = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2 ** 31));
/** Nome opcional: sem espaços à volta, sem caracteres de controlo; vazio = sem nome. */
const nome = v.pipe(
  v.nullable(v.string()),
  v.transform((t) => (t === null ? null : t.trim().replace(/\s+/g, ' ') || null)),
  v.nullable(
    v.pipe(
      v.string(),
      v.maxLength(MAX_NOME, `No máximo ${MAX_NOME} caracteres.`),
      v.regex(/^[^\p{Cc}\p{Cf}<>]*$/u, 'O nome tem caracteres que não são aceites.'),
    ),
  ),
);
const linha = v.strictObject({
  id,
  numero: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(99))),
  capitao: v.boolean(),
  gr: v.boolean(),
});

export const esquemaRececao = v.union([
  v.strictObject({ jogo_id: id, equipa_id: id, checkin: v.literal(true), quando: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))) }),
  v.strictObject({
    jogo_id: id,
    equipa_id: id,
    jogadores: v.pipe(
      v.array(linha),
      v.minLength(1, 'Escolhe pelo menos um jogador.'),
      v.maxLength(MAX_JOGADORES, `No máximo ${MAX_JOGADORES} jogadores vão a jogo.`),
    ),
    treinador: nome,
    delegado: nome,
    extras: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_EXTRAS, `No máximo ${MAX_EXTRAS} pessoas extra.`)),
    confirmar_suspensos: v.optional(v.pipe(v.array(id), v.maxLength(MAX_JOGADORES)), []),
    /** Jogadores fora desta ficha que perdem o número no plantel (a receção confirmou "Continuar"). */
    confirmar_numeros: v.optional(v.pipe(v.array(id), v.maxLength(30)), []),
  }),
]);
export type DadosRececao = v.InferOutput<typeof esquemaRececao>;

export interface LinhaRececao {
  equipa: number;
  checkin: string | null;
  treinador: string | null;
  delegado: string | null;
  extras: number;
}
export async function lerRececao(env: Env, jogoId: number): Promise<LinhaRececao[]> {
  const r = await env.DB.prepare(
    'SELECT equipa_id AS equipa, checkin_em AS checkin, treinador, delegado, extras FROM rececao WHERE jogo_id = ?1 ORDER BY equipa_id',
  )
    .bind(jogoId)
    .all<LinhaRececao>();
  return r.results;
}

const diaLisboa = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' });
/** "AAAA-MM-DD" do jogo, em Lisboa ("AAAA-MM-DD" sem hora fica igual). */
export const diaDoJogo = (inicio: string) => (inicio.length === 10 ? inicio : diaLisboa.format(new Date(inicio)));

/** Jogos de um dia, com o check-in de cada equipa (e o número de jogadores na ficha). */
export async function listaRececao(env: Env, pedido: string | null, agora = Date.now()) {
  const r = await env.DB.prepare(
    `SELECT j.id, j.ref, j.fase, j.grupo, j.inicio, j.estado, j.teste, j.casa_id AS casa, j.fora_id AS fora,
            j.casa_origem AS casaOrigem, j.fora_origem AS foraOrigem,
            c.nome AS casaNome, c.sigla AS casaSigla, c.slug AS casaSlug,
            f.nome AS foraNome, f.sigla AS foraSigla, f.slug AS foraSlug,
            (SELECT checkin_em FROM rececao WHERE jogo_id = j.id AND equipa_id = j.casa_id) AS casaCheckin,
            (SELECT checkin_em FROM rececao WHERE jogo_id = j.id AND equipa_id = j.fora_id) AS foraCheckin,
            (SELECT count(*) FROM fichas WHERE jogo_id = j.id AND equipa_id = j.casa_id) AS casaFicha,
            (SELECT count(*) FROM fichas WHERE jogo_id = j.id AND equipa_id = j.fora_id) AS foraFicha
     FROM jogos j LEFT JOIN equipas c ON c.id = j.casa_id LEFT JOIN equipas f ON f.id = j.fora_id
     ORDER BY j.teste DESC, j.inicio, j.id`,
  ).all<{ inicio: string; teste: number; [k: string]: unknown }>();
  const reais = r.results.filter((j) => !j.teste);
  const dias = [...new Set(reais.map((j) => diaDoJogo(j.inicio)))].sort();
  const hoje = diaLisboa.format(new Date(agora));
  const dia = pedido && dias.includes(pedido) ? pedido : (dias.find((d) => d >= hoje) ?? dias.at(-1) ?? hoje);
  return {
    agora,
    toleranciaMin: TOLERANCIA_MIN,
    dia,
    dias,
    // Os jogos a fingir (dados de teste) aparecem sempre, marcados.
    jogos: r.results.filter((j) => j.teste || diaDoJogo(j.inicio) === dia),
  };
}

/** Um jogo para a receção: equipas, plantéis (nome curto), ficha completa, receção e suspensos. */
export async function jogoRececao(env: Env, id: number) {
  const jogo = await env.DB.prepare(
    `SELECT id, ref, fase, grupo, inicio, estado, teste, casa_id AS casa, fora_id AS fora,
            casa_origem AS casaOrigem, fora_origem AS foraOrigem
     FROM jogos WHERE id = ?1`,
  )
    .bind(id)
    .first<{ id: number; inicio: string; casa: number | null; fora: number | null; [k: string]: unknown }>();
  if (!jogo) return null;
  const ids = [jogo.casa ?? -1, jogo.fora ?? -1];
  const [eq, jg] = await env.DB.batch([
    env.DB.prepare('SELECT id, nome, slug, sigla, cor FROM equipas WHERE id IN (?1, ?2)').bind(...ids),
    env.DB.prepare(
      'SELECT id, equipa_id AS equipa, nome, nome_curto, numero, posicao FROM jogadores WHERE equipa_id IN (?1, ?2) ORDER BY numero IS NULL, numero, nome',
    ).bind(...ids),
  ]);
  const jogadores = comNomesCurtos(
    jg.results as { id: number; equipa: number; nome: string; nome_curto: string | null; numero: number | null; posicao: string | null }[],
  );
  return {
    agora: Date.now(),
    toleranciaMin: TOLERANCIA_MIN,
    jogo,
    equipas: eq.results,
    jogadores,
    fichas: await lerFichasCompletas(env, jogo.id),
    rececao: await lerRececao(env, jogo.id),
    // Suspensos neste jogo (art. 8), com o jogo da expulsão para o aviso.
    ...(await (async () => {
      const s = await suspensoesDoJogo(env, { id: jogo.id, casa: jogo.casa, fora: jogo.fora });
      return { suspensos: [...new Set(s.map((x) => x.jogador))], suspensoes: s };
    })()),
  };
}

const recusa = (estado: number, erro: string): ResultadoEscrita => ({ estado, corpo: { erro }, declaracoes: [] });

export async function mudarRececao(env: Env, u: Utilizador, d: DadosRececao): Promise<ResultadoEscrita> {
  const jogo = await env.DB.prepare('SELECT id, inicio, casa_id AS casa, fora_id AS fora, estado, teste FROM jogos WHERE id = ?1')
    .bind(d.jogo_id)
    .first<{ id: number; inicio: string; casa: number | null; fora: number | null; estado: string; teste: number }>();
  if (!jogo) return recusa(404, 'Esse jogo não existe.');
  if (jogo.casa === null || jogo.fora === null) return recusa(409, 'As equipas deste jogo ainda não estão definidas.');
  if (d.equipa_id !== jogo.casa && d.equipa_id !== jogo.fora) return recusa(400, 'Essa equipa não joga neste jogo.');
  if (jogo.estado === 'terminado' && u.perfil !== 'admin') return recusa(409, 'O jogo já terminou: pede a correção ao administrador.');

  const agora = agoraIso();
  const antes = await env.DB.prepare('SELECT checkin_em, treinador, delegado, extras FROM rececao WHERE jogo_id = ?1 AND equipa_id = ?2')
    .bind(jogo.id, d.equipa_id)
    .first<{ checkin_em: string | null; treinador: string | null; delegado: string | null; extras: number }>();
  const base = { jogo_id: jogo.id, equipa_id: d.equipa_id };

  if ('checkin' in d) {
    // Já feito (outro telemóvel, ou a fila voltou a enviar): fica a primeira hora.
    if (antes?.checkin_em) return { estado: 200, corpo: { checkin: antes.checkin_em, repetido: true }, declaracoes: [] };
    const servidor = Date.now();
    const quando = d.quando !== undefined && d.quando <= servidor && d.quando >= servidor - ATRASO_MAX_MS ? d.quando : servidor;
    const checkin = new Date(quando).toISOString();
    return {
      estado: 201,
      corpo: { checkin },
      declaracoes: [
        env.DB.prepare(
          `INSERT INTO rececao (jogo_id, equipa_id, checkin_em, atualizado_em, atualizado_por, teste) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
           ON CONFLICT (jogo_id, equipa_id) DO UPDATE SET checkin_em = coalesce(rececao.checkin_em, excluded.checkin_em),
             atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por`,
        ).bind(jogo.id, d.equipa_id, checkin, agora, u.email, jogo.teste),
      ],
      registo: { acao: 'rececao/checkin', depois: { ...base, checkin } },
    };
  }

  if (d.jogadores.filter((l) => l.capitao).length > 1) return recusa(400, 'Só pode haver um capitão por equipa.');
  const [plantelR, fichaR] = await env.DB.batch([
    env.DB.prepare('SELECT id, numero FROM jogadores WHERE equipa_id = ?1').bind(d.equipa_id),
    env.DB.prepare('SELECT jogador_id AS id, numero, capitao, guarda_redes AS gr FROM fichas WHERE jogo_id = ?1 AND equipa_id = ?2 ORDER BY numero IS NULL, numero, jogador_id').bind(
      jogo.id,
      d.equipa_id,
    ),
  ]);
  const plantelLinhas = plantelR.results as { id: number; numero: number | null }[];
  const plantel = new Set(plantelLinhas.map((p) => p.id));
  const suspensos = new Set(await suspensosDoJogo(env, jogo));
  const invalida = validarFicha(d.jogadores, plantel, suspensos, new Set(d.confirmar_suspensos));
  if (invalida) return invalida;

  const linhas = d.jogadores.map((l) => ({ id: l.id, numero: l.numero, suspenso: suspensos.has(l.id), capitao: l.capitao, gr: l.gr }));
  const papeis = (ls: { id: number; numero: number | null; capitao: boolean | number; gr: boolean | number }[]) =>
    ls.map((l) => ({ id: l.id, numero: l.numero, ...(l.capitao ? { capitao: true } : {}), ...(l.gr ? { gr: true } : {}) }));
  const fichaAntes = fichaR.results as { id: number; numero: number | null; capitao: number; gr: number }[];
  const resumo = (r: { treinador: string | null; delegado: string | null; extras: number } | null) =>
    r ? { treinador: r.treinador !== null, delegado: r.delegado !== null, extras: r.extras } : undefined;
  const confirmados = linhas.filter((l) => l.suspenso).map((l) => l.id);

  // O número da ficha passa a ser o do plantel (jogos seguintes e site). Quem tem esse número no plantel
  // e não fica nesta ficha com outro perde-o, mas só se a receção o confirmou (senão, 409 e nada muda).
  const novo = new Map(d.jogadores.filter((l) => l.numero !== null).map((l) => [l.id, l.numero as number]));
  const usados = new Set(novo.values());
  const numeros = plantelLinhas
    .map((p) => ({ id: p.id, antes: p.numero, depois: novo.has(p.id) ? novo.get(p.id)! : p.numero !== null && usados.has(p.numero) ? null : p.numero }))
    .filter((m) => m.antes !== m.depois)
    .sort((a, b) => a.id - b.id);
  const perdem = numeros.filter((m) => m.depois === null);
  const confirmadosNumeros = new Set(d.confirmar_numeros);
  const porConfirmar = perdem.filter((m) => !confirmadosNumeros.has(m.id));
  if (porConfirmar.length) {
    return {
      estado: 409,
      corpo: {
        erro: `${porConfirmar.map((m) => `O n.º ${m.antes}`).join(', ')} já ${porConfirmar.length === 1 ? 'é' : 'são'} de outro jogador no plantel: confirma para ele ficar sem número.`,
        conflitos: porConfirmar.map((m) => ({ id: m.id, numero: m.antes })),
      },
      declaracoes: [],
    };
  }
  const declaracoesNumeros = numeros.length
    ? [
        env.DB.prepare(
          `UPDATE jogadores SET numero = json_extract(m.value, '$.depois')
           FROM json_each(?1) AS m WHERE jogadores.id = json_extract(m.value, '$.id') AND jogadores.equipa_id = ?2`,
        ).bind(JSON.stringify(numeros), d.equipa_id),
        declaracaoAuditoria(env, u.email, {
          acao: 'jogadores/numero',
          antes: { ...base, numeros: numeros.map((m) => ({ id: m.id, numero: m.antes })) },
          depois: { ...base, numeros: numeros.map((m) => ({ id: m.id, numero: m.depois })) },
        }),
      ]
    : [];
  return {
    estado: 201,
    corpo: { guardada: linhas.length },
    declaracoes: [
      env.DB.prepare('DELETE FROM fichas WHERE jogo_id = ?1 AND equipa_id = ?2').bind(jogo.id, d.equipa_id),
      inserirFicha(env, jogo, d.equipa_id, agora, u.email, linhas),
      env.DB.prepare(
        `INSERT INTO rececao (jogo_id, equipa_id, treinador, delegado, extras, atualizado_em, atualizado_por, teste)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT (jogo_id, equipa_id) DO UPDATE SET treinador = excluded.treinador, delegado = excluded.delegado,
           extras = excluded.extras, atualizado_em = excluded.atualizado_em, atualizado_por = excluded.atualizado_por`,
      ).bind(jogo.id, d.equipa_id, d.treinador, d.delegado, d.extras, agora, u.email, jogo.teste),
      ...declaracoesNumeros,
    ],
    registo: {
      acao: 'rececao/guardar',
      antes: fichaAntes.length || antes ? { ...base, jogadores: papeis(fichaAntes), ...resumo(antes) } : undefined,
      depois: {
        ...base,
        jogadores: papeis(linhas),
        ...resumo({ treinador: d.treinador, delegado: d.delegado, extras: d.extras }),
        ...(confirmados.length ? { suspensos_confirmados: confirmados } : {}),
      },
    },
  };
}
