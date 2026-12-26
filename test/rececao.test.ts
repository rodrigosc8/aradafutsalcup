// Receção (check-in) e boletim de jogo (migração 0013): quem pode, limites dos campos, check-in sem
// rede sai uma vez, a ficha é a mesma da mesa, nada da receção vai para o site público, o boletim
// não sai sem sessão e os dados de teste ficam separados.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enviarPedidos, semSessao } from '../src/scripts/fila';
import { esquecerFase } from '../worker/fase';
import { ORIGEM, darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const ADMIN = { email: 'admin@exemplo.pt' };
const MESA = { email: 'mesa@exemplo.pt' };
const BAR = { email: 'bar@exemplo.pt' };
const RECECAO = { email: 'rececao@exemplo.pt' };

interface Contexto {
  jogo: number;
  casa: number;
  fora: number;
  /** 13 jogadores a fingir da equipa da casa (para o limite de 12). */
  j: number[];
  adversario: number;
}
let c: Contexto;

const gravar = (corpo: Record<string, unknown>, quem = RECECAO, o: { chave?: string } = {}) =>
  escrever('/api/admin/rececao/gravar', { jogo_id: c.jogo, equipa_id: c.casa, ...corpo }, { ...quem, ...o });
const checkin = (quem = RECECAO, extra: Record<string, unknown> = {}) => gravar({ checkin: true, ...extra }, quem);
const linha = (id: number, numero: number | null, o: { capitao?: boolean; gr?: boolean } = {}) => ({ id, numero, capitao: !!o.capitao, gr: !!o.gr });
const ficha = (jogadores: unknown[], extra: Record<string, unknown> = {}, quem = RECECAO) =>
  gravar({ jogadores, treinador: null, delegado: null, extras: 0, ...extra }, quem);
const ler = async (caminho: string, quem: { email: string } | null = RECECAO) =>
  pedir(caminho, { headers: quem ? { 'Cf-Access-Jwt-Assertion': await jwt(quem) } : {} });
const linhaRececao = () =>
  env.DB.prepare('SELECT checkin_em, treinador, delegado, extras, teste FROM rececao WHERE jogo_id = ?1 AND equipa_id = ?2')
    .bind(c.jogo, c.casa)
    .first<{ checkin_em: string | null; treinador: string | null; delegado: string | null; extras: number; teste: number }>();
const auditoria = async (acao: string) =>
  (await env.DB.prepare('SELECT antes, depois FROM auditoria WHERE acao = ?1 ORDER BY id').bind(acao).all<{ antes: string | null; depois: string | null }>()).results;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil(ADMIN.email, 'admin');
  await darPerfil(MESA.email, 'mesa');
  await darPerfil(BAR.email, 'bar');
  await darPerfil(RECECAO.email, 'rececao');
  const g = (await env.DB.prepare("SELECT id, casa_id, fora_id FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number; casa_id: number; fora_id: number }>())!;
  await env.DB.batch([
    ...Array.from({ length: 13 }, (_, i) =>
      env.DB.prepare('INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES (?1, ?2, ?3, ?4)').bind(`RX${String(i).padStart(2, '0')}`, g.casa_id, `Jogador Casa ${i + 1}`, 61 + i),
    ),
    env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES ('RY1', ?1, 'Adversário Um', 9)").bind(g.fora_id),
  ]);
  const ids = (await env.DB.prepare("SELECT id FROM jogadores WHERE ref LIKE 'RX%' ORDER BY ref").all<{ id: number }>()).results.map((r) => r.id);
  const adv = (await env.DB.prepare("SELECT id FROM jogadores WHERE ref = 'RY1'").first<{ id: number }>())!.id;
  c = { jogo: g.id, casa: g.casa_id, fora: g.fora_id, j: ids, adversario: adv };
});
afterEach(() => vi.restoreAllMocks());

describe('Receção: perfis', () => {
  it("só 'rececao', 'mesa' e 'admin' fazem check-in; o 'bar' não; sem sessão, 401", async () => {
    expect((await checkin(BAR)).status).toBe(403);
    expect(await linhaRececao()).toBeNull();
    const semSessao = await pedir('/api/admin/rececao/gravar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: ORIGEM, 'X-Requested-With': 'aradafutsalcup-admin', 'Idempotency-Key': 'a'.repeat(32) },
      body: JSON.stringify({ jogo_id: c.jogo, equipa_id: c.casa, checkin: true }),
    });
    expect(semSessao.status).toBe(401);
    expect((await checkin(RECECAO)).status).toBe(201);
    // Mesa e admin também (na outra equipa e noutro jogo).
    expect((await gravar({ checkin: true, equipa_id: c.fora }, MESA)).status).toBe(201);
    const g02 = (await env.DB.prepare("SELECT id, casa_id FROM jogos WHERE ref = 'G02' AND teste = 0").first<{ id: number; casa_id: number }>())!;
    expect((await escrever('/api/admin/rececao/gravar', { jogo_id: g02.id, equipa_id: g02.casa_id, checkin: true }, ADMIN)).status).toBe(201);
    // Ler a receção: o bar não.
    expect((await ler('/api/admin/rececao', BAR)).status).toBe(403);
    for (const quem of [RECECAO, MESA, ADMIN]) {
      const r = await ler(`/api/admin/rececao?jogo=${c.jogo}`, quem);
      expect(r.status).toBe(200);
      expect(r.headers.get('Cache-Control')).toBe('private, no-store');
    }
    // A receção não mexe no resto do admin.
    expect((await escrever('/api/admin/eventos', { jogo_id: c.jogo, tipo: 'golo-sem-marcador', equipa_id: c.casa, jogador_id: null, minuto: 1 }, RECECAO)).status).toBe(403);
    expect((await ler('/api/admin/painel', RECECAO)).status).toBe(403);
    expect((await escrever('/api/admin/cervejas', { equipa_id: c.casa, quantidade: 1 }, RECECAO)).status).toBe(403);
  });

  it('o check-in fica com a primeira hora; repetir não muda nem regista outra vez', async () => {
    const r = await checkin(RECECAO, { quando: Date.now() - 60_000 });
    expect(r.status).toBe(201);
    const primeira = (await linhaRececao())!.checkin_em;
    expect(Date.parse(primeira!)).toBeLessThan(Date.now() - 50_000);
    const outra = await checkin(MESA);
    expect(outra.status).toBe(200);
    expect(await outra.json()).toMatchObject({ checkin: primeira, repetido: true });
    expect((await linhaRececao())!.checkin_em).toBe(primeira);
    expect(await auditoria('rececao/checkin')).toHaveLength(1);
    // Hora do futuro ou de há muito tempo: fica a do servidor.
    await env.DB.prepare('DELETE FROM rececao').run();
    await checkin(RECECAO, { quando: Date.now() + 3_600_000 });
    expect(Math.abs(Date.parse((await linhaRececao())!.checkin_em!) - Date.now())).toBeLessThan(5_000);
  });
});

describe('Receção: ficha, treinador, delegado e pessoas extra', () => {
  it('guarda a ficha (a mesma da mesa) com C e GR; o resto só no admin', async () => {
    const r = await ficha([linha(c.j[0], 10, { capitao: true }), linha(c.j[1], 1, { gr: true }), linha(c.j[2], null)], {
      treinador: '  José   Treinador ',
      delegado: 'Delegada Silva',
      extras: 3,
    });
    expect(r.status).toBe(201);
    expect(await linhaRececao()).toMatchObject({ treinador: 'José Treinador', delegado: 'Delegada Silva', extras: 3, checkin_em: null });
    const d = (await (await ler(`/api/admin/rececao?jogo=${c.jogo}`)).json()) as { fichas: unknown[] };
    expect(d.fichas).toEqual([
      { equipa: c.casa, jogador: c.j[1], numero: 1, suspensoConfirmado: false, capitao: false, gr: true },
      { equipa: c.casa, jogador: c.j[0], numero: 10, suspensoConfirmado: false, capitao: true, gr: false },
      { equipa: c.casa, jogador: c.j[2], numero: null, suspensoConfirmado: false, capitao: false, gr: false },
    ]);
    // A mesa vê a mesma ficha (e só a hora do check-in, sem nomes).
    const mesa = (await (await ler(`/api/admin/mesa?jogo=${c.jogo}`, MESA)).json()) as { fichas: { jogador: number }[]; checkin: unknown[] };
    expect(mesa.fichas.map((f) => f.jogador)).toEqual([c.j[1], c.j[0], c.j[2]]);
    expect(mesa.checkin).toEqual([{ equipa: c.casa, checkin: null }]);
    expect(JSON.stringify(mesa)).not.toContain('Treinador');
    // Na mesa, "Guardar ficha" mantém C e GR de quem continua.
    expect((await escrever('/api/admin/ficha', { jogo_id: c.jogo, equipa_id: c.casa, jogadores: [{ id: c.j[0], numero: 10 }, { id: c.j[1], numero: 12 }] }, MESA)).status).toBe(201);
    const depois = (await (await ler(`/api/admin/rececao?jogo=${c.jogo}`)).json()) as { fichas: { jogador: number; capitao: boolean; gr: boolean; numero: number }[] };
    expect(depois.fichas.map((f) => [f.jogador, f.numero, f.capitao, f.gr])).toEqual([
      [c.j[0], 10, true, false],
      [c.j[1], 12, false, true],
    ]);
    // Auditoria: ids, números, papéis e se há treinador/delegado; nunca os nomes.
    const [a] = await auditoria('rececao/guardar');
    expect(JSON.parse(a.depois!)).toEqual({
      jogo_id: c.jogo,
      equipa_id: c.casa,
      jogadores: [{ id: c.j[0], numero: 10, capitao: true }, { id: c.j[1], numero: 1, gr: true }, { id: c.j[2], numero: null }],
      treinador: true,
      delegado: true,
      extras: 3,
    });
    expect(a.depois).not.toMatch(/José|Delegada|Jogador/);
  });

  it('limites dos campos: 12 jogadores, 80 caracteres, 0 a 20 pessoas extra, um capitão, números diferentes', async () => {
    const doze = c.j.slice(0, 12).map((id, i) => linha(id, i + 1));
    expect((await ficha(doze)).status).toBe(201);
    const treze = c.j.map((id, i) => linha(id, i + 1));
    const r13 = await ficha(treze);
    expect(r13.status).toBe(400);
    expect(((await r13.json()) as { erro: string }).erro).toMatch(/12 jogadores/);
    expect((await ficha([])).status).toBe(400);

    // O c.j[0] já tem o 1 (da ficha de 12): sem tirar números a ninguém.
    const um = [linha(c.j[0], 1)];
    expect((await ficha(um, { treinador: 'a'.repeat(80) })).status).toBe(201);
    expect((await ficha(um, { treinador: 'a'.repeat(81) })).status).toBe(400);
    expect((await ficha(um, { delegado: 'b'.repeat(81) })).status).toBe(400);
    expect((await ficha(um, { delegado: 'Nome\u0000Estranho' })).status).toBe(400);
    expect((await ficha(um, { treinador: '<script>' })).status).toBe(400);
    // Só espaços: fica sem nome.
    expect((await ficha(um, { treinador: '   ' })).status).toBe(201);
    expect((await linhaRececao())!.treinador).toBeNull();

    expect((await ficha(um, { extras: 20 })).status).toBe(201);
    for (const extras of [21, -1, 1.5]) expect((await ficha(um, { extras })).status, String(extras)).toBe(400);

    expect((await ficha([linha(c.j[0], 7, { capitao: true }), linha(c.j[1], 8, { capitao: true })])).status).toBe(400);
    expect((await ficha([linha(c.j[0], 7), linha(c.j[1], 7)])).status).toBe(400);
    expect((await ficha([linha(c.j[0], 100)])).status).toBe(400);
    expect((await ficha([linha(c.adversario, 9)])).status).toBe(400);
    expect((await ficha([linha(c.j[0], 7), linha(c.j[0], 8)])).status).toBe(400);
    // Campos a mais ou em falta: recusado.
    expect((await gravar({ jogadores: um, treinador: null, delegado: null, extras: 0, cc: '123' })).status).toBe(400);
    expect((await gravar({ jogadores: um, treinador: null, extras: 0 })).status).toBe(400);
  });

  it('com o jogo terminado, só o administrador muda', async () => {
    await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(c.jogo).run();
    expect((await checkin(RECECAO)).status).toBe(409);
    expect((await ficha([linha(c.j[0], 7)], {}, MESA)).status).toBe(409);
    expect((await ficha([linha(c.j[0], 7)], {}, ADMIN)).status).toBe(201);
  });

  it('nada da receção vai para o site público', async () => {
    await checkin(RECECAO);
    await ficha([linha(c.j[0], 10, { capitao: true })], { treinador: 'Treinador Privado', delegado: 'Delegado Privado', extras: 4 });
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    for (const caminho of ['/api/jogo/g01', '/api/torneio', '/jogos/g01']) {
      const r = await pedir(caminho);
      expect(r.status, caminho).toBe(200);
      const t = await r.text();
      expect(t, caminho).not.toMatch(/Privado|checkin|treinador|delegado|extras|capitao/i);
    }
    // A ficha pública continua só com o número.
    const j = (await (await pedir('/api/jogo/g01?c=2')).json()) as { fichas: unknown[] };
    expect(j.fichas).toEqual([{ equipa: c.casa, jogador: c.j[0], numero: 10 }]);
  });
});

describe('Receção sem rede', () => {
  it('check-in sem rede: fica na fila e sai uma só vez (também quando a resposta se perde)', async () => {
    let rede = false;
    let perderResposta = false;
    let pedidos = 0;
    const fazer = async (caminho: string, init: RequestInit) => {
      pedidos++;
      if (!rede) throw new TypeError('Failed to fetch');
      const h = new Headers(init.headers);
      h.set('Origin', ORIGEM);
      h.set('Cf-Access-Jwt-Assertion', await jwt(RECECAO));
      const r = await pedir(caminho, { ...init, headers: h });
      if (perderResposta) {
        perderResposta = false;
        throw new TypeError('Failed to fetch');
      }
      return r;
    };
    const quando = Date.now() - 120_000;
    const fila = [{ id: 'c'.repeat(32), corpo: { jogo_id: c.jogo, equipa_id: c.casa, checkin: true, quando } }];
    const enviar = () => enviarPedidos(fila, { caminho: () => '/api/admin/rececao/gravar', saiu: () => {}, recusado: () => {}, pedir: fazer, semSessao });

    expect(await enviar()).toEqual({ motivo: 'sem-rede' });
    expect(await enviar()).toEqual({ motivo: 'sem-rede' });
    expect(fila).toHaveLength(1);
    expect(await linhaRececao()).toBeNull();

    // A rede volta, o servidor grava, mas a resposta perde-se: fica na fila e volta a sair.
    rede = true;
    perderResposta = true;
    expect(await enviar()).toEqual({ motivo: 'sem-rede' });
    expect(fila).toHaveLength(1);
    expect(await enviar()).toEqual({ motivo: 'vazia' });
    expect(fila).toHaveLength(0);
    expect(pedidos).toBe(4);
    // Uma linha, uma entrada na auditoria, com a hora do aparelho.
    expect((await env.DB.prepare('SELECT count(*) AS n FROM rececao').first<{ n: number }>())!.n).toBe(1);
    expect(await auditoria('rececao/checkin')).toHaveLength(1);
    expect((await linhaRececao())!.checkin_em).toBe(new Date(quando).toISOString());
  });
});

describe('Boletim de jogo', () => {
  it('não sai sem sessão; o bar não; receção, mesa e admin sim, sempre no-store', async () => {
    for (const caminho of ['/api/admin/boletim?ref=g01', '/admin/boletim/g01']) {
      const r = await ler(caminho, null);
      expect(r.status, caminho).toBe(401);
      expect(await r.text()).not.toContain('G01');
    }
    expect((await ler('/api/admin/boletim?ref=g01', BAR)).status).toBe(403);
    for (const quem of [RECECAO, MESA, ADMIN]) {
      const r = await ler('/api/admin/boletim?ref=g01', quem);
      expect(r.status).toBe(200);
      expect(r.headers.get('Cache-Control')).toBe('private, no-store');
    }
    const pagina = await ler('/admin/boletim/g01');
    expect(pagina.status).toBe(200);
    expect(pagina.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await pagina.text()).toContain('Boletim de jogo');
    expect((await ler('/api/admin/boletim?ref=g99')).status).toBe(404);
    expect((await ler('/api/admin/boletim?ref=../x')).status).toBe(404);
  });

  it('pré-jogo com os dados da receção; final com o que a mesa registou; nunca números de documentos', async () => {
    await checkin(RECECAO);
    await ficha([linha(c.j[0], 10, { capitao: true }), linha(c.j[1], 1, { gr: true })], { treinador: 'Treinador X', delegado: null, extras: 2 });
    let d = (await (await ler('/api/admin/boletim?ref=g01')).json()) as Record<string, any>;
    expect(d.jogo).toMatchObject({ ref: 'G01', fase: 'grupos', estado: 'agendado' });
    expect(d.regras).toEqual({ partes: 15, tempo: expect.stringContaining('último minuto'), timeOuts: 'jogo', desempate: null });
    expect(d.casa.comFicha).toBe(true);
    expect(d.casa.jogadores).toEqual([
      { id: c.j[1], nome: 'Jogador Casa 2', numero: 1, capitao: false, gr: true },
      { id: c.j[0], nome: 'Jogador Casa 1', numero: 10, capitao: true, gr: false },
    ]);
    expect(d.casa.rececao).toMatchObject({ treinador: 'Treinador X', delegado: null, extras: 2 });
    expect(d.casa.rececao.checkin).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // Sem ficha: o plantel.
    expect(d.fora.comFicha).toBe(false);
    expect(d.fora.jogadores.map((p: { id: number }) => p.id)).toEqual([c.adversario]);

    // A mesa joga: golo na 1.ª parte, cartão e golo na 2.ª.
    const rel = (acao: string) => escrever('/api/admin/relogio', { jogo_id: c.jogo, acao }, MESA);
    const ev = (tipo: string, equipa: number, jogador: number | null, minuto: number) =>
      escrever('/api/admin/eventos', { jogo_id: c.jogo, tipo, equipa_id: equipa, jogador_id: jogador, minuto }, MESA);
    expect((await rel('comecar')).status).toBe(200);
    expect((await ev('golo', c.casa, c.j[0], 5)).status).toBe(201);
    expect((await rel('intervalo')).status).toBe(200);
    expect((await rel('segunda')).status).toBe(200);
    expect((await ev('amarelo', c.fora, c.adversario, 18)).status).toBe(201);
    expect((await ev('golo', c.fora, c.adversario, 22)).status).toBe(201);
    expect((await rel('terminar')).status).toBe(200);
    d = (await (await ler('/api/admin/boletim?ref=g01')).json()) as Record<string, any>;
    expect(d.jogo.estado).toBe('terminado');
    expect(d.eventos).toEqual([
      { id: expect.any(Number), tipo: 'golo', equipa: c.casa, jogador: c.j[0], minuto: 5, periodo: 'primeira', segundoAmarelo: false, lado: 'casa' },
      { id: expect.any(Number), tipo: 'amarelo', equipa: c.fora, jogador: c.adversario, minuto: 18, periodo: 'segunda', segundoAmarelo: false, lado: 'fora' },
      { id: expect.any(Number), tipo: 'golo', equipa: c.fora, jogador: c.adversario, minuto: 22, periodo: 'segunda', segundoAmarelo: false, lado: 'fora' },
    ]);
    // Nunca há números de documentos (nem campos que os pudessem ter).
    expect(JSON.stringify(d)).not.toMatch(/\bcc\b|cart[aã]o de cidad|documento|nif|telefone|responsavel/i);
  });

  it('o desempate e os time-outs vêm da fase: prolongamento na final e no 3.º/4.º lugar', async () => {
    await env.DB.batch([
      env.DB.prepare("INSERT INTO jogos (ref, fase, inicio, casa_id, fora_id) VALUES ('Q1', 'quartos', '2026-12-26T19:00:00Z', ?1, ?2)").bind(c.casa, c.fora),
      env.DB.prepare("INSERT INTO jogos (ref, fase, inicio, casa_id, fora_id) VALUES ('T', 'terceiro', '2026-12-27', ?1, ?2)").bind(c.casa, c.fora),
      env.DB.prepare("INSERT INTO jogos (ref, fase, inicio, casa_id, fora_id) VALUES ('F', 'final', '2026-12-27', ?1, ?2)").bind(c.casa, c.fora),
    ]);
    const regras = async (ref: string) => ((await (await ler(`/api/admin/boletim?ref=${ref}`)).json()) as { regras: Record<string, unknown> }).regras;
    expect(await regras('q1')).toMatchObject({ partes: 20, timeOuts: 'jogo', desempate: 'penaltis' });
    expect(await regras('3-lugar')).toMatchObject({ partes: 20, timeOuts: 'parte', desempate: 'prolongamento' });
    expect(await regras('final')).toMatchObject({ partes: 20, timeOuts: 'parte', desempate: 'prolongamento' });
  });
});

describe('Receção: dados de teste separados', () => {
  it('o jogo a fingir guarda receção de teste, que se apaga com o resto; real e teste não se misturam', async () => {
    expect((await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' }, ADMIN)).status).toBe(200);
    const t = (await env.DB.prepare("SELECT id, casa_id FROM jogos WHERE teste = 1").first<{ id: number; casa_id: number }>())!;
    expect((await escrever('/api/admin/rececao/gravar', { jogo_id: t.id, equipa_id: t.casa_id, checkin: true }, RECECAO)).status).toBe(201);
    expect((await checkin(RECECAO)).status).toBe(201);
    const linhas = (await env.DB.prepare('SELECT jogo_id, teste FROM rececao ORDER BY teste').all<{ jogo_id: number; teste: number }>()).results;
    expect(linhas).toEqual([
      { jogo_id: c.jogo, teste: 0 },
      { jogo_id: t.id, teste: 1 },
    ]);
    // A lista mostra o jogo a fingir, marcado.
    const lista = (await (await ler('/api/admin/rececao')).json()) as { jogos: { id: number; teste: number; casaCheckin: string | null }[] };
    expect(lista.jogos.find((j) => j.id === t.id)).toMatchObject({ teste: 1, casaCheckin: expect.any(String) });
    // Uma linha real num jogo de teste é recusada pela base de dados.
    await expect(
      env.DB.prepare("INSERT INTO rececao (jogo_id, equipa_id, atualizado_em, atualizado_por, teste) VALUES (?1, ?2, 'x', 'x', 0)").bind(t.id, t.casa_id).run(),
    ).rejects.toThrow(/teste\/real/);
    const painel = (await (await ler('/api/admin/painel', ADMIN)).json()) as { teste: { rececao: number } };
    expect(painel.teste.rececao).toBe(1);
    expect((await escrever('/api/admin/teste/apagar', {}, ADMIN)).status).toBe(200);
    expect((await env.DB.prepare('SELECT jogo_id, teste FROM rececao').all()).results).toEqual([{ jogo_id: c.jogo, teste: 0 }]);
  });
});

describe('Receção: jogos do dia', () => {
  it('por omissão, o dia de hoje ou o próximo com jogos; ?dia escolhe outro', async () => {
    const dias = ((await (await ler('/api/admin/rececao')).json()) as { dias: string[] }).dias;
    expect(dias.slice(0, 3)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23']);
    const um = (await (await ler('/api/admin/rececao?dia=2026-12-22')).json()) as { dia: string; jogos: { inicio: string }[] };
    expect(um.dia).toBe('2026-12-22');
    expect(um.jogos.length).toBeGreaterThan(0);
    expect(um.jogos.every((j) => j.inicio.startsWith('2026-12-22'))).toBe(true);
    // Dia sem jogos ou inválido: volta ao de omissão.
    expect(((await (await ler('/api/admin/rececao?dia=2026-12-24')).json()) as { dia: string }).dia).not.toBe('2026-12-24');
    expect((await ler('/api/admin/rececao?dia=xx')).status).toBe(200);
    expect((await ler('/api/admin/rececao?jogo=abc')).status).toBe(400);
  });
});

describe('Receção: o número da ficha passa a ser o do plantel', () => {
  // Aqui o c.j[i] tem o n.º i + 1 no plantel (na preparação geral têm 61 e seguintes, para não chocarem).
  beforeEach(async () => {
    await env.DB.batch(c.j.map((id, i) => env.DB.prepare('UPDATE jogadores SET numero = ?1 WHERE id = ?2').bind(i + 1, id)));
  });
  const plantel = async () =>
    Object.fromEntries(
      (await env.DB.prepare('SELECT id, numero FROM jogadores WHERE equipa_id = ?1').bind(c.casa).all<{ id: number; numero: number | null }>()).results.map((r) => [r.id, r.numero]),
    );

  it('número novo ou mudado fica no plantel (jogos seguintes e site), com registo no histórico', async () => {
    // Antes: c.j[i] tem o n.º i + 1. O c.j[3] ainda não tem número no plantel (primeiro número).
    await env.DB.prepare('UPDATE jogadores SET numero = NULL WHERE id = ?1').bind(c.j[3]).run();
    // O 10 é do c.j[9] no plantel (fora desta ficha): só com "Continuar" (confirmar_numeros).
    const r = await ficha([linha(c.j[0], 10, { capitao: true }), linha(c.j[1], 2), linha(c.j[2], null), linha(c.j[3], 44)], { confirmar_numeros: [c.j[9]] });
    expect(r.status).toBe(201);
    const p = await plantel();
    expect(p[c.j[0]]).toBe(10); // mudou (era 1)
    expect(p[c.j[1]]).toBe(2); // igual
    expect(p[c.j[2]]).toBe(3); // sem número na ficha: fica o do plantel
    expect(p[c.j[3]]).toBe(44); // primeiro número
    expect(p[c.j[9]]).toBeNull(); // tinha o 10 e não está nesta ficha: fica sem número até ao seu check-in
    // O adversário não muda.
    expect((await env.DB.prepare('SELECT numero FROM jogadores WHERE id = ?1').bind(c.adversario).first<{ numero: number }>())!.numero).toBe(9);
    // Histórico: uma linha "jogadores/numero", só com ids e números (nunca nomes).
    const h = await auditoria('jogadores/numero');
    expect(h).toHaveLength(1);
    const antes = JSON.parse(h[0].antes!) as { numeros: { id: number; numero: number | null }[] };
    const depois = JSON.parse(h[0].depois!) as { numeros: { id: number; numero: number | null }[] };
    expect(depois).toMatchObject({ jogo_id: c.jogo, equipa_id: c.casa });
    expect(antes.numeros).toEqual([
      { id: c.j[0], numero: 1 },
      { id: c.j[3], numero: null },
      { id: c.j[9], numero: 10 },
    ]);
    expect(depois.numeros).toEqual([
      { id: c.j[0], numero: 10 },
      { id: c.j[3], numero: 44 },
      { id: c.j[9], numero: null },
    ]);
    expect(`${h[0].antes}${h[0].depois}`).not.toMatch(/Jogador|Casa/);
    // Aparece no site (plantel público) e na mesa.
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    esquecerFase();
    const pub = (await (await pedir(`/api/torneio?n=${Date.now()}`)).json()) as { jogadores: { id: number; numero: number | null }[] };
    expect(pub.jogadores.find((j) => j.id === c.j[0])?.numero).toBe(10);
    expect(pub.jogadores.find((j) => j.id === c.j[9])?.numero).toBeNull();
    const mesa = (await (await ler(`/api/admin/mesa?jogo=${c.jogo}`, MESA)).json()) as { jogadores: { id: number; numero: number | null }[] };
    expect(mesa.jogadores.find((j) => j.id === c.j[3])?.numero).toBe(44);
    // Guardar outra vez com os mesmos números: nada muda no plantel nem no histórico dos números.
    expect((await ficha([linha(c.j[0], 10, { capitao: true }), linha(c.j[1], 2), linha(c.j[2], null), linha(c.j[3], 44)])).status).toBe(201);
    expect(await auditoria('jogadores/numero')).toHaveLength(1);
  });

  it('número que já é de outro jogador no plantel: sem "Continuar", 409 e nada muda; com "Continuar", ele fica sem número', async () => {
    const antes = await plantel();
    // c.j[0] passa a usar o 5, que é do c.j[4] (fora da ficha). Sem confirmação: recusado.
    const sem = await ficha([linha(c.j[0], 5), linha(c.j[1], 2)]);
    expect(sem.status).toBe(409);
    const corpo = await sem.json<{ erro: string; conflitos: { id: number; numero: number }[] }>();
    expect(corpo.conflitos).toEqual([{ id: c.j[4], numero: 5 }]);
    expect(corpo.erro).toMatch(/n\.º 5/);
    expect(await plantel()).toEqual(antes);
    expect((await env.DB.prepare('SELECT count(*) AS n FROM fichas WHERE jogo_id = ?1').bind(c.jogo).first<{ n: number }>())!.n).toBe(0);
    expect(await auditoria('jogadores/numero')).toHaveLength(0);
    expect(await auditoria('rececao/guardar')).toHaveLength(0);
    // Confirmar outro jogador não serve.
    expect((await ficha([linha(c.j[0], 5), linha(c.j[1], 2)], { confirmar_numeros: [c.j[6]] })).status).toBe(409);
    expect(await plantel()).toEqual(antes);
    // "Continuar": guarda, o c.j[4] fica sem número, e fica no histórico.
    const com = await ficha([linha(c.j[0], 5), linha(c.j[1], 2)], { confirmar_numeros: [c.j[4]] });
    expect(com.status).toBe(201);
    const p = await plantel();
    expect(p[c.j[0]]).toBe(5);
    expect(p[c.j[4]]).toBeNull();
    const h = await auditoria('jogadores/numero');
    expect(h).toHaveLength(1);
    expect(JSON.parse(h[0].depois!).numeros).toEqual([
      { id: c.j[0], numero: 5 },
      { id: c.j[4], numero: null },
    ]);
    // Um jogador na ficha sem número, com o mesmo número no plantel, também conta (e também pede confirmação).
    expect((await ficha([linha(c.j[0], 2), linha(c.j[1], null)])).status).toBe(409);
  });

  it('dois jogadores com o mesmo número na mesma ficha: recusado, nada fica gravado', async () => {
    const antes = await plantel();
    const r = await ficha([linha(c.j[0], 7), linha(c.j[1], 7), linha(c.j[2], 8)]);
    expect(r.status).toBe(400);
    expect((await r.json<{ erro: string }>()).erro).toMatch(/7/);
    expect(await plantel()).toEqual(antes);
    expect((await env.DB.prepare('SELECT count(*) AS n FROM fichas WHERE jogo_id = ?1').bind(c.jogo).first<{ n: number }>())!.n).toBe(0);
    expect(await auditoria('jogadores/numero')).toHaveLength(0);
    expect(await auditoria('rececao/guardar')).toHaveLength(0);
    // Pela mesa também não.
    expect((await escrever('/api/admin/ficha', { jogo_id: c.jogo, equipa_id: c.casa, jogadores: [{ id: c.j[0], numero: 5 }, { id: c.j[1], numero: 5 }] }, MESA)).status).toBe(400);
  });
});
