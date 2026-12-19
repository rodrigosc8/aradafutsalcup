// Eliminatórias no admin: rascunho, publicação (cria/atualiza os jogos), escolha do sorteio e o
// preenchimento automático dos lugares depois de cada escrita que pode mudar classificações.
import * as v from 'valibot';
import { CHAVE_REPESCAGEM, esquemaRegra, nomeJogo, PROPOSTA, verificarRegra, type Regra } from './eliminatorias';
import { declaracaoAuditoria, type ResultadoEscrita } from './escrita';
import { lerRegra, lerTorneioCompleto } from './torneio';
import type { Env, Utilizador } from './tipos';

const RASCUNHO = 'eliminatorias-rascunho';
const PUBLICADA = 'eliminatorias';
const SORTEIO = 'sorteio-desempate';

const gravarConfig = (env: Env, chave: string, valor: string) =>
  env.DB.prepare('INSERT INTO config (chave, valor) VALUES (?1, ?2) ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor').bind(chave, valor);

async function lerConfig(env: Env, chave: string): Promise<string | null> {
  return (await env.DB.prepare('SELECT valor FROM config WHERE chave = ?1').bind(chave).first<{ valor: string }>())?.valor ?? null;
}

async function tamanhosGrupos(env: Env): Promise<Map<string, number>> {
  const r = await env.DB.prepare('SELECT grupo, count(*) AS n FROM equipas WHERE teste = 0 AND grupo IS NOT NULL GROUP BY grupo').all<{ grupo: string; n: number }>();
  return new Map(r.results.map((x) => [x.grupo, x.n]));
}

interface LinhaJogo {
  id: number;
  ref: string;
  fase: string;
  inicio: string;
  estado: string;
  relogio: string | null;
  casa_id: number | null;
  fora_id: number | null;
  casa_origem: string | null;
  fora_origem: string | null;
  eventos: number;
}
async function jogosEliminatorias(env: Env): Promise<LinhaJogo[]> {
  const r = await env.DB.prepare(
    `SELECT j.id, j.ref, j.fase, j.inicio, j.estado, j.relogio, j.casa_id, j.fora_id, j.casa_origem, j.fora_origem,
            (SELECT count(*) FROM eventos e WHERE e.jogo_id = j.id) AS eventos
     FROM jogos j WHERE j.teste = 0 AND j.fase <> 'grupos'`,
  ).all<LinhaJogo>();
  return r.results;
}
/** Ainda não começou: pode mudar de equipas, de hora ou sair do quadro. */
const porComecar = (j: LinhaJogo) => j.estado === 'agendado' && j.relogio === null && j.eventos === 0;

/**
 * Preenche (ou volta a esvaziar) os lugares dos jogos das eliminatórias que ainda não começaram.
 * Corre depois de cada escrita que pode mudar classificações ou resultados; só escreve o que mudou,
 * com uma linha na auditoria. Um jogo já começado nunca muda de equipas (fica em "conflitos").
 */
export async function preencherEliminatorias(env: Env, email: string): Promise<{ mudados: string[]; conflitos: string[] }> {
  if ((await lerConfig(env, PUBLICADA)) === null) return { mudados: [], conflitos: [] };
  const { regra, resolucao } = await lerTorneioCompleto(env, false);
  if (!regra || !resolucao) return { mudados: [], conflitos: [] };
  const linhas = new Map((await jogosEliminatorias(env)).map((j) => [j.ref, j]));
  const declaracoes: D1PreparedStatement[] = [];
  const antes: Record<string, unknown> = {};
  const depois: Record<string, unknown> = {};
  const conflitos: string[] = [];
  for (const j of regra.jogos) {
    const atual = linhas.get(j.ref);
    const lugar = resolucao.lugares.get(j.ref);
    if (!atual || !lugar) continue;
    const igual =
      atual.casa_id === lugar.casa.equipa &&
      atual.fora_id === lugar.fora.equipa &&
      atual.casa_origem === lugar.casa.origem &&
      atual.fora_origem === lugar.fora.origem;
    if (igual) continue;
    if (!porComecar(atual)) {
      if (atual.casa_id !== lugar.casa.equipa || atual.fora_id !== lugar.fora.equipa) conflitos.push(j.ref);
      continue;
    }
    antes[j.ref] = { casa: atual.casa_id, fora: atual.fora_id };
    depois[j.ref] = { casa: lugar.casa.equipa, fora: lugar.fora.equipa };
    declaracoes.push(
      env.DB.prepare(
        `UPDATE jogos SET casa_id = ?1, fora_id = ?2, casa_origem = ?3, fora_origem = ?4
         WHERE id = ?5 AND estado = 'agendado' AND relogio IS NULL`,
      ).bind(lugar.casa.equipa, lugar.fora.equipa, lugar.casa.origem, lugar.fora.origem, atual.id),
    );
  }
  if (conflitos.length) console.error('eliminatórias: jogos já começados com equipas diferentes das calculadas', conflitos);
  if (!declaracoes.length) return { mudados: [], conflitos };
  declaracoes.push(declaracaoAuditoria(env, email, { acao: 'eliminatorias/preencher', antes, depois }));
  await env.DB.batch(declaracoes);
  return { mudados: Object.keys(depois), conflitos };
}

/** GET /api/admin/eliminatorias: rascunho (ou a proposta), regra publicada, como fica agora e empates. */
export async function painelEliminatorias(env: Env) {
  const [rascunhoTexto, publicadaTexto] = await Promise.all([lerConfig(env, RASCUNHO), lerConfig(env, PUBLICADA)]);
  const rascunho = lerRegra(rascunhoTexto) ?? PROPOSTA;
  const publicada = lerRegra(publicadaTexto);
  const { dados, resolucao, sorteio } = await lerTorneioCompleto(env, false);
  const equipas = new Map(dados.equipas.map((e) => [e.id, { id: e.id, nome: e.nome, sigla: e.sigla, grupo: e.grupo }]));
  const nomes = (ids: number[]) => ids.map((id) => equipas.get(id) ?? { id, nome: '?', sigla: '?', grupo: null });
  const lugares = resolucao
    ? [...resolucao.lugares].map(([ref, l]) => ({
        ref,
        nome: publicada ? nomeJogo(publicada, ref) : ref,
        casa: { ...l.casa, equipa: l.casa.equipa === null ? null : equipas.get(l.casa.equipa) ?? null },
        fora: { ...l.fora, equipa: l.fora.equipa === null ? null : equipas.get(l.fora.equipa) ?? null },
      }))
    : [];
  return {
    rascunho,
    rascunhoGuardado: rascunhoTexto !== null,
    publicada,
    grupos: Object.fromEntries(await tamanhosGrupos(env)),
    lugares,
    pendentes: (resolucao?.pendentes ?? []).map((p) => ({ ...p, equipas: nomes(p.equipas) })),
    sorteio: sorteio ?? {},
  };
}

export const esquemaGuardarRegra = v.strictObject({ regra: esquemaRegra, publicar: v.boolean() });

/** POST /api/admin/eliminatorias: guarda o rascunho e, com publicar, cria/atualiza os jogos. */
export async function guardarRegra(env: Env, _u: Utilizador, d: v.InferOutput<typeof esquemaGuardarRegra>): Promise<ResultadoEscrita> {
  const recusa = (estado: number, erro: string): ResultadoEscrita => ({ estado, corpo: { erro }, declaracoes: [] });
  const erroRegra = verificarRegra(d.regra, await tamanhosGrupos(env));
  if (erroRegra) return recusa(400, erroRegra);
  const texto = JSON.stringify(d.regra);
  if (!d.publicar) {
    return {
      estado: 200,
      corpo: { guardado: true, publicado: false },
      declaracoes: [gravarConfig(env, RASCUNHO, texto)],
      registo: { acao: 'eliminatorias/rascunho', depois: d.regra },
    };
  }
  const existentes = new Map((await jogosEliminatorias(env)).map((j) => [j.ref, j]));
  const declaracoes: D1PreparedStatement[] = [gravarConfig(env, RASCUNHO, texto), gravarConfig(env, PUBLICADA, texto)];
  const r: Regra = d.regra;
  for (const j of r.jogos) {
    const atual = existentes.get(j.ref);
    existentes.delete(j.ref);
    if (!atual) {
      declaracoes.push(
        env.DB.prepare('INSERT INTO jogos (ref, fase, inicio, teste) VALUES (?1, ?2, ?3, 0)').bind(j.ref, j.fase, j.inicio),
      );
    } else if (atual.fase !== j.fase || atual.inicio !== j.inicio) {
      if (!porComecar(atual)) return recusa(409, `O jogo ${j.ref} já começou: não pode mudar de fase nem de hora.`);
      declaracoes.push(
        env.DB.prepare("UPDATE jogos SET fase = ?1, inicio = ?2 WHERE id = ?3 AND estado = 'agendado' AND relogio IS NULL").bind(
          j.fase,
          j.inicio,
          atual.id,
        ),
      );
    }
  }
  // Jogos que saíram do quadro: só se ainda não começaram (os acontecimentos nunca se apagam).
  for (const j of existentes.values()) {
    if (!porComecar(j)) return recusa(409, `O jogo ${j.ref} já começou: não pode sair do quadro.`);
    declaracoes.push(env.DB.prepare('DELETE FROM jogos WHERE id = ?1').bind(j.id));
  }
  return {
    estado: 200,
    corpo: { guardado: true, publicado: true },
    declaracoes,
    registo: { acao: 'eliminatorias/publicar', antes: lerRegra(await lerConfig(env, PUBLICADA)), depois: r },
  };
}

export const esquemaSorteio = v.strictObject({
  chave: v.union([v.pipe(v.string(), v.regex(/^[A-H]$/)), v.literal(CHAVE_REPESCAGEM)]),
  ordem: v.pipe(v.array(v.pipe(v.number(), v.integer(), v.minValue(1))), v.minLength(2), v.maxLength(8)),
});

/**
 * POST /api/admin/sorteio: ordem escolhida pelo administrador para um empate que só se resolve por
 * sorteio. Só aceita exatamente as equipas de um empate por sortear (fica na auditoria).
 */
export async function escolherSorteio(env: Env, _u: Utilizador, d: v.InferOutput<typeof esquemaSorteio>): Promise<ResultadoEscrita> {
  const recusa = (estado: number, erro: string): ResultadoEscrita => ({ estado, corpo: { erro }, declaracoes: [] });
  if (new Set(d.ordem).size !== d.ordem.length) return recusa(400, 'Equipa repetida.');
  const { resolucao, sorteio, dados } = await lerTorneioCompleto(env, false);
  const empate = resolucao?.pendentes.find(
    (p) => p.chave === d.chave && p.equipas.length === d.ordem.length && p.equipas.every((id) => d.ordem.includes(id)),
  );
  if (!empate) return recusa(409, 'Não há nenhum empate por sortear com estas equipas.');
  const antes = sorteio?.[d.chave] ?? [];
  const novo = { ...(sorteio ?? {}), [d.chave]: [...antes.filter((id) => !d.ordem.includes(id)), ...d.ordem] };
  const nome = new Map(dados.equipas.map((e) => [e.id, e.nome]));
  return {
    estado: 200,
    corpo: { chave: d.chave, ordem: d.ordem },
    declaracoes: [gravarConfig(env, SORTEIO, JSON.stringify(novo))],
    registo: {
      acao: 'sorteio',
      antes: { chave: d.chave, ordem: antes },
      depois: { chave: d.chave, ordem: d.ordem, equipas: d.ordem.map((id) => nome.get(id) ?? '?') },
    },
  };
}
