// Sessão do Access expirada na mesa e no bar: a fila do telemóvel (src/scripts/fila.ts, a mesma dos
// dois ecrãs) contra o Worker verdadeiro. Com 401 (sem JWT), 403 (email sem perfil) ou o
// redirecionamento do Access para o login, os registos ficam na fila; depois do login saem, e cada um
// entra uma só vez (também quando o servidor gravou mas a resposta se perdeu).
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enviarPedidos, semSessao, type ItemFila } from '../src/scripts/fila';

import { ORIGEM, darPerfil, jwt, pedir, simularAccess } from './ajuda';
import { MIGRACOES_DE_DADOS } from './preparar';

type Sessao = 'ativa' | '401' | '403' | 'redirecionamento';
const chave = () => crypto.randomUUID().replaceAll('-', '');

/** O que o navegador recebe com redirect: 'manual' quando o Access manda para o login. */
const redirecionamentoAccess = () => ({ type: 'opaqueredirect', status: 0, ok: false, redirected: false }) as unknown as Response;

/** O "navegador": pede ao Worker com o JWT do Access enquanto a sessão está ativa. */
function navegador(email: string) {
  const estado = { sessao: 'ativa' as Sessao, pedidos: 0, perderResposta: false };
  const fazer = async (caminho: string, init: RequestInit): Promise<Response> => {
    estado.pedidos++;
    if (estado.sessao === 'redirecionamento') return redirecionamentoAccess();
    const h = new Headers(init.headers);
    h.set('Origin', ORIGEM);
    if (estado.sessao === 'ativa') h.set('Cf-Access-Jwt-Assertion', await jwt({ email }));
    if (estado.sessao === '403') h.set('Cf-Access-Jwt-Assertion', await jwt({ email: 'sem-perfil@exemplo.pt' }));
    const r = await pedir(caminho, { ...init, headers: h });
    // O servidor gravou, mas a sessão acabou antes de a resposta chegar (o telemóvel não sabe que saiu).
    if (estado.perderResposta) {
      estado.perderResposta = false;
      return redirecionamentoAccess();
    }
    return r;
  };
  return { estado, fazer };
}

const contarChave = async (tabela: 'eventos' | 'cervejas', k: string) =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM ${tabela} WHERE chave = ?1`).bind(k).first<{ n: number }>())!.n;

let jogo: { id: number; casa: number };
beforeEach(async () => {
  await applyD1Migrations(env.DB, env.MIGRACOES.filter((m) => MIGRACOES_DE_DADOS.test(m.name)));
  simularAccess();
  await darPerfil('mesa@exemplo.pt', 'mesa');
  await darPerfil('bar@exemplo.pt', 'bar');
  jogo = (await env.DB.prepare("SELECT id, casa_id AS casa FROM jogos WHERE ref = 'G01' AND teste = 0").first<{ id: number; casa: number }>())!;
  await env.DB.prepare("UPDATE jogos SET estado = 'a-decorrer' WHERE id = ?1").bind(jogo.id).run();
});
afterEach(() => vi.restoreAllMocks());

interface Ecra {
  nome: string;
  email: string;
  tabela: 'eventos' | 'cervejas';
  caminho: string;
  registo: () => ItemFila & { corpo: { chave: string } };
}
const ECRAS: Ecra[] = [
  {
    nome: 'mesa',
    email: 'mesa@exemplo.pt',
    tabela: 'eventos',
    caminho: '/api/admin/eventos',
    registo: () => {
      const k = chave();
      return { id: k, corpo: { chave: k, jogo_id: jogo.id, tipo: 'golo-sem-marcador', equipa_id: jogo.casa, jogador_id: null, minuto: 5 } };
    },
  },
  {
    nome: 'bar',
    email: 'bar@exemplo.pt',
    tabela: 'cervejas',
    caminho: '/api/admin/cervejas',
    registo: () => {
      const k = chave();
      return { id: k, corpo: { chave: k, equipa_id: jogo.casa, quantidade: 3 } };
    },
  },
];

describe.each(ECRAS)('Sessão expirada: $nome', (ecra) => {
  const enviar = (fila: ItemFila[], fazer: (c: string, i: RequestInit) => Promise<Response>, recusados: string[] = []) =>
    enviarPedidos(fila, { caminho: () => ecra.caminho, saiu: () => {}, recusado: (e) => recusados.push(e), pedir: fazer, semSessao });

  it.each(['401', '403', 'redirecionamento'] as const)('%s: os registos ficam na fila e saem uma só vez depois do login', async (perdida) => {
    const nav = navegador(ecra.email);
    const fila = [ecra.registo(), ecra.registo()];
    const chaves = fila.map((p) => p.corpo.chave);

    nav.estado.sessao = perdida;
    expect(await enviar(fila, nav.fazer)).toEqual({ motivo: 'sessao' });
    // Outra tentativa ainda sem sessão: nada se perde, nada entra.
    expect(await enviar(fila, nav.fazer)).toEqual({ motivo: 'sessao' });
    expect(fila).toHaveLength(2);
    for (const k of chaves) expect(await contarChave(ecra.tabela, k)).toBe(0);

    // Login: a fila sai sozinha, pela ordem, e cada registo entra uma vez.
    nav.estado.sessao = 'ativa';
    const recusados: string[] = [];
    expect(await enviar(fila, nav.fazer, recusados)).toEqual({ motivo: 'vazia' });
    expect(recusados).toEqual([]);
    expect(fila).toHaveLength(0);
    for (const k of chaves) expect(await contarChave(ecra.tabela, k)).toBe(1);
  });

  it('a sessão acaba a meio: o servidor gravou mas a resposta perdeu-se; depois do login não duplica', async () => {
    const nav = navegador(ecra.email);
    const fila = [ecra.registo(), ecra.registo()];
    nav.estado.perderResposta = true;
    expect(await enviar(fila, nav.fazer)).toEqual({ motivo: 'sessao' });
    expect(fila).toHaveLength(2); // o telemóvel não sabe que o primeiro saiu
    expect(await contarChave(ecra.tabela, fila[0].corpo.chave)).toBe(1);

    const [a, b] = fila.map((p) => p.corpo.chave);
    expect(await enviar(fila, nav.fazer)).toEqual({ motivo: 'vazia' });
    expect(await contarChave(ecra.tabela, a)).toBe(1);
    expect(await contarChave(ecra.tabela, b)).toBe(1);
  });
});

describe('Fila do bar', () => {
  it('um registo ainda a juntar toques não sai (nem com sessão); sai quando fecha', async () => {
    const nav = navegador('bar@exemplo.pt');
    const k = chave();
    let t = 1_000;
    const fila: ItemFila[] = [{ id: k, corpo: { chave: k, equipa_id: jogo.casa, quantidade: 2 }, ateMs: 2_000 }];
    const opcoes = { caminho: () => '/api/admin/cervejas', saiu: () => {}, recusado: () => {}, pedir: nav.fazer, semSessao, agora: () => t };
    expect(await enviarPedidos(fila, opcoes)).toEqual({ motivo: 'esperar', esperarMs: 1_050 });
    expect(nav.estado.pedidos).toBe(0);
    t = 2_500;
    expect(await enviarPedidos(fila, opcoes)).toEqual({ motivo: 'vazia' });
    expect(await contarChave('cervejas', k)).toBe(1);
  });
});
