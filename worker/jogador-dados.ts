// Página de um jogador: o que é puro (endereço, formato e contas), para o Worker e para a página.

/** Formato aceite do id no endereço: 1 a 9 algarismos, sem zeros à esquerda. */
export const RE_ID_JOGADOR = /^[1-9]\d{0,8}$/;
export const enderecoJogador = (id: number | string) => `/jogadores/${id}`;

export interface AcontecimentoJogador {
  jogo: number;
  tipo: 'golo' | 'amarelo' | 'vermelho';
  minuto: number | null;
  /** Vermelho por 2.º amarelo (conta como amarelo nas contas, como nos totais do /api/torneio). */
  segundoAmarelo?: true;
}
export interface DadosJogador {
  jogador: number;
  posicao: string | null;
  /** Vermelho (direto ou 2.º amarelo) no último jogo da equipa: suspenso no próximo jogo por jogar. */
  suspensoProximo: boolean;
  /** Jogos da equipa com ficha de jogo (0: as presenças ainda não contam). */
  fichasEquipa: number;
  /** Jogos em que esteve na ficha ou teve golo/cartão (os sem ficha com `semFicha`), por ordem. */
  jogos: { jogo: number; numero: number | null; semFicha?: true }[];
  acontecimentos: AcontecimentoJogador[];
}

/** Totais a partir dos acontecimentos (a mesma regra do /api/torneio: 2.º amarelo conta como amarelo). */
export function totaisJogador(d: Pick<DadosJogador, 'jogos' | 'acontecimentos'>) {
  const a = d.acontecimentos;
  return {
    jogos: d.jogos.length,
    golos: a.filter((x) => x.tipo === 'golo').length,
    amarelos: a.filter((x) => x.tipo === 'amarelo' || (x.tipo === 'vermelho' && x.segundoAmarelo)).length,
    vermelhos: a.filter((x) => x.tipo === 'vermelho' && !x.segundoAmarelo).length,
  };
}

