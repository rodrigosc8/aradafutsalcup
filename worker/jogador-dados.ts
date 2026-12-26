// Página de um jogador: o que é puro (endereço, formato e contas), para o Worker e para a página.

/** Formato aceite do id no endereço: 1 a 9 algarismos, sem zeros à esquerda. */
export const RE_ID_JOGADOR = /^[1-9]\d{0,8}$/;
export const enderecoJogador = (id: number | string) => `/jogadores/${id}`;

export interface AcontecimentoJogador {
  jogo: number;
  /** 'branco': cartão branco (fair-play), só aqui no site, sem minuto. */
  tipo: 'golo' | 'amarelo' | 'vermelho' | 'branco';
  minuto: number | null;
  /** Vermelho por 2.º amarelo (conta como amarelo nas contas, como nos totais do /api/torneio). */
  segundoAmarelo?: true;
}
export interface DadosJogador {
  jogador: number;
  posicao: string | null;
  /** Suspenso por expulsão: jogos da suspensão que ainda faltam (0: não está suspenso). Art. 8: 2.º amarelo, 1 jogo; vermelho direto, 2. */
  suspenso: number;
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
    brancos: a.filter((x) => x.tipo === 'branco').length,
  };
}

