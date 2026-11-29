# aradafutsalcup.pt

Site oficial da **Abílio Pinto Futsal Cup**, 2.ª edição do Torneio de Futsal de Natal de Arada (Junta de Freguesia de Arada).

- **Stack:** Astro (site estático), alojado no Cloudflare Pages.
- **Dados do torneio:** `src/data/torneio.ts`, a fonte única de verdade (datas, números, links).
- **Cores e tipos de letra:** `src/styles/global.css`. As fontes são servidas pelo próprio site (Fontsource), sem pedidos ao Google.

## Desenvolver

```bash
npm install
npm run dev      # http://localhost:4321
npm run build    # gera dist/
npm run preview  # pré-visualiza o build
```

## Publicar (Cloudflare Pages)

Cada `git push` para `main` publica o site automaticamente.

Configuração do projeto no Cloudflare Pages:

| Campo | Valor |
| --- | --- |
| Framework preset | Astro |
| Build command | `npm run build` |
| Build output directory | `dist` |
| Variável de ambiente | `NODE_VERSION` = `22` |

Domínios personalizados: `aradafutsalcup.pt` e `www.aradafutsalcup.pt`.

## Por preencher

Em `src/data/torneio.ts`:

- `linkInscricao`: link do formulário de inscrição (enquanto vazio, "Inscrever equipa" abre um email para a Junta);
- `morada`: morada do pavilhão (texto); o link do mapa está em `links.comoChegar`;
- `primeiraEdicao.video`: link do vídeo de 2025 (as cápsulas "▶" passam a abri-lo);
- `inicio`: hora do 1.º jogo, quando houver horários.

## Fase do site

Com `fase: 'pre-sorteio'` (e `modoRevisao: false`) o site é uma só página (`src/components/unica/`).
O build gera `dist/_redirects` (/jogos, /grupos e /cromos → /; /patrocinar → /#patrocinadores;
/contactos → /#local) e a imagem de partilha `dist/og.png`. Com `fase: 'grupos'` volta o site completo.

## Logótipos dos patrocinadores

Os originais ficam em `public/patrocinadores/` e nunca são alterados. `python3 scripts/logos.py`
gera as cópias tratadas em `src/assets/patrocinadores/` (fundo uniforme removido, margem recortada,
resolução aumentada quando o original é pequeno) e a versão clara da Abílio Pinto. Depois, liga o
ficheiro ao patrocinador em `src/data/torneio.ts` (`logo: 'nome-do-ficheiro'`). O site serve-os em
AVIF/WebP com srcset e acerta o tamanho de cada um para terem o mesmo peso visual.
