// Página de um jogador (/jogadores/<id>, sem o nome no endereço) e os seus dados públicos
// (GET /api/jogador/<id>). Só o que já é público noutras páginas: nome curto, número, equipa, posição,
// as fichas de jogo em que esteve (com o número desse jogo) e os seus golos e cartões, com minutos.
// Nunca o nome completo, documentos nem dados da receção. Jogadores de teste: só na pré-visualização.
// Tudo a partir da leitura do torneio (a cópia pronta): nenhuma consulta própria à D1.
import type { TorneioLido } from './torneio';
import type { AcontecimentoJogador, DadosJogador } from './jogador-dados';

export { enderecoJogador, RE_ID_JOGADOR, totaisJogador, type DadosJogador } from './jogador-dados';

const TIPOS_JOGADOR = new Set(['golo', 'amarelo', 'vermelho']);

/** Os dados públicos do jogador, ou null se não for público (não existe, ou é de teste fora da pré-visualização). */
export function lerJogador(lidos: Pick<TorneioLido, 'dados' | 'extras'>, id: number): DadosJogador | null {
  const { dados, extras } = lidos;
  const p = dados.jogadores.find((j) => j.id === id);
  if (!p) return null;
  const visiveis = new Set(dados.jogos.map((j) => j.id));
  const inicio = new Map(dados.jogos.map((j) => [j.id, j.inicio]));
  const fichas: DadosJogador['jogos'] = extras.fichas.filter((f) => f[2] === id && visiveis.has(f[0])).map(([jogo, , , numero]) => ({ jogo, numero }));
  const naFicha = new Set(fichas.map((f) => f.jogo));
  const meus = [
    ...extras.eventos.filter((e) => e.jogador === id && TIPOS_JOGADOR.has(e.tipo) && visiveis.has(e.jogo)),
    // Cartões brancos: só aqui no site (sem minuto: no jogo a jogo é só o ícone).
    ...extras.brancos.filter((b) => b.jogador === id && visiveis.has(b.jogo)).map((b) => ({ id: 0, jogo: b.jogo, tipo: 'branco', minuto: null, segundo: 0 })),
  ];
  // Jogos sem ficha (antes do check-in) em que teve golo ou cartão também contam.
  const semFicha = [...new Set(meus.map((e) => e.jogo))].filter((j) => !naFicha.has(j)).map((jogo) => ({ jogo, numero: null, semFicha: true as const }));
  const jogos = [...fichas, ...semFicha].sort((a, b) => (inicio.get(a.jogo) ?? '').localeCompare(inicio.get(b.jogo) ?? '') || a.jogo - b.jogo);
  const acontecimentos: AcontecimentoJogador[] = [...meus]
    .sort((a, b) => a.jogo - b.jogo || (a.minuto === null ? 1 : 0) - (b.minuto === null ? 1 : 0) || (a.minuto ?? 0) - (b.minuto ?? 0) || a.id - b.id)
    .map((e) => ({ jogo: e.jogo, tipo: e.tipo as AcontecimentoJogador['tipo'], minuto: e.minuto, ...(e.segundo ? { segundoAmarelo: true as const } : {}) }));
  const fichasEquipa = new Set(extras.fichas.filter((f) => f[1] === p.equipa && visiveis.has(f[0])).map((f) => f[0])).size;
  return {
    jogador: id,
    posicao: extras.posicoes[id] ?? null,
    suspenso: p.suspenso ?? 0,
    fichasEquipa,
    jogos,
    acontecimentos,
  };
}
