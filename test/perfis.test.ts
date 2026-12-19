// Perfis da mesa e do bar: a mesa só regista acontecimentos dos jogos, o bar só regista cervejas.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contar, darPerfil, escrever, lerFase, simularAccess } from './ajuda';

const MESA = { email: 'mesa@exemplo.pt' };
const BAR = { email: 'bar@exemplo.pt' };
const golo = { jogo_id: 1, tipo: 'golo', equipa_id: 1, jogador_id: 10, minuto: 7 };

beforeEach(async () => {
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('bar@exemplo.pt', 'bar');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await env.DB.batch([
    env.DB.prepare("INSERT INTO equipas (id, nome, sigla, cor) VALUES (1, 'Casa FC', 'CFC', '#7A1E2C'), (2, 'Fora FC', 'FFC', '#123456')"),
    env.DB.prepare("INSERT INTO jogadores (id, equipa_id, nome, numero) VALUES (10, 1, 'Jogador Casa', 7), (20, 2, 'Jogador Fora', 9)"),
    env.DB.prepare(
      "INSERT INTO jogos (id, fase, inicio, casa_id, fora_id, estado) VALUES (1, 'grupos', '2026-12-21T17:30:00Z', 1, 2, 'a-decorrer')",
    ),
  ]);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Mesa: só regista acontecimentos dos jogos', () => {
  it('regista um golo e anula-o (desfazer), tudo na auditoria', async () => {
    expect((await escrever('/api/admin/eventos', golo, MESA)).status).toBe(201);
    const ev = await env.DB.prepare('SELECT id, criado_por FROM eventos').first<{ id: number; criado_por: string }>();
    expect(ev!.criado_por).toBe('mesa@exemplo.pt');
    expect((await escrever('/api/admin/eventos', { anula: ev!.id }, MESA)).status).toBe(201);
    expect((await escrever('/api/admin/eventos', { anula: ev!.id }, MESA)).status).toBe(409);
    expect(await contar('eventos')).toBe(2);
    expect(await contar('auditoria')).toBe(2);
  });

  it('a mesa não regista cervejas: 403 e nada muda', async () => {
    const r = await escrever('/api/admin/cervejas', { equipa_id: 1, quantidade: 1 }, MESA);
    expect(r.status).toBe(403);
    expect(await contar('cervejas')).toBe(0);
    expect(await contar('auditoria')).toBe(0);
  });

  it('a mesa não mexe no admin: fase, pré-visualização e dados de teste dão 403', async () => {
    expect((await escrever('/api/admin/fase', { fase: 'torneio', confirmar: 'torneio' }, MESA)).status).toBe(403);
    expect((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, MESA)).status).toBe(403);
    expect((await escrever('/api/admin/teste/carregar', {}, MESA)).status).toBe(403);
    expect((await escrever('/api/admin/teste/apagar', {}, MESA)).status).toBe(403);
    expect(await lerFase()).toBe('pre-sorteio');
    expect(await contar('auditoria')).toBe(0);
  });

  it('dados incoerentes são recusados', async () => {
    expect((await escrever('/api/admin/eventos', { ...golo, equipa_id: 3 }, MESA)).status).toBe(400); // não joga
    expect((await escrever('/api/admin/eventos', { ...golo, jogador_id: 20 }, MESA)).status).toBe(400); // outra equipa
    expect((await escrever('/api/admin/eventos', { ...golo, tipo: 'anulacao' }, MESA)).status).toBe(400);
    expect((await escrever('/api/admin/eventos', { ...golo, jogo_id: 99 }, MESA)).status).toBe(404);
    expect((await escrever('/api/admin/eventos', { ...golo, extra: 1 }, MESA)).status).toBe(400);
    expect(await contar('eventos')).toBe(0);
  });

  it('jogo terminado: a mesa já não regista, o admin corrige', async () => {
    await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = 1").run();
    expect((await escrever('/api/admin/eventos', golo, MESA)).status).toBe(409);
    expect((await escrever('/api/admin/eventos', golo)).status).toBe(201);
  });
});

describe('Bar: só regista cervejas', () => {
  it('regista cervejas e desfaz o último registo', async () => {
    expect((await escrever('/api/admin/cervejas', { equipa_id: 2, quantidade: 1 }, BAR)).status).toBe(201);
    const c = await env.DB.prepare('SELECT id FROM cervejas').first<{ id: number }>();
    expect((await escrever('/api/admin/cervejas', { anula: c!.id }, BAR)).status).toBe(201);
    expect((await escrever('/api/admin/cervejas', { anula: c!.id }, BAR)).status).toBe(409);
    const soma = await env.DB.prepare('SELECT sum(quantidade) AS s, count(*) AS n FROM cervejas').first<{ s: number; n: number }>();
    expect(soma).toEqual({ s: 0, n: 2 });
  });

  it('o bar não regista nem anula acontecimentos dos jogos: 403 e o resultado não muda', async () => {
    expect((await escrever('/api/admin/eventos', golo, BAR)).status).toBe(403);
    expect((await escrever('/api/admin/eventos', golo, MESA)).status).toBe(201);
    const ev = await env.DB.prepare('SELECT id FROM eventos').first<{ id: number }>();
    expect((await escrever('/api/admin/eventos', { anula: ev!.id }, BAR)).status).toBe(403);
    expect(await contar('eventos')).toBe(1);
  });

  it('o bar não mexe no admin: fase, pré-visualização e dados de teste dão 403', async () => {
    expect((await escrever('/api/admin/fase', { fase: 'torneio', confirmar: 'torneio' }, BAR)).status).toBe(403);
    expect((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, BAR)).status).toBe(403);
    expect((await escrever('/api/admin/teste/carregar', {}, BAR)).status).toBe(403);
    expect(await lerFase()).toBe('pre-sorteio');
  });

  it('quantidades fora do normal e equipas inexistentes são recusadas', async () => {
    for (const quantidade of [0, -1, 51, 1.5]) {
      expect((await escrever('/api/admin/cervejas', { equipa_id: 1, quantidade }, BAR)).status).toBe(400);
    }
    expect((await escrever('/api/admin/cervejas', { equipa_id: 99, quantidade: 1 }, BAR)).status).toBe(404);
    expect(await contar('cervejas')).toBe(0);
  });

  it('a mesma Idempotency-Key não conta a cerveja duas vezes', async () => {
    const chave = 'cerveja-repetida-0001';
    expect((await escrever('/api/admin/cervejas', { equipa_id: 1, quantidade: 1 }, { ...BAR, chave })).status).toBe(201);
    const r = await escrever('/api/admin/cervejas', { equipa_id: 1, quantidade: 1 }, { ...BAR, chave });
    expect(r.headers.get('Idempotent-Replayed')).toBe('true');
    expect(await contar('cervejas')).toBe(1);
  });
});

describe('Anulações na base de dados', () => {
  it('um registo só se anula uma vez, mesmo diretamente na D1', async () => {
    await env.DB.prepare("INSERT INTO cervejas (id, equipa_id, quantidade, criado_em, criado_por) VALUES (1, 1, 1, 'x', 'b')").run();
    await env.DB.prepare("INSERT INTO cervejas (equipa_id, quantidade, criado_em, criado_por, anula_id) VALUES (1, -1, 'x', 'b', 1)").run();
    await expect(
      env.DB.prepare("INSERT INTO cervejas (equipa_id, quantidade, criado_em, criado_por, anula_id) VALUES (1, -1, 'x', 'b', 1)").run(),
    ).rejects.toThrow(/UNIQUE/);
  });
});
