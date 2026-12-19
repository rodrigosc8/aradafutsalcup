// Envio da fila de registos da mesa e do bar (comum aos dois ecrãs; testado em test/sessao.test.ts).
// Sai pela ordem, um de cada vez, cada um com o seu Idempotency-Key fixo (repetir não duplica).
// Pára no primeiro que não pode sair agora e diz porquê:
// - 'sem-rede': rede em baixo ou servidor com erro (volta a tentar mais tarde);
// - 'sessao': sessão do Access expirada (redirecionamento, 401 ou 403): fica na fila até ao login;
// - 'esperar': servidor ocupado (429, pedido igual ainda em curso) ou registo ainda a juntar toques.
// Um registo recusado (ex.: jogo terminado) sai da fila e o ecrã mostra o erro.

/** A resposta diz que a sessão do Access acabou (redirecionamento para o login, 401 ou 403)? */
export const semSessao = (r: Response) =>
  r.type === ('opaqueredirect' as Response['type']) || r.redirected || r.status === 0 || r.status === 401 || r.status === 403;

export interface ItemFila {
  id: string;
  corpo: unknown;
  /** Bar: enquanto aberto (até esta hora), os toques seguidos somam-se aqui; só sai depois. */
  ateMs?: number;
}
export interface OpcoesEnvio<P extends ItemFila> {
  caminho: (p: P) => string;
  /** Depois de cada registo sair da fila (gravar no telemóvel e redesenhar). */
  saiu: () => void;
  /** Registo recusado pelo servidor (sai da fila). */
  recusado: (erro: string) => void;
  /** O pedido (nos ecrãs: pedidoAdmin, sem seguir redirecionamentos; nos testes: o Worker). */
  pedir: (caminho: string, init: RequestInit) => Promise<Response>;
  /** A resposta diz que a sessão do Access acabou (semSessao). */
  semSessao: (r: Response) => boolean;
  agora?: () => number;
}
export type FimEnvio = { motivo: 'vazia' | 'sem-rede' | 'sessao' | 'esperar'; esperarMs?: number };

export async function enviarPedidos<P extends ItemFila>(fila: P[], o: OpcoesEnvio<P>): Promise<FimEnvio> {
  const agora = o.agora ?? Date.now;
  while (fila.length) {
    const p = fila[0];
    if (p.ateMs && p.ateMs > agora()) return { motivo: 'esperar', esperarMs: p.ateMs - agora() + 50 };
    p.ateMs = undefined;
    let r: Response;
    try {
      r = await o.pedir(o.caminho(p), {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Requested-With': 'aradafutsalcup-admin',
          'Idempotency-Key': p.id,
        },
        body: JSON.stringify(p.corpo),
      });
    } catch {
      return { motivo: 'sem-rede' };
    }
    // Sessão expirada: fica na fila (nada se perde); sai depois do login, sem duplicar.
    if (o.semSessao(r)) return { motivo: 'sessao' };
    if (r.status >= 500) return { motivo: 'sem-rede' };
    if (r.status === 429 || (r.status === 409 && ((await r.clone().json().catch(() => ({}))) as { erro?: string }).erro === 'Este pedido ainda está a ser tratado.')) {
      return { motivo: 'esperar' };
    }
    if (r.status >= 400) {
      const { erro } = (await r.json().catch(() => ({}))) as { erro?: string };
      o.recusado(erro ?? `erro ${r.status}`);
    }
    fila.shift();
    o.saiu();
  }
  return { motivo: 'vazia' };
}
