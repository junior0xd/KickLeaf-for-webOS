# Descoberta na tela inicial

A tela inicial OLED Premium permite acesso direto por slug ou URL e registra até cinco canais cuja reprodução foi resolvida na sessão. Quando a descoberta está habilitada, a listagem geral mantém grupos de até cinco transmissões e restaura a posição ao retornar do player. A descoberta também oferece destaques e fileiras de categorias.

Em uma instalação nova, selecione **Ao vivo** com o controle remoto para ativar a listagem. A escolha fica salva no aplicativo e a lista é carregada nas próximas aberturas, sem parâmetros de lançamento. Se a consulta falhar, a inicial mantém o acesso pelo cabeçalho e oferece nova tentativa da listagem.

A seção 1.4 dos Termos da Kick estabelece restrições a acesso automatizado e a meios de acesso não autorizados. A aprovação da interface do KickLeaf é uma decisão do projeto. Uma resposta bem-sucedida da interface interna não estabelece autorização da Kick. A habilitação inicial continua explícita e seu uso depende das condições aplicáveis. [Termos da Kick](https://kick.com/terms-of-service)

## Adaptador

`app/discovery-api.js` controla a consulta web a `GET https://web.kick.com/api/v1/livestreams`. A página usa `limit=24`, `sort=viewer_count_desc` e `display_language=pt`. O adaptador aceita `language` e `category_id` quando o chamador os fornece. A próxima página usa o cursor opaco retornado em `next_cursor` como `after`. IDs de transmissão e slugs deduplicam os resultados recebidos. Uma página sem itens novos com cursor ou um cursor já visto encerra a paginação. Os filtros são aplicados pelo adaptador ao montar as fileiras de categorias.

O transporte HTTP reutilizado por `app/direct-api.js` e pelo adaptador usa um limite padrão de 512 KiB, mantém TLS e CORS do navegador e omite credenciais. O timeout da grade é de 6,5 s. Erros de HTTP, transporte e contrato são tratados como indisponibilidade. Na listagem geral, a tentativa seguinte é explícita. O adaptador respeita o `Retry-After` que o navegador expõe, em segundos ou data HTTP. Um 429 sem cabeçalho legível adia novas consultas da mesma família por 60 s. Os perfis e os eventos recusados com 401 ou 403 deixam de ser consultados durante a sessão. Uma falha de paginação mantém os cards existentes e oferece nova tentativa.

O modelo normaliza IDs, slug, nome, mídias, categoria, título, idioma, audiência, início e instante da obtenção. Campos ausentes usam `null`, e audiência zero é um valor válido. Apenas registros com slug utilizável formam cards. O status ao vivo vem do contexto das rotas de listagem e de transmissão ativa. A grade mostra audiência somente com autorização explícita do campo `show_view_count`.

As URLs de thumbnail observadas na LG C3 usam `web.kick.com/api/v1/channels/<id>/thumbnail.jpeg` com o único parâmetro opcional `height` nos valores 160, 360, 480, 720 ou 1080. O adaptador aceita esses parâmetros somente nas URLs de thumbnail. O limite de tamanho de URL e as regras de HTTPS e de origem continuam válidos.

Ao abrir um canal, o fluxo HLS ainda resolve e valida a URL do vídeo, lê o manifesto dentro do prazo existente e usa a conexão de chat já implementada. Após a descoberta confirmar que o canal está online, o player pode semear o card com o registro ainda válido da listagem. A resposta da reprodução complementa o registro, inclusive quando a audiência chega como `viewers` em vez de `viewer_count`. IDs de fontes diferentes usam espaços distintos. Horários de início incompatíveis impedem reaproveitar a fotografia anterior. Uma negativa de exibição da audiência também vale para as atualizações do card daquela transmissão.

## Paginação visual e tráfego

| Recurso | Comportamento |
| --- | --- |
| Metadados | Uma consulta em voo para a paginação geral. Avançar por dados já recebidos e voltar para um grupo anterior reutilizam o catálogo em memória. A próxima consulta só sai quando o avanço precisa de mais itens para completar o grupo. |
| Limites | Até três consultas bem-sucedidas de 24 resultados, com máximo de 72 registros antes de deduplicar. Só o grupo atual fica no DOM. O grupo final pode conter menos de cinco cards. |
| Recência | O catálogo da sessão permanece disponível para restaurar a posição mesmo depois de 60 s. Os campos exibem a fotografia da última consulta. O cache de páginas e de metadados usado pelo player conserva a validade de 60 s e a abertura continua consultando o canal. |
| Falhas | O grupo atual e os dados recebidos ficam disponíveis. A próxima tentativa é explícita. Fim da lista ou cursor repetido encerra o avanço. |
| Imagens | Thumbnails e avatares recebem URL somente quando o card do grupo montado entra na área visível. A grade usa a menor variante adequada, com fator de densidade limitado a 1,25. Ao abrir o player, o componente suspende a consulta em voo e retira as fontes da grade. O navegador administra a reutilização de bytes e imagens decodificadas. |
| Frequência | A descoberta consulta a primeira página da listagem geral uma vez. Os demais grupos dependem de avanço horizontal. |

**Navegação por controle remoto.** As setas laterais percorrem o grupo. Ultrapassar a última ou a primeira posição troca de grupo. Os pontos da listagem mostram a página atual e as páginas conhecidas. Cima e baixo percorrem as seções com ações disponíveis. OK abre o item focado. Voltar na tela inicial retorna ao cabeçalho antes de oferecer a saída. O foco inicial é **Início**, fora do campo que aciona o teclado virtual.

`KickHomeDiagnostics.snapshot()` informa os cards da listagem geral montados em `cards`, os registros recebidos em `loaded`, o grupo atual, as páginas aceitas, as imagens com fonte, os nós da tela e o tempo até a primeira fileira. A paleta, o brilho de foco e a duração da transição usam os mesmos valores aprovados, agora em `app/oled-tokens.css`. A composição e a tipografia da inicial ficam em `app/discovery-home.css`.

## Canais acessados anteriormente

Na v0.3.2, o histórico guardava apenas slug e nome e montava um card compacto sem estado. O player já normalizava os metadados de uma live ao abrir o canal. A inicial passa a reaproveitar essa observação e os itens recentes da listagem como evidência ao vivo por 60 s. Quando a evidência expira, cada canal é verificado pelo perfil anônimo `GET https://kick.com/api/v2/channels/{slug}`. O JSON de perfil fornece identidade em `slug`, `user.username` e `user.profile_pic`.

| Retorno | Apresentação |
| --- | --- |
| HTTP 200, slug esperado e `livestream.is_live: true` com ID válido | Card de live com o título da sessão, a categoria, o avatar e a thumbnail. Se a imagem estiver ausente, usa a rota de thumbnail da listagem quando há ID numérico do canal. A audiência só aparece com `show_view_count: true`. |
| HTTP 200, slug esperado e `livestream: null` explícito | Card Offline com a identidade do canal. |
| Perfil inexistente, resposta incompleta, erro de transporte ou acesso recusado | Card Status indisponível com a última identidade conhecida. |

A ordem é ao vivo, offline e status indisponível, com o último acesso primeiro dentro de cada grupo. Uma atualização conserva o foco no mesmo slug. O histórico continua em memória durante a sessão. A inicial verifica os estados ao abrir, ao voltar do player e a cada 120 s enquanto estiver visível. Ausências e falhas ficam em cache por 60 s. O player e a aba oculta suspendem a atualização e cancelam consultas pendentes. O ensaio anterior validou perfil ao vivo, perfil offline e canal inexistente na LG C3.

## Origem do fallback de eventos

O registro anterior observou HTTP 403 ao tentar ler o HTML e verificou que a resposta de `/api/v1/livestreams` continha apenas lives e paginação. Uma nova captura de rede em um perfil limpo do Chromium identificou a origem separada usada pela página oficial. Depois da hidratação, a página solicita a coleção em destaque e as listas de eventos por estado. O fallback do KickLeaf usa uma consulta à lista ao vivo. A listagem geral de lives é insuficiente para obter eventos. A causa exata do 403 histórico permanece indeterminada. [Página de eventos](https://kick.com/events) · [Guia oficial](https://help.kick.com/en/articles/17574493-kick-events-a-viewer-s-guide)

A rota observada é `GET https://web.kick.com/api/v1/events/browse?status=live&cursor=&display_language=pt`. A resposta contém `data.events[]` e `data.next_cursor`. O app aceita até dois eventos na ordem recebida com `phase: "live"`, `is_draft: false`, título e imagem oficial em `assets.banner`. O título traduzido tem preferência quando disponível.

A sessão anônima no computador e o Chromium do IPK de teste na LG C3 retornaram HTTP 200 sem credenciais, cookies, bearer, cabeçalhos simulados ou execução de desafios. Uma página hospedada em outra origem tem seu próprio cenário de CORS. A ativação acompanha a escolha existente **Ao vivo**. O catálogo de eventos editoriais continua ausente do índice de rotas documentadas do Kick Dev. A seção 1.4 dos Termos da Kick restringe acesso automatizado e por meios não autorizados. A autorização do provedor para distribuição dessa integração por terceiros permanece sem confirmação. [Índice do Kick Dev](https://docs.kick.com/llms.txt) · [Termos da Kick, seção 1.4](https://kick.com/terms-of-service)

## Destaques da inicial oficial

A fonte principal dos Destaques são os blocos promocionais entregues em `GET https://kick.com/`. A captura anônima no Chromium em português registrou os dois exemplos no HTML inicial. O material do GTA VI aparece em `background-image` de um bloco de anúncio, com título em `aria-label="Announcement"` e imagem em `cms.kick.com/api/event-banner-media/file/`. O PGL aparece em uma seção editorial com título, imagem original em `content.kick.com/public/events/banners/` e dados do evento incorporados à hidratação do Next.js. As requisições feitas depois da navegação também incluíram transmissões em destaque, mas a captura não identificou uma chamada JSON de calendário ou promoção necessária para obter esses dois banners. Na captura da versão oficial para TV em `webos.kick.com`, esses banners não estavam presentes. [Inicial oficial da Kick](https://kick.com/) · [Inicial oficial para TV](https://webos.kick.com/)

O pacote lê o HTML em um elemento `template` inerte, sem anexar o documento à interface nem executar scripts. Extrai apenas os nós correspondentes dentro de `main`, valida origem e caminho de cada imagem, elimina duplicatas e aceita até seis destaques. Mudanças na marcação podem deixar a seção indisponível. A requisição é anônima e tem limite de 1 MiB decodificado, cache de 15 minutos e nova verificação ao entrar ou retornar à inicial após a validade. Recusas explícitas encerram as tentativas nesta sessão. A integração continua vinculada à descoberta **Ao vivo**. A autorização da Kick para distribuição do acesso por terceiros permanece sem confirmação. [Termos da Kick](https://kick.com/terms-of-service)

O carrossel monta um banner por vez. Antes da exibição, o navegador mede as proporções das imagens aceitas e reserva a altura da mais alta na largura útil. Cada imagem original é centralizada nessa área e mantém a proporção. Atrás dela, o navegador usa a mesma imagem para desenhar um fundo em canvas de baixa resolução uma vez por carregamento do slide. O fundo cobre a área e recebe desfoque e escurecimento estáticos. Os títulos são anunciados somente por tecnologia assistiva. A seta para baixo entra no carrossel, as setas laterais alternam os destaques e o próximo passo para baixo retorna à navegação de lives. Os indicadores mostram a posição atual. Com dois ou mais destaques, o carrossel avança a cada dez segundos enquanto estiver visível. As setas laterais continuam disponíveis e reiniciam a contagem. Uma resposta vazia, erro de acesso ou ausência de imagens utilizáveis na inicial aciona o fallback. Uma única página de `/api/v1/events/browse?status=live&cursor=&display_language=pt` fornece até dois banners de eventos ativos, com cache de cinco minutos para respostas válidas. Se essa consulta falhar ou nenhum banner puder ser exibido, a seção fica oculta.

No primeiro ensaio do carrossel na LG C3, o Inspector registrou um GET HTTP 200 da inicial com 60.466 B na rodada observada. Os banners publicados de 2872 × 240 e 1620 × 328 foram exibidos com cerca de 1803 px de largura e altura proporcional. A primeira imagem veio do cache, e a segunda registrou 861.726 B ao avançar. O retorno ao primeiro banner preservou o foco, e as setas verticais continuaram até a listagem e a fileira de categoria.

No ensaio atualizado, a área de imagem permaneceu em 365 px e o carrossel inteiro em 444 px nos dois destaques na LG C3. Com a consulta à inicial bloqueada pelo Inspector para simular uma falha, a rota de eventos respondeu HTTP 200 e a TV exibiu o banner de um evento ativo.

No teste com fundo desfocado, GTA VI e CS2 mantiveram 365 px de área de imagem e 403 px no carrossel completo. O fundo de cada slide foi desenhado em um canvas de 256 × 52 a partir da imagem carregada. A captura registrou um GET do HTML e apenas um recurso de imagem por banner.

## Categorias

A versão oficial para TV consultou `/api/v1/livestreams` por categoria ao avançar pela página inicial. Uma prova anterior também confirmou `category_id` e `language=pt` na LG C3. A API pública de categorias exige OAuth. Para manter a descoberta anônima, o KickLeaf usa os IDs e nomes de categoria vindos da primeira página de 24 transmissões em português, ordenada por audiência decrescente. A ordem das categorias segue a primeira ocorrência nesse recorte e exibe até oito categorias. [Inicial oficial para TV](https://webos.kick.com/) · · [API pública](https://docs.kick.com/llms.txt)

A primeira fileira começa ao avançar verticalmente até **Explorar categorias**. Cada novo avanço carrega uma única fileira de quatro colunas. Quando a página inicial já trouxe quatro transmissões para a categoria, o app as reutiliza. Para completar uma fileira, faz uma consulta com `category_id`, `language=pt` e `limit=4`. Resultados que não pertencem à categoria ou não estão em português são descartados. Uma falha na consulta filtrada conserva os itens da página inicial para aquela categoria. Uma falha no carregamento da página inicial oferece nova tentativa e mantém a listagem geral utilizável. O retorno do player restaura o card escolhido na categoria.

## Volume adicional

| Operação | Limite do cliente |
| --- | --- |
| Histórico | Até cinco GETs de perfil por atualização, em sequência e somente para observações vencidas. Uma entrada recém-reproduzida ou confirmada pela listagem pode dispensar a consulta. |
| Destaques | Um GET da página inicial ao entrar ou retornar após o cache de 15 minutos. Até seis imagens para medir o carrossel. Em caso de fallback, um GET de eventos, com cache de cinco minutos e até duas imagens. |
| Categorias | Um GET de 24 lives em português ao iniciar a exploração e até um GET de quatro lives por fileira que precise de complemento. Até oito imagens por fileira, carregadas ao entrar na área visível. |
| Durante a reprodução | Consultas da inicial ficam suspensas. O player continua com seu fluxo próprio de reprodução e chat. |

## Validação da evolução na LG C3

Em 28 de novembro de 2026, a prova usou um IPK com ID separado na OLED55C3PSA, firmware 33.31.68 e Chromium 120.0.6099.270. A descoberta roda no navegador da TV. O serviço de chat existente continua no runtime Node.js 16.20.2, identificado na prova anterior.

| Cenário | Resultado no dispositivo |
| --- | --- |
| Eventos anônimos | Após habilitar **Ao vivo**, a consulta retornou HTTP 200 e o app decodificou duas imagens de eventos. O Inspector observou 10.069 B na consulta e 11.403 B nas duas imagens. |
| Categorias | A TV abriu IRL e Grand Theft Auto VI (GTA), uma por avanço vertical. Cada fileira exibiu quatro cards e decodificou oito imagens. A página inicial em português e o complemento de uma fileira somaram dois GETs HTTP 200 e 6.937 B observados no Inspector. |
| Histórico | Ao voltar do player, o card recém-acessado apareceu como **Ao vivo** sem GET de perfil. Após 62 s na inicial, acionar **Início** fez um GET HTTP 200 de perfil, com 2.839 B observados. Controles reais de perfil retornaram um canal ao vivo, um offline e um inexistente, classificados respectivamente como ao vivo, offline e indisponível. |
| Player e retorno | OK em um card de categoria abriu o HLS. O chat conectou em Teatro. Voltar a Tela cheia ocultou o chat e manteve a instância do vídeo. Voltar à inicial liberou o vídeo e restaurou o foco no card selecionado. |

Os bytes acima são os valores de `Network.loadingFinished.encodedDataLength` do Inspector em uma sessão com cache já utilizado. Eles descrevem essa rodada. Os testes com respostas simuladas no Chromium cobriram também a mudança de um card recente para offline ou indisponível, a conservação do foco após reordenar, o temporizador em primeiro plano, a resposta vazia de eventos e uma falha isolada no complemento de categoria.

## Validação da tela inicial OLED Premium na v0.3.1

No Chromium, com respostas simuladas, a ida do grupo 1 ao 6 e a volta ao 5 produziram duas consultas de listagem e 54 solicitações de imagens. Ao voltar do player ao grupo 5, o navegador reaproveitou essas imagens e nenhum GET de listagem adicional foi feito. Também foram verificados o fim da lista, falha e tentativa explícita, foco, retorno após o TTL de metadados, altura constante dos cards e as resoluções de 1920 × 1080 e de 3840 × 2160.

Na OLED55C3PSA com firmware 33.31.68, o Inspector confirmou o viewport lógico de 1920 × 1080 com densidade de pixel 2. A ida do grupo 1 ao 5 e a volta ao 4 registraram duas requisições de listagem HTTP 200 e 50 solicitações de imagens no Resource Timing, sendo 25 thumbnails e 25 avatares. Os grupos 1 a 4 usaram a consulta inicial. O grupo 5 acrescentou a segunda. A volta ao grupo 4 não gerou novas solicitações nesse ensaio. Cada grupo exibiu cinco thumbnails e cinco avatares decodificados. O DOM da tela inicial permaneceu em 84 elementos durante esse percurso. A medição não estima bytes transferidos nem comprova redução de tráfego total.

Em um teste curto na TV, OK sobre o primeiro card iniciou HLS em Completo com informações da transmissão. O chat conectou em Teatro. Tela cheia ocultou o chat e conservou a instância do vídeo. Ao voltar, o aplicativo liberou o vídeo e restaurou o grupo e o foco. A avaliação de brilho, contraste e conforto visual fica para a inspeção presencial.

## Referência histórica na LG C3

Os resultados a seguir correspondem à grade anterior de quatro colunas.

A prova usou um IPK com ID separado, na OLED55C3PSA com firmware 33.31.68, resolução lógica de 1920 × 1080 e densidade de pixel 2. O Inspector enviou teclas para navegar e selecionar um canal real. Os resultados abaixo correspondem a uma execução curta. O ensaio não comparou a cadência com uma versão anterior.

| Medição | Resultado |
| --- | --- |
| Primeira grade | 24 cards em 369 ms a partir da inicialização do componente. Um GET, 6.474 bytes codificados. |
| Imagens iniciais | 24 requisições nas linhas visíveis e próximas, com 371.840 bytes codificados. Na amostra de 23 imagens concluídas, os recursos levaram de 6 a 171 ms. |
| Paginação por foco | 48 cards após o segundo GET, de 6.784 bytes. Durante o deslocamento, 32 requisições de imagem observadas, 357.168 bytes concluídos e uma requisição interrompida. |
| Cadência de rAF | 56 intervalos no repouso, média de 18,2 ms. Na amostra de navegação com paginação, 33 intervalos, média de 30,3 ms e pico de 100 ms. |
| DOM e memória | 444 nós na primeira grade e 755 após a segunda página, contando todo o documento. `performance.memory` permaneceu em 10.000.000 bytes, sem resolução suficiente para estimar a variação. O RSS do processo web ficou indisponível no alvo do Inspector. |
| Reprodução | Abriu em Completo com o card preenchido. O chat conectou em Teatro. Teatro e Tela cheia preservaram a instância do vídeo e a posição avançou. A tela cheia ocultou o chat. |
| Suspensão e retorno | Zero imagens com fonte ativa e zero consultas de listagem em voo durante a reprodução. Na volta, 48 cards preservados, foco no 21º card e rolagem restaurada em 1.331 px. Nenhum GET adicional de listagem. |

Os primeiros ensaios revelaram dois problemas de foco por teclado. A abertura experimental passou a focar **Assistir**, evitando o estado de edição inicial na TV. O botão OK passou a ativar explicitamente o card focado. O último ensaio confirmou a correção. A queda pontual de cadência durante rolagem e carregamento de imagens fica registrada para a avaliação visual com o Magic Remote.
