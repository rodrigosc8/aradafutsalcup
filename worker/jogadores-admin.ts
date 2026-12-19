// Admin: nomes curtos dos jogadores (o que aparece no site público, na mesa e no bar). O nome
// completo só aparece aqui. Vazio = calculado (worker/nomes.ts).
//   GET  /api/admin/jogadores            admin: jogadores reais com o nome completo, o curto guardado e o calculado
//   POST /api/admin/jogadores/nome-curto admin: { id, nome_curto } (null ou "" = volta ao calculado)
import * as v from 'valibot';
import type { ResultadoEscrita } from './escrita';
import { nomesCurtosEquipa } from './nomes';
import type { Env } from './tipos';

export async function painelJogadores(env: Env) {
  const r = await env.DB.prepare(
    `SELECT j.id, j.equipa_id AS equipa, e.nome AS equipaNome, e.sigla, j.nome, j.nome_curto AS nomeCurto, j.numero
     FROM jogadores j JOIN equipas e ON e.id = j.equipa_id
     WHERE j.teste = 0 ORDER BY e.grupo, e.posicao_grupo, j.numero IS NULL, j.numero, j.nome`,
  ).all<{ id: number; equipa: number; nome: string; nomeCurto: string | null; [k: string]: unknown }>();
  const porEquipa = new Map<number, typeof r.results>();
  for (const j of r.results) porEquipa.set(j.equipa, [...(porEquipa.get(j.equipa) ?? []), j]);
  const calculado = new Map<number, ReturnType<typeof nomesCurtosEquipa>[number]>();
  for (const lista of porEquipa.values()) {
    const c = nomesCurtosEquipa(lista.map((j) => j.nome));
    lista.forEach((j, i) => calculado.set(j.id, c[i]));
  }
  return { jogadores: r.results.map((j) => ({ ...j, calculado: calculado.get(j.id)!.curto, colisao: calculado.get(j.id)!.colisao })) };
}

export const esquemaNomeCurto = v.strictObject({
  id: v.pipe(v.number(), v.integer(), v.minValue(1)),
  nome_curto: v.nullable(v.pipe(v.string(), v.trim(), v.maxLength(40), v.regex(/^[^<>\n\r\t]*$/, 'Nome com caracteres inválidos.'))),
});

export async function mudarNomeCurto(env: Env, d: v.InferOutput<typeof esquemaNomeCurto>): Promise<ResultadoEscrita> {
  const j = await env.DB.prepare('SELECT id, nome_curto, teste FROM jogadores WHERE id = ?1').bind(d.id).first<{ id: number; nome_curto: string | null; teste: number }>();
  if (!j) return { estado: 404, corpo: { erro: 'Esse jogador não existe.' }, declaracoes: [] };
  const novo = d.nome_curto ? d.nome_curto.replace(/\s+/g, ' ') : null;
  return {
    estado: 200,
    corpo: { id: j.id, nome_curto: novo },
    declaracoes: [env.DB.prepare('UPDATE jogadores SET nome_curto = ?1 WHERE id = ?2').bind(novo, j.id)],
    // Sem o nome completo no registo (só o id e o nome curto, que é público).
    registo: { acao: 'jogador/nome-curto', antes: { id: j.id, nome_curto: j.nome_curto }, depois: { id: j.id, nome_curto: novo } },
  };
}
