// Mesa, receção e bar: em vez de perguntarem ao servidor a cada poucos segundos (cada pergunta lê a
// D1), ouvem o direto (/api/aovivo), que avisa sempre que alguém grava. Só se o direto falhar é que
// há uma consulta de recurso, a cada CONSULTA_RECURSO_MS, e só com o separador visível e alguém a
// usar o ecrã há menos de PARADO_MS (um ecrã esquecido aberto, com o Wake Lock, não lê nada).

export const CONSULTA_RECURSO_MS = 60_000;
export const PARADO_MS = 15 * 60_000;

let ultimaInteracao = Date.now();
for (const ev of ['pointerdown', 'keydown', 'touchstart'] as const) {
  window.addEventListener(ev, () => (ultimaInteracao = Date.now()), { passive: true, capture: true });
}
/** Alguém mexeu no ecrã há pouco tempo? */
export const emUso = () => Date.now() - ultimaInteracao < PARADO_MS;

/**
 * Chama `atualizar` quando alguém grava (aviso do direto, agrupado em 800 ms), ao voltar a ligar e
 * ao voltar a mostrar o separador; e, só com o direto em baixo, a cada CONSULTA_RECURSO_MS.
 */
export function ouvirDireto(atualizar: () => void) {
  let ws: WebSocket | null = null;
  let ligado = false;
  let espera = 2000;
  let agendado: ReturnType<typeof setTimeout> | undefined;
  const pedir = () => {
    clearTimeout(agendado);
    agendado = setTimeout(() => {
      if (document.visibilityState === 'visible') atualizar();
    }, 800);
  };
  const ligar = () => {
    if (ws || !('WebSocket' in window)) return;
    try {
      ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/aovivo`);
    } catch {
      ws = null;
      return;
    }
    ws.addEventListener('message', (e) => {
      try {
        const m = JSON.parse(String(e.data)) as { tipo?: string };
        if (m.tipo === 'ola') {
          // Pode ter mudado alguma coisa enquanto esteve desligado.
          if (!ligado) pedir();
          ligado = true;
          espera = 2000;
        } else if (m.tipo === 'mudou') pedir();
      } catch {
        // mensagem desconhecida
      }
    });
    ws.addEventListener('close', () => {
      ws = null;
      ligado = false;
      const tentar = () => (document.visibilityState === 'visible' ? ligar() : document.addEventListener('visibilitychange', tentar, { once: true }));
      setTimeout(tentar, espera);
      espera = Math.min(espera * 2, 30_000);
    });
  };
  ligar();
  setInterval(() => {
    if (!ligado && document.visibilityState === 'visible' && emUso()) atualizar();
  }, CONSULTA_RECURSO_MS);
  return { ligado: () => ligado };
}
