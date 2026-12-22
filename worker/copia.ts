// A leitura pública do torneio vem da cópia pronta do Durable Object do direto (calculada uma vez
// por alteração), e não da D1 em cada pedido. A pré-visualização (com os dados de teste) lê sempre a
// D1. Se o Durable Object falhar, lê a D1 (o site nunca fica sem dados por causa da cópia).
import { lerTorneioCompleto, type TorneioLido } from './torneio';
import type { Env } from './tipos';

export async function lerCopia(env: Env, previsualizacao: boolean): Promise<TorneioLido> {
  if (previsualizacao) return lerTorneioCompleto(env, true);
  try {
    const { texto } = await env.AO_VIVO.get(env.AO_VIVO.idFromName('torneio')).copiaPronta();
    return JSON.parse(texto) as TorneioLido;
  } catch (e) {
    console.error('cópia do torneio: falhou, a ler a D1', e);
    return lerTorneioCompleto(env, false);
  }
}
