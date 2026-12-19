// Durable Object do direto ("AoVivo"), com SQLite (plano gratuito) e WebSockets com hibernação.
// ESQUELETO da fase 1: aceita ligações e tem o método para difundir; o conteúdo do direto
// (placar, relógio, classificações) chega na fase 2.
//
// O público só recebe: qualquer mensagem de um cliente fecha a ligação (1008).
// No máximo LIGACOES_POR_IP ligações abertas por endereço IP, contra abusos.
// Se o direto cair, as páginas voltam a pedir o /api a cada 15 s (fase 2).
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './tipos';

export const LIGACOES_POR_IP = 6;

export class AoVivo extends DurableObject<Env> {
  async fetch(pedido: Request): Promise<Response> {
    if (pedido.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('Só WebSocket.', { status: 426, headers: { Upgrade: 'websocket' } });
    }
    const ip = pedido.headers.get('X-Ip-Cliente') || 'desconhecido';
    if (this.ctx.getWebSockets(ip).length >= LIGACOES_POR_IP) {
      return new Response('Demasiadas ligações.', { status: 429 });
    }
    const par = new WebSocketPair();
    const [cliente, servidor] = [par[0], par[1]];
    this.ctx.acceptWebSocket(servidor, [ip]);
    servidor.send(JSON.stringify({ tipo: 'ola' }));
    return new Response(null, { status: 101, webSocket: cliente });
  }

  /** O canal só envia: um cliente que mande alguma coisa é desligado. */
  async webSocketMessage(ws: WebSocket): Promise<void> {
    ws.close(1008, 'Este canal só envia.');
  }

  async webSocketClose(ws: WebSocket, codigo: number): Promise<void> {
    try {
      ws.close(codigo === 1005 ? 1000 : codigo, 'Até já.');
    } catch {
      // já fechada
    }
  }

  /** Envia uma mensagem a todas as ligações abertas (chamado pelo Worker por RPC; fase 2). */
  async difundir(mensagem: string): Promise<number> {
    let enviadas = 0;
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(mensagem);
        enviadas++;
      } catch {
        // ligação a fechar
      }
    }
    return enviadas;
  }

  async ligacoes(): Promise<number> {
    return this.ctx.getWebSockets().length;
  }
}
