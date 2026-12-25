// MVP do jogo (migração 0015): só a mesa e o admin o gravam, só com o jogo terminado e só com um
// jogador da ficha. Nos jogos dos grupos NUNCA sai para o público (cópia pronta, /api/torneio,
// /api/jogo, /api/jogador, meta de partilha e HTML); nas eliminatórias sai com o nome curto.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const MESA = { email: 'mesa@exemplo.pt' };
const ADMIN = { email: 'admin@exemplo.pt' };

interface Contexto {
  grupos: number;
  elim: number;
  casa: number;
  fora: number;
  /** [casa 1, casa 2, fora 1, fora 2]: todos na ficha dos dois jogos. */
  j: number[];
  /** Jogador da casa que não está em nenhuma ficha. */
  foraDaFicha: number;
}
let c: Contexto;

const mvp = (jogo: number, jogador: number | null, quem: { email: string } = MESA) => escrever('/api/admin/mvp', { jogo_id: jogo, jogador_id: jogador }, quem);
const erro = async (r: Response) => ((await r.json()) as { erro?: string }).erro;
const noD1 = async (jogo: number) =>
  (await env.DB.prepare('SELECT mvp_id AS mvp, mvp_por AS por, mvp_em AS em FROM jogos WHERE id = ?1').bind(jogo).first<{ mvp: number | null; por: string | null; em: string | null }>())!;
const mesa = async (jogo: number) =>
  (await (await pedir(`/api/admin/mesa?jogo=${jogo}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(MESA) } })).json()) as {
    mvp: { id: number; nome: string; por: string } | null;
    opcoesMvp: { id: number; nome: string }[];
  };
const boletim = async (jogo: number) =>
  (await (await pedir(`/api/admin/boletim?jogo=${jogo}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt(ADMIN) } })).json()) as {
    mvp: { id: number; nome: string; lado: string } | null;
  };
const meta = (html: string, prop: string) => new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`).exec(html)?.[1];

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await darPerfil('bar@exemplo.pt', 'bar');
  await darPerfil('rececao@exemplo.pt', 'rececao');
  await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
  esquecerFase();
  const g = (await env.DB.prepare("SELECT id, casa_id, fora_id FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number; casa_id: number; fora_id: number }>())!;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES ('MC1', ?1, 'Rui Manuel Casa Um', 7), ('MC2', ?1, 'Tiago Casa Dois', 8), ('MC3', ?1, 'Fora da Ficha', 9)").bind(g.casa_id),
    env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES ('MF1', ?1, 'Pedro Fora Um', 10), ('MF2', ?1, 'Nuno Fora Dois', 11)").bind(g.fora_id),
    env.DB.prepare("INSERT INTO jogos (ref, fase, inicio, casa_id, fora_id, estado) VALUES ('Q1', 'quartos', '2026-12-27T20:00:00Z', ?1, ?2, 'terminado')").bind(g.casa_id, g.fora_id),
    env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(g.id),
  ]);
  const ids = (await env.DB.prepare("SELECT id, ref FROM jogadores WHERE ref LIKE 'M%' ORDER BY ref").all<{ id: number; ref: string }>()).results;
  const id = (ref: string) => ids.find((x) => x.ref === ref)!.id;
  const elim = (await env.DB.prepare("SELECT id FROM jogos WHERE ref = 'Q1'").first<{ id: number }>())!.id;
  c = { grupos: g.id, elim, casa: g.casa_id, fora: g.fora_id, j: [id('MC1'), id('MC2'), id('MF1'), id('MF2')], foraDaFicha: id('MC3') };
  const ficha = env.DB.prepare(
    "INSERT INTO fichas (jogo_id, equipa_id, jogador_id, numero, criado_em, criado_por) VALUES (?1, ?2, ?3, NULL, '2026-12-26T20:00:00Z', 'mesa@exemplo.pt')",
  );
  await env.DB.batch(
    [c.grupos, c.elim].flatMap((jogo) => [
      ficha.bind(jogo, c.casa, c.j[0]),
      ficha.bind(jogo, c.casa, c.j[1]),
      ficha.bind(jogo, c.fora, c.j[2]),
      ficha.bind(jogo, c.fora, c.j[3]),
    ]),
  );
});
afterEach(() => vi.restoreAllMocks());

describe('MVP do jogo: quem grava e quando', () => {
  it('só o admin e a mesa podem gravar', async () => {
    expect((await mvp(c.grupos, c.j[0], { email: 'bar@exemplo.pt' })).status).toBe(403);
    expect((await mvp(c.grupos, c.j[0], { email: 'rececao@exemplo.pt' })).status).toBe(403);
    expect((await mvp(c.grupos, c.j[0], { email: 'ninguem@exemplo.pt' })).status).toBe(403);
    expect((await noD1(c.grupos)).mvp).toBeNull();
    expect((await mvp(c.grupos, c.j[0], MESA)).status).toBe(200);
    expect((await mvp(c.grupos, c.j[1], ADMIN)).status).toBe(200);
    const d = await noD1(c.grupos);
    expect(d.mvp).toBe(c.j[1]);
    expect(d.por).toBe('admin@exemplo.pt');
    expect(d.em).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('só com o jogo terminado', async () => {
    for (const estado of ['agendado', 'a-decorrer', 'intervalo']) {
      await env.DB.prepare('UPDATE jogos SET estado = ?2 WHERE id = ?1').bind(c.grupos, estado).run();
      const r = await mvp(c.grupos, c.j[0], ADMIN);
      expect(r.status, estado).toBe(409);
      expect(await erro(r)).toContain('terminar');
    }
    expect((await noD1(c.grupos)).mvp).toBeNull();
    expect((await mvp(999999, c.j[0])).status).toBe(404);
  });

  it('só jogadores da ficha (de qualquer das equipas); trocar e tirar, com auditoria só com ids', async () => {
    const r = await mvp(c.grupos, c.foraDaFicha);
    expect(r.status).toBe(400);
    expect(await erro(r)).toContain('ficha');
    expect((await mvp(c.grupos, 999999)).status).toBe(400);
    expect((await mvp(c.grupos, c.j[0])).status).toBe(200);
    // Repetir não muda nada.
    expect(await (await mvp(c.grupos, c.j[0])).json()).toEqual({ mvp: c.j[0], mudou: false });
    // Trocar para um jogador da outra equipa.
    expect((await mvp(c.grupos, c.j[2])).status).toBe(200);
    expect((await noD1(c.grupos)).mvp).toBe(c.j[2]);
    // Tirar.
    expect(await (await mvp(c.grupos, null)).json()).toEqual({ mvp: null, mudou: true });
    expect((await noD1(c.grupos)).mvp).toBeNull();
    const aud = (await env.DB.prepare("SELECT acao, antes, depois FROM auditoria WHERE acao LIKE 'mvp/%' ORDER BY id").all<{ acao: string; antes: string | null; depois: string | null }>()).results;
    expect(aud.map((a) => a.acao)).toEqual(['mvp/definir', 'mvp/trocar', 'mvp/tirar']);
    expect(JSON.parse(aud[1].antes!)).toEqual({ jogo_id: c.grupos, jogador: c.j[0] });
    expect(JSON.parse(aud[1].depois!)).toEqual({ jogo_id: c.grupos, jogador: c.j[2] });
    expect(aud.map((a) => `${a.antes}${a.depois}`).join()).not.toMatch(/Casa|Fora|Pedro|Rui/);
  });

  it('a mesa e o boletim mostram o MVP com o nome completo, também nos grupos', async () => {
    expect((await mesa(c.grupos)).opcoesMvp.map((o) => o.nome)).toEqual(expect.arrayContaining(['Rui Manuel Casa Um', 'Pedro Fora Um']));
    await mvp(c.grupos, c.j[0]);
    const m = await mesa(c.grupos);
    expect(m.mvp).toMatchObject({ id: c.j[0], nome: 'Rui Manuel Casa Um', por: 'mesa@exemplo.pt' });
    expect((await boletim(c.grupos)).mvp).toMatchObject({ id: c.j[0], nome: 'Rui Manuel Casa Um', lado: 'casa' });
    // Jogo por terminar: sem opções.
    await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(c.grupos).run();
    expect((await mesa(c.grupos)).opcoesMvp).toEqual([]);
  });

  it('um MVP que sai da ficha deixa de contar', async () => {
    await mvp(c.elim, c.j[0]);
    await env.DB.prepare('DELETE FROM fichas WHERE jogo_id = ?1 AND jogador_id = ?2').bind(c.elim, c.j[0]).run();
    expect((await mesa(c.elim)).mvp).toBeNull();
    const t = (await (await pedir('/api/torneio')).json()) as { jogos: { id: number; mvp?: number }[] };
    expect(t.jogos.find((j) => j.id === c.elim)!.mvp).toBeUndefined();
  });

  it('apagar os dados de teste funciona com um MVP num jogo de teste', async () => {
    expect((await escrever('/api/admin/teste/carregar', { conjunto: 'jogo' }, ADMIN)).status).toBeLessThan(300);
    const j = (await env.DB.prepare('SELECT id FROM jogos WHERE teste = 1').first<{ id: number }>())!.id;
    const p = (await env.DB.prepare('SELECT id, equipa_id FROM jogadores WHERE teste = 1').first<{ id: number; equipa_id: number }>())!;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO fichas (jogo_id, equipa_id, jogador_id, criado_em, criado_por, teste) VALUES (?1, ?2, ?3, '2026-12-26T20:00:00Z', 'x', 1)").bind(j, p.equipa_id, p.id),
      env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(j),
    ]);
    expect((await mvp(j, p.id)).status).toBe(200);
    expect((await escrever('/api/admin/teste/apagar', {}, ADMIN)).status).toBe(200);
    expect((await env.DB.prepare('SELECT count(*) AS n FROM jogadores WHERE teste = 1').first<{ n: number }>())!.n).toBe(0);
  });
});

describe('MVP do jogo: o que sai para o público', () => {
  it('jogo dos grupos: o MVP não sai em nenhuma resposta pública (cópia, API, páginas, meta)', async () => {
    const paginas = ['/jogos/g01', `/jogadores/${c.j[0]}`, `/jogadores/${c.j[2]}`];
    const htmlAntes = await Promise.all(paginas.map(async (p) => (await pedir(p)).text()));
    await mvp(c.grupos, c.j[0]);
    expect((await noD1(c.grupos)).mvp).toBe(c.j[0]);
    // A cópia pronta (o que o Durable Object guarda e serve).
    const { texto } = await env.AO_VIVO.get(env.AO_VIVO.idFromName('torneio')).copiaPronta();
    const copia = JSON.parse(texto) as { dados: { jogos: { id: number; mvp?: number }[] } };
    expect(copia.dados.jogos.find((j) => j.id === c.grupos)).not.toHaveProperty('mvp');
    expect(texto).not.toMatch(/mvp/i);
    // API pública.
    for (const caminho of ['/api/torneio', '/api/jogo/g01', `/api/jogador/${c.j[0]}`, '/api/calendario/g01.ics']) {
      const r = await pedir(caminho);
      expect(r.status, caminho).toBe(200);
      expect(await r.text(), caminho).not.toMatch(/mvp/i);
    }
    // Páginas: o HTML (com título e meta de partilha) fica exatamente igual ao de antes do MVP.
    for (const [i, caminho] of paginas.entries()) {
      const html = await (await pedir(caminho)).text();
      expect(meta(html, 'og:description'), caminho).not.toMatch(/mvp/i);
      expect(meta(html, 'og:title'), caminho).not.toMatch(/mvp/i);
      expect(html, caminho).toBe(htmlAntes[i]);
    }
    // Nem na pré-visualização do administrador (lê a D1 com o mesmo filtro).
    const cookie = ((await escrever('/api/admin/previsualizacao', { fase: 'torneio' }, { chave: null })).headers.get('Set-Cookie') ?? '').split(';')[0];
    const prev = await pedir('/api/torneio', { headers: { Cookie: cookie } });
    expect(await prev.text()).not.toMatch(/mvp/i);
  });

  it('eliminatória: o MVP sai na API, na cópia e na descrição de partilha (nome curto e equipa)', async () => {
    await mvp(c.elim, c.j[2]);
    const t = (await (await pedir('/api/torneio')).json()) as { jogos: { id: number; mvp?: number }[]; jogadores: { id: number; nome: string }[]; equipas: { id: number; nome: string }[] };
    expect(t.jogos.find((j) => j.id === c.elim)!.mvp).toBe(c.j[2]);
    expect(t.jogos.find((j) => j.id === c.grupos)).not.toHaveProperty('mvp');
    const curto = t.jogadores.find((p) => p.id === c.j[2])!.nome;
    expect(curto).not.toBe('Pedro Fora Um');
    const equipa = t.equipas.find((e) => e.id === c.fora)!.nome;
    const html = await (await pedir('/jogos/q1')).text();
    expect(meta(html, 'og:description')).toContain(`MVP: ${curto} (${equipa})`);
    expect(html).not.toContain('Pedro Fora Um');
    const { texto } = await env.AO_VIVO.get(env.AO_VIVO.idFromName('torneio')).copiaPronta();
    expect((JSON.parse(texto) as { dados: { jogos: { id: number; mvp?: number }[] } }).dados.jogos.find((j) => j.id === c.elim)!.mvp).toBe(c.j[2]);
  });

  it('gravar o MVP invalida a cópia pronta e avisa o direto (nova versão)', async () => {
    const dobj = env.AO_VIVO.get(env.AO_VIVO.idFromName('torneio'));
    const antes = (await dobj.copiaPronta()).versao;
    await mvp(c.elim, c.j[0]);
    const depois = await dobj.copiaPronta();
    expect(depois.versao).toBeGreaterThan(antes);
    expect(depois.texto).toContain(`"mvp":${c.j[0]}`);
  });
});
