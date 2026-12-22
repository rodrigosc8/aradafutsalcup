// Taça do Bar — registo do dia (só o administrador). Já não há conta do bar: no fim do dia, o
// administrador escreve quantas bebidas cada equipa somou e carrega em "Somar ao total".
//   POST /api/admin/cervejas/dia  { lote, linhas: [{ equipa_id, quantidade 0–1000 }] }  soma ao total
//   POST /api/admin/cervejas/dia  { anula_lote }                                         anula esse registo
// Cada equipa com quantidade > 0 fica numa linha normal de "cervejas" (só acrescentar), com a chave
// "dia-<lote>-<equipa>"; anular acrescenta as linhas negativas (anula_id), como no ecrã do bar.
// O mesmo lote outra vez (resposta perdida) não soma duas vezes; e há a Idempotency-Key de sempre.
import * as v from 'valibot';
import type { ResultadoEscrita } from './escrita';
import { agoraIso } from './respostas';
import type { Env, Utilizador } from './tipos';

export const MAX_DIA = 1000;
const id = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2 ** 31));
const lote = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_]{16,40}$/));

export const esquemaDia = v.union([
  v.strictObject({
    lote,
    linhas: v.pipe(
      v.array(v.strictObject({ equipa_id: id, quantidade: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_DIA)) })),
      v.minLength(1),
      v.maxLength(64),
    ),
  }),
  v.strictObject({ anula_lote: lote }),
]);

const recusa = (estado: number, mensagem: string): ResultadoEscrita => ({ estado, corpo: { erro: mensagem }, declaracoes: [] });
const prefixo = (l: string) => `dia-${l}-`;

export async function registarDia(env: Env, u: Utilizador, d: v.InferOutput<typeof esquemaDia>): Promise<ResultadoEscrita> {
  const agora = agoraIso();
  if ('anula_lote' in d) {
    const r = await env.DB.prepare(
      `SELECT c.id, c.equipa_id, c.quantidade, c.teste, EXISTS (SELECT 1 FROM cervejas a WHERE a.anula_id = c.id) AS anulado
       FROM cervejas c WHERE c.chave >= ?1 AND c.chave < ?2`,
    )
      .bind(prefixo(d.anula_lote), `${prefixo(d.anula_lote)}~`)
      .all<{ id: number; equipa_id: number; quantidade: number; teste: number; anulado: number }>();
    if (!r.results.length) return recusa(404, 'Esse registo do dia não existe.');
    const vivos = r.results.filter((x) => !x.anulado);
    if (!vivos.length) return recusa(409, 'Esse registo do dia já foi anulado.');
    return {
      estado: 201,
      corpo: { anulado: d.anula_lote, linhas: vivos.length },
      declaracoes: vivos.map((x) =>
        env.DB.prepare('INSERT INTO cervejas (equipa_id, quantidade, criado_em, criado_por, anula_id, teste) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(
          x.equipa_id,
          -x.quantidade,
          agora,
          u.email,
          x.id,
          x.teste,
        ),
      ),
      registo: { acao: 'cerveja/dia/anular', antes: { lote: d.anula_lote, linhas: vivos.map((x) => ({ equipa_id: x.equipa_id, quantidade: x.quantidade })) } },
    };
  }
  const linhas = d.linhas.filter((l) => l.quantidade > 0);
  if (!linhas.length) return recusa(400, 'Escreve pelo menos uma quantidade maior que 0.');
  if (new Set(linhas.map((l) => l.equipa_id)).size !== linhas.length) return recusa(400, 'Cada equipa só pode aparecer uma vez.');
  const ja = await env.DB.prepare('SELECT 1 FROM cervejas WHERE chave >= ?1 AND chave < ?2 LIMIT 1')
    .bind(prefixo(d.lote), `${prefixo(d.lote)}~`)
    .first();
  if (ja) return { estado: 200, corpo: { registado: true, lote: d.lote, repetido: true }, declaracoes: [] };
  // Só equipas reais (as de teste não entram no registo do dia).
  const ids = linhas.map((l) => l.equipa_id);
  const eq = await env.DB.prepare(`SELECT id FROM equipas WHERE teste = 0 AND id IN (${ids.map((_, i) => `?${i + 1}`).join(', ')})`)
    .bind(...ids)
    .all<{ id: number }>();
  if (eq.results.length !== ids.length) return recusa(404, 'Uma das equipas não existe.');
  return {
    estado: 201,
    corpo: { registado: true, lote: d.lote, linhas: linhas.length, total: linhas.reduce((s, l) => s + l.quantidade, 0) },
    declaracoes: linhas.map((l) =>
      env.DB.prepare('INSERT INTO cervejas (equipa_id, quantidade, criado_em, criado_por, teste, chave) VALUES (?1, ?2, ?3, ?4, 0, ?5)').bind(
        l.equipa_id,
        l.quantidade,
        agora,
        u.email,
        `${prefixo(d.lote)}${l.equipa_id}`,
      ),
    ),
    registo: { acao: 'cerveja/dia', depois: { lote: d.lote, linhas } },
  };
}

/** Registos do dia (os mais recentes primeiro), com o que somou a cada equipa e se foi anulado. */
export async function lotesDoDia(env: Env) {
  const r = await env.DB.prepare(
    `SELECT c.chave, c.equipa_id AS equipa, c.quantidade, c.criado_em AS quando, c.criado_por AS quem,
            EXISTS (SELECT 1 FROM cervejas a WHERE a.anula_id = c.id) AS anulado
     FROM cervejas c WHERE c.chave >= 'dia-' AND c.chave < 'dia.'`,
  ).all<{ chave: string; equipa: number; quantidade: number; quando: string; quem: string; anulado: number }>();
  const lotes = new Map<string, { lote: string; quando: string; anulado: boolean; linhas: { equipa: number; quantidade: number }[] }>();
  for (const x of r.results) {
    const l = x.chave.slice(4, x.chave.lastIndexOf('-'));
    const o = lotes.get(l) ?? { lote: l, quando: x.quando, anulado: x.anulado === 1, linhas: [] };
    o.linhas.push({ equipa: x.equipa, quantidade: x.quantidade });
    lotes.set(l, o);
  }
  return [...lotes.values()].sort((a, b) => b.quando.localeCompare(a.quando)).slice(0, 10);
}
