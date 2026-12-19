// Nomes curtos dos jogadores (nomes inventados): regras, colisões na mesma equipa, capitalização, e o
// nome completo nunca sai para o público nem para a mesa (só para o admin, que edita o nome curto).
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { esquecerFase } from '../worker/fase';
import { capitalizar, nomesCurtosEquipa } from '../worker/nomes';
import { darPerfil, escrever, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

const curtos = (nomes: string[]) => nomesCurtosEquipa(nomes).map((n) => n.curto);

describe('Nome curto: regras', () => {
  it('primeiro nome + último apelido, sem partículas', () => {
    expect(curtos(['César Manuel Figueiredo Magina'])).toEqual(['César Magina']);
    expect(curtos(['Ana Maria da Costa e Silva'])).toEqual(['Ana Silva']);
    expect(curtos(['Rui dos Santos'])).toEqual(['Rui Santos']);
    expect(curtos(['Tiago de Sousa das Neves'])).toEqual(['Tiago Neves']);
    expect(curtos(['Pelé'])).toEqual(['Pelé']);
  });

  it('corrige a capitalização (partículas em minúsculas)', () => {
    expect(curtos(['joão PEDRO valente'])).toEqual(['João Valente']);
    expect(capitalizar('DA')).toBe('da');
    expect(capitalizar('da', true)).toBe('Da');
    expect(capitalizar('ana-rita')).toBe('Ana-Rita');
    expect(capitalizar("d'ávila")).toBe("D'Ávila");
    const r = nomesCurtosEquipa(['bruno costa', 'Bruno Lima']);
    expect(r.map((x) => x.corrigido)).toEqual([true, false]);
  });

  it('colisão na mesma equipa: outro apelido (do último para o primeiro)', () => {
    const r = nomesCurtosEquipa(['João Pedro Silva', 'João Miguel Ferreira Silva', 'Rui Silva']);
    expect(r.map((x) => x.curto)).toEqual(['João Pedro', 'João Ferreira', 'Rui Silva']);
    expect(r.map((x) => x.colisao)).toEqual(['outro-apelido', 'outro-apelido', 'nenhuma']);
    // Um deles só tem um apelido: fica; o outro muda.
    expect(curtos(['Nuno Costa', 'Nuno Alves Costa'])).toEqual(['Nuno Costa', 'Nuno Alves']);
  });

  it('se mesmo assim coincidirem: primeiro nome + dois apelidos', () => {
    // Três jogadores: o terceiro esgota os apelidos sem ficar diferente; os que coincidem levam dois apelidos.
    const r = nomesCurtosEquipa(['Luís Pinto Silva', 'Luís Quintas Silva', 'Luís Pinto Quintas Silva']);
    expect(r.map((x) => x.curto)).toEqual(['Luís Pinto Silva', 'Luís Quintas', 'Luís Quintas Silva']);
    expect(r.map((x) => x.colisao)).toEqual(['dois-apelidos', 'outro-apelido', 'dois-apelidos']);
    // Iguais em tudo: fica por resolver (o admin edita).
    expect(nomesCurtosEquipa(['Rui Sá Pinto', 'Rui Sá Pinto']).map((x) => x.colisao)).toEqual(['por-resolver', 'por-resolver']);
  });

  it('a colisão só conta dentro da mesma equipa', () => {
    expect(curtos(['João Silva'])).toEqual(['João Silva']);
  });
});

describe('Nome curto: o que sai para cada um', () => {
  let equipa: number;
  let ids: number[];
  let versao = Date.now();
  beforeEach(async () => {
    await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
    simularAccess();
    await darPerfil('admin@exemplo.pt', 'admin');
    await darPerfil('mesa@exemplo.pt', 'mesa');
    equipa = (await env.DB.prepare("SELECT casa_id AS c FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ c: number }>())!.c;
    await env.DB.prepare('DELETE FROM jogadores WHERE equipa_id = ?1').bind(equipa).run();
    await env.DB.batch(
      ['Zacarias Inventado Exemplo', 'Xavier de Teste Fictício', 'Xavier Outro Fictício'].map((nome, i) =>
        env.DB.prepare('INSERT INTO jogadores (ref, equipa_id, nome, numero) VALUES (?1, ?2, ?3, ?4)').bind(`N${i}`, equipa, nome, i + 1),
      ),
    );
    ids = (await env.DB.prepare('SELECT id FROM jogadores WHERE equipa_id = ?1 ORDER BY numero').bind(equipa).all<{ id: number }>()).results.map((x) => x.id);
  });
  afterEach(() => vi.restoreAllMocks());

  const publico = async () => {
    await env.DB.prepare("UPDATE config SET valor = 'torneio' WHERE chave = 'fase'").run();
    esquecerFase();
    const t = (await (await pedir(`/api/torneio?v=${++versao}`)).json()) as { jogadores: { id: number; nome: string }[] };
    return ids.map((id) => t.jogadores.find((j) => j.id === id)!.nome);
  };

  it('público e mesa: só o nome curto (calculado, com colisões resolvidas); o completo nunca sai', async () => {
    expect(await publico()).toEqual(['Zacarias Exemplo', 'Xavier Teste', 'Xavier Outro']);
    const jogo = (await env.DB.prepare("SELECT id FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number }>())!.id;
    const mesa = await (await pedir(`/api/admin/mesa?jogo=${jogo}`, { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email: 'mesa@exemplo.pt' }) } })).text();
    expect(mesa).toContain('Zacarias Exemplo');
    for (const completo of ['Inventado', 'Fictício']) expect(mesa).not.toContain(completo);
    const t = await (await pedir(`/api/torneio?v=${++versao}`)).text();
    for (const completo of ['Inventado', 'Fictício', 'nome_curto']) expect(t).not.toContain(completo);
  });

  it('o admin vê o nome completo e edita o curto (com registo); vazio volta ao calculado; a mesa não edita', async () => {
    const a = (await (await pedir('/api/admin/jogadores', { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email: 'admin@exemplo.pt' }) } })).json()) as {
      jogadores: { id: number; nome: string; calculado: string; colisao: string }[];
    };
    expect(a.jogadores.find((j) => j.id === ids[1])).toMatchObject({ nome: 'Xavier de Teste Fictício', calculado: 'Xavier Teste', colisao: 'outro-apelido' });
    expect((await pedir('/api/admin/jogadores', { headers: { 'Cf-Access-Jwt-Assertion': await jwt({ email: 'mesa@exemplo.pt' }) } })).status).toBe(403);

    expect((await escrever('/api/admin/jogadores/nome-curto', { id: ids[0], nome_curto: '  Zé   Exemplo ' })).status).toBe(200);
    expect((await publico())[0]).toBe('Zé Exemplo');
    const reg = await env.DB.prepare("SELECT antes, depois FROM auditoria WHERE acao = 'jogador/nome-curto'").first<{ antes: string; depois: string }>();
    expect(JSON.parse(reg!.depois)).toEqual({ id: ids[0], nome_curto: 'Zé Exemplo' });
    expect(reg!.antes + reg!.depois).not.toContain('Inventado');

    expect((await escrever('/api/admin/jogadores/nome-curto', { id: ids[0], nome_curto: '' })).status).toBe(200);
    expect((await publico())[0]).toBe('Zacarias Exemplo');

    expect((await escrever('/api/admin/jogadores/nome-curto', { id: ids[0], nome_curto: 'X' }, { email: 'mesa@exemplo.pt' })).status).toBe(403);
    expect((await escrever('/api/admin/jogadores/nome-curto', { id: ids[0], nome_curto: 'a'.repeat(41) })).status).toBe(400);
    expect((await escrever('/api/admin/jogadores/nome-curto', { id: ids[0], nome_curto: '<b>' })).status).toBe(400);
    expect((await escrever('/api/admin/jogadores/nome-curto', { id: 999999, nome_curto: 'X' })).status).toBe(404);
  });
});
