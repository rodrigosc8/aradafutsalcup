// Ecrã do bar (Taça do Bar). Um toque = +1 bebida para a equipa; toques seguidos na mesma equipa
// juntam-se num só registo (até 20). Tudo passa por uma fila guardada no telemóvel (localStorage), como
// na mesa: sai pela ordem, com Idempotency-Key fixo e uma chave por registo (repetir não duplica); sem
// rede fica "por enviar" e sai sozinho quando a rede volta. "Desfazer" (10 s) e "Anular" no histórico
// acrescentam uma anulação (o servidor só aceita acrescentar).

import { ouvirDireto } from './direto-admin';
import { enviarPedidos, type FimEnvio } from './fila';
import { logo, temLogo } from './logos';
import { avisoSessao, pedidoAdmin, semSessao, sessaoValida } from './sessao';

interface Equipa {
  id: number;
  nome: string;
  slug?: string | null;
  sigla: string;
  cor: string;
  grupo: string | null;
  teste: boolean;
  total: number;
}
interface Registo {
  id: number;
  equipa: number;
  quantidade: number;
  quando: string;
  chave: string | null;
  anulado: boolean;
}
interface Painel {
  equipas: Equipa[];
  historico: Registo[];
}
type Corpo = { equipa_id: number; quantidade: number; chave: string } | { anula_chave: string } | { anula: number };
interface Pedido {
  id: string;
  corpo: Corpo;
  /** Enquanto aberto, os toques seguidos na mesma equipa somam-se aqui (fecha sozinho). */
  ateMs?: number;
  /** Hora do toque (para o histórico local). */
  em: number;
}

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const novaChave = () => crypto.randomUUID().replaceAll('-', '');
const CHAVE_FILA = 'bar-fila-v1';
const JUNTAR_MS = 1500;
const DESFAZER_MS = 10_000;
const MAX_PEDIDO = 20;

let painel: Painel | null = null;
let fila: Pedido[] = lerFila();
let aEnviar = false;
let semRede = false;
let sessaoExpirada = false;
let repetirEm: ReturnType<typeof setTimeout> | undefined;
/** "+1 bebida", "+3 bebidas". */
const bebidas = (n: number) => `+${n} ${n === 1 ? 'bebida' : 'bebidas'}`;
let toastAte: ReturnType<typeof setTimeout> | undefined;

function lerFila(): Pedido[] {
  try {
    const f = JSON.parse(localStorage.getItem(CHAVE_FILA) ?? '[]');
    // Ao abrir a página, um registo que ficou aberto fecha-se (sai como está).
    return Array.isArray(f) ? f.map((p: Pedido) => ({ ...p, ateMs: undefined })) : [];
  } catch {
    return [];
  }
}
const gravarFila = () => localStorage.setItem(CHAVE_FILA, JSON.stringify(fila));

function avisar(texto: string | null, ok = false) {
  const a = $('[data-aviso]');
  a.hidden = !texto;
  a.textContent = texto ?? '';
  a.classList.toggle('ok', ok);
}

// ---- Pedidos ----------------------------------------------------------------------------------

async function atualizar() {
  try {
    const r = await pedidoAdmin('/api/admin/bar', { headers: { Accept: 'application/json' } });
    if (semSessao(r)) {
      sessaoExpirada = true;
      avisoSessao(true);
      desenhar();
      return;
    }
    if (!r.ok) throw new Error(`erro ${r.status}`);
    painel = (await r.json()) as Painel;
    semRede = false;
  } catch {
    semRede = true;
  }
  desenhar();
}

async function enviarFila() {
  if (aEnviar || sessaoExpirada) return;
  aEnviar = true;
  clearTimeout(repetirEm);
  let fim: FimEnvio;
  try {
    fim = await enviarPedidos(fila, {
      pedir: pedidoAdmin,
      semSessao,
      caminho: () => '/api/admin/cervejas',
      saiu: () => {
        semRede = false;
        gravarFila();
        desenhar();
      },
      // Recusado (ex.: limite de segurança): sai da fila e o bar vê porquê.
      recusado: (erro) => avisar(`Não foi registado: ${erro}`),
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
  if (fila.length && !sessaoExpirada) repetirEm = setTimeout(enviarFila, fim.esperarMs ?? (semRede ? 4000 : 1500));
  else if (!fila.length) void atualizar();
}

// ---- Registar, desfazer, anular ----------------------------------------------------------------

function tocar(e: Equipa) {
  avisar(null);
  const ultimo = fila.at(-1);
  let p: Pedido;
  if (ultimo && ultimo.ateMs && ultimo.ateMs > Date.now() && 'equipa_id' in ultimo.corpo && ultimo.corpo.equipa_id === e.id && ultimo.corpo.quantidade < MAX_PEDIDO && !(fila.length === 1 && aEnviar)) {
    p = ultimo;
    (p.corpo as { quantidade: number }).quantidade++;
  } else {
    if (ultimo) ultimo.ateMs = undefined;
    const chave = novaChave();
    p = { id: chave, corpo: { equipa_id: e.id, quantidade: 1, chave }, em: Date.now() };
    fila.push(p);
  }
  p.ateMs = Date.now() + JUNTAR_MS;
  gravarFila();
  desenhar();
  const corpo = p.corpo as { quantidade: number; chave: string };
  mostrarToast(`${bebidas(corpo.quantidade)} · ${e.nome}`, () => desfazer(corpo.chave));
  navigator.vibrate?.(15);
  clearTimeout(repetirEm);
  repetirEm = setTimeout(enviarFila, JUNTAR_MS + 50);
}

/** Desfaz um registo pela chave: se ainda não saiu, tira-se da fila; se já saiu, acrescenta-se a anulação. */
function desfazer(chave: string) {
  const i = fila.findIndex((p) => 'chave' in p.corpo && p.corpo.chave === chave);
  if (i >= 0 && !(i === 0 && aEnviar)) {
    fila.splice(i, 1);
  } else {
    const id = novaChave();
    fila.push({ id, corpo: { anula_chave: chave }, em: Date.now() });
  }
  gravarFila();
  desenhar();
  void enviarFila();
}

function anular(r: Registo) {
  if (r.chave) return desfazer(r.chave);
  fila.push({ id: novaChave(), corpo: { anula: r.id }, em: Date.now() });
  gravarFila();
  desenhar();
  void enviarFila();
}

function mostrarToast(texto: string, acao: () => void) {
  const t = $('[data-toast]');
  $('[data-toast-texto]').textContent = texto;
  t.hidden = false;
  const b = $<HTMLButtonElement>('[data-toast-desfazer]');
  const novo = b.cloneNode(true) as HTMLButtonElement;
  b.replaceWith(novo);
  novo.addEventListener('click', () => {
    acao();
    t.hidden = true;
  });
  clearTimeout(toastAte);
  toastAte = setTimeout(() => (t.hidden = true), DESFAZER_MS);
}

// ---- Ecrã -------------------------------------------------------------------------------------

/** Cor de texto (branco ou escuro) com mais contraste sobre a cor da equipa. */
function corTexto(cor: string) {
  const m = /^#([0-9a-f]{6})$/i.exec(cor);
  if (!m) return '#ffffff';
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(m[1].slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (l + 0.05) >= (l + 0.05) / 0.054 ? '#ffffff' : '#16090b';
}
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, classe = '', texto = '') => {
  const x = document.createElement(tag);
  if (classe) x.className = classe;
  if (texto) x.textContent = texto;
  return x;
};
const hora = (ms: number) => new Intl.DateTimeFormat('pt-PT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Lisbon' }).format(ms);

/** Totais do servidor com o que ainda está na fila por cima (o bar vê logo o toque). */
function totais(): Map<number, number> {
  const t = new Map((painel?.equipas ?? []).map((e) => [e.id, e.total]));
  const porChave = new Map((painel?.historico ?? []).filter((h) => h.chave).map((h) => [h.chave!, h]));
  const porId = new Map((painel?.historico ?? []).map((h) => [h.id, h]));
  for (const p of fila) {
    const c = p.corpo;
    if ('equipa_id' in c) t.set(c.equipa_id, (t.get(c.equipa_id) ?? 0) + c.quantidade);
    else {
      const alvo = 'anula_chave' in c ? porChave.get(c.anula_chave) : porId.get(c.anula);
      if (alvo && !alvo.anulado) t.set(alvo.equipa, (t.get(alvo.equipa) ?? 0) - alvo.quantidade);
    }
  }
  return t;
}
/** Emblemas já feitos: o ecrã redesenha-se a cada toque e as imagens não podem piscar. */
const emblemas = new Map<string, HTMLElement>();
function emblema(e: Equipa): HTMLElement {
  const chave = `${e.id}/${e.slug}/${e.sigla}`;
  let emb = emblemas.get(chave);
  if (!emb) {
    const novo = el('span', 'emblema', e.sigla);
    novo.setAttribute('aria-hidden', 'true');
    if (temLogo(e)) {
      novo.classList.add('com-logo');
      novo.replaceChildren(
        logo(e, 46, false, () => {
          novo.classList.remove('com-logo');
          novo.textContent = e.sigla;
        }),
      );
    }
    emblemas.set(chave, (emb = novo));
  }
  return emb;
}


function desenhar() {
  // Estado da rede
  const rede = $('[data-rede]');
  const n = fila.length;
  rede.textContent = sessaoExpirada ? 'Sessão expirou' : n === 0 ? 'Tudo enviado ✓' : semRede ? `Sem rede · ${n} por enviar` : `${n} por enviar`;
  rede.className = `rede${n === 0 && !sessaoExpirada ? '' : semRede || sessaoExpirada ? ' sem-rede' : ' pendente'}`;
  if (!painel) return;

  // Botões por grupo
  const t = totais();
  const grupos = new Map<string, Equipa[]>();
  for (const e of painel.equipas) {
    const g = e.teste ? 'Equipas de teste' : e.grupo ? `Grupo ${e.grupo}` : 'Sem grupo';
    grupos.set(g, [...(grupos.get(g) ?? []), e]);
  }
  const blocos: HTMLElement[] = [];
  for (const [g, lista] of grupos) {
    const sec = el('section', 'grupo');
    sec.append(el('h2', '', g));
    const grelha = el('div', 'botoes');
    for (const e of lista) {
      const b = el('button', 'equipa');
      b.type = 'button';
      b.dataset.equipa = String(e.id);
      b.style.setProperty('--cor', e.cor);
      b.style.setProperty('--cor-texto', corTexto(e.cor));
      const total = t.get(e.id) ?? 0;
      b.setAttribute('aria-label', `+1 bebida para ${e.nome} (total ${total})`);
      const emb = emblema(e);
      const nome = el('span', 'nome', e.nome);
      const tot = el('span', 'total', String(total));
      tot.setAttribute('aria-hidden', 'true');
      b.append(emb, nome, tot);
      b.addEventListener('click', () => tocar(e));
      grelha.append(b);
    }
    sec.append(grelha);
    blocos.push(sec);
  }
  $('[data-equipas]').replaceChildren(...blocos);

  // Histórico: o que está por enviar, depois os últimos 20 do servidor.
  const nomes = new Map(painel.equipas.map((e) => [e.id, e]));
  const aAnular = new Set<string | number>();
  for (const p of fila) {
    if ('anula_chave' in p.corpo) aAnular.add(p.corpo.anula_chave);
    if ('anula' in p.corpo) aAnular.add(p.corpo.anula);
  }
  const linhas: HTMLElement[] = [];
  for (const p of [...fila].reverse()) {
    if (!('equipa_id' in p.corpo)) continue;
    const e = nomes.get(p.corpo.equipa_id);
    const li = el('li', 'pendente');
    li.append(el('span', 'hora', hora(p.em)), el('span', 'oque', `${bebidas(p.corpo.quantidade)} · ${e?.nome ?? ''}`), el('span', 'estado', 'por enviar'));
    linhas.push(li);
  }
  for (const h of painel.historico) {
    const e = nomes.get(h.equipa);
    const li = el('li', h.anulado ? 'anulado' : '');
    li.append(el('span', 'hora', hora(Date.parse(h.quando))), el('span', 'oque', `${bebidas(h.quantidade)} · ${e?.nome ?? ''}`));
    if (h.anulado) li.append(el('span', 'estado', 'anulado'));
    else if (aAnular.has(h.id) || (h.chave && aAnular.has(h.chave))) li.append(el('span', 'estado', 'a anular…'));
    else {
      const b = el('button', 'botao secundario anular', 'Anular');
      b.type = 'button';
      b.setAttribute('aria-label', `Anular ${bebidas(h.quantidade)} de ${e?.nome ?? ''} das ${hora(Date.parse(h.quando))}`);
      b.addEventListener('click', () => anular(h));
      li.append(b);
    }
    linhas.push(li);
  }
  $('[data-historico]').replaceChildren(...linhas.slice(0, 20));
  $('[data-sem-historico]').hidden = linhas.length > 0;
}

// Ecrã sempre ligado (se o navegador deixar).
let bloqueio: { release(): Promise<void> } | null = null;
async function manterEcraLigado() {
  try {
    const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (wl && !bloqueio) {
      bloqueio = await wl.request('screen');
      (bloqueio as unknown as EventTarget).addEventListener?.('release', () => (bloqueio = null));
    }
  } catch {
    // sem permissão (ex.: bateria fraca): continua sem
  }
}

/** Entrou outra vez (ex.: noutro separador): esconde o aviso e a fila sai. */
async function voltouSessao() {
  if (!sessaoExpirada || !(await sessaoValida())) return;
  sessaoExpirada = false;
  avisoSessao(false);
  desenhar();
  void enviarFila();
}

async function iniciar() {
  let eu: { email: string; perfil: string };
  try {
    const r = await pedidoAdmin('/api/admin/eu', { headers: { Accept: 'application/json' } });
    if (semSessao(r)) {
      sessaoExpirada = true;
      avisoSessao(true);
      desenhar();
      return;
    }
    const d = (await r.json().catch(() => ({}))) as { email: string; perfil: string; erro?: string };
    if (!r.ok) throw new Error(d.erro ?? `erro ${r.status}`);
    eu = d;
  } catch (e) {
    avisar(`Não foi possível entrar: ${(e as Error).message}`);
    return;
  }
  $('[data-quem]').textContent = `${eu.email} · ${eu.perfil === 'admin' ? 'Administrador' : eu.perfil === 'bar' ? 'Bar' : eu.perfil}`;
  if (eu.perfil !== 'bar' && eu.perfil !== 'admin') {
    avisar('O teu perfil não usa o ecrã do bar.');
    return;
  }
  window.addEventListener('online', () => {
    semRede = false;
    void enviarFila();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      void voltouSessao();
      void atualizar();
      void manterEcraLigado();
      void enviarFila();
    }
  });
  // Atualiza quando alguém grava (aviso do direto); consulta de recurso só com o direto em baixo.
  ouvirDireto(() => {
    if (!fila.length) void atualizar();
  });
  void manterEcraLigado();
  await atualizar();
  void enviarFila();
}

void iniciar();
