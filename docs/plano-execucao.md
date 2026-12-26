# Plano de execução — site completo do torneio

Dec 15, 2026 · @maior · revisto a 19 de dezembro (sorteio feito sem público; 13 equipas em 3 grupos)

## Estado em 20/12, 00h45

Esta secção serve para uma sessão nova continuar sem perder nada. O resto do documento é o plano original (algumas partes foram ultrapassadas pelo que está aqui). Por o repositório ser público, aqui não há nomes de jogadores nem dados pessoais: esses ficam em `privado/`.

### Em produção

- **Site público:** fase **"torneio"** desde 19/12, 17h40 (trocada pelo Rodrigo; verificações em produção bem).
- **Último commit de código em produção:** `2bd9635` (partes A, B, C e D).
- **D1 "torneio":** 13 equipas, 22 jogos da fase de grupos, 150 jogadores reais (70 com foto); 0 acontecimentos, 0 cervejas, 0 dados de teste.
- **R2 `aradafutsalcup-media`** (privado): 420 ficheiros (70 fotos em 3 tamanhos, AVIF e WebP), servidos só pelo Worker em /media/.

| Migração | O quê | Bookmark guardado antes de aplicar |
| --- | --- | --- |
| 0001_inicial, 0002_anulacao_unica | Esquema base e anulação única | — (base de dados vazia) |
| 0003_tres_grupos, 0004_equipas_e_calendario | 3 grupos; 13 equipas e os 22 jogos | `00000006-00000000-00005146-9a892bf6888b50cf2ee9d67aa7ddd97f` (antes); `00000007-00000000-00005146-340f995518cb12aee50954817ddf97c2` (depois dos dados) |
| 0005_mesa | Chave dos acontecimentos e relógio da mesa | `0000002f-00000000-00005146-256b9f17b0f4428e2ed3e353c2e0873d` |
| 0006_slug, 0007_slugs_equipas | Endereços /equipas/<slug> | `0000003e-00000000-00005146-b5003b081a73318fabf4ba36a5a29cab` |
| 0008_segundo_amarelo | Marca do 2.º amarelo (expulsão) | `00000041-00000000-00005146-3e3b40b45caae10c85c9f28607bb8571` |
| 0009_cervejas_chave | Chave das cervejas (bar sem rede) | `00000047-00000000-00005146-bd7aa2255ff2d76ca25553ad9db793fb` |
| 0010_nome_curto | Nome curto dos jogadores | `00000051-00000000-00005146-4e2de46d7c5e2ef662da19b235f04e3a` |
| (dados, por script revisto) | Nomes curtos dos 150 (`privado/nomes-curtos.sql`), uma correção como edição do admin (jogador 133) e `autoriza_imagem = 1` nos 150 | `00000052-00000002-00005146-7d74f9d57ef0bfe7ed354af4407d1a21` |
| 0012_fotos | Formato e unicidade do identificador da foto (a coluna já existia) | `0000009f-00000000-00005146-3f4ed21e0b9b78a6faa27349ab135011` |
| (dados, por script revisto) | Fotos de 70 jogadores (`privado/fotos-jogadores.sql`) | `0000009f-00000004-00005147-76272d4a1931b047a9ae0cfb422a8e48` |
| 0013_rececao | Perfil `rececao` (permissões recriadas com as mesmas 3 linhas), C e GR na ficha, tabela `rececao`, parte do jogo nos acontecimentos | `0000013c-00000000-00005147-3f1602991cbf78a49274ceed6bf69fb4` |
| (dados) | Permissão da conta da receção (perfil `rececao`) | `0000013d-00000000-00005147-3d6e6f87c5e3868e4e0a2583b2822bea` |
| (dados, por script revisto) | Números das camisolas de 4 equipas (46 jogadores) e 2 guarda-redes do Campo Grande FC (`privado/numeros/numeros.sql`) | `00000179-00000000-00005148-98c0bd4c7269d1d5293921a9a8cc85f0` |

Os bookmarks das 0003–0005 foram recuperados do histórico das sessões; a correspondência exata com cada migração não é garantida. Voltar atrás (só com autorização do Rodrigo): `npx wrangler d1 time-travel restore torneio --bookmark=<bookmark>`.

**Funcionalidades em produção** (as públicas só aparecem na fase "torneio" ou na pré-visualização):

- **Worker:** fase na D1; Cloudflare Access em /admin e /api/admin (perfis admin, mesa, bar); pré-visualização por cookie assinado; dados de teste (só em pre-sorteio); registo de alterações; Idempotency-Key em todas as escritas; CSP restrita também no admin.
- **Admin** (/admin): fase, pré-visualização, dados de teste, eliminatórias (rascunho, publicar, sorteio de empates), nomes dos jogadores (editar o nome curto), registo de alterações.
- **Mesa** (/admin/mesa):
  - relógio no servidor, golos, autogolos, golo sem marcador, cartões, penáltis, prolongamento e desfazer;
  - fila sem rede; com a sessão expirada, aviso com "Iniciar sessão" e a fila sai depois do login, sem duplicar;
  - expulsões: o expulso sai da escolha e o 2.º amarelo é expulsão; suspensos assinalados.
- **Bar** (/admin/bar):
  - um botão por equipa; toques seguidos somam (até 20); Desfazer 10 s e Anular no histórico;
  - fila sem rede, sessão expirada e Wake Lock; 2 colunas a partir de 600px;
  - limites: 20 por pedido, 150 por conta em 5 min.
- **Site do torneio:**
  - Início (destaque, jogos, classificação, marcadores, top 3 da Taça), Jogos, Grupos (com o quadro quando publicado) e Equipas;
  - página de cada equipa (/equipas/<slug>) e de cada jogo (/jogos/<ref>: cronologia em direto, partilhar, .ics, mapa);
  - Taça da Cerveja (/taca-da-cerveja); direto por WebSocket; meta OG por página.
- **Build e deploy:** `npm run build` = astro build + typecheck do Worker + testes (falha se algum falhar); o hook `.githooks/pre-push` corre o mesmo. Confirmar no painel do Workers Builds que o comando de build é `npm run build`.

### Regras e decisões tomadas

- **Fases:** pre-sorteio → torneio → terminado. Não há fase "sorteio" (o sorteio foi feito sem público).
- **Grupos:** A (5 equipas, uma folga por jornada), B (4), C (4). Vitória 3, empate 1, derrota 0.
- **Eliminatórias** (comissão, 20/12): passam 8 (3 do A, 2 do B, 2 do C e o melhor 3.º entre B e C).
  - **Cruzamentos provisórios** (rascunho no admin, por aprovar):
    - Q1 1.ºA × melhor 3.º; Q2 1.ºB × 3.ºA; Q3 1.ºC × 2.ºA; Q4 2.ºB × 2.ºC (sábado 26, às 19h, 20h, 21h e 22h);
    - M1 V.Q1 × V.Q4; M2 V.Q2 × V.Q3; 3.º lugar e final no domingo 27 (horas por confirmar).
  - Só ficam públicos quando o admin publicar. Os lugares preenchem-se só com jogos terminados.
- **Desempates:** pontos, confronto direto (mini-liga entre as empatadas), diferença de golos, golos marcados, menos golos sofridos, fair-play e sorteio (escolhido no admin, fica no registo).
- **Fair-play:** amarelo 1; **dois amarelos no mesmo jogo = 1 + 1 = 2** (decisão da comissão); vermelho direto 3.
  - O 2.º amarelo é expulsão para tudo o resto: o jogador sai da escolha de golos e penáltis, cumpre suspensão no jogo seguinte e aparece "2.º amarelo · expulsão" na cronologia.
  - No plantel conta como 2 amarelos e 0 vermelhos.
- **Desempate por fase:** quartos e meias vão direto a penáltis; final com prolongamento 2×5 min e depois penáltis; 3.º/4.º lugar com penáltis diretos (por confirmar).
- **Nomes curtos:** no público, na mesa e no bar só o primeiro nome e o último apelido; o nome completo só no admin.
  - As partículas (da, de, do, das, dos, e) nunca são o apelido; a capitalização é corrigida.
  - Colisões na mesma equipa: outro apelido e, se preciso, dois.
  - Guardado em `jogadores.nome_curto`, editável no admin (vazio = calculado).
- **Autorização de imagem:** confirmada pela organização a 19/12 para os 150 jogadores reais; jogadores novos entram a 0.
- **Privacidade:**
  - O repositório é público: nomes dos jogadores, fotos e relatórios ficam em `privado/` (fora do git).
  - Nunca CC, NIF nem telefone; nunca nomes nem telefones dos responsáveis.
  - Dados reais só entram por migrações ou scripts revistos pelo Rodrigo.
- **Textos:** nunca "16 equipas", "4 grupos" nem "192" (os números vêm dos dados); "jogadores"/"atletas"; nunca preços de patrocínio; não mexer em public/regulamento.pdf.
- **Design:** manter o aprovado; animar só transform/opacity, com "reduzir movimento"; CSP sem 'unsafe-inline'.

### Processo combinado com o Rodrigo

1. **Migrações na D1 de produção e push só com autorização explícita**, pedida de cada vez.
2. **Bookmark da D1 antes** de cada migração ou escrita de dados (`npx wrangler d1 time-travel info torneio --json`).
3. **Site público igual byte a byte** enquanto a fase não mudar:
   - build com o relógio fixo e comparação dos hashes do dist/ (só o `_headers` pode crescer no fim, com o prefixo igual);
   - cabeçalhos de produção comparados antes e depois.
4. **Antes do push:** testes, typecheck (Worker e scripts das páginas), ensaio no navegador com capturas a 390 e 1440, sem erros de consola nem de CSP.
5. **Depois do push:**
   - build concluída;
   - produção comparada (só mudam /api/estado e a contagem decrescente);
   - endereços novos a 404 em pre-sorteio e admin, mesa e bar a 302;
   - D1 com 0 acontecimentos, 0 cervejas e 0 dados de teste.
6. **No fim de cada ensaio:** 0 acontecimentos, 0 cervejas e 0 dados de teste.
7. Commits pequenos e separados. Para cada parte nova: plano curto, capturas e só depois push com aprovação.
8. Quando o Rodrigo disser que trocou a fase: verificar o público (Início, Jogos, Grupos, Equipas, Regulamento) a 390 e 1440, os cabeçalhos de segurança e que o /api/torneio devolve os dados reais.

### O que falta (por esta ordem)

As partes A, B, C e D estão em produção. O que está por fazer vem no fim da parte D.

**B. Ficha de jogo (mesa):** em produção (migração 0011).
- **Dados:** tabela da ficha por jogo e equipa (jogadores marcados, número da camisola só para esse jogo — por omissão o do plantel — e suspensos confirmados), com auditoria ao guardar e ao juntar.
- **API:** `POST /api/admin/ficha` (mesa e admin) para "Guardar ficha" (substitui a da equipa) e "Outro jogador do plantel" (junta à ficha), com a mesma fila sem rede e idempotência.
- **Comportamento:**
  - sem ficha, funciona com o plantel inteiro (como hoje);
  - com ficha, a escolha de golo, autogolo, cartões e penáltis mostra só a ficha, mais "Outro jogador do plantel", e o servidor recusa registos de quem não está na ficha;
  - suspenso (vermelho direto ou 2.º amarelo no jogo anterior): aparece com "SUSPENSO" e só entra com "Marcar mesmo assim" (fica na auditoria).
- **Página pública do jogo:** secção "Ficha de jogo" (número e nome curto); sem ficha, o plantel inteiro com a nota "Ficha de jogo ainda por entregar".
- **Dados de teste:** as fichas de teste apagam-se com os outros dados de teste.
- **Testes:** ficha vazia = plantel inteiro; ficha definida filtra as escolhas; "Outro jogador" junta à ficha; suspenso exige confirmação; só mesa e admin editam.

**C. Classificação em direto (tipo Flashscore):** em produção, sem migração.
- **Dados:** o /api/torneio passa a ter, por grupo, a classificação definitiva e a provisória com o resultado do momento (jogos a decorrer ou no intervalo), com os mesmos desempates.
- **No site:**
  - etiqueta "Em direto" e setas ↑/↓ com os lugares ganhos ou perdidos face à definitiva;
  - as duas equipas do jogo realçadas com um ponto a pulsar (sem animação com "reduzir movimento");
  - nota "Classificação provisória, com o resultado em direto".
- **Onde:** Grupos, Início, página da equipa, mini-tabela da página do jogo e tabela do melhor 3.º. Atualiza pelo direto; quando o jogo termina, fica definitiva e as setas desaparecem.
- **Eliminatórias:** os lugares continuam a usar só jogos terminados.
- **Testes:** golo que troca posições; empate em direto; dois jogos do mesmo grupo ao mesmo tempo; desfazer um golo repõe a ordem.

**D. Fotos, logótipos e páginas mais completas:** em produção desde 20/12, 00h30.
- **Verificado em produção:** páginas sem erros de consola nem de CSP a 390 e 1440; os 420 ficheiros de /media iguais aos originais, com tipo e cache certos; ids inventados a 404; silhueta em quem não tem foto; Lighthouse móvel 99 (jogo) e 97 (equipa com 12 fotos), CLS até 0,03.
- **Por fazer:**
  - fotos dos outros 80 jogadores, quando as equipas as enviarem: `scripts/fotos.py`, `scripts/media.mjs`, envio para o R2 e SQL novo (com bookmark e autorização);
  - versões mais compactas dos logótipos do FC Ortiz e do D. Henrique;
  - texto do Regulamento (ainda fala no formato antigo);
  - experimentar a mesa e o bar no telemóvel com login real antes do primeiro jogo.
- O resto desta secção é a especificação original.

- **Fotos:**
  - ficheiros em `privado/fotos/<slug-da-equipa>/<numero>-<primeiro-nome>-<ultimo-apelido>.jpg` (sem número: `<primeiro-nome>-<ultimo-apelido>.jpg`; sem acentos, minúsculas; .jpg/.jpeg/.png/.heic/.webp);
  - script que associa pelo número e confirma pelo nome, com relatório (associadas, sem correspondência, jogadores sem foto); nada é publicado sem o Rodrigo ver o relatório;
  - processamento: orientação, corte quadrado (centrado em cima, ajustável por foto), 96/192/384 px em AVIF e WebP, sem metadados (EXIF, GPS);
  - bucket R2 privado (pedir autorização antes de criar), servido pelo Worker em /media/… com nomes com hash e cache longa, só na fase "torneio" ou na pré-visualização;
  - folha de prova por equipa; remover uma foto = apagar o ficheiro e correr o script.
- **Jogador sem foto:** imagem genérica "sem foto" (silhueta simples e neutra, igual para todos, fundo claro discreto), desenhada em SVG; mostrar na folha de prova.
- **Logótipos:**
  - ficheiros em `privado/logos/<slug>.(png|svg)`; recorte das margens, quadrado com fundo transparente, 32/64/160 px; podem ir para o git;
  - folha de prova com os 13 sobre fundo claro e sobre o bordô;
  - substituem os círculos com sigla em todo o site (listas, tabelas, quadro, destaques, Equipas, Taça, mesa e bar onde couber); a sigla fica como texto alternativo e fallback; equipa sem logótipo fica com o círculo com a sigla.
- **Imagens:** width/height (sem CLS), loading="lazy" fora do primeiro ecrã, srcset e alt com o nome curto.
- **Página do jogo:**
  - antes: contagem decrescente ("Começa daqui a 2 h 15 min"; no dia "Hoje às 19:30"), forma recente, posição e mini-tabela (nas eliminatórias, o percurso), melhores marcadores com foto, ficha/plantéis com foto (no telemóvel, um seletor "Equipa A | Equipa B");
  - a decorrer: mini-placar fixo ao descer, cronologia com foto, golos e cartões lado a lado, mini-tabela em direto;
  - terminado: marcadores com foto, classificação atualizada e próximo jogo de cada equipa;
  - mantém: partilhar, calendário, mapa, anterior/seguinte e cronologia em direto.
- **Página da equipa:**
  - topo com logótipo grande, nome, grupo, posição, pontos, forma e números rápidos (golos marcados e sofridos, cartões, lugar na Taça);
  - próximo jogo com contagem;
  - plantel em grelha de cartões (foto, número, nome curto, golos, cartões; melhor marcador destacado; por número; 2 colunas no telemóvel, 4–5 no computador);
  - depois, jogos e tabela do grupo; o índice de Equipas passa a ter logótipos.
- **Verificações:**
  - /media só serve ficheiros existentes e na fase certa;
  - nomes de ficheiro validados; sem metadados (testar com foto com GPS);
  - imagem "sem foto" quando falta; contagem decrescente na hora de Lisboa;
  - Lighthouse no telemóvel (desempenho ≥ 95, CLS < 0,05);
  - capturas a 390 e 1440 do jogo (antes, a decorrer, terminado), da equipa e do índice de Equipas.

**Pormenores**
- O registo de alterações do admin não tem nome amigável para a ação `jogadores/autoriza-imagem` (falta em `ACOES` de src/scripts/admin.ts; sugestão: "Autorização de imagem confirmada", mostrando a nota).
- Ainda por decidir pela comissão: cruzamentos e horas de domingo, 3.º/4.º lugar, números das camisolas, confronto direto com 3 ou mais empatadas (hoje: mini-liga).
- O site público de "Antes do sorteio" ainda diz o que dizia antes (16 equipas / 4 grupos) até à troca de fase.

## Resumo

O site público continua igual ao de hoje até à troca de fase. Por trás, constrói-se a versão completa e uma área de administração, e a troca passa a ser um botão no admin, sem esperar por um push.

- **Sorteio:** já foi feito, sem público. Não há sorteio ao vivo nem fase "sorteio".
- **Sábado, 19:** o site da fase "torneio" fica pronto em pré-visualização com os dados reais (13 equipas em 3 grupos e os 22 jogos da fase de grupos). Depois da revisão do Rodrigo, troca-se a fase.
- **De 21 a 27 de dezembro:** resultados em direto, inseridos na mesa do jogo, e Taça da Cerveja contada no bar, tudo a partir do telemóvel.

Há dois princípios em todas as decisões:

1. **Segurança primeiro.** O admin só é acessível a emails autorizados, cada pessoa só faz o que o seu papel permite e cada alteração fica registada.
2. **Funcionar no pavilhão.** Ecrãs simples e botões grandes, com "desfazer" em todo o lado, e o registo não se perde se a rede falhar.

## Como funciona a troca

A fase do site passa a estar guardada na base de dados e muda-se no admin, com confirmação. O site público lê a fase a cada visita e mostra a versão certa em segundos.

| Fase | Quando | O que o público vê |
| --- | --- | --- |
| Antes do sorteio | Até à troca de fase (fim de semana de 19 e 20) | A página única de hoje |
| Torneio | Da troca de fase até 27 | O site completo: Início com o jogo em destaque, Jogos, Grupos, Equipas, Jogadores, Estatísticas, Taça da Cerveja |
| Terminado | Depois da final | Vencedores, prémios individuais, classificação final da Taça da Cerveja e agradecimentos |

**Pré-visualização.** Os administradores podem ver qualquer fase antes de ela estar no ar, através de um botão no admin que só muda a vista nesse navegador. Assim, a versão do torneio pode ser revista com os dados reais antes de ir para o ar, sem ninguém de fora a ver.

**Dados de teste.** Há um botão "Carregar dados de teste" e outro "Apagar dados de teste", que só funcionam enquanto a fase for "Antes do sorteio". Assim, o site nunca vai para o ar com equipas inventadas.

**Plano B.** Se o admin falhar, a fase também se muda com uma linha no código e um push, como hoje.

## Arquitetura

Tudo fica no Cloudflare, onde o site já está, no mesmo domínio e no plano gratuito: o Worker atual, uma base de dados D1, um Durable Object para o direto e o Cloudflare Access à porta do admin.

*Diagram: O público só lê; quem escreve passa pelo Access e pelo Worker (arquitetura · 4 tipos de utilizador, 1 porta, 1 Worker)*

O público só lê, e o direto só lhe envia mudanças. Quem escreve (mesa, bar, administrador) passa primeiro pelo Access e depois pela verificação do perfil no Worker, e cada escrita fica na auditoria.

**Números a partir dos dados (19/12).** Nada nas páginas do torneio diz "16 equipas", "4 grupos" ou "192 jogadores" escrito à mão: o número de equipas, de grupos, de equipas por grupo, de jornadas e de jogadores vem sempre da base de dados.

**Decisão de 15/12: sem o adaptador do Astro.** Todas as páginas, de todas as fases, continuam geradas no build, com a CSP de hashes como hoje. O Worker, escrito à mão, escolhe a versão da página pela fase (ou pelo cookie de pré-visualização). Nas fases do torneio, os dados chegam por /api e pelo direto depois de a página abrir, com esqueletos do mesmo tamanho para nada saltar. As cores das equipas vêm de uma folha de estilos gerada pelo Worker.

**Porquê esta e não o Supabase que estava no plano inicial:**

- **Mesmo domínio:** a CSP continua fechada a `'self'`, sem chaves no navegador e sem regras de acesso na base de dados que, mal escritas, deixam tudo aberto.
- **Login sem código nosso:** o Access trata da entrada por email, e não há passwords para guardar nem para recuperar.
- **Um só fornecedor:** o mesmo painel, os mesmos registos e o mesmo deploy por push que já funcionam.
- **Custo zero:** D1, Durable Objects (SQLite) e Access até 50 pessoas cabem no plano gratuito para este volume.

## Área de administração

O admin vive em aradafutsalcup.pt/admin, é pensado primeiro para o telemóvel e tem três perfis. Cada pessoa entra com o seu email e recebe um código, sem passwords para gerir.

| Perfil | Quem | O que pode fazer |
| --- | --- | --- |
| Administrador | Rodrigo e 1 ou 2 pessoas da comissão | Tudo: fases, equipas, jogadores, calendário, correções e registo de alterações |
| Mesa | Quem regista os jogos no pavilhão | Abrir um jogo, controlar o relógio e registar golos, cartões e o resultado final |
| Bar | Quem está ao balcão | Registar cervejas por equipa e desfazer o último registo |

### Sorteio (cortado a 19/12)

O sorteio foi feito sem público. Não há ecrã de sorteio nem fase "sorteio": os grupos e o calendário entram na base de dados por uma migração revista pelo Rodrigo.

**Grupos:** A (5 equipas), B (4) e C (4). No grupo A há 5 jornadas e em cada uma há uma equipa que folga; nas classificações, essa equipa simplesmente não tem jogo nessa jornada.

**Eliminatórias:** passam 8 (3 do grupo A, 2 do B, 2 do C e o melhor 3.º entre B e C; decidido pela comissão a 20/12). Os cruzamentos e os horários são uma proposta ainda por aprovar e ficam como configuração editável no /admin (rascunho; só ficam públicos quando o administrador publicar). Até lá, a página Grupos mostra "Quadro das eliminatórias: em breve". Os lugares preenchem-se sozinhos quando os grupos terminam; um empate que só se resolve por sorteio é escolhido pelo administrador (fica no registo).

### Mesa do jogo

Um ecrã por jogo, para usar com uma mão na mesa do pavilhão.

- **Relógio:** Começar, Pausar, Intervalo, 2.ª parte, Prolongamento, Penáltis e Terminar. O tempo é guardado no servidor, por isso o site mostra o mesmo minuto em todos os telemóveis. A pausa serve para os períodos cronometrados do regulamento.
- **Golo:** toca-se na equipa e depois no número do jogador. O minuto entra sozinho. Há também "Autogolo" e "Golo sem marcador", para quando não se sabe quem marcou.
- **Cartões:** amarelo e vermelho, por jogador. Contam para o fair-play (1 e 3 pontos) e para os castigos (um vermelho = 1 jogo de suspensão, mostrado como aviso no jogo seguinte da equipa).
- **Penáltis:** marcados e falhados, só nas eliminatórias.
- **Desfazer e corrigir:** qualquer acontecimento pode ser apagado ou corrigido. O resultado é sempre recalculado a partir dos acontecimentos, nunca escrito à mão.
- **Terminar o jogo:** mostra um resumo para confirmar (resultado, marcadores e cartões). Só depois a classificação e o quadro das finais são atualizados.
- **Sem rede:** os registos ficam guardados no telemóvel e são enviados quando a rede voltar, sem duplicar. Um indicador mostra "enviado" ou "por enviar".

### Bar: Taça da Cerveja

- Grelha com todas as equipas (13) em botões grandes, com a cor e a sigla de cada uma. Cada toque soma 1 cerveja.
- Depois de cada toque aparece uma confirmação curta ("+1 Javalis") com "Desfazer" durante 10 segundos.
- Para rodadas, há um contador (+1, +2, +5) antes de confirmar.
- O bar vê o total do dia e a classificação. Cada registo guarda quem o fez e a que horas.
- O administrador pode corrigir o total de uma equipa, com motivo obrigatório.

### Gestão

- **Equipas:** nome, sigla de 2 ou 3 letras, cor do equipamento (que é a cor da equipa no site), responsável (só visível no admin) e grupo.
- **Jogadores:** nome, número da camisola, posição (opcional), foto e autorização de imagem. Sem autorização, não há foto. O CC e o NIF nunca entram no site.
- **Importar do formulário:** carrega-se o CSV das respostas do Google Forms. O admin mostra uma pré-visualização (equipas, jogadores e nomes separados do CC e do NIF), deixa corrigir e só depois grava. O CSV não fica guardado.
- **Calendário:** dia, hora e jogo, com os quartos, as meias e as finais preenchidos automaticamente a partir das classificações.
- **Prémios individuais:** Melhor jogador, Melhor guarda-redes e Prémio fair-play, escolhidos pela organização no fim.
- **Registo de alterações:** lista de tudo o que foi feito, por quem e quando, só de leitura.

## Site público na fase do torneio

O site completo segue o design já aprovado (bordô e dourado, navegação flutuante, "Seguir equipa"). Tudo o que muda durante um jogo atualiza-se sozinho, sem recarregar a página.

| Página | O que mostra | Em direto |
| --- | --- | --- |
| Início | Jogo em destaque (o que está a decorrer, ou o próximo), resultados e jogos de hoje, classificações resumidas, melhores marcadores, top 3 da Taça da Cerveja, "Quem apoia" | Sim |
| Jogos | Calendário por dia, com resultado, "A decorrer" ou hora | Sim |
| Página de cada jogo | Placar, minuto, cronologia (golos, cartões), plantéis, "Adicionar ao calendário", "Partilhar resultado" | Sim |
| Grupos | Uma tabela por grupo (A com 5 equipas, B e C com 4), com desempate completo, e o quadro das eliminatórias quando a comissão definir o formato (até lá, "em breve") | Sim |
| Equipas | Uma página por equipa: plantel, jogos, resultados e estatísticas | Sim |
| Jogadores | Fichas com foto (se autorizada), número, equipa, golos e cartões | Sim |
| Estatísticas | Marcadores, fair-play por equipa, melhor ataque e melhor defesa | Sim |
| Taça da Cerveja | Classificação de todas as equipas e regra "1 cerveja = 1 ponto" | Sim |
| Ecrã do pavilhão (/tv) | Placar grande, próximo jogo, classificações e Taça da Cerveja em rotação, para uma televisão | Sim |
| Regulamento, Privacidade, Acessibilidade | Como hoje | Não |

**Classificações.** São calculadas no servidor, pela ordem do regulamento: pontos, confronto direto, diferença de golos, golos marcados, golos sofridos, fair-play e sorteio. Com 3 ou mais equipas empatadas, aplica-se o confronto direto como uma mini-liga entre elas, que é a prática habitual (a confirmar pela comissão). Quando o último critério é o sorteio, o admin pede a ordem à mão.

**O que se vê em direto:** o placar muda com uma animação curta, o minuto avança sozinho e um ponto vermelho "Ao vivo" marca os jogos a decorrer. Se a ligação cair, a página volta a ligar-se sozinha e mostra "a atualizar" em vez de dados velhos.

## Segurança

O admin fica protegido em duas camadas independentes: o Cloudflare Access à porta e a verificação no código de cada pedido. Mesmo que uma falhe, a outra bloqueia.

**Acesso**

- **Cloudflare Access (gratuito até 50 pessoas)** protege /admin e /api/admin. Só entram emails da lista; o código chega por email e a sessão dura 12 horas.
- **Verificação no código:** cada pedido de escrita valida a assinatura do token do Access e confirma o perfil (administrador, mesa ou bar) numa tabela de permissões. O bar não consegue alterar um resultado, mesmo que tente.
- **Sem passwords** guardadas no site, nem chaves secretas no navegador.

**Escrita de dados**

- Todas as escritas passam por pedidos POST com validação rígida dos dados (tipos, limites e equipas e jogadores que existem). As consultas à base de dados são preparadas, sem texto montado à mão.
- Cada escrita leva um identificador único: se a rede repetir o envio, não entra duas vezes.
- Proteção contra pedidos forjados a partir de outros sites (verificação da origem e de um cabeçalho próprio) e limite de pedidos por minuto no /api/admin.
- **Registo de alterações imutável:** quem, quando, o quê, antes e depois. Os acontecimentos dos jogos e as cervejas nunca se apagam de verdade: um "desfazer" acrescenta uma anulação, por isso tudo se reconstrói.

**Site público**

- Só lê: os endereços públicos não aceitam escrita nenhuma, e o canal do direto só envia, nunca recebe.
- Mantêm-se a CSP restrita e os cabeçalhos atuais (A+). O direto usa o mesmo domínio, por isso a CSP não precisa de abrir portas para fora.
- As cores das equipas entram por uma folha de estilos gerada no servidor, e não por atributos `style`, para não partir a CSP.
- Limite de ligações ao direto por endereço, contra abusos.

**Dados pessoais**

- O CC, o NIF e o telefone nunca entram na base de dados do site. Do jogador, o site só guarda o nome, o número, a foto e a autorização de imagem.
- As fotos só aparecem com autorização. Para menores de 18 anos, a autorização tem de ser do encarregado de educação.
- Fotos e dados dos jogadores são apagados ou anonimizados até 31 de janeiro de 2027, exceto o que a Junta quiser guardar como arquivo da edição, com autorização.

**Cópias e verificação**

- A base de dados D1 permite voltar a qualquer minuto dos últimos 7 dias (Time Travel). Além disso, há uma exportação automática no fim de cada dia de jogos.
- Antes de sábado: /security-review de novo, testes automáticos das permissões (bar a tentar mudar um resultado, um visitante a tentar escrever) e um teste de carga com 500 pessoas ligadas ao direto.

## Experiência de utilizador

Quem usa o site e quem usa o admin estão em situações muito diferentes, por isso cada um tem regras próprias.

**Público (bancada, casa, telemóvel)**

- A primeira coisa no Início responde "o que se passa agora?": o jogo a decorrer ou o próximo, com a hora.
- "Seguir equipa" põe a equipa escolhida em primeiro: o próximo jogo, a posição no grupo e os seus jogadores.
- O direto é discreto: o número do placar muda com uma animação curta, sem sons nem janelas a saltar. Com "reduzir movimento" ligado, muda sem animação.
- "Partilhar resultado" gera uma imagem com o placar e as cores das equipas, pronta para as stories. É a melhor publicidade gratuita do torneio.
- Rápido em rede móvel fraca: a página chega já preenchida e o direto só acrescenta o que muda.

**Mesa (pavilhão, uma mão, com pressa)**

- Um jogo por ecrã, com botões de pelo menos 56 px e o placar sempre visível no topo.
- O golo leva 2 toques: equipa e número. O minuto entra sozinho.
- "Desfazer" visível durante 10 segundos depois de cada ação, e qualquer acontecimento pode ser corrigido depois.
- Só se pede confirmação no que não se recupera facilmente: terminar o jogo.
- Alto contraste para luz forte, ecrã sempre ligado durante o jogo e um indicador de rede claro.

**Bar (balcão, fila de gente)**

- Um ecrã, um botão por equipa (13) com a cor e a sigla, um toque por cerveja.
- A confirmação "+1" é visível de longe, com "Desfazer" logo ao lado.
- Sem menus nem navegação: o perfil Bar só vê este ecrã.

**Formação:** 10 minutos com cada pessoa da mesa e do bar no sábado, com um jogo e uma rodada de cervejas a fingir.

## Cronograma (revisto a 19/12)

O sorteio já foi feito, por isso a prioridade passa para o site do torneio e para a mesa do jogo. Cada passo acaba com um push e o site público continua igual até à troca de fase.

**Já feito (fase 1, fundações)**

- [x] Cloudflare Access para /admin, /admin/* e /api/admin/*, com os perfis administrador, mesa e bar
- [x] Base de dados D1 em produção, API com Access e perfis, fase lida da base de dados, pré-visualização, dados de teste e admin mínimo
- [x] Escrita da mesa (acontecimentos) e do bar (cervejas), com testes que provam que a mesa só regista acontecimentos e o bar só regista cervejas

**Sábado, 19 — site do torneio em pré-visualização**

- [x] Rodrigo: aprovar as siglas e as cores propostas e rever a migração com os dados reais (equipas, grupos, 22 jogos)
- [x] Claude Code: importação dos jogadores do CSV do formulário, com pré-visualização (nome e número; o CC e o NIF nunca entram)
- [x] Claude Code: páginas Início, Jogos, Grupos e Equipas da fase "torneio", com os dados da D1 e esqueletos do mesmo tamanho
- [ ] Rodrigo: rever em pré-visualização e trocar a fase

**Até domingo, 20, à noite — mesa e resultados em direto**

- [x] Claude Code: mesa do jogo (relógio, golos, cartões, penáltis, desfazer, envio sem rede), em /admin/mesa
- [x] Claude Code: resultados em direto e classificações (grupo A com 5 equipas: quem folga não tem jogo nessa jornada), com testes de desempate
- [x] Claude Code: motor das eliminatórias a receber o formato como configuração (rascunho, publicação, lugares automáticos, sorteio no admin)
- [x] Testes de ponta a ponta com um jogo a fingir, em pré-visualização (automáticos e num ensaio local no navegador; falta o ensaio em produção, com o Access)

**Até segunda, 21 — bar**

- [ ] Claude Code: ecrã do bar e classificação da Taça da Cerveja
- [ ] Formação de 10 minutos para a mesa e o bar

**Segunda, 21:** primeiro jogo, às 19h30.

**Ponto da situação — segunda, 21/12, 18:20**

Em produção (todos os pushes antes das 18:30; depois disso nada até ao fim dos jogos de hoje):

- 15:57 — Fase 1: Taça da Cerveja passa a Taça do Bar (`/taca-da-cerveja` com 301), páginas Contactos, Patrocinar, Privacidade e Acessibilidade na fase torneio, relógio da mesa ao segundo e "Acertar tempo".
- 16:06 — Bloco 1: o aviso de tolerância desaparece na mesa quando o jogo começa (receção igual).
- 16:41 — Bloco 2: páginas dos grupos (`/grupos/a`, `/b`, `/c`), com jogos por dia ("J1" em cada jogo), números com o jogo a decorrer (golos e cartões contam da mesma maneira; nota "Inclui o jogo a decorrer.") e cartões por jogo no `/api/torneio`.
- 17:56 — Bloco 3: páginas dos jogadores (`/jogadores/<id>`, noindex, só nome curto) e `/api/jogador/<id>`; links a partir do plantel, ficha, cronologia e marcadores.
- 18:14 — Ajuste do bloco 3: "Jogos" conta os jogos com ficha ou com golo/cartão (os sem ficha com a etiqueta "sem ficha"); selo "Suspenso no próximo jogo" ao lado da foto, sem tapar o nome.

Verificado em cada push: produção com 0 dados de teste e nenhum jogo a decorrer; 218 testes; tipos e build; capturas a 390 e 1440 sem erros de consola nem de CSP; Lighthouse em telemóvel; verificação do costume em produção ("TUDO BEM"). A procura de links partidos passou na versão local (0 partidos); a de produção ficou interrompida a pedido do Rodrigo.

Eliminatórias: os 8 jogos publicados às 10:31 aparecem bem em `/grupos` e `/jogos` (o quadro vazio era só da cópia local da D1).

Por fazer (depois do último jogo de hoje, ~23:15, e só com autorização):

- [ ] Confirmar o nome do #23 (id 93): Nelson da Silva ou "Nelson Pinto".
- [ ] O `regulamento.pdf` ainda diz "Taça da Cerveja".
- [ ] Procura de links partidos em produção (as páginas dos jogadores incluídas).
- [ ] "Ver como" e formação da mesa e do bar: ver as tarefas acima.

**Terça, 22/12 — consumo da D1 (limite gratuito: 5 M linhas lidas por dia)**

- 10:16 — bookmark antes da migração 0014 (só índices): `000001e4-00000000-00005149-a42e4bf7c0aab2a73b838eb40fda2977`. Migração 0014 aplicada (eventos_jogador, fichas_jogador, fichas_equipa, jogos_estado).
- 10:25 — deploy: cópia pronta, mesa e receção pelo direto, robots.txt, registo do dia da Taça do Bar.
- Bookmark antes de apagar a permissão do bar@aradafutsalcup.pt: `000001e7-00000000-00005149-a5cfeada01f43c4cd06629ed486448c7`. Permissão apagada (ficam admin, mesa e receção). Rodrigo tira-a do Access e do Email Routing.
- Cópia pronta do torneio no Durable Object do direto; mesa, receção e bar atualizam pelo direto; robots.txt; registo do dia da Taça do Bar no admin.

**Sexta, 26/12 — MVP do jogo e Nagana (publicar até às 17:00; depois, nada de push até ao fim dos jogos)**

- MVP do jogo (migração 0015, só colunas): a mesa e o admin escolhem, com o jogo terminado, um jogador da ficha; trocar e tirar com confirmação. Nome completo na mesa, no admin e no boletim final (todos os jogos). No site, só nas eliminatórias (nome curto e equipa, na página do jogo e no "jogo a jogo" do jogador); o dos grupos nunca sai da D1 na leitura pública (teste test/mvp.test.ts).
- Nagana FC passa a "Nagana" (a pedido da equipa): nome e slug na D1 (`nagana`), 301 de /equipas/nagana-fc, logótipo com o slug novo.
- Ordem: (1) bookmark + migração 0015; (2) bookmark + nome e slug da Nagana na D1; (3) push (o deploy reinicia o Durable Object e deita fora a cópia pronta com o nome antigo). Cada passo só com autorização.
- Bookmark antes da migração 0015: `00000454-00000000-0000514c-d32f314649e462853f8e63e5fe7bc436`. Migração 0015 aplicada (colunas mvp_id, mvp_por, mvp_em).
- Bookmark antes de mudar a Nagana: `00000455-00000002-0000514d-2d859f32c72379705049061773cf0ed2`. Equipa 7: nome "Nagana", slug `nagana`. Push logo a seguir (inclui a cronologia pela ordem do jogo).
- Ficam com "Nagana FC": as migrações antigas (0004, 0007; histórico, não se mexem) e scripts/fotos.py (pastas das fotos). O regulamento.pdf não refere a equipa.

**Sexta, 26/12 (tarde) — Cartão branco e suspensão por expulsão (publicar até às 17:00, num intervalo sem jogo)**

- Cartão branco (fair-play, migração 0016): a tabela `eventos` tem um CHECK no tipo, por isso é recriada com o mesmo esquema e as mesmas linhas (só acrescenta 'branco'). A mesa regista durante o jogo; o admin também com o jogo terminado, sem reabrir. Não conta para nada; no site só no perfil do jogador (contador "Brancos" e ícone); mesa, admin e boletim (Disciplina) mostram-no.
- Suspensão (art. 8, corrigida): 2.º amarelo = o jogo seguinte da equipa; vermelho direto = os 2 seguintes. Etiqueta pública "Suspenso · N jogos" (perfil e plantel) com os que faltam, só com a equipa em prova; aviso na receção e na mesa em todos os jogos da suspensão (Continuar/Cancelar, não bloqueia). Rodapé do boletim atualizado.
- Suspensos com a regra nova (produção, só leitura, 26/12 às 14:10): um jogador da Nagana (vermelho direto no G12; cumpriu o G15, falta o quarto de final da Nagana) e um do Desportivo Ressaca (2.º amarelo no G10; falta o jogo seguinte da equipa, se passar). Nomes só em privado/.
- Ordem: (1) bookmark + migração 0016; (2) push. Cada passo só com autorização, com 0 jogos a decorrer e 0 dados de teste.
- Feito no intervalo do G19 (autorizado com o jogo a decorrer): bookmark `0000048c-00000130-0000514d-3245cef6482fd462632665fa68bd83c7`, migração 0016 às 14:34:57–14:34:59 (118 acontecimentos antes e depois, ids e conteúdo iguais, gatilhos e índices presentes, foreign_key_check limpo), push às 14:35:12, deploy às 14:37:19.

## Prioridades

Se o tempo apertar, corta-se de baixo para cima. As do grupo "Tem de ter" são as que tornam o torneio possível no site.

| Prioridade | O quê |
| --- | --- |
| Tem de ter (até segunda, 21) | Troca de fase no admin, Access e perfis, importação de equipas e jogadores, calendário, mesa do jogo com resultados em direto, classificações e quadro das finais, bar e classificação da Taça da Cerveja, registo de alterações |
| Devia ter (até domingo) | Página de cada jogo com cronologia, fichas de jogador com foto, Estatísticas, "Partilhar resultado", /tv para o pavilhão |
| Pode ter (durante o torneio) | Prémios individuais no site, página "Terminado" com vencedores, faltas acumuladas na mesa |
| Não vai ter | Contas para o público, notificações push, comentários, apostas |

## Sugestões extra

- **QR codes no pavilhão:** um na entrada e nas mesas para o site e outro no bar com "Apoia a tua equipa: 1 cerveja = 1 ponto" e a classificação ao vivo. A Taça da Cerveja vende mais quando se vê a corrida.
- **Suspense na Taça da Cerveja:** no último dia, esconder a classificação a partir de uma hora definida e revelá-la na entrega de prémios, com um botão no admin.
- **Avisos de castigo:** quando um jogador leva vermelho, a mesa do jogo seguinte da equipa mostra o aviso "suspenso". Evita jogos jogados por quem não podia.
- **Uma única fonte de verdade:** o resultado nunca se escreve à mão, é sempre calculado a partir dos acontecimentos. Assim, a classificação, os marcadores e o fair-play nunca se contradizem.
- **Segunda pessoa a confirmar o resultado:** se houver gente, o árbitro ou o delegado confirma o resumo no telemóvel da mesa antes de terminar o jogo.

## O que falta decidir

- [x] Horários da fase de grupos (22 jogos, de 21 a 26 de dezembro)
- [ ] Número da camisola de cada jogador (o formulário não o pede)
- [x] Emails das pessoas da mesa e do bar
- [x] Formato das eliminatórias com 13 equipas: quantas passam de cada grupo (decidido a 20/12)
- [ ] Comissão: aprovar os cruzamentos e confirmar os horários (sábado 26 e domingo 27); depois, publicar no /admin
- [ ] Confronto direto com 3 ou mais equipas empatadas: mini-liga entre elas?
- [ ] Autorização de imagem: há jogadores menores de 18 anos?
- [ ] Rede no pavilhão: há Wi-Fi para a mesa e o bar, ou usam dados móveis?

## Riscos e plano B

| Risco | O que acontece | Plano B |
| --- | --- | --- |
| Rede fraca no pavilhão | A mesa e o bar não conseguem enviar | Os registos ficam guardados no telemóvel e saem quando a rede voltar; um router 4G na mesa resolve de vez |
| O direto cai | O público deixa de ver atualizações automáticas | A página passa a consultar o servidor a cada 15 segundos e os dados continuam certos |
| Não há tempo para tudo | Falta parte do "Devia ter" no sábado | Lança-se com o "Tem de ter"; o resto entra até domingo, sem parar o site |
| Erro na mesa (golo na equipa errada) | Placar e classificação errados | Corrigir no acontecimento; tudo é recalculado e fica no registo de alterações |
| Telemóvel do admin perdido ou roubado | Alguém pode entrar com a sessão aberta | Apagar o email da tabela de permissões corta o acesso no momento (o Worker confirma-o em cada pedido); depois, revogar a sessão no painel do Access, que sozinha só expira ao fim de 12 horas |

## Prompt da fase 1 para o Claude Code

Guardado como registo do que foi pedido a 15/12 (antes de o sorteio ao vivo ser cortado). Este prompt prepara as fundações, sem mudar nada no site público. As fases seguintes, uma por dia, seguem o cronograma acima.

```text
Vamos preparar o site completo do torneio (sorteio ao vivo, mesa do jogo, resultados em direto, Taça da Cerveja) sem mudar nada do que o público vê até eu trocar a fase. Esta é a FASE 1: fundações. Trabalha em commits pequenos e faz push só quando o site público continuar exatamente igual (confirma com capturas antes e depois). Pergunta-me antes de qualquer decisão irreversível.

Arquitetura (tudo no Cloudflare, no mesmo domínio):
- O Worker atual passa a ter código (main) além dos static assets. Usa run_worker_first só para /api/* e /admin/*; o resto continua servido como hoje.
- Base de dados D1 "torneio" com migrações versionadas.
- Um Durable Object "AoVivo" (SQLite, plano gratuito) para o direto por WebSocket com hibernação. O cliente público só recebe, nunca envia. Há um fallback por consulta a cada 15 s. (A implementação do direto fica para a fase 2; agora deixa só o esqueleto e a ligação.)
- O admin fica protegido pelo Cloudflare Access (eu configuro o painel; dá-me o passo a passo exato) e, no Worker, cada pedido a /api/admin/* valida o JWT do Access (Cf-Access-Jwt-Assertion: assinatura com os certificados da equipa, aud e validade) e o perfil do email numa tabela "permissoes" (admin, mesa, bar). Sem JWT válido: 401. Perfil errado: 403.

1) Esquema D1 (migração 0001):
   - config (chave, valor): fase = 'pre-sorteio' | 'sorteio' | 'torneio' | 'terminado'
   - permissoes (email, perfil)
   - equipas (id, nome, sigla, cor, grupo, posicao_grupo, responsavel_nome)
   - jogadores (id, equipa_id, nome, numero, posicao, foto, autoriza_imagem). NUNCA CC, NIF nem telefone.
   - jogos (id, fase, grupo, jornada, inicio, casa_id, fora_id, casa_origem, fora_origem, estado, relogio)
   - eventos (id, jogo_id, tipo, equipa_id, jogador_id, minuto, criado_em, criado_por, anula_id): só acrescentar; desfazer = um evento que anula outro
   - cervejas (id, equipa_id, quantidade, criado_em, criado_por, anula_id): só acrescentar
   - sorteio (id, equipa_id, grupo, posicao, criado_em, criado_por, anula_id)
   - auditoria (id, quando, email, acao, antes, depois): imutável
   - idempotencia (chave, resposta, criado_em)
2) API:
   - GET /api/estado (público, só leitura, cache curta): a fase e um resumo.
   - POST /api/admin/fase (só admin): muda a fase, com confirmação e auditoria.
   - Todas as escritas: validação com esquema (valibot ou zod), consultas preparadas, cabeçalho Idempotency-Key obrigatório, verificação de Origin e de um cabeçalho X-Requested-With próprio, e registo na auditoria.
3) Fase lida da base de dados: o site passa a ler a fase de /api/estado. Enquanto a fase for 'pre-sorteio', o resultado tem de ser byte a byte o que existe hoje. Mantém o modoRevisao e o torneio.fase do código como plano B, se a base de dados falhar.
4) Pré-visualização: um administrador escolhe no admin "ver como: sorteio / torneio / terminado". Isto grava um cookie assinado, HttpOnly, Secure e SameSite=Strict, que só o Worker aceita, e mostra uma faixa "PRÉ-VISUALIZAÇÃO" no topo. Os visitantes nunca o veem.
5) Dados de teste: POST /api/admin/teste/carregar e /apagar, só com a fase 'pre-sorteio', com os dados de src/data/exemplo.ts. Todos os registos de teste ficam marcados, para nunca se misturarem com os reais.
6) Admin mínimo em /admin: página de entrada com o email e o perfil de quem entrou, a fase atual (com o botão de mudar e confirmação), a pré-visualização, os dados de teste e o registo de alterações. Usa o design do site (bordô, Barlow e Inter) e pensa primeiro no telemóvel. O CSP do admin é tão restrito como o do site.
7) Segurança: testes automáticos (vitest com o pool do Workers) que provam que um pedido sem JWT dá 401, o perfil bar a mudar a fase dá 403, um pedido repetido com a mesma Idempotency-Key não duplica e o GET público não aceita escrita. Corre /security-review no fim.
8) Entrega-me: o passo a passo do Access (Zero Trust → Access → Applications, políticas por perfil, sessão de 12 h, código por email), os comandos wrangler para criar a D1 e o DO, as capturas antes e depois do site público e o resultado dos testes.
```
