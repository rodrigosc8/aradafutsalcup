// Página de um jogador (/jogadores/<id>, sem o nome no endereço) e os seus dados públicos
// (GET /api/jogador/<id>). Só o que já é público noutras páginas: nome curto, número, equipa, posição,
// as fichas de jogo em que esteve (com o número desse jogo) e os seus golos e cartões, com minutos.
// Nunca o nome completo, documentos nem dados da receção. Jogadores de teste: só na pré-visualização.
import { suspensosDoJogo } from './fichas';
import type { DadosTorneio } from './torneio';
import type { Env } from './tipos';
import type { AcontecimentoJogador, DadosJogador } from './jogador-dados';

export { enderecoJogador, RE_ID_JOGADOR, totaisJogador, type DadosJogador } from './jogador-dados';

/** Os dados públicos do jogador, ou null se não for público (não existe, ou é de teste fora da pré-visualização). */
export async function lerJogador(env: Env, dados: DadosTorneio, id: number): Promise<DadosJogador | null> {
  const p = dados.jogadores.find((j) => j.id === id);
  if (!p) return null;
  const visiveis = new Set(dados.jogos.map((j) => j.id));
  const [pos, fi, ev, fe] = await env.DB.batch([
    env.DB.prepare('SELECT posicao FROM jogadores WHERE id = ?1').bind(id),
    env.DB.prepare('SELECT jogo_id AS jogo, numero FROM fichas WHERE jogador_id = ?1').bind(id),
    env.DB.prepare(
      `SELECT e.jogo_id AS jogo, e.tipo, e.minuto, e.segundo_amarelo AS s FROM eventos e
       WHERE e.jogador_id = ?1 AND e.tipo IN ('golo', 'amarelo', 'vermelho')
         AND NOT EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id)
       ORDER BY e.jogo_id, e.minuto IS NULL, e.minuto, e.id`,
    ).bind(id),
    env.DB.prepare('SELECT DISTINCT jogo_id AS jogo FROM fichas WHERE equipa_id = ?1').bind(p.equipa),
  ]);
  const inicio = new Map(dados.jogos.map((j) => [j.id, j.inicio]));
  const fichas: DadosJogador['jogos'] = (fi.results as { jogo: number; numero: number | null }[]).filter((f) => visiveis.has(f.jogo));
  const naFicha = new Set(fichas.map((f) => f.jogo));
  // Jogos sem ficha (antes do check-in) em que teve golo ou cartão também contam.
  const semFicha = [...new Set((ev.results as { jogo: number }[]).map((e) => e.jogo))]
    .filter((j) => visiveis.has(j) && !naFicha.has(j))
    .map((jogo) => ({ jogo, numero: null, semFicha: true as const }));
  const jogos = [...fichas, ...semFicha]
    .sort((a, b) => (inicio.get(a.jogo) ?? '').localeCompare(inicio.get(b.jogo) ?? '') || a.jogo - b.jogo);
  const acontecimentos = (ev.results as { jogo: number; tipo: AcontecimentoJogador['tipo']; minuto: number | null; s: number }[])
    .filter((e) => visiveis.has(e.jogo))
    .map(({ s, ...e }) => (s ? { ...e, segundoAmarelo: true as const } : e));
  const fichasEquipa = (fe.results as { jogo: number }[]).filter((f) => visiveis.has(f.jogo)).length;
  // Próximo jogo da equipa por jogar: está suspenso nele?
  const proximo = dados.jogos.find((j) => j.estado === 'agendado' && (j.casa === p.equipa || j.fora === p.equipa));
  const suspensoProximo = proximo ? (await suspensosDoJogo(env, proximo)).includes(id) : false;
  return {
    jogador: id,
    posicao: (pos.results[0] as { posicao: string | null } | undefined)?.posicao ?? null,
    suspensoProximo,
    fichasEquipa,
    jogos,
    acontecimentos,
  };
}
