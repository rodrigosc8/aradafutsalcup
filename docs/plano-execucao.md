# Plano de execução — site completo do torneio

Dec 15, 2026 · @maior · revisto a 19 de dezembro (sorteio feito sem público; 13 equipas em 3 grupos)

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
