// Datas e contagens, iguais no build (texto estático) e no browser (atualização).
// Tudo na hora de Lisboa.
import { torneio } from '../data/torneio';
import { agora as agoraSite } from './agora';

const FUSO = 'Europe/Lisbon';
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** "AAAA-MM-DD" do dia em Lisboa. */
export function diaLisboa(data: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: FUSO }).format(data);
}

/** "20:10" em Lisboa. */
export function horaLisboa(iso: string): string {
  return new Intl.DateTimeFormat('pt-PT', {
    timeZone: FUSO,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(iso));
}

/** "seg, 21 dez" (sem depender das abreviaturas do browser). */
export function dataCurta(iso: string): string {
  const [a, m, d] = diaLisboa(new Date(iso)).split('-').map(Number);
  const semana = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  return `${DIAS_SEMANA[semana]}, ${d} ${MESES[m - 1]}`;
}

const DIAS_LONGOS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const MESES_LONGOS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "Segunda, 21 de dezembro"; no próprio dia, "Hoje, 21 de dezembro". */
export function dataLonga(iso: string, agora = agoraSite()): string {
  const [a, m, d] = diaLisboa(new Date(iso)).split('-').map(Number);
  const semana = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  const dia = diaLisboa(new Date(iso)) === diaLisboa(agora) ? 'Hoje' : DIAS_LONGOS[semana];
  return `${dia}, ${d} de ${MESES_LONGOS[m - 1]}`;
}

/** "Segunda, 21 dez"; no próprio dia, "Hoje, 22 dez" (linha curta do destaque no telemóvel). */
export function dataMedia(iso: string, agora = agoraSite()): string {
  const [a, m, d] = diaLisboa(new Date(iso)).split('-').map(Number);
  const semana = new Date(Date.UTC(a, m - 1, d)).getUTCDay();
  const dia = diaLisboa(new Date(iso)) === diaLisboa(agora) ? 'Hoje' : DIAS_LONGOS[semana];
  return `${dia}, ${d} ${MESES[m - 1]}`;
}

/** "16 de dezembro" (dia em Lisboa). */
export function diaDoMes(iso: string): string {
  const [, m, d] = diaLisboa(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)).split('-').map(Number);
  return `${d} de ${MESES_LONGOS[m - 1]}`;
}

/** "sexta, 18 de dezembro" (dia da semana em minúsculas). */
export function diaDaSemanaEMes(iso: string): string {
  const [a, m, d] = diaLisboa(new Date(iso)).split('-').map(Number);
  const semana = DIAS_LONGOS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()].toLowerCase();
  return `${semana}, ${d} de ${MESES_LONGOS[m - 1]}`;
}

/** "Sexta-feira", "Sábado" (Lisboa). */
export function diaDaSemanaLongo(iso: string): string {
  const [a, m, d] = diaLisboa(new Date(iso)).split('-').map(Number);
  const dia = DIAS_LONGOS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
  return ['Sábado', 'Domingo'].includes(dia) ? dia : `${dia}-feira`;
}

/** Partes de uma data para um bloco de calendário: { semana: 'Sex', dia: 18, mes: 'dez', hora: '20h00' }. */
export function partesData(iso: string): { semana: string; dia: number; mes: string; hora: string } {
  const [a, m, d] = diaLisboa(new Date(iso)).split('-').map(Number);
  const semana = DIAS_SEMANA[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
  return { semana: semana[0].toUpperCase() + semana.slice(1), dia: d, mes: MESES[m - 1], hora: horaLisboa(iso).replace(':', 'h') };
}

/** "16 dez" (Lisboa). */
export function diaMesCurto(iso: string): string {
  const [, m, d] = diaLisboa(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso)).split('-').map(Number);
  return `${d} ${MESES[m - 1]}`;
}

/** Fim do dia (Lisboa) de uma data AAAA-MM-DD, em ms: o instante em que começa o dia seguinte. */
export function fimDoDia(dia: string): number {
  // Em dezembro Lisboa está em UTC+0; para outros meses usa-se a diferença real do fuso.
  const meioDia = new Date(`${dia}T12:00:00Z`);
  const hLisboa = Number(new Intl.DateTimeFormat('en-GB', { timeZone: FUSO, hour: '2-digit', hourCycle: 'h23' }).format(meioDia));
  return Date.parse(`${dia}T00:00:00Z`) + 86_400_000 - (hLisboa - 12) * 3_600_000;
}

/** "20h" ou "20h30" (Lisboa). */
export function horaCurta(iso: string): string {
  const [h, min] = horaLisboa(iso).split(':');
  return `${Number(h)}h${min === '00' ? '' : min}`;
}

export type PartesContagem =
  | { estado: 'antes'; dias: number; horas: number; minutos: number; segundos: number }
  | { estado: 'decorrer' }
  | { estado: 'fim' };

/** Dias, horas, minutos e segundos até ao apito do jogo. */
export function partesContagem(iso: string, agora = agoraSite(), minutos = torneio.duracaoJogoMinutos): PartesContagem {
  const inicio = Date.parse(iso);
  const t = agora.getTime();
  if (t >= inicio + minutos * 60_000) return { estado: 'fim' };
  if (t >= inicio) return { estado: 'decorrer' };
  const total = Math.ceil((inicio - t) / 1000);
  return {
    estado: 'antes',
    dias: Math.floor(total / 86_400),
    horas: Math.floor((total % 86_400) / 3600),
    minutos: Math.floor((total % 3600) / 60),
    segundos: total % 60,
  };
}

/**
 * Os mosaicos da contagem (telemóvel e computador):
 * - a partir de 1 dia: dias · horas · min;
 * - a menos de 1 dia: horas · min · seg (só horas · min com menos movimento pedido).
 * Horas, minutos e segundos com 2 dígitos; dias sem zero à esquerda.
 */
export function mosaicosContagem(p: PartesContagem, menosMovimento = false): { valor: string; rotulo: string }[] {
  if (p.estado !== 'antes') return [];
  const dois = (n: number) => String(n).padStart(2, '0');
  if (p.dias >= 1) {
    return [
      { valor: String(p.dias), rotulo: p.dias === 1 ? 'dia' : 'dias' },
      { valor: dois(p.horas), rotulo: 'horas' },
      { valor: dois(p.minutos), rotulo: 'min' },
    ];
  }
  const hm = [
    { valor: dois(p.horas), rotulo: 'horas' },
    { valor: dois(p.minutos), rotulo: 'min' },
  ];
  return menosMovimento ? hm : [...hm, { valor: dois(p.segundos), rotulo: 'seg' }];
}

/** "hoje" no próprio dia; senão "seg, 21 dez". */
export function textoDia(iso: string, agora = agoraSite()): string {
  return diaLisboa(new Date(iso)) === diaLisboa(agora) ? 'hoje' : dataCurta(iso);
}

/**
 * Contagem em texto (telemóvel). Usa exatamente a mesma conta que os mosaicos do computador
 * (partesContagem: dias inteiros arredondados para baixo), para os dois nunca diferirem.
 * - Falta 1 dia ou mais: "faltam 31 dias" (longo: "... para o apito inicial").
 * - Menos de 1 dia: "faltam 7 h 12 min".
 * - Durante o jogo: "a decorrer". Depois: vazio.
 */
export function textoContagem(iso: string, formato: 'curto' | 'longo', agora = agoraSite()): string {
  const p = partesContagem(iso, agora);
  if (p.estado === 'decorrer') return 'a decorrer';
  if (p.estado === 'fim') return '';
  let base: string;
  if (p.dias >= 1) base = p.dias === 1 ? 'falta 1 dia' : `faltam ${p.dias} dias`;
  else base = p.horas > 0 ? `faltam ${p.horas} h ${p.minutos} min` : `faltam ${p.minutos} min`;
  return formato === 'longo' ? `${base} para o apito inicial` : base;
}

/**
 * Troca o número de um mosaico da contagem. Quando muda, desliza na vertical como um placar
 * (o novo entra por baixo, o antigo sai por cima). Com movimento reduzido, troca sem animação.
 */
function trocarNumero(el: HTMLElement, novo: string, animar: boolean): void {
  const antigo = el.dataset.atual ?? el.textContent?.trim() ?? '';
  if (antigo === novo) return;
  el.dataset.atual = novo;
  if (!animar || antigo === '' || typeof el.animate !== 'function') {
    el.textContent = novo;
    return;
  }
  const entra = document.createElement('span');
  entra.className = 'placar-entra';
  entra.textContent = novo;
  const sai = document.createElement('span');
  sai.className = 'placar-sai';
  sai.setAttribute('aria-hidden', 'true');
  sai.textContent = antigo;
  el.replaceChildren(entra, sai);
  const tempo = { duration: 420, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)' };
  entra.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], tempo);
  sai.animate([{ transform: 'none', opacity: 1 }, { transform: 'translateY(-100%)', opacity: 0 }], tempo).onfinish = () =>
    sai.remove();
}

/** Atualiza no browser todos os elementos [data-quando]. */
export function atualizarQuando(raiz: ParentNode = document): void {
  const agora = agoraSite();
  raiz.querySelectorAll<HTMLElement>('[data-quando]').forEach((el) => {
    const iso = el.dataset.inicio;
    if (!iso) return;
    if (el.dataset.quando === 'dia') {
      el.textContent = textoDia(iso, agora);
    } else if (el.dataset.quando === 'dia-longo') {
      el.textContent = dataLonga(iso, agora);
    } else if (el.dataset.quando === 'dia-medio') {
      el.textContent = dataMedia(iso, agora);
    } else if (el.dataset.quando === 'partes') {
      const p = partesContagem(iso, agora, el.dataset.duracao ? Number(el.dataset.duracao) : undefined);
      const menosMovimento = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const valores = mosaicosContagem(p, menosMovimento);
      const mosaicos = el.querySelector<HTMLElement>('[data-mosaicos]');
      const legenda = el.querySelector<HTMLElement>('[data-legenda]');
      if (mosaicos) mosaicos.hidden = valores.length === 0;
      el.querySelectorAll<HTMLElement>('[data-mosaico]').forEach((li, i) => {
        const v = valores[i];
        li.hidden = !v;
        if (!v) return;
        trocarNumero(li.querySelector<HTMLElement>('[data-valor]')!, v.valor, !menosMovimento && !li.hidden);
        li.querySelector<HTMLElement>('[data-rotulo]')!.textContent = v.rotulo;
      });
      if (legenda) legenda.textContent = p.estado === 'antes' ? 'para o apito inicial' : p.estado === 'decorrer' ? 'A decorrer' : 'Jogo terminado';
    } else {
      const texto = textoContagem(iso, el.dataset.formato === 'longo' ? 'longo' : 'curto', agora);
      el.textContent = texto;
      el.hidden = texto === '';
    }
  });
}
