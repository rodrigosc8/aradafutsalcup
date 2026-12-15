// Tipos dos bindings e do módulo principal nos testes (cloudflare:workers → env e exports).
import type { D1Migration } from 'cloudflare:test';
import type { Env as EnvWorker } from '../worker/tipos';

declare global {
  namespace Cloudflare {
    interface Env extends EnvWorker {
      MIGRACOES: D1Migration[];
    }
    interface GlobalProps {
      mainModule: typeof import('../worker/index');
    }
  }
}
