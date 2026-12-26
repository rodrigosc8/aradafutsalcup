// Receção (check-in). Como a mesa: as escritas entram numa fila guardada no aparelho (localStorage),
// saem pela ordem com Idempotency-Key fixo (repetir não duplica) e, sem rede, ficam "por enviar".
// - "Fazer check-in" regista logo a hora (a do aparelho, se ficar na fila; o servidor guarda a primeira);
// - "Guardar" envia a ficha de jogo da equipa (a mesma da mesa) com treinador, delegado e pessoas extra;
// - o que se está a editar não é apagado pelas atualizações do servidor (só depois de guardar).
// Tolerância de 10 minutos (regulamento, art. 8): sem check-in 10 min depois da hora do jogo, aviso.
import { perguntar, textoSuspenso, textoSuspensoCurto, type SuspensaoAviso } from './pergunta';
import { ouvirDireto } from './direto-admin';
import { enviarPedidos, type FimEnvio } from './fila';
import { logo, temLogo } from './logos';
import { avisoSessao, pedidoAdmin, semSessao, sessaoValida } from './sessao';
import { caminhoJogo } from '../../worker/enderecos';

type Estado = 'agendado' | 'a-decorrer' | 'intervalo' | 'terminado';
interface JogoLista {
  id: number;
  ref: string | null;
  fase: string;
  grupo: string | null;
  inicio: string;
  estado: Estado;
  teste: number;
  casa: number | null;
  fora: number | null;
  casaOrigem: string | null;
  foraOrigem: string | null;
  casaNome: string | null;
  casaSigla: string | null;
  casaSlug: string | null;
  foraNome: string | null;
  foraSigla: string | null;
  foraSlug: string | null;
  casaCheckin: string | null;
  foraCheckin: string | null;
  casaFicha: number;
  foraFicha: number;
}
interface DadosLista {
  agora: number;
  toleranciaMin: number;
  dia: string;
  dias: string[];
  jogos: JogoLista[];
  erro?: string;
}
interface Equipa {
  id: number;
  nome: string;
  slug: string | null;
  sigla: string;
  cor: string;
}
interface Jogador {
  id: number;
  equipa: number;
  nome: string;
  numero: number | null;
  posicao: string | null;
}
interface LinhaFicha {
  equipa: number;
  jogador: number;
  numero: number | null;
  capitao: boolean;
  gr: boolean;
}
interface LinhaRececao {
  equipa: number;
  checkin: string | null;
  treinador: string | null;
  delegado: string | null;
  extras: number;
}
interface DadosJogo {
  agora: number;
  toleranciaMin: number;
  jogo: { id: number; ref: string | null; fase: string; grupo: string | null; inicio: string; estado: Estado; teste: number; casa: number | null; fora: number | null };
  equipas: Equipa[];
  jogadores: Jogador[];
  fichas: LinhaFicha[];
  rececao: LinhaRececao[];
  suspensos: number[];
  /** Os suspensos com o jogo da expulsão (para o aviso). */
  suspensoes?: SuspensaoAviso[];
  erro?: string;
}
interface Linha {
  id: number;
  numero: number | null;
  capitao: boolean;
  gr: boolean;
}
interface CorpoGuardar {
  jogo_id: number;
  equipa_id: number;
  jogadores: Linha[];
  treinador: string | null;
  delegado: string | null;
  extras: number;
  confirmar_suspensos: number[];
  /** Jogadores fora da ficha que perdem o número no plantel ("Continuar" no aviso). */
  confirmar_numeros?: number[];
}
interface CorpoCheckin {
  jogo_id: number;
  equipa_id: number;
  checkin: true;
  quando: number;
}
interface Pedido {
  id: string;
  corpo: CorpoGuardar | CorpoCheckin;
}
/** O que está a ser editado numa equipa (até guardar). */
interface Rascunho {
  linhas: Map<number, Linha>;
  treinador: string;
  delegado: string;
  extras: number;
  confirmados: Set<number>;
  sujo: boolean;
}

const CHAVE_FILA = 'rececao-fila';
const CHAVE_JOGO = 'rececao-jogo';
const MAX_JOGADORES = 12;
const MAX_EXTRAS = 20;
const FASES: Record<string, string> = { quartos: 'Quartos-de-final', meias: 'Meia-final', terceiro: '3.º e 4.º lugar', final: 'Final' };

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string) => [...document.querySelectorAll<T>(s)];
const HORA = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', hour: '2-digit', minute: '2-digit' });
const DIA = new Intl.DateTimeFormat('pt-PT', { timeZone: 'Europe/Lisbon', weekday: 'short', day: 'numeric', month: 'short' });
const hora = (iso: string) => HORA.format(new Date(iso));

let eu: { email: string; perfil: string } | null = null;
let fila: Pedido[] = lerFila();
let aEnviar = false;
let semRede = false;
let sessaoExpirada = false;
let repetirEm: ReturnType<typeof setTimeout> | undefined;
let desvio = 0;
let diaEscolhido: string | null = null;
let jogoAberto: number | null = null;
let servidor: DadosJogo | null = null;
let equipaSel: number | null = null;
const rascunhos = new Map<number, Rascunho>();

function lerFila(): Pedido[] {
  try {
    const f = JSON.parse(localStorage.getItem(CHAVE_FILA) ?? '[]');
    return Array.isArray(f) ? f : [];
  } catch {
    return [];
  }
}
const gravarFila = () => localStorage.setItem(CHAVE_FILA, JSON.stringify(fila));
const agoraServidor = () => Date.now() + desvio;
const novaChave = () => crypto.randomUUID().replaceAll('-', '');

function avisar(texto: string | null, ok = false) {
  const a = jogoAberto !== null ? $('[data-aviso]') : $('[data-aviso-lista]');
  a.hidden = !texto;
  a.textContent = texto ?? '';
  a.classList.toggle('ok', ok);
}

async function ler<T>(caminho: string): Promise<{ estado: number; dados: T }> {
  const r = await pedidoAdmin(caminho, { headers: { Accept: 'application/json' } });
  if (semSessao(r)) throw new Error('sessão');
  return { estado: r.status, dados: (await r.json().catch(() => ({}))) as T };
}

// ---- Fila ---------------------------------------------------------------------------------------

async function enviarFila() {
  if (aEnviar || sessaoExpirada) return;
  aEnviar = true;
  clearTimeout(repetirEm);
  let fim: FimEnvio;
  try {
    fim = await enviarPedidos(fila, {
      pedir: pedidoAdmin,
      semSessao,
      caminho: () => '/api/admin/rececao/gravar',
      saiu: () => {
        semRede = false;
        gravarFila();
        desenhar();
      },
      recusado: (erro) => {
        avisar(`Não foi guardado: ${erro}`);
        // O que foi recusado volta a ser o do servidor (a próxima leitura repõe).
        for (const r of rascunhos.values()) r.sujo = false;
      },
    });
  } finally {
    aEnviar = false;
  }
  semRede = fim.motivo === 'sem-rede';
  if (fim.motivo === 'sessao') {
    sessaoExpirada = true;
    avisoSessao(true);
  }
  desenhar();
  if (fila.length && !sessaoExpirada) repetirEm = setTimeout(enviarFila, semRede ? 4000 : 1500);
  else void atualizar();
}

function juntar(corpo: Pedido['corpo']) {
  fila.push({ id: novaChave(), corpo });
  gravarFila();
  desenhar();
  void enviarFila();
}

const porEnviar = (jogo: number, equipa: number) => fila.filter((p) => p.corpo.jogo_id === jogo && p.corpo.equipa_id === equipa);

// ---- Check-in e tolerância ----------------------------------------------------------------------

/** Hora do check-in (ISO) e se ainda está por enviar. */
function checkinDe(jogo: number, equipa: number, doServidor: string | null): { hora: string; porEnviar: boolean } | null {
  if (doServidor) return { hora: doServidor, porEnviar: false };
  const p = porEnviar(jogo, equipa).find((x) => 'checkin' in x.corpo);
  return p ? { hora: new Date((p.corpo as CorpoCheckin).quando).toISOString(), porEnviar: true } : null;
}

/** Passou a tolerância (10 min depois da hora do jogo) sem check-in? */
function foraDaTolerancia(inicio: string, estado: Estado, checkin: unknown, tolerancia: number): boolean {
  if (checkin || estado === 'terminado' || inicio.length === 10) return false;
  return agoraServidor() > Date.parse(inicio) + tolerancia * 60_000;
}

// ---- Lista de jogos -----------------------------------------------------------------------------

function emblema(sigla: string | null, slug: string | null, cor?: string) {
  if (sigla && temLogo({ sigla, slug })) {
    const s = document.createElement('span');
    s.className = 'logo';
    s.setAttribute('aria-hidden', 'true');
    s.append(
      logo({ sigla, slug }, 28, false, () => {
        s.replaceWith(emblema(sigla, null, cor));
      }),
    );
    return s;
  }
  const s = document.createElement('span');
  s.className = 'sigla';
  s.setAttribute('aria-hidden', 'true');
  s.textContent = sigla ?? '?';
  if (cor && /^#[0-9A-Fa-f]{6}$/.test(cor)) s.style.setProperty('--cor', cor);
  return s;
}

const nomeFase = (j: { fase: string; grupo: string | null; ref: string | null }) =>
  j.grupo ? `Grupo ${j.grupo}${j.ref ? ` · ${j.ref}` : ''}` : `${FASES[j.fase] ?? j.fase}${j.ref ? ` · ${j.ref}` : ''}`;

async function mostrarLista() {
  jogoAberto = null;
  servidor = null;
  localStorage.removeItem(CHAVE_JOGO);
  $('[data-ecra-jogo]').hidden = true;
  $('[data-ecra-lista]').hidden = false;
  avisar(null);
  await desenharLista();
}

async function desenharLista() {
  let d: DadosLista;
  try {
    const r = await ler<DadosLista>(`/api/admin/rececao${diaEscolhido ? `?dia=${diaEscolhido}` : ''}`);
    if (r.estado !== 200) {
      avisar(r.dados.erro ?? `Não foi possível ler os jogos (erro ${r.estado}).`);
      return;
    }
    d = r.dados;
  } catch (e) {
    if ((e as Error).message === 'sessão') {
      sessaoExpirada = true;
      avisoSessao(true);
    } else avisar('Sem rede: não foi possível ler os jogos.');
    return;
  }
  desvio = d.agora - Date.now();
  diaEscolhido = d.dia;
  $('[data-dias]').replaceChildren(
    ...d.dias.map((dia) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'dia';
      b.textContent = DIA.format(new Date(`${dia}T12:00:00Z`));
      if (dia === d.dia) b.setAttribute('aria-current', 'date');
      b.addEventListener('click', () => {
        diaEscolhido = dia;
        void desenharLista();
      });
      return b;
    }),
  );
  const filhos: HTMLElement[] = d.jogos.map((j) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = j.teste ? 'jogo teste' : 'jogo';
    const topo = document.createElement('span');
    topo.className = 'jogo-topo';
    const h = document.createElement('span');
    h.className = 'jogo-hora';
    h.textContent = j.inicio.length === 10 ? 'Hora a confirmar' : hora(j.inicio);
    const f = document.createElement('span');
    f.className = 'jogo-fase';
    f.textContent = nomeFase(j);
    if (j.teste) {
      const t = document.createElement('span');
      t.className = 'etiqueta-teste';
      t.textContent = 'TESTE';
      f.append(t);
    }
    topo.append(h, f);
    b.append(topo);
    for (const lado of ['casa', 'fora'] as const) {
      const eid = j[lado];
      const linha = document.createElement('span');
      linha.className = 'linha-equipa';
      const nome = document.createElement('span');
      nome.className = 'nome';
      nome.textContent = j[`${lado}Nome`] ?? j[`${lado}Origem`] ?? 'Por definir';
      const estado = document.createElement('span');
      estado.className = 'estado';
      if (eid !== null) {
        const c = checkinDe(j.id, eid, j[`${lado}Checkin`]);
        const n = j[`${lado}Ficha`];
        if (c) {
          estado.classList.add('feito');
          estado.textContent = `✓ ${hora(c.hora)}${c.porEnviar ? ' (por enviar)' : ''}${n ? ` · ${n} ${n === 1 ? 'jogador' : 'jogadores'}` : ''}`;
        } else if (foraDaTolerancia(j.inicio, j.estado, null, d.toleranciaMin)) {
          estado.classList.add('atrasado');
          estado.textContent = 'Sem check-in · +10 min';
        } else estado.textContent = 'Check-in por fazer';
      } else estado.hidden = true;
      linha.append(emblema(j[`${lado}Sigla`], j[`${lado}Slug`]), nome, estado);
      b.append(linha);
    }
    b.disabled = j.casa === null || j.fora === null;
    b.addEventListener('click', () => void abrirJogo(j.id));
    return b;
  });
  // Jogos a fingir (dados de teste) à parte, por cima dos jogos reais do dia.
  const titulo = (t: string) => Object.assign(document.createElement('h2'), { className: 'separador-jogos', textContent: t });
  const nTeste = d.jogos.filter((j) => j.teste).length;
  if (nTeste) {
    filhos.splice(nTeste, 0, titulo('Jogos reais'));
    filhos.unshift(titulo('Jogos a fingir (teste)'));
  }
  if (filhos.length === nTeste + (nTeste ? 2 : 0)) {
    const p = document.createElement('p');
    p.className = 'vazio';
    p.textContent = 'Não há jogos neste dia.';
    filhos.push(p);
  }
  $('[data-jogos]').replaceChildren(...filhos);
}

// ---- Um jogo ------------------------------------------------------------------------------------

async function abrirJogo(id: number) {
  if (jogoAberto !== id) {
    rascunhos.clear();
    equipaSel = null;
  }
  jogoAberto = id;
  localStorage.setItem(CHAVE_JOGO, String(id));
  $('[data-ecra-lista]').hidden = true;
  $('[data-ecra-jogo]').hidden = false;
  avisar(null);
  await atualizar();
  void enviarFila();
}

async function atualizar() {
  if (jogoAberto === null) {
    if (!$('[data-ecra-lista]').hidden && document.visibilityState === 'visible') await desenharLista();
    return;
  }
  if (document.visibilityState !== 'visible') return;
  try {
    const { estado, dados } = await ler<DadosJogo>(`/api/admin/rececao?jogo=${jogoAberto}`);
    if (estado !== 200) {
      avisar(dados.erro ?? `Não foi possível ler o jogo (erro ${estado}).`);
      return;
    }
    desvio = dados.agora - Date.now();
    servidor = dados;
    if (!fila.length) semRede = false;
  } catch (e) {
    if ((e as Error).message === 'sessão') {
      sessaoExpirada = true;
      avisoSessao(true);
    } else semRede = true;
  }
  desenhar();
}

/** Rascunho da equipa: o que está a ser editado, ou o que está por enviar, ou o do servidor. */
function rascunho(equipa: number): Rascunho {
  const existente = rascunhos.get(equipa);
  if (existente?.sujo) return existente;
  const d = servidor!;
  const pendente = porEnviar(d.jogo.id, equipa)
    .filter((p) => 'jogadores' in p.corpo)
    .at(-1)?.corpo as CorpoGuardar | undefined;
  const rec = d.rececao.find((r) => r.equipa === equipa);
  const ficha = d.fichas.filter((f) => f.equipa === equipa);
  const r: Rascunho = pendente
    ? {
        linhas: new Map(pendente.jogadores.map((l) => [l.id, { ...l }])),
        treinador: pendente.treinador ?? '',
        delegado: pendente.delegado ?? '',
        extras: pendente.extras,
        confirmados: new Set(pendente.confirmar_suspensos),
        sujo: false,
      }
    : {
        linhas: new Map(ficha.map((f) => [f.jogador, { id: f.jogador, numero: f.numero, capitao: f.capitao, gr: f.gr }])),
        treinador: rec?.treinador ?? '',
        delegado: rec?.delegado ?? '',
        extras: rec?.extras ?? 0,
        confirmados: new Set(ficha.map((f) => f.jogador).filter((x) => d.suspensos.includes(x))),
        sujo: false,
      };
  rascunhos.set(equipa, r);
  return r;
}

function mexeu(r: Rascunho) {
  r.sujo = true;
  desenharEquipa();
}

function desenhar() {
  const rede = $('[data-rede]');
  rede.className = `rede${semRede ? ' sem-rede' : fila.length ? ' pendente' : ''}`;
  rede.textContent = sessaoExpirada ? 'Sessão expirada' : semRede ? `Sem rede · ${fila.length} por enviar` : fila.length ? `${fila.length} por enviar` : 'Tudo guardado';
  if (jogoAberto === null || !servidor) return;
  const d = servidor;
  const j = d.jogo;
  $('[data-jogo-fase]').textContent = nomeFase(j) + (j.teste ? ' · TESTE' : '');
  const eq = (id: number | null) => d.equipas.find((e) => e.id === id);
  $('[data-jogo-titulo]').textContent = `${eq(j.casa)?.sigla ?? '?'} × ${eq(j.fora)?.sigla ?? '?'}`;
  $('[data-jogo-hora]').textContent = `${j.inicio.length === 10 ? 'Hora a confirmar' : `Jogo às ${hora(j.inicio)}`} · ${
    { agendado: 'por jogar', 'a-decorrer': 'a decorrer', intervalo: 'intervalo', terminado: 'terminado' }[j.estado]
  }`;
  $<HTMLAnchorElement>('[data-boletim]').href = j.ref && !j.teste ? `/admin/boletim/${caminhoJogo(j.ref)}` : `/admin/boletim/?jogo=${j.id}`;

  // Aviso de tolerância (as duas equipas).
  const atrasadas = [j.casa, j.fora]
    .filter((x): x is number => x !== null)
    .filter((x) => foraDaTolerancia(j.inicio, j.estado, checkinDe(j.id, x, d.rececao.find((r) => r.equipa === x)?.checkin ?? null), d.toleranciaMin));
  const tol = $('[data-tolerancia]');
  tol.hidden = !atrasadas.length;
  tol.textContent = atrasadas.length
    ? `Tolerância de ${d.toleranciaMin} min ultrapassada (regulamento, art. 8): ${atrasadas.map((x) => eq(x)?.sigla).join(' e ')} sem check-in.`
    : '';

  if (equipaSel === null || (equipaSel !== j.casa && equipaSel !== j.fora)) equipaSel = j.casa;
  $('[data-separadores]').replaceChildren(
    ...[j.casa, j.fora].map((x) => {
      const e = eq(x);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'separador';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(x === equipaSel));
      const c = x !== null ? checkinDe(j.id, x, d.rececao.find((r) => r.equipa === x)?.checkin ?? null) : null;
      b.append(emblema(e?.sigla ?? null, e?.slug ?? null, e?.cor), e?.sigla ?? '?');
      if (c) {
        const m = document.createElement('span');
        m.className = 'marca-check';
        m.textContent = '✓';
        m.setAttribute('aria-label', 'check-in feito');
        b.append(m);
      }
      b.addEventListener('click', () => {
        equipaSel = x;
        desenhar();
      });
      return b;
    }),
  );
  desenharEquipa();
}

function desenharEquipa() {
  if (!servidor || equipaSel === null) return;
  const d = servidor;
  const j = d.jogo;
  const eid = equipaSel;
  const terminado = j.estado === 'terminado' && eu?.perfil !== 'admin';
  const r = rascunho(eid);

  const c = checkinDe(j.id, eid, d.rececao.find((x) => x.equipa === eid)?.checkin ?? null);
  const bc = $<HTMLButtonElement>('[data-checkin]');
  bc.hidden = !!c;
  bc.disabled = terminado;
  const feito = $('[data-checkin-feito]');
  feito.hidden = !c;
  feito.textContent = c ? `✓ Check-in às ${hora(c.hora)}${c.porEnviar ? ' (por enviar)' : ''}` : '';

  const plantel = d.jogadores.filter((p) => p.equipa === eid);
  const n = r.linhas.size;
  const contador = $('[data-contador]');
  contador.textContent = `${n}/${MAX_JOGADORES}`;
  contador.classList.toggle('cheio', n >= MAX_JOGADORES);
  // A escrever um número: a lista não é refeita (não perde o foco nem o teclado).
  const lista = $('[data-jogadores]');
  if (document.activeElement instanceof HTMLInputElement && lista.contains(document.activeElement)) {
    desenharResto(r, terminado);
    return;
  }
  lista.replaceChildren(
    ...plantel.map((p) => {
      const linha = r.linhas.get(p.id);
      const suspenso = d.suspensos.includes(p.id);
      const li = document.createElement('li');
      li.className = `jogador${linha ? ' vai' : ''}${suspenso ? ' suspenso' : ''}`;
      const esc = document.createElement('button');
      esc.type = 'button';
      esc.className = 'escolher';
      esc.setAttribute('aria-pressed', String(!!linha));
      esc.disabled = terminado;
      const caixa = document.createElement('span');
      caixa.className = 'caixa';
      caixa.setAttribute('aria-hidden', 'true');
      caixa.textContent = linha ? '✓' : '';
      const nome = document.createElement('span');
      nome.className = 'nome-jogador';
      nome.textContent = p.nome;
      const sub = document.createElement('small');
      sub.textContent = suspenso
        ? textoSuspensoCurto(d.suspensoes?.find((x) => x.jogador === p.id))
        : [p.numero !== null ? `n.º ${p.numero} no plantel` : 'sem número no plantel', p.posicao].filter(Boolean).join(' · ');
      nome.append(sub);
      esc.append(caixa, nome);
      esc.addEventListener('click', async () => {
        if (r.linhas.has(p.id)) {
          r.linhas.delete(p.id);
          r.confirmados.delete(p.id);
        } else {
          if (r.linhas.size >= MAX_JOGADORES) {
            mostrarErro(`No máximo ${MAX_JOGADORES} jogadores vão a jogo.`);
            return;
          }
          // Suspenso: aviso com "Continuar"/"Cancelar" (não bloqueia: quem decide é a organização).
          if (suspenso && !(await perguntar(p.nome, textoSuspenso(d.suspensoes?.find((x) => x.jogador === p.id)), 'Não bloqueia: quem decide é a organização.')))
            return;
          if (suspenso) r.confirmados.add(p.id);
          r.linhas.set(p.id, { id: p.id, numero: p.numero, capitao: false, gr: p.posicao === 'Guarda-redes' });
        }
        mostrarErro(null);
        mexeu(r);
      });

      const num = document.createElement('input');
      num.className = 'numero';
      num.type = 'text';
      num.inputMode = 'numeric';
      num.maxLength = 2;
      num.autocomplete = 'off';
      num.setAttribute('aria-label', `Número de ${p.nome}`);
      num.dataset.jogador = String(p.id);
      num.value = linha?.numero != null ? String(linha.numero) : '';
      num.disabled = !linha || terminado;
      num.addEventListener('input', () => {
        num.value = num.value.replace(/\D/g, '').slice(0, 2);
        const l = r.linhas.get(p.id);
        if (!l) return;
        l.numero = num.value === '' ? null : Number(num.value);
        r.sujo = true;
        marcarRepetidos(r);
        desenharEstadoGravar();
      });

      const papel = (rotulo: string, campo: 'capitao' | 'gr', nomeLongo: string) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'papel';
        b.textContent = rotulo;
        b.setAttribute('aria-label', `${nomeLongo}: ${p.nome}`);
        b.setAttribute('aria-pressed', String(!!linha?.[campo]));
        b.disabled = !linha || terminado;
        b.addEventListener('click', () => {
          const l = r.linhas.get(p.id);
          if (!l) return;
          // Um só capitão: escolher outro tira o anterior.
          if (campo === 'capitao' && !l.capitao) for (const o of r.linhas.values()) o.capitao = false;
          l[campo] = !l[campo];
          mexeu(r);
        });
        return b;
      };
      li.append(esc, num, papel('C', 'capitao', 'Capitão'), papel('GR', 'gr', 'Guarda-redes'));
      return li;
    }),
  );
  if (!plantel.length) {
    const li = document.createElement('li');
    li.className = 'vazio';
    li.textContent = 'Esta equipa não tem jogadores inscritos.';
    lista.replaceChildren(li);
  }
  desenharResto(r, terminado);
  marcarRepetidos(r);
}

/** Números repetidos na ficha: os campos ficam assinalados e "Guardar" fica bloqueado até se corrigir. */
function marcarRepetidos(r: Rascunho): number[] {
  const conta = new Map<number, number>();
  for (const l of r.linhas.values()) if (l.numero !== null) conta.set(l.numero, (conta.get(l.numero) ?? 0) + 1);
  const repetidos = [...conta].filter(([, n]) => n > 1).map(([x]) => x).sort((a, b) => a - b);
  for (const input of $$<HTMLInputElement>('[data-jogadores] input.numero')) {
    const l = r.linhas.get(Number(input.dataset.jogador));
    const mau = !!l && l.numero !== null && repetidos.includes(l.numero);
    input.classList.toggle('repetido', mau);
    if (mau) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
  const aviso = $('[data-repetidos]');
  aviso.hidden = !repetidos.length;
  aviso.textContent = repetidos.length
    ? `${repetidos.length === 1 ? 'O número' : 'Os números'} ${repetidos.join(', ')} ${repetidos.length === 1 ? 'está repetido' : 'estão repetidos'}: muda um deles antes de guardar.`
    : '';
  return repetidos;
}

function desenharResto(r: Rascunho, terminado: boolean) {
  const tr = $<HTMLInputElement>('[data-treinador]');
  const de = $<HTMLInputElement>('[data-delegado]');
  if (document.activeElement !== tr) tr.value = r.treinador;
  if (document.activeElement !== de) de.value = r.delegado;
  tr.disabled = de.disabled = terminado;
  $('[data-extras]').textContent = String(r.extras);
  $<HTMLButtonElement>('[data-extras-menos]').disabled = terminado || r.extras <= 0;
  $<HTMLButtonElement>('[data-extras-mais]').disabled = terminado || r.extras >= MAX_EXTRAS;
  $<HTMLButtonElement>('[data-guardar]').disabled = terminado;
  desenharEstadoGravar();
}

function desenharEstadoGravar() {
  if (!servidor || equipaSel === null) return;
  const r = rascunhos.get(equipaSel);
  const pend = porEnviar(servidor.jogo.id, equipaSel).some((p) => 'jogadores' in p.corpo);
  const e = $('[data-estado-gravar]');
  e.classList.toggle('sujo', !!r?.sujo);
  e.textContent = r?.sujo ? 'Alterações por guardar' : pend ? 'Guardado neste aparelho · por enviar' : servidor.fichas.some((f) => f.equipa === equipaSel) ? 'Ficha guardada' : 'Ficha por preencher';
}

function mostrarErro(texto: string | null) {
  const e = $('[data-erro]');
  e.hidden = !texto;
  e.textContent = texto ?? '';
}

function fazerCheckin() {
  if (!servidor || equipaSel === null) return;
  juntar({ jogo_id: servidor.jogo.id, equipa_id: equipaSel, checkin: true, quando: agoraServidor() });
}

function guardar() {
  if (!servidor || equipaSel === null) return;
  const r = rascunho(equipaSel);
  const linhas = [...r.linhas.values()];
  if (!linhas.length) return mostrarErro('Escolhe pelo menos um jogador.');
  if (linhas.length > MAX_JOGADORES) return mostrarErro(`No máximo ${MAX_JOGADORES} jogadores vão a jogo.`);
  const repetidos = marcarRepetidos(r);
  if (repetidos.length) return mostrarErro(`Dois jogadores não podem ter o mesmo número (${repetidos.join(', ')}). Muda um deles antes de guardar.`);
  const limpar = (t: string) => t.trim().replace(/\s+/g, ' ').slice(0, 80) || null;
  mostrarErro(null);
  const equipa = equipaSel;
  const jogo = servidor.jogo.id;
  const enviar = (confirmar_numeros: number[]) => {
    r.sujo = false;
    juntar({
      jogo_id: jogo,
      equipa_id: equipa,
      jogadores: linhas,
      treinador: limpar(r.treinador),
      delegado: limpar(r.delegado),
      extras: r.extras,
      confirmar_suspensos: [...r.confirmados].filter((x) => r.linhas.has(x)),
      ...(confirmar_numeros.length ? { confirmar_numeros } : {}),
    });
  };
  const conflitos = numerosDeOutros(equipa, linhas);
  if (!conflitos.length) return enviar([]);
  // O número já é de outro jogador no plantel (que não fica nesta ficha com outro): só com "Continuar".
  const dlg = $<HTMLDialogElement>('[data-confirmar-numeros]');
  $('[data-confirmar-numeros-texto]').replaceChildren(
    ...conflitos.map((c) =>
      Object.assign(document.createElement('li'), {
        textContent: `O n.º ${c.numero} é do ${c.nome} no plantel. Se continuares, ele fica sem número.`,
      }),
    ),
  );
  aConfirmarNumeros = () => enviar(conflitos.map((c) => c.id));
  dlg.showModal();
}

/** Guardar à espera de "Continuar" (aviso dos números já usados no plantel). */
let aConfirmarNumeros: (() => void) | null = null;

/** Jogadores da equipa que perdem o número no plantel se esta ficha for guardada. */
function numerosDeOutros(equipa: number, linhas: Linha[]): { id: number; numero: number; nome: string }[] {
  if (!servidor) return [];
  const novos = new Map(linhas.filter((l) => l.numero !== null).map((l) => [l.id, l.numero as number]));
  const usados = new Set(novos.values());
  return servidor.jogadores
    .filter((p) => p.equipa === equipa && p.numero !== null && usados.has(p.numero) && !novos.has(p.id))
    .map((p) => ({ id: p.id, numero: p.numero as number, nome: p.nome }))
    .sort((a, b) => a.numero - b.numero);
}

async function voltouSessao() {
  if (!sessaoExpirada || !(await sessaoValida())) return;
  sessaoExpirada = false;
  avisoSessao(false);
  desenhar();
  void enviarFila();
}

async function iniciar() {
  try {
    const r = await ler<{ email: string; perfil: string; erro?: string }>('/api/admin/eu');
    if (r.estado !== 200) throw new Error(r.dados.erro ?? `erro ${r.estado}`);
    eu = r.dados;
  } catch (e) {
    $('[data-ecra-lista]').hidden = false;
    if ((e as Error).message === 'sessão') {
      sessaoExpirada = true;
      avisoSessao(true);
    } else avisar(`Não foi possível entrar: ${(e as Error).message}`);
    return;
  }
  $('[data-quem]').textContent = `${eu.email} · ${{ admin: 'Administrador', mesa: 'Mesa', rececao: 'Receção' }[eu.perfil] ?? eu.perfil}`;
  if (!['rececao', 'mesa', 'admin'].includes(eu.perfil)) {
    $('[data-ecra-lista]').hidden = false;
    avisar('O teu perfil não usa a receção.');
    return;
  }

  $('[data-voltar]').addEventListener('click', () => void mostrarLista());
  $('[data-checkin]').addEventListener('click', fazerCheckin);
  $('[data-guardar]').addEventListener('click', guardar);
  const dlg = $<HTMLDialogElement>('[data-confirmar-numeros]');
  $('[data-confirmar-continuar]').addEventListener('click', () => {
    const f = aConfirmarNumeros;
    aConfirmarNumeros = null;
    dlg.close();
    f?.();
  });
  $('[data-confirmar-cancelar]').addEventListener('click', () => dlg.close());
  // Fechar (Cancelar, Esc): nada é guardado; as alterações continuam por guardar.
  dlg.addEventListener('close', () => {
    aConfirmarNumeros = null;
  });
  for (const [sel, campo] of [['[data-treinador]', 'treinador'], ['[data-delegado]', 'delegado']] as const) {
    $<HTMLInputElement>(sel).addEventListener('input', (e) => {
      if (equipaSel === null) return;
      const r = rascunho(equipaSel);
      r[campo] = (e.target as HTMLInputElement).value.slice(0, 80);
      r.sujo = true;
      desenharEstadoGravar();
    });
  }
  for (const [sel, passo] of [['[data-extras-menos]', -1], ['[data-extras-mais]', 1]] as const) {
    $(sel).addEventListener('click', () => {
      if (equipaSel === null) return;
      const r = rascunho(equipaSel);
      r.extras = Math.min(MAX_EXTRAS, Math.max(0, r.extras + passo));
      mexeu(r);
    });
  }
  window.addEventListener('online', () => {
    semRede = false;
    void enviarFila();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void voltouSessao();
      void atualizar();
      void enviarFila();
    }
  });
  // Atualiza quando alguém grava (aviso do direto); consulta de recurso só com o direto em baixo.
  ouvirDireto(() => void atualizar());
  // O aviso de tolerância aparece à hora certa, mesmo sem nova leitura.
  setInterval(() => {
    if (jogoAberto !== null) desenhar();
  }, 30_000);

  const guardado = Number(localStorage.getItem(CHAVE_JOGO));
  if (guardado > 0) await abrirJogo(guardado);
  else await mostrarLista();
  void enviarFila();
}

void iniciar();
