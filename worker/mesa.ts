import { comNomesCurtos } from './nomes';
// Leitura da mesa do jogo (GET /api/admin/mesa, perfis mesa e admin).
//   sem ?jogo  lista dos jogos (com os de teste, marcados), para escolher
//   ?jogo=ID   o jogo: relógio, equipas, plantéis, acontecimentos (com os anulados), suspensos, fichas
//              e a hora do check-in de cada equipa (aviso de tolerância, regulamento art. 8)
// Os dados de teste (exemplo em "Antes do sorteio"; jogo a fingir também em "Torneio") vêm primeiro, marcados.
import { lerFichas, suspensoesDoJogo } from './fichas';
import { mvpNaFicha } from './mvp';
import { desempateDoJogo, lerRelogio } from './relogio';
import { lerRececao, TOLERANCIA_MIN } from './rececao';
import type { Env } from './tipos';

export async function listaMesa(env: Env) {
  const r = await env.DB.prepare(
    `SELECT j.id, j.ref, j.fase, j.grupo, j.inicio, j.estado, j.teste,
            c.nome AS casaNome, c.sigla AS casaSigla, c.slug AS casaSlug,
            f.nome AS foraNome, f.sigla AS foraSigla, f.slug AS foraSlug,
            j.casa_origem AS casaOrigem, j.fora_origem AS foraOrigem,
            (SELECT checkin_em FROM rececao WHERE jogo_id = j.id AND equipa_id = j.casa_id) AS casaCheckin,
            (SELECT checkin_em FROM rececao WHERE jogo_id = j.id AND equipa_id = j.fora_id) AS foraCheckin,
            -- Anulado: jogo dos grupos de uma equipa desclassificada (migração 0017).
            (j.fase = 'grupos' AND (coalesce(c.desclassificada, 0) = 1 OR coalesce(f.desclassificada, 0) = 1)) AS anulado
     FROM jogos j LEFT JOIN equipas c ON c.id = j.casa_id LEFT JOIN equipas f ON f.id = j.fora_id
     ORDER BY j.teste DESC, j.inicio, j.id`,
  ).all();
  return { agora: Date.now(), toleranciaMin: TOLERANCIA_MIN, jogos: r.results };
}

export async function jogoMesa(env: Env, id: number) {
  const jogo = await env.DB.prepare(
    `SELECT id, ref, fase, grupo, jornada, inicio, estado, relogio, teste, casa_id AS casa, fora_id AS fora,
            casa_origem AS casaOrigem, fora_origem AS foraOrigem, mvp_id AS mvp, mvp_por AS mvpPor, mvp_em AS mvpEm
     FROM jogos WHERE id = ?1`,
  )
    .bind(id)
    .first<{
      id: number;
      inicio: string;
      relogio: string | null;
      casa: number | null;
      fora: number | null;
      estado: string;
      mvp: number | null;
      mvpPor: string | null;
      mvpEm: string | null;
      [k: string]: unknown;
    }>();
  if (!jogo) return null;
  const ids = [jogo.casa ?? -1, jogo.fora ?? -1];
  const [eq, jg, ev] = await env.DB.batch([
    env.DB.prepare('SELECT id, nome, slug, sigla, cor FROM equipas WHERE id IN (?1, ?2)').bind(...ids),
    env.DB.prepare(
      'SELECT id, equipa_id AS equipa, nome, nome_curto, numero FROM jogadores WHERE equipa_id IN (?1, ?2) ORDER BY numero IS NULL, numero, nome',
    ).bind(...ids),
    env.DB.prepare(
      `SELECT e.id, e.chave, e.tipo, e.equipa_id AS equipa, e.jogador_id AS jogador, e.minuto, e.periodo, e.criado_em AS criadoEm, e.segundo_amarelo AS segundoAmarelo,
              EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id) AS anulado
       FROM eventos e WHERE e.jogo_id = ?1 AND e.tipo <> 'anulacao' ORDER BY e.id`,
    ).bind(id),
  ]);
  const { relogio, mvp: mvpLido, mvpPor, mvpEm, ...resto } = jogo;
  const fase = String(jogo.fase);
  const fichas = await lerFichas(env, jogo.id);
  // MVP (todos os jogos, também os dos grupos): com o nome completo, só aqui e no boletim.
  const completos = jg.results as { id: number; equipa: number; nome: string; numero: number | null }[];
  const mvpId = mvpNaFicha(mvpLido, fichas);
  const mvpJogador = completos.find((p) => p.id === mvpId);
  return {
    agora: Date.now(),
    // desempate: null nos grupos; 'penaltis' ou 'prolongamento' nas eliminatórias.
    jogo: { ...resto, relogio: lerRelogio(relogio), desempate: fase === 'grupos' ? null : await desempateDoJogo(env, fase) },
    equipas: eq.results,
    // Na mesa, só o nome curto (o completo fica no admin).
    jogadores: comNomesCurtos(jg.results as { id: number; equipa: number; nome: string; nome_curto: string | null; numero: number | null }[]),
    eventos: (ev.results as { anulado: number; segundoAmarelo: number }[]).map((e) => ({ ...e, anulado: !!e.anulado, segundoAmarelo: !!e.segundoAmarelo })),
    // Suspensos neste jogo (art. 8: 2.º amarelo, o jogo seguinte da equipa; vermelho direto, os 2 seguintes),
    // com o jogo da expulsão para o aviso.
    ...(await (async () => {
      const s = await suspensoesDoJogo(env, { id: jogo.id, casa: jogo.casa, fora: jogo.fora });
      return { suspensos: [...new Set(s.map((x) => x.jogador))], suspensoes: s };
    })()),
    // Ficha de jogo de cada equipa (vazia = plantel inteiro).
    fichas,
    mvp: mvpJogador ? { id: mvpJogador.id, equipa: mvpJogador.equipa, nome: mvpJogador.nome, por: mvpPor, em: mvpEm } : null,
    // Quem pode ser MVP (jogo terminado): os jogadores da ficha das duas equipas, com o nome completo.
    opcoesMvp:
      jogo.estado === 'terminado'
        ? fichas.flatMap((f) => {
            const p = completos.find((x) => x.id === f.jogador);
            return p ? [{ id: p.id, equipa: f.equipa, nome: p.nome, numero: f.numero }] : [];
          })
        : [],
    // Só a hora do check-in (o resto da receção fica na receção e no boletim).
    checkin: (await lerRececao(env, jogo.id)).map((r) => ({ equipa: r.equipa, checkin: r.checkin })),
    toleranciaMin: TOLERANCIA_MIN,
  };
}
