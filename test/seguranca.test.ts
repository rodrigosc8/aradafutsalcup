// Segurança do Worker (fase 1): Access (JWT), perfis, pedidos forjados, idempotência, só leitura
// no público, dados de teste, pré-visualização e tabelas só de acrescentar.
import { CACHE_PAGINAS } from '../worker/cache-paginas';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contar, darPerfil, escrever, jwt, lerFase, pedir, simularAccess } from './ajuda';

beforeEach(async () => {
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('bar@exemplo.pt', 'bar');
  await darPerfil('mesa@exemplo.pt', 'mesa');
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('Cloudflare Access (JWT)', () => {
  it('sem JWT: 401 no /api/admin e no /admin', async () => {
    expect((await pedir('/api/admin/painel')).status).toBe(401);
    expect((await pedir('/api/admin/eu')).status).toBe(401);
    expect((await pedir('/api/admin/nao-existe')).status).toBe(401);
    expect((await pedir('/admin/')).status).toBe(401);
    const r = await pedir('/api/admin/fase', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://aradafutsalcup.pt', 'X-Requested-With': 'aradafutsalcup-admin', 'Idempotency-Key': 'a'.repeat(32) },
      body: JSON.stringify({ fase: 'torneio', confirmar: 'torneio' }),
    });
    expect(r.status).toBe(401);
    expect(await lerFase()).toBe('pre-sorteio');
  });

  it.each([
    ['assinado por outra chave', { intruso: true }],
    ['audiência errada', { aud: 'outra-aplicacao' }],
    ['emissor errado', { iss: 'https://outra-equipa.cloudflareaccess.com' }],
    ['expirado', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['algoritmo HS256', { alg: 'HS256' }],
    ['algoritmo none', { alg: 'none' }],
    ['chave desconhecida', { kid: 'chave-x' }],
  ])('JWT %s: 401', async (_, opcoes) => {
    const r = await pedir('/api/admin/eu', { headers: { 'Cf-Access-Jwt-Assertion': await jwt(opcoes) } });
    expect(r.status).toBe(401);
  });

  it('JWT lixo ou adulterado: 401', async () => {
    const bom = await jwt();
    const [c, , a] = bom.split('.');
    const corpoFalso = btoa(JSON.stringify({ email: 'admin@exemplo.pt', aud: ['aud-de-teste'] })).replace(/=+$/, '');
    for (const t of ['lixo', 'a.b.c', `${c}.${corpoFalso}.${a}`, bom + 'x']) {
      const r = await pedir('/api/admin/eu', { headers: { 'Cf-Access-Jwt-Assertion': t } });
      expect(r.status, t.slice(0, 20)).toBe(401);
    }
  });

  it('JWT válido: devolve email e perfil (email em minúsculas)', async () => {
    const r = await pedir('/api/admin/eu', { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email: 'Admin@Exemplo.PT' }) } });
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ email: 'admin@exemplo.pt', perfil: 'admin' });
  });

  it('JWT válido de um email sem perfil: 403', async () => {
    const r = await pedir('/api/admin/eu', { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email: 'estranho@exemplo.pt' }) } });
    expect(r.status).toBe(403);
    expect((await pedir('/admin/', { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email: 'estranho@exemplo.pt' }) } })).status).toBe(403);
  });

  it('sem configuração do Access no Worker: recusa tudo (401)', async () => {
    const original = env.ACCESS_AUD;
    (env as { ACCESS_AUD?: string }).ACCESS_AUD = '';
    try {
      const r = await pedir('/api/admin/eu', { headers: { 'Cf-Access-Jwt-Assertion': await jwt() } });
      expect(r.status).toBe(401);
    } finally {
      (env as { ACCESS_AUD?: string }).ACCESS_AUD = original;
    }
  });
});

describe('Perfis', () => {
  it('o perfil bar a mudar a fase: 403 e a fase não muda', async () => {
    const r = await escrever('/api/admin/fase', { fase: 'torneio', confirmar: 'torneio' }, { email: 'bar@exemplo.pt' });
    expect(r.status).toBe(403);
    expect(await lerFase()).toBe('pre-sorteio');
    expect(await contar('auditoria')).toBe(0);
  });

  it('o perfil mesa também não muda a fase nem carrega dados de teste: 403', async () => {
    expect((await escrever('/api/admin/fase', { fase: 'terminado', confirmar: 'terminado' }, { email: 'mesa@exemplo.pt' })).status).toBe(403);
    expect((await escrever('/api/admin/teste/carregar', {}, { email: 'mesa@exemplo.pt' })).status).toBe(403);
    expect(await contar('equipas')).toBe(0);
  });

  it('bar e mesa só veem o /api/admin/eu', async () => {
    const token = await jwt({ email: 'bar@exemplo.pt' });
    expect((await pedir('/api/admin/eu', { headers: { 'Cf-Access-Jwt-Assertion': token } })).status).toBe(200);
    expect((await pedir('/api/admin/painel', { headers: { 'Cf-Access-Jwt-Assertion': token } })).status).toBe(403);
    expect((await pedir('/api/admin/auditoria', { headers: { 'Cf-Access-Jwt-Assertion': token } })).status).toBe(403);
  });

  it('o admin muda a fase, com confirmação, e fica na auditoria', async () => {
    const semConfirmar = await escrever('/api/admin/fase', { fase: 'torneio', confirmar: 'terminado' });
    expect(semConfirmar.status).toBe(400);
    expect(await lerFase()).toBe('pre-sorteio');

    const r = await escrever('/api/admin/fase', { fase: 'terminado', confirmar: 'terminado' });
    expect(r.status).toBe(200);
    expect(await lerFase()).toBe('terminado');
    const a = await env.DB.prepare('SELECT email, acao, antes, depois FROM auditoria').all();
    expect(a.results).toEqual([
      { email: 'admin@exemplo.pt', acao: 'fase', antes: '{"fase":"pre-sorteio"}', depois: '{"fase":"terminado"}' },
    ]);
  });
});

describe('Pedidos forjados e validação', () => {
  it('sem Origin, de outra origem ou sem X-Requested-With: 403', async () => {
    const corpo = { fase: 'torneio', confirmar: 'torneio' };
    expect((await escrever('/api/admin/fase', corpo, { origem: null })).status).toBe(403);
    expect((await escrever('/api/admin/fase', corpo, { origem: 'https://site-mau.example' })).status).toBe(403);
    expect((await escrever('/api/admin/fase', corpo, { xrw: null })).status).toBe(403);
    expect((await escrever('/api/admin/fase', corpo, { xrw: 'XMLHttpRequest' })).status).toBe(403);
    expect(await lerFase()).toBe('pre-sorteio');
  });

  it('sem Idempotency-Key (ou inválido): 400', async () => {
    const corpo = { fase: 'torneio', confirmar: 'torneio' };
    expect((await escrever('/api/admin/fase', corpo, { chave: null })).status).toBe(400);
    expect((await escrever('/api/admin/fase', corpo, { chave: 'curta' })).status).toBe(400);
    expect((await escrever('/api/admin/fase', corpo, { chave: "x'; DROP TABLE config; --".padEnd(20, 'x') })).status).toBe(400);
    expect(await lerFase()).toBe('pre-sorteio');
  });

  it('dados fora do esquema: 400', async () => {
    expect((await escrever('/api/admin/fase', { fase: 'grupos', confirmar: 'grupos' })).status).toBe(400);
    expect((await escrever('/api/admin/fase', { fase: 'torneio', confirmar: 'torneio', extra: 1 })).status).toBe(400);
    expect((await escrever('/api/admin/teste/carregar', { equipas: [] })).status).toBe(400);
    expect(await lerFase()).toBe('pre-sorteio');
  });

  it('GET num endereço de escrita: 405', async () => {
    const r = await pedir('/api/admin/fase', { headers: { 'Cf-Access-Jwt-Assertion': await jwt() } });
    expect(r.status).toBe(405);
  });
});

describe('Idempotência', () => {
  it('o mesmo pedido com a mesma Idempotency-Key não duplica', async () => {
    const chave = 'chave-repetida-0123456789';
    const a = await escrever('/api/admin/teste/carregar', {}, { chave });
    const b = await escrever('/api/admin/teste/carregar', {}, { chave });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.headers.get('Idempotent-Replayed')).toBe('true');
    expect(await b.json()).toEqual(await a.json());
    expect(await contar('equipas')).toBe(16);
    expect(await contar('jogadores')).toBe(192);
    expect(await contar('auditoria')).toBe(1);
  });

  it('a mesma chave noutro endereço ou de outro email é outro pedido', async () => {
    await darPerfil('admin2@exemplo.pt', 'admin');
    const chave = 'chave-partilhada-0123456789';
    expect((await escrever('/api/admin/fase', { fase: 'terminado', confirmar: 'terminado' }, { chave })).status).toBe(200);
    const outro = await escrever('/api/admin/fase', { fase: 'torneio', confirmar: 'torneio' }, { chave, email: 'admin2@exemplo.pt' });
    expect(outro.headers.get('Idempotent-Replayed')).toBeNull();
    expect(await lerFase()).toBe('torneio');
    expect(await contar('auditoria')).toBe(2);
  });

  it('pedidos em simultâneo com a mesma chave: só um escreve', async () => {
    const chave = 'chave-simultanea-0123456789';
    const respostas = await Promise.all([1, 2, 3].map(() => escrever('/api/admin/teste/carregar', {}, { chave })));
    expect(respostas.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(1);
    for (const r of respostas) expect([200, 409]).toContain(r.status);
    expect(await contar('equipas')).toBe(16);
    expect(await contar('auditoria')).toBe(1);
  });
});

describe('Público só de leitura', () => {
  it('GET /api/estado: fase e resumo, com cache curta', async () => {
    const r = await pedir('/api/estado');
    expect(r.status).toBe(200);
    expect(r.headers.get('Cache-Control')).toBe('public, max-age=5, stale-while-revalidate=25');
    const corpo = await r.json<{ fase: string; previsualizacao: boolean }>();
    expect(corpo.fase).toBe('pre-sorteio');
    expect(corpo.previsualizacao).toBe(false);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('%s /api/estado: 405 e nada muda', async (metodo) => {
    const r = await pedir('/api/estado', {
      method: metodo,
      headers: { 'Content-Type': 'application/json', Origin: 'https://aradafutsalcup.pt' },
      body: JSON.stringify({ fase: 'torneio' }),
    });
    expect(r.status).toBe(405);
    expect(r.headers.get('Allow')).toBe('GET, HEAD');
    expect(await lerFase()).toBe('pre-sorteio');
    expect(await contar('auditoria')).toBe(0);
  });

  it('o resumo público nunca conta dados de teste', async () => {
    expect((await escrever('/api/admin/teste/carregar', {})).status).toBe(200);
    const r = await pedir('/api/estado', { headers: { 'Cache-Control': 'no-cache' } });
    // (a cache de 5 s pode ter a resposta anterior; ambas têm 0)
    const corpo = await r.json<{ equipas: number; jogos: number }>();
    expect(corpo.equipas).toBe(0);
    expect(corpo.jogos).toBe(0);
  });

  it('o canal do direto recusa mensagens dos clientes', async () => {
    const r = await pedir('/api/aovivo', { headers: { Upgrade: 'websocket' } });
    expect(r.status).toBe(101);
    const ws = r.webSocket!;
    ws.accept();
    const fechou = new Promise<number>((ok) => ws.addEventListener('close', (e) => ok(e.code)));
    ws.send('olá, quero escrever');
    expect(await fechou).toBe(1008);
  });

  it('o direto recusa ligações de outros sites', async () => {
    const r = await pedir('/api/aovivo', { headers: { Upgrade: 'websocket', Origin: 'https://site-mau.example' } });
    expect(r.status).toBe(403);
  });
});

describe('Dados de teste', () => {
  it('não se sai de "Antes do sorteio" com dados de teste carregados', async () => {
    expect((await escrever('/api/admin/teste/carregar', {})).status).toBe(200);
    expect(await contar('jogos')).toBe(32);
    expect(await contar('eventos')).toBeGreaterThan(0);
    const r = await escrever('/api/admin/fase', { fase: 'torneio', confirmar: 'torneio' });
    expect(r.status).toBe(409);
    expect(await lerFase()).toBe('pre-sorteio');

    expect((await escrever('/api/admin/teste/apagar', {})).status).toBe(200);
    for (const t of ['equipas', 'jogadores', 'jogos', 'eventos'] as const) expect(await contar(t)).toBe(0);
    expect((await escrever('/api/admin/fase', { fase: 'torneio', confirmar: 'torneio' })).status).toBe(200);
  });

  it('fora de "Antes do sorteio" e de "Torneio" não se carregam; apagar funciona sempre', async () => {
    expect((await escrever('/api/admin/fase', { fase: 'terminado', confirmar: 'terminado' })).status).toBe(200);
    expect((await escrever('/api/admin/teste/carregar', {})).status).toBe(409);
    expect((await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' })).status).toBe(409);
    expect((await escrever('/api/admin/teste/apagar', {})).status).toBe(200);
    expect(await contar('equipas')).toBe(0);
  });

  it('apagar dados de teste não toca nos reais', async () => {
    await env.DB.prepare("INSERT INTO equipas (nome, sigla, cor) VALUES ('Real FC', 'RF', '#7A1E2C')").run();
    expect((await escrever('/api/admin/teste/carregar', {})).status).toBe(200);
    expect((await escrever('/api/admin/teste/apagar', {})).status).toBe(200);
    expect(await contar('equipas')).toBe(1);
  });
});

describe('Base de dados: só acrescentar', () => {
  it('a auditoria não se altera nem se apaga', async () => {
    expect((await escrever('/api/admin/fase', { fase: 'terminado', confirmar: 'terminado' })).status).toBe(200);
    await expect(env.DB.prepare("UPDATE auditoria SET email = 'outro'").run()).rejects.toThrow(/imutável/);
    await expect(env.DB.prepare('DELETE FROM auditoria').run()).rejects.toThrow(/imutável/);
    expect(await contar('auditoria')).toBe(1);
  });

  it('eventos reais não se alteram nem se apagam; desfazer é um evento de anulação', async () => {
    await env.DB.prepare("INSERT INTO equipas (id, nome, sigla, cor) VALUES (1, 'Real FC', 'RF', '#7A1E2C')").run();
    await env.DB.prepare(
      "INSERT INTO jogos (id, fase, inicio, casa_id) VALUES (1, 'grupos', '2026-12-21T17:30:00Z', 1)",
    ).run();
    await env.DB.prepare(
      "INSERT INTO eventos (id, jogo_id, tipo, equipa_id, criado_em, criado_por) VALUES (1, 1, 'golo', 1, 'x', 'mesa@exemplo.pt')",
    ).run();
    await expect(env.DB.prepare("UPDATE eventos SET tipo = 'autogolo'").run()).rejects.toThrow(/só acrescentar/);
    await expect(env.DB.prepare('DELETE FROM eventos').run()).rejects.toThrow(/só acrescentar/);
    await env.DB.prepare(
      "INSERT INTO eventos (jogo_id, tipo, criado_em, criado_por, anula_id) VALUES (1, 'anulacao', 'x', 'mesa@exemplo.pt', 1)",
    ).run();
    expect(await contar('eventos')).toBe(2);
  });

  it('jogadores não guardam CC, NIF nem telefone', async () => {
    const cols = await env.DB.prepare("SELECT name FROM pragma_table_info('jogadores')").all<{ name: string }>();
    const nomes = cols.results.map((c) => c.name);
    for (const proibido of ['cc', 'nif', 'telefone', 'telemovel']) expect(nomes).not.toContain(proibido);
  });
});

describe('Pré-visualização', () => {
  async function verComo(fase: string | null, email = 'admin@exemplo.pt') {
    return escrever('/api/admin/previsualizacao', { fase }, { email, chave: null });
  }
  const cookieDe = (r: Response) => (r.headers.get('Set-Cookie') ?? '').split(';')[0];

  it('grava um cookie assinado, HttpOnly, Secure e SameSite=Strict', async () => {
    const r = await verComo('torneio');
    expect(r.status).toBe(200);
    const sc = r.headers.get('Set-Cookie')!;
    expect(sc).toMatch(/^__Host-ver-como=/);
    for (const a of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/', 'Max-Age=43200']) expect(sc).toContain(a);
  });

  it('o admin vê a faixa; sem cookie (ou com um cookie falso) a página é a de sempre', async () => {
    const cookie = cookieDe(await verComo('torneio'));
    const normal = await pedir('/');
    const corpoNormal = await normal.text();
    expect(corpoNormal).not.toContain('faixa-previsualizacao');

    const comCookie = await pedir('/', { headers: { Cookie: cookie } });
    const corpo = await comCookie.text();
    expect(corpo).toContain('Pré-visualização · Torneio');
    expect(corpo).toContain('<link rel="stylesheet" href="/api/previsualizacao.css">');
    expect(comCookie.headers.get('Cache-Control')).toBe('private, no-store');
    // Serve a página da fase "torneio" (/v/torneio/), com a CSP dela (a faixa vem de um ficheiro: 'self').
    const versao = await env.ASSETS.fetch(new Request('https://aradafutsalcup.pt/v/torneio/'));
    expect(comCookie.headers.get('Content-Security-Policy')).toBe(versao.headers.get('Content-Security-Policy'));
    expect(comCookie.headers.get('Content-Security-Policy')).not.toContain('unsafe-inline');
    expect(corpo).toContain('/api/torneio');
    expect(corpoNormal).not.toContain('/api/torneio');

    const [nome, valor] = cookie.split('=');
    const [dados] = valor.split('.');
    const falsos = [
      `${nome}=${dados}.assinaturafalsa`,
      `${nome}=${btoa(JSON.stringify({ f: 'torneio', e: 'admin@exemplo.pt', x: 9999999999 })).replace(/=+$/, '')}.${valor.split('.')[1]}`,
    ];
    for (const f of falsos) {
      const r = await pedir('/', { headers: { Cookie: f } });
      expect(await r.text()).toBe(corpoNormal);
    }
  });

  it('se o email deixar de ser admin, a pré-visualização acaba logo', async () => {
    const cookie = cookieDe(await verComo('terminado'));
    await env.DB.prepare("DELETE FROM permissoes WHERE email = 'admin@exemplo.pt'").run();
    const r = await pedir('/', { headers: { Cookie: cookie } });
    expect(await r.text()).not.toContain('faixa-previsualizacao');
  });

  it('só o admin escolhe "ver como"', async () => {
    expect((await verComo('torneio', 'bar@exemplo.pt')).status).toBe(403);
    expect((await escrever('/api/admin/previsualizacao', { fase: 'pre-sorteio' }, { chave: null })).status).toBe(400);
  });

  it('o /api/estado com o cookie não usa a cache partilhada', async () => {
    const cookie = cookieDe(await verComo('torneio'));
    const r = await pedir('/api/estado', { headers: { Cookie: cookie } });
    expect(r.headers.get('Cache-Control')).toBe('private, no-store');
    expect((await r.json<{ fase: string }>()).fase).toBe('torneio');
  });
});

describe('Páginas públicas em "Antes do sorteio"', () => {
  it('o Worker devolve o static asset tal e qual (corpo e cabeçalhos, menos a cache)', async () => {
    for (const caminho of ['/', '/regulamento/', '/privacidade/', '/acessibilidade/', '/nao-existe', '/jogos', '/patrocinar']) {
      const viaWorker = await pedir(caminho, { redirect: 'manual' });
      const direto = await env.ASSETS.fetch(new Request(`https://aradafutsalcup.pt${caminho}`, { redirect: 'manual' }));
      expect(viaWorker.status, caminho).toBe(direto.status);
      const semCache = (h: Headers) => [...h].filter(([k]) => k !== 'cache-control' && k !== 'etag').sort();
      expect(semCache(viaWorker.headers), caminho).toEqual(semCache(direto.headers));
      expect(viaWorker.headers.get('Cache-Control'), caminho).toBe(CACHE_PAGINAS);
      expect(viaWorker.headers.get('ETag'), caminho).toBe(direto.status === 200 ? direto.headers.get('ETag') : null);
      expect(await viaWorker.text(), caminho).toBe(await direto.text());
    }
  });

  it('as versões internas por fase (/v/…) não se abrem diretamente, nem disfarçadas', async () => {
    for (const c of ['/v/torneio/', '/v', '/%76/torneio/', '/%2576/torneio/', '//v/torneio/', '/V/torneio/', '/v%2Ftorneio/']) {
      expect((await pedir(c, { redirect: 'manual' })).status, c).toBe(404);
    }
  });
});

describe('Fases e grupos (19/12)', () => {
  it('já não há fase "sorteio": 400 e a fase não muda', async () => {
    expect((await escrever('/api/admin/fase', { fase: 'sorteio', confirmar: 'sorteio' })).status).toBe(400);
    expect((await escrever('/api/admin/previsualizacao', { fase: 'sorteio' }, { chave: null })).status).toBe(400);
    expect(await lerFase()).toBe('pre-sorteio');
    const t = await env.DB.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'sorteio'").first<{ n: number }>();
    expect(t!.n).toBe(0);
  });

  it('um grupo de 5 equipas com 5 jornadas cabe na base de dados; posições repetidas não', async () => {
    const eq = env.DB.prepare("INSERT INTO equipas (id, nome, sigla, cor, grupo, posicao_grupo) VALUES (?1, ?2, ?3, '#123456', 'A', ?4)");
    await env.DB.batch([1, 2, 3, 4, 5].map((i) => eq.bind(i, `Equipa ${i}`, `E${i}`, i)));
    await env.DB.prepare(
      "INSERT INTO jogos (fase, grupo, jornada, inicio, casa_id, fora_id) VALUES ('grupos', 'A', 5, '2026-12-26T18:00:00Z', 4, 5)",
    ).run();
    await expect(
      env.DB.prepare("INSERT INTO equipas (nome, sigla, cor, grupo, posicao_grupo) VALUES ('X', 'X', '#123456', 'A', 5)").run(),
    ).rejects.toThrow(/UNIQUE/);
    await expect(
      env.DB.prepare("INSERT INTO jogos (fase, grupo, jornada, inicio, casa_id, fora_id) VALUES ('grupos', 'A', 1, 'x', 1, 1)").run(),
    ).rejects.toThrow(/CHECK/);
  });

  it('jogos de teste não usam equipas reais', async () => {
    await env.DB.prepare("INSERT INTO equipas (id, nome, sigla, cor) VALUES (1, 'Real', 'R', '#123456')").run();
    await expect(
      env.DB.prepare("INSERT INTO jogos (fase, inicio, casa_id, teste) VALUES ('grupos', 'x', 1, 1)").run(),
    ).rejects.toThrow(/teste\/real/);
  });
});
