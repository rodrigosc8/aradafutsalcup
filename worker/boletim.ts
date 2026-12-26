// Boletim de jogo (GET /api/admin/boletim?ref=<caminho> ou ?jogo=ID; receção, mesa e admin; no-store).
// Tudo o que o boletim impresso precisa, já arrumado: o jogo e as regras da fase (duração,
// time-outs, desempate, pelo regulamento), as duas equipas com a ficha de jogo (ou o plantel, sem
// ficha), os dados da receção e, com o jogo terminado, o que a mesa registou.
// Nunca inclui números de documentos: os jogadores saem só com id, nome, número e papéis.
import { lerFichasCompletas } from './fichas';
import { mvpNaFicha } from './mvp';
import { ordenarEventos } from './ordem-eventos';
import { refDeCaminho } from './enderecos';
import { lerRececao } from './rececao';
import { desempateDoJogo, lerRelogio } from './relogio';
import type { Env } from './tipos';

/** Regras da fase (regulamento, art. 4). */
export const REGRAS_FASE: Record<string, { partes: number; tempo: string; timeOuts: 'jogo' | 'parte' }> = {
  grupos: { partes: 15, tempo: 'tempo corrido; último minuto da 2.ª parte cronometrado', timeOuts: 'jogo' },
  quartos: { partes: 20, tempo: 'último minuto da 2.ª parte cronometrado', timeOuts: 'jogo' },
  meias: { partes: 20, tempo: 'últimos 5 min de cada parte cronometrados', timeOuts: 'parte' },
  terceiro: { partes: 20, tempo: 'últimos 5 min de cada parte cronometrados', timeOuts: 'parte' },
  final: { partes: 20, tempo: 'últimos 5 min de cada parte cronometrados', timeOuts: 'parte' },
};

type Lado = 'casa' | 'fora';
interface EventoBoletim {
  id: number;
  tipo: string;
  equipa: number | null;
  jogador: number | null;
  minuto: number | null;
  periodo: string | null;
  segundoAmarelo: number;
}

/** Procura o jogo pelo caminho do endereço (o real primeiro) ou pelo id. */
async function procurar(env: Env, caminho: string | null, id: string | null) {
  const campos = `id, ref, fase, grupo, jornada, inicio, estado, relogio, teste, casa_id AS casa, fora_id AS fora,
                  casa_origem AS casaOrigem, fora_origem AS foraOrigem, mvp_id AS mvp`;
  type Linha = {
    id: number;
    ref: string | null;
    fase: string;
    grupo: string | null;
    jornada: number | null;
    inicio: string;
    estado: string;
    relogio: string | null;
    teste: number;
    casa: number | null;
    fora: number | null;
    casaOrigem: string | null;
    foraOrigem: string | null;
    mvp: number | null;
  };
  if (id !== null) {
    if (!/^\d{1,10}$/.test(id)) return null;
    return env.DB.prepare(`SELECT ${campos} FROM jogos WHERE id = ?1`).bind(Number(id)).first<Linha>();
  }
  const ref = caminho ? refDeCaminho(caminho) : null;
  if (!ref) return null;
  return env.DB.prepare(`SELECT ${campos} FROM jogos WHERE ref = ?1 ORDER BY teste LIMIT 1`).bind(ref).first<Linha>();
}

export async function dadosBoletim(env: Env, caminho: string | null, id: string | null) {
  const jogo = await procurar(env, caminho, id);
  if (!jogo) return null;
  const ids = [jogo.casa ?? -1, jogo.fora ?? -1];
  const [eq, jg, ev] = await env.DB.batch([
    env.DB.prepare('SELECT id, nome, sigla, cor, slug FROM equipas WHERE id IN (?1, ?2)').bind(...ids),
    env.DB.prepare('SELECT id, equipa_id AS equipa, nome, numero FROM jogadores WHERE equipa_id IN (?1, ?2) ORDER BY numero IS NULL, numero, nome').bind(...ids),
    env.DB.prepare(
      `SELECT e.id, e.tipo, e.equipa_id AS equipa, e.jogador_id AS jogador, e.minuto, e.periodo, e.segundo_amarelo AS segundoAmarelo
       FROM eventos e WHERE e.jogo_id = ?1 AND e.tipo <> 'anulacao'
         AND NOT EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id)
       ORDER BY e.id`,
    ).bind(jogo.id),
  ]);
  const jogadores = jg.results as { id: number; equipa: number; nome: string; numero: number | null }[];
  const fichas = await lerFichasCompletas(env, jogo.id);
  const rececao = await lerRececao(env, jogo.id);
  const relogio = lerRelogio(jogo.relogio);
  const regras = REGRAS_FASE[jogo.fase] ?? REGRAS_FASE.grupos;
  const desempate = jogo.fase === 'grupos' ? null : await desempateDoJogo(env, jogo.fase);

  // Por equipa: a ficha (com o número deste jogo, C e GR); sem ficha, o plantel (até 12, pelo regulamento).
  const lado = (eid: number | null) => {
    if (eid === null) return null;
    const ficha = fichas.filter((f) => f.equipa === eid);
    const doPlantel = new Map(jogadores.filter((p) => p.equipa === eid).map((p) => [p.id, p]));
    const linhas = ficha.length
      ? ficha.map((f) => ({ id: f.jogador, nome: doPlantel.get(f.jogador)?.nome ?? '', numero: f.numero, capitao: f.capitao, gr: f.gr }))
      : [...doPlantel.values()].map((p) => ({ id: p.id, nome: p.nome, numero: p.numero, capitao: false, gr: false }));
    const r = rececao.find((x) => x.equipa === eid);
    return {
      equipa: (eq.results as { id: number }[]).find((e) => e.id === eid) ?? null,
      comFicha: ficha.length > 0,
      jogadores: linhas,
      rececao: r ? { checkin: r.checkin, treinador: r.treinador, delegado: r.delegado, extras: r.extras } : null,
    };
  };

  // Pela ordem do jogo (parte e minuto; nos penáltis, a ordem de registo): marcha do marcador e disciplina.
  const eventos = ordenarEventos(ev.results as unknown as EventoBoletim[]).map((e) => ({ ...e, segundoAmarelo: !!e.segundoAmarelo }));
  const ladoDe = (e: { equipa: number | null }): Lado | null => (e.equipa === jogo.casa ? 'casa' : e.equipa === jogo.fora ? 'fora' : null);
  return {
    geradoEm: new Date().toISOString(),
    jogo: {
      id: jogo.id,
      ref: jogo.ref,
      fase: jogo.fase,
      grupo: jogo.grupo,
      jornada: jogo.jornada,
      inicio: jogo.inicio,
      estado: jogo.estado,
      teste: jogo.teste === 1,
      periodo: relogio?.periodo ?? null,
      casaOrigem: jogo.casaOrigem,
      foraOrigem: jogo.foraOrigem,
    },
    regras: { ...regras, desempate },
    casa: lado(jogo.casa),
    fora: lado(jogo.fora),
    eventos: eventos.map((e) => ({ ...e, lado: ladoDe(e) })),
    // MVP (todos os jogos, com o nome completo): só no boletim final (jogo terminado).
    mvp: (() => {
      const m = jogo.estado === 'terminado' ? mvpNaFicha(jogo.mvp, fichas) : null;
      const p = jogadores.find((x) => x.id === m);
      if (!p) return null;
      const f = fichas.find((x) => x.jogador === p.id);
      return { id: p.id, nome: p.nome, numero: f?.numero ?? p.numero, lado: p.equipa === jogo.casa ? 'casa' : 'fora' } as const;
    })(),
  };
}
