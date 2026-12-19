// @ts-check
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from 'astro/config';
import sharp from 'sharp';
import { torneio } from './src/data/torneio.ts';

// Site 100% estático, servido pelo Cloudflare Workers (static assets) a partir de dist/.
const paginaUnica = torneio.fase === 'pre-sorteio' && !torneio.modoRevisao;

// No modo de revisão (torneio.modoRevisao) gera um robots.txt que bloqueia tudo.
// Fora desse modo não gera robots.txt (o site fica indexável).
/** @returns {import('astro').AstroIntegration} */
const robotsRevisao = () => ({
  name: 'robots-revisao',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      if (!torneio.modoRevisao) return;
      await writeFile(new URL('robots.txt', dir), 'User-agent: *\nDisallow: /\n');
    },
  },
});

// Antes do sorteio o site é uma só página: as páginas que ainda não têm conteúdo redirecionam
// (301) para o Início ou para a secção certa. Na fase 'grupos' não há _redirects.
/** @returns {import('astro').AstroIntegration} */
const redirecionamentos = () => ({
  name: 'redirecionamentos-pagina-unica',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      if (!paginaUnica) return;
      const regras = [
        ['/jogos', '/'],
        ['/grupos', '/'],
        ['/cromos', '/'],
        ['/patrocinar', '/#patrocinadores'],
        ['/contactos', '/#local'],
      ];
      const linhas = regras.flatMap(([de, para]) => [`${de} ${para} 301`, `${de}/ ${para} 301`]);
      await writeFile(new URL('_redirects', dir), `${linhas.join('\n')}\n`);
    },
  },
});

/** WOFF (1) → TTF, para o Pango (sharp) usar as fontes do site na imagem de partilha. */
function woffParaTtf(/** @type {Buffer} */ buf) {
  const n = buf.readUInt16BE(12);
  const tabelas = Array.from({ length: n }, (_, i) => {
    const o = 44 + i * 20;
    return {
      tag: buf.readUInt32BE(o),
      offset: buf.readUInt32BE(o + 4),
      comprimido: buf.readUInt32BE(o + 8),
      original: buf.readUInt32BE(o + 12),
      checksum: buf.readUInt32BE(o + 16),
    };
  });
  let entradas = 1;
  let seletor = 0;
  while (entradas * 2 <= n) {
    entradas *= 2;
    seletor++;
  }
  const cabeca = Buffer.alloc(12 + 16 * n);
  cabeca.writeUInt32BE(buf.readUInt32BE(4), 0);
  cabeca.writeUInt16BE(n, 4);
  cabeca.writeUInt16BE(entradas * 16, 6);
  cabeca.writeUInt16BE(seletor, 8);
  cabeca.writeUInt16BE(n * 16 - entradas * 16, 10);
  const partes = [cabeca];
  let pos = cabeca.length;
  tabelas.forEach((t, i) => {
    const bruto = buf.subarray(t.offset, t.offset + t.comprimido);
    const dados = t.comprimido < t.original ? inflateSync(bruto) : bruto;
    const o = 12 + i * 16;
    cabeca.writeUInt32BE(t.tag, o);
    cabeca.writeUInt32BE(t.checksum, o + 4);
    cabeca.writeUInt32BE(pos, o + 8);
    cabeca.writeUInt32BE(t.original, o + 12);
    const enchimento = (4 - (dados.length % 4)) % 4;
    partes.push(dados, Buffer.alloc(enchimento));
    pos += dados.length + enchimento;
  });
  return Buffer.concat(partes);
}

// Imagem de partilha (og:image, 1200×630): a foto dos vencedores à direita, a desvanecer para o
// bordô à esquerda, o nome do torneio, as datas e (antes do sorteio) "Inscrições abertas".
/** @returns {import('astro').AstroIntegration} */
const imagemPartilha = () => ({
  name: 'imagem-partilha',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const L = 1200;
      const A = 630;
      const raiz = new URL('./', import.meta.url);
      const fonte = join(tmpdir(), 'aradafutsalcup-barlow-condensed-800.ttf');
      await writeFile(
        fonte,
        woffParaTtf(
          await readFile(
            new URL('node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff', raiz),
          ),
        ),
      );
      const texto = async (/** @type {string} */ markup, /** @type {number} */ tamanho, largura = 640) =>
        sharp({
          text: { text: markup, font: `Barlow Condensed ExtraBold, ${tamanho}`, fontfile: fonte, rgba: true, dpi: 72, width: largura },
        })
          .png()
          .toBuffer({ resolveWithObject: true });

      // Foto: 760px da direita, com máscara (transparente à esquerda e nas pontas de cima e de baixo).
      const larguraFoto = 760;
      const mascara = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${larguraFoto}" height="${A}">
          <defs>
            <linearGradient id="h" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stop-color="#fff" stop-opacity="0"/>
              <stop offset="0.25" stop-color="#fff" stop-opacity="0.35"/>
              <stop offset="0.6" stop-color="#fff" stop-opacity="1"/>
            </linearGradient>
          </defs>
          <rect width="100%" height="100%" fill="url(#h)"/>
        </svg>`,
      );
      const foto = await sharp(await readFile(new URL('src/assets/img/vencedores-2025.jpg', raiz)))
        .resize(larguraFoto, A, { fit: 'cover', position: 'attention' })
        .ensureAlpha()
        .composite([{ input: mascara, blend: 'dest-in' }])
        .png()
        .toBuffer();

      const nome = await texto('<span foreground="#ffffff">ABÍLIO PINTO\nFUTSAL CUP</span>', 112);
      const datas = await texto(`<span foreground="#ffffff">21–27 DEZEMBRO · PAVILHÃO DE ARADA</span>`, 34);
      const camadas = [
        { input: foto, left: L - larguraFoto, top: 0 },
        { input: nome.data, left: 72, top: 140 },
        { input: datas.data, left: 72, top: 140 + nome.info.height + 28 },
      ];
      if (paginaUnica) {
        const etiqueta = await texto('<span foreground="#7a1e2c">INSCRIÇÕES ABERTAS</span>', 34);
        const larguraEtiqueta = etiqueta.info.width + 48;
        const fundo = Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${larguraEtiqueta}" height="64"><rect width="100%" height="100%" rx="32" fill="#ffffff"/></svg>`,
        );
        const topoEtiqueta = 140 + nome.info.height + 28 + datas.info.height + 36;
        camadas.push(
          { input: fundo, left: 72, top: topoEtiqueta },
          { input: etiqueta.data, left: 72 + 24, top: topoEtiqueta + Math.round((64 - etiqueta.info.height) / 2) },
        );
      }
      await sharp({ create: { width: L, height: A, channels: 3, background: '#7a1e2c' } })
        .composite(camadas)
        .png()
        .toFile(new URL('og.png', dir).pathname);
    },
  },
});

// A /componentes (catálogo interno, com dados de exemplo inventados) só existe em desenvolvimento
// e no modo de revisão: fora disso é apagada do build de produção.
/** @returns {import('astro').AstroIntegration} */
const semCatalogo = () => ({
  name: 'sem-catalogo-em-producao',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      if (torneio.modoRevisao) return;
      await rm(new URL('componentes/', dir), { recursive: true, force: true });
    },
  },
});

// Cabeçalhos de segurança: public/_headers é copiado para dist/ e aqui completa-se a CSP.
// - Scripts: nunca inline (vão todos para ficheiros: ver `vite` abaixo); script-src 'self'.
// - CSS: inline num <style> por página (evita pedidos que bloqueiam a primeira pintura); cada
//   bloco entra na CSP pelo seu hash em style-src. Nunca 'unsafe-inline'.
// - Atributos style="…" (variáveis CSS calculadas no build): passam a data-e="id" e a regra vai
//   para o <style> da própria página ([data-e="id"]{… !important}, a mesma prioridade de um
//   style=""). Assim style-src-attr é 'none' e a CSP tem só um hash por página.
// - Os static assets dos Workers aceitam no máximo 2000 caracteres por linha no _headers (acima
//   disso o deploy falha): o build falha aqui antes, com uma mensagem clara.
const LIMITE_LINHA_HEADERS = 2000;
/** @returns {import('astro').AstroIntegration} */
const cabecalhosSeguranca = () => ({
  name: 'cabecalhos-seguranca',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const paginas = (await readdir(dir, { recursive: true })).filter((f) => f.endsWith('.html'));
      const desfazer = (v) => v.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
      const importante = (decl) =>
        decl
          .split(';')
          .map((d) => d.trim())
          .filter(Boolean)
          .map((d) => (d.endsWith('!important') ? d : `${d} !important`))
          .join(';');
      // As páginas do admin (/admin/*) têm a sua própria CSP (mesmas regras, com os hashes delas):
      // assim a linha da CSP das páginas públicas não muda por causa do admin.
      const doAdmin = (/** @type {string} */ f) => f.startsWith('admin/') || f.startsWith('admin\\');
      const blocos = new Set();
      const blocosAdmin = new Set();
      for (const f of paginas) {
        const url = new URL(f, dir);
        let html = await readFile(url, 'utf8');
        if (/<script(?![^>]*\bsrc=)[^>]*>/.test(html)) {
          throw new Error(`CSP: ${f} tem um <script> inline (deve ir para um ficheiro).`);
        }
        // style="…" → data-e="id" + regra no <style> da página.
        const regras = new Map();
        html = html.replace(/(<[a-zA-Z][^>]*?)\sstyle="([^"]*)"/g, (_, inicio, valor) => {
          const decl = desfazer(valor);
          const id = createHash('sha256').update(decl).digest('base64url').slice(0, 10);
          regras.set(id, decl);
          return `${inicio} data-e="${id}"`;
        });
        if (regras.size) {
          const css = [...regras].map(([id, decl]) => `[data-e="${id}"]{${importante(decl)}}`).join('');
          if (/<\/style>/.test(html.split('</head>')[0])) {
            html = html.replace(/<\/style>/, `${css}</style>`);
          } else {
            html = html.replace('</head>', `<style>${css}</style></head>`);
          }
        }
        if (/\sstyle="/.test(html)) throw new Error(`CSP: ficou um atributo style em ${f}.`);
        await writeFile(url, html);
        for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
          // A 404 também pode aparecer dentro do /admin (endereço que não existe).
          if (doAdmin(f) || f === '404.html') blocosAdmin.add(m[1]);
          if (!doAdmin(f)) blocos.add(m[1]);
        }
      }
      const hash = (v) => `'sha256-${createHash('sha256').update(v).digest('base64')}'`;
      const ficheiro = new URL('_headers', dir);
      const texto = await readFile(ficheiro, 'utf8');
      if (!texto.includes('__HASHES_STYLE__')) throw new Error('_headers sem __HASHES_STYLE__');
      let final = texto.replace('__HASHES_STYLE__', [...blocos].map(hash).sort().join(' '));
      if (paginas.some(doAdmin)) {
        const csp = texto.split('\n').find((l) => l.includes('Content-Security-Policy:') && l.includes('__HASHES_STYLE__'));
        if (!csp) throw new Error('_headers: não encontrei a linha da CSP');
        const cspAdmin = csp.replace('__HASHES_STYLE__', [...blocosAdmin].map(hash).sort().join(' '));
        final += [
          '',
          '# Admin: a mesma CSP, com os hashes das páginas do admin (gerado no build).',
          '/admin/*',
          '  ! Content-Security-Policy',
          cspAdmin,
          '  X-Robots-Tag: noindex, nofollow',
          '',
        ].join('\n');
      }
      const longa = final.split('\n').find((l) => l.length > LIMITE_LINHA_HEADERS);
      if (longa) {
        throw new Error(
          `_headers: uma linha tem ${longa.length} caracteres (máx. ${LIMITE_LINHA_HEADERS}): ${longa.slice(0, 60)}…`,
        );
      }
      await writeFile(ficheiro, final);
    },
  },
});

// Páginas da fase "torneio" (src-torneio/): build separado (astro.torneio.config.mjs), para o
// site de hoje não mudar nem um byte. Junta-se o resultado no fim:
// - páginas em dist/v/torneio/… (o Worker serve-as no endereço público quando a fase é "torneio"
//   ou em pré-visualização; /v/… nunca se abre diretamente);
// - ficheiros com hash no nome em dist/_astro/ (nunca substitui um ficheiro diferente);
// - CSP própria no fim do _headers (/v/*): as mesmas regras, com os hashes dos <style> destas páginas.
/** @returns {import('astro').AstroIntegration} */
const paginasTorneio = () => ({
  name: 'paginas-torneio',
  hooks: {
    'astro:build:done': async ({ dir }) => {
      const { spawnSync } = await import('node:child_process');
      const { cp, mkdir, stat } = await import('node:fs/promises');
      const raiz = new URL('./', import.meta.url);
      const saida = new URL('dist-torneio/', raiz);
      await rm(saida, { recursive: true, force: true });
      const r = spawnSync('npx', ['astro', 'build', '--config', 'astro.torneio.config.mjs'], {
        cwd: raiz,
        stdio: 'inherit',
        env: { ...process.env },
      });
      if (r.status !== 0) throw new Error('Build das páginas do torneio falhou.');

      const desfazer = (v) => v.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
      const importante = (decl) =>
        decl
          .split(';')
          .map((d) => d.trim())
          .filter(Boolean)
          .map((d) => (d.endsWith('!important') ? d : `${d} !important`))
          .join(';');
      const ficheiros = await readdir(saida, { recursive: true });
      const blocos = new Set();
      for (const f of ficheiros) {
        const origem = new URL(f, saida);
        if ((await stat(origem)).isDirectory()) continue;
        if (f.startsWith('_astro/') || f.startsWith('_astro\\')) {
          const destino = new URL(f, dir);
          const existente = await readFile(destino).catch(() => null);
          const novo = await readFile(origem);
          if (existente && !existente.equals(novo)) throw new Error(`_astro: ${f} já existe com outro conteúdo.`);
          if (!existente) await cp(origem, destino);
          continue;
        }
        if (!f.endsWith('.html')) throw new Error(`Páginas do torneio: ficheiro inesperado ${f}`);
        let html = await readFile(origem, 'utf8');
        if (/<script(?![^>]*\bsrc=)(?![^>]*type="application\/json")[^>]*>/.test(html)) {
          throw new Error(`CSP: v/torneio/${f} tem um <script> inline (deve ir para um ficheiro).`);
        }
        const regras = new Map();
        html = html.replace(/(<[a-zA-Z][^>]*?)\sstyle="([^"]*)"/g, (_, inicio, valor) => {
          const decl = desfazer(valor);
          const id = createHash('sha256').update(decl).digest('base64url').slice(0, 10);
          regras.set(id, decl);
          return `${inicio} data-e="${id}"`;
        });
        if (regras.size) {
          const css = [...regras].map(([id, decl]) => `[data-e="${id}"]{${importante(decl)}}`).join('');
          html = /<\/style>/.test(html.split('</head>')[0])
            ? html.replace(/<\/style>/, `${css}</style>`)
            : html.replace('</head>', `<style>${css}</style></head>`);
        }
        if (/\sstyle="/.test(html)) throw new Error(`CSP: ficou um atributo style em v/torneio/${f}.`);
        for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) blocos.add(m[1]);
        const destino = new URL(`v/torneio/${f}`, dir);
        await mkdir(new URL('./', destino), { recursive: true });
        await writeFile(destino, html);
      }
      // A 404 também pode aparecer no lugar de uma página do torneio.
      const html404 = await readFile(new URL('404.html', dir), 'utf8');
      for (const m of html404.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) blocos.add(m[1]);

      const hash = (v) => `'sha256-${createHash('sha256').update(v).digest('base64')}'`;
      const modelo = await readFile(new URL('public/_headers', raiz), 'utf8');
      const csp = modelo.split('\n').find((l) => l.includes('Content-Security-Policy:') && l.includes('__HASHES_STYLE__'));
      if (!csp) throw new Error('_headers: não encontrei a linha da CSP');
      const linhaCsp = csp.replace('__HASHES_STYLE__', [...blocos].map(hash).sort().join(' '));
      if (linhaCsp.length > LIMITE_LINHA_HEADERS) {
        throw new Error(`_headers: a CSP do torneio tem ${linhaCsp.length} caracteres (máx. ${LIMITE_LINHA_HEADERS}).`);
      }
      const ficheiro = new URL('_headers', dir);
      const texto = await readFile(ficheiro, 'utf8');
      await writeFile(
        ficheiro,
        `${texto}${[
          '',
          '# Fase "torneio": páginas servidas pelo Worker a partir de /v/torneio/ (a mesma CSP, com os hashes delas).',
          '/v/*',
          '  ! Content-Security-Policy',
          linhaCsp,
          '',
        ].join('\n')}`,
      );
      await rm(saida, { recursive: true, force: true });
    },
  },
});

export default defineConfig({
  site: 'https://aradafutsalcup.pt',
  // CSS inline (autorizado por hash na CSP); JS sempre em ficheiros. Nunca 'unsafe-inline'.
  build: { inlineStylesheets: 'always' },
  vite: { build: { assetsInlineLimit: 0 } },
  integrations: [robotsRevisao(), redirecionamentos(), imagemPartilha(), semCatalogo(), cabecalhosSeguranca(), paginasTorneio()],
});
