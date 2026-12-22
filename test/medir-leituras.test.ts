// Mede as linhas lidas na D1 por pedido, em cada rota (só com MEDIR=1; não faz parte da bateria).
// Dados parecidos com os reais: as equipas e o calendário, ~200 jogadores, fichas e acontecimentos
// em 6 jogos terminados. Escreve uma tabela (rota, linhas lidas no 1.º pedido, no 2.º pedido).
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { darPerfil, jwt, pedirComCopia as pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

let linhas = 0;
function contarLeituras() {
  const db = env.DB as D1Database & { __medido?: boolean };
  if (db.__medido) return;
  db.__medido = true;
  const conta = (r: unknown) => {
    const m = (r as { meta?: { rows_read?: number } })?.meta;
    if (m?.rows_read) linhas += m.rows_read;
    return r;
  };
  const embrulhar = (st: D1PreparedStatement): D1PreparedStatement => {
    const o = st as D1PreparedStatement & { __e?: boolean };
    if (o.__e) return st;
    o.__e = true;
    const bind = st.bind.bind(st);
    const all = st.all.bind(st);
    const first = st.first.bind(st);
    const run = st.run.bind(st);
    const raw = st.raw.bind(st);
    o.bind = (...a: unknown[]) => embrulhar(bind(...a));
    o.all = (async () => conta(await all())) as typeof st.all;
    o.run = (async () => conta(await run())) as typeof st.run;
    // first e raw não dão meta: mede-se pelo all equivalente.
    o.first = (async (col?: string) => {
      const r = await all();
      conta(r);
      const x = (r.results[0] ?? null) as Record<string, unknown> | null;
      return col ? (x?.[col] ?? null) : x;
    }) as typeof st.first;
    void first;
    void raw;
    return o;
  };
  const prepare = db.prepare.bind(db);
  const batch = db.batch.bind(db);
  db.prepare = (q: string) => embrulhar(prepare(q));
  db.batch = (async (sts: D1PreparedStatement[]) => {
    const r = await batch(sts);
    for (const x of r) conta(x);
    return r;
  }) as typeof db.batch;
}

describe.skipIf(!(env as unknown as { MEDIR?: string }).MEDIR)('Linhas lidas por pedido', () => {
  it('mede cada rota', async () => {
    await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    esquecerFase();
    simularAccess();
    await darPerfil('admin@exemplo.pt', 'admin');
    const equipas = (await env.DB.prepare('SELECT id, slug FROM equipas WHERE teste = 0').all<{ id: number; slug: string }>()).results;
    const ins: D1PreparedStatement[] = [];
    for (const e of equipas)
      for (let n = 1; n <= 15; n++)
        ins.push(env.DB.prepare('INSERT INTO jogadores (ref, equipa_id, nome, nome_curto, numero) VALUES (?1, ?2, ?3, ?3, ?4)').bind(`M${e.id}-${n}`, e.id, `Jogador ${e.id} ${n}`, n));
    await env.DB.batch(ins);
    const jogos = (await env.DB.prepare("SELECT id, ref, casa_id, fora_id FROM jogos WHERE teste = 0 AND fase = 'grupos' ORDER BY inicio LIMIT 6").all<{ id: number; ref: string; casa_id: number; fora_id: number }>()).results;
    for (const g of jogos) {
      const fichas = [g.casa_id, g.fora_id].map((eq) =>
        env.DB.prepare("INSERT INTO fichas (jogo_id, equipa_id, jogador_id, numero, criado_em, criado_por) SELECT ?1, ?2, id, numero, 'x', 'm' FROM jogadores WHERE equipa_id = ?2 AND numero <= 12").bind(g.id, eq),
      );
      const evs = [1, 2, 3, 4, 5, 6, 7, 8].map((k) =>
        env.DB.prepare("INSERT INTO eventos (jogo_id, tipo, equipa_id, jogador_id, minuto, criado_em, criado_por) SELECT ?1, ?2, ?3, id, ?4, 'x', 'm' FROM jogadores WHERE equipa_id = ?3 AND numero = ?5")
          .bind(g.id, k % 4 === 0 ? 'amarelo' : 'golo', k % 2 ? g.casa_id : g.fora_id, k * 4, k),
      );
      await env.DB.batch([...fichas, ...evs, env.DB.prepare("UPDATE jogos SET estado = 'terminado' WHERE id = ?1").bind(g.id)]);
    }
    const jogador = (await env.DB.prepare('SELECT id FROM jogadores WHERE equipa_id = ?1 AND numero = 1').bind(jogos[0].casa_id).first<{ id: number }>())!.id;
    const slug = equipas.find((e) => e.id === jogos[0].casa_id)!.slug;
    const token = await jwt({ email: 'admin@exemplo.pt' });
    const adm = { headers: { 'Cf-Access-Jwt-Assertion': token } };
    for (const q of [
      'SELECT id, nome, slug, sigla, cor, grupo, posicao_grupo AS posicao FROM equipas WHERE 1 = 1 AND teste = 0 ORDER BY grupo, posicao_grupo, nome',
      'SELECT id, ref, fase, grupo, jornada, inicio, casa_id AS casa, fora_id AS fora, casa_origem, fora_origem, estado, local, relogio, teste FROM jogos WHERE 1 = 1 AND teste = 0 ORDER BY inicio, id',
      "SELECT e.id, e.jogo_id, e.tipo, e.equipa_id, e.jogador_id, e.minuto, e.segundo_amarelo FROM eventos e WHERE e.tipo <> 'anulacao' AND e.teste = 0 AND NOT EXISTS (SELECT 1 FROM eventos a WHERE a.anula_id = e.id) ORDER BY e.id",
      'SELECT id, equipa_id AS equipa, nome, nome_curto, numero, CASE WHEN autoriza_imagem = 1 THEN foto END AS foto, posicao FROM jogadores WHERE 1 = 1 AND teste = 0 ORDER BY equipa_id, numero IS NULL, numero, nome',
      "SELECT chave, valor FROM config WHERE chave IN ('eliminatorias', 'sorteio-desempate')",
      'SELECT equipa_id AS equipa, sum(quantidade) AS pontos FROM cervejas WHERE 1 = 1 AND teste = 0 GROUP BY equipa_id',
      'SELECT jogo_id AS jogo, equipa_id AS equipa, jogador_id AS jogador, numero, criado_em AS em FROM fichas WHERE 1 = 1 AND teste = 0 ORDER BY jogo_id, equipa_id, numero IS NULL, numero, jogador_id',
    ]) {
      const r = await env.DB.prepare(q).all();
      console.log('CONSULTA', String(r.meta.rows_read).padStart(5), String(r.results.length).padStart(5), q.slice(0, 70));
    }
    contarLeituras();
    const rotas: [string, RequestInit?][] = [
      ['/api/torneio'],
      [`/api/torneio?v=${Date.now()}`],
      ['/api/estado'],
      [`/jogos/${jogos[0].ref.toLowerCase()}`],
      [`/equipas/${slug}`],
      ['/grupos/a'],
      [`/jogadores/${jogador}`],
      [`/api/jogador/${jogador}`],
      [`/api/jogo/${jogos[0].ref.toLowerCase()}`],
      ['/jogadores/999999'],
      ['/api/cores.css'],
      [`/api/admin/mesa?jogo=${jogos[0].id}`, adm],
      ['/api/admin/mesa', adm],
      [`/api/admin/rececao?jogo=${jogos[0].id}`, adm],
      ['/api/admin/bar', adm],
    ];
    const tabela: string[] = [];
    for (const [r, init] of rotas) {
      const medidas: number[] = [];
      for (let i = 0; i < 2; i++) {
        linhas = 0;
        const resp = await pedir(r, init);
        await resp.arrayBuffer();
        medidas.push(linhas);
      }
      tabela.push(`${r.replace(/\?v=\d+/, '?v=<nova>').padEnd(36)} ${String(medidas[0]).padStart(6)} ${String(medidas[1]).padStart(6)}`);
    }
    console.log(`\nROTA                                 1.º    2.º\n${tabela.join('\n')}\n`);
    expect(tabela.length).toBe(rotas.length);
  });
});
