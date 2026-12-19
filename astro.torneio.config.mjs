// @ts-check
// Build das páginas da fase "torneio" (Início, Jogos, Grupos, Equipas), separado do build público:
// assim o site de hoje não muda nem um byte. Corre a partir de astro.config.mjs (integração
// "paginas-torneio") e o resultado é juntado em dist/v/torneio/ (páginas) e dist/_astro/ (ficheiros com hash no nome, partilhados).
// - src/data/fonte.ts é trocado por src-torneio/fonte.ts (sem dados do build).
// - As páginas recebem os dados de /api/torneio e do direto depois de abrir.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';

const fonteTorneio = fileURLToPath(new URL('./src-torneio/fonte.ts', import.meta.url));

/** @returns {import('vite').Plugin} */
const trocarFonte = () => ({
  name: 'trocar-fonte-torneio',
  enforce: 'pre',
  async resolveId(fonte, importador, opcoes) {
    if (!/(^|\/)data\/fonte(\.ts)?$/.test(fonte)) return null;
    const r = await this.resolve(fonte, importador, { ...opcoes, skipSelf: true });
    return r && r.id.endsWith('/src/data/fonte.ts') ? fonteTorneio : null;
  },
});

export default defineConfig({
  site: 'https://aradafutsalcup.pt',
  srcDir: './src-torneio',
  publicDir: './src-torneio/public',
  outDir: './dist-torneio',
  build: { inlineStylesheets: 'always' },
  vite: { build: { assetsInlineLimit: 0 }, plugins: [trocarFonte()] },
});
