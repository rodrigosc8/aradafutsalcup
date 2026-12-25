// Nagana FC passa a "Nagana" (26/12): /equipas/nagana-fc leva a /equipas/nagana com um 301, mas só
// quando o slug antigo já não é de nenhuma equipa e o novo existe (antes de mudar a D1, nada muda).
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const limpar = async () => {
  for (const c of ['/equipas/nagana', '/equipas/nagana-fc', '/api/torneio']) await caches.default.delete(`https://aradafutsalcup.pt${c}`);
};
const titulo = (html: string) => /<title>([^<]*)<\/title>/.exec(html)?.[1];

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
  esquecerFase();
  await limpar();
});
afterEach(() => vi.restoreAllMocks());

describe('Nagana FC -> Nagana', () => {
  it('antes de mudar a D1: o endereço antigo funciona e o novo não existe (sem voltas)', async () => {
    expect((await pedir('/equipas/nagana-fc')).status).toBe(200);
    expect((await pedir('/equipas/nagana')).status).toBe(404);
  });

  it('depois: nome novo em todo o lado e 301 do endereço antigo (com ou sem barra, com parâmetros)', async () => {
    await env.DB.prepare("UPDATE equipas SET nome = 'Nagana', slug = 'nagana' WHERE slug = 'nagana-fc' AND teste = 0").run();
    const r = await pedir('/equipas/nagana');
    expect(r.status).toBe(200);
    expect(titulo(await r.text())).toBe('Nagana · Abílio Pinto Futsal Cup');
    for (const [antigo, novo] of [
      ['/equipas/nagana-fc', '/equipas/nagana'],
      ['/equipas/nagana-fc/', '/equipas/nagana'],
      ['/equipas/nagana-fc?ref=whatsapp', '/equipas/nagana?ref=whatsapp'],
    ]) {
      const x = await pedir(antigo, { redirect: 'manual' });
      expect(x.status, antigo).toBe(301);
      expect(x.headers.get('Location'), antigo).toBe(novo);
    }
    const t = (await (await pedir('/api/torneio')).json()) as { equipas: { nome: string; slug: string }[] };
    expect(t.equipas.find((e) => e.slug === 'nagana')?.nome).toBe('Nagana');
    expect(JSON.stringify(t)).not.toContain('Nagana FC');
    // Outros slugs inexistentes continuam a dar 404.
    expect((await pedir('/equipas/constructor')).status).toBe(404);
  });
});
