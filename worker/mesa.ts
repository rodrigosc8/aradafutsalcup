import { comNomesCurtos } from './nomes';
// Leitura da mesa do jogo (GET /api/admin/mesa, perfis mesa e admin).
//   sem ?jogo  lista dos jogos (com os de teste, marcados), para escolher
//   ?jogo=ID   o jogo: relógio, equipas, plantéis, acontecimentos (com os anulados), suspensos e fichas
// Os dados de teste só existem em "Antes do sorteio" (não se troca de fase com eles carregados).
import { lerFichas, suspensosDoJogo } from './fichas';
import { desempateDoJogo, lerRelogio } from './relogio';
import type { Env } from './tipos';

export async function listaMesa(env: Env) {
  const r = await env.DB.prepare(
    `SELECT j.id, j.ref, j.fase, j.grupo, j.inicio, j.estado, j.teste,
            c.nome AS casaNome, c.sigla AS casaSigla, c.slug AS casaSlug,
            f.nome AS foraNome, f.sigla AS foraSigla, f.slug AS foraSlug,
            j.casa_origem AS casaOrigem, j.fora_origem AS foraOrigem
     FROM jogos j LEFT JOIN equipas c ON c.id = j.casa_id LEFT JOIN equipas f ON f.id = j.fora_id
     ORDER BY j.teste DESC, j.inicio, j.id`,
  ).all();
  return { agora: Date.now(), jogos: r.results };
}

export async function jogoMesa(env: Env, id: number) {
  const jogo = await env.DB.prepare(
    `SELECT id, ref, fase, grupo, jornada, inicio, estado, relogio, teste, casa_id AS casa, fora_id AS fora,
            casa_origem AS casaOrigem, fora_origem AS foraOrigem
     FROM jogos WHERE id = ?1`,
  )
    .bind(id)
    .first<{ id: number; inicio: string; relogio: string | null; casa: number | null; fora: number | null; [k: string]: unknown }>();
  if (!jogo) return null;
  const ids = [jogo.casa ?? -1, jogo.fora ?? -1];
  const [eq, jg, ev] = await env.DB.batch([
    env.DB.prepare('SELECT id, nome, slug, sigla, cor FROM equipas WHERE id IN (?1, ?2)').bind(...ids),
    env.DB.prepare(
      'SELECT id, equipa_id AS equipa, nome, nome_curto, numero FROM jogadores WHERE equipa_id IN (?1, ?2) ORDER BY numero IS NULL, numero, nome',
    ).bind(...ids),
    env.DB.prepare(
      `SELECT e.id, e.chave, e.tipo, e.equipa_id AS equipa, e.jogador_id AS jogador, e.minuto, e.criado_em AS criadoEm, e.segundo_amarelo AS segundoAmarelo,
              EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id) AS anulado
       FROM eventos e WHERE e.jogo_id = ?1 AND e.tipo <> 'anulacao' ORDER BY e.id`,
    ).bind(id),
  ]);
  const { relogio, ...resto } = jogo;
  const fase = String(jogo.fase);
  return {
    agora: Date.now(),
    // desempate: null nos grupos; 'penaltis' ou 'prolongamento' nas eliminatórias.
    jogo: { ...resto, relogio: lerRelogio(relogio), desempate: fase === 'grupos' ? null : await desempateDoJogo(env, fase) },
    equipas: eq.results,
    // Na mesa, só o nome curto (o completo fica no admin).
    jogadores: comNomesCurtos(jg.results as { id: number; equipa: number; nome: string; nome_curto: string | null; numero: number | null }[]),
    eventos: (ev.results as { anulado: number; segundoAmarelo: number }[]).map((e) => ({ ...e, anulado: !!e.anulado, segundoAmarelo: !!e.segundoAmarelo })),
    // Suspensos: vermelho (direto ou 2.º amarelo, não anulado) no jogo anterior da mesma equipa.
    suspensos: await suspensosDoJogo(env, { id: jogo.id, inicio: jogo.inicio, casa: jogo.casa, fora: jogo.fora }),
    // Ficha de jogo de cada equipa (vazia = plantel inteiro).
    fichas: await lerFichas(env, jogo.id),
  };
}
