// Tudo o que é escrita no /api/admin passa por aqui:
// 1. Proteção contra pedidos forjados: Origin igual à do site e cabeçalho X-Requested-With próprio.
// 2. Corpo JSON (até 64 KB) validado com um esquema valibot.
// 3. Idempotency-Key obrigatório: o mesmo pedido (mesmo email, endereço e chave) não escreve duas
//    vezes; devolve a resposta guardada. A resposta é gravada no mesmo batch (transação) da escrita.
// 4. Registo na auditoria, no mesmo batch.
// Todas as consultas são preparadas (bind), sem SQL montado com texto do pedido.
import * as v from 'valibot';
import { agoraIso, erro, json } from './respostas';
import type { Env, Utilizador } from './tipos';

export const CABECALHO_PEDIDO = 'X-Requested-With';
export const VALOR_PEDIDO = 'aradafutsalcup-admin';
const TAMANHO_MAX_CORPO = 64 * 1024;
const CHAVE_VALIDA = /^[A-Za-z0-9_-]{16,100}$/;
const IDEMPOTENCIA_TTL_S = 24 * 60 * 60;
/** Um pedido "em curso" há mais de 60 s ficou a meio (ex.: o Worker caiu): pode voltar a tentar-se. */
const EM_CURSO_MAX_S = 60;

export interface Registo {
  acao: string;
  antes?: unknown;
  depois?: unknown;
}

export interface ResultadoEscrita {
  estado: number;
  corpo: unknown;
  /** Escritas a fazer (no mesmo batch da auditoria e da idempotência). */
  declaracoes: D1PreparedStatement[];
  registo?: Registo;
  /** Cabeçalhos extra da resposta (ex.: Set-Cookie). Não são repetidos numa resposta guardada. */
  cabecalhos?: Record<string, string>;
}

export interface OpcoesEscrita<S extends v.GenericSchema> {
  esquema: S;
  /** Sem Idempotency-Key (só para ações sem escrita na base de dados, como a pré-visualização). */
  semIdempotencia?: boolean;
  executar: (dados: v.InferOutput<S>, u: Utilizador) => Promise<ResultadoEscrita>;
}

/** Verificações comuns a todos os POST do admin (antes de ler o corpo). */
export function verificarOrigem(pedido: Request): Response | null {
  const url = new URL(pedido.url);
  if (pedido.headers.get('Origin') !== url.origin) return erro(403, 'Origem do pedido não autorizada.');
  if (pedido.headers.get(CABECALHO_PEDIDO) !== VALOR_PEDIDO) return erro(403, 'Falta o cabeçalho do admin.');
  const sec = pedido.headers.get('Sec-Fetch-Site');
  if (sec && sec !== 'same-origin') return erro(403, 'Pedido de outro site.');
  return null;
}

async function lerCorpo(pedido: Request): Promise<unknown | Response> {
  if (!(pedido.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json')) {
    return erro(415, 'O corpo tem de ser JSON.');
  }
  const bruto = await pedido.text();
  if (bruto.length > TAMANHO_MAX_CORPO) return erro(413, 'Pedido demasiado grande.');
  try {
    return bruto === '' ? {} : JSON.parse(bruto);
  } catch {
    return erro(400, 'JSON inválido.');
  }
}

async function sha256(texto: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const declaracaoAuditoria = (env: Env, email: string, r: Registo) =>
  env.DB.prepare('INSERT INTO auditoria (quando, email, acao, antes, depois) VALUES (?1, ?2, ?3, ?4, ?5)').bind(
    agoraIso(),
    email,
    r.acao,
    r.antes === undefined ? null : JSON.stringify(r.antes),
    r.depois === undefined ? null : JSON.stringify(r.depois),
  );

export async function escrever<S extends v.GenericSchema>(
  env: Env,
  pedido: Request,
  u: Utilizador,
  opcoes: OpcoesEscrita<S>,
): Promise<Response> {
  const recusa = verificarOrigem(pedido);
  if (recusa) return recusa;

  if (env.LIMITE_ADMIN) {
    const { success } = await env.LIMITE_ADMIN.limit({ key: u.email });
    if (!success) return erro(429, 'Demasiados pedidos. Espera um minuto.', { 'Retry-After': '60' });
  }

  let chave: string | null = null;
  if (!opcoes.semIdempotencia) {
    const k = pedido.headers.get('Idempotency-Key');
    if (!k || !CHAVE_VALIDA.test(k)) return erro(400, 'Falta o cabeçalho Idempotency-Key (16 a 100 caracteres).');
    chave = await sha256(`${u.email}\n${new URL(pedido.url).pathname}\n${k}`);
  }

  const corpo = await lerCorpo(pedido);
  if (corpo instanceof Response) return corpo;
  const valido = v.safeParse(opcoes.esquema, corpo);
  if (!valido.success) {
    return erro(400, `Dados inválidos: ${valido.issues.map((i) => i.message).join('; ')}`);
  }

  const agoraS = Math.floor(Date.now() / 1000);
  if (chave) {
    // Reserva a chave. Se já existir: devolve a resposta guardada, ou 409 se ainda estiver em curso.
    const reserva = await env.DB.prepare(
      `INSERT INTO idempotencia (chave, resposta, criado_em) VALUES (?1, NULL, ?2)
       ON CONFLICT (chave) DO UPDATE SET criado_em = excluded.criado_em
       WHERE idempotencia.resposta IS NULL AND idempotencia.criado_em < ?3`,
    )
      .bind(chave, agoraS, agoraS - EM_CURSO_MAX_S)
      .run();
    if (!reserva.meta.changes) {
      const antiga = await env.DB.prepare('SELECT resposta FROM idempotencia WHERE chave = ?1')
        .bind(chave)
        .first<{ resposta: string | null }>();
      if (!antiga?.resposta) return erro(409, 'Este pedido ainda está a ser tratado.');
      const { estado, corpo: guardado } = JSON.parse(antiga.resposta) as { estado: number; corpo: unknown };
      return json(estado, guardado, { 'Idempotent-Replayed': 'true' });
    }
  }

  let resultado: ResultadoEscrita;
  try {
    resultado = await opcoes.executar(valido.output, u);
  } catch (e) {
    if (chave) await env.DB.prepare('DELETE FROM idempotencia WHERE chave = ?1').bind(chave).run();
    console.error('escrita falhou', e);
    return erro(500, 'Não foi possível gravar. Tenta outra vez.');
  }

  // Recusas (4xx) não escrevem nem ficam guardadas: o mesmo pedido pode repetir-se depois de corrigido.
  if (resultado.estado >= 400) {
    if (chave) await env.DB.prepare('DELETE FROM idempotencia WHERE chave = ?1').bind(chave).run();
    return json(resultado.estado, resultado.corpo, resultado.cabecalhos);
  }

  const lote = [...resultado.declaracoes];
  if (resultado.registo) lote.push(declaracaoAuditoria(env, u.email, resultado.registo));
  if (chave) {
    lote.push(
      env.DB.prepare('UPDATE idempotencia SET resposta = ?1 WHERE chave = ?2').bind(
        JSON.stringify({ estado: resultado.estado, corpo: resultado.corpo }),
        chave,
      ),
      env.DB.prepare('DELETE FROM idempotencia WHERE criado_em < ?1').bind(agoraS - IDEMPOTENCIA_TTL_S),
    );
  }
  if (lote.length) {
    try {
      await env.DB.batch(lote);
    } catch (e) {
      if (chave) await env.DB.prepare('DELETE FROM idempotencia WHERE chave = ?1').bind(chave).run();
      console.error('batch falhou', e);
      return erro(500, 'Não foi possível gravar. Tenta outra vez.');
    }
  }
  return json(resultado.estado, resultado.corpo, resultado.cabecalhos);
}
