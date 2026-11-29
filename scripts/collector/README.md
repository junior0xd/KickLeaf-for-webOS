# Coleta de telemetria na TV

Execute `scripts/collect-tv.cjs` na raiz do repositório, em um computador com Node.js 22 ou mais recente, Python 3, `ar` e as dependências do projeto instaladas. A TV precisa estar pareada na CLI do webOS, com Developer Mode ativo. Gere o IPK com `npm run package` e instale esse mesmo pacote na TV. [Preparação e instalação na LG C3](../../README.md#conectar-instalar-e-executar-na-lg-c3)

## Coleta manual

1. Feche o KickLeaf na TV. Confira os arquivos da instalação com o comando abaixo. Essa verificação é repetida automaticamente ao iniciar uma coleta.

   ```sh
   node scripts/collect-tv.cjs --device=lgc3 --check-package
   ```

2. Inicie o coletor e aguarde a mensagem **Aguardando abrir o KickLeaf na TV...**

   ```sh
   node scripts/collect-tv.cjs --device=lgc3 --length=10
   ```

3. Abra o KickLeaf com o controle remoto e selecione a transmissão. O tempo começa a contar quando o coletor detecta que o vídeo está avançando. Para medir o chat, ative o modo Teatro na barra do player. Se for importante registrar a conexão do chat desde o início, ative Teatro assim que a transmissão começar.
4. Aguarde o tempo escolhido ou pressione **Ctrl+C** no computador depois do início da coleta para encerrar e gerar um relatório parcial. O terminal informa o diretório criado em `coletas/` e o caminho de `resumo.md`.

## Parâmetros

Use `--opção=valor` ou `--opção valor` para opções com valor. As opções booleanas são ativadas somente pela presença da flag. `--screenshots` recebe um valor explícito.

| Parâmetro | Valores e comportamento |
| --- | --- |
| `--device` | Apelido da TV cadastrada na CLI. Padrão `lgc3`. |
| `--mode` | `manual` por padrão ou `automatic`. |
| `--streamer` | Slug obrigatório no modo automático. Use de 1 a 25 caracteres, começando por uma letra ou número. São aceitos letras, números e sublinhados. |
| `--length` | Duração positiva em minutos, inclusive frações como `0.5`. Padrão `10`. |
| `--output` | Diretório que recebe as pastas das execuções. Padrão `coletas`, relativo ao diretório atual. |
| `--player-interval` | Intervalo entre amostras do player, de 1 a 60 segundos. Padrão `5`. |
| `--chat-interval` | Intervalo entre amostras detalhadas de chat, de 1 a 60 segundos e pelo menos igual ao intervalo do player. Padrão `30`. |
| `--raf-window` | Janela de medição de `requestAnimationFrame`, em segundos. Aceita `0`, `1` ou `5`. Padrão `1`. Use `0` para desativar. |
| `--continue-on-timeout` | Registra consultas expiradas ao Inspector como lacunas e continua. Uma desconexão do Inspector encerra a coleta. |
| `--screenshots` | `true` captura o painel de chat quando disponível e o inclui na galeria. Padrão `false`. |
| `--keep-samples` | Conserva os JSONs individuais após a consolidação em `samples.jsonl`. |
| `--thresholds` | Caminho para um objeto JSON com limiares de anomalias, como `{"long_task_ms":150}`. As chaves aceitas estão em `DEFAULTS`. [Definições e valores padrão](analysis.cjs) |
| `--check-package` | Compara por SHA-256 os arquivos do IPK local e da instalação na TV. Encerra após a verificação. |
| `--summarize` | Recebe o diretório de uma coleta existente. Recalcula o relatório e os gráficos localmente. Pode ser combinado com `--thresholds`. |
| `--help`, `-h` | Exibe a ajuda do coletor. |

O modo automático abre o KickLeaf fechado, seleciona a transmissão e ativa Teatro. A medição começa quando o vídeo avança e o chat conecta.

```sh
node scripts/collect-tv.cjs --device=lgc3 --mode=automatic --streamer=nome_do_canal --length=10
```

## Resultados

Abra `resumo.md` para ler o relatório e `graficos.html` para cruzar as séries. Use `summary.json` e `anomalies.json` para análise programática.

```sh
node scripts/collect-tv.cjs --summarize "coletas/pasta-da-execucao"
node scripts/collect-tv.cjs --summarize "coletas/pasta-da-execucao" --thresholds=limiares.json
```

As capturas opcionais podem conter mensagens identificáveis. Revise os arquivos antes de compartilhar uma coleta. [Metodologia e interpretação da telemetria](../../docs/TELEMETRIA-FASE-2.md)
