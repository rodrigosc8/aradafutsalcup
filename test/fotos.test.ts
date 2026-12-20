// Fotos dos jogadores: migração 0012 (formato e unicidade), /media (fase, ids válidos, autorização) e
// as contas das páginas novas (forma, próximo jogo, contagem decrescente).
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forma, golosEquipa, proximoJogo, resultado, type JogoEquipa } from '../worker/equipa-dados';
import { esquecerFase } from '../worker/fase';
import { esquecerFotos } from '../worker/media';
import { contagem } from '../worker/textos-jogo';
import { darPerfil, escrever, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const ID = 'a1'.repeat(16);
const OUTRO = 'b2'.repeat(16);
const IMAGEM = new Uint8Array([1, 2, 3, 4]);
async function mudarFase(fase: string) {
  await env.DB.prepare("UPDATE config SET valor = ?1 WHERE chave = 'fase'").bind(fase).run();
  esquecerFase();
}
const limpar = (...c: string[]) => Promise.all(c.map((x) => caches.default.delete(`https://aradafutsalcup.pt${x}`)));

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  await env.DB.prepare(
    `INSERT INTO jogadores (ref, equipa_id, nome, autoriza_imagem)
     SELECT 'A1-0' || value, (SELECT id FROM equipas WHERE ref = 'A1' AND teste = 0), 'Jogador Teste ' || value, value < 3 FROM json_each('[1,2,3]')`,
  ).run();
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  esquecerFotos();
  await limpar('/api/torneio', `/media/${ID}-96.webp`, `/media/${ID}-192.avif`);
  await env.MEDIA!.put(`jogadores/${ID}-96.webp`, IMAGEM);
  await env.MEDIA!.put(`jogadores/${OUTRO}-96.webp`, IMAGEM);
});
afterEach(() => vi.restoreAllMocks());
const porFoto = (ref: string, foto: string | null) => env.DB.prepare('UPDATE jogadores SET foto = ?1 WHERE ref = ?2').bind(foto, ref).run();

describe('Migração 0012', () => {
  it('só aceita 32 algarismos hexadecimais em minúsculas', async () => {
    for (const mau of ['abc', 'A1'.repeat(16), `${ID}0`, `${ID.slice(0, 31)}/`, '../segredo', '']) await expect(porFoto('A1-01', mau), mau).rejects.toThrow();
    await porFoto('A1-01', ID);
    await porFoto('A1-01', null);
    await expect(
      env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, autoriza_imagem, foto) SELECT 'X', id, 'X', 1, 'mau' FROM equipas LIMIT 1").run(),
    ).rejects.toThrow();
  });
  it('a mesma foto não fica em dois jogadores; vários sem foto é normal', async () => {
    await porFoto('A1-01', ID);
    await expect(porFoto('A1-02', ID)).rejects.toThrow();
    const r = await env.DB.prepare('SELECT count(*) AS n FROM jogadores WHERE foto IS NULL').first<{ n: number }>();
    expect(r!.n).toBe(2);
  });
  it('sem autorização de imagem não há foto', async () => {
    await expect(porFoto('A1-03', ID)).rejects.toThrow();
  });
});

describe('/media', () => {
  it("serve a foto na fase 'torneio', com tipo, cache longa e cabeçalhos de segurança", async () => {
    await porFoto('A1-01', ID);
    await mudarFase('torneio');
    const r = await pedir(`/media/${ID}-96.webp`);
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toBe('image/webp');
    expect(r.headers.get('Cache-Control')).toContain('immutable');
    expect(r.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(r.headers.get('X-Robots-Tag')).toContain('noimageindex');
    expect(new Uint8Array(await r.arrayBuffer())).toEqual(IMAGEM);
    expect((await pedir(`/media/${ID}-96.webp`, { method: 'HEAD' })).status).toBe(200);
    expect((await pedir(`/media/${ID}-96.webp`, { method: 'POST' })).status).toBe(405);
    const t = (await (await pedir('/api/torneio')).json()) as { jogadores: { nome: string; foto: string | null }[] };
    expect(t.jogadores.map((j) => j.foto).sort()).toEqual([ID, null, null].sort());
  });
  it("antes da fase 'torneio': 404; com a pré-visualização: serve, sem cache", async () => {
    await porFoto('A1-01', ID);
    expect((await pedir(`/media/${ID}-96.webp`)).status).toBe(404);
    const cookie = ((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, { chave: null })).headers.get('Set-Cookie') ?? '').split(';')[0];
    const r = await pedir(`/media/${ID}-96.webp`, { headers: { Cookie: cookie } });
    expect(r.status).toBe(200);
    await r.arrayBuffer();
    expect(r.headers.get('Cache-Control')).toBe('private, no-store');
  });
  it('404 para fotos que não são de ninguém, tamanhos em falta e nomes mal formados', async () => {
    await porFoto('A1-01', ID);
    await mudarFase('torneio');
    for (const c of [`${OUTRO}-96.webp`, `${ID}-192.avif`, `${ID}-100.webp`, `${ID}-96.png`, `${ID}.webp`, `jogadores/${ID}-96.webp`, `%2e%2e/${ID}-96.webp`, `${ID.toUpperCase()}-96.webp`, ''])
      expect((await pedir(`/media/${c}`)).status, c).toBe(404);
  });
  it('tirar a foto ou a autorização deixa de a servir, mesmo com o ficheiro no bucket e na cache', async () => {
    await porFoto('A1-01', ID);
    await mudarFase('torneio');
    await (await pedir(`/media/${ID}-96.webp`)).arrayBuffer();
    await porFoto('A1-01', null);
    esquecerFotos();
    expect((await pedir(`/media/${ID}-96.webp`)).status).toBe(404);
  });
});

describe('Contas das páginas', () => {
  const j = (id: number, casa: number, fora: number, golos: [number, number] | null, estado = 'terminado', penaltis: [number, number] | null = null): JogoEquipa => ({
    id, inicio: `2026-12-${20 + id}T19:30:00Z`, fase: 'grupos', casa, fora, estado, golos, penaltis,
  });
  it('forma, golos e próximo jogo, vistos do lado da equipa', () => {
    const jogos = [j(5, 1, 4, null, 'agendado'), j(1, 1, 2, [3, 1]), j(2, 3, 1, [2, 0]), j(3, 1, 4, [1, 1], 'terminado', [2, 4]), j(4, 1, 2, [2, 2], 'a-decorrer'), j(6, 2, 3, [9, 0])];
    expect(forma(jogos, 1).map((f) => f.letra)).toEqual(['V', 'D', 'D']);
    expect(forma(jogos, 1, 2).map((f) => f.jogo.id)).toEqual([2, 3]);
    expect(golosEquipa(jogos, 1)).toEqual({ marcados: 6, sofridos: 6 });
    expect(proximoJogo(jogos, 1)?.id).toBe(5);
    expect(proximoJogo(jogos, 1, 5)).toBeNull();
    expect(resultado(jogos[1], 9)).toBeNull();
  });
  it('contagem decrescente na hora de Lisboa', () => {
    const c = (iso: string, agora: string) => contagem(iso, new Date(agora));
    expect(c('2026-12-21T19:30:00Z', '2026-12-19T23:59:00Z')).toBe('Daqui a 2 dias');
    expect(c('2026-12-21T19:30:00Z', '2026-12-20T23:59:00Z')).toBe('Amanhã às 19:30');
    expect(c('2026-12-21T19:30:00Z', '2026-12-21T17:15:00Z')).toBe('Hoje às 19:30 · daqui a 2 h 15 min');
    expect(c('2026-12-21T19:30:00Z', '2026-12-21T18:30:00Z')).toBe('Hoje às 19:30 · daqui a 1 h');
    expect(c('2026-12-21T19:30:00Z', '2026-12-21T19:20:30Z')).toBe('Hoje às 19:30 · daqui a 10 min');
    expect(c('2026-12-21T19:30:00Z', '2026-12-21T19:31:00Z')).toBe('Começa dentro de momentos');
    expect(c('2026-12-27', '2026-12-27T10:00:00Z')).toBe('Hoje, hora a confirmar');
    // No verão, meia-noite e meia em Lisboa ainda é a véspera em UTC.
    expect(c('2026-07-02T18:00:00Z', '2026-06-30T23:30:00Z')).toBe('Amanhã às 19:00');
  });
});
