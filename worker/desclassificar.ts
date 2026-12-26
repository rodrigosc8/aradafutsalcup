// Equipa desclassificada pela organização (migração 0017). Só o admin; reversível; com auditoria.
//   GET  /api/admin/equipas-desclassificar                    equipas reais: id, nome, sigla, grupo, desclassificada
//   POST /api/admin/desclassificar { equipa_id, desclassificada }
// Os jogos dos grupos da equipa ficam anulados sem mudar nenhuma linha (a leitura pública deixa-os de
// fora, torneio.ts); a seguir, os lugares das eliminatórias são recalculados (MUDAM_LUGARES).
import * as v from 'valibot';
import type { ResultadoEscrita } from './escrita';
import type { Env, Utilizador } from './tipos';

const id = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2 ** 31));
export const esquemaDesclassificar = v.strictObject({ equipa_id: id, desclassificada: v.boolean() });

export async function listaDesclassificar(env: Env) {
  const r = await env.DB.prepare(
    `SELECT e.id, e.nome, e.sigla, e.grupo, e.desclassificada,
            (SELECT count(*) FROM jogos j WHERE j.fase = 'grupos' AND j.teste = 0 AND (j.casa_id = e.id OR j.fora_id = e.id)) AS jogos
     FROM equipas e WHERE e.teste = 0`,
  ).all<{ id: number; nome: string; sigla: string; grupo: string | null; desclassificada: number; jogos: number }>();
  return { equipas: r.results.map((e) => ({ ...e, desclassificada: e.desclassificada === 1 })).sort((a, b) => (a.grupo ?? '').localeCompare(b.grupo ?? '') || a.nome.localeCompare(b.nome, 'pt')) };
}

export async function desclassificar(env: Env, _u: Utilizador, d: v.InferOutput<typeof esquemaDesclassificar>): Promise<ResultadoEscrita> {
  const e = await env.DB.prepare('SELECT id, nome, desclassificada FROM equipas WHERE id = ?1 AND teste = 0').bind(d.equipa_id).first<{ id: number; nome: string; desclassificada: number }>();
  if (!e) return { estado: 404, corpo: { erro: 'Essa equipa não existe.' }, declaracoes: [] };
  const valor = d.desclassificada ? 1 : 0;
  if (e.desclassificada === valor) return { estado: 200, corpo: { equipa: e.id, desclassificada: d.desclassificada, mudou: false }, declaracoes: [] };
  return {
    estado: 200,
    corpo: { equipa: e.id, desclassificada: d.desclassificada, mudou: true },
    declaracoes: [env.DB.prepare('UPDATE equipas SET desclassificada = ?2 WHERE id = ?1').bind(e.id, valor)],
    registo: {
      acao: d.desclassificada ? 'equipa/desclassificar' : 'equipa/reverter-desclassificacao',
      antes: { equipa: e.id, desclassificada: e.desclassificada === 1 },
      depois: { equipa: e.id, desclassificada: d.desclassificada },
    },
  };
}
