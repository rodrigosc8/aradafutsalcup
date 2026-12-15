// Fase do site, lida da D1 (config.fase). Guardada em memória durante 5 s por isolate, para que
// muitas visitas seguidas não batam todas na base de dados. Se a D1 falhar, vale o plano B do
// código (src/data/torneio.ts): o site estático é servido tal como foi gerado.
import { torneio } from '../src/data/torneio';
import { FASES, type Env, type Fase } from './tipos';

const TTL_MS = 5000;
let guardada: { fase: Fase; ate: number } | null = null;

/** Só para os testes e para quem acabou de mudar a fase. */
export function esquecerFase() {
  guardada = null;
}

/** A fase que o código diz (plano B): o build estático já reflete torneio.fase e torneio.modoRevisao. */
export const faseDoCodigo = (): Fase =>
  torneio.fase === 'pre-sorteio' && !torneio.modoRevisao ? 'pre-sorteio' : 'torneio';

export async function faseAtual(env: Env): Promise<Fase> {
  const agora = Date.now();
  if (guardada && agora < guardada.ate) return guardada.fase;
  try {
    const linha = await env.DB.prepare("SELECT valor FROM config WHERE chave = 'fase'").first<{ valor: string }>();
    const fase = FASES.includes(linha?.valor as Fase) ? (linha!.valor as Fase) : faseDoCodigo();
    guardada = { fase, ate: agora + TTL_MS };
    return fase;
  } catch (e) {
    console.error('fase: D1 indisponível, uso a fase do código', e);
    return faseDoCodigo();
  }
}
