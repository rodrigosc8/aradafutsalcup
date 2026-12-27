// Boletim de jogo: preenche o esqueleto de src/pages/admin/boletim.astro com /api/admin/boletim.
// Só textContent, classes e propriedades CSS (CSP sem unsafe-inline). "Imprimir / guardar PDF" usa a
// impressão do navegador (A4, @page na página).
import { pedidoAdmin, semSessao } from './sessao';
import { refDeCaminho } from '../../worker/enderecos';

type Lado = 'casa' | 'fora';
interface JogadorBoletim {
  id: number;
  nome: string;
  numero: number | null;
  capitao: boolean;
  gr: boolean;
}
interface LadoBoletim {
  equipa: { id: number; nome: string; sigla: string; cor: string; slug: string | null } | null;
  comFicha: boolean;
  jogadores: JogadorBoletim[];
  rececao: { checkin: string | null; treinador: string | null; delegado: string | null; extras: number } | null;
}
interface EventoBoletim {
  tipo: string;
  equipa: number | null;
  jogador: number | null;
  minuto: number | null;
  periodo: string | null;
  segundoAmarelo: boolean;
  lado: Lado | null;
}
interface DadosBoletim {
  geradoEm: string;
  jogo: {
    id: number;
    ref: string | null;
    fase: string;
    grupo: string | null;
    jornada: number | null;
    inicio: string;
    estado: string;
    teste: boolean;
    casaOrigem: string | null;
    foraOrigem: string | null;
  };
  regras: { partes: number; tempo: string; timeOuts: 'jogo' | 'parte'; desempate: 'penaltis' | 'prolongamento' | null };
  casa: LadoBoletim | null;
  fora: LadoBoletim | null;
  eventos: EventoBoletim[];
  /** MVP (nome completo), só com o jogo terminado; todos os jogos. */
  mvp?: { id: number; nome: string; numero: number | null; lado: Lado } | null;
  erro?: string;
}

const $ = <T extends Element = HTMLElement>(s: string, raiz: ParentNode = document) => raiz.querySelector<T>(s)!;
const $$ = <T extends Element = HTMLElement>(s: string, raiz: ParentNode = document) => [...raiz.querySelectorAll<T>(s)];
const FUSO = { timeZone: 'Europe/Lisbon' } as const;
const DATA = new Intl.DateTimeFormat('pt-PT', { ...FUSO, weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
const HORA = new Intl.DateTimeFormat('pt-PT', { ...FUSO, hour: '2-digit', minute: '2-digit' });
const FASES: Record<string, string> = { quartos: 'Quartos-de-final', meias: 'Meia-final', terceiro: '3.º e 4.º lugar', final: 'Final' };
const LETRA: Record<Lado, string> = { casa: 'A', fora: 'B' };

function avisar(texto: string) {
  const a = $('[data-aviso]');
  a.hidden = false;
  a.textContent = texto;
}

/** Texto escuro ou branco sobre a cor da equipa (o que tiver mais contraste). */
function corDoTexto(cor: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const x = parseInt(cor.slice(i, i + 2), 16) / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.0627 ? '#fff' : '#2a1418';
}

const marcar = (el: Element, sim: boolean) => el.classList.toggle('x', sim);
const caixa = (t: string, classe = 'cx p') => {
  const s = document.createElement('span');
  s.className = classe;
  s.textContent = t;
  return s;
};

/** Parte do golo: a gravada pela mesa ou, nos antigos e nas correções, pelo minuto. */
function parteDe(e: EventoBoletim, partes: number): 'primeira' | 'segunda' | 'prolongamento' {
  if (e.periodo === 'primeira' || e.periodo === 'intervalo') return 'primeira';
  if (e.periodo === 'segunda' || e.periodo === 'prolongamento') return e.periodo;
  const m = e.minuto ?? 0;
  return m <= partes ? 'primeira' : m <= 2 * partes ? 'segunda' : 'prolongamento';
}

function preencher(d: DadosBoletim, final: boolean) {
  const j = d.jogo;
  document.title = `Boletim ${j.ref ?? ''} · Abílio Pinto Futsal Cup`.replace('  ', ' ');
  $('[data-teste]').hidden = !j.teste;
  $('[data-jogo]').textContent = j.ref ?? '—';
  $('[data-fase]').textContent = j.grupo
    ? `Grupo ${j.grupo}${j.jornada ? ` · ${j.jornada}.ª jornada` : ''}`
    : (FASES[j.fase] ?? j.fase);
  const comHora = j.inicio.length > 10;
  const data = new Date(comHora ? j.inicio : `${j.inicio}T12:00:00Z`);
  $('[data-data]').textContent = DATA.format(data).replace(/\./g, '').replace(/^./, (c) => c.toUpperCase());
  $('[data-hora]').textContent = comHora ? HORA.format(data) : 'a confirmar';
  const r = d.regras;
  $('[data-duracao]').textContent = `2 × ${r.partes} min · ${r.tempo} · 1 time-out por ${r.timeOuts}, por equipa`;

  // Golos de cada equipa (golo e golo sem marcador contam para a equipa; autogolo para a outra).
  const golos = { primeira: [0, 0], segunda: [0, 0], prolongamento: [0, 0] } as Record<string, [number, number]>;
  const marcha: { minuto: number | null; lado: Lado; numero: string }[] = [];
  const numeroDe = new Map<number, number | null>();
  for (const l of ['casa', 'fora'] as const) for (const p of d[l]?.jogadores ?? []) numeroDe.set(p.id, p.numero);
  const num = (id: number | null) => (id === null ? '–' : (numeroDe.get(id) ?? '?').toString());
  for (const e of d.eventos) {
    if (!e.lado || !['golo', 'golo-sem-marcador', 'autogolo'].includes(e.tipo)) continue;
    const credito: Lado = e.tipo === 'autogolo' ? (e.lado === 'casa' ? 'fora' : 'casa') : e.lado;
    golos[parteDe(e, r.partes)][credito === 'casa' ? 0 : 1]++;
    // Autogolo: conta para a outra equipa; o número é o do jogador que o marcou (da equipa dele).
    marcha.push({ minuto: e.minuto, lado: credito, numero: e.tipo === 'autogolo' ? `AG ${LETRA[e.lado]}${num(e.jogador)}` : num(e.jogador) });
  }
  const soma = (...p: string[]) => [0, 1].map((i) => p.reduce((s, x) => s + golos[x][i], 0)) as [number, number];
  const intervalo = soma('primeira');
  const regulamentar = soma('primeira', 'segunda');
  const total = soma('primeira', 'segunda', 'prolongamento');
  // Penáltis: cada tentativa, pela ordem, com o número da camisola de quem bateu.
  type Tentativa = { marcado: boolean; numero: string };
  const tent = { casa: [] as Tentativa[], fora: [] as Tentativa[] };
  for (const e of d.eventos)
    if (e.lado && e.tipo.startsWith('penalti-'))
      tent[e.lado].push({ marcado: e.tipo === 'penalti-marcado', numero: e.jogador === null ? '' : num(e.jogador) });
  const pen = { casa: tent.casa.map((t) => t.marcado), fora: tent.fora.map((t) => t.marcado) };
  const penMarcados: [number, number] = [pen.casa.filter(Boolean).length, pen.fora.filter(Boolean).length];
  // "(5–4 g.p.)" no resultado, quando houve penáltis.
  const gp = final && (pen.casa.length || pen.fora.length) ? `(${penMarcados[0]}–${penMarcados[1]} g.p.)` : '';
  const comProlongamento = r.desempate === 'prolongamento';

  // Placar e equipas.
  for (const l of ['casa', 'fora'] as const) {
    const x = d[l];
    const origem = l === 'casa' ? j.casaOrigem : j.foraOrigem;
    const nome = x?.equipa?.nome ?? origem ?? 'Por definir';
    $(`[data-placar-${l}]`).textContent = nome;
    $(`[data-golos-${l}]`).textContent = final ? String(total[l === 'casa' ? 0 : 1]) : '';
    $('[data-gp-topo]').textContent = gp;
    $('[data-gp-topo]').hidden = !gp;
    const bloco = $(`[data-equipa="${l}"]`);
    $('[data-nome]', bloco).textContent = nome;
    const sigla = $('[data-sigla]', bloco);
    sigla.textContent = x?.equipa?.sigla ?? '';
    if (x?.equipa && /^#[0-9A-Fa-f]{6}$/.test(x.equipa.cor)) {
      sigla.style.setProperty('--cor', x.equipa.cor);
      sigla.style.setProperty('--cor-texto', corDoTexto(x.equipa.cor));
    }

    // Linhas dos jogadores (12 no esqueleto; mais, se for preciso).
    const corpo = $('[data-linhas]', bloco);
    const modelo = corpo.firstElementChild!;
    const jogadores = x?.jogadores ?? [];
    while (corpo.children.length < jogadores.length) corpo.append(modelo.cloneNode(true));
    const porJogador = (id: number, tipo: string) => d.eventos.filter((e) => e.jogador === id && e.tipo === tipo);
    [...corpo.children].forEach((tr, i) => {
      const p = jogadores[i];
      const [cNum, cNome, cPapel, cGol, cAm, cVe] = [...tr.children] as HTMLElement[];
      cNum.textContent = p?.numero != null ? String(p.numero) : '';
      cNome.textContent = p?.nome ?? '';
      cPapel.textContent = p ? [p.capitao ? 'C' : '', p.gr ? 'GR' : ''].filter(Boolean).join(' ') : '';
      const g = final && p ? porJogador(p.id, 'golo').length : 0;
      $$('.cx', cGol).forEach((c, k) => marcar(c, k < g));
      if (g > 4) cGol.dataset.mais = `+${g - 4}`;
      else delete cGol.dataset.mais;
      marcar($('.cx', cAm), final && !!p && porJogador(p.id, 'amarelo').length > 0);
      marcar($('.cx', cVe), final && !!p && porJogador(p.id, 'vermelho').length > 0);
    });

    // Receção (sempre: é a parte do pré-jogo).
    const rec = x?.rececao;
    const texto = (sel: string, t: string | null | undefined) => {
      const el = $(sel, bloco);
      if (t) el.textContent = t;
      else el.replaceChildren(Object.assign(document.createElement('span'), { className: 'linha' }));
    };
    texto('[data-treinador]', rec?.treinador);
    texto('[data-delegado]', rec?.delegado);
    texto(
      '[data-checkin]',
      rec?.checkin ? `${HORA.format(new Date(rec.checkin))} · ${rec.extras} ${rec.extras === 1 ? 'pessoa extra' : 'pessoas extra'}` : null,
    );
    $('[data-timeouts]', bloco).replaceChildren(
      ...(r.timeOuts === 'jogo' ? ['1'] : ['1.ª P', '2.ª P']).map((t) => caixa(t, 'cx f')),
    );
  }

  // Resultado.
  const par = (sel: string, v: [number, number] | null) => {
    $(`[data-${sel}-casa]`).textContent = v ? String(v[0]) : '';
    $(`[data-${sel}-fora]`).textContent = v ? String(v[1]) : '';
  };
  par('int', final ? intervalo : null);
  par('reg', final ? regulamentar : null);
  $('[data-linha-prolongamento]').hidden = !comProlongamento;
  par('pro', final && (golos.prolongamento[0] || golos.prolongamento[1] || d.eventos.some((e) => e.periodo === 'prolongamento') || pen.casa.length) ? total : null);
  $('[data-bloco-penaltis]').hidden = !r.desempate;
  // O "(g.p.)" vai na última linha do resultado: após prolongamento, ou o final se não houver prolongamento.
  for (const [sel, mostra] of [['[data-gp-reg]', !comProlongamento], ['[data-gp-pro]', comProlongamento]] as const) {
    $(sel).textContent = mostra ? gp : '';
    $(sel).hidden = !(mostra && gp);
  }
  for (const l of ['casa', 'fora'] as const) {
    const tentativas = final ? tent[l] : [];
    const n = Math.max(5, tent.casa.length, tent.fora.length);
    $(`[data-pen-${l}]`).replaceChildren(
      ...Array.from({ length: n }, (_, i) => {
        const t = tentativas[i];
        const el = document.createElement('span');
        el.className = 'pen-t';
        const numero = document.createElement('span');
        numero.className = 'pen-n';
        numero.textContent = t?.numero ?? '';
        el.append(caixa(t === undefined ? '' : t.marcado ? '✓' : '✗'), numero);
        return el;
      }),
    );
  }
  $('[data-desempate]').textContent =
    r.desempate === 'prolongamento'
      ? 'Empate: prolongamento de 2 × 5 min (último minuto da 2.ª parte cronometrado) e, se continuar, penáltis.'
      : r.desempate === 'penaltis'
        ? 'Empate: decisão por penáltis.'
        : 'Fase de grupos: o empate fica.';
  const v = $('[data-vencedor]');
  v.textContent = '';
  if (final && j.estado === 'terminado') {
    const marcados = penMarcados;
    const quem: Lado | null =
      total[0] !== total[1] ? (total[0] > total[1] ? 'casa' : 'fora') : marcados[0] !== marcados[1] ? (marcados[0] > marcados[1] ? 'casa' : 'fora') : null;
    v.textContent = quem ? (d[quem]?.equipa?.nome ?? '') : 'Empate';
  }
  // MVP: na versão final, o escolhido pela mesa/admin; na de pré-jogo, a linha fica para preencher.
  const m = final && j.estado === 'terminado' ? d.mvp : null;
  $('[data-mvp]').textContent = m
    ? `${m.nome} (${m.numero !== null ? `n.º ${m.numero}, ` : ''}${LETRA[m.lado]} · ${d[m.lado]?.equipa?.sigla ?? ''})`
    : '';

  // Marcha do marcador.
  const tbM = $('[data-marcha]');
  const modeloM = tbM.firstElementChild!;
  const linhasM = final ? marcha : [];
  while (tbM.children.length < linhasM.length) {
    const novo = modeloM.cloneNode(true) as HTMLElement;
    novo.firstElementChild!.textContent = String(tbM.children.length + 1);
    tbM.append(novo);
  }
  [...tbM.children].forEach((tr, i) => {
    const m = linhasM[i];
    const [, cMin, cEq, cNum] = [...tr.children];
    cMin.textContent = m?.minuto != null ? `${m.minuto}'` : '';
    cEq.textContent = m ? LETRA[m.lado] : '';
    cNum.textContent = m?.numero ?? '';
  });

  // Disciplina.
  const cartoes = final ? d.eventos.filter((e) => e.lado && (e.tipo === 'amarelo' || e.tipo === 'vermelho' || e.tipo === 'branco')) : [];
  const tbD = $('[data-disciplina]');
  const modeloD = tbD.firstElementChild!;
  while (tbD.children.length < cartoes.length) tbD.append(modeloD.cloneNode(true));
  [...tbD.children].forEach((tr, i) => {
    const c = cartoes[i];
    const [cMin, cEq, cNum, cTipo] = [...tr.children];
    cMin.textContent = c?.minuto != null ? `${c.minuto}'` : '';
    cEq.textContent = c?.lado ? LETRA[c.lado] : '';
    cNum.textContent = c ? num(c.jogador) : '';
    cTipo.textContent = c ? (c.tipo === 'amarelo' ? 'Amarelo' : c.tipo === 'branco' ? (c.jogador === null ? 'Branco · Equipa' : 'Branco') : c.segundoAmarelo ? 'Vermelho (2.º amarelo)' : 'Vermelho') : '';
  });

  // Receção e rodapé.
  const rec = $('[data-rececao]');
  if (d.casa?.rececao?.checkin || d.fora?.rececao?.checkin) rec.textContent = 'Registado no site';
  else rec.replaceChildren(Object.assign(document.createElement('span'), { className: 'linha' }));
  $('[data-versao-texto]').textContent = `${final ? 'Versão final' : 'Versão de pré-jogo'} · gerada às ${HORA.format(new Date(d.geradoEm))} a partir ${
    final ? 'da mesa' : 'da receção'
  }`;
}

async function iniciar() {
  const url = new URL(location.href);
  // Aberto a partir da mesa: "voltar" leva à mesa.
  if (document.referrer.startsWith(`${location.origin}/admin/mesa`)) {
    const v = $<HTMLAnchorElement>('.voltar');
    v.href = '/admin/mesa';
    v.textContent = '‹ Mesa';
  }
  const caminho = url.pathname.replace(/^\/admin\/boletim\/?/, '').replace(/\/$/, '');
  const id = url.searchParams.get('jogo');
  if (!(caminho && refDeCaminho(caminho)) && !(id && /^\d{1,10}$/.test(id))) {
    avisar('Jogo em falta: abre o boletim a partir da receção ou da mesa.');
    return;
  }
  let d: DadosBoletim;
  try {
    const r = await pedidoAdmin(`/api/admin/boletim?${id ? `jogo=${id}` : `ref=${caminho}`}`, { headers: { Accept: 'application/json' } });
    if (semSessao(r)) {
      avisar('Sessão expirada: recarrega a página para entrar outra vez.');
      return;
    }
    d = (await r.json().catch(() => ({}))) as DadosBoletim;
    if (!r.ok) {
      avisar(d.erro ?? `Não foi possível ler o jogo (erro ${r.status}).`);
      return;
    }
  } catch {
    avisar('Sem rede: não foi possível ler o jogo.');
    return;
  }
  const terminado = d.jogo.estado === 'terminado';
  const pedida = url.searchParams.get('versao');
  let final = pedida === 'pre' ? false : pedida === 'final' ? terminado : terminado;
  const botoes = $$<HTMLButtonElement>('[data-versao]');
  const mostrar = () => {
    botoes.forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.versao === 'final') === final)));
    preencher(d, final);
  };
  for (const b of botoes) {
    if (b.dataset.versao === 'final') {
      b.disabled = !terminado;
      if (!terminado) b.title = 'Só depois de o jogo terminar.';
    }
    b.addEventListener('click', () => {
      final = b.dataset.versao === 'final' && terminado;
      const u = new URL(location.href);
      u.searchParams.set('versao', final ? 'final' : 'pre');
      history.replaceState(null, '', u);
      mostrar();
    });
  }
  mostrar();
  $('[data-folha]').hidden = false;
  const imprimir = $<HTMLButtonElement>('[data-imprimir]');
  imprimir.disabled = false;
  imprimir.addEventListener('click', () => window.print());
}

void iniciar();
