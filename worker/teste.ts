// Dados de teste (src/data/exemplo.ts): 16 equipas, 192 jogadores, 32 jogos e os golos de exemplo.
// Todas as linhas ficam com teste = 1. Cada tabela entra numa só consulta (json_each), para caber
// no limite de consultas por pedido da D1 no plano gratuito.
import { equipas, jogadores, jogos, resultados } from '../src/data/exemplo';
import { slugDe } from './enderecos';
import type { Env } from './tipos';

const POSICOES = new Set(['Guarda-redes', 'Fixo', 'Ala', 'Pivô']);

function dados() {
  const posicaoNoGrupo = new Map<string, number>();
  const contagem: Record<string, number> = {};
  for (const e of equipas) {
    contagem[e.grupo] = (contagem[e.grupo] ?? 0) + 1;
    posicaoNoGrupo.set(e.id, contagem[e.grupo]);
  }
  const eq = equipas.map((e) => ({
    ref: e.id,
    nome: e.nome,
    slug: slugDe(e.nome),
    sigla: e.sigla,
    cor: e.cor,
    grupo: e.grupo,
    posicao: posicaoNoGrupo.get(e.id),
  }));
  const jg = jogadores.map((j) => ({
    ref: j.id,
    equipa: j.equipa,
    nome: j.nome,
    numero: j.numero,
    posicao: POSICOES.has(j.posicao) ? j.posicao : null,
  }));
  const lado = (l: (typeof jogos)[number]['casa']) => (typeof l === 'string' ? { id: l, origem: null } : { id: null, origem: l.texto });
  const jo = jogos.map((j) => {
    const casa = lado(j.casa);
    const fora = lado(j.fora);
    // ids "d1-a1": d1 = 1.ª jornada da fase de grupos.
    const jornada = j.fase === 'grupos' ? Number(j.id.slice(1, 2)) : null;
    return {
      ref: j.id,
      fase: j.fase,
      grupo: j.grupo ?? null,
      jornada,
      inicio: new Date(j.inicio).toISOString(),
      casa: casa.id,
      fora: fora.id,
      casa_origem: casa.origem,
      fora_origem: fora.origem,
      estado: resultados[j.id] ? 'terminado' : 'agendado',
    };
  });
  const golos = Object.entries(resultados).flatMap(([jogo, r]) => {
    const j = jogos.find((x) => x.id === jogo)!;
    return [
      ...r.marcadores[0].map((jogador) => ({ jogo, equipa: j.casa as string, jogador })),
      ...r.marcadores[1].map((jogador) => ({ jogo, equipa: j.fora as string, jogador })),
    ];
  });
  return { eq, jg, jo, golos };
}

export async function contarTeste(env: Env) {
  const r = await env.DB.prepare(
    `SELECT (SELECT count(*) FROM equipas WHERE teste = 1) AS equipas,
            (SELECT count(*) FROM jogadores WHERE teste = 1) AS jogadores,
            (SELECT count(*) FROM jogos WHERE teste = 1) AS jogos,
            (SELECT count(*) FROM eventos WHERE teste = 1) AS eventos,
            (SELECT count(*) FROM cervejas WHERE teste = 1) AS cervejas,
            (SELECT count(*) FROM fichas WHERE teste = 1) AS fichas,
            (SELECT count(*) FROM rececao WHERE teste = 1) AS rececao`,
  ).first<Record<'equipas' | 'jogadores' | 'jogos' | 'eventos' | 'cervejas' | 'fichas' | 'rececao', number>>();
  const contagens = r ?? { equipas: 0, jogadores: 0, jogos: 0, eventos: 0, cervejas: 0, fichas: 0, rececao: 0 };
  return { ...contagens, total: Object.values(contagens).reduce((a, b) => a + b, 0) };
}

export function declaracoesCarregar(env: Env, email: string, criadoEm: string): D1PreparedStatement[] {
  const { eq, jg, jo, golos } = dados();
  return [
    env.DB.prepare(
      `INSERT INTO equipas (ref, nome, slug, sigla, cor, grupo, posicao_grupo, teste)
       SELECT json_extract(value, '$.ref'), json_extract(value, '$.nome'), json_extract(value, '$.slug'), json_extract(value, '$.sigla'),
              json_extract(value, '$.cor'), json_extract(value, '$.grupo'), json_extract(value, '$.posicao'), 1
       FROM json_each(?1)`,
    ).bind(JSON.stringify(eq)),
    env.DB.prepare(
      `INSERT INTO jogadores (ref, equipa_id, nome, numero, posicao, autoriza_imagem, teste)
       SELECT json_extract(j.value, '$.ref'), e.id, json_extract(j.value, '$.nome'),
              json_extract(j.value, '$.numero'), json_extract(j.value, '$.posicao'), 0, 1
       FROM json_each(?1) AS j JOIN equipas AS e ON e.ref = json_extract(j.value, '$.equipa') AND e.teste = 1`,
    ).bind(JSON.stringify(jg)),
    env.DB.prepare(
      `INSERT INTO jogos (ref, fase, grupo, jornada, inicio, casa_id, fora_id, casa_origem, fora_origem, estado, teste)
       SELECT json_extract(j.value, '$.ref'), json_extract(j.value, '$.fase'), json_extract(j.value, '$.grupo'),
              json_extract(j.value, '$.jornada'), json_extract(j.value, '$.inicio'),
              (SELECT id FROM equipas WHERE ref = json_extract(j.value, '$.casa') AND teste = 1),
              (SELECT id FROM equipas WHERE ref = json_extract(j.value, '$.fora') AND teste = 1),
              json_extract(j.value, '$.casa_origem'), json_extract(j.value, '$.fora_origem'),
              json_extract(j.value, '$.estado'), 1
       FROM json_each(?1) AS j`,
    ).bind(JSON.stringify(jo)),
    env.DB.prepare(
      `INSERT INTO eventos (jogo_id, tipo, equipa_id, jogador_id, minuto, criado_em, criado_por, teste)
       SELECT jo.id, 'golo', e.id, jg.id, NULL, ?2, ?3, 1
       FROM json_each(?1) AS g
       JOIN jogos AS jo ON jo.ref = json_extract(g.value, '$.jogo') AND jo.teste = 1
       JOIN equipas AS e ON e.ref = json_extract(g.value, '$.equipa') AND e.teste = 1
       JOIN jogadores AS jg ON jg.ref = json_extract(g.value, '$.jogador') AND jg.teste = 1`,
    ).bind(JSON.stringify(golos), criadoEm, email),
  ];
}

/** Apaga só linhas de teste (os gatilhos da base de dados recusam apagar eventos e cervejas reais). */
export function declaracoesApagar(env: Env): D1PreparedStatement[] {
  return [
    // O MVP aponta para um jogador: sai primeiro, para os jogadores de teste se poderem apagar.
    env.DB.prepare('UPDATE jogos SET mvp_id = NULL, mvp_por = NULL, mvp_em = NULL WHERE teste = 1 AND mvp_id IS NOT NULL'),
    ...['rececao', 'fichas', 'eventos', 'cervejas', 'jogadores', 'jogos', 'equipas'].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE teste = 1`)),
  ];
}

/**
 * "Jogo a fingir" (formação e testes de ponta a ponta da mesa): 2 equipas de teste no grupo H,
 * 6 jogadores cada e 1 jogo daqui a 5 minutos. Tudo com teste = 1: só aparece na pré-visualização.
 */
export function declaracoesJogoAFingir(env: Env, agora = Date.now()): D1PreparedStatement[] {
  const inicio = new Date(Math.ceil((agora + 5 * 60 * 1000) / 60000) * 60000).toISOString().replace('.000Z', 'Z');
  const equipas = [
    { ref: 'T1', nome: 'Teste Azul', sigla: 'TAZ', cor: '#2F80ED', posicao: 1 },
    { ref: 'T2', nome: 'Teste Laranja', sigla: 'TLR', cor: '#E8772E', posicao: 2 },
  ];
  const jogadores = equipas.flatMap((e) =>
    Array.from({ length: 6 }, (_, i) => ({ ref: `${e.ref}-${i + 1}`, equipa: e.ref, nome: `${e.nome.split(' ')[1]} ${i + 1}`, numero: i + 1 })),
  );
  return [
    env.DB.prepare(
      `INSERT INTO equipas (ref, nome, slug, sigla, cor, grupo, posicao_grupo, teste)
       SELECT json_extract(value, '$.ref'), json_extract(value, '$.nome'), json_extract(value, '$.slug'), json_extract(value, '$.sigla'),
              json_extract(value, '$.cor'), 'H', json_extract(value, '$.posicao'), 1
       FROM json_each(?1)`,
    ).bind(JSON.stringify(equipas.map((e) => ({ ...e, slug: slugDe(e.nome) })))),
    env.DB.prepare(
      `INSERT INTO jogadores (ref, equipa_id, nome, numero, posicao, autoriza_imagem, teste)
       SELECT json_extract(j.value, '$.ref'), e.id, json_extract(j.value, '$.nome'), json_extract(j.value, '$.numero'), NULL, 0, 1
       FROM json_each(?1) AS j JOIN equipas AS e ON e.ref = json_extract(j.value, '$.equipa') AND e.teste = 1`,
    ).bind(JSON.stringify(jogadores)),
    env.DB.prepare(
      `INSERT INTO jogos (ref, fase, grupo, jornada, inicio, casa_id, fora_id, estado, teste)
       VALUES ('T01', 'grupos', 'H', 1, ?1,
               (SELECT id FROM equipas WHERE ref = 'T1' AND teste = 1),
               (SELECT id FROM equipas WHERE ref = 'T2' AND teste = 1), 'agendado', 1)`,
    ).bind(inicio),
  ];
}
