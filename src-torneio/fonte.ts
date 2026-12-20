// Substitui src/data/fonte.ts no build das páginas da fase "torneio" (astro.torneio.config.mjs).
// Estas páginas não levam dados do build: tudo (equipas, jogos, grupos, jogadores) chega depois
// por /api/torneio e pelo direto. Aqui só fica o necessário para os componentes partilhados
// (navegação, rodapé) se comportarem como no site do torneio.
import type { Equipa, Jogador, Jogo, Lado } from '../src/data/exemplo';
import type { EstadoJogo, LinhaClassificacao } from '../src/data/estado';

export type { Equipa, Jogador, Jogo, Lado, EstadoJogo, LinhaClassificacao };

export const faseAtual = 'grupos' as const;
export const haSorteio = true;

export const equipas: Equipa[] = [];
export const jogadores: Jogador[] = [];
export const jogos: Jogo[] = [];
export const idJogoEmDestaque: string | undefined = undefined;
export const idsCartoes: string[] = [];
export const classificacoes: { grupo: string; linhas: LinhaClassificacao[] }[] = [];
export const classificacaoGrupoA: { equipa: string; dg: number; pontos: number }[] = [];
export const figuras: unknown[] = [];
export const melhoresMarcadores = (_n = 5) => [];
export const estadoDoJogo = (_j: Jogo): EstadoJogo => 'por-jogar';
export const resultadoDo = (_j: Jogo): [number, number] | undefined => undefined;
export const equipa = (_id: string): Equipa | undefined => undefined;
export const equipaDoLado = (_l: Lado): Equipa | undefined => undefined;
export const nomeDoLado = (_l: Lado) => '';
export const jogadoresDe = (_id: string): Jogador[] => [];

export const ligacaoJogadores = { texto: 'Equipas', href: '/equipas' };

/** Os grupos vêm dos dados (/api/torneio); nada aqui. */
export const GRUPOS: string[] = [];

/** Formato do regulamento final (20/12): equipas por grupo. Os totais calculam-se a partir daqui. */
export const formato = {
  grupos: { A: 5, B: 4, C: 4 } as Record<string, number>,
  qualificacao:
    'Qualificam-se para a fase seguinte (Quartos-de-Final) apenas os 2 primeiros classificados de cada grupo, o terceiro do grupo de 5 equipas e o melhor terceiro dos grupos de 4 equipas.',
};
