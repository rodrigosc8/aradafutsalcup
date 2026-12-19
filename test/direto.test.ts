// Classificação em direto: além da definitiva (só jogos terminados), cada grupo com jogos a decorrer
// tem a provisória, com o resultado do momento e os mesmos desempates, e a variação de lugares.
// Quando o jogo termina, fica definitiva (sem provisória). As eliminatórias usam só a definitiva.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PROPOSTA } from '../worker/eliminatorias-base';
import { esquecerFase } from '../worker/fase';
import { darPerfil, escrever, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const MESA = { email: 'mesa@exemplo.pt' };
const chave = () => crypto.randomUUID().replaceAll('-', '');

interface JogoT {
  id: number;
  casa: number;
  fora: number;
}
interface Linha {
  equipa: number;
  jogos: number;
  pontos: number;
  golosMarcados: number;
  variacao?: number;
}
interface GrupoT {
  grupo: string;
  linhas: Linha[];
  provisoria: Linha[] | null;
  emJogo: number[];
}
/** Jogos do grupo B, pela ordem do calendário. */
let jogosB: JogoT[];

const estado = (id: number, e: string) => env.DB.prepare('UPDATE jogos SET estado = ?1 WHERE id = ?2').bind(e, id).run();
const golo = async (j: JogoT, equipa: number) => {
  const k = chave();
  const r = await escrever('/api/admin/eventos', { chave: k, jogo_id: j.id, tipo: 'golo-sem-marcador', equipa_id: equipa, jogador_id: null, minuto: 3 }, MESA);
  expect(r.status).toBe(201);
  return k;
};
let volta = 0;
const torneio = async () =>
  (await (await pedir(`/api/torneio?v=${Date.now() + ++volta}`)).json()) as {
    grupos: GrupoT[];
    eliminatorias: { repescagem: { linhas: Linha[]; provisoria: Linha[] | null } | null } | null;
  };
const grupoB = async () => (await torneio()).grupos.find((g) => g.grupo === 'B')!;
const ordem = (l: Linha[]) => l.map((x) => x.equipa);

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
  esquecerFase();
  jogosB = (
    await env.DB.prepare("SELECT id, casa_id AS casa, fora_id AS fora FROM jogos WHERE grupo = 'B' AND fase = 'grupos' AND teste = 0 ORDER BY inicio, id").all<JogoT>()
  ).results;
});
afterEach(() => vi.restoreAllMocks());

describe('Classificação em direto', () => {
  it('sem jogos a decorrer: só a definitiva', async () => {
    const g = await grupoB();
    expect(g.provisoria).toBeNull();
    expect(g.emJogo).toEqual([]);
  });

  it('um golo que troca posições: a provisória sobe a equipa e marca a variação; a definitiva não muda', async () => {
    const [j1, j2] = [jogosB[0], jogosB.find((j) => ![jogosB[0].casa, jogosB[0].fora].includes(j.casa) && ![jogosB[0].casa, jogosB[0].fora].includes(j.fora))!];
    // J1 terminado: a casa ganha 1–0.
    await estado(j1.id, 'a-decorrer');
    await golo(j1, j1.casa);
    await estado(j1.id, 'terminado');
    const antes = await grupoB();
    expect(antes.linhas[0].equipa).toBe(j1.casa);
    // J2 a decorrer: a equipa de fora marca 2.
    await estado(j2.id, 'a-decorrer');
    await golo(j2, j2.fora);
    await golo(j2, j2.fora);
    const g = await grupoB();
    expect(ordem(g.linhas)).toEqual(ordem(antes.linhas));
    expect(g.provisoria).not.toBeNull();
    expect(g.provisoria![0].equipa).toBe(j2.fora);
    expect(g.provisoria![0]).toMatchObject({ jogos: 1, pontos: 3, golosMarcados: 2 });
    const antesFora = antes.linhas.findIndex((l) => l.equipa === j2.fora);
    expect(g.provisoria![0].variacao).toBe(antesFora);
    expect(g.provisoria!.find((l) => l.equipa === j1.casa)!.variacao).toBe(-1);
    expect(g.emJogo.sort()).toEqual([j2.casa, j2.fora].sort());
    // Termina: fica definitiva e a provisória desaparece.
    await estado(j2.id, 'terminado');
    const fim = await grupoB();
    expect(fim.provisoria).toBeNull();
    expect(fim.linhas[0].equipa).toBe(j2.fora);
  });

  it('empate em direto (0–0 e no intervalo): as duas equipas com 1 ponto na provisória', async () => {
    const j = jogosB[0];
    await estado(j.id, 'a-decorrer');
    const g = await grupoB();
    for (const e of [j.casa, j.fora]) expect(g.provisoria!.find((l) => l.equipa === e)).toMatchObject({ jogos: 1, pontos: 1 });
    expect(g.linhas.every((l) => l.jogos === 0)).toBe(true);
    await estado(j.id, 'intervalo');
    expect((await grupoB()).provisoria).not.toBeNull();
  });

  it('dois jogos do mesmo grupo ao mesmo tempo contam os dois', async () => {
    const j1 = jogosB[0];
    const j2 = jogosB.find((j) => ![j1.casa, j1.fora].includes(j.casa) && ![j1.casa, j1.fora].includes(j.fora))!;
    await estado(j1.id, 'a-decorrer');
    await estado(j2.id, 'a-decorrer');
    await golo(j1, j1.fora);
    await golo(j2, j2.casa);
    await golo(j2, j2.casa);
    const g = await grupoB();
    expect(g.provisoria!.map((l) => [l.equipa, l.pontos])).toEqual([
      [j2.casa, 3],
      [j1.fora, 3],
      [j1.casa, 0],
      [j2.fora, 0],
    ]);
    expect(g.emJogo).toHaveLength(4);
  });

  it('desfazer um golo repõe a ordem', async () => {
    const j = jogosB[0];
    await estado(j.id, 'a-decorrer');
    await golo(j, j.casa);
    const k = await golo(j, j.fora);
    await golo(j, j.fora);
    expect((await grupoB()).provisoria![0].equipa).toBe(j.fora);
    expect((await escrever('/api/admin/eventos', { anula_chave: k }, MESA)).status).toBe(201);
    const g = await grupoB();
    // 1–1: empatadas em tudo; a ordem volta à de antes (posição no grupo), sem variação.
    expect(g.provisoria!.map((l) => l.pontos).slice(0, 2)).toEqual([1, 1]);
    expect(g.provisoria!.every((l) => l.variacao === 0)).toBe(true);
  });

  it('as eliminatórias usam só a definitiva; a repescagem tem também a versão provisória', async () => {
    // Regra publicada (a mesma forma da proposta da comissão): passam 3 do A, 2 do B, 2 do C e o melhor 3.º de B e C.
    const guardar = await escrever('/api/admin/eliminatorias/guardar', { regra: PROPOSTA, publicar: true });
    expect(guardar.status).toBe(200);
    const j = jogosB[0];
    await estado(j.id, 'a-decorrer');
    await golo(j, j.casa);
    const t = await torneio();
    expect(t.eliminatorias!.repescagem!.provisoria).not.toBeNull();
    expect(t.eliminatorias!.repescagem!.linhas.every((l) => l.jogos === 0)).toBe(true);
    // Nenhum lugar das eliminatórias preenchido com um jogo a decorrer.
    const q = await env.DB.prepare("SELECT count(*) AS n FROM jogos WHERE fase <> 'grupos' AND (casa_id IS NOT NULL OR fora_id IS NOT NULL)").first<{ n: number }>();
    expect(q!.n).toBe(0);
  });
});
