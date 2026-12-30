# Etapa 0: medir e escolher o motor e o modelo

**Decisão:** servir o Qwen3.6-35B-A3B com o llama.cpp, com os 40 blocos de especialistas na RAM e o resto na placa. Num PC com 8 GB de placa, ele gera quase na velocidade de um modelo de 9B, lê na mesma faixa e acerta bem mais código (83% contra 47%).

As medições desta página são de 15/12/2026, no PC de referência: Windows 11, Ryzen 5 7600X, 32 GB de RAM e RTX 3060 de 8 GB. A última parte resume as medições que vieram nos dias seguintes. O contexto da escolha está em [ia-local-modelos-de-texto](https://github.com/JoaoPedroASeco/ia-local-modelos-de-texto).

Alguns termos:

- **Modelo de especialistas (MoE):** em cada camada, só uma parte dos pesos trabalha a cada token. Dá para deixar os especialistas na RAM e o resto na placa, com perda menor do que num modelo denso.
- **Quantização:** guardar os pesos com menos bits. Q3_K_M, Q4_K_M e IQ4_XS são formatos do GGUF, o arquivo de modelo do llama.cpp.
- **Lote físico (`-ub`):** quantos tokens do prompt a placa processa por vez.
- **Cache KV:** a memória do contexto já lido. Em q8_0, ocupa cerca de metade do padrão de 16 bits.

## O que foi instalado

| O quê | Onde | Origem e conferência |
|---|---|---|
| llama.cpp v1.1.1 (build `b12977`, CUDA 13.5, Windows x64) | `%LLM_RAIZ%\llama.cpp\b12977\` | GitHub `ggml-org/llama.cpp`, versão estável de 04/12/2026. Os dois zips conferiram com o sha256 publicado (`9498ee96…` e `c2bf4cc2…`). |
| Qwen3.6-35B-A3B, quantização UD-Q3_K_M (16,6 GB) | `%LLM_RAIZ%\models\qwen3.6-35b-a3b\` | Hugging Face `unsloth/Qwen3.6-35B-A3B-GGUF`, licença Apache-2.0. sha256 `1b715841…29ff99` conferido. |

Os modelos `qwen3.5:9b` e `qwen3.8:27b` não foram baixados de novo: o llama.cpp lê direto os arquivos que o Ollama guarda em `%USERPROFILE%\.ollama\models\blobs`.

O `servidor.ps1` sobe qualquer um dos três; as opções estão no [README da raiz](../README.md#como-subir). Desde 17/12 o uso normal passou para a [plataforma](../plataforma/README.md), e o `servidor.ps1` ficou para medições e para a prova dos agentes com servidor próprio (`agentes\bancada.mjs --servidor proprio`, na porta 8090).

**A placa era dividida com um Ollama**, que servia o assistente pessoal até 19/12. Com o 35B de pé (4,2 a 5,7 GiB na placa inteira, contando o desktop), o Ollama carregava o 9B com parte na CPU: ficava mais lento, mas funcionava.

## Velocidade medida (llama-bench)

Cache de contexto em q8_0 e flash attention ligada. "Lendo" é a leitura do prompt, que pesa num agente; "gerando" é a escrita da resposta.

| Modelo | Configuração | Contexto já ocupado | Lendo (tokens/s) | Gerando (tokens/s) | Pico na placa |
|---|---|---|---|---|---|
| qwen3.5:9b (Ollama) | Ollama, contexto 4k | — | — | 37,1 | 5,6 GB no `ollama ps`, 100% GPU |
| qwen3.5:9b (Ollama) | Ollama, contexto 32k | — | — | 23,2 | 7,3 GB no `ollama ps`, 22% na CPU |
| qwen3.5:9b | llama.cpp, tudo na placa | 0 | 1.843 | 40,1 | — |
| qwen3.5:9b | llama.cpp, tudo na placa | 32k | 1.382 | 34,1 | — |
| qwen3.5:9b | llama.cpp, tudo na placa | 64k | 1.117 | 29,6 | não medido; coube sem transbordar |
| Qwen3.6-35B-A3B | 40 blocos de especialistas na RAM, lote 2048 | 0 (prompt de 4k) | 1.492 | 30,9 | — |
| Qwen3.6-35B-A3B | idem | 32k | 1.116 | 24,5 | — |
| Qwen3.6-35B-A3B | idem | 64k | 951 | 22,9 | 5.794 MiB |
| Qwen3.6-35B-A3B | 33 blocos na RAM, lote 2048 | 0 (prompt de 4k) | 1.460 | 33,4 | — |
| Qwen3.6-35B-A3B | idem | 32k | 1.183 | 27,8 | — |
| Qwen3.6-35B-A3B | idem | 64k | 744 | 23,1 | 7.931 MiB (lota) |
| Qwen3.6-35B-A3B | 33 blocos na RAM, lote 512 | 0 (prompt de 4k) | 688 | 33,9 | — |
| qwen3.8:27b (denso) | 26 camadas na placa | 0 (prompt de 1k) | 377 | 4,6 | — |

O pico foi medido com o `nvidia-smi` na placa inteira, de 8.192 MiB, o que inclui o desktop (500 a 2.000 MiB sem modelo nenhum).

O que isso mostrou, contra a estimativa feita antes de medir:

- **O llama.cpp põe o 9B inteiro na placa com 64k de contexto**, onde o Ollama já transborda com 32k. Ele gera uns 8% mais rápido, e o cache em q8_0 não custou velocidade.
- **O lote de 2048 dobra a leitura do 35B** (de ~690 para ~1.490 tokens/s). A estimativa era de 150 a 500 tokens/s, ou 40 a 130 s para ler 20 mil tokens; o medido dá uns 13 a 18 s.
- **Todos os especialistas na RAM (40 blocos) é a escolha segura.** Com 33 blocos a geração fica até 13% mais rápida (27,8 contra 24,5 t/s com 32k), mas a placa lota (7.931 de 8.192 MiB) e não sobra espaço para o desktop nem para outro programa. Com 64k as duas geram igual, e a de 40 blocos lê mais rápido (951 contra 744 t/s).
- A estimativa era de 15 a 25 t/s de geração para o 35B; o medido foi de 23 a 31.
- A memória já rodava a 6000 MT/s (kit Kingston KF560C40, EXPO ligado): não havia ganho a tirar daí.
- O 27B denso é lento demais para uso interativo (4,6 tokens/s).

## Qualidade medida (prova rápida, sem internet)

`testes/prova-rapida.mjs` tem duas partes: 8 pedidos que exigem (ou não) uma ferramenta, repetidos 3 vezes, e 12 funções em JavaScript escritas para esta prova, corrigidas por testes. Temperatura 0,6. Os resultados brutos estão em `testes/resultados/`.

| Modelo | Ferramentas | Código sem raciocínio (3 rodadas) | Código com raciocínio (1 rodada) |
|---|---|---|---|
| qwen3.5:9b | 24/24 (100%) | 7, 4 e 6 de 12 (média 47%), ~130–175 s por rodada | 8 de 12, 427 s |
| Qwen3.6-35B-A3B | 24/24 (100%) | 11, 9 e 10 de 12 (média 83%), ~145–165 s por rodada | 9 das 10 que terminaram, ~1.784 s (2 tarefas perdidas por tempo limite da própria prova, já corrigido) |

Erros típicos do 9B: raciocina dentro de comentários até estourar o limite de tokens e não termina a função; escreve template string quebrado; erra os dígitos do CPF. O 35B errou sobretudo casos de borda (`parseDuration` com texto válido recusado, `parseCSVLine` com laço infinito numa rodada).

**Raciocínio (thinking) não compensou como padrão nesta placa.** No 35B, cada tarefa com raciocínio gastou de 1.900 a 8.192 tokens e de 80 a 300 s, contra uns 12 s sem raciocínio, para um acerto parecido. Nos dois modelos, o `parseDuration` com raciocínio rodou até o limite de 8.192 tokens sem terminar. Por isso o `servidor.ps1` sobe com `--reasoning off`; o cliente pode pedir raciocínio quando a tarefa for difícil.

A API no formato da Anthropic (`/v1/messages`) também foi testada com o 35B: devolveu um `tool_use` correto (`read_file` com `README.md`).

Ressalvas: são 12 tarefas e 3 rodadas, então a prova separa diferenças grandes (como 47% contra 83%) e não diferenças pequenas. As chamadas de ferramenta são de um passo só; a prova de agente, com vários passos num repositório, está em [`agentes/`](../agentes/README.md).

## Recomendação desta etapa

- **Motor:** llama.cpp (`llama-server`), e não o Ollama, para o agente.
- **Modelo do dia a dia:** Qwen3.6-35B-A3B com `--n-cpu-moe 40`, `-b 4096 -ub 2048`, cache q8_0, contexto de 64k e raciocínio desligado por padrão.
- **9B:** reserva rápida.
- **27B denso:** só para trabalho em lote (juiz, segunda opinião).

## O que veio depois

**16/12: a mesma configuração, medida com agentes.** A última coluna é a prova difícil rodada com o Pi em cada configuração, com a velocidade tirada das chamadas do servidor na mesma faixa de contexto (35B, contexto de 64k):

| Mudança | Medição sintética | Com agentes de verdade |
|---|---|---|
| Lote físico 4096 (antes 2048) | leitura +28% (1.225 t/s), placa 4.454 MiB | leitura +17 a +32%; no total, −1% de tempo |
| Cache de especialistas de 768 MiB | geração +7% só com geração forçada; igual com texto natural | nenhum ganho |
| Cache de especialistas de 1.536 MiB | geração +12% com texto natural (35,1 t/s), placa 5.248 MiB | geração +5 a +7%; no total, **−3% de tempo** |
| Build b13361 com o mesmo cache (antes b12977) | geração natural +16% (40,3 t/s), leitura a frio +17%, ~200 MiB a menos de placa; sem o cache, empate | geração +10 a +11% sobre o cache na b12977; no total, **−12% de tempo** contra a referência |
| Ajuste refeito na b13361: lote 4096 + cache de 1.024 MiB (antes lote 2048 + 1.536 MiB) | leitura +27 a +31% (~1.200 t/s), geração natural igual (~37,8 t/s), placa até 5.578 MiB, RAM +0,5 GB | 14 de 15; leitura +7%, geração −4,5%, tempo de modelo +1% (empate; prova com outros programas usando a placa) |
| Contexto 128k (antes 64k) | mesma velocidade, +0,9 GB de placa; o agente compacta menos | não testado |
| Dois slots, checkpoints mais frequentes, ngram-mod | nada | — |
| Modelo inteiro na RAM (`--load-mode none`) | leitura a frio +22%, mas prende 19 GB de RAM | — |

Como ler:

- **Geração forçada (`ignore_eos`) engana.** Ela dava ganhos que não aparecem em texto natural. O ajuste passou a medir com pedidos de agente que terminam sozinhos, e a leitura pesa 10 tokens por gerado, o que a prova difícil mostrou.
- **Na b12977, a melhor configuração sem custo rende ~3%.** A b13361 fixa na RAM os especialistas que o cache usa (PR #33612 do llama.cpp), e aí o cache rende ~12%. Ela passou no portão (+8,3%) e na comparação de ida e volta (A/B/B/A), e virou a build padrão da plataforma em 16/12.
- **O ajuste refeito para ela** trocou para lote 4096 com cache de 1.024 MiB. Na b12977 o lote 4096 perdia geração; na b13361 empata, com leitura 27–31% mais rápida (`plataforma/medicoes/2026-12-16-21-56-ajuste13361.json`).
- **O `servidor.ps1` continua na b12977, sem cache.** `-Build b13361 -MoeCacheMiB 1536` liga a combinação.
- A estimativa de memória do próprio llama.cpp pede 24–30% mais placa do que o uso real; por isso o ajuste mede e calibra.

**20/12:** a opção `--moe-cache-cpu-share 0.66` rendeu +5,6% de geração em medição sintética e ~5,5% menos tempo de modelo com o Pi. Detalhes em [`plataforma/`](../plataforma/README.md) e [`agentes/`](../agentes/README.md).

## Defeito conhecido desta etapa

Na primeira prova dos agentes, em 15/12, o `-Extra` do `servidor.ps1` era ignorado: o PowerShell não diferencia maiúsculas, e a variável interna `$extra` apagava o parâmetro. Por isso aquela prova rodou sem `--metrics` e não tem a contagem de tokens. Corrigido (`$porModelo`).

## O que não foi testado

- Se um pedido que liga o raciocínio (`enable_thinking`) passa por cima do `--reasoning off` do `servidor.ps1`.
- Ligar o monitor numa placa integrada, o que liberaria ~0,5 a 2 GB da placa dedicada (o que o desktop ocupa). O custo é latência em programas que desenham na placa dedicada.
