// Ordem da cronologia (página pública/API, boletim e mesa): parte do jogo e minuto; nos penáltis, a
// ordem de registo. Uma final com as duas equipas intercaladas, prolongamento (1.ª e 2.ª parte) e
// penáltis, registada fora de ordem (correções feitas mais tarde).
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { compararEventos, ordenarEventos } from '../worker/ordem-eventos';
import { darPerfil, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

/** Os registos pela ordem em que a mesa os fez: [nome, tipo, lado, minuto, parte]. */
const REGISTOS = [
  ['casa-s25', 'golo', 'casa', 25, 'segunda'],
  ['fora-p3', 'golo', 'fora', 3, 'primeira'],
  ['casa-pr44', 'golo', 'casa', 44, 'prolongamento'],
  ['casa-p12', 'amarelo', 'casa', 12, 'primeira'],
  ['pen1-casa', 'penalti-marcado', 'casa', 50, 'penaltis'],
  ['fora-pr42', 'golo', 'fora', 42, 'prolongamento'],
  ['fora-i20', 'amarelo', 'fora', 20, 'intervalo'],
  ['pen2-fora', 'penalti-falhado', 'fora', 50, 'penaltis'],
  ['casa-p3', 'golo', 'casa', 3, 'primeira'],
  ['pen3-casa', 'penalti-marcado', 'casa', 50, 'penaltis'],
] as const;
const ESPERADA = ['fora-p3', 'casa-p3', 'casa-p12', 'fora-i20', 'casa-s25', 'fora-pr42', 'casa-pr44', 'pen1-casa', 'pen2-fora', 'pen3-casa'];

let nomeDe: Map<number, string>;

beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('admin@exemplo.pt', 'admin');
  await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
  esquecerFase();
  const g = (await env.DB.prepare("SELECT casa_id AS casa, fora_id AS fora FROM jogos WHERE ref = 'G01'").first<{ casa: number; fora: number }>())!;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES ('OC1', ?1, 'Casa Um', 7), ('OF1', ?2, 'Fora Um', 9)").bind(g.casa, g.fora),
    env.DB.prepare("INSERT INTO jogos (ref, fase, inicio, casa_id, fora_id, estado) VALUES ('F', 'final', '2026-12-27T15:45:00Z', ?1, ?2, 'terminado')").bind(g.casa, g.fora),
  ]);
  const jogo = (await env.DB.prepare("SELECT id FROM jogos WHERE ref = 'F'").first<{ id: number }>())!.id;
  const jogador = async (ref: string) => (await env.DB.prepare('SELECT id FROM jogadores WHERE ref = ?1').bind(ref).first<{ id: number }>())!.id;
  const quem = { casa: { equipa: g.casa, jogador: await jogador('OC1') }, fora: { equipa: g.fora, jogador: await jogador('OF1') } };
  nomeDe = new Map();
  // Um de cada vez: o id é a ordem de registo.
  for (const [nome, tipo, lado, minuto, periodo] of REGISTOS) {
    const r = await env.DB.prepare(
      "INSERT INTO eventos (jogo_id, tipo, equipa_id, jogador_id, minuto, periodo, criado_em, criado_por) VALUES (?1, ?2, ?3, ?4, ?5, ?6, '2026-12-27T16:00:00Z', 'mesa') RETURNING id",
    )
      .bind(jogo, tipo, quem[lado].equipa, quem[lado].jogador, minuto, periodo)
      .first<{ id: number }>();
    nomeDe.set(r!.id, nome);
  }
});
afterEach(() => vi.restoreAllMocks());

describe('Ordem da cronologia', () => {
  it('API pública (/api/jogo): parte e minuto, crescente; penáltis no fim pela ordem de registo', async () => {
    const r = (await (await pedir('/api/jogo/final')).json()) as { cronologia: { id: number }[] };
    expect(r.cronologia.map((a) => nomeDe.get(a.id))).toEqual(ESPERADA);
  });

  it('boletim: a mesma ordem (marcha do marcador, disciplina e penáltis)', async () => {
    const r = await pedir('/api/admin/boletim?ref=final', { headers: { 'Cf-Access-Jwt-Assertion': await jwt() } });
    const b = (await r.json()) as { eventos: { id: number }[] };
    expect(b.eventos.map((e) => nomeDe.get(e.id))).toEqual(ESPERADA);
  });

  it('mesa: a mesma lógica (o ecrã mostra a mais recente primeiro); registos por enviar entram no sítio', async () => {
    const jogo = (await env.DB.prepare("SELECT id FROM jogos WHERE ref = 'F'").first<{ id: number }>())!.id;
    const r = await pedir(`/api/admin/mesa?jogo=${jogo}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt() } });
    const m = (await r.json()) as { eventos: { id: number; tipo: string; minuto: number | null; periodo: string | null }[] };
    expect(ordenarEventos(m.eventos).map((e) => nomeDe.get(e.id))).toEqual(ESPERADA);
    // Golo por enviar (sem id) registado na 2.ª parte aos 25': depois do que já está no mesmo minuto.
    const comPendente = ordenarEventos([...m.eventos, { tipo: 'golo', minuto: 25, periodo: 'segunda' } as (typeof m.eventos)[number]]);
    expect(comPendente.findIndex((e) => e.id === undefined)).toBe(ESPERADA.indexOf('casa-s25') + 1);
  });

  it('registos antigos sem parte: só o minuto; minuto em falta vai para o fim da parte', () => {
    expect(compararEventos({ tipo: 'golo', minuto: 5, id: 9 }, { tipo: 'golo', minuto: 20, id: 1 })).toBeLessThan(0);
    expect(compararEventos({ tipo: 'golo', minuto: null, periodo: 'primeira', id: 1 }, { tipo: 'golo', minuto: 14, periodo: 'primeira', id: 2 })).toBeGreaterThan(0);
    expect(compararEventos({ tipo: 'penalti-marcado', minuto: null, id: 1 }, { tipo: 'golo', minuto: 49, periodo: 'prolongamento', id: 2 })).toBeGreaterThan(0);
  });
});
