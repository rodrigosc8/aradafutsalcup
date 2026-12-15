import type { AoVivo } from './aovivo';

export type Fase = 'pre-sorteio' | 'sorteio' | 'torneio' | 'terminado';
export const FASES: readonly Fase[] = ['pre-sorteio', 'sorteio', 'torneio', 'terminado'];
/** Fases que um administrador pode pré-visualizar (a 'pre-sorteio' é o site de hoje). */
export const FASES_PREVISUALIZAVEIS = ['sorteio', 'torneio', 'terminado'] as const;
export type FasePrevisualizavel = (typeof FASES_PREVISUALIZAVEIS)[number];

export type Perfil = 'admin' | 'mesa' | 'bar';

export interface Env {
  /** Os static assets (dist/). */
  ASSETS: Fetcher;
  /** Base de dados D1 "torneio". */
  DB: D1Database;
  /** Durable Object do direto (um só, com o nome 'torneio'). */
  AO_VIVO: DurableObjectNamespace<AoVivo>;
  /** Domínio da equipa no Cloudflare Access, ex.: https://equipa.cloudflareaccess.com (vars). */
  ACCESS_TEAM_DOMAIN?: string;
  /** "Application Audience (AUD) Tag" da aplicação do Access (vars). */
  ACCESS_AUD?: string;
  /** Segredo (wrangler secret) que assina o cookie de pré-visualização. Sem ele não há pré-visualização. */
  SEGREDO_PREVISUALIZACAO?: string;
  /** Limite de pedidos por minuto no /api/admin (binding ratelimits; opcional). */
  LIMITE_ADMIN?: RateLimit;
}

/** Quem fez o pedido (depois de validado o JWT do Access e o perfil). */
export interface Utilizador {
  email: string;
  perfil: Perfil;
}
