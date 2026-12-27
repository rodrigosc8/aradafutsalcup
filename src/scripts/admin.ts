// Admin (fase 1). Sem dependências de outros scripts do site, para não mexer na divisão dos ficheiros
// JS das páginas públicas. Todas as escritas levam Idempotency-Key (o mesmo em cada nova tentativa
// do mesmo clique) e o cabeçalho X-Requested-With do admin.

import { FASES_ELIMINATORIAS, modoDesempate, nomeJogo, semHora, textoLugar, verificarRegra, type Lugar, type Regra } from '../../worker/eliminatorias-base';
import { mmss } from '../../worker/relogio-base';

type Fase = 'pre-sorteio' | 'torneio' | 'terminado';
interface LinhaRegisto {
  id: number;
  quando: string;
  email: string;
  acao: string;
  antes: string | null;
  depois: string | null;
}
interface Painel {
  eu: { email: string; perfil: 'admin' | 'mesa' | 'bar' | 'rececao' };
  fase: Fase;
  previsualizacao: Fase | null;
  previsualizacaoDisponivel: boolean;
  teste: { equipas: number; jogadores: number; jogos: number; eventos: number; cervejas: number; fichas: number; rececao: number; total: number };
  auditoria: LinhaRegisto[];
}

const NOMES: Record<string, string> = {
  'pre-sorteio': 'Antes do sorteio',
  torneio: 'Torneio',
  terminado: 'Terminado',
};
const PERFIS: Record<string, string> = { admin: 'Administrador', mesa: 'Mesa', bar: 'Bar', rececao: 'Receção' };
const ACOES: Record<string, string> = {
  fase: 'Mudou a fase',
  previsualizacao: 'Pré-visualização',
  'teste/carregar': 'Carregou os dados de teste',
  'teste/carregar/exemplo': 'Carregou os dados de teste (exemplo completo)',
  'teste/carregar/jogo': 'Carregou o jogo a fingir',
  evento: 'Registou um acontecimento',
  'evento/anular': 'Anulou um acontecimento',
  cerveja: 'Registou bebidas (Taça do Bar)',
  'cerveja/anular': 'Anulou bebidas (Taça do Bar)',
  'cerveja/dia': 'Somou o registo do dia (Taça do Bar)',
  'cerveja/dia/anular': 'Anulou um registo do dia (Taça do Bar)',
  'teste/apagar': 'Apagou os dados de teste',
  'eliminatorias/rascunho': 'Guardou o rascunho das eliminatórias',
  'eliminatorias/publicar': 'Publicou as eliminatórias',
  'eliminatorias/preencher': 'Lugares das eliminatórias preenchidos',
  'jogador/nome-curto': 'Mudou o nome curto de um jogador',
  'jogadores/numero': 'Mudou números de camisola no plantel (receção)',
  'rececao/checkin': 'Fez o check-in de uma equipa',
  'rececao/guardar': 'Guardou a ficha na receção',
  'jogadores/autoriza-imagem': 'Autorização de imagem confirmada',
  'ficha/guardar': 'Guardou a ficha de jogo',
  'ficha/juntar': 'Juntou um jogador à ficha de jogo',
  'ficha/apagar': 'Apagou a ficha de jogo (volta ao plantel inteiro)',
};

const $ = <T extends Element = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const $$ = <T extends Element = HTMLElement>(s: string) => [...document.querySelectorAll<T>(s)];

const aviso = $('[data-aviso]');
function avisar(texto: string, ok = false) {
  aviso.textContent = texto;
  aviso.classList.toggle('ok', ok);
  aviso.hidden = false;
}

const novaChave = () => crypto.randomUUID().replaceAll('-', '');

async function pedir<T>(caminho: string, corpo?: unknown, chave?: string): Promise<{ estado: number; dados: T }> {
  const init: RequestInit = { credentials: 'same-origin', headers: { Accept: 'application/json' } };
  if (corpo !== undefined) {
    init.method = 'POST';
    init.headers = {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'X-Requested-With': 'aradafutsalcup-admin',
      ...(chave ? { 'Idempotency-Key': chave } : {}),
    };
    init.body = JSON.stringify(corpo);
  }
  // Até 3 tentativas se a rede falhar (com a mesma Idempotency-Key: não duplica).
  for (let tentativa = 0; ; tentativa++) {
    try {
      const r = await fetch(caminho, init);
      // Sessão do Access expirada: o Access redireciona para o login (ou responde 401).
      if (r.status === 401 || r.redirected || r.type === 'opaqueredirect') {
        avisar('A sessão expirou. Recarrega a página para entrar outra vez.');
        throw new Error('sessão');
      }
      const dados = (await r.json().catch(() => ({}))) as T;
      return { estado: r.status, dados };
    } catch (e) {
      if ((e as Error).message === 'sessão' || tentativa >= 2) throw e;
      await new Promise((ok) => setTimeout(ok, 800 * (tentativa + 1)));
    }
  }
}

const hora = new Intl.DateTimeFormat('pt-PT', {
  timeZone: 'Europe/Lisbon',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function descrever(l: LinhaRegisto): string {
  const ler = (s: string | null) => {
    try {
      return s ? (JSON.parse(s) as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const antes = ler(l.antes);
  const depois = ler(l.depois);
  if (l.acao === 'fase') return `${ACOES.fase}: ${NOMES[String(antes?.fase)] ?? '?'} → ${NOMES[String(depois?.fase)] ?? '?'}`;
  if (l.acao === 'previsualizacao') {
    return depois?.fase ? `${ACOES.previsualizacao}: ver como ${NOMES[String(depois.fase)]}` : 'Parou a pré-visualização';
  }
  if (l.acao.startsWith('relogio/')) {
    const RELOGIO: Record<string, string> = {
      comecar: 'começou', pausar: 'pausou', retomar: 'retomou', intervalo: 'intervalo', segunda: '2.ª parte',
      prolongamento: 'prolongamento', 'prolongamento-2': '2.ª parte do prolongamento', penaltis: 'penáltis', terminar: 'terminou',
      reabrir: 'reabriu', acertar: 'acertou o tempo',
    };
    if (l.acao === 'relogio/acertar' && typeof depois?.tempo_parte === 'number') {
      const de = typeof antes?.tempo_parte === 'number' ? `${mmss(antes.tempo_parte)} → ` : '';
      return `Relógio do jogo ${String(antes?.jogo_id ?? '?')}: acertou o tempo da parte (${de}${mmss(depois.tempo_parte)})`;
    }
    return `Relógio do jogo ${String(antes?.jogo_id ?? '?')}: ${RELOGIO[l.acao.slice(8)] ?? l.acao.slice(8)}`;
  }
  if (l.acao === 'sorteio') {
    const quem = Array.isArray(depois?.equipas) ? (depois.equipas as string[]).join(', ') : '?';
    const onde = depois?.chave === 'repescagem' ? 'repescagem' : `grupo ${String(depois?.chave ?? '?')}`;
    return `Sorteio (${onde}): ${quem}`;
  }
  if (l.acao.startsWith('ficha/')) {
    const d = depois ?? antes;
    const n = Array.isArray(d?.jogadores) ? ` · ${d.jogadores.length} jogadores` : '';
    const susp = Array.isArray(depois?.suspensos_confirmados) || depois?.suspenso_confirmado ? ' · suspenso marcado mesmo assim' : '';
    return `${ACOES[l.acao]} (jogo ${String(d?.jogo_id ?? '?')}, equipa ${String(d?.equipa_id ?? '?')})${n}${susp}`;
  }
  if (l.acao === 'jogadores/autoriza-imagem') {
    const nota = typeof depois?.nota === 'string' ? depois.nota : typeof antes?.nota === 'string' ? antes.nota : '';
    return nota ? `${ACOES[l.acao]}: ${nota}` : ACOES[l.acao];
  }
  if (l.acao === 'eliminatorias/preencher' && depois) return `${ACOES[l.acao]}: ${Object.keys(depois).join(', ')}`;
  return ACOES[l.acao] ?? l.acao;
}

let ultimoId: number | null = null;
function mostrarRegisto(linhas: LinhaRegisto[], juntar: boolean) {
  const lista = $('[data-registo]');
  if (!juntar) lista.replaceChildren();
  for (const l of linhas) {
    const li = document.createElement('li');
    const quando = document.createElement('span');
    quando.className = 'quando';
    quando.textContent = `${hora.format(new Date(l.quando))} · ${l.email}`;
    li.append(quando, descrever(l));
    lista.append(li);
  }
  if (!juntar && !linhas.length) {
    const li = document.createElement('li');
    li.textContent = 'Ainda não há alterações.';
    lista.append(li);
  }
  ultimoId = linhas.at(-1)?.id ?? ultimoId;
  $('[data-registo-mais]').hidden = linhas.length < 30;
}

let painel: Painel | null = null;
let faseEscolhida: Fase | null = null;

function mostrar(p: Painel) {
  painel = p;
  $('[data-fase-atual]').textContent = NOMES[p.fase];
  $('[data-ver-atual]').textContent = p.previsualizacao ? NOMES[p.previsualizacao] : 'ninguém (o site normal)';
  $$<HTMLButtonElement>('[data-ver]').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.ver === p.previsualizacao));
    b.disabled = !p.previsualizacaoDisponivel;
  });
  $<HTMLButtonElement>('[data-ver-parar]').disabled = !p.previsualizacao;

  const comTeste = p.teste.total > 0;
  $$<HTMLInputElement>('input[name="fase"]').forEach((r) => {
    r.checked = r.value === (faseEscolhida ?? p.fase);
    r.disabled = r.value === p.fase || comTeste;
  });
  $('[data-nota-teste]').hidden = !comTeste;
  $<HTMLButtonElement>('[data-mudar-fase]').disabled = !faseEscolhida || faseEscolhida === p.fase;

  const t = p.teste;
  const pl = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
  const contagem = [
    pl(t.equipas, 'equipa', 'equipas'),
    pl(t.jogadores, 'jogador', 'jogadores'),
    pl(t.jogos, 'jogo', 'jogos'),
    pl(t.eventos, 'acontecimento', 'acontecimentos'),
    pl(t.fichas, 'linha de ficha', 'linhas de ficha'),
    pl(t.rececao, 'check-in', 'check-ins'),
    pl(t.cervejas, 'registo do bar', 'registos do bar'),
  ].join(', ');
  $('[data-teste-contagem]').textContent = comTeste ? `Carregados: ${contagem}.` : 'Não há dados de teste carregados.';
  $('[data-aviso-teste]').hidden = !comTeste;
  $('[data-aviso-teste-contagem]').textContent = contagem;
  // O exemplo completo só em "Antes do sorteio"; o jogo a fingir também em "Torneio" (o servidor recusa
  // se houver um jogo real a decorrer). Apagar, sempre.
  $<HTMLButtonElement>('[data-teste-carregar]').disabled = p.fase !== 'pre-sorteio' || comTeste;
  $<HTMLButtonElement>('[data-teste-jogo]').disabled = !(p.fase === 'pre-sorteio' || p.fase === 'torneio') || comTeste;
  $<HTMLButtonElement>('[data-teste-apagar]').disabled = !comTeste;
  mostrarRegisto(p.auditoria, false);
}

async function atualizar() {
  const { estado, dados } = await pedir<Painel & { erro?: string }>('/api/admin/painel');
  if (estado !== 200) throw new Error(dados.erro ?? `HTTP ${estado}`);
  mostrar(dados);
}

/** Corre uma escrita; desativa os botões enquanto corre e mostra o resultado. */
async function acao(caminho: string, corpo: unknown, sucesso: string, idempotente = true) {
  const botoes = $$<HTMLButtonElement>('[data-so-admin] button');
  botoes.forEach((b) => (b.disabled = true));
  try {
    const { estado, dados } = await pedir<{ erro?: string }>(caminho, corpo, idempotente ? novaChave() : undefined);
    if (estado >= 400) avisar(dados.erro ?? `Não foi possível (HTTP ${estado}).`);
    else avisar(sucesso, true);
  } catch {
    if (aviso.hidden) avisar('Sem ligação ao servidor. Tenta outra vez.');
  }
  faseEscolhida = null;
  $('[data-confirmar-fase]').hidden = true;
  $('[data-confirmar-apagar]').hidden = true;
  $('[data-confirmar-elim]').hidden = true;
  botoes.forEach((b) => (b.disabled = false));
  await atualizar().catch(() => undefined);
  await carregarElim().catch(() => undefined);
}

// ---- Eliminatórias ---------------------------------------------------------------------------

interface EquipaCurta {
  id: number;
  nome: string;
  sigla: string;
  grupo: string | null;
}
interface PainelElim {
  rascunho: Regra;
  rascunhoGuardado: boolean;
  publicada: Regra | null;
  grupos: Record<string, number>;
  lugares: { ref: string; nome: string; casa: { equipa: EquipaCurta | null; origem: string }; fora: { equipa: EquipaCurta | null; origem: string } }[];
  pendentes: { chave: string; contaParaApuramento: boolean; equipas: EquipaCurta[] }[];
}

let elim: PainelElim | null = null;
let regra: Regra | null = null;

const FUSO = 'Europe/Lisbon';
const partesLisboa = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
/** "2026-12-26T19:00:00Z" -> dia e hora de Lisboa; "2026-12-27" -> hora vazia (por confirmar). */
function paraLisboa(inicio: string): { dia: string; hora: string } {
  if (semHora(inicio)) return { dia: inicio, hora: '' };
  const p = Object.fromEntries(partesLisboa.formatToParts(new Date(inicio)).map((x) => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}
/** Dia e hora de Lisboa -> "AAAA-MM-DDTHH:MM:00Z" (ou só o dia, sem hora). */
function deLisboa(dia: string, hora: string): string {
  if (!hora) return dia;
  const palpite = Date.parse(`${dia}T${hora}:00Z`);
  const l = paraLisboa(new Date(palpite).toISOString());
  const desvio = Date.parse(`${l.dia}T${l.hora}:00Z`) - palpite;
  return new Date(palpite - desvio).toISOString().replace('.000Z', 'Z');
}

/** Lugares possíveis para um lado do jogo i: apurados, repescagem e vencedores/vencidos dos anteriores. */
function opcoesLugar(r: Regra, i: number): Lugar[] {
  const o: Lugar[] = [];
  for (const [g, n] of Object.entries(r.apurados).sort()) for (let p = 1; p <= n; p++) o.push({ grupo: g, posicao: p });
  if (r.repescagem) for (let m = 1; m <= r.repescagem.quantos; m++) o.push({ melhor: m });
  for (const j of r.jogos.slice(0, i)) o.push({ vencedor: j.ref }, { vencido: j.ref });
  return o;
}

function campo(rotulo: string, controlo: HTMLElement): HTMLLabelElement {
  const l = document.createElement('label');
  l.className = 'campo';
  l.append(rotulo, controlo);
  return l;
}

function resumoRegra(r: Regra): string {
  const diretos = Object.entries(r.apurados).sort();
  const total = diretos.reduce((s, [, n]) => s + n, 0) + (r.repescagem?.quantos ?? 0);
  const partes = diretos.map(([g, n]) => `${n} do grupo ${g}`);
  if (r.repescagem) {
    const rp = r.repescagem;
    partes.push(`${rp.quantos === 1 ? 'o melhor' : `os ${rp.quantos} melhores`} ${rp.posicao}.º entre os grupos ${rp.grupos.join(' e ')}`);
  }
  return `Passam ${total}: ${partes.join(', ').replace(/, ([^,]*)$/, ' e $1')}.`;
}

function verificar(): string | null {
  if (!regra || !elim) return 'A carregar…';
  return verificarRegra(regra, new Map(Object.entries(elim.grupos)));
}

function mostrarErroRegra() {
  const e = verificar();
  const el = $('[data-elim-erro]');
  el.textContent = e ?? '';
  el.hidden = !e;
  $<HTMLButtonElement>('[data-elim-publicar]').disabled = !!e;
  $<HTMLButtonElement>('[data-elim-guardar]').disabled = !!e;
}

function desenharJogos() {
  if (!regra) return;
  const r = regra;
  const lista = $('[data-elim-jogos]');
  lista.replaceChildren(
    ...r.jogos.map((j, i) => {
      const li = document.createElement('li');
      li.className = 'elim-jogo';
      const nome = document.createElement('p');
      nome.className = 'nome-jogo';
      nome.textContent = nomeJogo(r, j.ref);
      const { dia, hora } = paraLisboa(j.inicio);
      const d = document.createElement('input');
      d.type = 'date';
      d.value = dia;
      d.required = true;
      const h = document.createElement('input');
      h.type = 'time';
      h.value = hora;
      h.step = '300';
      const mudarHora = () => {
        if (!d.value) return;
        j.inicio = deLisboa(d.value, h.value);
        mostrarErroRegra();
      };
      d.addEventListener('change', mudarHora);
      h.addEventListener('change', mudarHora);
      const lados = (['casa', 'fora'] as const).map((lado) => {
        const s = document.createElement('select');
        for (const l of opcoesLugar(r, i)) {
          const o = document.createElement('option');
          o.value = JSON.stringify(l);
          o.textContent = textoLugar(l, r);
          o.selected = o.value === JSON.stringify(j[lado]);
          s.append(o);
        }
        s.addEventListener('change', () => {
          j[lado] = JSON.parse(s.value) as Lugar;
          mostrarErroRegra();
        });
        return campo(lado === 'casa' ? 'Casa' : 'Fora', s);
      });
      li.append(nome, campo('Dia', d), campo('Hora (vazia: a confirmar)', h), ...lados);
      return li;
    }),
  );
}

const NOME_FASE: Record<string, string> = { oitavos: 'Oitavos', quartos: 'Quartos', meias: 'Meias-finais', terceiro: '3.º e 4.º lugar', final: 'Final' };

/** Um seletor por fase do quadro: penáltis diretos, ou prolongamento (2×5 min) e penáltis. */
function desenharDesempate() {
  if (!regra) return;
  const r = regra;
  const fases = FASES_ELIMINATORIAS.filter((f) => r.jogos.some((j) => j.fase === f));
  $('[data-elim-desempate]').replaceChildren(
    ...fases.map((f) => {
      const s = document.createElement('select');
      for (const [valor, texto] of [
        ['penaltis', 'Penáltis diretos'],
        ['prolongamento', 'Prolongamento (2×5 min) e penáltis'],
      ]) {
        const o = document.createElement('option');
        o.value = valor;
        o.textContent = texto;
        o.selected = modoDesempate(r, f) === valor;
        s.append(o);
      }
      s.addEventListener('change', () => {
        r.desempate = { ...r.desempate, [f]: s.value as 'penaltis' | 'prolongamento' };
      });
      return campo(NOME_FASE[f] ?? f, s);
    }),
  );
}

function desenharElim(p: PainelElim) {
  elim = p;
  regra = structuredClone(p.rascunho);
  const igual = p.publicada && JSON.stringify(p.publicada) === JSON.stringify(p.rascunho);
  $('[data-elim-estado]').textContent = p.publicada
    ? igual
      ? 'Publicado: o site (fase Torneio) mostra o quadro.'
      : 'Publicado, mas o rascunho tem alterações por publicar.'
    : `Não publicado: o site mostra "Quadro das eliminatórias: em breve".${p.rascunhoGuardado ? '' : ' É a proposta da comissão (ainda por aprovar).'}`;
  $('[data-elim-regra]').textContent = resumoRegra(regra);
  const prov = $<HTMLInputElement>('[data-elim-provisorio]');
  prov.checked = regra.provisorio;
  desenharDesempate();
  desenharJogos();
  mostrarErroRegra();

  $('[data-elim-agora]').hidden = !p.publicada;
  $('[data-elim-lugares]').replaceChildren(
    ...p.lugares.map((l) => {
      const li = document.createElement('li');
      const lado = (x: (typeof l)['casa']) => (x.equipa ? x.equipa.nome : `(${x.origem.replace(/ (?=\S{1,5}$)/, '\u00a0')})`);
      const forte = document.createElement('strong');
      forte.textContent = `${l.nome}: `;
      li.append(forte, `${lado(l.casa)} × ${lado(l.fora)}`);
      if (!l.casa.equipa || !l.fora.equipa) li.classList.add('falta');
      return li;
    }),
  );

  $('[data-elim-sorteios]').hidden = p.pendentes.length === 0;
  $('[data-elim-pendentes]').replaceChildren(
    ...p.pendentes.map((pe) => {
      const caixa = document.createElement('div');
      caixa.className = 'pendente';
      const t = document.createElement('p');
      const onde = pe.chave === 'repescagem' ? 'Repescagem' : `Grupo ${pe.chave}`;
      t.textContent = `${onde}: empate total entre ${pe.equipas.map((e) => e.nome).join(', ').replace(/, ([^,]*)$/, ' e $1')}.${
        pe.contaParaApuramento ? ' Decide quem passa ou com quem joga.' : ' Não muda o apuramento.'
      }`;
      const selects = pe.equipas.map((_, k) => {
        const s = document.createElement('select');
        for (const e of pe.equipas) {
          const o = document.createElement('option');
          o.value = String(e.id);
          o.textContent = e.nome;
          s.append(o);
        }
        s.selectedIndex = k;
        return s;
      });
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'botao primario';
      b.textContent = 'Gravar o resultado do sorteio';
      b.addEventListener('click', () => {
        const ordem = selects.map((s) => Number(s.value));
        if (new Set(ordem).size !== ordem.length) {
          avisar('Cada equipa só pode aparecer uma vez na ordem do sorteio.');
          return;
        }
        void acao('/api/admin/sorteio', { chave: pe.chave, ordem }, `Sorteio gravado (${onde}).`);
      });
      caixa.append(t, ...selects.map((s, k) => campo(`${k + 1}.º`, s)), b);
      return caixa;
    }),
  );
}

async function carregarElim() {
  const { estado, dados } = await pedir<PainelElim & { erro?: string }>('/api/admin/eliminatorias');
  if (estado !== 200) throw new Error(dados.erro ?? `HTTP ${estado}`);
  desenharElim(dados);
}

function ligarElim() {
  $<HTMLInputElement>('[data-elim-provisorio]').addEventListener('change', (e) => {
    if (regra) regra.provisorio = (e.target as HTMLInputElement).checked;
  });
  $('[data-elim-guardar]').addEventListener('click', () => {
    if (regra && !verificar()) void acao('/api/admin/eliminatorias/guardar', { regra, publicar: false }, 'Rascunho guardado (não está público).');
  });
  $('[data-elim-publicar]').addEventListener('click', () => {
    if (!regra || verificar()) return;
    $('[data-elim-texto-confirmar]').textContent =
      `Publicar o quadro (${regra.jogos.length} jogos)? Na fase "Torneio", o público passa a ver os cruzamentos e os horários${
        regra.provisorio ? ', marcados como provisórios' : ''
      }.`;
    $('[data-confirmar-elim]').hidden = false;
    $<HTMLButtonElement>('[data-sim-elim]').focus();
  });
  $('[data-nao-elim]').addEventListener('click', () => {
    $('[data-confirmar-elim]').hidden = true;
  });
  $('[data-sim-elim]').addEventListener('click', () => {
    if (regra) void acao('/api/admin/eliminatorias/guardar', { regra, publicar: true }, 'Eliminatórias publicadas.');
  });
}

// ---- Nomes curtos dos jogadores ------------------------------------------------------------------

interface JogadorAdmin {
  id: number;
  equipa: number;
  equipaNome: string;
  sigla: string;
  nome: string;
  nomeCurto: string | null;
  calculado: string;
  colisao: string;
  numero: number | null;
}
let jogadoresAdmin: JogadorAdmin[] = [];

function desenharNomes() {
  const sel = $<HTMLSelectElement>('[data-nomes-equipa]');
  const equipa = Number(sel.value);
  $('[data-nomes]').replaceChildren(
    ...jogadoresAdmin
      .filter((j) => j.equipa === equipa)
      .map((j) => {
        const li = document.createElement('li');
        const completo = document.createElement('span');
        completo.className = 'completo';
        completo.textContent = `${j.numero !== null ? `${j.numero} · ` : ''}${j.nome}`;
        const nota = document.createElement('small');
        nota.textContent = j.colisao !== 'nenhuma' ? `Calculado: ${j.calculado} (nome repetido na equipa)` : `Calculado: ${j.calculado}`;
        completo.append(nota);
        const input = document.createElement('input');
        input.maxLength = 40;
        input.value = j.nomeCurto ?? '';
        input.placeholder = j.calculado;
        input.setAttribute('aria-label', `Nome curto de ${j.nome}`);
        const rotulo = campo('Nome curto', input);
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'botao secundario';
        b.textContent = 'Guardar';
        b.addEventListener('click', async () => {
          b.disabled = true;
          try {
            const { estado, dados } = await pedir<{ erro?: string }>('/api/admin/jogadores/nome-curto', { id: j.id, nome_curto: input.value.trim() || null }, novaChave());
            if (estado >= 400) avisar(dados.erro ?? `Não foi possível (HTTP ${estado}).`);
            else {
              j.nomeCurto = input.value.trim() || null;
              avisar(`Nome curto guardado: ${j.nomeCurto ?? j.calculado}`, true);
            }
          } catch {
            if (aviso.hidden) avisar('Sem ligação ao servidor. Tenta outra vez.');
          }
          b.disabled = false;
        });
        li.append(completo, rotulo, b);
        return li;
      }),
  );
}

async function carregarNomes() {
  const { estado, dados } = await pedir<{ jogadores: JogadorAdmin[]; erro?: string }>('/api/admin/jogadores');
  if (estado !== 200) throw new Error(dados.erro ?? `HTTP ${estado}`);
  jogadoresAdmin = dados.jogadores;
  const sel = $<HTMLSelectElement>('[data-nomes-equipa]');
  const equipas = [...new Map(jogadoresAdmin.map((j) => [j.equipa, j.equipaNome])).entries()];
  sel.replaceChildren(...equipas.map(([id, nome]) => new Option(nome, String(id))));
  sel.onchange = desenharNomes;
  desenharNomes();
}

// ---- Taça do Bar: registo do dia ----------------------------------------------------------------

interface PainelTaca {
  equipas: { id: number; nome: string; teste: boolean; total: number }[];
  lotes: { lote: string; quando: string; anulado: boolean; linhas: { equipa: number; quantidade: number }[] }[];
}
let taca: PainelTaca | null = null;
/** O lote da soma por confirmar: o mesmo nas novas tentativas (não soma duas vezes). */
let loteTaca: string | null = null;
const MAX_TACA = 1000;

function lerTaca(): { linhas: { equipa_id: number; quantidade: number }[]; erro: string | null } {
  const linhas: { equipa_id: number; quantidade: number }[] = [];
  let erro: string | null = null;
  for (const input of $$<HTMLInputElement>('[data-taca-linhas] input')) {
    const t = input.value.trim();
    const n = t === '' ? 0 : Number(t);
    const mau = !Number.isInteger(n) || n < 0 || n > MAX_TACA;
    input.setAttribute('aria-invalid', String(mau));
    if (mau) erro ??= `Quantidade inválida (${t}): só números inteiros de 0 a ${MAX_TACA}.`;
    else if (n > 0) linhas.push({ equipa_id: Number(input.dataset.equipa), quantidade: n });
  }
  return { linhas, erro };
}

function desenharTaca() {
  if (!taca) return;
  const reais = taca.equipas.filter((e) => !e.teste);
  const nome = new Map(taca.equipas.map((e) => [e.id, e.nome]));
  const cab = document.createElement('li');
  cab.className = 'cabecalho';
  cab.append(...['Equipa', 'Hoje', 'Total'].map((t, i) => Object.assign(document.createElement('span'), { textContent: t, className: i === 2 ? 'total' : '' })));
  $('[data-taca-linhas]').replaceChildren(
    cab,
    ...reais.map((e) => {
      const li = document.createElement('li');
      const n = document.createElement('span');
      n.textContent = e.nome;
      const input = document.createElement('input');
      input.type = 'number';
      input.inputMode = 'numeric';
      input.min = '0';
      input.max = String(MAX_TACA);
      input.step = '1';
      input.placeholder = '0';
      input.dataset.equipa = String(e.id);
      input.setAttribute('aria-label', `Bebidas de hoje: ${e.nome}`);
      input.addEventListener('input', () => {
        loteTaca = null;
        $('[data-confirmar-taca]').hidden = true;
      });
      const total = document.createElement('span');
      total.className = 'total';
      total.textContent = String(e.total);
      total.setAttribute('aria-label', `Total atual: ${e.total}`);
      li.append(n, input, total);
      return li;
    }),
  );
  const fData = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  $('[data-taca-lotes]').replaceChildren(
    ...(taca.lotes.length
      ? taca.lotes.map((l) => {
          const li = document.createElement('li');
          const texto = document.createElement('span');
          const resumo = document.createElement('span');
          resumo.textContent = l.linhas.map((x) => `${nome.get(x.equipa) ?? '?'} +${x.quantidade}`).join(', ');
          if (l.anulado) resumo.className = 'anulado';
          const quando = document.createElement('small');
          quando.textContent = `${fData.format(new Date(l.quando))}${l.anulado ? ' · anulado' : ''}`;
          texto.append(resumo, quando);
          li.append(texto);
          if (!l.anulado) {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'botao secundario';
            b.textContent = 'Anular';
            b.addEventListener('click', async () => {
              if (b.dataset.confirmar !== 'sim') {
                b.dataset.confirmar = 'sim';
                b.className = 'botao perigo';
                b.textContent = 'Confirmar anulação';
                return;
              }
              b.disabled = true;
              try {
                const { estado, dados } = await pedir<{ erro?: string }>('/api/admin/cervejas/dia', { anula_lote: l.lote }, novaChave());
                if (estado >= 400) avisar(dados.erro ?? `Não foi possível (HTTP ${estado}).`);
                else avisar('Registo do dia anulado: saiu do total.', true);
              } catch {
                if (aviso.hidden) avisar('Sem ligação ao servidor. Tenta outra vez.');
              }
              await carregarTaca().catch(() => undefined);
              await atualizar().catch(() => undefined);
            });
            li.append(b);
          }
          return li;
        })
      : [Object.assign(document.createElement('li'), { textContent: 'Ainda não há registos do dia.' })]),
  );
}

async function carregarTaca() {
  const { estado, dados } = await pedir<PainelTaca & { erro?: string }>('/api/admin/bar');
  if (estado !== 200) throw new Error(dados.erro ?? `HTTP ${estado}`);
  taca = dados;
  desenharTaca();
}

function ligarTaca() {
  $('[data-taca-somar]').addEventListener('click', () => {
    const { linhas, erro } = lerTaca();
    if (erro) return avisar(erro);
    if (!linhas.length) return avisar('Escreve pelo menos uma quantidade maior que 0.');
    const nome = new Map((taca?.equipas ?? []).map((e) => [e.id, e.nome]));
    loteTaca ??= novaChave().slice(0, 24);
    const total = linhas.reduce((s, l) => s + l.quantidade, 0);
    $('[data-taca-texto-confirmar]').textContent = `Somar ao total: ${linhas.map((l) => `${nome.get(l.equipa_id) ?? '?'} +${l.quantidade}`).join(', ')} (${total} no total)?`;
    $('[data-confirmar-taca]').hidden = false;
    $<HTMLButtonElement>('[data-sim-taca]').focus();
  });
  $('[data-nao-taca]').addEventListener('click', () => {
    $('[data-confirmar-taca]').hidden = true;
  });
  $('[data-sim-taca]').addEventListener('click', async () => {
    const { linhas, erro } = lerTaca();
    if (erro || !linhas.length || !loteTaca) return;
    const sim = $<HTMLButtonElement>('[data-sim-taca]');
    sim.disabled = true;
    try {
      const { estado, dados } = await pedir<{ erro?: string; total?: number; repetido?: boolean }>('/api/admin/cervejas/dia', { lote: loteTaca, linhas }, novaChave());
      if (estado >= 400) avisar(dados.erro ?? `Não foi possível (HTTP ${estado}).`);
      else {
        avisar(dados.repetido ? 'Este registo já tinha sido somado (não somou outra vez).' : `Somado ao total: ${dados.total} bebidas.`, true);
        loteTaca = null;
        $$<HTMLInputElement>('[data-taca-linhas] input').forEach((i) => (i.value = ''));
        $('[data-confirmar-taca]').hidden = true;
      }
    } catch {
      if (aviso.hidden) avisar('Sem ligação ao servidor. Tenta outra vez (não soma duas vezes).');
    }
    sim.disabled = false;
    await carregarTaca().catch(() => undefined);
    await atualizar().catch(() => undefined);
  });
}

// ---- Prémios -----------------------------------------------------------------------------------

interface Premios {
  guardaRedes: { jogador: number; nome: string; equipa: number; jogos: number; cleanSheets: number; sofridos: number; partilhados: number }[];
  semGuardaRedes: { jogo: string; equipa: number }[];
  fairPlay: { equipa: number; jogos: number; amarelos: number; vermelhos: number; pontos: number; brancos: number }[];
  marcadores: { jogador: number; nome: string; equipa: number; golos: number; jogos: number }[];
  mvps: { jogador: number; nome: string; equipa: number; mvps: number }[];
  semMvp: string[];
  taca: { equipa: number; pontos: number }[];
  brancosJogadores: { jogador: number; nome: string; equipa: number; brancos: number }[];
  brancosEquipas: { equipa: number; aEquipa: number; dosJogadores: number; total: number }[];
  equipas: { id: number; nome: string; sigla: string }[];
}

const decimal = new Intl.NumberFormat('pt-PT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Tabela de uma categoria. `chave` diz o que conta para o lugar: linhas com a mesma chave ficam com o
 * mesmo lugar e marcadas "empate" (nada é decidido automaticamente).
 */
function tabelaPremio<T>(titulo: string, nota: string, colunas: string[], linhas: T[], chave: (l: T) => string, celulas: (l: T) => (string | number)[]) {
  const sec = document.createElement('section');
  sec.className = 'premio';
  const h = document.createElement('h3');
  h.textContent = titulo;
  sec.append(h);
  if (nota) {
    const p = document.createElement('p');
    p.className = 'nota';
    p.textContent = nota;
    sec.append(p);
  }
  if (!linhas.length) {
    const p = document.createElement('p');
    p.className = 'vazio';
    p.textContent = 'Ainda sem dados.';
    sec.append(p);
    return sec;
  }
  const t = document.createElement('table');
  const th = t.createTHead().insertRow();
  for (const c of ['#', ...colunas]) {
    const x = document.createElement('th');
    x.scope = 'col';
    x.textContent = c;
    th.append(x);
  }
  const corpo = t.createTBody();
  const chaves = linhas.map(chave);
  linhas.forEach((l, i) => {
    const tr = corpo.insertRow();
    const primeiro = chaves.indexOf(chaves[i]);
    const empate = chaves.filter((k) => k === chaves[i]).length > 1;
    if (empate) tr.className = 'empate';
    tr.insertCell().textContent = `${primeiro + 1}.º${empate ? ' =' : ''}`;
    for (const v of celulas(l)) tr.insertCell().textContent = String(v);
  });
  sec.append(t);
  if (chaves.some((k, i) => chaves.indexOf(k) !== i)) {
    const p = document.createElement('p');
    p.className = 'nota';
    p.textContent = '"=" é empate: a organização decide.';
    sec.append(p);
  }
  return sec;
}

function desenharPremios(p: Premios) {
  const eq = new Map(p.equipas.map((e) => [e.id, e]));
  const nomeEq = (id: number) => eq.get(id)?.nome ?? '?';
  const siglas = (l: { jogo: string; equipa: number }[]) => l.map((x) => `${x.jogo} (${eq.get(x.equipa)?.sigla ?? '?'})`).join(', ');
  // Pontos por jogo como fração reduzida (chave exata para os empates).
  const mdc = (a: number, b: number): number => (b ? mdc(b, a % b) : a);
  const fracao = (a: number, b: number) => (b ? `${a / (mdc(a, b) || 1)}/${b / (mdc(a, b) || 1)}` : '–');
  $('[data-premios-tabelas]').replaceChildren(
    tabelaPremio(
      '1. Guarda-redes com mais clean sheets',
      `Conta para quem está marcado como GR na ficha do jogo; clean sheet = 0 golos sofridos no tempo regulamentar e no prolongamento (os penáltis do desempate não contam). Média = golos sofridos por jogo.${
        p.guardaRedes.some((g) => g.partilhados) ? ' "partilhado": jogos em que a equipa tinha mais de um GR marcado (contam para todos).' : ''
      }${p.semGuardaRedes.length ? ` Sem GR marcado na ficha (não dão clean sheet): ${siglas(p.semGuardaRedes)}.` : ''}`,
      ['Jogador', 'Equipa', 'Jogos GR', 'Clean sheets', 'Sofridos', 'Média'],
      p.guardaRedes,
      (g) => String(g.cleanSheets),
      (g) => [g.nome, nomeEq(g.equipa), `${g.jogos}${g.partilhados ? ` (${g.partilhados} partilhado${g.partilhados === 1 ? '' : 's'})` : ''}`, g.cleanSheets, g.sofridos, g.jogos ? decimal.format(g.sofridos / g.jogos) : '–'],
    ),
    tabelaPremio(
      '2. Fair-play por equipa',
      'J = jogos. Amarelo 1 ponto (dois amarelos no mesmo jogo: 1 + 1 = 2), vermelho direto 3. Ordem: menos pontos por jogo; no empate, mais brancos (jogadores + equipa). Os brancos não mexem nos pontos.',
      ['Equipa', 'J', 'Am.', 'Verm.', 'Pts', 'Pts/jogo', 'Brancos'],
      p.fairPlay,
      (f) => `${fracao(f.pontos, f.jogos)}|${f.brancos}`,
      (f) => [nomeEq(f.equipa), f.jogos, f.amarelos, f.vermelhos, f.pontos, f.jogos ? decimal.format(f.pontos / f.jogos) : '–', f.brancos],
    ),
    tabelaPremio('3. Melhor marcador', 'Golos (sem autogolos nem penáltis do desempate); jogos em que esteve na ficha.', ['Jogador', 'Equipa', 'Golos', 'Jogos'], p.marcadores, (m) => String(m.golos), (m) => [
      m.nome,
      nomeEq(m.equipa),
      m.golos,
      m.jogos,
    ]),
    tabelaPremio(
      '4. Mais MVPs',
      `Todos os jogos, também os dos grupos.${p.semMvp.length ? ` Jogos sem MVP: ${p.semMvp.join(', ')}.` : ''}`,
      ['Jogador', 'Equipa', 'MVPs'],
      p.mvps,
      (m) => String(m.mvps),
      (m) => [m.nome, nomeEq(m.equipa), m.mvps],
    ),
    tabelaPremio('5. Taça do Bar', 'Ranking atual.', ['Equipa', 'Pontos'], p.taca, (l) => String(l.pontos), (l) => [nomeEq(l.equipa), l.pontos]),
    tabelaPremio('6. Cartões brancos · jogadores', '', ['Jogador', 'Equipa', 'Brancos'], p.brancosJogadores, (b) => String(b.brancos), (b) => [b.nome, nomeEq(b.equipa), b.brancos]),
    tabelaPremio(
      '6. Cartões brancos · equipas',
      'Dados à equipa (sem jogador) e aos jogadores da equipa.',
      ['Equipa', 'À equipa', 'Dos jogadores', 'Total'],
      p.brancosEquipas,
      (b) => String(b.total),
      (b) => [nomeEq(b.equipa), b.aEquipa, b.dosJogadores, b.total],
    ),
  );
  $('[data-premios-hora]').textContent = `Lido às ${hora.format(new Date())}. Só jogos terminados; jogos anulados e equipa desclassificada de fora.`;
}

async function carregarPremios() {
  const { estado, dados } = await pedir<Premios>('/api/admin/premios');
  if (estado !== 200) throw new Error(`HTTP ${estado}`);
  desenharPremios(dados);
}

function ligarPremios() {
  $('[data-premios-atualizar]').addEventListener('click', () => void carregarPremios().catch((e) => avisar(`Não foi possível ler os prémios: ${(e as Error).message}`)));
  // Imprimir: só a secção dos prémios, numa página A4 limpa (ver @media print).
  $('[data-premios-imprimir]').addEventListener('click', () => {
    document.body.classList.add('imprimir-premios');
    window.print();
  });
  window.addEventListener('afterprint', () => document.body.classList.remove('imprimir-premios'));
}

// ---- Equipas desclassificadas ------------------------------------------------------------------

interface EquipaDesc {
  id: number;
  nome: string;
  sigla: string;
  grupo: string | null;
  desclassificada: boolean;
  jogos: number;
}
let descEscolhida: EquipaDesc | null = null;

async function carregarDesc() {
  const { estado, dados } = await pedir<{ equipas: EquipaDesc[] }>('/api/admin/equipas-desclassificar');
  if (estado !== 200) throw new Error(`HTTP ${estado}`);
  $('[data-desc-lista]').replaceChildren(
    ...dados.equipas.map((e) => {
      const li = document.createElement('li');
      const nome = document.createElement('span');
      nome.textContent = `${e.nome}${e.grupo ? ` (Grupo ${e.grupo})` : ''}`;
      if (e.desclassificada) {
        const m = document.createElement('span');
        m.className = 'marca-desc';
        m.textContent = `Desclassificada · ${e.jogos} jogos anulados`;
        nome.append(m);
      }
      const b = document.createElement('button');
      b.type = 'button';
      b.className = e.desclassificada ? 'botao secundario' : 'botao perigo';
      b.textContent = e.desclassificada ? 'Reverter' : 'Desclassificar';
      b.addEventListener('click', () => {
        descEscolhida = e;
        $('[data-desc-texto-confirmar]').textContent = e.desclassificada
          ? `Reverter a desclassificação de ${e.nome}? Os ${e.jogos} jogos dos grupos voltam a contar e a aparecer, com os jogadores.`
          : `Desclassificar ${e.nome}? Os ${e.jogos} jogos dos grupos ficam anulados (não contam para nada e saem do site) e os jogadores saem do site. As eliminatórias são recalculadas.`;
        $('[data-confirmar-desc]').hidden = false;
        $<HTMLButtonElement>('[data-nao-desc]').focus();
      });
      li.append(nome, b);
      return li;
    }),
  );
}

function ligarDesc() {
  $('[data-nao-desc]').addEventListener('click', () => {
    descEscolhida = null;
    $('[data-confirmar-desc]').hidden = true;
  });
  $('[data-sim-desc]').addEventListener('click', async () => {
    const e = descEscolhida;
    if (!e) return;
    $('[data-confirmar-desc]').hidden = true;
    await acao('/api/admin/desclassificar', { equipa_id: e.id, desclassificada: !e.desclassificada }, e.desclassificada ? `${e.nome}: desclassificação revertida.` : `${e.nome}: desclassificada.`);
    descEscolhida = null;
    await carregarDesc().catch(() => undefined);
  });
}

async function iniciar() {
  let eu: Painel['eu'];
  try {
    const r = await pedir<Painel['eu'] & { erro?: string }>('/api/admin/eu');
    if (r.estado !== 200) throw new Error(r.dados.erro ?? `HTTP ${r.estado}`);
    eu = r.dados;
  } catch (e) {
    $('[data-quem]').textContent = 'Sem acesso.';
    if (aviso.hidden) avisar(`Não foi possível entrar: ${(e as Error).message}`);
    return;
  }
  const quem = $('[data-quem]');
  const email = document.createElement('strong');
  email.textContent = eu.email;
  const perfil = document.createElement('span');
  perfil.className = 'perfil';
  perfil.textContent = PERFIS[eu.perfil] ?? eu.perfil;
  quem.replaceChildren('Entraste como ', email, perfil);

  $('[data-mesa]').hidden = eu.perfil !== 'admin' && eu.perfil !== 'mesa';
  $('[data-rececao]').hidden = eu.perfil === 'bar';
  if (eu.perfil !== 'admin') return;
  $$('[data-so-admin]').forEach((s) => (s.hidden = false));
  await atualizar().catch((e) => avisar(`Não foi possível ler o estado: ${(e as Error).message}`));
  ligarElim();
  await carregarElim().catch((e) => avisar(`Não foi possível ler as eliminatórias: ${(e as Error).message}`));
  await carregarNomes().catch((e) => avisar(`Não foi possível ler os jogadores: ${(e as Error).message}`));
  ligarPremios();
  await carregarPremios().catch((e) => avisar(`Não foi possível ler os prémios: ${(e as Error).message}`));
  ligarDesc();
  await carregarDesc().catch((e) => avisar(`Não foi possível ler as equipas: ${(e as Error).message}`));
  ligarTaca();
  await carregarTaca().catch((e) => avisar(`Não foi possível ler a Taça do Bar: ${(e as Error).message}`));

  $$<HTMLInputElement>('input[name="fase"]').forEach((r) =>
    r.addEventListener('change', () => {
      faseEscolhida = r.value as Fase;
      $('[data-confirmar-fase]').hidden = true;
      if (painel) $<HTMLButtonElement>('[data-mudar-fase]').disabled = faseEscolhida === painel.fase;
    }),
  );
  $('[data-mudar-fase]').addEventListener('click', () => {
    if (!painel || !faseEscolhida) return;
    $('[data-texto-confirmar]').textContent =
      `Mudar o site de "${NOMES[painel.fase]}" para "${NOMES[faseEscolhida]}"? O público vê a mudança em segundos.`;
    $('[data-confirmar-fase]').hidden = false;
    $<HTMLButtonElement>('[data-sim-fase]').focus();
  });
  $('[data-nao-fase]').addEventListener('click', () => {
    $('[data-confirmar-fase]').hidden = true;
  });
  $('[data-sim-fase]').addEventListener('click', () => {
    if (!faseEscolhida) return;
    const f = faseEscolhida;
    void acao('/api/admin/fase', { fase: f, confirmar: f }, `Fase mudada para "${NOMES[f]}".`);
  });

  $$<HTMLButtonElement>('[data-ver]').forEach((b) =>
    b.addEventListener('click', () =>
      acao(
        '/api/admin/previsualizacao',
        { fase: b.dataset.ver },
        `Pré-visualização: ${NOMES[b.dataset.ver!]}. Abre o site para ver.`,
        false,
      ),
    ),
  );
  $('[data-ver-parar]').addEventListener('click', () =>
    acao('/api/admin/previsualizacao', { fase: null }, 'Pré-visualização parada.', false),
  );

  $('[data-teste-carregar]').addEventListener('click', () =>
    acao('/api/admin/teste/carregar', { conjunto: 'exemplo' }, 'Dados de teste carregados.'),
  );
  $('[data-teste-jogo]').addEventListener('click', () =>
    acao('/api/admin/teste/carregar', { conjunto: 'jogo' }, 'Jogo a fingir carregado. Abre a mesa do jogo e a pré-visualização "Torneio".'),
  );
  $('[data-teste-apagar]').addEventListener('click', () => {
    $('[data-confirmar-apagar]').hidden = false;
    $<HTMLButtonElement>('[data-sim-apagar]').focus();
  });
  $('[data-nao-apagar]').addEventListener('click', () => {
    $('[data-confirmar-apagar]').hidden = true;
  });
  $('[data-sim-apagar]').addEventListener('click', () =>
    acao('/api/admin/teste/apagar', {}, 'Dados de teste apagados.'),
  );

  $('[data-registo-mais]').addEventListener('click', async () => {
    const { dados } = await pedir<{ auditoria: LinhaRegisto[] }>(`/api/admin/auditoria?antes=${ultimoId ?? ''}`);
    mostrarRegisto(dados.auditoria ?? [], true);
  });
}

void iniciar();
