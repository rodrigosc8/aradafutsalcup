// Escritas da mesa (acontecimentos dos jogos) e do bar (cervejas).
//   POST /api/admin/eventos   mesa e admin
//   POST /api/admin/cervejas  bar e admin
// Desfazer acrescenta uma anulação; cada registo só se anula uma vez (índice único, migração 0002).
import * as v from 'valibot';
import type { ResultadoEscrita } from './escrita';
import { foraDaFicha } from './fichas';
import { lerRelogio } from './relogio-base';
import { agoraIso } from './respostas';
import type { Env, Utilizador } from './tipos';

const id = v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(2 ** 31));
// 'branco': cartão branco (fair-play, migração 0016). Só para um jogador; não conta para nada (fair-play,
// classificação, cartões das equipas) e no site só aparece no perfil do jogador.
const TIPOS_EVENTO = ['golo', 'autogolo', 'golo-sem-marcador', 'amarelo', 'vermelho', 'penalti-marcado', 'penalti-falhado', 'branco'] as const;

/** Chave do acontecimento, gerada no telemóvel da mesa (migração 0005). */
const chave = v.pipe(v.string(), v.regex(/^[A-Za-z0-9_-]{16,64}$/));

export const esquemaEvento = v.union([
  v.strictObject({
    chave: v.optional(chave),
    jogo_id: id,
    tipo: v.picklist(TIPOS_EVENTO),
    // Equipa do jogador (no autogolo, a equipa de quem o marcou).
    equipa_id: id,
    jogador_id: v.nullable(id),
    minuto: v.nullable(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(120))),
  }),
  v.strictObject({ anula: id }),
  // Desfazer pela chave: funciona mesmo que o registo tenha saído da fila sem rede há pouco.
  v.strictObject({ anula_chave: chave }),
]);

/** Máximo de cervejas num pedido (toques seguidos somam): um toque preso não estraga a classificação. */
export const MAX_CERVEJAS_PEDIDO = 20;
/** Máximo de cervejas por conta em 5 minutos (soma dos registos, sem contar anulações). */
export const MAX_CERVEJAS_5_MIN = 150;

export const esquemaCerveja = v.union([
  v.strictObject({
    equipa_id: id,
    quantidade: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_CERVEJAS_PEDIDO)),
    chave: v.optional(chave),
  }),
  v.strictObject({ anula: id }),
  // Desfazer pela chave: funciona mesmo que o registo tenha saído da fila sem rede há pouco.
  v.strictObject({ anula_chave: chave }),
]);

const recusa = (estado: number, mensagem: string): ResultadoEscrita => ({ estado, corpo: { erro: mensagem }, declaracoes: [] });

export async function registarEvento(
  env: Env,
  u: Utilizador,
  d: v.InferOutput<typeof esquemaEvento>,
): Promise<ResultadoEscrita> {
  const agora = agoraIso();
  if ('anula' in d || 'anula_chave' in d) {
    const porChave = 'anula_chave' in d;
    const alvo = await env.DB.prepare(
      `SELECT e.id, e.jogo_id, e.tipo, e.teste, j.estado,
              EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id) AS anulado
       FROM eventos e JOIN jogos j ON j.id = e.jogo_id WHERE ${porChave ? 'e.chave = ?1' : 'e.id = ?1'}`,
    )
      .bind(porChave ? d.anula_chave : d.anula)
      .first<{ id: number; jogo_id: number; tipo: string; teste: number; estado: string; anulado: number }>();
    if (!alvo) return recusa(404, 'Esse acontecimento não existe.');
    if (alvo.tipo === 'anulacao') return recusa(409, 'Uma anulação não se anula: regista outra vez o acontecimento.');
    if (alvo.anulado) return recusa(409, 'Esse acontecimento já foi anulado.');
    if (alvo.estado === 'terminado' && u.perfil !== 'admin') return recusa(409, 'O jogo já terminou: pede a correção ao administrador.');
    return {
      estado: 201,
      corpo: { anulado: alvo.id },
      declaracoes: [
        env.DB.prepare(
          `INSERT INTO eventos (jogo_id, tipo, criado_em, criado_por, anula_id, teste) VALUES (?1, 'anulacao', ?2, ?3, ?4, ?5)`,
        ).bind(alvo.jogo_id, agora, u.email, alvo.id, alvo.teste),
      ],
      registo: { acao: 'evento/anular', antes: { id: alvo.id, jogo_id: alvo.jogo_id, tipo: alvo.tipo } },
    };
  }

  if (d.chave) {
    // Já gravado (o telemóvel voltou a enviar depois de perder a resposta): não grava duas vezes.
    const existe = await env.DB.prepare('SELECT id FROM eventos WHERE chave = ?1').bind(d.chave).first<{ id: number }>();
    if (existe) return { estado: 200, corpo: { registado: true, chave: d.chave, repetido: true }, declaracoes: [] };
  }
  const jogo = await env.DB.prepare('SELECT id, fase, casa_id, fora_id, estado, teste, relogio FROM jogos WHERE id = ?1')
    .bind(d.jogo_id)
    .first<{ id: number; fase: string; casa_id: number | null; fora_id: number | null; estado: string; teste: number; relogio: string | null }>();
  if (!jogo) return recusa(404, 'Esse jogo não existe.');
  if (jogo.casa_id === null || jogo.fora_id === null) return recusa(409, 'As equipas deste jogo ainda não estão definidas.');
  if (d.tipo.startsWith('penalti-') && jogo.fase === 'grupos') return recusa(400, 'Na fase de grupos não há penáltis.');
  if (jogo.estado === 'terminado' && u.perfil !== 'admin') return recusa(409, 'O jogo já terminou: pede a correção ao administrador.');
  if (d.equipa_id !== jogo.casa_id && d.equipa_id !== jogo.fora_id) return recusa(400, 'Essa equipa não joga neste jogo.');
  if (d.tipo === 'golo-sem-marcador' && d.jogador_id !== null) return recusa(400, 'Um golo sem marcador não tem jogador.');
  if (d.tipo === 'branco' && d.jogador_id === null) return recusa(400, 'O cartão branco é dado a um jogador.');
  if (d.jogador_id !== null) {
    const j = await env.DB.prepare('SELECT 1 AS ok FROM jogadores WHERE id = ?1 AND equipa_id = ?2')
      .bind(d.jogador_id, d.equipa_id)
      .first();
    if (!j) return recusa(400, 'Esse jogador não é desta equipa.');
    // Com ficha de jogo da equipa: só quem está nela (sem ficha, o plantel inteiro).
    const fora = await foraDaFicha(env, jogo.id, d.equipa_id, d.jogador_id);
    if (fora) return recusa(409, fora);
  }
  // Expulsões: cartões do jogador neste jogo (não anulados).
  let tipo: string = d.tipo;
  let segundoAmarelo = 0;
  // O branco não depende de cartões nem de expulsões (fair-play: pode ser dado a qualquer jogador da ficha).
  if (d.jogador_id !== null && d.tipo !== 'branco') {
    const c = await env.DB.prepare(
      `SELECT sum(e.tipo = 'amarelo') AS amarelos, sum(e.tipo = 'vermelho') AS vermelhos FROM eventos e
       WHERE e.jogo_id = ?1 AND e.jogador_id = ?2 AND e.tipo IN ('amarelo', 'vermelho')
         AND NOT EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id)`,
    )
      .bind(jogo.id, d.jogador_id)
      .first<{ amarelos: number | null; vermelhos: number | null }>();
    if (c?.vermelhos) {
      return recusa(
        409,
        d.tipo === 'amarelo' || d.tipo === 'vermelho'
          ? 'Esse jogador já foi expulso neste jogo.'
          : 'Esse jogador foi expulso neste jogo (cartão vermelho): não pode marcar nem bater penáltis.',
      );
    }
    // 2.º amarelo no mesmo jogo: expulsão (fica como vermelho, marcado como 2.º amarelo, para a escolha
    // e a suspensão); no fair-play e no plantel conta como amarelo (decisão da comissão).
    if (d.tipo === 'amarelo' && (c?.amarelos ?? 0) >= 1) {
      tipo = 'vermelho';
      segundoAmarelo = 1;
    }
  }
  return {
    estado: 201,
    corpo: { registado: true, chave: d.chave ?? null, ...(segundoAmarelo ? { expulsao: '2.º amarelo' } : {}) },
    declaracoes: [
      env.DB.prepare(
        `INSERT INTO eventos (jogo_id, tipo, equipa_id, jogador_id, minuto, criado_em, criado_por, teste, chave, segundo_amarelo, periodo)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
      )
        // Parte do jogo quando o registo chega (a fila da mesa envia pela ordem: um golo da 1.ª parte
        // sai antes do "intervalo", mesmo sem rede). Para o resultado ao intervalo no boletim.
        .bind(jogo.id, tipo, d.equipa_id, d.jogador_id, d.minuto, agora, u.email, jogo.teste, d.chave ?? null, segundoAmarelo, lerRelogio(jogo.relogio)?.periodo ?? null),
    ],
    registo: {
      acao: 'evento',
      depois: { jogo_id: jogo.id, tipo, equipa_id: d.equipa_id, jogador_id: d.jogador_id, minuto: d.minuto, ...(segundoAmarelo ? { segundo_amarelo: true } : {}) },
    },
  };
}

export async function registarCerveja(
  env: Env,
  u: Utilizador,
  d: v.InferOutput<typeof esquemaCerveja>,
): Promise<ResultadoEscrita> {
  const agora = agoraIso();
  if ('anula' in d || 'anula_chave' in d) {
    const porChave = 'anula_chave' in d;
    const alvo = await env.DB.prepare(
      `SELECT c.id, c.equipa_id, c.quantidade, c.anula_id, c.teste,
              EXISTS (SELECT 1 FROM cervejas a WHERE a.anula_id = c.id) AS anulado
       FROM cervejas c WHERE ${porChave ? 'c.chave = ?1' : 'c.id = ?1'}`,
    )
      .bind(porChave ? d.anula_chave : d.anula)
      .first<{ id: number; equipa_id: number; quantidade: number; anula_id: number | null; teste: number; anulado: number }>();
    if (!alvo) return recusa(404, 'Esse registo não existe.');
    if (alvo.anula_id !== null) return recusa(409, 'Uma anulação não se anula: regista outra vez as bebidas.');
    if (alvo.anulado) return recusa(409, 'Esse registo já foi anulado.');
    return {
      estado: 201,
      corpo: { anulado: alvo.id },
      declaracoes: [
        env.DB.prepare(
          'INSERT INTO cervejas (equipa_id, quantidade, criado_em, criado_por, anula_id, teste) VALUES (?1, ?2, ?3, ?4, ?5, ?6)',
        ).bind(alvo.equipa_id, -alvo.quantidade, agora, u.email, alvo.id, alvo.teste),
      ],
      registo: { acao: 'cerveja/anular', antes: { id: alvo.id, equipa_id: alvo.equipa_id, quantidade: alvo.quantidade } },
    };
  }
  const equipa = await env.DB.prepare('SELECT id, teste FROM equipas WHERE id = ?1')
    .bind(d.equipa_id)
    .first<{ id: number; teste: number }>();
  if (!equipa) return recusa(404, 'Essa equipa não existe.');
  if (d.chave) {
    // A mesma chave outra vez (ex.: a resposta perdeu-se sem rede): já está registado, não conta outra vez.
    const existe = await env.DB.prepare('SELECT id FROM cervejas WHERE chave = ?1').bind(d.chave).first<{ id: number }>();
    if (existe) return { estado: 200, corpo: { registado: true, chave: d.chave, repetido: true }, declaracoes: [] };
  }
  // Limite de volume por conta: um toque preso (ou um telemóvel esquecido no balcão) não estraga a classificação.
  const desde = new Date(Date.parse(agora) - 5 * 60_000).toISOString();
  const recentes = await env.DB.prepare(
    'SELECT coalesce(sum(quantidade), 0) AS n FROM cervejas WHERE criado_por = ?1 AND criado_em > ?2 AND anula_id IS NULL',
  )
    .bind(u.email, desde)
    .first<{ n: number }>();
  if ((recentes?.n ?? 0) + d.quantidade > MAX_CERVEJAS_5_MIN) {
    return recusa(
      409,
      `Demasiadas bebidas seguidas nesta conta (mais de ${MAX_CERVEJAS_5_MIN} em 5 minutos). Se foi engano, anula no histórico; se não, espera um pouco.`,
    );
  }
  return {
    estado: 201,
    corpo: { registado: true, chave: d.chave ?? null },
    declaracoes: [
      env.DB.prepare('INSERT INTO cervejas (equipa_id, quantidade, criado_em, criado_por, teste, chave) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(
        equipa.id,
        d.quantidade,
        agora,
        u.email,
        equipa.teste,
        d.chave ?? null,
      ),
    ],
    registo: { acao: 'cerveja', depois: { equipa_id: equipa.id, quantidade: d.quantidade } },
  };
}

/** Ecrã do bar: as equipas (pela ordem dos grupos) com o total de cada uma e os últimos 20 registos. */
export async function painelBar(env: Env) {
  const [eq, tot, hist] = await env.DB.batch([
    env.DB.prepare(
      'SELECT id, nome, slug, sigla, cor, grupo, posicao_grupo AS posicao, teste FROM equipas ORDER BY teste DESC, grupo, posicao_grupo, nome',
    ),
    env.DB.prepare('SELECT equipa_id AS equipa, sum(quantidade) AS total FROM cervejas GROUP BY equipa_id'),
    env.DB.prepare(
      `SELECT c.id, c.equipa_id AS equipa, c.quantidade, c.criado_em AS quando, c.chave,
              EXISTS (SELECT 1 FROM cervejas a WHERE a.anula_id = c.id) AS anulado
       FROM cervejas c WHERE c.anula_id IS NULL ORDER BY c.id DESC LIMIT 20`,
    ),
  ]);
  const totais = new Map((tot.results as { equipa: number; total: number }[]).map((t) => [t.equipa, t.total]));
  return {
    equipas: (eq.results as { id: number; teste: number; [k: string]: unknown }[]).map(({ teste, ...e }) => ({
      ...e,
      teste: teste === 1,
      total: totais.get(e.id) ?? 0,
    })),
    historico: (hist.results as { anulado: number; [k: string]: unknown }[]).map((h) => ({ ...h, anulado: h.anulado === 1 })),
  };
}
