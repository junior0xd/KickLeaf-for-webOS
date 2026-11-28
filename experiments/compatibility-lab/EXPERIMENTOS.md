# Experimentos da fase inicial

Execução de 28 de novembro de 2026. Os ensaios usaram fontes da tag, fixtures locais e entradas baixadas de GitHub, Node.js, npm e registro do Docker. As chamadas a funções do app que recebem URLs de produção foram limitadas à validação ou redirecionadas explicitamente pelo harness para loopback. Nenhuma requisição foi enviada à infraestrutura da Kick.

## Referência e artefatos — evidência 1

- Tag anotada `v0.3.2` no objeto `589ee959c71eaef3a9484c958bd6308791eb578b`, commit `4124b683811f9ce54fd16428d32b18b0528c78fa`, árvore `6811773d29c51a5ddd01e9f441de565ed5aa2d9d`. As referências local e remota coincidem. A tag está sem assinatura. `git fsck --full --no-reflogs --no-dangling` passou, e os caminhos de execução e empacotamento coincidem com a tag. O SHA-256 do `git archive` consta em [baseline.json](evidence/baseline.json). [Referência remota](https://api.github.com/repos/junior0xd/KickLeaf-webOS/git/ref/tags/v0.3.2) · [Objeto anotado](https://api.github.com/repos/junior0xd/KickLeaf-webOS/git/tags/589ee959c71eaef3a9484c958bd6308791eb578b)
- O IPK oficial baixado mede 215.830 bytes e confere com o SHA-256 publicado `0212b6d75c7b67b74baeb8ea8166a22587d33abfd5860e6264aa192f3fec36fe`. O IPK local mede 215.826 bytes e tem SHA-256 `cd8a75ed8a344f1f87382acf0645c4861d59f347bbfcf2268ac5aa6bdc39ba71`. O verificador da tag aprovou os dois. Os 223 arquivos de dados (187 do app, serviço, `ws` e metadados de pacote) têm hashes iguais e o controle Debian é idêntico. O tar preserva a ordem dos membros nos dois; os metadados de mtime, uid e gid diferem. Nenhum arquivo do laboratório ou dependência de teste foi encontrado. [Manifesto de hashes](evidence/baseline.json) · [Metadados publicados](https://api.github.com/repos/junior0xd/KickLeaf-webOS/releases/tags/v0.3.2)
- Cada script do IPK foi analisado. Acorn 8.15.0 e BCD 7.2.0 apontaram sete falhas de sintaxe para os modelos de Chrome 68/79 e zero para 87/120. O escopo de APIs e CSS, com linhas e versões, consta na [auditoria](AUDITORIA.md) e no [JSON](evidence/frontend.json).

## Ambiente de execução — evidência 2

A consulta inicial ao socket Unix retornou `permission denied`. Após a concessão de acesso, um subprocesso com o grupo `docker` consultou o daemon 29.1.3 e usou as três imagens oficiais fixadas por manifest Linux amd64 em [inputs.json](inputs.json). Cada contêiner foi executado com `--network none`, usuário sem root, capabilities removidas, `no-new-privileges`, montagens e filesystem raiz somente leitura e remoção automática ao encerrar. [Comandos](run.sh)

A primeira execução usou binários Linux x64 distribuídos pelo Node.js, com SHA-256 fixado a partir dos arquivos oficiais de checksums. Cada binário executou em namespace novo, com somente `lo`, sem rede externa, com ambiente limpo e tempo limite. Os binários reportaram OpenSSL incorporado (`node_shared_openssl=false`). Após o acesso ao Docker, o mesmo harness produziu JSON idêntico byte a byte nas três versões. Patches, bibliotecas e repositórios de confiança da imagem webOS exigem medição própria. [Comparação Docker e namespace](evidence/docker-comparison.json)

| Experimento | 8.12.0 / 1.0.2p | 12.21.0 / 1.1.1j | 16.20.2 / 1.1.1v+quic |
|---|---|---|---|
| JS verificado por `node --check`, incluindo `ws` | 21/27 passam | 22/27 passam | 27/27 passam |
| `ws@8.22.2` | Falha em `catch {}` | Carrega | Carrega |
| Validação de destino | Falha por `URL` global | Aceita e rejeita fixtures como esperado | Aceita e rejeita fixtures como esperado |
| Serviço com mock Luna | Falha de sintaxe antes de carregar | Falha de sintaxe antes de carregar | Registra handlers e retorna `supported_runtime=true`. Recusa remetente inválido e parâmetros extras |
| Construtor de sessão | Bloqueado pela sintaxe | Bloqueado pela sintaxe | Inicia em `idle` |
| HTTP/1.1 e HTTPS TLS 1.2 com CA de teste | 200 e TLS autorizado | 200 e TLS autorizado | 200 e TLS autorizado |
| CA ausente e nome incorreto | Recusa ambos | Recusa ambos | Recusa ambos |
| HTTPS TLS 1.3 | API ausente neste runtime; OpenSSL 1.0.2p | Handshake TLS 1.3 | Handshake TLS 1.3 |
| Upgrade WSS 101 com core, sem frames | Passa com TLS autorizado | Passa com TLS autorizado | Passa com TLS autorizado |
| Transporte KickLeaf com `ws` e eco WSS | Bloqueado pela sintaxe de `ws` | Eco e fechamento 1000. Sem CA é recusado | Eco e fechamento 1000. Sem CA é recusado |
| `HttpClient` com injeção para loopback | Bloqueado pela sintaxe | Bloqueado pela sintaxe | 200 e TLS autorizado |
| Sobrecarga HTTPS com URL e opções | Falha `"listener" argument must be a function` | 200 | 200 |

O mock substitui o carregamento de `webos-service` por um registrador em memória. Respostas representam invocações locais de handlers, sem autorização do bus, instalação, ativação, cancelamento real ou processo supervisor. Para testar `HttpClient` e `Transport`, as injeções preservam a validação de destino original e trocam o envio para o único servidor local. A prova cobre I/O, CA, hostname, echo e fechamento. A validação de rejeição de CA e nome foi feita em HTTPS e a de CA também no WSS do `ws`. O upgrade core independente só verifica handshake HTTP/1.1 e TLS, sem interpretar frames. Não houve sessões Centrifugo reais.

[Node 8](evidence/node-8.12.0.namespace.json) · [Node 12](evidence/node-12.21.0.namespace.json) · [Node 16](evidence/node-16.20.2.namespace.json) · [Distribuições oficiais do Node](https://nodejs.org/dist/) · [Imagem oficial](https://hub.docker.com/_/node)

## Estudo TLS — evidências 1 e 2

O relato externo descreve Kick TV 1.6.0 em LG webOS 6.3.2, Node 8.12.0/OpenSSL 1.0.2r, com falha em `ecdhCurve: 'X25519:prime256v1:secp384r1'`. Um comentário relata sintoma semelhante no webOS 5 em modo desenvolvedor. São evidências de outro app e outra configuração. O primeiro relato cita proxy no roteador e instalação via Homebrew em TV com root. O ensaio usou o Node 8.12.0 oficial com OpenSSL 1.0.2p. A reprodução da mensagem é exata, e a versão pontual do OpenSSL difere. O protocolo TLS 1.3 informado pela LG para webOS 5/6 é uma capacidade da plataforma e não implica TLS 1.3 no Node 8 desse ensaio. [Issue](https://github.com/barisahmet/kick-tv-webos/issues/1) · [TLS e CAs da LG](https://webostv.developer.lge.com/develop/specifications/tls) · [OpenSSL e X25519](https://docs.openssl.org/1.1.1/man7/X25519/)

Condições de controle idênticas em cada teste de curva. Servidor HTTPS em `127.0.0.1`, TLS 1.2 com RSA 2048/SHA-256 e SAN de IP, CA própria confiada somente pelo cliente do ensaio, e verificação de cadeia/hostname ativa. `tls.createSecureContext()` e `https.get()` foram medidos separadamente. Clientes independentes negociaram TLS 1.3 em Node 12/16 com piso 1.2 no servidor. Os registros retêm curvas retornadas por `crypto.getCurves()`, tamanho do conjunto exposto de CAs quando disponível, cifras, versões e configuração. A presença de X25519 deve ser confirmada por suporte real no contexto TLS ou geração de chave, pois a enumeração de curvas EC não captura todas as opções TLS.

| Configuração | Node 8.12.0 | Node 12.21.0 | Node 16.20.2 |
|---|---|---|---|
| `X25519:prime256v1:secp384r1` | `Failed to set ECDH curve` tanto no contexto quanto na tentativa HTTPS | Contexto e HTTP 200 | Contexto e HTTP 200 |
| `prime256v1:secp384r1` | HTTP 200 | HTTP 200 | HTTP 200 |
| `prime256v1` | HTTP 200 | HTTP 200 | HTTP 200 |
| `auto` | HTTP 200 | HTTP 200 | HTTP 200 |
| Omitir `ecdhCurve` | HTTP 200 | HTTP 200 | HTTP 200 |

O KickLeaf não configura `ecdhCurve`, lista de cifras, CA personalizada ou perfil de navegador em `service/http-client.js:5,29` ou `service/transport.js:16–20`. Ambos exigem certificado autorizado. O frontend e o pipeline de mídia usam a própria stack do webOS. A incidência desse erro específico no código distribuído é improvável com os defaults medidos. Um problema futuro de confiança, hostname, negociação ou política remota exige diagnóstico próprio. As alternativas acima validam interoperabilidade com a fixture e não predizem resposta da Kick, CORS ou confiança de CDNs.

## Regressão existente e mídia

- **2.** No Node 22.22.3 do host, com namespace sem rede externa, `scripts/validate.cjs` aprovou a árvore isolada e os 199 testes unitários/de chat da tag passaram. Isso é uma regressão do código de referência no host. A suíte Playwright desta fase não foi executada. [Resultados](evidence/regression.json)
- **2.** FFmpeg gerou e decodificou integralmente duas variantes VOD sintéticas (H.264 Constrained Baseline, 25 fps, AAC-LC, 48 kHz estéreo, TS). Foram guardados hashes, dimensões, perfis e duração. A confirmação é apenas do decodificador do host. Nenhum uso de `canPlayType` ou reprodução no elemento `video` foi observado nesta execução. [Resultados](evidence/media.json)
- **3.** Nenhum simulador ou emulador executado. Instalação e ferramentas gráficas ficam para etapa autorizada.
- **4 histórico.** A consolidação da v0.3.2 registra teste curto na LG C3 com inicial OLED, listagem, HLS em Tela cheia, chat em Teatro, preservação do vídeo na troca de modo, navegação e OSD. Nenhuma TV foi usada nesta fase. [Consolidação da v0.3.2](../../docs/CONSOLIDACAO-0.3.2.md)
