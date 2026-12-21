// Mesa: relógio ao segundo e "Acertar tempo". O tempo da parte (mm:ss) vive no servidor; acertar
// fica no registo de alterações, funciona com a fila (hora do telemóvel e Idempotency-Key) e tem
// limites (00:00 a 15:00 / 20:00; 5:00 no prolongamento). O site público continua só com o minuto.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { avisoTolerancia, duracaoParte, minutoMostrado, mmss, tempoDaParte, transicao, type Acerto, type Relogio } from '../worker/relogio';
import { darPerfil, escrever, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const MIN = 60_000;
const T0 = 1_000_000_000;
const MESA = { email: 'mesa@exemplo.pt' };

/** Aplica uma transição e falha se for recusada. */
function passo(r: Relogio | null, acao: Parameters<typeof transicao>[1], t: number, acerto?: Acerto, desempate: 'prolongamento' | null = null) {
  const x = transicao(r, acao, t, desempate, false, acerto);
  if ('erro' in x) throw new Error(x.erro);
  return x.relogio;
}
const acertoDe = (r: Relogio, tempo: number, fase = 'grupos'): Acerto => ({ tempo, periodo: r.periodo, prolongamento2: !!r.prolongamento2, fase });

describe('Tempo da parte (regras)', () => {
  it('conta ao segundo, por parte: a 2.ª parte começa em 00:00 mesmo que a 1.ª tenha passado dos 15:00', () => {
    let r = passo(null, 'comecar', T0);
    expect(mmss(tempoDaParte(r, T0 + 12 * MIN + 47_400, 'grupos')!.ms)).toBe('12:47');
    expect(tempoDaParte(r, T0, 'grupos')!.duracao).toBe(15 * MIN);
    r = passo(r, 'intervalo', T0 + 15 * MIN + 40_000);
    expect(tempoDaParte(r, T0 + 20 * MIN, 'grupos')).toBeNull();
    r = passo(r, 'segunda', T0 + 20 * MIN);
    expect(mmss(tempoDaParte(r, T0 + 20 * MIN + 5_000, 'grupos')!.ms)).toBe('00:05');
    // O minuto (o que o público vê) continua a ser o do tempo total.
    expect(minutoMostrado(r, T0 + 20 * MIN + 5_000)).toBe(16);
    // Eliminatórias: partes de 20:00.
    expect(duracaoParte('quartos', 'primeira')).toBe(20 * MIN);
    expect(duracaoParte('final', 'prolongamento')).toBe(5 * MIN);
  });

  it('acertar com o relógio a contar: o novo tempo continua a contar a partir do momento do pedido', () => {
    let r = passo(null, 'comecar', T0);
    const agora = T0 + 12 * MIN + 47_000;
    r = passo(r, 'acertar', agora, acertoDe(r, 12 * MIN + 40_000));
    expect(mmss(tempoDaParte(r, agora, 'grupos')!.ms)).toBe('12:40');
    expect(mmss(tempoDaParte(r, agora + 3_000, 'grupos')!.ms)).toBe('12:43');
    expect(r.desde).toBe(agora);
  });

  it('acertar com o relógio parado: fica parado no novo tempo', () => {
    let r = passo(null, 'comecar', T0);
    r = passo(r, 'pausar', T0 + 5 * MIN);
    r = passo(r, 'acertar', T0 + 9 * MIN, acertoDe(r, 5 * MIN + 10_000));
    expect(r.desde).toBeNull();
    expect(mmss(tempoDaParte(r, T0 + 60 * MIN, 'grupos')!.ms)).toBe('05:10');
    // Retomar conta a partir daí.
    r = passo(r, 'retomar', T0 + 10 * MIN);
    expect(mmss(tempoDaParte(r, T0 + 10 * MIN + 1_000, 'grupos')!.ms)).toBe('05:11');
  });

  it('limites: não abaixo de 00:00 nem acima da duração da parte (5:00 no prolongamento)', () => {
    const r = passo(null, 'comecar', T0);
    expect(transicao(r, 'acertar', T0, null, false, acertoDe(r, -1_000))).toHaveProperty('erro');
    expect(transicao(r, 'acertar', T0, null, false, acertoDe(r, 15 * MIN + 1_000))).toMatchObject({ erro: 'O tempo tem de ficar entre 00:00 e 15:00.' });
    expect(transicao(r, 'acertar', T0, null, false, acertoDe(r, 15 * MIN))).not.toHaveProperty('erro');
    expect(transicao(r, 'acertar', T0, null, false, acertoDe(r, 0))).not.toHaveProperty('erro');
    expect(transicao(r, 'acertar', T0, null, false, acertoDe(r, 20 * MIN, 'final'))).not.toHaveProperty('erro');
    // Prolongamento: 5:00 em cada uma das duas partes.
    let p = passo(null, 'comecar', T0, undefined, 'prolongamento');
    p = passo(p, 'intervalo', T0 + 20 * MIN, undefined, 'prolongamento');
    p = passo(p, 'segunda', T0 + 25 * MIN, undefined, 'prolongamento');
    p = passo(p, 'prolongamento', T0 + 45 * MIN, undefined, 'prolongamento');
    expect(tempoDaParte(p, T0 + 45 * MIN, 'final')).toEqual({ ms: 0, duracao: 5 * MIN });
    expect(transicao(p, 'acertar', T0 + 46 * MIN, 'prolongamento', false, acertoDe(p, 5 * MIN + 1_000, 'final'))).toMatchObject({
      erro: 'O tempo tem de ficar entre 00:00 e 05:00.',
    });
    p = passo(p, 'prolongamento-2', T0 + 50 * MIN + 20_000, undefined, 'prolongamento');
    expect(tempoDaParte(p, T0 + 51 * MIN + 20_000, 'final')).toEqual({ ms: MIN, duracao: 5 * MIN });
    p = passo(p, 'acertar', T0 + 52 * MIN, acertoDe(p, 4 * MIN + 59_000, 'final'), 'prolongamento');
    expect(mmss(tempoDaParte(p, T0 + 52 * MIN, 'final')!.ms)).toBe('04:59');
  });

  it('um acerto de outra parte (ficou na fila) é recusado; fora das partes também', () => {
    let r = passo(null, 'comecar', T0);
    const velho = acertoDe(r, 10 * MIN);
    r = passo(r, 'intervalo', T0 + 15 * MIN);
    expect(transicao(r, 'acertar', T0 + 16 * MIN, null, false, velho)).toMatchObject({ erro: 'Só se acerta o tempo durante uma parte do jogo.' });
    r = passo(r, 'segunda', T0 + 20 * MIN);
    expect(transicao(r, 'acertar', T0 + 21 * MIN, null, false, velho)).toMatchObject({ erro: expect.stringMatching(/mudou de parte/) });
    expect(transicao(null, 'acertar', T0, null, false, velho)).toHaveProperty('erro');
  });

  it('relógios de antes desta versão (sem base): a 2.ª parte conta a partir dos 15:00', () => {
    const velho: Relogio = { periodo: 'segunda', acumulado: 18 * MIN, desde: null };
    expect(mmss(tempoDaParte(velho, T0, 'grupos')!.ms)).toBe('03:00');
    const r = passo(velho, 'acertar', T0, acertoDe(velho, 2 * MIN));
    expect(r).toMatchObject({ base: 15 * MIN, acumulado: 17 * MIN });
  });
});

describe('Acertar tempo no servidor', () => {
  let g01 = 0;
  beforeEach(async () => {
    await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
    simularAccess();
    await darPerfil('admin@exemplo.pt', 'admin');
    await darPerfil(MESA.email, 'mesa');
    await darPerfil('bar@exemplo.pt', 'bar');
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    g01 = (await env.DB.prepare("SELECT id FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number }>())!.id;
  });
  const relogio = async () => JSON.parse((await env.DB.prepare('SELECT relogio FROM jogos WHERE id = ?1').bind(g01).first<{ relogio: string }>())!.relogio) as Relogio;
  let n = 0;
  const publico = async () =>
    (await (await pedir(`/api/torneio?t=${++n}`)).json<{ jogos: { id: number; relogio: Record<string, unknown> | null }[] }>()).jogos.find((j) => j.id === g01)!;

  it('a contar e parado; guardado, no registo de alterações; o público só recebe o minuto', async () => {
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'comecar' }, MESA)).status).toBe(200);
    // A contar: 7:30 agora.
    let r = await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'acertar', tempo: 7 * MIN + 30_000, periodo: 'primeira', prolongamento2: false }, MESA);
    expect(r.status).toBe(200);
    let rel = await relogio();
    expect(rel.desde).not.toBeNull();
    expect(Math.floor(tempoDaParte(rel, Date.now(), 'grupos')!.ms / 1000)).toBeGreaterThanOrEqual(450);
    expect(Math.floor(tempoDaParte(rel, Date.now(), 'grupos')!.ms / 1000)).toBeLessThan(455);
    // Parado: 9:05 e fica.
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'pausar' }, MESA)).status).toBe(200);
    r = await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'acertar', tempo: 9 * MIN + 5_000, periodo: 'primeira' }, MESA);
    expect(r.status).toBe(200);
    rel = await relogio();
    expect(rel).toMatchObject({ periodo: 'primeira', acumulado: 9 * MIN + 5_000, desde: null, base: 0 });

    // Registo de alterações: ids e tempos (de antes e de depois), sem nomes.
    const a = (await env.DB.prepare("SELECT antes, depois FROM auditoria WHERE acao = 'relogio/acertar' ORDER BY id").all<{ antes: string; depois: string }>()).results;
    expect(a).toHaveLength(2);
    expect(JSON.parse(a[1].antes)).toMatchObject({ jogo_id: g01 });
    expect(JSON.parse(a[1].depois)).toMatchObject({ tempo_parte: 9 * MIN + 5_000 });
    expect(typeof JSON.parse(a[1].antes).tempo_parte).toBe('number');

    // Público: só o período, o tempo total e desde quando conta (o minuto); nada de base nem segundos da parte.
    const j = await publico();
    expect(Object.keys(j.relogio!).sort()).toEqual(['acumulado', 'desde', 'periodo']);
    expect(minutoMostrado(j.relogio as unknown as Relogio, Date.now())).toBe(10);
  });

  it('limites e pedidos incompletos', async () => {
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'acertar', tempo: MIN, periodo: 'primeira' }, MESA)).status).toBe(409); // ainda não começou
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'comecar' }, MESA)).status).toBe(200);
    const acima = await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'acertar', tempo: 15 * MIN + 1_000, periodo: 'primeira' }, MESA);
    expect(acima.status).toBe(409);
    expect((await acima.json<{ erro: string }>()).erro).toBe('O tempo tem de ficar entre 00:00 e 15:00.');
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'acertar', tempo: -1, periodo: 'primeira' }, MESA)).status).toBe(400);
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'acertar', periodo: 'primeira' }, MESA)).status).toBe(400);
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'acertar', tempo: 1.5, periodo: 'primeira' }, MESA)).status).toBe(400);
    // O bar não mexe no relógio.
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'acertar', tempo: MIN, periodo: 'primeira' }, { email: 'bar@exemplo.pt' })).status).toBe(403);
  });

  it('sem rede: a hora do telemóvel conta, e o mesmo pedido (mesma chave) só acerta uma vez', async () => {
    expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao: 'comecar', quando: Date.now() - 60_000 }, MESA)).status).toBe(200);
    // Pedido feito há 30 s (ficou na fila): 3:00 nessa altura = 3:30 agora.
    const corpo = { jogo_id: g01, acao: 'acertar', tempo: 3 * MIN, periodo: 'primeira', prolongamento2: false, quando: Date.now() - 30_000 };
    const k = crypto.randomUUID().replaceAll('-', '');
    expect((await escrever('/api/admin/relogio', corpo, { ...MESA, chave: k })).status).toBe(200);
    const s = Math.floor(tempoDaParte(await relogio(), Date.now(), 'grupos')!.ms / 1000);
    expect(s).toBeGreaterThanOrEqual(210);
    expect(s).toBeLessThan(215);
    // A resposta perdeu-se e a fila volta a enviar o mesmo pedido: não acerta outra vez.
    const antes = await relogio();
    expect((await escrever('/api/admin/relogio', corpo, { ...MESA, chave: k })).status).toBe(200);
    expect(await relogio()).toEqual(antes);
    expect((await env.DB.prepare("SELECT count(*) AS n FROM auditoria WHERE acao = 'relogio/acertar'").first<{ n: number }>())!.n).toBe(1);
    // Um acerto da 1.ª parte que só chega na 2.ª é recusado (409): a fila mostra o erro e segue.
    for (const acao of ['intervalo', 'segunda']) expect((await escrever('/api/admin/relogio', { jogo_id: g01, acao }, MESA)).status).toBe(200);
    expect((await escrever('/api/admin/relogio', { ...corpo, quando: Date.now() - 1_000 }, MESA)).status).toBe(409);
    expect(await relogio()).toMatchObject({ periodo: 'segunda' });
  });
});

describe('Aviso de tolerância na mesa', () => {
  const inicio = '2026-12-21T19:00:00Z';
  const hora = Date.parse(inicio);
  it('aparece só com o jogo por começar, depois da tolerância', () => {
    expect(avisoTolerancia(inicio, 'agendado', null, hora + 9 * MIN, 10)).toBe(false);
    expect(avisoTolerancia(inicio, 'agendado', null, hora + 11 * MIN, 10)).toBe(true);
  });
  it('desaparece quando o jogo começa: a decorrer, intervalo ou terminado (e com o Começar ainda na fila)', () => {
    const r = passo(null, 'comecar', hora + 12 * MIN);
    for (const estado of ['a-decorrer', 'intervalo', 'terminado']) expect(avisoTolerancia(inicio, estado, r, hora + 13 * MIN, 10)).toBe(false);
    expect(avisoTolerancia(inicio, 'agendado', r, hora + 13 * MIN, 10)).toBe(false);
  });
});
