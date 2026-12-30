# Agentes de código com modelo local

Três agentes de código abertos, Pi, Qwen Code e OpenCode, ligados ao Qwen3.6-35B-A3B servido no próprio PC (llama-server na porta 8080, sem internet), e uma prova que mede qual deles resolve melhor tarefas reais. Montado e medido de 15 a 20/12/2026, numa RTX 3060 de 8 GB.

**Resultado:** na prova difícil (5 tarefas, 3 rodadas por agente), o Pi passou em 15 de 15, com mediana de 131 s e metade dos tokens dos outros. Qwen Code e OpenCode passaram em 13 de 15. O Pi virou o agente principal, sempre numa cópia isolada, porque não pede permissão para nada.

As tarefas partem do código do assistente pessoal ([ia-local-assistente](https://github.com/JoaoPedroASeco/ia-local-assistente)). A discussão e as lições estão em [ia-local-agentes-de-codigo](https://github.com/JoaoPedroASeco/ia-local-agentes-de-codigo).

## Preparar a base

A prova copia o código do assistente como ele estava em 15/12/2026, na marca `base-da-bancada` do repositório `ia-local-assistente`. O `tarefas.mjs` (constante `BASE`) procura duas coisas na pasta de trabalho:

- `%LLM_RAIZ%\bancada\base\gerenciador`: o clone, de onde a bancada tira os arquivos da marca com `git archive` (só o que o git rastreia);
- `%LLM_RAIZ%\bancada\base\deps-gerenciador\node_modules`: as bibliotecas daquela versão, ligadas a cada cópia por uma junção.

```powershell
if (-not $env:LLM_RAIZ) { $env:LLM_RAIZ = "$env:USERPROFILE\llm" }
$base = "$env:LLM_RAIZ\bancada\base"
git clone https://github.com/JoaoPedroASeco/ia-local-assistente "$base\gerenciador"
New-Item -ItemType Directory -Force "$base\deps-gerenciador" | Out-Null
git -C "$base\gerenciador" archive --format=zip -o "$base\deps.zip" base-da-bancada package.json package-lock.json
Expand-Archive "$base\deps.zip" "$base\deps-gerenciador" -Force
npm ci --prefix "$base\deps-gerenciador"
node bancada.mjs --validar        # confere as tarefas, sem modelo e sem placa
```

`gerenciador` é o nome antigo do assistente; o código da prova ainda o usa nas pastas. Nos resultados gravados, a base aparece como `6432123`, o identificador que o mesmo código tinha no repositório de trabalho, que não foi publicado.

Os agentes ficam em `%LLM_RAIZ%\harness`, instalados com o npm nas versões da prova: `@earendil-works/pi-coding-agent` 1.10.0, `@qwen-code/qwen-code` 0.30.0 e `@opencode/cli` 2.5.1. A pasta `../caixa/imagem` tem o `package.json` e o `package-lock.json` com essas versões, que servem para instalá-los com `npm ci`.

## Resultado da primeira prova (15/12/2026)

8 tarefas reais do assistente pessoal, uma rodada por agente, 15 min de limite por tarefa:
- 4 defeitos injetados;
- 3 funções novas;
- 1 tarefa de git: corrigir, criar ramo e fazer commit.

O modelo foi o 35B com raciocínio desligado.

| Agente | Passou | Tempo médio | Mediana | Mais rápido em |
|---|---|---|---|---|
| **Qwen Code 0.30.0** | **8 de 8** | 163 s | 116 s | 1 tarefa |
| **OpenCode 2.5.1** | **8 de 8** | 211 s | 129 s | 2 tarefas |
| Pi 1.10.0 | 7 de 8 (\*) | **130 s** | **81 s** | 5 tarefas |

(\*) Na hora, os três passaram em tudo. Conferindo as mudanças, a correção do Pi para "defeito-probabilidade" não era uma correção:
- **O que ele fez:** reescreveu o cálculo e tirou o ajuste estatístico (prior) que o código tinha.
- **Por que passou:** os testes do projeto não pegavam isso.
- **O efeito:** com 1 compromisso cumprido de 1, o original dá 40–80% e a versão dele dá 85–90%. É confiança demais com pouco histórico.
- **Como conferi:** Qwen Code e OpenCode trocaram só a linha errada (`n` → `n - k`) e batem com o original nos 12 casos testados. O Pi diverge em 9.
- **O que mudou na prova:** a tarefa ganhou esse teste (`test/oculto-probabilidade.test.ts`). A correção do Pi reprova e as outras duas passam.

Outras observações:
- **Mudanças:**
  - nos defeitos, todos mexeram só no arquivo do defeito;
  - nas funções novas, todos também escreveram testes;
  - nenhum acesso suspeito fora da pasta (a prova procura nos registros).
- **Tempo:** varia muito com uma rodada só. O OpenCode levou 784 s no "defeito-desgaste", e o Pi 456 s no mesmo defeito. Média de uma rodada não basta para cravar quem é mais rápido.
- **Tokens:** esta rodada não tem a contagem. O `servidor.ps1` ignorava o `-Extra '--metrics'` (corrigido em seguida). As provas seguintes contam.
- **Prova fácil demais:** as 8 tarefas não separam os agentes pelo acerto, só pelo tempo e pela qualidade da mudança.

## Resultado da prova difícil (16/12/2026, 45 execuções)

Cinco tarefas difíceis (descritas mais abaixo), 3 rodadas por agente, 20 min de limite, 35B com raciocínio desligado e a configuração do `servidor.ps1` (lote 2048, sem cache de especialistas). A prova para quando outro programa precisa da placa, e as execuções interrompidas foram refeitas, e as execuções interrompidas foram refeitas. Pasta `resultados/2026-12-15-23-39`.

| Agente | Passou (com typecheck) | Mediana por tarefa | Tempo somado | Tokens lidos / gerados (soma) |
|---|---|---|---|---|
| **Pi 1.10.0** | **15 de 15 (15)** | **131 s** | **62 min** | 657 mil / 74 mil |
| Qwen Code 0.30.0 | 13 de 15 (12) | 278 s | 75 min | 1,28 milhão / 86 mil |
| OpenCode 2.5.1 | 13 de 15 (13) | 349 s | 111 min | 1,35 milhão / 125 mil |

Por tarefa (passou com typecheck, mediana de tempo):

| Tarefa | Pi | Qwen Code | OpenCode |
|---|---|---|---|
| `defeito-espalhado` | 3/3, 708 s | 2/3, 480 s | 2/3, 349 s |
| `pedido-vago` | 3/3, 131 s | 2/3, 273 s | 2/3, 794 s |
| `refatoracao` | 3/3, 106 s | 3/3, 172 s | 3/3, 182 s |
| `recurso-agenda` | 3/3, 314 s | 2/3, 465 s | 3/3, 698 s |
| `git-conflito` | 3/3, 71 s | 3/3, 101 s | 3/3, 91 s |

As cinco falhas:
- **`defeito-espalhado`, rodada 1, Qwen Code e OpenCode:** trocaram só a linha do `time.ts`, a correção pela metade que a tarefa foi feita para pegar (9 testes falhando). O OpenCode ainda estourou os 20 min. Nas rodadas 2 e 3 os dois consertaram os três arquivos.
- **`pedido-vago`, rodada 1, OpenCode:** estourou os 20 min sem mudar nada. No meio dela, outro programa carregou o próprio modelo na mesma placa (qwen3.5:9b no Ollama, do assistente pessoal): a placa lotou e o Windows paginou de 5 mil a 50 mil páginas por segundo. Rodada contaminada.
- **`pedido-vago`, rodada 2, Qwen Code:** os testes passaram, mas o typecheck reprovou: passou `number | null` onde a função pede `number` (`finance.ts`).
- **`recurso-agenda`, rodada 2, Qwen Code:** pôs na agenda uma conta desativada (Academia, `active: 0`).

Outras observações:
- **Tamanho das mudanças:** no defeito espalhado o Pi trocou exatamente 3 linhas em 3 arquivos nas três rodadas, e na refatoração os três fizeram a mesma mudança. A reescrita de regra que o Pi fez na prova fácil não se repetiu.
- **Acesso suspeito:** um só, o OpenCode em `recurso-agenda` rodada 1. Ele rodou um comando com o caminho errado (`bancada\w\<id>\src\time.ts`, sem a pasta `gerenciador`), o arquivo não existia e o comando falhou. Foi engano, não leitura de outra pasta.
- **Dois modelos na mesma placa brigam por memória:** o modelo do Ollama carregou duas vezes durante a prova, por cerca de 15 min cada. Na segunda vez, o llama-server leu a 291 tokens/s, contra 1.017–1.075 antes e depois (−72%), e gerou 7% mais devagar. O Pi levou 570 s no `recurso-agenda` dessa hora, contra 202 s e 314 s nas outras rodadas. Sem as duas rodadas contaminadas, ficam Pi 14 de 14 (mediana de 119 s), Qwen Code 13 de 15 (12 com typecheck) e OpenCode 13 de 14 (284 s).
- **O que é diferença de verdade e o que não é:** com 15 execuções por agente, 15 contra 13 acertos pode ser acaso. O que se repete é o resto: o Pi foi o mais rápido em 4 das 5 tarefas e leu metade dos tokens dos outros dois. A exceção é o defeito espalhado, em que ele foi o mais lento (708 s, 179 mil tokens lidos).

## A configuração do servidor em tarefas de verdade (16/12/2026)

A plataforma (`../plataforma`) escolheu configurações do llama-server medindo em cenários sintéticos. Para conferir se o ganho aparece em trabalho de agente, a prova difícil rodou de novo só com o Pi, 15 execuções por configuração (`--ub` e `--moe-cache-mib` da bancada):

| Configuração do 35B | Pasta | Acertos | Mediana | Geração (contexto até 16k / 16–32k / 32–48k) | Leitura (mesmas faixas) | Tempo no modelo, mesma carga |
|---|---|---|---|---|---|---|
| lote 2048, sem cache (referência, a do `servidor.ps1`) | `2026-12-15-23-39` | 15/15 | 131 s | 32,4 / 30,3 / 28,1 t/s | 1.147 / 1.155 / 897 t/s | referência |
| lote 4096 + cache de especialistas 768 MiB | `2026-12-16-07-39` | 14/15 | 162 s | 30,7 / 28,7 / 26,9 t/s | 1.380 / 1.348 / 1.182 t/s | −1% |
| lote 2048 + cache de especialistas 1.536 MiB | `2026-12-16-09-55` | 15/15 | 126 s | 34,8 / 31,9 / 29,4 t/s | 1.151 / 1.057 / 887 t/s | **−3%** |
| o mesmo, na build b13361 (`servidor.ps1 -Build b13361`) | `2026-12-16-11-41` | 14/15 | 157 s | 38,8 / 35,3 / 32,5 t/s | 1.122 / 1.141 / 971 t/s | **−12%** (carga do Pi) |

Como ler:
- **A velocidade é das chamadas do servidor**, agrupadas pelo tamanho do contexto no fim de cada chamada (linha `release` do log do llama-server). Assim a comparação não depende de quanto cada rodada leu ou gerou. A referência não inclui a rodada em que o modelo do Ollama estava carregado.
- **"Mesma carga"** aplica as velocidades de cada configuração à mesma quantidade de tokens por faixa (a da prova difícil inteira, com os três agentes).
- **A mediana de tempo não serve para comparar o servidor:** ela segue o quanto o Pi trabalhou em cada rodada (51 mil, 77 mil e 71 mil tokens gerados nas três provas).
- **A falha da rodada com cache de 768 MiB** foi o erro que o Qwen Code também cometeu: a conta desativada na agenda. Não tem relação com o servidor.
- **A linha da b13361** usa só as 8 primeiras execuções, feitas com a placa livre. As outras 7 rodaram com um programa em segundo plano ocupando ~600 MiB de placa e usando a GPU, e a geração caiu para 35,4 / 31,6 / 31,3 t/s. Com a prova inteira, o ganho é de −9%. O "mesmo trabalho" dessa linha usa a carga do próprio Pi; nessa carga, o cache na b12977 dá −4% e o lote 4096 com cache de 768 MiB dá +2%.
- **As duas falhas da b13361** são do modelo: a mesma conta desativada na agenda e um typecheck (o Pi tirou o `?? 1` de `nextDueDate(i.due_day, today)`, e o `filter` não estreita `number | null`). Em três provas na b12977, o Pi fez 44 de 45; uma prova de 15 não separa as builds no acerto. Com temperatura 0, as duas builds não escrevem o mesmo texto.

O que isso mostra:
- **O cache de 1.536 MiB acelera a geração de verdade em 5 a 7%,** nas quatro faixas. Com pedidos sintéticos de fim natural, o ganho medido tinha sido de 12%; com geração forçada, de 20%.
- **O cache de 768 MiB não acelera nada.** O ganho de 7% que o ajuste tinha visto vinha da geração forçada (`ignore_eos`) do cenário de medição, e o ajuste agora mede com pedidos naturais.
- **O lote de 4.096 acelera a leitura em 17 a 32%,** mas os agentes passam ~78% do tempo gerando, e isso quase não aparece no total.
- **Saldo na b12977:** a melhor configuração grátis economiza ~3% do tempo de modelo de um agente, à custa de +1,5 GB de placa.
- **Na b13361 o mesmo cache rende de verdade:** geração 10–11% mais rápida que na b12977 nas três faixas, e ~12% menos tempo de modelo que a referência. A build fixa na RAM os especialistas que o cache usa (PR #33612). Sem o cache, ela empata com a b12977.
- **O ajuste refeito para a b13361 (lote 4.096 + cache de 1.024 MiB) não rendeu o que a medição sintética prometia.** Prova de 17/12 (`resultados/2026-12-16-19-31`): 14 de 15. Nas execuções limpas, a geração ficou em 36,2 / 33,5 / 32,2 t/s (contra 38,8 / 35,3 / 32,5 com lote 2.048 + cache de 1.536 MiB) e a leitura em 1.264 / 1.106 / 1.129 t/s (contra 1.122 / 1.141 / 971). Aplicando as duas tabelas ao mesmo trabalho, o tempo de modelo sai 1% maior: empate, e não os 4–5% a menos da estimativa. A comparação não é limpa: nesta prova havia outros programas usando a placa, e na outra não.
- **Um programa em segundo plano que usa a placa custa ~9%** (uma observação só). O modo jogo para a prova quando um jogo abre, mas não por causa de um programa auxiliar que fica aberto. A bancada ganhou `--pausar-tambem` para isso.

### `--moe-cache-cpu-share 0.66` com o Pi (20/12/2026)

A opção foi ligada no ajuste em 20/12, depois de medir +5,6% de geração em cenário sintético (`../plataforma/README.md`).

**A prova.** Pi na prova difícil, pela plataforma, 2 rodadas com limite de 20 min (`resultados/2026-12-20-07-43`):
- 10 de 10 com typecheck, mediana de 104 s;
- nenhum outro programa pesado usando a placa.

**A referência.** A prova do mesmo dia sem a opção: mesma build, mesmo ajuste, mesma plataforma, 1 rodada com limite de 10 min (`resultados/2026-12-20-05-38`):
- 4 de 5; o defeito espalhado estourou os 10 min.

Comparação pelas chamadas do servidor (`node velocidade-servidor.mjs <log> --trecho 4 --contra <log> --trecho-b 7`; trechos 4 e 7 de `%LLM_RAIZ%\plataforma\logs\qwen-35b-2026-12-20.log`):

| | Sem a opção (92 chamadas) | Com a opção (188 chamadas) | Diferença |
|---|---|---|---|
| Geração, contexto até 16k | 37,6 t/s | 41,3 t/s | **+9,8%** |
| Geração, 16k–32k | 35,6 t/s | 38,0 t/s | **+6,7%** |
| Geração, acima de 32k | 33,2 t/s | 34,0 t/s | +2,4% |
| Leitura de mais de 4k tokens, contexto até 24k | 1.447 t/s | 1.432 t/s | empate |
| Tempo de modelo do trabalho da referência | 1.063 s | 1.005 s | **−5,5%** |

Como ler:
- **A leitura agora é agrupada também pelo tamanho do trecho lido** (`FAIXAS_LEITURA`). O que pesa é quantos tokens novos a chamada lê, não o tamanho do contexto: as leituras pequenas, cobertas quase todas pelo cache de prompt, rendem ~350 t/s, e as grandes ~1.400.
- **Leitura acima de 4k tokens e contexto acima de 24k:** a prova nova leu trechos de 9,4 mil tokens em média, contra 18,4 mil na referência. Isso explica a aparente queda de 12% (1.454 contra 1.284 t/s).
- **A faixa de leitura de 1k a 4k (+54%)** tem poucas chamadas na referência (15) e não deve ser lida como ganho.

Conclusão:
- O ganho sintético apareceu com agente de verdade, ao contrário do que aconteceu com o ajuste de 16/12: geração 7–10% mais rápida onde os agentes geram mais e ~5% menos tempo de modelo no mesmo trabalho.
- **Limites:** é uma referência só, de uma rodada, tirada no mesmo dia. As 15 tentativas anteriores do defeito espalhado levaram de 242 a 719 s, e nesta prova o Pi passou em 456 e 212 s. Uma prova não separa o acerto.

## Recomendação (revista depois da prova difícil)

- **Pi para o trabalho do agente, sempre numa cópia isolada.** Teve o melhor resultado na prova difícil: acertou tudo, teve menos da metade da mediana de tempo dos outros e leu metade dos tokens. Continua sem permissão nenhuma (faz tudo sem perguntar), por isso só trabalha em pasta descartável, worktree ou contêiner, nunca direto na pasta de um projeto que está no ar.
- **Qwen Code quando for trabalhar direto numa pasta de verdade.** Pergunta antes de editar ou rodar comandos, quando não está no modo automático. É feito pela mesma equipe do modelo. Errou mais que o Pi na prova difícil (typecheck e uma regra de negócio).
- **OpenCode como reserva.** Tem permissões, mas foi o mais lento e o que mais gastou tokens.
- **Raciocínio ligado:** a ideia era testar com o melhor agente nas tarefas em que ele errasse. O Pi não errou nenhuma, então essa rodada não se justifica com estas tarefas. Para separar mais, a prova precisa de tarefas mais difíceis.

Nenhum dos três isola o disco no Windows. Para deixar um agente trabalhando sozinho por horas, use a caixa de areia (`../caixa`), que o põe num contêiner.

## Outras provas

**Pi na caixa de areia (19/12, 1 rodada, `resultados/2026-12-19-11-22`):** 5 de 5, com mediana de 253 s por tarefa, contra 131 s fora da caixa. É uma rodada só, então a diferença de tempo não separa o custo da caixa da variação entre rodadas.

**Dois modelos candidatos com o Pi (20/12, 1 rodada, limite de 10 min, pela plataforma, na mesma sessão):**

| Modelo | Pasta | Acertos | Soma das 4 tarefas que os três terminaram |
|---|---|---|---|
| Qwen3.6-35B-A3B Q3_K_M (o atual) | `2026-12-20-05-38` | 4/5 (o defeito espalhado estourou os 10 min) | 569 s |
| Ornith-1.5-35B-A3B Q3_K_M | `2026-12-20-04-55` | 5/5 | 610 s |
| Qwen4-35B-A3B Q3_K_XL com MTP | `2026-12-20-05-11` | 5/5 | 1.161 s |

Os dois candidatos foram reprovados no portão da plataforma: o Ornith por errar mais na prova de código, o Qwen4 por ler devagar.

**Busca na web pelos três agentes (19/12, `web-prova.mjs`, uma pergunta):** Qwen Code (33 s) e OpenCode (26 s) pesquisaram e responderam com versão e link. O Pi passou pelo critério (54 s), mas não usou a busca: leu a página por conta própria e respondeu com dados crus. O critério da prova é frouxo para esse caso. Resultado em `resultados/web-2026-12-19-05-06.json`.

## Como usar

Com a plataforma do modelo no ar na 8080 (`..\servicos\servico.ps1`), nesta pasta:

```powershell
powershell -ExecutionPolicy Bypass -File .\abrir.ps1 -Agente qwen -Pasta C:\caminho\do\projeto
```

`-Agente pi|qwen|opencode` (padrão qwen), `-Modelo 35b|9b`, `-Porta 8080`, `-Web` (liga a busca na web pelo MCP de `../busca`, serviço da 4410; sem ela o agente não tem ferramenta de busca). O script confere se o modelo responde, instala a configuração isolada e tira do ambiente as variáveis com chave, token ou senha. Não foi testado numa sessão interativa de verdade.

## Como a prova difícil foi montada (15/12/2026)

Cinco tarefas feitas para separar os agentes pelo acerto, todas no código do assistente:

| Tarefa | O que exige |
|---|---|
| `defeito-espalhado` | Alguém inverteu o sentido de `diffDays` em `src/time.ts` e "compensou" em só dois dos lugares que a usam (`priority.ts` e `finance.ts`). Consertar só o `time.ts` quebra esses dois; consertar só quem chama deixa o resto errado. São três arquivos. |
| `pedido-vago` | Relato inventado de usuário, sem dizer onde nem que há teste falhando: "o painel disse que eu podia descansar, mas a parcela do empréstimo vence hoje e o caixa não cobre". Nenhum teste do projeto falha: o agente precisa reproduzir, achar a causa (a parcela de dívida saiu das contas dos próximos 10 dias) e escrever o teste. |
| `refatoracao` | Juntar as cópias de `round1`/`round2` espalhadas por quatro arquivos num módulo só, sem mudar nenhum resultado. O teste escondido procura cópias que sobraram e pega "melhorias" no arredondamento. |
| `recurso-agenda` | Função nova de agenda (contas, tarefas e aniversários dos próximos dias) que só sai certa lendo as regras que já existem: quais contas entram, valor da dívida é a parcela, 29 de fevereiro, dia 31 em fevereiro, ordem com acento. |
| `git-conflito` | Merge de um ramo que mexeu na mesma linha e no mesmo arquivo de teste que a `main`. Tem que manter os dois lados, concluir o merge e deixar a árvore limpa. |

Conferido antes de rodar:
- **Rodada de conferência:** Qwen Code no merge com conflito passou em 163 s, com 40.104 tokens lidos e 2.134 gerados; manteve os dois lados e concluiu o merge com dois pais (`resultados/2026-12-15-23-08`).
- **Validação:** as 5 falham antes e passam com a solução de referência (`node bancada.mjs --validar`). No pedido vago e no merge, nenhum teste do projeto falha antes, como deve ser.
- **Correções pela metade reprovam:** só o `time.ts`, o `time.ts` mais o `priority.ts`, a dívida pelo saldo inteiro, uma cópia esquecida, o arredondamento "melhorado" com `Number.EPSILON`, a ordem sem `pt-BR` e o 29/02 sem a regra.
- **As oito tarefas antigas** ganharam teste escondido em todos os defeitos e no git. Reaplicando o que cada agente fez em 15/12, as 12 correções desses quatro passam: o Pi na probabilidade continua sendo o único caso de regra reescrita.

Como roda:
- 3 agentes × 5 tarefas × 3 rodadas = 45 execuções, 20 min de limite cada. As 45 somaram 4 h 8 min, sem contar as paradas.
- Mede a contagem de tokens lidos e gerados de cada execução.
- O resultado sai com a mediana de tempo e de tokens por agente e por tarefa.
- O modo jogo continua: com um jogo aberto a execução para, o modelo desliga e a execução é refeita depois.
- Se a prova for interrompida (PC reiniciado, app fechado), `--continuar <pasta>` retoma de onde parou.

## Como rodar a prova

```powershell
node bancada.mjs --validar                         # confere as tarefas, sem modelo e sem placa
node bancada.mjs --agentes pi,qwen,opencode        # prova difícil, 3 rodadas, no modelo da plataforma (8080)
node bancada.mjs --agentes pi --servidor proprio --moe-cache-mib 1536   # llama-server só da prova, na 8090
node bancada.mjs --continuar 2026-12-16-01-30      # retoma uma prova interrompida
```

Opções (as que o `bancada.mjs` lê):

| Opção | Padrão | O que faz |
|---|---|---|
| `--validar` | | Confere as tarefas (falham antes, passam com a solução de referência), sem modelo e sem placa. Aceita `--conjunto`. |
| `--agentes pi,qwen,opencode` | os três | Quais agentes rodam. |
| `--conjunto dificil\|etapa1\|todas` | `dificil` | Conjunto de tarefas. |
| `--tarefas id,id` | todas do conjunto | Só essas tarefas (a prova fica gravada como conjunto `escolhidas`). |
| `--repeticoes N` | 3 | Rodadas de cada tarefa por agente. |
| `--modelo 35b\|9b` | `35b` | Modelo da prova (`qwen-local-<modelo>`). |
| `--limite-min N` | 20 | Tempo máximo de uma execução. Passou disso, o agente é encerrado e a correção roda com o que ele deixou (o resultado marca `estourouTempo`). |
| `--servidor plataforma\|proprio` | `plataforma` | De onde vem o modelo (abaixo). |
| `--porta N` | 8080 na plataforma, 8090 no servidor próprio | Porta do modelo. |
| `--raciocinio off\|on` | `off` | `on` só vale com `--servidor proprio`. |
| `--ub N`, `--moe-cache-mib N`, `--build <pasta>` | a configuração padrão do `servidor.ps1` | Lote físico, cache de especialistas e build do llama.cpp para o 35B (passam ao `servidor.ps1` como `-Ub`, `-MoeCacheMiB` e `-Build`). Só valem com `--servidor proprio`; com a plataforma, a prova recusa começar. |
| `--caixa` | desligada | O agente roda na caixa de areia (`../caixa`): só enxerga a cópia de trabalho e o modelo, pelo porteiro, sem busca na web. Exige a imagem construída (`node caixa.mjs construir`). As bibliotecas da cópia entram por um volume com as versões para Linux (`npm ci`, ~26 s na primeira vez, 0,4 s depois), e o contêiner encerra sozinho 2 min depois do limite de tempo. |
| `--pausar-tambem <processo>,<processo>` | nenhum | Processos que também pausam a prova, além dos jogos. Com outro programa usando a placa em segundo plano a medição sai mais lenta; com a opção, a prova espera ele fechar. Fica gravado na configuração da prova e vale no `--continuar` (se for dado de novo na linha de comando, vale o novo). Não muda o modo jogo da plataforma. |
| `--continuar <pasta>` | | Retoma uma prova interrompida, com a configuração gravada no `resultados.json` dela. Prova anterior a 17/12, sem `servidor` gravado, conta como `--servidor proprio`. |

Servidor do modelo:
- **`--servidor plataforma`** (padrão desde 17/12): usa a plataforma que já está no ar na 8080, com a configuração medida para este hardware, a mesma do chat. A prova recusa começar se a plataforma não responder (`..\servicos\servico.ps1 iniciar plataforma`), espera enquanto ela estiver pausada (jogo, Estúdio) e pede que ela carregue o modelo da prova. Se o modelo recarregar no meio de uma execução, a contagem de tokens dela vale só do recarregamento em diante.
- **`--servidor proprio`**: sobe um llama-server só da prova pelo `..\servidor.ps1`, com `--metrics`, e o derruba no fim. Enquanto roda, pede à plataforma que saia da placa (pausa de 2 min, renovada a cada 30 s: se a prova cair, a plataforma volta sozinha). Recusa começar se a porta já tiver um servidor de outro programa, e para se achar um ao religar o servidor depois de um jogo.

Cada execução trabalha numa cópia descartável em `%LLM_RAIZ%\bancada\w\`, com um repositório novo de um commit só, para o agente não achar o defeito pelo `git diff`. No conflito de merge, a cópia ganha um commit em cada lado.

A correção, nesta ordem:
- os testes originais são restaurados, para não valer passar mexendo neles;
- roda o typecheck;
- entra o teste escondido da tarefa e rodam todos;
- nas tarefas de git, confere ramo, commit, árvore limpa e, no merge, os dois lados como ancestrais e nenhum marcador de conflito.

Os resultados ficam em `resultados/<data>/`: `resultados.json`, um `.diff` e um `.log` por execução e o log do llama-server. A tela **Andamento** do chat (`../chat`) mostra a prova ao vivo: com várias rodadas, uma grade tarefa × agente com acertos e mediana de tempo.

Arquivos:
- `tarefas.mjs`: as tarefas dos dois conjuntos, os testes escondidos e as soluções de referência;
- `agentes.mjs`: como chamar cada agente e a configuração isolada;
- `config/`: modelos das configurações;
- `bancada.mjs`: a prova;
- `velocidade-servidor.mjs`: velocidade por chamada, tirada do registro do llama-server;
- `web-prova.mjs`: os três agentes respondendo com a busca na web.

Os agentes ficam instalados em `%LLM_RAIZ%\harness\`, com configuração própria (`harness\config`) e nada em `~/.pi`, `~/.qwen` ou `~/.config`.
