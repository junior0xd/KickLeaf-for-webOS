# KickLeaf Compatibility Lab

Fase inicial sobre a **v0.3.2**. Esta pasta segue a estrutura experimental local do repositório. O laboratório usa uma cópia criada com `git archive` da tag e mantém entradas baixadas, chaves descartáveis e resultados de novas execuções em `.work/`. Os JSON em [evidence/](evidence/) registram a execução inicial. A lista de empacotamento oficial continua sendo `packaging.json`.

- [Inventário e incompatibilidades](AUDITORIA.md)
- [Matriz de compatibilidade em JSON](matrix.json)
- [Relatório dos experimentos e estudo TLS](EXPERIMENTOS.md)
- [Instalação, roteiro de validação em TV e proposta de correções](PROXIMA-FASE.md)
- [Versões, hashes e imagens fixadas](inputs.json)

## Matriz resumida

| webOS | Chromium / Node.js | Frontend do IPK | Serviço de chat do IPK | HLS | Validação nesta fase |
|---|---|---|---|---|---|
| 5 | 68 / 8.12.0 | Falha de análise sintática inferida. Lacunas de APIs e CSS | Falha de análise sintática confirmada no Node equivalente, incluindo `ws` | Nativo declarado pela LG | 1 e 2 |
| 6 | 79 / 8.12.0 | Falha de análise sintática inferida. Lacunas de DOM e CSS | Mesmas falhas do Node 8 em laboratório | Nativo declarado pela LG | 1 e 2 |
| 22 | 87 / 12.21.0 | Sintaxe passa no modelo estático. Lacuna em `aspect-ratio` e `scrollbar-width` | Falha de análise sintática confirmada. `ws` funciona isoladamente | Nativo declarado pela LG | 1 e 2 |
| 25 | 120 / 16.20.2 | Sintaxe passa no modelo estático. `scrollbar-width` ausente com fallback CSS | Carregamento e chamadas locais passam com mock Luna | Reprodução curta na LG C3 registrada na consolidação da v0.3.2 | 1 e 2 nesta fase, 4 histórico |

**1** análise estática/documental. **2** execução em runtime equivalente ou ferramenta isolada, com escopo identificado. **3** simulador/emulador. **4** TV física. O webOS 5 é o limite inferior experimental. A LG C3 continua sendo a referência de regressão. Nenhuma nova declaração de suporte resulta desta fase.

## Executar

No Linux x86-64, com Git, Python 3.9+, Bash, GNU `timeout`, `ar` e OpenSSL 3 já disponíveis. A etapa `prepare.py` usa HTTPS para buscar os artefatos pinados. A execução dos runtimes usa somente loopback. Para o scanner estático após preparar em modo Docker, use Node 16+ já disponível no host.

```bash
cd experiments/compatibility-lab
python3 prepare.py --mode docker --asset
./run.sh docker
node frontend.cjs > .work/results/frontend.json
python3 baseline.py > .work/results/baseline.json
python3 dependencies.py > .work/results/dependencies.json
```

As três versões foram executadas em Docker e em namespaces, com [resultados idênticos](evidence/docker-comparison.json). Para a alternativa sem Docker, são necessários namespaces de usuário e rede liberados pelo Linux e `iproute2` disponível. `run.sh` verifica que a única interface é `lo` antes de executar os binários oficiais do Node.

```bash
python3 prepare.py --mode namespace --asset
./run.sh namespace
.work/node/16.20.2/node frontend.cjs > .work/results/frontend.json
python3 baseline.py > .work/results/baseline.json
python3 dependencies.py > .work/results/dependencies.json
```

Cada execução produz um JSON por versão. Falhas esperadas de sintaxe, dependência e TLS são resultados registrados. Falhas do harness ou das verificações de isolamento fazem o comando falhar. Use `--asset` para preparar o IPK publicado antes de rodar `baseline.py`. Este usa o verificador do próprio projeto e compara opcionalmente o IPK local de mesmo nome. `dependencies.py --site-packages <diretório>` acrescenta metadados de um ambiente Python existente.

Para gerar e decodificar mídia sintética, use `./media.sh` com FFmpeg e FFprobe com `libx264` e AAC. A página resultante fica em `.work/media/index.html` e usa o coletor `video-stats.js` da tag. Para uma sessão local no próprio desktop, a partir desta pasta execute `python3 -m http.server 8765 --bind 127.0.0.1 --directory .work/media` e abra `http://127.0.0.1:8765/`. A seção de mídia do [roteiro de validação](PROXIMA-FASE.md) descreve como ensaiar em TV com HTTPS confiável.
