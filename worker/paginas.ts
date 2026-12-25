// Páginas de cada equipa (/equipas/<slug>) e de cada jogo (/jogos/<ref>), na fase 'torneio' (ou em
// pré-visualização). Há um só ficheiro estático por tipo (o "modelo", em /v/torneio/equipas/modelo/
// e /v/torneio/jogos/modelo/); o Worker:
// 1. valida o formato do endereço (regex) e confirma na D1 que a equipa ou o jogo existe (senão 404);
// 2. serve o modelo com o título e as meta Open Graph da equipa ou do jogo (HTMLRewriter: só o
//    <title>, as meta e o canonical; os <script> e <style> ficam iguais, por isso a CSP também);
// 3. guarda a resposta pública na cache do Cloudflare durante 5 s (como o /api/torneio).
// A página pede os dados a /api/torneio (e a cronologia a /api/jogo/<ref>) depois de abrir.
// Também aqui: o calendário de um jogo (.ics, hora de Lisboa) e a cronologia pública.
import { CACHE_CURTA, daCache, semCondicoes } from './cache-paginas';
import { PREFIXO_VERSOES } from './caminhos';
import { minutosDoJogo, torneio } from '../src/data/torneio';
import { caminhoJogo, enderecoEquipa, enderecoJogo, RE_JOGO, slugValido, SLUGS_ANTIGOS } from './enderecos';
import { nomeJogo } from './eliminatorias';
import { enderecoGrupo, letraDeCaminho } from './grupo-dados';
import { enderecoJogador, RE_ID_JOGADOR } from './jogador-dados';
import { faseDoJogo, partesLisboa, quandoCurto, semHora } from './textos-jogo';
import { lerCopia } from './copia';
import { type lerTorneioCompleto, type DadosTorneio, type EquipaPublica, type JogoPublico } from './torneio';
import type { Env, Fase } from './tipos';

const ORIGEM = 'https://aradafutsalcup.pt';
const MODELOS = { equipa: '/v/torneio/equipas/modelo/', jogo: '/v/torneio/jogos/modelo/', grupo: '/v/torneio/grupos/modelo/', jogador: '/v/torneio/jogadores/modelo/' } as const;

export type Rota = { tipo: 'equipa'; chave: string } | { tipo: 'jogo'; chave: string } | { tipo: 'grupo'; chave: string } | { tipo: 'jogador'; chave: string };

/**
 * /equipas/<x> ou /jogos/<x> (com ou sem barra final). Devolve a rota se o formato for válido,
 * 'invalida' se o endereço for destes tipos mas mal formado, ou null se não for uma página destas.
 * O caminho chega como veio no pedido (codificado): "%", maiúsculas, pontos ou barras a mais não passam.
 */
export function rotaDinamica(pathname: string): Rota | 'invalida' | null {
  const m = /^\/(equipas|jogos|grupos|jogadores)\/(.+)$/.exec(pathname);
  if (!m) return null;
  const chave = m[2].endsWith('/') ? m[2].slice(0, -1) : m[2];
  if (m[1] === 'equipas') return slugValido(chave) ? { tipo: 'equipa', chave } : 'invalida';
  if (m[1] === 'jogadores') return RE_ID_JOGADOR.test(chave) ? { tipo: 'jogador', chave } : 'invalida';
  if (m[1] === 'grupos') return letraDeCaminho(chave) ? { tipo: 'grupo', chave } : 'invalida';
  return RE_JOGO.test(chave) ? { tipo: 'jogo', chave } : 'invalida';
}

type Lidos = Awaited<ReturnType<typeof lerTorneioCompleto>>;

/** O jogo deste endereço (os jogos reais primeiro: os de teste podem repetir referências). */
export function encontrarJogo(l: Pick<Lidos, 'dados' | 'jogosReais'>, caminho: string): JogoPublico | undefined {
  const igual = (j: JogoPublico) => j.ref !== null && caminhoJogo(j.ref) === caminho;
  return l.jogosReais.find(igual) ?? l.dados.jogos.find(igual);
}

export const encontrarEquipa = (d: DadosTorneio, slug: string): EquipaPublica | undefined => d.equipas.find((e) => e.slug === slug);

const nomeOuOrigem = (d: DadosTorneio, id: number | null, origem: string | null) =>
  (id !== null ? d.equipas.find((e) => e.id === id)?.nome : undefined) ?? origem ?? 'Por definir';
const sigla = (d: DadosTorneio, id: number | null) => (id !== null ? d.equipas.find((e) => e.id === id)?.sigla : undefined);

/** Nome do jogo nas eliminatórias ("Q1", "Meia 1", "Final"), a partir da regra publicada. */
function nomeEliminatoria(l: Lidos, j: JogoPublico): string | null {
  if (j.fase === 'grupos' || !j.ref || !l.regra) return null;
  return l.regra.jogos.some((r) => r.ref === j.ref) ? nomeJogo(l.regra, j.ref) : null;
}

/** Título e descrição de partilha de um jogo, ex.: "AAC 2–1 SBK" / "Seg 21 dez, 19:30 · Grupo A · Pavilhão de Arada". */
export function textosJogo(l: Lidos, j: JogoPublico): { titulo: string; descricao: string } {
  const d = l.dados;
  const sc = sigla(d, j.casa);
  const sf = sigla(d, j.fora);
  const nome = nomeEliminatoria(l, j);
  let titulo: string;
  if (sc && sf && j.golos && j.estado !== 'agendado') {
    const pen = j.penaltis ? ` (${j.penaltis[0]}–${j.penaltis[1]} g.p.)` : '';
    titulo = `${sc} ${j.golos[0]}–${j.golos[1]} ${sf}${pen}${j.estado === 'terminado' ? '' : ' (a decorrer)'}`;
  } else {
    const confronto = `${nomeOuOrigem(d, j.casa, j.casaOrigem)} × ${nomeOuOrigem(d, j.fora, j.foraOrigem)}`;
    titulo = nome && !(j.casa !== null && j.fora !== null) ? `${nome}: ${confronto}` : confronto;
  }
  const fase = j.fase === 'grupos' ? faseDoJogo(j) : nome && nome !== faseDoJogo(j) ? `${faseDoJogo(j)} (${nome})` : faseDoJogo(j);
  // MVP: só existe nos jogos das eliminatórias (a leitura pública nunca o traz nos grupos).
  const mvp = j.mvp !== undefined ? d.jogadores.find((p) => p.id === j.mvp) : undefined;
  const equipaMvp = mvp ? d.equipas.find((e) => e.id === mvp.equipa)?.nome : undefined;
  const descricao = [quandoCurto(j.inicio), fase, j.local ?? torneio.localCurto, mvp ? `MVP: ${mvp.nome}${equipaMvp ? ` (${equipaMvp})` : ''}` : null]
    .filter(Boolean)
    .join(' · ');
  return { titulo: `${titulo} · ${torneio.nome}`, descricao };
}

/** Título e descrição de partilha de uma equipa, ex.: "Grupo A · 1.º lugar, 6 pontos · Jogos, resultados e plantel." */
export function textosEquipa(d: DadosTorneio, e: EquipaPublica): { titulo: string; descricao: string } {
  const g = d.grupos.find((x) => x.grupo === e.grupo);
  const i = g ? g.linhas.findIndex((x) => x.equipa === e.id) : -1;
  const linha = g && i >= 0 ? g.linhas[i] : null;
  const partes = [
    e.grupo ? `Grupo ${e.grupo}` : null,
    linha && linha.jogos > 0 ? `${i + 1}.º lugar, ${linha.pontos} ponto${linha.pontos === 1 ? '' : 's'}` : null,
    'Jogos, resultados e plantel.',
  ].filter(Boolean);
  return { titulo: `${e.nome} · ${torneio.nome}`, descricao: partes.join(' · ') };
}

/** Só o nome curto e a equipa (nunca o nome completo). */
export function textosJogador(d: DadosTorneio, p: DadosTorneio['jogadores'][number]): { titulo: string; descricao: string } {
  const e = d.equipas.find((x) => x.id === p.equipa);
  return {
    titulo: `${p.nome}${e ? ` · ${e.nome}` : ''} · ${torneio.nome}`,
    descricao: `${p.nome}${e ? ` (${e.nome})` : ''}: jogos, golos e cartões no torneio.`,
  };
}

export function textosGrupo(d: DadosTorneio, grupo: string): { titulo: string; descricao: string } {
  const nomes = d.equipas.filter((e) => e.grupo === grupo).map((e) => e.nome).sort((a, b) => a.localeCompare(b, 'pt'));
  const lista = nomes.join(', ').replace(/, ([^,]*)$/, ' e $1');
  return {
    titulo: `Grupo ${grupo} · ${torneio.nome}`,
    descricao: `Classificação, jogos, marcadores e números do Grupo ${grupo}${lista ? `: ${lista}` : ''}.`,
  };
}

/**
 * A página 404 (sempre com o estado 404). Numa fase com páginas próprias (ex.: "torneio"), a 404 dessa
 * fase (/v/<fase>/404, com o desenho do site do torneio); senão, e em "Antes do sorteio", a 404 de sempre.
 */
export async function naoExiste(pedido: Request, env: Env, fase: Fase = 'pre-sorteio'): Promise<Response> {
  if (fase !== 'pre-sorteio') {
    const r = await env.ASSETS.fetch(semCondicoes(pedido, new URL(`${PREFIXO_VERSOES}${fase}/404`, pedido.url), 'follow'));
    if (r.status === 200) return new Response(r.body, { status: 404, statusText: 'Not Found', headers: r.headers });
    void r.body?.cancel();
  }
  return env.ASSETS.fetch(semCondicoes(pedido, new URL('/404-sem-pagina', pedido.url)));
}

/**
 * Serve a página de uma equipa ou de um jogo. `fase` é a do pedido (a do site ou a da
 * pré-visualização); `comTeste` só na pré-visualização. Em 'pre-sorteio', 404.
 */
export async function paginaDinamica(pedido: Request, env: Env, ctx: ExecutionContext, fase: Fase, previsualizacao: boolean, rota: Rota | 'invalida'): Promise<Response> {
  if (fase === 'pre-sorteio' || rota === 'invalida') return naoExiste(pedido, env, fase);
  const url = new URL(pedido.url);
  const endereco =
    rota.tipo === 'equipa'
      ? enderecoEquipa(rota.chave)
      : rota.tipo === 'grupo'
        ? enderecoGrupo(rota.chave)
        : rota.tipo === 'jogador'
          ? enderecoJogador(rota.chave)
          : enderecoJogo(rota.chave);
  // A chave da cache é o endereço canónico (sem barra final nem parâmetros).
  const chaveCache = new Request(new URL(endereco, url.origin).toString(), { method: 'GET' });
  if (!previsualizacao) {
    const guardada = await daCache(chaveCache);
    if (guardada) return pedido.method === 'HEAD' ? new Response(null, guardada) : guardada;
  }
  const lidos = await lerCopia(env, previsualizacao);
  let textos: { titulo: string; descricao: string };
  let porJogar = false;
  if (rota.tipo === 'equipa') {
    const e = encontrarEquipa(lidos.dados, rota.chave);
    if (!e) {
      // Equipa que mudou de nome: o endereço antigo leva ao novo (os links partilhados continuam a funcionar).
      const novo = Object.hasOwn(SLUGS_ANTIGOS, rota.chave) ? SLUGS_ANTIGOS[rota.chave] : undefined;
      if (novo && encontrarEquipa(lidos.dados, novo)) {
        return new Response(null, { status: 301, headers: { Location: `${enderecoEquipa(novo)}${url.search}`, 'Cache-Control': 'public, max-age=3600' } });
      }
      return naoExiste(pedido, env, fase);
    }
    textos = textosEquipa(lidos.dados, e);
  } else if (rota.tipo === 'jogador') {
    const p = lidos.dados.jogadores.find((x) => x.id === Number(rota.chave));
    if (!p) return naoExiste(pedido, env, fase);
    textos = textosJogador(lidos.dados, p);
  } else if (rota.tipo === 'grupo') {
    const g = lidos.dados.grupos.find((x) => x.grupo === letraDeCaminho(rota.chave));
    if (!g) return naoExiste(pedido, env, fase);
    textos = textosGrupo(lidos.dados, g.grupo);
  } else {
    // "/jogos/G01" ou "/jogos/m1" não são endereços canónicos: o formato passa, mas não há jogo.
    const j = encontrarJogo(lidos, rota.chave);
    if (!j) return naoExiste(pedido, env, fase);
    textos = textosJogo(lidos, j);
    porJogar = j.estado === 'agendado';
  }
  const modelo = await env.ASSETS.fetch(new Request(semCondicoes(pedido, new URL(MODELOS[rota.tipo], url.origin)), { method: 'GET' }));
  if (modelo.status !== 200) {
    console.error('páginas: modelo indisponível', rota.tipo, modelo.status);
    return naoExiste(pedido, env, fase);
  }
  const resposta = comMeta(modelo, textos, `${ORIGEM}${endereco}`, rota.tipo === 'jogo' && !porJogar);
  if (previsualizacao) return resposta;
  const h = new Headers(resposta.headers);
  h.set('Cache-Control', CACHE_CURTA);
  // Páginas dos jogadores: nunca indexadas (também no robots.txt e na meta).
  if (rota.tipo === 'jogador') h.set('X-Robots-Tag', 'noindex, nofollow');
  const publica = new Response(await resposta.text(), { status: 200, headers: h });
  ctx.waitUntil(caches.default.put(chaveCache, publica.clone()));
  return pedido.method === 'HEAD' ? new Response(null, publica) : publica;
}

/**
 * Título, descrição, canonical e Open Graph do modelo trocados pelos da página. Tudo escapado:
 * o <title> com setInnerContent (texto), os atributos com &, <, > escapados aqui e as aspas pelo
 * HTMLRewriter. Num jogo já começado, a contagem e o calendário saem logo escondidos, para a página
 * não saltar quando os dados chegam. Nada do que vem da D1 entra no HTML como marcação; o endereço já passou na regex.
 */
function comMeta(modelo: Response, t: { titulo: string; descricao: string }, url: string, jogoComecado: boolean): Response {
  const h = new Headers(modelo.headers);
  h.delete('ETag');
  h.delete('Content-Length');
  const r = new Response(modelo.body, { status: 200, headers: h });
  // setAttribute só escapa as aspas: &, < e > escapam-se aqui (o valor fica sempre bem formado).
  const atributo = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const conteudo = (valor: string) => ({
    element(e: Element) {
      e.setAttribute('content', atributo(valor));
    },
  });
  const reescritor = new HTMLRewriter();
  if (jogoComecado)
    reescritor.on('[data-contagem], [data-calendario]', {
      element(e) {
        e.setAttribute('hidden', '');
      },
    });
  return reescritor
    .on('head > title', {
      element(e) {
        e.setInnerContent(t.titulo);
      },
    })
    .on('meta[name="description"]', conteudo(t.descricao))
    .on('meta[property="og:title"]', conteudo(t.titulo))
    .on('meta[property="og:description"]', conteudo(t.descricao))
    .on('meta[property="og:url"]', conteudo(url))
    .on('meta[property="og:type"]', conteudo('article'))
    .on('link[rel="canonical"]', {
      element(e) {
        e.setAttribute('href', atributo(url));
      },
    })
    .transform(r);
}

// ---- Calendário (.ics) -------------------------------------------------------------------------

/** Texto de uma propriedade iCalendar (RFC 5545 3.3.11): \\ ; , e mudanças de linha escapados. */
const escIcs = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Linhas até 75 octetos (UTF-8), continuadas com um espaço, sem partir caracteres. */
function dobrar(linha: string): string {
  const enc = new TextEncoder();
  const partes: string[] = [];
  let atual = '';
  let octetos = 0;
  for (const ch of linha) {
    const n = enc.encode(ch).length;
    const limite = partes.length ? 74 : 75;
    if (octetos + n > limite) {
      partes.push(atual);
      atual = '';
      octetos = 0;
    }
    atual += ch;
    octetos += n;
  }
  partes.push(atual);
  return partes.join('\r\n ');
}

const dois = (n: number) => String(n).padStart(2, '0');
const local = (p: ReturnType<typeof partesLisboa>) => `${p.ano}${dois(p.mes)}${dois(p.dia)}T${dois(p.hora)}${dois(p.minuto)}${dois(p.segundo)}`;
const data = (p: ReturnType<typeof partesLisboa>) => `${p.ano}${dois(p.mes)}${dois(p.dia)}`;

// Fuso de Lisboa (WET/WEST, regras da UE desde 1996), para o calendário mostrar a hora certa
// em qualquer fuso do telemóvel.
const VTIMEZONE = [
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Lisbon',
  'BEGIN:STANDARD',
  'DTSTART:19701025T020000',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0000',
  'TZNAME:WET',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'BEGIN:DAYLIGHT',
  'DTSTART:19700329T010000',
  'TZOFFSETFROM:+0000',
  'TZOFFSETTO:+0100',
  'TZNAME:WEST',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'END:VTIMEZONE',
];

/** Ficheiro .ics de um jogo: hora de Lisboa (TZID=Europe/Lisbon) e duração da fase. Sem hora: dia inteiro. */
export function calendarioJogo(l: Lidos, j: JogoPublico, agora = new Date()): string {
  const caminho = caminhoJogo(j.ref!);
  const url = `${ORIGEM}${enderecoJogo(j.ref!)}`;
  const t = textosJogo(l, j);
  const confronto = `${nomeOuOrigem(l.dados, j.casa, j.casaOrigem)} × ${nomeOuOrigem(l.dados, j.fora, j.foraOrigem)}`;
  const inicio = partesLisboa(j.inicio);
  const quando = semHora(j.inicio)
    ? (() => {
        const seguinte = partesLisboa(new Date(Date.UTC(inicio.ano, inicio.mes - 1, inicio.dia + 1, 12)).toISOString());
        return [`DTSTART;VALUE=DATE:${data(inicio)}`, `DTEND;VALUE=DATE:${data(seguinte)}`];
      })()
    : [
        `DTSTART;TZID=Europe/Lisbon:${local(inicio)}`,
        `DTEND;TZID=Europe/Lisbon:${local(partesLisboa(new Date(Date.parse(j.inicio) + minutosDoJogo(j.fase) * 60_000).toISOString()))}`,
      ];
  const carimbo = agora.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const linhas = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Junta de Freguesia de Arada//Abilio Pinto Futsal Cup//PT',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    ...VTIMEZONE,
    'BEGIN:VEVENT',
    `UID:jogo-${caminho}@aradafutsalcup.pt`,
    `DTSTAMP:${carimbo}`,
    ...quando,
    `SUMMARY:${escIcs(`${confronto} · ${torneio.nome}`)}`,
    `LOCATION:${escIcs(j.local ?? torneio.local)}`,
    `DESCRIPTION:${escIcs(`${t.descricao}${semHora(j.inicio) ? ' (hora a confirmar)' : ''}\n${url}`)}`,
    `URL:${url}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return `${linhas.map(dobrar).join('\r\n')}\r\n`;
}
