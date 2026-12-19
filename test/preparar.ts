// Cada teste começa com a base de dados vazia e com as migrações de esquema aplicadas. As migrações
// de dados reais (equipas e calendário) só entram nos testes que as pedem (dados-reais.test.ts).
import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach } from 'vitest';

export const MIGRACOES_DE_DADOS = /_equipas_e_calendario|_slugs_equipas/;

beforeEach(async () => {
  // Deixa acabar os avisos ao direto (waitUntil) do teste anterior antes de apagar o Durable Object.
  await new Promise((r) => setTimeout(r, 30));
  await reset();
  await applyD1Migrations(
    env.DB,
    env.MIGRACOES.filter((m) => !MIGRACOES_DE_DADOS.test(m.name)),
  );
});
