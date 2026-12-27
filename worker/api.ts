// /api/*
//   GET  /api/estado                      público, só leitura, cache de 5 s (fase e resumo)
//   GET  /api/aovivo                      público, WebSocket do direto (só recebe)
//   GET  /api/previsualizacao.css         público, estilo da faixa de pré-visualização
//   GET  /api/torneio                     público, só leitura, cache de 5 s: equipas, jogos,
//                                         classificações e plantéis (vazio em 'pre-sorteio')
//   GET  /api/cores.css                   público, cache de 5 s: cor de cada equipa (classes .eq-<id>)
//   GET  /api/jogador/<id>                público, cache de 5 s: posição, suspensão, fichas e golos/cartões do jogador
//   GET  /api/jogo/<ref>                  público, cache de 5 s: cronologia do jogo (sem anulações) e fichas de jogo
//   GET  /api/calendario/<ref>.ics        público, cache de 5 s: o jogo para o calendário (hora de Lisboa)
//   GET  /api/admin/painel                admin: quem sou, fase, pré-visualização, dados de teste, registo
//   GET  /api/admin/eu                    qualquer perfil: email e perfil
//   GET  /api/admin/auditoria?antes=ID    admin: registo de alterações (paginado)
//   POST /api/admin/fase                  admin: muda a fase (com confirmação)
//   POST /api/admin/previsualizacao       admin: "ver como" (cookie assinado) ou parar
//   POST /api/admin/teste/carregar        admin: exemplo só em 'pre-sorteio'; jogo a fingir também em 'torneio'
//                                         (nunca com um jogo real a decorrer)
//   POST /api/admin/teste/apagar          admin, em qualquer fase
//   GET  /api/admin/mesa[?jogo=ID]        mesa e admin: lista de jogos, ou o jogo com plantéis e acontecimentos
//   POST /api/admin/relogio               mesa e admin: relógio do jogo (começar, pausar, intervalo, terminar…)
//   POST /api/admin/eventos               mesa e admin: acontecimentos dos jogos (ou anulação)
//   POST /api/admin/ficha                 mesa e admin: ficha de jogo (guardar, juntar outro jogador, apagar)
//   POST /api/admin/mvp                   mesa e admin: MVP do jogo (só terminado; só jogadores da ficha; null tira)
//   GET  /api/admin/rececao[?dia|?jogo]   receção, mesa e admin: jogos do dia, ou o jogo (plantéis, ficha, receção)
//   POST /api/admin/rececao/gravar        receção, mesa e admin: check-in, ou a ficha de jogo com treinador, delegado e extras
//   GET  /api/admin/boletim?ref=|?jogo=   receção, mesa e admin: dados do boletim de jogo (no-store)
//   POST /api/admin/cervejas              bar e admin: cervejas (ou anulação)
//   POST /api/admin/cervejas/dia          só admin: Taça do Bar, registo do dia (soma por equipa) ou a sua anulação
//   GET  /api/admin/bar                   bar e admin: equipas, totais, últimos 20 registos e registos do dia
//   GET  /api/admin/jogadores             admin: nomes completos e curtos dos jogadores
//   POST /api/admin/jogadores/nome-curto  admin: editar o nome curto de um jogador
//   GET  /api/admin/eliminatorias         admin: rascunho, regra publicada, como ficam os lugares e empates por sortear
//   POST /api/admin/eliminatorias/guardar admin: guarda o rascunho; com publicar, cria/atualiza os jogos
//   POST /api/admin/sorteio               admin: ordem escolhida para um empate que só se resolve por sorteio
import { CACHE_CURTA, daCache } from './cache-paginas';
import * as v from 'valibot';
import { autenticar } from './acesso';
import { escrever } from './escrita';
import { esquecerFase, faseAtual } from './fase';
import {
  CSS_FAIXA,
  cookieApagar,
  cookieCriar,
  previsualizacao,
  previsualizacaoAssinada,
  previsualizacaoDisponivel,
  temCookiePrevisualizacao,
} from './previsualizacao';
import { agoraIso, erro, json, texto } from './respostas';
import { esquemaCerveja, esquemaEvento, painelBar, registarCerveja, registarEvento } from './registos';
import { cronologiaDe, fichasDe } from './torneio';
import { lerCopia } from './copia';
import { calendarioJogo, encontrarJogo } from './paginas';
import { RE_JOGO } from './enderecos';
import { contarTeste, declaracoesApagar, declaracoesCarregar, declaracoesJogoAFingir } from './teste';
import { jogoMesa, listaMesa } from './mesa';
import { esquemaFicha, mudarFicha } from './fichas';
import { esquemaMvp, mudarMvp } from './mvp';
import { desclassificar, esquemaDesclassificar, listaDesclassificar } from './desclassificar';
import { lerPremios } from './premios';
import { esquemaDia, lotesDoDia, registarDia } from './bar-dia';
import { lerJogador, RE_ID_JOGADOR } from './jogador';
import { esquemaRececao, jogoRececao, listaRececao, mudarRececao } from './rececao';
import { dadosBoletim } from './boletim';
import { escolherSorteio, esquemaGuardarRegra, esquemaSorteio, guardarRegra, painelEliminatorias, preencherEliminatorias } from './eliminatorias-admin';
import { esquemaRelogio, mudarRelogio } from './relogio';
import { esquemaNomeCurto, mudarNomeCurto, painelJogadores } from './jogadores-admin';
import { FASES, FASES_PREVISUALIZAVEIS, type Env, type Perfil } from './tipos';


function metodo(pedido: Request, permitidos: string[]): Response | null {
  return permitidos.includes(pedido.method)
    ? null
    : erro(405, 'Método não permitido.', { Allow: permitidos.join(', ') });
}

async function resumo(env: Env, comTeste: boolean) {
  const filtro = comTeste ? '' : ' WHERE teste = 0';
  const r = await env.DB.prepare(
    `SELECT (SELECT count(*) FROM equipas${filtro}) AS equipas, (SELECT count(*) FROM jogos${filtro}) AS jogos`,
  ).first<{ equipas: number; jogos: number }>();
  return { equipas: r?.equipas ?? 0, jogos: r?.jogos ?? 0 };
}

async function estado(pedido: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const m = metodo(pedido, ['GET', 'HEAD']);
  if (m) return m;
  // Com o cookie de pré-visualização: nunca a cache partilhada, e resposta privada.
  if (temCookiePrevisualizacao(pedido)) {
    const ver = await previsualizacao(env, pedido);
    const corpo = ver
      ? { fase: ver, previsualizacao: true, ...(await resumo(env, true)), atualizado: agoraIso() }
      : { fase: await faseAtual(env), previsualizacao: false, ...(await resumo(env, false)), atualizado: agoraIso() };
    return json(200, corpo, { 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
  }
  const cache = caches.default;
  const chave = new Request(new URL('/api/estado', pedido.url).toString(), { method: 'GET' });
  const guardada = await daCache(chave);
  if (guardada) return guardada;
  const fase = await faseAtual(env);
  let corpoResumo = { equipas: 0, jogos: 0 };
  try {
    corpoResumo = await resumo(env, false);
  } catch (e) {
    console.error('estado: resumo indisponível', e);
  }
  const resposta = json(
    200,
    { fase, previsualizacao: false, ...corpoResumo, atualizado: agoraIso() },
    { 'Cache-Control': CACHE_CURTA, Vary: 'Cookie' },
  );
  ctx.waitUntil(cache.put(chave, resposta.clone()));
  return resposta;
}

/**
 * Fase que este pedido vê: a da pré-visualização (cookie válido de um administrador) ou a do site.
 * Com qualquer cookie de pré-visualização (válido ou não), a resposta nunca vai para a cache partilhada.
 */
async function contexto(pedido: Request, env: Env) {
  if (temCookiePrevisualizacao(pedido)) {
    const ver = await previsualizacao(env, pedido);
    return { fase: ver ?? (await faseAtual(env)), previsualizacao: ver !== null, privado: true };
  }
  return { fase: await faseAtual(env), previsualizacao: false, privado: false };
}

/** Leitura pública com cache curta no Cloudflare (5 s + stale-while-revalidate), exceto com o cookie. */
async function leituraPublica(
  pedido: Request,
  ctx: ExecutionContext,
  privado: boolean,
  gerar: () => Promise<Response>,
): Promise<Response> {
  if (privado) {
    const r = await gerar();
    r.headers.set('Cache-Control', 'private, no-store');
    r.headers.set('Vary', 'Cookie');
    return r;
  }
  const url = new URL(pedido.url);
  // ?v=<versão> (do direto): outra entrada na cache, para não ficar com a resposta de antes da mudança.
  const versao = url.searchParams.get('v');
  const caminho = versao && /^\d{1,15}$/.test(versao) ? `${url.pathname}?v=${versao}` : url.pathname;
  const chave = new Request(new URL(caminho, url.origin).toString(), { method: 'GET' });
  const guardada = await daCache(chave);
  if (guardada) return guardada;
  const r = await gerar();
  r.headers.set('Cache-Control', CACHE_CURTA);
  r.headers.set('Vary', 'Cookie');
  if (r.status === 200) ctx.waitUntil(caches.default.put(chave, r.clone()));
  return r;
}

async function torneioPublico(pedido: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const m = metodo(pedido, ['GET', 'HEAD']);
  if (m) return m;
  const c = await contexto(pedido, env);
  return leituraPublica(pedido, ctx, c.privado, async () => {
    // Antes da troca de fase, os dados do torneio não saem (só em pré-visualização).
    if (c.fase === 'pre-sorteio') return json(200, { fase: c.fase, previsualizacao: false, atualizado: agoraIso() });
    const { dados } = await lerCopia(env, c.previsualizacao);
    return json(200, { fase: c.fase, previsualizacao: c.previsualizacao, atualizado: agoraIso(), ...dados });
  });
}

/**
 * Dados públicos de um jogador (GET /api/jogador/<id>): posição, suspensão, fichas e acontecimentos.
 * Como as páginas: 404 antes da fase 'torneio' e para jogadores que não são públicos (os de teste só
 * na pré-visualização). Cache de 5 s, como /api/jogo.
 */
async function porJogador(pedido: Request, env: Env, ctx: ExecutionContext, caminho: string): Promise<Response> {
  const m = metodo(pedido, ['GET', 'HEAD']);
  if (m) return m;
  if (!RE_ID_JOGADOR.test(caminho)) return erro(404, 'Esse jogador não existe.');
  const c = await contexto(pedido, env);
  if (c.fase === 'pre-sorteio') return erro(404, 'Esse jogador não existe.');
  return leituraPublica(pedido, ctx, c.privado, async () => {
    const d = lerJogador(await lerCopia(env, c.previsualizacao), Number(caminho));
    return d ? json(200, d) : erro(404, 'Esse jogador não existe.');
  });
}

/**
 * Cronologia de um jogo (GET /api/jogo/<ref>) ou o seu .ics (GET /api/calendario/<ref>.ics).
 * Como as páginas: 404 antes da fase 'torneio' (fora da pré-visualização) e para jogos que não existem.
 */
async function porJogo(pedido: Request, env: Env, ctx: ExecutionContext, tipo: 'cronologia' | 'ics', caminho: string): Promise<Response> {
  const m = metodo(pedido, ['GET', 'HEAD']);
  if (m) return m;
  if (!RE_JOGO.test(caminho)) return erro(404, 'Esse jogo não existe.');
  const c = await contexto(pedido, env);
  if (c.fase === 'pre-sorteio') return erro(404, 'Esse jogo não existe.');
  return leituraPublica(pedido, ctx, c.privado, async () => {
    const lidos = await lerCopia(env, c.previsualizacao);
    const j = encontrarJogo(lidos, caminho);
    if (!j?.ref) return erro(404, 'Esse jogo não existe.');
    if (tipo === 'cronologia') {
      // Ficha de jogo: só o id do jogador e o número desse jogo (o nome curto vem do /api/torneio).
      return json(200, { jogo: j.id, cronologia: cronologiaDe(lidos.extras, j.id), fichas: fichasDe(lidos.extras, j.id) });
    }
    return texto(200, calendarioJogo(lidos, j), 'text/calendar; charset=utf-8', {
      'Content-Disposition': `attachment; filename="jogo-${caminho}.ics"`,
    });
  });
}

/** Luminância relativa (WCAG) de #RRGGBB. */
/** A partir daqui (0 a 1) a cor da equipa é "clara" e o emblema leva contorno. */
const LUMINANCIA_CLARA = 0.75;

function luminancia(cor: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(cor.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Texto (sigla) branco ou escuro, o que tiver mais contraste com a cor da equipa. */
export function corDoTexto(cor: string): string {
  const l = luminancia(cor);
  const contrasteBranco = 1.05 / (l + 0.05);
  const contrasteEscuro = (l + 0.05) / (luminancia('#2A1418') + 0.05);
  return contrasteBranco >= contrasteEscuro ? '#FFFFFF' : '#2A1418';
}

async function coresCss(pedido: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const m = metodo(pedido, ['GET', 'HEAD']);
  if (m) return m;
  const c = await contexto(pedido, env);
  return leituraPublica(pedido, ctx, c.privado, async () => {
    let css = '';
    if (c.fase !== 'pre-sorteio') {
      const r = await env.DB.prepare(`SELECT id, cor FROM equipas${c.previsualizacao ? '' : ' WHERE teste = 0'}`).all<{
        id: number;
        cor: string;
      }>();
      // A cor vem da base de dados já validada (#RRGGBB, CHECK na migração); volta a validar-se aqui.
      css = r.results
        .filter((e) => /^#[0-9A-Fa-f]{6}$/.test(e.cor) && Number.isInteger(e.id))
        .map((e) => {
          // Cores de luminância alta (ex.: #FFFFFF, #F4F4F4): contorno de 1px na cor das linhas da
          // tabela, para o emblema não desaparecer no fundo claro. Outline (não box-shadow), para não
          // tirar o anel branco que alguns emblemas têm.
          const contorno = luminancia(e.cor) >= LUMINANCIA_CLARA ? 'outline:1px solid var(--linha)!important;outline-offset:-1px;' : '';
          return `.eq-${e.id}.eq-${e.id}{--cor:${e.cor}!important;color:${corDoTexto(e.cor)}!important;${contorno}}`;
        })
        .join('\n');
    }
    return texto(200, `${css}\n`, 'text/css; charset=utf-8');
  });
}

async function aoVivo(pedido: Request, env: Env): Promise<Response> {
  const m = metodo(pedido, ['GET']);
  if (m) return m;
  const origem = pedido.headers.get('Origin');
  if (origem && origem !== new URL(pedido.url).origin) return erro(403, 'Origem não autorizada.');
  if (pedido.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return erro(426, 'Só WebSocket.');
  const cabecalhos = new Headers({ Upgrade: 'websocket', Connection: 'Upgrade' });
  for (const h of ['Sec-WebSocket-Key', 'Sec-WebSocket-Version', 'Sec-WebSocket-Extensions']) {
    const valor = pedido.headers.get(h);
    if (valor) cabecalhos.set(h, valor);
  }
  cabecalhos.set('X-Ip-Cliente', pedido.headers.get('CF-Connecting-IP') ?? 'desconhecido');
  const stub = env.AO_VIVO.get(env.AO_VIVO.idFromName('torneio'));
  return stub.fetch(new Request('https://aovivo/ligar', { headers: cabecalhos }));
}

// ---- Admin -----------------------------------------------------------------------------------

const esquemaFase = v.pipe(
  v.strictObject({ fase: v.picklist(FASES), confirmar: v.picklist(FASES) }),
  v.check((d) => d.fase === d.confirmar, 'A confirmação não coincide com a fase escolhida.'),
);
const esquemaPrevisualizacao = v.strictObject({ fase: v.nullable(v.picklist(FASES_PREVISUALIZAVEIS)) });
const esquemaVazio = v.strictObject({});
/** "exemplo": 16 equipas e 32 jogos (ver o site cheio); "jogo": o jogo a fingir (mesa e formação). */
const esquemaCarregarTeste = v.strictObject({ conjunto: v.optional(v.picklist(['exemplo', 'jogo'])) });

interface Rota {
  metodo: 'GET' | 'POST';
  perfis: readonly Perfil[];
}
const ROTAS_ADMIN: Record<string, Rota> = {
  '/api/admin/eu': { metodo: 'GET', perfis: ['admin', 'mesa', 'bar', 'rececao'] },
  '/api/admin/painel': { metodo: 'GET', perfis: ['admin'] },
  '/api/admin/auditoria': { metodo: 'GET', perfis: ['admin'] },
  '/api/admin/fase': { metodo: 'POST', perfis: ['admin'] },
  '/api/admin/previsualizacao': { metodo: 'POST', perfis: ['admin'] },
  '/api/admin/teste/carregar': { metodo: 'POST', perfis: ['admin'] },
  '/api/admin/teste/apagar': { metodo: 'POST', perfis: ['admin'] },
  '/api/admin/mesa': { metodo: 'GET', perfis: ['admin', 'mesa'] },
  '/api/admin/relogio': { metodo: 'POST', perfis: ['admin', 'mesa'] },
  '/api/admin/eventos': { metodo: 'POST', perfis: ['admin', 'mesa'] },
  '/api/admin/ficha': { metodo: 'POST', perfis: ['admin', 'mesa'] },
  '/api/admin/mvp': { metodo: 'POST', perfis: ['admin', 'mesa'] },
  '/api/admin/desclassificar': { metodo: 'POST', perfis: ['admin'] },
  '/api/admin/equipas-desclassificar': { metodo: 'GET', perfis: ['admin'] },
  '/api/admin/premios': { metodo: 'GET', perfis: ['admin'] },
  '/api/admin/rececao': { metodo: 'GET', perfis: ['admin', 'mesa', 'rececao'] },
  '/api/admin/rececao/gravar': { metodo: 'POST', perfis: ['admin', 'mesa', 'rececao'] },
  '/api/admin/boletim': { metodo: 'GET', perfis: ['admin', 'mesa', 'rececao'] },
  '/api/admin/cervejas': { metodo: 'POST', perfis: ['admin', 'bar'] },
  '/api/admin/cervejas/dia': { metodo: 'POST', perfis: ['admin'] },
  '/api/admin/bar': { metodo: 'GET', perfis: ['admin', 'bar'] },
  '/api/admin/jogadores': { metodo: 'GET', perfis: ['admin'] },
  '/api/admin/jogadores/nome-curto': { metodo: 'POST', perfis: ['admin'] },
  '/api/admin/eliminatorias': { metodo: 'GET', perfis: ['admin'] },
  '/api/admin/eliminatorias/guardar': { metodo: 'POST', perfis: ['admin'] },
  '/api/admin/sorteio': { metodo: 'POST', perfis: ['admin'] },
};

async function auditoria(env: Env, antes: number | null, limite = 30) {
  const r = await env.DB.prepare(
    `SELECT id, quando, email, acao, antes, depois FROM auditoria
     WHERE ?1 IS NULL OR id < ?1 ORDER BY id DESC LIMIT ?2`,
  )
    .bind(antes, limite)
    .all<{ id: number; quando: string; email: string; acao: string; antes: string | null; depois: string | null }>();
  return r.results;
}

async function adminRota(pedido: Request, env: Env, caminho: string): Promise<Response> {
  const rota = ROTAS_ADMIN[caminho];
  // Primeiro a autenticação (sem JWT válido: 401, mesmo em endereços que não existem).
  const acesso = await autenticar(env, pedido, rota?.perfis);
  if (!acesso.ok) {
    return acesso.estado === 401
      ? erro(401, 'Sem sessão válida do Cloudflare Access.')
      : erro(403, 'O teu perfil não permite esta ação.');
  }
  if (!rota) return erro(404, 'Não existe.');
  const m = metodo(pedido, [rota.metodo]);
  if (m) return m;
  const u = acesso.utilizador;
  const url = new URL(pedido.url);

  switch (caminho) {
    case '/api/admin/eu':
      return json(200, u);

    case '/api/admin/painel': {
      const assinada = await previsualizacaoAssinada(env, pedido);
      return json(200, {
        eu: u,
        fase: await faseAtual(env),
        previsualizacao: assinada && assinada.e === u.email ? assinada.f : null,
        previsualizacaoDisponivel: await previsualizacaoDisponivel(env),
        teste: await contarTeste(env),
        auditoria: await auditoria(env, null),
      });
    }

    case '/api/admin/auditoria': {
      const a = url.searchParams.get('antes');
      const antes = a && /^\d{1,12}$/.test(a) ? Number(a) : null;
      return json(200, { auditoria: await auditoria(env, antes) });
    }

    case '/api/admin/fase':
      return escrever(env, pedido, u, {
        esquema: esquemaFase,
        executar: async ({ fase }) => {
          esquecerFase();
          const antes = await faseAtual(env);
          if (fase === antes) return { estado: 200, corpo: { fase, mudou: false }, declaracoes: [] };
          // Com dados de teste carregados não se muda de fase (em nenhuma): apagam-se primeiro.
          const t = await contarTeste(env);
          if (t.total > 0) {
            return {
              estado: 409,
              corpo: { erro: 'Há dados de teste carregados. Apaga-os antes de mudar de fase.' },
              declaracoes: [],
            };
          }
          esquecerFase();
          return {
            estado: 200,
            corpo: { fase, mudou: true },
            declaracoes: [env.DB.prepare("UPDATE config SET valor = ?1 WHERE chave = 'fase'").bind(fase)],
            registo: { acao: 'fase', antes: { fase: antes }, depois: { fase } },
          };
        },
      }).finally(esquecerFase);

    case '/api/admin/previsualizacao':
      return escrever(env, pedido, u, {
        esquema: esquemaPrevisualizacao,
        semIdempotencia: true,
        executar: async ({ fase }) => {
          if (fase === null) {
            return {
              estado: 200,
              corpo: { previsualizacao: null },
              declaracoes: [],
              registo: { acao: 'previsualizacao', depois: { fase: null } },
              cabecalhos: { 'Set-Cookie': cookieApagar() },
            };
          }
          const cookie = await cookieCriar(env, fase, u.email);
          if (!cookie) {
            return { estado: 503, corpo: { erro: 'Pré-visualização indisponível (falta o segredo).' }, declaracoes: [] };
          }
          return {
            estado: 200,
            corpo: { previsualizacao: fase },
            declaracoes: [],
            registo: { acao: 'previsualizacao', depois: { fase } },
            cabecalhos: { 'Set-Cookie': cookie },
          };
        },
      });

    case '/api/admin/teste/carregar':
    case '/api/admin/teste/apagar': {
      const carregar = caminho.endsWith('/carregar');
      return escrever(env, pedido, u, {
        esquema: carregar ? esquemaCarregarTeste : esquemaVazio,
        executar: async (d: { conjunto?: 'exemplo' | 'jogo' }) => {
          const conjunto = d.conjunto ?? 'exemplo';
          esquecerFase();
          const fase = await faseAtual(env);
          if (carregar) {
            const permitido = fase === 'pre-sorteio' || (conjunto === 'jogo' && fase === 'torneio');
            if (!permitido) {
              return {
                estado: 409,
                corpo: {
                  erro:
                    conjunto === 'jogo'
                      ? 'O jogo a fingir só se carrega em "Antes do sorteio" ou em "Torneio".'
                      : 'O exemplo completo só se carrega em "Antes do sorteio".',
                },
                declaracoes: [],
              };
            }
            const real = await env.DB.prepare(
              "SELECT ref FROM jogos WHERE teste = 0 AND estado IN ('a-decorrer', 'intervalo') LIMIT 1",
            ).first<{ ref: string | null }>();
            if (real) {
              return {
                estado: 409,
                corpo: { erro: `Há um jogo real a decorrer (${real.ref ?? 'sem referência'}): os dados de teste carregam-se depois.` },
                declaracoes: [],
              };
            }
          }
          const antes = await contarTeste(env);
          if (carregar && antes.total > 0) {
            return { estado: 409, corpo: { erro: 'Os dados de teste já estão carregados.' }, declaracoes: [] };
          }
          if (!carregar && antes.total === 0) {
            return { estado: 200, corpo: { apagados: 0 }, declaracoes: [] };
          }
          return {
            estado: 200,
            corpo: carregar ? { carregado: conjunto } : { apagados: antes.total },
            declaracoes: carregar
              ? conjunto === 'jogo'
                ? declaracoesJogoAFingir(env)
                : declaracoesCarregar(env, u.email, agoraIso())
              : declaracoesApagar(env),
            registo: { acao: carregar ? `teste/carregar/${conjunto}` : 'teste/apagar', antes },
          };
        },
      });
    }

    case '/api/admin/mesa': {
      const j = url.searchParams.get('jogo');
      if (j === null) return json(200, await listaMesa(env), { 'Cache-Control': 'private, no-store' });
      if (!/^\d{1,10}$/.test(j)) return erro(400, 'Jogo inválido.');
      const dados = await jogoMesa(env, Number(j));
      return dados ? json(200, dados, { 'Cache-Control': 'private, no-store' }) : erro(404, 'Esse jogo não existe.');
    }

    case '/api/admin/relogio':
      return escrever(env, pedido, u, { esquema: esquemaRelogio, executar: (d) => mudarRelogio(env, u, d) });

    case '/api/admin/eventos':
      return escrever(env, pedido, u, { esquema: esquemaEvento, executar: (d) => registarEvento(env, u, d) });

    case '/api/admin/ficha':
      return escrever(env, pedido, u, { esquema: esquemaFicha, executar: (d) => mudarFicha(env, u, d) });

    case '/api/admin/mvp':
      return escrever(env, pedido, u, { esquema: esquemaMvp, executar: (d) => mudarMvp(env, u, d) });

    case '/api/admin/premios':
      return json(200, await lerPremios(env), { 'Cache-Control': 'private, no-store' });

    case '/api/admin/equipas-desclassificar':
      return json(200, await listaDesclassificar(env), { 'Cache-Control': 'private, no-store' });

    case '/api/admin/desclassificar':
      return escrever(env, pedido, u, { esquema: esquemaDesclassificar, executar: (d) => desclassificar(env, u, d) });

    case '/api/admin/rececao': {
      const j = url.searchParams.get('jogo');
      if (j === null) {
        const dia = url.searchParams.get('dia');
        return json(200, await listaRececao(env, dia && /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia : null), { 'Cache-Control': 'private, no-store' });
      }
      if (!/^\d{1,10}$/.test(j)) return erro(400, 'Jogo inválido.');
      const dados = await jogoRececao(env, Number(j));
      return dados ? json(200, dados, { 'Cache-Control': 'private, no-store' }) : erro(404, 'Esse jogo não existe.');
    }

    case '/api/admin/rececao/gravar':
      return escrever(env, pedido, u, { esquema: esquemaRececao, executar: (d) => mudarRececao(env, u, d) });

    case '/api/admin/boletim': {
      const dados = await dadosBoletim(env, url.searchParams.get('ref'), url.searchParams.get('jogo'));
      return dados ? json(200, dados, { 'Cache-Control': 'private, no-store' }) : erro(404, 'Esse jogo não existe.', { 'Cache-Control': 'private, no-store' });
    }

    case '/api/admin/cervejas':
      return escrever(env, pedido, u, { esquema: esquemaCerveja, executar: (d) => registarCerveja(env, u, d) });

    case '/api/admin/cervejas/dia':
      return escrever(env, pedido, u, { esquema: esquemaDia, executar: (d) => registarDia(env, u, d) });

    case '/api/admin/bar':
      return json(200, { ...(await painelBar(env)), lotes: await lotesDoDia(env) }, { 'Cache-Control': 'private, no-store' });

    case '/api/admin/eliminatorias':
      return json(200, await painelEliminatorias(env), { 'Cache-Control': 'private, no-store' });

    case '/api/admin/eliminatorias/guardar':
      return escrever(env, pedido, u, { esquema: esquemaGuardarRegra, executar: (d) => guardarRegra(env, u, d) });

    case '/api/admin/sorteio':
      return escrever(env, pedido, u, { esquema: esquemaSorteio, executar: (d) => escolherSorteio(env, u, d) });

    case '/api/admin/jogadores':
      return json(200, await painelJogadores(env), { 'Cache-Control': 'private, no-store' });

    case '/api/admin/jogadores/nome-curto':
      return escrever(env, pedido, u, { esquema: esquemaNomeCurto, executar: (d) => mudarNomeCurto(env, d) });
  }
  return erro(404, 'Não existe.');
}

/** Escritas que mudam o que o público vê: depois de gravadas, o direto avisa as páginas abertas. */
const MUDAM_O_SITE = new Set([
  '/api/admin/eventos',
  '/api/admin/ficha',
  '/api/admin/mvp',
  '/api/admin/desclassificar',
  '/api/admin/rececao/gravar',
  '/api/admin/jogadores/nome-curto',
  '/api/admin/cervejas',
  '/api/admin/cervejas/dia',
  '/api/admin/relogio',
  '/api/admin/fase',
  '/api/admin/teste/carregar',
  '/api/admin/teste/apagar',
  '/api/admin/eliminatorias/guardar',
  '/api/admin/sorteio',
]);
/** Escritas que podem mudar classificações ou resultados: a seguir, preenchem-se os lugares das eliminatórias. */
const MUDAM_LUGARES = new Set(['/api/admin/desclassificar', '/api/admin/eventos', '/api/admin/relogio', '/api/admin/eliminatorias/guardar', '/api/admin/sorteio']);

/**
 * Depois de uma escrita: deita fora a cópia pronta do torneio e avisa as páginas ligadas ao direto
 * (voltam a pedir /api/torneio?v=<versão nova>, que passa a cache de 5 s).
 */
export async function avisarDireto(env: Env, versao = Date.now()): Promise<void> {
  try {
    await env.AO_VIVO.get(env.AO_VIVO.idFromName('torneio')).mudou(versao);
  } catch (e) {
    console.error('direto: aviso falhou (as páginas apanham a mudança na consulta seguinte)', e);
  }
}

async function admin(pedido: Request, env: Env, caminho: string, ctx: ExecutionContext): Promise<Response> {
  const r = await adminRota(pedido, env, caminho);
  if (pedido.method === 'POST' && MUDAM_O_SITE.has(caminho) && r.status >= 200 && r.status < 300 && !r.headers.has('Idempotent-Replayed')) {
    if (MUDAM_LUGARES.has(caminho)) {
      // Antes de responder: quem lê a seguir (a mesa, o admin) já vê os lugares preenchidos.
      try {
        await preencherEliminatorias(env, 'automático');
      } catch (e) {
        console.error('eliminatórias: preenchimento falhou (volta a tentar na escrita seguinte)', e);
      }
    }
    // Antes de responder: quem lê a seguir (a mesa, o admin, o público) já não apanha a cópia antiga.
    await avisarDireto(env);
  }
  return r;
}

export async function api(pedido: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const r = await apiRota(pedido, env, ctx);
  // A API não é para indexar (também está no robots.txt).
  if (!r.headers.has('X-Robots-Tag') && r.status !== 101) {
    try {
      r.headers.set('X-Robots-Tag', 'noindex');
    } catch {
      // cabeçalhos imutáveis (resposta da cache): segue sem
    }
  }
  return r;
}

async function apiRota(pedido: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const caminho = new URL(pedido.url).pathname.replace(/\/+$/, '') || '/';
  if (caminho === '/api/admin' || caminho.startsWith('/api/admin/')) return admin(pedido, env, caminho, ctx);
  if (caminho === '/api/estado') return estado(pedido, env, ctx);
  if (caminho === '/api/aovivo') return aoVivo(pedido, env);
  if (caminho === '/api/torneio') return torneioPublico(pedido, env, ctx);
  if (caminho === '/api/cores.css') return coresCss(pedido, env, ctx);
  if (caminho.startsWith('/api/jogador/')) return porJogador(pedido, env, ctx, caminho.slice('/api/jogador/'.length));
  if (caminho.startsWith('/api/jogo/')) return porJogo(pedido, env, ctx, 'cronologia', caminho.slice('/api/jogo/'.length));
  const ics = /^\/api\/calendario\/([^/]+)\.ics$/.exec(caminho);
  if (ics) return porJogo(pedido, env, ctx, 'ics', ics[1]);
  if (caminho === '/api/previsualizacao.css') {
    const m = metodo(pedido, ['GET', 'HEAD']);
    if (m) return m;
    return texto(200, CSS_FAIXA, 'text/css; charset=utf-8', { 'Cache-Control': 'public, max-age=3600' });
  }
  return erro(404, 'Não existe.');
}

