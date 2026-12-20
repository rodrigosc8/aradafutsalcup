// Eliminatórias: regra como configuração, publicação, preenchimento automático dos lugares,
// desempates (confronto direto, repescagem do melhor 3.º, sorteio escolhido pelo admin).
// Equipas e calendário reais (migração 0004); os resultados são a fingir, só na base de testes.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { modoDesempate, PROPOSTA, verificarRegra, type Regra } from '../worker/eliminatorias';
import { preencherEliminatorias } from '../worker/eliminatorias-admin';
import { darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
});

const ids = new Map<string, number>();
async function id(ref: string): Promise<number> {
  if (!ids.has(ref)) {
    const r = await env.DB.prepare('SELECT id FROM equipas WHERE ref = ?1 AND teste = 0').bind(ref).first<{ id: number }>();
    ids.set(ref, r!.id);
  }
  return ids.get(ref)!;
}
beforeEach(() => ids.clear());

/** Golos (e cartões) de um jogo, gravados como acontecimentos; o jogo fica terminado. */
async function resultado(jogoId: number, casa: number, fora: number, c: number, f: number, extra: { tipo: string; equipa: number }[] = []) {
  const ev = env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, criado_em, criado_por) VALUES (?1, ?2, ?3, 'x', 'mesa')");
  const d = [
    ...Array.from({ length: c }, () => ev.bind(jogoId, 'golo-sem-marcador', casa)),
    ...Array.from({ length: f }, () => ev.bind(jogoId, 'golo-sem-marcador', fora)),
    ...extra.map((x) => ev.bind(jogoId, x.tipo, x.equipa)),
  ];
  if (d.length) await env.DB.batch(d);
  await env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(jogoId).run();
}

type Placar = (casa: string, fora: string) => [number, number] | null;
/** Por omissão ganha a equipa de número mais baixo (A1 > A2 > …), por 2–0. */
const porForca: Placar = (c, f) => (Number(c.slice(1)) < Number(f.slice(1)) ? [2, 0] : [0, 2]);

async function jogarGrupo(grupo: string, placar: Placar = porForca, cartoes: Record<string, number> = {}) {
  const r = await env.DB.prepare(
    `SELECT j.id, ec.ref AS c, ef.ref AS f, j.casa_id, j.fora_id FROM jogos j
     JOIN equipas ec ON ec.id = j.casa_id JOIN equipas ef ON ef.id = j.fora_id
     WHERE j.fase = 'grupos' AND j.grupo = ?1 AND j.teste = 0 ORDER BY j.inicio`,
  )
    .bind(grupo)
    .all<{ id: number; c: string; f: string; casa_id: number; fora_id: number }>();
  const amarelos = { ...cartoes };
  for (const j of r.results) {
    const [gc, gf] = placar(j.c, j.f) ?? porForca(j.c, j.f)!;
    const extra: { tipo: string; equipa: number }[] = [];
    for (const [ref, eq] of [[j.c, j.casa_id], [j.f, j.fora_id]] as const) {
      for (; (amarelos[ref] ?? 0) > 0; amarelos[ref]--) extra.push({ tipo: 'amarelo', equipa: eq });
    }
    await resultado(j.id, j.casa_id, j.fora_id, gc, gf, extra);
  }
}

async function lugares() {
  const r = await env.DB.prepare(
    "SELECT ref, casa_id, fora_id, casa_origem, fora_origem, inicio FROM jogos WHERE fase <> 'grupos' AND teste = 0",
  ).all<{ ref: string; casa_id: number | null; fora_id: number | null; casa_origem: string; fora_origem: string; inicio: string }>();
  return Object.fromEntries(r.results.map((j) => [j.ref, j]));
}

const publicar = (regra: Regra = PROPOSTA, publicar = true) => escrever('/api/admin/eliminatorias/guardar', { regra, publicar });
const ultimaAuditoria = async (acao: string) =>
  env.DB.prepare('SELECT email, antes, depois FROM auditoria WHERE acao = ?1 ORDER BY id DESC LIMIT 1').bind(acao).first<{ email: string; antes: string; depois: string }>();

describe('Regra das eliminatórias (configuração)', () => {
  const grupos = new Map([['A', 5], ['B', 4], ['C', 4]]);

  it('os cruzamentos oficiais são coerentes: 8 apurados, cada lugar uma vez', () => {
    expect(verificarRegra(PROPOSTA, grupos)).toBeNull();
  });

  it('recusa lugares repetidos, em falta, que não passam ou jogos fora de ordem', () => {
    const copia = () => structuredClone(PROPOSTA) as Regra;
    const r1 = copia();
    r1.jogos[1].fora = { grupo: 'A', posicao: 1 };
    expect(verificarRegra(r1, grupos)).toMatch(/1\.º Grupo A aparece em mais de um jogo/);
    const r2 = copia();
    r2.jogos[3].fora = { grupo: 'C', posicao: 3 };
    expect(verificarRegra(r2, grupos)).toMatch(/3\.º Grupo C não passa/);
    const r3 = copia();
    r3.jogos[4].casa = { vencedor: 'F' };
    expect(verificarRegra(r3, grupos)).toMatch(/o jogo F tem de vir antes/);
    const r4 = copia();
    r4.apurados.A = 2;
    expect(verificarRegra(r4, grupos)).toMatch(/3\.º Grupo A não passa/);
    const r5 = copia();
    delete (r5.apurados as Record<string, number>).C;
    expect(verificarRegra(r5, grupos)).toMatch(/grupo C/);
  });

  it('só o admin vê e muda; guardar não publica; o público continua com "em breve" até publicar', async () => {
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    for (const email of ['mesa@exemplo.pt']) {
      expect((await escrever('/api/admin/eliminatorias/guardar', { regra: PROPOSTA, publicar: true }, { email })).status).toBe(403);
      expect((await pedir('/api/admin/eliminatorias', { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email }) } })).status).toBe(403);
    }
    expect((await publicar(PROPOSTA, false)).status).toBe(200);
    expect(await lugares()).toEqual({});
    let r = (await (await pedir('/api/torneio')).json()) as { eliminatorias: unknown; jogos: unknown[] };
    expect(r.eliminatorias).toBeNull();
    expect(r.jogos).toHaveLength(22);

    expect((await publicar()).status).toBe(200);
    expect((await ultimaAuditoria('eliminatorias/publicar'))!.email).toBe('admin@exemplo.pt');
    const l = await lugares();
    expect(Object.keys(l).sort()).toEqual(['F', 'M1', 'M2', 'Q1', 'Q2', 'Q3', 'Q4', 'T']);
    // Cruzamentos oficiais (20/12) e horas provisórias de sábado, 26.
    expect(l.Q1).toMatchObject({ casa_id: null, fora_id: null, casa_origem: '1.º Grupo B', fora_origem: '2.º Grupo C', inicio: '2026-12-26T19:00:00Z' });
    expect(l.Q2).toMatchObject({ casa_origem: '1.º Grupo A', fora_origem: 'Melhor 3.º (B/C)', inicio: '2026-12-26T20:00:00Z' });
    expect(l.Q3).toMatchObject({ casa_origem: '1.º Grupo C', fora_origem: '3.º Grupo A', inicio: '2026-12-26T21:00:00Z' });
    expect(l.Q4).toMatchObject({ casa_origem: '2.º Grupo A', fora_origem: '2.º Grupo B', inicio: '2026-12-26T22:00:00Z' });
    expect(l.M1).toMatchObject({ casa_origem: 'Vencedor Q1', fora_origem: 'Vencedor Q2', inicio: '2026-12-27' });
    expect(l.M2).toMatchObject({ casa_origem: 'Vencedor Q3', fora_origem: 'Vencedor Q4' });
    expect(l.F).toMatchObject({ casa_origem: 'Vencedor Meia 1', fora_origem: 'Vencedor Meia 2' });
    expect(l.T).toMatchObject({ casa_origem: 'Vencido Meia 1', fora_origem: 'Vencido Meia 2' });
    await caches.default.delete('https://aradafutsalcup.pt/api/torneio');
    const r2 = (await (await pedir('/api/torneio')).json()) as { eliminatorias: { provisorio: boolean; jogos: { nome: string }[] }; jogos: unknown[] };
    expect(r2.eliminatorias.provisorio).toBe(true);
    expect(r2.jogos).toHaveLength(30);
    expect(r2.eliminatorias.jogos.map((j) => j.nome)).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'Meia 1', 'Meia 2', '3.º lugar', 'Final']);

    // Horário editado e republicado: o jogo muda de hora (não se cria outro).
    const nova = structuredClone(PROPOSTA) as Regra;
    nova.jogos[7].inicio = '2026-12-27T21:00:00Z';
    expect((await publicar(nova)).status).toBe(200);
    expect((await lugares()).F.inicio).toBe('2026-12-27T21:00:00Z');
    expect(Object.keys(await lugares())).toHaveLength(8);
  });

  it('recusa uma regra incoerente (400) sem mudar nada', async () => {
    const r = structuredClone(PROPOSTA) as Regra;
    r.jogos[0].fora = { grupo: 'C', posicao: 3 };
    const resposta = await publicar(r);
    expect(resposta.status).toBe(400);
    expect(((await resposta.json()) as { erro: string }).erro).toMatch(/não passa/);
    expect(await lugares()).toEqual({});
  });
});

describe('Apuramento e quadro (resultados a fingir)', () => {
  it('apuramento completo: lugares preenchem-se por grupo, depois a repescagem, depois os vencedores', async () => {
    await publicar();
    await jogarGrupo('A');
    await jogarGrupo('B');
    await preencherEliminatorias(env, 'teste');
    let l = await lugares();
    // Grupos A e B terminados: os lugares deles já têm equipa; o do grupo C e o melhor 3.º ainda não.
    expect(l.Q1).toMatchObject({ casa_id: await id('B1'), fora_id: null, fora_origem: '2.º Grupo C' });
    expect(l.Q2).toMatchObject({ casa_id: await id('A1'), fora_id: null, fora_origem: 'Melhor 3.º (B/C)' });
    expect(l.Q3).toMatchObject({ casa_id: null, fora_id: await id('A3'), casa_origem: '1.º Grupo C' });
    expect(l.Q4).toMatchObject({ casa_id: await id('A2'), fora_id: await id('B2') });

    // C3 ganha ao C4 por 3–0 (o B3 ganhou ao B4 por 2–0): melhor diferença de golos, é o melhor 3.º.
    await jogarGrupo('C', (c, f) => (c === 'C3' && f === 'C4' ? [3, 0] : c === 'C4' && f === 'C3' ? [0, 3] : null));
    await preencherEliminatorias(env, 'teste');
    l = await lugares();
    expect(l.Q1.fora_id).toBe(await id('C2'));
    expect(l.Q2.fora_id).toBe(await id('C3'));
    expect(l.Q3.casa_id).toBe(await id('C1'));
    const auditoria = await ultimaAuditoria('eliminatorias/preencher');
    expect(auditoria!.email).toBe('teste');

    // Quartos: Q2 empata 1–1 e o C3 ganha nos penáltis; os outros ganha a equipa da casa.
    const q = async (ref: string) => (await env.DB.prepare('SELECT id, casa_id, fora_id FROM jogos WHERE ref = ?1 AND teste = 0').bind(ref).first<{ id: number; casa_id: number; fora_id: number }>())!;
    const q2 = await q('Q2');
    await resultado(q2.id, q2.casa_id, q2.fora_id, 1, 1, [
      { tipo: 'penalti-marcado', equipa: q2.fora_id },
      { tipo: 'penalti-falhado', equipa: q2.casa_id },
    ]);
    for (const ref of ['Q1', 'Q3', 'Q4']) {
      const j = await q(ref);
      await resultado(j.id, j.casa_id, j.fora_id, 2, 1);
    }
    await preencherEliminatorias(env, 'teste');
    l = await lugares();
    expect(l.M1).toMatchObject({ casa_id: await id('B1'), fora_id: await id('C3') });
    expect(l.M2).toMatchObject({ casa_id: await id('C1'), fora_id: await id('A2') });
    expect(l.F.casa_id).toBeNull();

    for (const ref of ['M1', 'M2']) {
      const j = await q(ref);
      await resultado(j.id, j.casa_id, j.fora_id, 0, 3);
    }
    await preencherEliminatorias(env, 'teste');
    l = await lugares();
    expect(l.F).toMatchObject({ casa_id: await id('C3'), fora_id: await id('A2') });
    expect(l.T).toMatchObject({ casa_id: await id('B1'), fora_id: await id('C1') });
  });

  it('o fim do último jogo de um grupo, na mesa, preenche os lugares logo (com auditoria "automático")', async () => {
    await publicar();
    const r = await env.DB.prepare("SELECT id FROM jogos WHERE grupo = 'B' AND teste = 0 ORDER BY inicio DESC LIMIT 1").first<{ id: number }>();
    // Todos os jogos do B menos o último, como antes.
    const todos = await env.DB.prepare(
      "SELECT j.id, j.casa_id, j.fora_id, ec.ref AS c, ef.ref AS f FROM jogos j JOIN equipas ec ON ec.id = j.casa_id JOIN equipas ef ON ef.id = j.fora_id WHERE j.grupo = 'B' AND j.teste = 0",
    ).all<{ id: number; casa_id: number; fora_id: number; c: string; f: string }>();
    let ultimo: (typeof todos.results)[number] | undefined;
    for (const j of todos.results) {
      if (j.id === r!.id) ultimo = j;
      else await resultado(j.id, j.casa_id, j.fora_id, ...porForca(j.c, j.f)!);
    }
    const mesa = { email: 'mesa@exemplo.pt' };
    expect((await escrever('/api/admin/relogio', { jogo_id: ultimo!.id, acao: 'comecar' }, mesa)).status).toBe(200);
    const [gc, gf] = porForca(ultimo!.c, ultimo!.f)!;
    for (let i = 0; i < gc; i++) expect((await escrever('/api/admin/eventos', { jogo_id: ultimo!.id, tipo: 'golo-sem-marcador', equipa_id: ultimo!.casa_id, jogador_id: null, minuto: 5 }, mesa)).status).toBe(201);
    for (let i = 0; i < gf; i++) expect((await escrever('/api/admin/eventos', { jogo_id: ultimo!.id, tipo: 'golo-sem-marcador', equipa_id: ultimo!.fora_id, jogador_id: null, minuto: 5 }, mesa)).status).toBe(201);
    expect((await lugares()).Q1.casa_id).toBeNull();
    expect((await escrever('/api/admin/relogio', { jogo_id: ultimo!.id, acao: 'intervalo' }, mesa)).status).toBe(200);
    expect((await escrever('/api/admin/relogio', { jogo_id: ultimo!.id, acao: 'segunda' }, mesa)).status).toBe(200);
    expect((await escrever('/api/admin/relogio', { jogo_id: ultimo!.id, acao: 'terminar' }, mesa)).status).toBe(200);
    const l = await lugares();
    expect(l.Q1.casa_id).toBe(await id('B1'));
    expect(l.Q4.fora_id).toBe(await id('B2'));
    expect((await ultimaAuditoria('eliminatorias/preencher'))!.email).toBe('automático');
  });

  it('empate em pontos: decide o confronto direto (antes da diferença de golos)', async () => {
    await publicar();
    // B1 ganha a B3 e B4 por 5–0 mas perde com o B2 (0–1); B2 ganha a B1 e B4 por 1–0 e perde com o B3.
    // B1 e B2 com 6 pontos; B1 tem muito melhor diferença de golos, mas o B2 ganhou-lhe.
    const tabela: Record<string, [number, number]> = { 'B1-B3': [5, 0], 'B1-B4': [5, 0], 'B2-B1': [1, 0], 'B2-B4': [1, 0], 'B3-B2': [1, 0], 'B3-B4': [0, 1] };
    await jogarGrupo('B', (c, f) => tabela[`${c}-${f}`] ?? (tabela[`${f}-${c}`] ? ([...tabela[`${f}-${c}`]].reverse() as [number, number]) : null));
    await preencherEliminatorias(env, 'teste');
    const l = await lugares();
    expect(l.Q1.casa_id).toBe(await id('B2'));
    expect(l.Q4.fora_id).toBe(await id('B1'));
  });

  it('3.º de B e 3.º de C empatados: fair-play desempata; empate total espera pelo sorteio do admin', async () => {
    await publicar();
    await jogarGrupo('B');
    await jogarGrupo('C');
    // Os dois 3.º com os mesmos pontos, diferença de golos, golos marcados e sofridos.
    await preencherEliminatorias(env, 'teste');
    expect((await lugares()).Q2.fora_id).toBeNull();
    const painel = (await (await pedir('/api/admin/eliminatorias', { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email: 'admin@exemplo.pt' }) } })).json()) as {
      pendentes: { chave: string; equipas: { id: number }[]; contaParaApuramento: boolean }[];
    };
    expect(painel.pendentes).toEqual([
      { chave: 'repescagem', contaParaApuramento: true, equipas: [expect.objectContaining({ id: await id('B3') }), expect.objectContaining({ id: await id('C3') })] },
    ]);

    // Sorteio só com as equipas empatadas.
    expect((await escrever('/api/admin/sorteio', { chave: 'repescagem', ordem: [await id('C3'), await id('B4')] })).status).toBe(409);
    expect((await escrever('/api/admin/sorteio', { chave: 'repescagem', ordem: [await id('C3'), await id('B3')] }, { email: 'mesa@exemplo.pt' })).status).toBe(403);
    expect((await escrever('/api/admin/sorteio', { chave: 'repescagem', ordem: [await id('C3'), await id('B3')] })).status).toBe(200);
    expect((await lugares()).Q2.fora_id).toBe(await id('C3'));
    const a = await ultimaAuditoria('sorteio');
    expect(a!.email).toBe('admin@exemplo.pt');
    expect(JSON.parse(a!.depois)).toMatchObject({ chave: 'repescagem', ordem: [await id('C3'), await id('B3')] });
    // Já decidido: não há mais nada para sortear.
    expect((await escrever('/api/admin/sorteio', { chave: 'repescagem', ordem: [await id('B3'), await id('C3')] })).status).toBe(409);
  });

  it('3.º empatados em tudo menos o fair-play: passa o que tem menos cartões, sem sorteio', async () => {
    await publicar();
    await jogarGrupo('B', porForca, { B3: 2 });
    await jogarGrupo('C', porForca, { C3: 1 });
    await preencherEliminatorias(env, 'teste');
    expect((await lugares()).Q2.fora_id).toBe(await id('C3'));
  });

  it('empate total dentro de um grupo: o lugar espera pelo sorteio; o admin escolhe e fica na auditoria', async () => {
    await publicar();
    // C1 e C2 empatam entre si (1–1) e ganham os dois ao C3 e ao C4 por 2–0: tudo igual.
    await jogarGrupo('C', (c, f) => ((c === 'C1' && f === 'C2') || (c === 'C2' && f === 'C1') ? [1, 1] : null));
    await preencherEliminatorias(env, 'teste');
    let l = await lugares();
    expect(l.Q3.casa_id).toBeNull();
    expect(l.Q1.fora_id).toBeNull();
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    const publico = (await (await pedir('/api/torneio')).json()) as { grupos: { grupo: string; linhas: { porSortear?: boolean }[] }[] };
    expect(publico.grupos.find((g) => g.grupo === 'C')!.linhas[0].porSortear).toBe(true);

    expect((await escrever('/api/admin/sorteio', { chave: 'C', ordem: [await id('C2'), await id('C1')] })).status).toBe(200);
    l = await lugares();
    expect(l.Q3.casa_id).toBe(await id('C2'));
    expect(l.Q1.fora_id).toBe(await id('C1'));
    expect(JSON.parse((await ultimaAuditoria('sorteio'))!.depois)).toMatchObject({ chave: 'C', ordem: [await id('C2'), await id('C1')] });
  });

  it('nas eliminatórias, a mesa não termina um jogo empatado sem penáltis', async () => {
    await publicar();
    await jogarGrupo('A');
    await jogarGrupo('B');
    await jogarGrupo('C', (c, f) => (c === 'C3' && f === 'C4' ? [3, 0] : c === 'C4' && f === 'C3' ? [0, 3] : null));
    await preencherEliminatorias(env, 'teste');
    const q2 = (await env.DB.prepare("SELECT id FROM jogos WHERE ref = 'Q2' AND teste = 0").first<{ id: number }>())!.id;
    const mesa = { email: 'mesa@exemplo.pt' };
    expect((await escrever('/api/admin/relogio', { jogo_id: q2, acao: 'comecar' }, mesa)).status).toBe(200);
    const fim = await escrever('/api/admin/relogio', { jogo_id: q2, acao: 'terminar' }, mesa);
    expect(fim.status).toBe(409);
    expect(((await fim.json()) as { erro: string }).erro).toMatch(/Empate/);
  });

  it('desempate na mesa: quartos vão direto a penáltis; a final tem prolongamento e depois penáltis', async () => {
    await publicar();
    await jogarGrupo('A');
    await jogarGrupo('B');
    await jogarGrupo('C', (c, f) => (c === 'C3' && f === 'C4' ? [3, 0] : c === 'C4' && f === 'C3' ? [0, 3] : null));
    await preencherEliminatorias(env, 'teste');
    const mesa = { email: 'mesa@exemplo.pt' };
    const jogoRef = async (ref: string) =>
      (await env.DB.prepare('SELECT id, casa_id, fora_id FROM jogos WHERE ref = ?1 AND teste = 0').bind(ref).first<{ id: number; casa_id: number; fora_id: number }>())!;
    const relogio = (jogo_id: number, acao: string) => escrever('/api/admin/relogio', { jogo_id, acao }, mesa);
    const evento = (jogo_id: number, tipo: string, equipa_id: number) =>
      escrever('/api/admin/eventos', { jogo_id, tipo, equipa_id, jogador_id: null, minuto: 40 }, mesa);

    // Q2 empatado 1–1 no fim da 2.ª parte.
    const q2 = await jogoRef('Q2');
    for (const a of ['comecar', 'intervalo', 'segunda']) expect((await relogio(q2.id, a)).status).toBe(200);
    expect((await evento(q2.id, 'golo-sem-marcador', q2.casa_id)).status).toBe(201);
    // Não empatado: nem prolongamento nem penáltis.
    expect((await relogio(q2.id, 'penaltis')).status).toBe(409);
    expect((await evento(q2.id, 'golo-sem-marcador', q2.fora_id)).status).toBe(201);
    const semProl = await relogio(q2.id, 'prolongamento');
    expect(semProl.status).toBe(409);
    expect(((await semProl.json()) as { erro: string }).erro).toMatch(/direto a penáltis/);
    expect((await relogio(q2.id, 'penaltis')).status).toBe(200);
    expect((await evento(q2.id, 'penalti-marcado', q2.casa_id)).status).toBe(201);
    expect((await evento(q2.id, 'penalti-falhado', q2.fora_id)).status).toBe(201);
    expect((await relogio(q2.id, 'terminar')).status).toBe(200);
    // O vencedor nos penáltis segue no quadro; o site mostra 1–1 e os penáltis.
    expect((await lugares()).M1.fora_id).toBe(q2.casa_id);
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    const r = (await (await pedir('/api/torneio')).json()) as { jogos: { ref: string; golos: number[]; penaltis: number[] }[] };
    expect(r.jogos.find((j) => j.ref === 'Q2')).toMatchObject({ golos: [1, 1], penaltis: [1, 0] });

    // Final (equipas postas à mão): penáltis só depois do prolongamento.
    const f = await jogoRef('F');
    await env.DB.prepare('UPDATE jogos SET casa_id = ?1, fora_id = ?2 WHERE id = ?3').bind(await id('A1'), await id('B1'), f.id).run();
    for (const a of ['comecar', 'intervalo', 'segunda']) expect((await relogio(f.id, a)).status).toBe(200);
    const fim = await relogio(f.id, 'terminar');
    expect(((await fim.json()) as { erro: string }).erro).toMatch(/prolongamento \(2×5 min\)/);
    expect((await relogio(f.id, 'penaltis')).status).toBe(409);
    expect((await relogio(f.id, 'prolongamento')).status).toBe(200);
    expect((await relogio(f.id, 'penaltis')).status).toBe(200);
  });

  it('o 3.º/4.º lugar tem prolongamento por omissão, como a final (regulamento, art. 4)', () => {
    expect(modoDesempate(null, 'terceiro')).toBe('prolongamento');
    expect(modoDesempate(null, 'final')).toBe('prolongamento');
    expect(modoDesempate(null, 'quartos')).toBe('penaltis');
    expect(modoDesempate(null, 'meias')).toBe('penaltis');
    expect(modoDesempate(null, 'grupos')).toBeNull();
    // Uma regra guardada antes, sem o 3.º lugar no desempate, também fica com prolongamento.
    expect(modoDesempate({ ...PROPOSTA, desempate: { final: 'prolongamento' } }, 'terceiro')).toBe('prolongamento');
    expect(PROPOSTA.desempate).toEqual({ quartos: 'penaltis', meias: 'penaltis', terceiro: 'prolongamento', final: 'prolongamento' });
  });

  const jogoT = async (r: Regra) => {
    expect((await publicar(r)).status).toBe(200);
    const t = (await env.DB.prepare("SELECT id FROM jogos WHERE ref = 'T' AND teste = 0").first<{ id: number }>())!.id;
    await env.DB.prepare('UPDATE jogos SET casa_id = ?1, fora_id = ?2 WHERE id = ?3').bind(await id('A1'), await id('B1'), t).run();
    const mesa = { email: 'mesa@exemplo.pt' };
    for (const a of ['comecar', 'intervalo', 'segunda']) expect((await escrever('/api/admin/relogio', { jogo_id: t, acao: a }, mesa)).status).toBe(200);
    return (acao: string) => escrever('/api/admin/relogio', { jogo_id: t, acao }, mesa);
  };

  it('na mesa, o 3.º/4.º lugar empatado vai a prolongamento e só depois a penáltis', async () => {
    const relogio = await jogoT(PROPOSTA);
    const fim = await relogio('terminar');
    expect(((await fim.json()) as { erro: string }).erro).toMatch(/prolongamento \(2×5 min\)/);
    expect((await relogio('penaltis')).status).toBe(409);
    expect((await relogio('prolongamento')).status).toBe(200);
    expect((await relogio('penaltis')).status).toBe(200);
  });

  it('o desempate do 3.º/4.º lugar continua configurável no admin (penáltis diretos)', async () => {
    const r = structuredClone(PROPOSTA) as Regra;
    r.desempate = { ...r.desempate, terceiro: 'penaltis' };
    const relogio = await jogoT(r);
    expect((await relogio('prolongamento')).status).toBe(409);
    expect((await relogio('penaltis')).status).toBe(200);
  });
});
