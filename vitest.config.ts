// Testes do Worker (vitest a correr dentro do runtime dos Workers, com D1 e Durable Objects locais).
// Precisa do dist/ (static assets): corre `npm run build` antes de `npm test`.
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export default defineConfig(async () => {
  const migracoes = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.jsonc' },
        miniflare: {
          bindings: {
            MIGRACOES: migracoes,
            ACCESS_TEAM_DOMAIN: 'https://equipa-teste.cloudflareaccess.com',
            ACCESS_AUD: 'aud-de-teste',
            SEGREDO_PREVISUALIZACAO: 'segredo-de-teste-com-mais-de-32-caracteres',
            // MEDIR=1 npx vitest run test/medir-leituras.test.ts: mede as linhas lidas por rota.
            MEDIR: process.env.MEDIR ?? '',
          },
        },
      }),
    ],
    test: {
      include: ['test/**/*.test.ts'],
      setupFiles: ['./test/preparar.ts'],
    },
  };
});
