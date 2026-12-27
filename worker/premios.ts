// 27/12: prémios do torneio (só admin, nomes completos). Uma tabela por categoria, pela ordem de cada
// critério; os empates ficam à vista (quem decide é a organização). Tudo sai da mesma leitura do site
// (lerTorneioCompleto), por isso os jogos anulados e a equipa desclassificada já estão de fora.
// Contam só os jogos terminados.
import type { Env } from './tipos';
import { cartao, lerTorneioCompleto } from './torneio';

export interface Premios {
  guardaRedes: { jogador: number; nome: string; equipa: number; jogos: number; cleanSheets: number; sofridos: number; partilhados: number }[];
  /** Jogos terminados em que uma equipa não tinha nenhum GR marcado na ficha (não dão clean sheet). */
  semGuardaRedes: { jogo: string; equipa: number }[];
  fairPlay: { equipa: number; jogos: number; amarelos: number; vermelhos: number; pontos: number; brancos: number }[];
  marcadores: { jogador: number; nome: string; equipa: number; golos: number; jogos: number }[];
  mvps: { jogador: number; nome: string; equipa: number; mvps: number }[];
  /** Jogos terminados sem MVP escolhido. */
  semMvp: string[];
  taca: { equipa: number; pontos: number }[];
  brancosJogadores: { jogador: number; nome: string; equipa: number; brancos: number }[];
  brancosEquipas: { equipa: number; aEquipa: number; dosJogadores: number; total: number }[];
  equipas: { id: number; nome: string; sigla: string }[];
}

export async function lerPremios(env: Env): Promise<Premios> {
  const t = await lerTorneioCompleto(env, false);
  const { dados, extras } = t;
  const [gr, nm, mv] = await env.DB.batch([
    env.DB.prepare('SELECT jogo_id AS jogo, equipa_id AS equipa, jogador_id AS jogador FROM fichas WHERE guarda_redes = 1 AND teste = 0'),
    env.DB.prepare('SELECT id, nome FROM jogadores WHERE teste = 0'),
    env.DB.prepare('SELECT id, mvp_id AS mvp FROM jogos WHERE teste = 0 AND mvp_id IS NOT NULL'),
  ]);
  // Só os jogadores que o site conhece (os da equipa desclassificada já saíram), com o nome completo.
  const visiveis = new Map(dados.jogadores.map((p) => [p.id, p]));
  const nomes = new Map((nm.results as { id: number; nome: string }[]).map((x) => [x.id, x.nome]));
  const nome = (id: number) => nomes.get(id) ?? '?';
  const terminados = dados.jogos.filter((j) => j.estado === 'terminado' && j.casa !== null && j.fora !== null);
  const idsTerminados = new Set(terminados.map((j) => j.id));
  const evs = extras.eventos.filter((e) => idsTerminados.has(e.jogo));

  // 1. Guarda-redes: clean sheet = a equipa não sofreu golos no tempo regulamentar nem no prolongamento
  // (os penáltis do desempate não contam: são outro tipo de acontecimento e outra parte do jogo).
  const sofridos = (jogo: number, equipa: number) =>
    evs.filter(
      (e) =>
        e.jogo === jogo &&
        e.periodo !== 'penaltis' &&
        (((e.tipo === 'golo' || e.tipo === 'golo-sem-marcador') && e.equipa !== equipa) || (e.tipo === 'autogolo' && e.equipa === equipa)),
    ).length;
  const linhasGr = (gr.results as { jogo: number; equipa: number; jogador: number }[]).filter((l) => idsTerminados.has(l.jogo) && visiveis.has(l.jogador));
  const porJogoEquipa = new Map<string, number>();
  for (const l of linhasGr) porJogoEquipa.set(`${l.jogo}:${l.equipa}`, (porJogoEquipa.get(`${l.jogo}:${l.equipa}`) ?? 0) + 1);
  const grs = new Map<number, Premios['guardaRedes'][number]>();
  for (const l of linhasGr) {
    const s = sofridos(l.jogo, l.equipa);
    const x = grs.get(l.jogador) ?? { jogador: l.jogador, nome: nome(l.jogador), equipa: l.equipa, jogos: 0, cleanSheets: 0, sofridos: 0, partilhados: 0 };
    x.jogos++;
    x.sofridos += s;
    if (s === 0) x.cleanSheets++;
    if ((porJogoEquipa.get(`${l.jogo}:${l.equipa}`) ?? 0) > 1) x.partilhados++;
    grs.set(l.jogador, x);
  }
  const guardaRedes = [...grs.values()].sort(
    (a, b) => b.cleanSheets - a.cleanSheets || a.sofridos * b.jogos - b.sofridos * a.jogos || a.nome.localeCompare(b.nome, 'pt'),
  );
  const semGuardaRedes = terminados.flatMap((j) =>
    [j.casa!, j.fora!].filter((eq) => !porJogoEquipa.has(`${j.id}:${eq}`)).map((equipa) => ({ jogo: j.ref ?? String(j.id), equipa })),
  );

  // 2. Fair-play por equipa: amarelo 1 (o 2.º amarelo também conta como amarelo: 1 + 1), vermelho
  // direto 3, como na classificação. Os brancos não mexem nos pontos; servem para desempatar.
  const equipasEmJogo = dados.equipas.filter((e) => !e.desclassificada && e.grupo !== null);
  const brancosJ = extras.brancos.filter((b) => idsTerminados.has(b.jogo));
  const brancosE = extras.brancosEquipa.filter((b) => idsTerminados.has(b.jogo));
  const equipaDe = (jogador: number) => visiveis.get(jogador)?.equipa;
  const fairPlay = equipasEmJogo
    .map((e) => {
      const deles = evs.filter((x) => x.equipa === e.id);
      const amarelos = deles.filter((x) => cartao({ tipo: x.tipo, segundo_amarelo: x.segundo }) === 'amarelo').length;
      const vermelhos = deles.filter((x) => cartao({ tipo: x.tipo, segundo_amarelo: x.segundo }) === 'vermelho').length;
      const brancos = brancosJ.filter((b) => equipaDe(b.jogador) === e.id).length + brancosE.filter((b) => b.equipa === e.id).length;
      return { equipa: e.id, jogos: terminados.filter((j) => j.casa === e.id || j.fora === e.id).length, amarelos, vermelhos, pontos: amarelos + 3 * vermelhos, brancos };
    })
    // Só quem já jogou. Pontos por jogo, do menor para o maior (exato: a/b < c/d ⇔ a·d < c·b); depois mais brancos.
    .filter((f) => f.jogos > 0)
    .sort((a, b) => a.pontos * b.jogos - b.pontos * a.jogos || b.brancos - a.brancos);

  // 3. Melhor marcador: golos (não autogolos nem penáltis do desempate) e jogos em que esteve na ficha
  // (sem ficha da equipa nesse jogo, conta o jogo da equipa).
  const fichasTerminadas = extras.fichas.filter(([jogo]) => idsTerminados.has(jogo));
  const comFicha = new Set(fichasTerminadas.map(([jogo, equipa]) => `${jogo}:${equipa}`));
  const jogosDe = (jogador: number, equipa: number) =>
    terminados.filter((j) => {
      if (j.casa !== equipa && j.fora !== equipa) return false;
      return comFicha.has(`${j.id}:${equipa}`) ? fichasTerminadas.some(([jogo, , p]) => jogo === j.id && p === jogador) : true;
    }).length;
  const golos = new Map<number, number>();
  for (const e of evs) if (e.tipo === 'golo' && e.jogador !== null && e.periodo !== 'penaltis') golos.set(e.jogador, (golos.get(e.jogador) ?? 0) + 1);
  const marcadores = [...golos]
    .filter(([id]) => visiveis.has(id))
    .map(([id, n]) => ({ jogador: id, nome: nome(id), equipa: equipaDe(id)!, golos: n, jogos: jogosDe(id, equipaDe(id)!) }))
    .sort((a, b) => b.golos - a.golos || a.nome.localeCompare(b.nome, 'pt'));

  // 4. MVPs: todos os jogos terminados (também os dos grupos, que o site nunca mostra).
  const mvpPorJogo = new Map((mv.results as { id: number; mvp: number }[]).map((x) => [x.id, x.mvp]));
  const nMvp = new Map<number, number>();
  const semMvp: string[] = [];
  for (const j of terminados) {
    const p = mvpPorJogo.get(j.id);
    const eq = p !== undefined ? equipaDe(p) : undefined;
    if (p !== undefined && eq !== undefined && (eq === j.casa || eq === j.fora)) nMvp.set(p, (nMvp.get(p) ?? 0) + 1);
    else semMvp.push(j.ref ?? String(j.id));
  }
  const mvps = [...nMvp]
    .map(([id, n]) => ({ jogador: id, nome: nome(id), equipa: equipaDe(id)!, mvps: n }))
    .sort((a, b) => b.mvps - a.mvps || a.nome.localeCompare(b.nome, 'pt'));

  // 6. Cartões brancos: por jogador e por equipa (à equipa + dos jogadores).
  const nBrancos = new Map<number, number>();
  for (const b of brancosJ) if (visiveis.has(b.jogador)) nBrancos.set(b.jogador, (nBrancos.get(b.jogador) ?? 0) + 1);
  const brancosJogadores = [...nBrancos]
    .map(([id, n]) => ({ jogador: id, nome: nome(id), equipa: equipaDe(id)!, brancos: n }))
    .sort((a, b) => b.brancos - a.brancos || a.nome.localeCompare(b.nome, 'pt'));
  const brancosEquipas = equipasEmJogo
    .map((e) => {
      const aEquipa = brancosE.filter((b) => b.equipa === e.id).length;
      const dosJogadores = brancosJ.filter((b) => equipaDe(b.jogador) === e.id).length;
      return { equipa: e.id, aEquipa, dosJogadores, total: aEquipa + dosJogadores };
    })
    .filter((x) => x.total > 0)
    .sort((a, b) => b.total - a.total || b.aEquipa - a.aEquipa);

  return {
    guardaRedes,
    semGuardaRedes,
    fairPlay,
    marcadores,
    mvps,
    semMvp,
    taca: dados.taca,
    brancosJogadores,
    brancosEquipas,
    equipas: dados.equipas.map((e) => ({ id: e.id, nome: e.nome, sigla: e.sigla })),
  };
}
