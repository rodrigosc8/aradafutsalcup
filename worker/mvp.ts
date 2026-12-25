// MVP do jogo (migração 0015).
//   POST /api/admin/mvp  mesa e admin
//     { jogo_id, jogador_id }        define ou troca o MVP
//     { jogo_id, jogador_id: null }  tira o MVP
// Regras:
// - só com o jogo terminado;
// - o MVP tem de estar na ficha de jogo de uma das duas equipas (um MVP que saia da ficha deixa de
//   contar em todo o lado: `mvpNaFicha`);
// - quem definiu e quando ficam no jogo (mvp_por, mvp_em) e a mudança na auditoria (só ids, nunca nomes).
// Público: só nas eliminatórias. O filtro está na leitura pública (worker/torneio.ts), nunca só no site.
import * as v from 'valibot';
import type { ResultadoEscrita } from './escrita';
import { agoraIso } from './respostas';
import type { Env, Utilizador } from './tipos';

const id = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2 ** 31));
export const esquemaMvp = v.strictObject({ jogo_id: id, jogador_id: v.nullable(id) });
export type DadosMvp = v.InferOutput<typeof esquemaMvp>;

/** O MVP só conta se o jogador estiver na ficha do jogo (de qualquer das equipas). */
export const mvpNaFicha = (mvp: number | null | undefined, fichas: { jogador: number }[]): number | null =>
  mvp != null && fichas.some((f) => f.jogador === mvp) ? mvp : null;

const recusa = (estado: number, mensagem: string): ResultadoEscrita => ({ estado, corpo: { erro: mensagem }, declaracoes: [] });

export async function mudarMvp(env: Env, u: Utilizador, d: DadosMvp): Promise<ResultadoEscrita> {
  const [jr, fr] = await env.DB.batch([
    env.DB.prepare('SELECT id, estado, mvp_id AS mvp FROM jogos WHERE id = ?1').bind(d.jogo_id),
    env.DB.prepare('SELECT jogador_id AS jogador FROM fichas WHERE jogo_id = ?1').bind(d.jogo_id),
  ]);
  const jogo = (jr.results as { id: number; estado: string; mvp: number | null }[])[0];
  if (!jogo) return recusa(404, 'Esse jogo não existe.');
  if (jogo.estado !== 'terminado') return recusa(409, 'O MVP só se escolhe depois de o jogo terminar.');
  const fichas = fr.results as { jogador: number }[];
  const antes = mvpNaFicha(jogo.mvp, fichas);

  if (d.jogador_id === null) {
    if (jogo.mvp === null) return { estado: 200, corpo: { mvp: null, mudou: false }, declaracoes: [] };
    return {
      estado: 200,
      corpo: { mvp: null, mudou: true },
      declaracoes: [env.DB.prepare('UPDATE jogos SET mvp_id = NULL, mvp_por = ?2, mvp_em = ?3 WHERE id = ?1').bind(jogo.id, u.email, agoraIso())],
      registo: { acao: 'mvp/tirar', antes: { jogo_id: jogo.id, jogador: jogo.mvp } },
    };
  }

  if (!fichas.some((f) => f.jogador === d.jogador_id)) return recusa(400, 'Esse jogador não está na ficha de jogo de nenhuma das equipas.');
  // Já é o MVP (ex.: o telemóvel voltou a enviar): nada muda.
  if (antes === d.jogador_id) return { estado: 200, corpo: { mvp: d.jogador_id, mudou: false }, declaracoes: [] };
  return {
    estado: 200,
    corpo: { mvp: d.jogador_id, mudou: true },
    declaracoes: [env.DB.prepare('UPDATE jogos SET mvp_id = ?2, mvp_por = ?3, mvp_em = ?4 WHERE id = ?1').bind(jogo.id, d.jogador_id, u.email, agoraIso())],
    registo: {
      acao: jogo.mvp === null ? 'mvp/definir' : 'mvp/trocar',
      ...(jogo.mvp === null ? {} : { antes: { jogo_id: jogo.id, jogador: jogo.mvp } }),
      depois: { jogo_id: jogo.id, jogador: d.jogador_id },
    },
  };
}
