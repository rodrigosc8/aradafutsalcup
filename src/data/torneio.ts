// Fonte única de verdade com os dados do torneio.
// Altera aqui e todas as páginas atualizam.

export type FaseTorneio = 'pre-sorteio' | 'grupos' | 'final';

/** Patamares dos patrocinadores, do mais alto ao mais baixo (os valores de cada patamar nunca aparecem no site). */
export type Patamar = 'oficial' | 'anual' | 'destaque' | 'cartaz' | 'parceiro' | 'apoiante';
export interface Patrocinador {
  nome: string;
  patamar: Patamar;
  /** Ficheiro em src/assets/patrocinadores/ (sem .png). Sem logótipo, aparece o nome em Barlow Condensed 800 maiúsculas. */
  logo?: string;
  /** Cor do cartão, para logótipos desenhados num retângulo de cor (ex.: Team Rena). */
  fundo?: string;
}

const LOCAL = 'Pavilhão Gimnodesportivo de Arada';

export const torneio = {
  // Fase do site. Em 'pre-sorteio' nenhuma página pública usa equipas, jogadores ou jogos:
  // o Início mostra estados vazios. Mudar para 'grupos' depois do sorteio (com dados reais).
  fase: 'pre-sorteio' as FaseTorneio,

  // Modo de revisão (para a comissão rever o site com dados): com `true`, o site comporta-se como
  // na fase 'grupos', usa os dados de src/data/exemplo.ts (através de fonte.ts), fixa o "agora" em
  // `dataSimulada` e pede aos motores de pesquisa para não indexar (meta robots + robots.txt).
  // Para voltar ao modo antes do sorteio: `modoRevisao: false`.
  modoRevisao: false,
  dataSimulada: '2026-12-22T19:00:00+00:00',

  nome: 'Abílio Pinto Futsal Cup',
  edicao: '2.ª edição',
  subtitulo: 'Torneio de Futsal de Natal de Arada',
  organizacao: 'Junta de Freguesia de Arada',
  local: LOCAL,
  localCurto: 'Pavilhão de Arada',
  // Morada do pavilhão (rua, código postal, localidade). Enquanto vazia, não aparece.
  // O link do mapa está em links.comoChegar.
  morada: '',
  patrocinadorPrincipal: 'Abílio Pinto',

  // Dias de jogo (ISO, hora de Lisboa).
  dias: ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-26', '2026-12-27'],
  diasTexto: '21, 22, 23, 26 e 27 de dezembro',
  datasCurtas: '21–27 dez 2026',
  // Início da contagem decrescente. Atualizar com a hora do 1.º jogo quando houver horários.
  inicio: '2026-12-21T00:00:00+00:00',
  // Último dia de inscrições (AAAA-MM-DD). Os textos ("16 de dezembro") são gerados a partir daqui.
  fimInscricoes: '2026-12-16',
  // Sorteio dos grupos (hora de Lisboa: em dezembro, igual a UTC).
  sorteio: { data: '2026-12-18T20:00:00+00:00', local: LOCAL, duracaoMinutos: 60 },

  numeros: [
    { valor: '16', rotulo: 'equipas' },
    { valor: '192', rotulo: 'jogadores' }, // 16 equipas × 12 jogadores (máximo do regulamento)
    { valor: '32', rotulo: 'jogos' },
    { valor: '5', rotulo: 'dias de dezembro' },
  ],

  // Fase de cada dia de jogo (mesma ordem de `dias`).
  fases: ['grupos', 'grupos', 'grupos', 'quartos', 'finais'],
  pausaNatal: '24 e 25: pausa de Natal.',

  // Duração de cada jogo no calendário (.ics) e para saber se um jogo está "a decorrer", por fase:
  // tempo de jogo + 5 min de intervalo + 5 min de margem (2 × 15 → 40; 2 × 20 → 50).
  duracaoPorFase: { grupos: 40, quartos: 50, meias: 50, terceiro: 50, final: 50 } as Record<string, number>,
  // Quando a fase não se sabe.
  duracaoJogoMinutos: 40,

  // 1.ª edição (Natal de 2025): números reais, da carta da Junta.
  primeiraEdicao: {
    rotulo: 'Natal de 2025',
    texto:
      'Em dezembro de 2025 o pavilhão encheu durante três dias. Este ano há mais equipas e mais dias de jogos.',
    numeros: [
      { valor: '12', rotulo: 'equipas' },
      { valor: '120', rotulo: 'atletas' },
      { valor: '3', rotulo: 'dias' },
    ],
    // Preencher com o link do vídeo de 2025 quando estiver publicado.
    video: '',
  },

  // Patamares de patrocínio (patamares da Junta). `nome` curto para o Início; `titulo` na /patrocinar.
  // Os valores (preços) dos patamares nunca aparecem no site: por isso não estão aqui.
  patamares: [
    {
      nome: 'Anual',
      titulo: 'Patrocinador Anual',
      beneficios: [
        'Logótipo nas duas lonas',
        'Destaque na lona Flash Interview',
        'Cartaz oficial',
        'Redes sociais',
        'Presença permanente no pavilhão durante todo o ano',
        'Welcome Kit',
      ],
    },
    {
      nome: 'Destaque',
      titulo: 'Parceiro de Destaque',
      beneficios: ['Destaque na lona Flash Interview', 'Cartaz', 'Redes sociais', 'Lona geral', 'Welcome Kit'],
    },
    {
      nome: 'Cartaz',
      titulo: 'Parceiro Cartaz',
      beneficios: ['Lona Flash Interview', 'Cartaz do evento', 'Lona geral', 'Welcome Kit'],
    },
    {
      nome: 'Parceiro',
      titulo: 'Parceiro',
      beneficios: ['Logótipo na lona geral, com mais destaque do que os apoiantes'],
    },
    {
      nome: 'Apoiante',
      titulo: 'Apoiante',
      beneficios: ['Nome ou logótipo simples na lona geral'],
    },
  ],
  notaPatamares: 'Os patamares aplicam-se a torneios, eventos e ao Pavilhão Gimnodesportivo de Arada.',

  // Patrocinadores reais da 2.ª edição, por patamar e pela ordem em que aparecem.
  // `logo`: nome do ficheiro tratado em src/assets/patrocinadores/ (gerado por scripts/logos.py a
  // partir dos originais em public/patrocinadores/). `fundo`: cor do cartão, para logótipos
  // desenhados num retângulo de cor.
  patrocinadores: [
    { nome: 'Abílio Pinto', patamar: 'oficial', logo: 'abilio-pinto' },
    { nome: 'Nagana', patamar: 'anual', logo: 'nagana' },
    { nome: 'Barrauto', patamar: 'anual', logo: 'barrauto' },
    { nome: 'Cuco', patamar: 'destaque', logo: 'cuco' },
    { nome: 'Galito', patamar: 'destaque', logo: 'galito' },
    { nome: 'RS Car Wash', patamar: 'cartaz', logo: 'rs-car-wash' },
    { nome: 'Sandra Onofre', patamar: 'cartaz', logo: 'sandra-onofre' },
    { nome: 'Team Rena', patamar: 'cartaz', logo: 'team-rena', fundo: '#2c3038' },
    { nome: 'Café Sr.ª Desterro', patamar: 'cartaz', logo: 'cafe-desterro' },
    { nome: 'Traços Rebeldes', patamar: 'cartaz', logo: 'tracos-rebeldes' },
    { nome: 'Rodri Barber', patamar: 'cartaz', logo: 'rodri-barber' },
    { nome: 'Vida Ovar', patamar: 'parceiro', logo: 'vida-ovar' },
    { nome: 'Garagem Santos', patamar: 'parceiro', logo: 'garagem-santos', fundo: '#dd972c' },
    { nome: 'Mónica Mourinho', patamar: 'parceiro', logo: 'monica-mourinho' },
    { nome: 'Cátia Cardoso Rituals', patamar: 'parceiro', logo: 'catia-cardoso-rituals' },
    { nome: 'Maria Graça Magina', patamar: 'parceiro', logo: 'graca-magina' },
    { nome: 'Prima Corpus', patamar: 'parceiro', logo: 'prima-corpus' },
    { nome: 'Copo Palhinhas', patamar: 'parceiro', logo: 'copo-palhinhas' },
    { nome: "Quintas N'Arada", patamar: 'apoiante', logo: 'quintas-narada' },
  ] as Patrocinador[],

  // Destinos ainda por criar/confirmar.
  links: {
    patamares: '/patrocinar',
    regulamento: '/regulamento',
    contactos: '/contactos',
    privacidade: '/privacidade',
    acessibilidade: '/acessibilidade',
    comoChegar:
      'https://www.google.com/maps/place//data=!4m2!3m1!1s0xd2386e5b65f2c03:0x9ef1bdf853dc0f9c?sa=X&ved=1t:8290&ictx=111',
  },

  // Link do formulário de inscrição (Google Forms). Abre noutro separador.
  // Se ficar vazio, os botões "Inscrever equipa" abrem um email para a Junta.
  linkInscricao: 'https://forms.gle/6fSVbRUtCJ8AqcDT9',
  // Contactos da Junta. Campos vazios não aparecem.
  contactoEmail: 'geral@jf-arada.pt',
  telefone: '256 575 134',
  instagram: 'https://www.instagram.com/juntadefreguesiadearada',
  moradaJunta: '',

  regulamentoPdf: '/regulamento.pdf',

  // Com `false`, o quadro das finais mostra "Proposta de cruzamentos, a confirmar pela organização."
  quadroFinalConfirmado: false,

  // Esqueleto da fase final (/grupos#finais) do site de antes do sorteio (formato inicial, 4 grupos).
  // No site do torneio, os cruzamentos oficiais vêm da regra das eliminatórias
  // (worker/eliminatorias-base.ts, PROPOSTA), publicada no admin.
  quadroFinal: [
    {
      fase: 'Quartos-de-final',
      dia: '2026-12-26',
      jogos: [
        { id: 'q1', casa: '1.º Grupo A', fora: '2.º Grupo B' },
        { id: 'q2', casa: '1.º Grupo C', fora: '2.º Grupo D' },
        { id: 'q3', casa: '1.º Grupo B', fora: '2.º Grupo A' },
        { id: 'q4', casa: '1.º Grupo D', fora: '2.º Grupo C' },
      ],
    },
    {
      fase: 'Meias-finais',
      dia: '2026-12-27',
      jogos: [
        { id: 'm1', casa: 'Vencedor Q1', fora: 'Vencedor Q2' },
        { id: 'm2', casa: 'Vencedor Q3', fora: 'Vencedor Q4' },
      ],
    },
    {
      fase: '3.º e 4.º lugar',
      dia: '2026-12-27',
      jogos: [{ id: 't1', casa: 'Vencido M1', fora: 'Vencido M2' }],
    },
    {
      fase: 'Final',
      dia: '2026-12-27',
      jogos: [{ id: 'f1', casa: 'Vencedor M1', fora: 'Vencedor M2' }],
    },
  ],
};

/** Minutos de um jogo da fase dada (ver torneio.duracaoPorFase). */
export const minutosDoJogo = (fase?: string): number =>
  (fase && torneio.duracaoPorFase[fase]) || torneio.duracaoJogoMinutos;
