// Mesa do jogo: relógio no servidor, acontecimentos com chave (desfazer sem rede), leitura da mesa,
// direto (WebSocket) e um jogo a fingir de ponta a ponta, só na pré-visualização.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { contar, darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { minutoDe, transicao, type Relogio } from '../worker/relogio';

const MESA = { email: 'mesa@exemplo.pt' };
const BAR = { email: 'bar@exemplo.pt' };
const chave = () => crypto.randomUUID().replaceAll('-', '');

beforeEach(async () => {
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await darPerfil('bar@exemplo.pt', 'bar');
});
afterEach(() => vi.restoreAllMocks());

const ler = async (caminho: string, email = 'mesa@exemplo.pt', init: RequestInit = {}) =>
  pedir(caminho, { ...init, headers: { ...(init.headers as Record<string, string>), 'Cf-Access-Jwt-Assertion': await jwt({ email }) } });

describe('Relógio (transições)', () => {
  const T0 = 1_000_000;
  it('1.ª parte, pausa, intervalo, 2.ª parte e fim: o tempo é contínuo e para nas pausas', () => {
    let r: Relogio | null = null;
    const passo = (acao: Parameters<typeof transicao>[1], t: number) => {
      const x = transicao(r, acao, t, null, false);
      if ('erro' in x) throw new Error(x.erro);
      r = x.relogio;
      return x.estado;
    };
    expect(passo('comecar', T0)).toBe('a-decorrer');
    expect(minutoDe(r, T0 + 5 * 60000 + 30000)).toBe(5);
    passo('pausar', T0 + 6 * 60000);
    expect(minutoDe(r, T0 + 60 * 60000)).toBe(6); // parado: não conta
    passo('retomar', T0 + 10 * 60000);
    expect(passo('intervalo', T0 + 24 * 60000)).toBe('intervalo'); // 6 + 14 = 20 min
    expect(minutoDe(r, T0 + 40 * 60000)).toBe(20);
    expect(passo('segunda', T0 + 30 * 60000)).toBe('a-decorrer');
    expect(minutoDe(r, T0 + 31 * 60000)).toBe(21);
    expect(passo('terminar', T0 + 50 * 60000)).toBe('terminado');
    expect(minutoDe(r, T0 + 99 * 60000)).toBe(40);
  });
  it('recusa o que não faz sentido', () => {
    expect(transicao(null, 'pausar', T0, null, false)).toHaveProperty('erro');
    const a = transicao(null, 'comecar', T0, null, false) as { relogio: Relogio };
    expect(transicao(a.relogio, 'comecar', T0, null, false)).toHaveProperty('erro');
    expect(transicao(a.relogio, 'segunda', T0, null, false)).toHaveProperty('erro');
    const fim = transicao(a.relogio, 'terminar', T0, null, false) as { relogio: Relogio };
    expect(transicao(fim.relogio, 'reabrir', T0, null, false)).toHaveProperty('erro'); // mesa
    expect(transicao(fim.relogio, 'reabrir', T0, null, true)).not.toHaveProperty('erro'); // admin
  });
  it('prolongamento e penáltis só nas eliminatórias, conforme o modo de desempate', () => {
    let r = (transicao(null, 'comecar', T0, 'prolongamento', false) as { relogio: Relogio }).relogio;
    expect(transicao(r, 'penaltis', T0, null, false)).toHaveProperty('erro');
    r = (transicao(r, 'intervalo', T0, 'prolongamento', false) as { relogio: Relogio }).relogio;
    r = (transicao(r, 'segunda', T0, 'prolongamento', false) as { relogio: Relogio }).relogio;
    expect(transicao(r, 'prolongamento', T0, null, false)).toHaveProperty('erro');
    // Quartos, meias (e 3.º lugar por omissão): direto a penáltis, sem prolongamento.
    expect(transicao(r, 'prolongamento', T0, 'penaltis', false)).toHaveProperty('erro');
    expect((transicao(r, 'penaltis', T0, 'penaltis', false) as { relogio: Relogio }).relogio.periodo).toBe('penaltis');
    // Final: penáltis só depois do prolongamento.
    expect(transicao(r, 'penaltis', T0, 'prolongamento', false)).toHaveProperty('erro');
    r = (transicao(r, 'prolongamento', T0 + 60000, 'prolongamento', false) as { relogio: Relogio }).relogio;
    expect((transicao(r, 'penaltis', T0 + 120000, 'prolongamento', false) as { relogio: Relogio }).relogio.periodo).toBe('penaltis');
  });
});

describe('Perfis da mesa', () => {
  it('o bar não lê a mesa nem mexe no relógio; sem sessão: 401', async () => {
    expect((await ler('/api/admin/mesa', 'bar@exemplo.pt')).status).toBe(403);
    expect((await escrever('/api/admin/relogio', { jogo_id: 1, acao: 'comecar' }, BAR)).status).toBe(403);
    expect((await pedir('/api/admin/mesa')).status).toBe(401);
  });
  it('a mesa não carrega dados de teste (só o administrador)', async () => {
    expect((await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' }, MESA)).status).toBe(403);
    expect(await contar('jogos')).toBe(0);
  });
});

describe('Jogo a fingir, de ponta a ponta (só na pré-visualização)', () => {
  it('mesa → direto → site em pré-visualização → classificação; no fim, 0 acontecimentos', async () => {
    // 1. O administrador carrega o jogo a fingir (só em "Antes do sorteio").
    const c = await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' });
    expect(c.status).toBe(200);
    expect(await contar('equipas')).toBe(2);
    expect(await contar('jogadores')).toBe(12);

    // 2. A mesa vê o jogo (marcado como teste) e abre-o.
    const lista = (await (await ler('/api/admin/mesa')).json()) as { jogos: { id: number; ref: string; teste: number }[] };
    const jogo = lista.jogos.find((j) => j.ref === 'T01')!;
    expect(jogo.teste).toBe(1);
    const abrir = async () =>
      (await (await ler(`/api/admin/mesa?jogo=${jogo.id}`)).json()) as {
        jogo: { estado: string; relogio: Relogio | null; casa: number; fora: number };
        jogadores: { id: number; equipa: number; numero: number }[];
        eventos: { chave: string | null; tipo: string; anulado: boolean }[];
      };
    let m = await abrir();
    const casa = m.jogo.casa;
    const fora = m.jogo.fora;
    const jogadorDe = (e: number, n: number) => m.jogadores.find((j) => j.equipa === e && j.numero === n)!.id;

    // 3. Um telemóvel do público ligado ao direto.
    const ws = (await pedir('/api/aovivo', { headers: { Upgrade: 'websocket' } })).webSocket!;
    ws.accept();
    const mensagens: { tipo: string; v?: number }[] = [];
    ws.addEventListener('message', (e) => mensagens.push(JSON.parse(e.data as string)));
    const esperarAviso = async (n: number) => {
      for (let i = 0; i < 50 && mensagens.filter((x) => x.tipo === 'mudou').length < n; i++) await new Promise((r) => setTimeout(r, 20));
      return mensagens.filter((x) => x.tipo === 'mudou').length;
    };

    // 4. Começar; golo da casa; golo de fora; amarelo; um golo por engano desfeito pela chave.
    expect((await escrever('/api/admin/relogio', { jogo_id: jogo.id, acao: 'comecar' }, MESA)).status).toBe(200);
    expect(await esperarAviso(1)).toBeGreaterThanOrEqual(1);
    const g1 = chave();
    expect((await escrever('/api/admin/eventos', { chave: g1, jogo_id: jogo.id, tipo: 'golo', equipa_id: casa, jogador_id: jogadorDe(casa, 1), minuto: 3 }, { ...MESA, chave: g1 })).status).toBe(201);
    // O telemóvel perdeu a resposta e volta a enviar com outra chave de pedido: não grava duas vezes.
    const rep = await escrever('/api/admin/eventos', { chave: g1, jogo_id: jogo.id, tipo: 'golo', equipa_id: casa, jogador_id: jogadorDe(casa, 1), minuto: 3 }, MESA);
    expect(rep.status).toBe(200);
    expect(await rep.json()).toMatchObject({ repetido: true });
    expect((await escrever('/api/admin/eventos', { chave: chave(), jogo_id: jogo.id, tipo: 'golo', equipa_id: fora, jogador_id: jogadorDe(fora, 2), minuto: 8 }, MESA)).status).toBe(201);
    expect((await escrever('/api/admin/eventos', { chave: chave(), jogo_id: jogo.id, tipo: 'amarelo', equipa_id: fora, jogador_id: jogadorDe(fora, 4), minuto: 9 }, MESA)).status).toBe(201);
    const engano = chave();
    expect((await escrever('/api/admin/eventos', { chave: engano, jogo_id: jogo.id, tipo: 'golo-sem-marcador', equipa_id: fora, jogador_id: null, minuto: 10 }, MESA)).status).toBe(201);
    expect((await escrever('/api/admin/eventos', { anula_chave: engano }, MESA)).status).toBe(201);
    // Penáltis na fase de grupos: recusados.
    expect((await escrever('/api/admin/eventos', { chave: chave(), jogo_id: jogo.id, tipo: 'penalti-marcado', equipa_id: casa, jogador_id: null, minuto: null }, MESA)).status).toBe(400);
    expect(await esperarAviso(6)).toBeGreaterThanOrEqual(6);
    m = await abrir();
    expect(m.eventos.filter((e) => !e.anulado).map((e) => e.tipo)).toEqual(['golo', 'golo', 'amarelo']);

    // 5. O público (sem cookie) não vê nada: o site está em "Antes do sorteio".
    const v = mensagens.at(-1)!.v!;
    const publico = (await (await pedir(`/api/torneio?v=${v}`)).json()) as Record<string, unknown>;
    expect(publico).not.toHaveProperty('jogos');

    // 6. Em pré-visualização ("ver como" torneio): o jogo a decorrer, 1–1, com o relógio.
    const cookie = ((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, { chave: null })).headers.get('Set-Cookie') ?? '').split(';')[0];
    const ver = async () =>
      (await (await pedir(`/api/torneio?v=${Date.now()}`, { headers: { Cookie: cookie } })).json()) as {
        jogos: { ref: string; estado: string; golos: [number, number] | null; relogio: Relogio | null }[];
        grupos: { grupo: string; linhas: { equipa: number; pontos: number; jogos: number }[] }[];
      };
    let p = await ver();
    let t = p.jogos.find((j) => j.ref === 'T01')!;
    expect(t).toMatchObject({ estado: 'a-decorrer', golos: [1, 1] });
    expect(t.relogio).toMatchObject({ periodo: 'primeira' });
    expect(t.relogio!.desde).toBeTypeOf('number');

    // 7. Intervalo, 2.ª parte, golo da vitória, terminar.
    for (const acao of ['intervalo', 'segunda']) expect((await escrever('/api/admin/relogio', { jogo_id: jogo.id, acao }, MESA)).status).toBe(200);
    expect((await escrever('/api/admin/eventos', { chave: chave(), jogo_id: jogo.id, tipo: 'autogolo', equipa_id: fora, jogador_id: jogadorDe(fora, 3), minuto: 31 }, MESA)).status).toBe(201);
    expect((await escrever('/api/admin/relogio', { jogo_id: jogo.id, acao: 'terminar' }, MESA)).status).toBe(200);
    // Depois de terminado, a mesa já não regista nem desfaz (pede ao administrador).
    expect((await escrever('/api/admin/eventos', { chave: chave(), jogo_id: jogo.id, tipo: 'golo', equipa_id: casa, jogador_id: null, minuto: 40 }, MESA)).status).toBe(409);
    expect((await escrever('/api/admin/eventos', { anula_chave: g1 }, MESA)).status).toBe(409);

    p = await ver();
    t = p.jogos.find((j) => j.ref === 'T01')!;
    expect(t).toMatchObject({ estado: 'terminado', golos: [2, 1] });
    expect(t.relogio).toMatchObject({ periodo: 'fim', desde: null });
    const h = p.grupos.find((g) => g.grupo === 'H')!;
    expect(h.linhas[0]).toMatchObject({ equipa: casa, pontos: 3, jogos: 1 });
    expect(h.linhas[1]).toMatchObject({ equipa: fora, pontos: 0, jogos: 1 });
    ws.close();

    // 8. Apagar os dados de teste: 0 acontecimentos (e nada de teste) na base de dados.
    expect((await escrever('/api/admin/teste/apagar', {})).status).toBe(200);
    for (const tabela of ['eventos', 'jogos', 'jogadores', 'equipas'] as const) expect(await contar(tabela)).toBe(0);
  });
});
