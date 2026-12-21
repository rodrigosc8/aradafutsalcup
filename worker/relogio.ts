// Relógio do jogo (mesa): o tempo vive no servidor (jogos.relogio, JSON), por isso o site mostra o
// mesmo minuto em todos os telemóveis. O tempo de jogo é contínuo entre partes (1.ª parte de 0 a N,
// 2.ª parte continua de N), e pausa nas paragens do cronómetro e no intervalo.
//
//   comecar        agendado -> 1.ª parte, a contar
//   pausar         a contar -> parado (mesma parte)
//   retomar        parado   -> a contar (1.ª, 2.ª parte ou prolongamento)
//   intervalo      1.ª parte -> intervalo (parado)
//   segunda        intervalo -> 2.ª parte, a contar
//   prolongamento  2.ª parte -> prolongamento, a contar (só eliminatórias com prolongamento: a final)
//   penaltis       2.ª parte (penáltis diretos) ou prolongamento -> penáltis (parado; só empatado)
//   terminar       qualquer parte -> terminado (a mesa confirma o resumo antes)
//   reabrir        terminado -> parte em que estava, parado (só o administrador)
//   prolongamento-2 1.ª parte do prolongamento -> 2.ª parte (5 min cada), a contar
//   acertar        mesma parte: o tempo da parte passa a ser `tempo` (ms) no momento `quando`,
//                  entre 0 e a duração da parte (15:00 / 20:00; 5:00 no prolongamento)
import * as v from 'valibot';
import type { ResultadoEscrita } from './escrita';
import type { Env, Utilizador } from './tipos';
import { ACOES_RELOGIO, PERIODOS, lerRelogio, tempoDaParte, transicao } from './relogio-base';
import { contarGolos, contarPenaltis, lerRegra } from './torneio';
import { modoDesempate, vencedorDe } from './eliminatorias';

export * from './relogio-base';

/** Uma ação enviada sem rede pode chegar mais tarde: aceita a hora do telemóvel até 2 h para trás. */
const ATRASO_MAX_MS = 2 * 60 * 60 * 1000;

export const esquemaRelogio = v.strictObject({
  jogo_id: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2 ** 31)),
  acao: v.picklist(ACOES_RELOGIO),
  /** Hora da ação no telemóvel (ms), para ações que ficaram na fila sem rede. */
  quando: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0))),
  /** Só em 'acertar': o tempo da parte (ms) e a parte em que a mesa o pediu. */
  tempo: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(20 * 60_000))),
  periodo: v.optional(v.picklist(PERIODOS)),
  prolongamento2: v.optional(v.boolean()),
});

/** Modo de desempate da fase, pela regra publicada das eliminatórias (ou o do regulamento). */
export async function desempateDoJogo(env: Env, fase: string) {
  const c = await env.DB.prepare("SELECT valor FROM config WHERE chave = 'eliminatorias'").first<{ valor: string }>();
  return modoDesempate(lerRegra(c?.valor), fase);
}

export async function mudarRelogio(env: Env, u: Utilizador, d: v.InferOutput<typeof esquemaRelogio>): Promise<ResultadoEscrita> {
  const recusa = (estado: number, erro: string): ResultadoEscrita => ({ estado, corpo: { erro }, declaracoes: [] });
  const jogo = await env.DB.prepare('SELECT id, fase, estado, relogio, casa_id, fora_id FROM jogos WHERE id = ?1')
    .bind(d.jogo_id)
    .first<{ id: number; fase: string; estado: string; relogio: string | null; casa_id: number | null; fora_id: number | null }>();
  if (!jogo) return recusa(404, 'Esse jogo não existe.');
  if (jogo.casa_id === null || jogo.fora_id === null) return recusa(409, 'As equipas deste jogo ainda não estão definidas.');
  const r = lerRelogio(jogo.relogio);
  const agoraServidor = Date.now();
  let agora = d.quando !== undefined && d.quando <= agoraServidor && d.quando >= agoraServidor - ATRASO_MAX_MS ? d.quando : agoraServidor;
  if (r?.desde != null && agora < r.desde) agora = r.desde;
  const modo = jogo.fase === 'grupos' ? null : await desempateDoJogo(env, jogo.fase);
  if (d.acao === 'acertar' && (d.tempo === undefined || d.periodo === undefined)) return recusa(400, 'Falta o tempo a acertar.');
  const acerto =
    d.acao === 'acertar' ? { tempo: d.tempo!, periodo: d.periodo!, prolongamento2: d.prolongamento2 ?? false, fase: jogo.fase } : undefined;
  const t = transicao(r, d.acao, agora, modo, u.perfil === 'admin', acerto);
  if ('erro' in t) return recusa(409, t.erro);
  if (modo && (d.acao === 'terminar' || d.acao === 'prolongamento' || d.acao === 'penaltis')) {
    const ev = await env.DB.prepare(
      `SELECT e.tipo, e.equipa_id FROM eventos e WHERE e.jogo_id = ?1 AND e.tipo <> 'anulacao'
         AND NOT EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id)`,
    )
      .bind(jogo.id)
      .all<{ tipo: string; equipa_id: number | null }>();
    const lados = { casa: jogo.casa_id, fora: jogo.fora_id };
    const golos = contarGolos(lados, ev.results);
    const penaltis = contarPenaltis(lados, ev.results);
    // Prolongamento e penáltis só com o jogo empatado.
    if (d.acao !== 'terminar' && golos[0] !== golos[1]) return recusa(409, 'Só há prolongamento ou penáltis com o jogo empatado.');
    // Não termina empatado (o quadro ficava parado sem vencedor).
    if (d.acao === 'terminar' && !vencedorDe({ estado: 'terminado', ...lados, golos, penaltis })) {
      return recusa(
        409,
        modo === 'prolongamento' && r?.periodo === 'segunda'
          ? 'Empate: neste jogo segue-se o prolongamento (2×5 min) e, se continuar empatado, penáltis.'
          : 'Empate: nas eliminatórias o jogo só termina com um vencedor (penáltis).',
      );
    }
  }
  const novo = JSON.stringify(t.relogio);
  return {
    estado: 200,
    corpo: { jogo_id: jogo.id, estado: t.estado, relogio: t.relogio },
    declaracoes: [
      // Só muda se ninguém mudou entretanto (o mesmo relógio que foi lido).
      env.DB.prepare('UPDATE jogos SET relogio = ?1, estado = ?2 WHERE id = ?3 AND relogio IS ?4').bind(novo, t.estado, jogo.id, jogo.relogio),
    ],
    registo: {
      acao: `relogio/${d.acao}`,
      antes: { jogo_id: jogo.id, estado: jogo.estado, relogio: r, ...(acerto ? { tempo_parte: tempoDaParte(r, agora, jogo.fase)?.ms ?? null } : {}) },
      depois: { estado: t.estado, relogio: t.relogio, ...(acerto ? { tempo_parte: acerto.tempo } : {}) },
    },
  };
}
