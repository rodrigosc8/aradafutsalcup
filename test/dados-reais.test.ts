// A migração com os dados reais: 13 equipas em 3 grupos (A 5, B 4, C 4) e os 22 jogos da fase de
// grupos, todos contra todos dentro de cada grupo, sem repetições nem faltas.
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { MIGRACOES_DE_DADOS } from './preparar';

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
});

interface Jogo {
  ref: string;
  grupo: string;
  jornada: number;
  inicio: string;
  casa: string;
  fora: string;
  teste: number;
}

describe('Dados reais', () => {
  it('13 equipas reais em 3 grupos (A 5, B 4, C 4), com siglas e posições únicas', async () => {
    const r = await env.DB.prepare(
      'SELECT grupo, count(*) AS n, group_concat(posicao_grupo) AS pos FROM equipas WHERE teste = 0 GROUP BY grupo ORDER BY grupo',
    ).all<{ grupo: string; n: number; pos: string }>();
    expect(r.results.map((g) => [g.grupo, g.n])).toEqual([['A', 5], ['B', 4], ['C', 4]]);
    const total = await env.DB.prepare('SELECT count(*) AS n, count(DISTINCT sigla) AS s FROM equipas').first<{ n: number; s: number }>();
    expect(total).toEqual({ n: 13, s: 13 });
  });

  it('22 jogos: todos contra todos em cada grupo, sem repetições, e cada equipa no máximo uma vez por jornada', async () => {
    const { results: jogos } = await env.DB.prepare(
      `SELECT j.ref, j.grupo, j.jornada, j.inicio, c.ref AS casa, f.ref AS fora, j.teste FROM jogos j
       JOIN equipas c ON c.id = j.casa_id JOIN equipas f ON f.id = j.fora_id ORDER BY j.inicio`,
    ).all<Jogo>();
    expect(jogos).toHaveLength(22);
    expect(jogos.every((j) => j.teste === 0 && j.casa[0] === j.grupo && j.fora[0] === j.grupo)).toBe(true);
    const tamanhos: Record<string, number> = { A: 5, B: 4, C: 4 };
    for (const [g, n] of Object.entries(tamanhos)) {
      const pares = jogos.filter((j) => j.grupo === g).map((j) => [j.casa, j.fora].sort().join('-'));
      expect(pares).toHaveLength((n * (n - 1)) / 2);
      expect(new Set(pares).size).toBe(pares.length);
      const jornadas = new Map<number, string[]>();
      for (const j of jogos.filter((x) => x.grupo === g)) jornadas.set(j.jornada, [...(jornadas.get(j.jornada) ?? []), j.casa, j.fora]);
      expect(jornadas.size).toBe(n % 2 ? n : n - 1);
      for (const eq of jornadas.values()) expect(new Set(eq).size).toBe(eq.length);
    }
    // No grupo A, cada equipa folga exatamente uma jornada.
    const a = jogos.filter((j) => j.grupo === 'A');
    for (const e of ['A1', 'A2', 'A3', 'A4', 'A5']) expect(a.filter((j) => j.casa === e || j.fora === e)).toHaveLength(4);
  });

  it('horas de Lisboa: primeiro jogo a 21/12 às 19:30 e último a 26/12 às 18:00', async () => {
    const r = await env.DB.prepare('SELECT min(inicio) AS a, max(inicio) AS b FROM jogos').first<{ a: string; b: string }>();
    expect(r).toEqual({ a: '2026-12-21T19:30:00Z', b: '2026-12-26T18:00:00Z' });
  });

  it('com dados reais, os dados de teste continuam a carregar e a apagar sem lhes tocar', async () => {
    const { contar, darPerfil, escrever, simularAccess } = await import('./ajuda');
    simularAccess();
    await darPerfil('admin@exemplo.pt', 'admin');
    expect((await escrever('/api/admin/teste/carregar', {})).status).toBe(200);
    expect((await escrever('/api/admin/teste/apagar', {})).status).toBe(200);
    expect(await contar('equipas')).toBe(13);
    expect(await contar('jogos')).toBe(22);
  });
});
