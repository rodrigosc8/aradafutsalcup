// Destinos que mudam com a fase do site.
// Em 'pre-sorteio' o site é uma só página (o Início, com âncoras): /jogos, /grupos, /cromos,
// /patrocinar e /contactos redirecionam (public/_redirects é gerado no build: ver astro.config.mjs).
import { torneio } from './torneio';
import { haSorteio } from './fonte';

export const paginaUnica = !haSorteio;

const assuntoInscricao = encodeURIComponent(`Inscrição de equipa · ${torneio.nome} ${torneio.dias[0].slice(0, 4)}`);

/** Formulário de inscrição; enquanto não existir, um email para a Junta. */
export const inscricao = torneio.linkInscricao
  ? { href: torneio.linkInscricao, externo: true }
  : { href: `mailto:${torneio.contactoEmail}?subject=${assuntoInscricao}`, externo: false };
/** Atributos para abrir a inscrição noutro separador (só quando é um link da web). */
export const atributosInscricao = inscricao.externo ? { target: '_blank', rel: 'noopener noreferrer' } : {};

export const ligacoes = {
  inscricao: '/#inscricao',
  torneio: '/#torneio',
  patrocinadores: paginaUnica ? '/#patrocinadores' : torneio.links.patamares,
  contactos: paginaUnica ? '/#local' : torneio.links.contactos,
};

/** Âncoras da página única, pela ordem das secções. */
export const ancoras = [
  { id: 'inscricao', texto: 'Inscrição', curto: 'Inscrição' },
  { id: 'torneio', texto: 'Torneio', curto: 'Torneio' },
  { id: 'patrocinadores', texto: 'Patrocinadores', curto: 'Apoios' },
  { id: 'local', texto: 'Local', curto: 'Local' },
];
