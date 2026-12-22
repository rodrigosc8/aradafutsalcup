// Durable Object do direto ("AoVivo"), com SQLite (plano gratuito) e WebSockets com hibernação.
// ESQUELETO da fase 1: aceita ligações e tem o método para difundir; o conteúdo do direto
// (placar, relógio, classificações) chega na fase 2.
//
// O público só recebe: qualquer mensagem de um cliente fecha a ligação (1008).
// No máximo LIGACOES_POR_IP ligações abertas por endereço IP, contra abusos.
// Se o direto cair, as páginas voltam a pedir o /api a cada 15 s.
//
// Também guarda a CÓPIA PRONTA do estado público do torneio (para poupar leituras à D1): é calculada
// uma vez depois de cada alteração (na primeira leitura a seguir) e servida a todos os pedidos até à
// próxima. Cada escrita que muda o site chama `mudou`, que deita a cópia fora, muda a versão e avisa as
// páginas. A cópia também caduca ao fim de COPIA_MAX_MS (mudanças feitas na D1 por fora do Worker).
import { DurableObject } from 'cloudflare:workers';
import { lerTorneioCompleto } from './torneio';
import type { Env } from './tipos';

export const COPIA_MAX_MS = 30 * 60_000;

export const LIGACOES_POR_IP = 6;

export class AoVivo extends DurableObject<Env> {
  private copia: { texto: string; feita: number } | null = null;
  private aCalcular: Promise<string> | null = null;
  /** Muda a cada `mudou`: uma cópia calculada antes de uma alteração não é guardada. */
  private geracao = 0;
  private versao: number;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.versao = Date.now();
    void ctx.blockConcurrencyWhile(async () => {
      this.versao = (await ctx.storage.get<number>('versao')) ?? this.versao;
    });
  }

  /** A cópia pronta (JSON da leitura do torneio, sem dados de teste) e a versão. */
  async copiaPronta(): Promise<{ versao: number; texto: string }> {
    if (this.copia && Date.now() - this.copia.feita < COPIA_MAX_MS) return { versao: this.versao, texto: this.copia.texto };
    if (!this.aCalcular) {
      const geracao = this.geracao;
      const p = (async () => {
        const texto = JSON.stringify(await lerTorneioCompleto(this.env, false));
        if (geracao === this.geracao) this.copia = { texto, feita: Date.now() };
        return texto;
      })();
      this.aCalcular = p;
      void p.finally(() => {
        if (this.aCalcular === p) this.aCalcular = null;
      }).catch(() => {});
    }
    return { versao: this.versao, texto: await this.aCalcular };
  }

  /** Deita a cópia fora sem avisar ninguém (testes; e mudanças feitas na D1 por fora do Worker). */
  async esquecerCopia(): Promise<void> {
    this.geracao++;
    this.copia = null;
    this.aCalcular = null;
  }

  /** Alguém gravou uma alteração: deita a cópia fora, muda a versão e avisa as páginas abertas. */
  async mudou(versao = Date.now()): Promise<number> {
    this.geracao++;
    this.copia = null;
    this.aCalcular = null;
    this.versao = Math.max(versao, this.versao + 1);
    await this.ctx.storage.put('versao', this.versao);
    return this.difundir(JSON.stringify({ tipo: 'mudou', v: this.versao }));
  }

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
    // A versão atual: a página pede /api/torneio?v=<versão>, a mesma para todos (a cache serve-a).
    servidor.send(JSON.stringify({ tipo: 'ola', v: this.versao }));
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
