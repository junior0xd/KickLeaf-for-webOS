# Descoberta na tela inicial

A tela inicial OLED Premium permite acesso direto por slug ou URL. A seção **Transmissões em [idioma]** mantém grupos de até cinco lives e restaura a posição ao retornar do player. A inicial também exibe promoções, eventos ativos e fileiras de categorias.

A inicial consulta a descoberta automaticamente. A barra lateral exibe os ícones de **Início**, **Ao Vivo**, **Categorias** e **Eventos**, com a página atual em verde. Pressione a seta esquerda na borda do conteúdo ou clique em um ícone para expandir o menu. Direita ou Voltar recolhe o menu e restaura o foco. Em caso de falha da listagem, a inicial mantém o acesso pelo cabeçalho e oferece nova tentativa.

A seção 1.4 dos Termos da Kick estabelece restrições a acesso automatizado e a meios de acesso não autorizados. As interfaces observadas são utilizadas pelo site oficial e a autorização da Kick para acesso por terceiros permanece sem confirmação. [Termos da Kick](https://kick.com/terms-of-service)

## Idioma e gerenciador

A partir da v0.3.5, o KickLeaf lê o idioma da interface da TV pelo Settings Service do webOS, em `settings.localeInfo.locales.UI`. O resolvedor procura primeiro a tag completa e depois o idioma primário no [catálogo da Kick](../app/kick-languages.js). `pt-BR` usa `pt`, `en-GB` usa `en` e `en-IN` usa `en-IN`. A seção usa Inglês quando a leitura falha, ultrapassa 1,5 s ou retorna um idioma que não consta no catálogo. Uma resposta vazia mantém o idioma e o título selecionados.

O gerenciador compartilha snapshots de lives, categorias, eventos e promoções. Trocas do código de idioma invalidam a listagem anterior. Abrir o player ou ocultar o app cancela consultas pendentes e preserva os dados carregados. O Inspector expõe contadores de cache, requisições e recência em `KickDiscoveryDiagnostics.snapshot()`.

`app/discovery-api.js` consulta `GET https://web.kick.com/api/v1/livestreams` com `limit=24`, `sort=viewer_count_desc`, `display_language=pt` e o `language` escolhido. A próxima página conserva o filtro e envia o cursor opaco `next_cursor` como `after`. O gerenciador verifica o idioma retornado, deduplica por ID de transmissão e slug e ordena os resultados pela audiência absoluta. Uma página sem itens novos com cursor ou um cursor já visto encerra a paginação.

O transporte HTTP reutilizado por `app/direct-api.js` e pelo adaptador usa um limite padrão de 512 KiB, mantém TLS e CORS do navegador e omite credenciais. O timeout da grade é de 6,5 s. Erros de HTTP, transporte e contrato são tratados como indisponibilidade. A tentativa seguinte da listagem é explícita. O adaptador respeita o `Retry-After` que o navegador expõe, em segundos ou data HTTP. Um 429 sem cabeçalho legível adia consultas da mesma família por 60 s. As consultas opcionais de promoções, eventos e complemento de categorias em português cessam durante a sessão após 401 ou 403. Uma falha de paginação mantém os cards existentes.

O modelo normaliza IDs, slug, nome, mídias, categoria, título, idioma, audiência, início e instante da obtenção. Campos ausentes usam `null`, e audiência zero é um valor válido. Apenas registros com slug utilizável formam cards. O status ao vivo vem do contexto das rotas de listagem e de transmissão ativa. A grade mostra audiência somente com autorização explícita do campo `show_view_count`.

As URLs de thumbnail observadas na LG C3 usam `web.kick.com/api/v1/channels/<id>/thumbnail.jpeg` com o único parâmetro opcional `height` nos valores 160, 360, 480, 720 ou 1080. O adaptador aceita esses parâmetros somente nas URLs de thumbnail. O limite de tamanho de URL e as regras de HTTPS e de origem continuam válidos.

Ao abrir um canal, o fluxo HLS ainda resolve e valida a URL do vídeo, lê o manifesto dentro do prazo existente e usa a conexão de chat já implementada. Após a descoberta confirmar que o canal está online, o player pode semear o card com o registro ainda válido da listagem. A resposta da reprodução complementa o registro, inclusive quando a audiência chega como `viewers` em vez de `viewer_count`. IDs de fontes diferentes usam espaços distintos. Horários de início incompatíveis impedem reaproveitar a fotografia anterior. Uma negativa de exibição da audiência também vale para as atualizações do card daquela transmissão.

## Paginação visual e tráfego

| Recurso | Comportamento |
| --- | --- |
| Metadados | Uma consulta em voo para a paginação de lives. Avançar por dados já recebidos e voltar para um grupo anterior reutilizam o catálogo em memória. A próxima consulta só sai quando o avanço precisa de mais itens para completar o grupo. |
| Limites | Até três consultas bem-sucedidas de 24 resultados, com máximo de 72 registros antes de deduplicar. Só o grupo atual fica no DOM. O grupo final pode conter menos de cinco cards. |
| Recência | O catálogo da sessão permanece disponível para restaurar a posição mesmo depois de 60 s. Os campos exibem a fotografia da última consulta. O cache de páginas e de metadados usado pelo player conserva a validade de 60 s e a abertura continua consultando o canal. |
| Falhas | O grupo atual e os dados recebidos ficam disponíveis. A próxima tentativa é explícita. Fim da lista ou cursor repetido encerra o avanço. |
| Imagens | Thumbnails e avatares recebem URL somente quando o card do grupo montado entra na área visível. A grade usa a menor variante adequada, com fator de densidade limitado a 1,25. Ao abrir o player, o componente suspende a consulta em voo e retira as fontes da grade. O navegador administra a reutilização de bytes e imagens decodificadas. |
| Frequência | A primeira consulta já usa o idioma escolhido. Os demais grupos dependem de avanço horizontal. Ao voltar para a inicial, a seleção usa o snapshot existente. |

**Navegação por controle remoto.** As setas laterais percorrem o grupo. Ultrapassar a última ou a primeira posição troca de grupo. Os pontos da listagem mostram a página atual e as páginas conhecidas. Cima e baixo percorrem as seções com ações disponíveis. OK abre o item focado. Voltar na tela inicial retorna ao início do conteúdo antes de oferecer a saída. O foco inicial fica no contêiner de conteúdo, fora do campo que aciona o teclado virtual.

`KickHomeDiagnostics.snapshot()` informa os cards da listagem de lives montados em `cards`, os registros recebidos em `loaded`, o grupo atual, as páginas aceitas, as imagens com fonte, os nós da tela e o tempo até a primeira fileira. A paleta, o brilho de foco e a duração da transição usam os mesmos valores aprovados, agora em `app/oled-tokens.css`. A composição e a tipografia da inicial ficam em `app/discovery-home.css`.

Desde a v0.3.6, a seção de canais acessados anteriormente suporta até cinco canais na sessão com os dados já obtidos na reprodução. A seção dispensa novos GETs de perfil. O chat mantém sua consulta de perfil para resolver a sala.

## Páginas do menu

| Página | Origem e carregamento |
| --- | --- |
| Ao Vivo | Listagem de lives por audiência em todos os idiomas. `Carregar mais` usa o cursor da API. |
| Categorias | Catálogo `kick.com/api/v1/subcategories` com arte oficial e audiência disponível. A subpágina consulta lives por `category_id`. |
| Eventos | Calendário com recortes de ativos e próximos. O recorte de ativos compartilha a primeira resposta com os destaques do Início. Eventos ativos com canais associados abrem a lista de participantes em `/api/v1/events/<slug>/streams`. |

As consultas têm snapshots distintos. A página abre sob demanda. Abrir ou fechar o menu conserva a grade, a rolagem e o foco da página ativa.

## Promoções da página inicial

A faixa promocional é obtida do HTML anônimo de `GET https://kick.com/`. O adaptador reconhece estruturas de anúncio dentro de `main` com imagem em `cms.kick.com/api/event-banner-media/file/` e texto de anúncio fornecido pela Kick. A leitura em um `template` inerte permite extrair os dados sem executar scripts do site. A classificação usa a marcação e a origem da mídia, sem depender de nomes ou IDs de campanhas.

A faixa tem altura compacta e ocupa a largura útil logo abaixo do cabeçalho. Exibe o texto da campanha sem ações promocionais. Quando há mais de uma campanha, alterna a cada dez segundos enquanto visível e aceita as setas laterais. Banners editoriais de eventos presentes na inicial oficial ficam fora dessa faixa. A faixa fica oculta até haver campanhas válidas. Uma falha de atualização preserva o último resultado bem-sucedido. Os eventos seguem seu próprio fluxo. [Inicial da Kick](https://kick.com/)

## Eventos ativos

A lista anônima de eventos usa `GET https://web.kick.com/api/v1/events/browse?status=live&cursor=&display_language=pt`. O adaptador aceita até seis eventos distintos com `phase: "live"`, `is_draft: false`, título e arte promocional válida. Preserva a ordem da resposta. Em uma amostra de 20 itens, a ordem veio por audiência decrescente. O site trabalha também com `collection=featured` para destaques editoriais. Essa coleção e a lista geral atendem a posições distintas na página oficial. [Eventos da Kick](https://kick.com/events)

| Informação | Uso |
| --- | --- |
| Título e descrição | Campos da lista, com preferência pela tradução. A descrição visível ocupa até três linhas. |
| Audiência | Usa `view_count` da lista. Em dois controles, o valor coincidiu com a soma de `livestream.view_count` em `/api/v1/events/{id}/streams`. O app omite a audiência quando ela está ausente. |
| Status e período | O selo **Ao vivo** vem de `phase`. `start_time` e `end_time` informam o período. Se só o início estiver disponível, o card mostra “Desde”. |
| Categoria e canais | `category.name` aparece quando presente. A lista indica organizador e quantidade de lives. Os detalhes e a rota de streams retornam os canais associados. A tela inicial dispensa essas consultas adicionais. |
| Arte | `assets.promo_banner` entrega originais que mediram 1920 × 1080 na amostra. A Kick usa o CDN para gerar variantes WebP de 800 × 450 e 1600 × 900. O app pede 800 px quando essa largura atende ao card, ou 1600 px nos demais casos. |

A paginação mostra até dois cards por página. Com dois eventos, há uma página. Com cinco, a última página tem apenas o quinto card. Com seis, as três páginas têm dois eventos distintos. O controle percorre os cards com as setas e muda de página ao alcançar a borda. A imagem nítida mantém sua proporção e fica à direita. A própria imagem também preenche o fundo por meio de um canvas de baixa resolução. Um gradiente horizontal dá contraste aos metadados sobrepostos. Apenas as imagens da página visível são solicitadas.

No protótipo aprovado na LG C3, a faixa promocional mediu 111 px e os cards de eventos mediram 288 px. As miniaturas da primeira fileira de lives permaneceram visíveis no viewport de 1920 × 1080. As imagens dos eventos foram decodificadas em 1600 × 900. Em testes com bloqueio isolado de cada fonte, a outra seção e a listagem de lives continuaram disponíveis.

## Categorias

O KickLeaf deriva até oito categorias dos IDs e rótulos encontrados no primeiro recorte de lives carregado. A primeira fileira aparece ao avançar até **Explorar categorias**. Cada novo avanço acrescenta uma fileira de até quatro cards. Com o recorte em português, uma fileira incompleta pode receber um complemento com `category_id`, `language=pt` e `limit=4`. O app descarta os resultados fora do recorte esperado e mantém as lives que já tinha quando o complemento falha. O retorno do player restaura o card escolhido na categoria.

## Volume adicional

| Operação | Limite do cliente |
| --- | --- |
| Promoções | Um GET da página inicial ao abrir ou voltar após o cache de 15 minutos. O HTML é limitado a 1 MiB decodificado. As imagens carregam conforme a faixa é exibida. |
| Eventos | Um GET independente da lista ao vivo. Respostas válidas ficam em cache por cinco minutos. A atualização em primeiro plano é verificada no ciclo de dois minutos. Até duas imagens montadas por página. |
| Categorias | Reutiliza a página de lives quando o filtro coincide. O recorte em português pode pedir até um GET adicional por fileira que precise de complemento. Até oito imagens por fileira, carregadas ao entrar na área visível. |
| Durante a reprodução | Consultas da inicial ficam suspensas. O player continua com seu fluxo próprio de reprodução e chat. |

## Validação histórica do protótipo na LG C3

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
