# Plataforma de IA local

Camada que deixa o modelo local **sempre disponível num endereço fixo** (`http://127.0.0.1:8080`), **ajustado ao hardware em que roda** e **trocado só depois de medir**. Ela fica na frente do `llama-server` (o servidor do llama.cpp). Chat, agentes (Qwen Code, OpenCode, Pi) e qualquer cliente compatível com a API da OpenAI ou da Anthropic falam com ela sem saber qual modelo está carregado.

Montada em 16/12/2026 a partir de uma pesquisa e de medições no PC de referência (Ryzen 5 7600X, 32 GB de RAM, RTX 3060 de 8 GB). Todos os números abaixo foram medidos nele; o ambiente foi desmontado em 30/12. A pesquisa e as decisões estão em [ia-local-modelos-de-texto](https://github.com/JoaoPedroASeco/ia-local-modelos-de-texto).

Dois termos usados no texto: **especialistas** são as partes de um modelo MoE que trabalham só em alguns tokens, e por isso podem ficar na RAM; `ncmoe` é quantas camadas de especialistas ficam na RAM (`--n-cpu-moe`), e `ub` é o lote físico, quantos tokens do prompt a placa processa por vez.

## Como funciona

```
cliente (chat, agente) ──► servico.mjs :8080 ──► llama-server :8081+ (um processo por modelo)
                              │
          planejar.mjs ◄──────┤ hardware.mjs (placas, RAM, CPU, impressão digital)
          ajustar.mjs  ◄──────┤ gguf.mjs (o que há dentro de cada modelo)
          presets.mjs  ◄──────┘ memoria.mjs (llama-fit-params: quanto cada configuração pede)
```

| Arquivo | O que faz |
|---|---|
| `config.json` | Caminhos, portas, reservas de memória, lista de jogos, tempo de ociosidade. Editável. |
| `catalogo.json` | Modelos que a plataforma pode servir (arquivo, origem, licença, contextos, apelidos). Modelo novo entra aqui. |
| `hardware.mjs` | Lê placas (nvidia-smi), RAM (pentes, MT/s, canais), CPU e discos. A **impressão digital** muda quando uma peça muda. |
| `gguf.mjs` | Lê o cabeçalho de um GGUF sem carregar pesos: camadas, especialistas, quantas camadas guardam KV, se tem cabeças MTP. |
| `memoria.mjs` | Pergunta ao `llama-fit-params` quanto uma configuração pede de placa e de RAM (3–4 s, guardado em cache). |
| `planejar.mjs` | Para cada modelo, contexto e lote, acha quantas camadas de especialistas cabem na placa. Também simula hardware que ainda não existe. |
| `ajustar.mjs` | Mede pelo `llama-server` as configurações do plano, as que a estimativa recusou e a folga dividida entre cache de especialistas e camadas na placa; grava a de menor tempo por token de agente em `ajustes/<impressão>/`. A geração é medida com pedidos que terminam sozinhos, e a leitura pesa 10 tokens por gerado (o que a prova difícil mostrou). |
| `presets.mjs` | Junta catálogo, plano e ajuste na configuração final de cada modelo (e gera um `presets.ini` para o modo roteador do llama.cpp, se um dia valer a pena). |
| `servico.mjs` | O serviço: portaria, um `llama-server` por modelo, saúde, modo jogo, ociosidade, segurança. |
| `medir.mjs` | Mede configurações pelo próprio `llama-server`, com cenários de agente: leitura, geração natural (explicar, teste, JSON e chamada de ferramenta, a 8k e 24k), cache de prompt, alternância de conversas e reescrita. Não use geração forçada (`ignore_eos`) para comparar configurações: ela favoreceu o cache de especialistas de 768 MiB, e o ganho sumiu com texto natural. |
| `atualizar.mjs` | Build ou modelo novo só vira padrão se passar no portão (velocidade e prova rápida, medidos aqui). Tem `desfazer`. |
| `ciclo.mjs` | O ciclo inteiro num comando: acha a versão estável nova do llama.cpp, baixa do repositório oficial conferindo o sha256, instala ao lado da atual, passa no portão e deixa pronta para promover (ou promove, com `--promover`). |
| `reserva.mjs` | Como as medições, o ajuste e o portão pedem a placa ao serviço que está no ar: pausa com prazo, renovada enquanto o processo vive. |
| `jogos.mjs` | Diz se há um jogo aberto: um processo da lista do `config.json` ou um executável dentro de uma pasta de jogos. |
| `baixar-modelo.mjs` | Baixa um modelo do Hugging Face e confere o sha256 publicado. |
| `teste/` | 41 testes (`node --test teste/`), com um llama-server e um Ollama falsos: nenhum precisa de placa, e quatro são pulados sem o arquivo do modelo. `teste/real-estabilidade.mjs` passa pelos casos principais com o modelo de verdade (13 de 13 em 16/12 e em 19/12). `teste/real-ollama.mjs` confere a cessão da placa ao Ollama. |

O serviço sobe pelo Agendador do Windows, com o `..\servicos\servico.ps1` (`iniciar plataforma`, `parar plataforma`, `log plataforma`): não depende de janela aberta e volta sozinho se cair.

Estado em disco (fora desta pasta): `%LLM_RAIZ%\plataforma\` — `logs/`, `planos/`, `cache/`, `medicoes/`, `servico.json`.

## Por que assim (o que a pesquisa e as medições mudaram)

- **Um processo por modelo, dono do serviço**, e não o modo roteador do llama.cpp: o roteador ainda tem defeitos abertos no Windows, não conta a RAM que um MoE ocupa, e o "sono" dele deixa ~158 MB presos na placa. Descarregar matando o processo libera tudo.
- **Ajuste explícito (`--fit off`)**: o `--fit` automático confia na memória livre que o CUDA informa, e no Windows (WDDM) ela ignora outros programas. Medido aqui: com 600 MiB livres de verdade, o llama.cpp dizia 7.170 MiB livres. O Ollama caiu nessa em 16/12: os dois servidores "na placa" ao mesmo tempo, a sobra indo para a RAM e o Windows paginando 7.000 páginas/s.
- **Orçamento pela memória total** (nvidia-smi) menos uma reserva para o desktop e uma folga, com estimativa do próprio llama.cpp (`llama-fit-params`). A estimativa é conservadora: pediu 4.814 MiB onde o medido foi 3.678.
- **Segurança**: o `llama-server` por padrão ecoa qualquer `Origin` com credenciais (testado), ou seja, qualquer site aberto no navegador conseguiria chamar o modelo. O serviço recusa páginas de outros sites, nomes de host estranhos e conexões de fora; o processo interno só aceita a chave sorteada a cada início.
- **Atualização com portão**: o llama.cpp soltou 384 builds entre 04/12 e 16/12. Fixar a versão e só trocar com medição.
- **Uma placa, vários donos, uma regra só**: quem precisa da placa pede ao serviço, com uma chave e um prazo (`/_plataforma/pausar?chave=estudio&validade=90`), e renova o pedido enquanto usa. O jogo, o Estúdio, a prova dos agentes e as medições são pausas independentes: o serviço só volta quando todas saem, e a pausa de quem caiu vence sozinha.
- **O modelo de outro programa (Ollama) não divide a placa com o daqui**: os dois carregados juntos foi o pior caso medido (leitura 72% mais lenta, Windows paginando). O serviço olha o Ollama a cada 5 s. Quando o modelo dele entra na placa, o serviço termina o pedido em andamento, tira o modelo dele da placa e segura os pedidos novos (sem erro) até o Ollama sair. Com pedido esperando e o Ollama quieto há 45 s, pede a ele que solte o modelo ao terminar (`keep_alive: 0`). `config.json`, seção `ollama`; `politica: ignorar` desliga. Conferido em 19/12 com os dois de verdade: a plataforma tirou o próprio modelo em 11,3 s, e o pedido que esperava foi atendido em 59 s.
- **Processo órfão**: se o serviço cair sem levar os llama-server junto, o próximo início encerra os que foram abertos com o arquivo de chave dele (e só esses).

## Uso

Na raiz do repositório:

```powershell
node plataforma\hardware.mjs                      # o que este PC tem
node plataforma\planejar.mjs                      # o que cabe aqui
node plataforma\planejar.mjs --vram 16384 --reserva 300 --ram 65536   # e com outra placa?
node plataforma\ajustar.mjs                       # medir e escolher (placa livre, sem jogo)
node plataforma\servico.mjs                       # subir o serviço nesta janela
node plataforma\atualizar.mjs novidades           # há build novo do llama.cpp?
node --test plataforma\teste\                     # testes
```

Rotas do serviço: `GET /vivo`, `GET /health`, `GET /v1/models`, tudo da API do llama-server (`/v1/chat/completions`, `/v1/messages`, `/completion`...), e as próprias: `GET /_plataforma/estado`, `POST /_plataforma/pausar|retomar|carregar|recarregar|descarregar`.

| Rota própria | O que faz |
|---|---|
| `pausar?chave=&motivo=&validade=` | Tira os modelos da placa e responde 503 com o motivo até `retomar` com a mesma chave. Com `validade` (segundos), vence se não for renovada. |
| `retomar?chave=` | Tira a pausa daquela chave (sem chave: a feita à mão). |
| `carregar?modelo=` | Carrega o modelo e só responde quando ele está pronto. |
| `descarregar` | Espera os pedidos em andamento e tira os modelos da placa. |
| `recarregar` | Relê plano e ajuste (depois de promover uma build ou de um ajuste novo). |
| `limites` (corpo JSON) | `{ pedidoMinutos, tokensDiaAgentes }`. Grava em `limites.json` e vale no pedido seguinte. Zero desliga. |

**Limites e uso (18/12).** Pedido de geração que passa de `pedidoMinutos` (padrão 30) é cortado aqui e no llama-server (504 se nada foi enviado ainda; senão a resposta termina sem `[DONE]`). Quem não manda `x-cliente: chat` (ou `assistente`, abaixo) conta como agente: com a soma de tokens do dia acima de `tokensDiaAgentes` (padrão 10 milhões), recebe 429 até a meia-noite. O uso do dia por cliente (pedidos, tokens lidos e gerados, segundos, cortados, recusados) sai em `/_plataforma/estado` (`uso`, `limites`) e fica em `uso.json`. Tokens lidos são os processados de fato (`prompt_n`, sem o cache). É freio contra descuido: qualquer programa pode se dizer `chat`. Quem muda os valores é a Central do chat.

**Assistente pessoal (19/12).** O [assistente pessoal](https://github.com/JoaoPedroASeco/ia-local-assistente) usa a plataforma com `x-cliente: assistente` (antes tinha o próprio modelo no Ollama, que disputava a placa). Ele fica fora da cota dos agentes, como o chat (`limites.clientesSemCota`): o uso dele é pequeno e previsível, e uma noite de provas não pode deixá-lo sem modelo. E é um cliente leve (`ocioso.clientesLeves`): se só ele usou o modelo na última meia hora, o modelo sai depois de `ocioso.dormirLeveSegundos` (300) em vez de 30 min, porque o 35B carregado segura ~16 GB de RAM (medido em 19/12) e as chamadas dele vêm em rajadas curtas. Pedido do chat, de agente ou `/_plataforma/carregar` conta como uso normal.

## Ciclo de melhoria

```powershell
node plataforma\ciclo.mjs            # um ciclo: só mede com a placa livre e no horário do config
node plataforma\ciclo.mjs --agora    # ignora horário e ociosidade (jogo aberto continua barrando)
node plataforma\ciclo.mjs situacao   # o que o último ciclo concluiu
```

O ciclo só baixa de `github.com/ggml-org/llama.cpp`, só com o sha256 publicado pelo GitHub para o arquivo, e instala a build nova numa pasta ao lado da atual. O resultado aparece na tela Andamento do chat, com o botão de usar a build que passou e o de voltar. Para rodar sozinho todo dia às 3h, `ciclo.automatico: true` no `config.json` (padrão: desligado; quem dispara é o próprio serviço).

O que passou e o que não passou no portão (o resto está em `historico.jsonl`; a tabela mede atual e candidato na mesma sessão):

| Data | Candidato | Lê / gera (t/s) | Atual lê / gera (t/s) | Ferramentas | Código | Resultado |
|---|---|---|---|---|---|---|
| 16/12 | build b13361, com o cache do ajuste | 953 / 38,5 | 904 / 34,9 | 24/24 | 10/12 (atual 10/12) | passou, +8,3%; promovida |
| 19/12 | build b13368 (estável v1.2.0) | 1.255 / 39,9 | 1.249 / 39,9 | 24/24 | 11/12 (atual 10/12) | passou, +0,1%; não promovida |
| 19/12 | Qwen4-35B-A3B UD-IQ4_XS | 488 / 33,8 | 1.224 / 39,1 | 22/24 | 11/12 (atual 11/12) | reprovado: ferramentas e 48% mais lento num agente |
| 19/12 | o mesmo, com MTP (vários tokens por passo) | 467 / 44,4 | 1.228 / 39,0 | 24/24 | 12/12 (atual 9/12) | reprovado: 30% mais lento num agente |
| 20/12 | Qwen4-35B-A3B UD-Q3_K_XL, com MTP | 401 / 35,5 | 1.226 / 39,1 | 24/24 | 12/12 (atual 10/12) | reprovado: 57,5% mais lento num agente |
| 20/12 | Ornith-1.5-35B-A3B Q3_K_M | 1.175 / 43,1 | 1.225 / 39,2 | 24/24 | 8/12 (atual 11/12) | reprovado: código |

O modelo atual oscilou de 9 a 11 em 12 na prova de código entre uma sessão e outra: diferença de uma ou duas tarefas é ruído. A leitura lenta do Qwen4 apareceu nos dois formatos testados.

### Modelo novo

1. Baixar do Hugging Face com o sha256 conferido (o que o próprio Hugging Face publica para cada arquivo; retoma se cair; usa o curl do Windows, 29 MB/s contra 1 MB/s do fetch do Node no mesmo arquivo em 19/12/2026):

   ```powershell
   node plataforma\baixar-modelo.mjs unsloth/Qwen4-35B-A3B-GGUF %LLM_RAIZ%\models\qwen4-35b-a3b UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00002-of-00002.gguf
   ```

   Grava `origem.json` na pasta, com o sha256 de cada arquivo.
2. Pôr no `catalogo.json`, com `papeis: ["candidato"]`. Dois campos para modelos diferentes:
   - `extra`: opções do llama-server que são do modelo, por exemplo `{ "override-tensor": "per_layer_token_embd=CPU" }` (a tabela Engram do Qwen4 fora da placa) ou `{ "spec-type": "draft-mtp", "spec-draft-n-max": 2 }` (MTP). Entram no serviço, no ajuste, no portão e na prova rápida; na estimativa de memória só as que mudam onde ficam os pesos (`override-tensor`, `lazy-mode`, `ple`), porque o `llama-fit-params` recusa as outras.
   - `ramSobDemandaMiB`: quanto do modelo o llama.cpp lê do disco sob demanda (`--lazy-mode`, padrão `auto`: tensores acima de 4 GiB). O `llama-fit-params` conta isso como RAM; o planejador desconta.
3. `node planejar.mjs` (sem `--modelo`, que só mostra e não grava o plano), `node ajustar.mjs --modelo <id>` e `node atualizar.mjs testar --modelo <id>` com a placa livre. A rodada noturna (`..\testes\madrugada.mjs`) faz os três passos sozinha, só com o PC parado.

## Atualizar o código

O que é pesado (modelos, motor, saídas, histórico do chat) fica fora do repositório, em `%LLM_RAIZ%\`. Mudança na plataforma:

1. `node --test teste/` (sem placa) e, com a placa livre, `node teste/real-estabilidade.mjs`.
2. `git commit`.
3. Com o serviço no ar: `POST /_plataforma/recarregar` recarrega a configuração; código novo do próprio serviço pede `servicos\servico.ps1 reiniciar plataforma`.
4. Deu errado: `git revert` ou `git checkout <commit> -- plataforma/` e reiniciar.

Build do llama.cpp ou modelo novo nunca entram direto: `atualizar.mjs testar` mede o candidato contra o atual na mesma sessão e só `promover` muda o padrão; `desfazer` volta. O histórico fica em `historico.jsonl`.

O portão mede as duas builds com a configuração inteira do ajuste (`argsDe`, cache de especialistas incluído). Em 16/12 ele mediu a b13361 primeiro sem o cache (empate, +1,7%), porque montava os argumentos à mão; a entrada ficou marcada `invalido` no histórico, e o `promover` ignora entradas assim. Com o cache: +8,3%, confirmado em ida e volta (`medir.mjs --suite build13361`: geração natural +16%) e com o Pi na prova difícil (−12% de tempo de modelo). O ajuste é guardado por build, então a promoção pediu um ajuste novo. Refeito em 16/12, ele escolheu 64k, ub 4096, ncmoe 40 e cache de 1.024 MiB (na b12977 eram ub 2048 e 1.536 MiB). Conferido em ida e volta contra o anterior, as duas configurações na b13361 (`medir.mjs --suite ajuste13361`): leitura +27–31%, geração natural igual (a medição única do ajuste tinha dado +3%), placa 5.284–5.578 MiB para um orçamento de 5.632, RAM privada +0,5 GB. A cópia do ajuste da b12977 está em `medicoes/ajuste-qwen-35b-b12977.json`. **Com o Pi na prova difícil (17/12) o ganho não apareceu:** 14 de 15, leitura 7% mais rápida e geração 4,5% mais lenta no mesmo trabalho, o que dá 1% a mais de tempo de modelo (empate). A estimativa era de 4–5% a menos. A comparação tem um porém: nesta prova havia outros programas usando a placa. O ajuste ficou como estava, porque não piora, mas a lição das medições de 16/12 se repetiu: ganho medido em cenário sintético encolhe com agente de verdade.

### `--moe-cache-cpu-share` (ligado em 20/12/2026)

Com o cache de especialistas cheio, essa opção manda parte das faltas para o processador, em vez de copiar os pesos para a placa. Medido em ida e volta, com a configuração do ajuste (`medir.mjs --suite cpushare` e `--suite cpushare2`; arquivos `medicoes/2026-12-20-05-44-cpushare.json` e `-06-13-cpushare2.json`):

| Fração no processador | Geração natural |
|---|---|
| 0 (antes) | 39,1 t/s |
| 0,5 | +3,4% |
| 0,66 | +5,6% (41,3 t/s) |
| 0,8 | +5,4% |
| 1 | −9% |

- Leitura, placa e RAM ficaram iguais em todas as frações.
- Com o cache de 1.536 MiB e 0,66, o ganho foi de +8,3%, mas a placa passou do orçamento (5.877 MiB).
- **Conferido com o Pi na prova difícil em 20/12 (`agentes/resultados/2026-12-20-07-43`):** 10 de 10, geração 7–10% mais rápida até 32k de contexto e +2% acima, leitura igual, ~5,5% menos tempo de modelo no mesmo trabalho da prova do mesmo dia sem a opção. Detalhes em `agentes/README.md`.

Como funciona:
- O valor fica no campo `moeCpuShare` do `escolhido` do ajuste (`ajustes/<impressão>/qwen-35b.json`).
- O serviço e o `argsDe` (ajuste e portão) só passam a opção quando o cache de especialistas está ligado.
- O `ajustar.mjs` não varre esse valor. Ele herda o do ajuste anterior e avisa no registro.
- Para desligar, apague o campo e rode `servico.ps1 reiniciar plataforma`.

Conferido depois de ligar, pela plataforma: o llama-server sobe com `--moe-cache-cpu-share 0.66` e gerou 40–49 t/s em quatro pedidos curtos. Pedidos curtos não se comparam às medições a 8k e 24k. A placa ficou em 5.608 MiB, contando o desktop.

## Quando o hardware mudar

1. O serviço percebe a impressão digital nova ao iniciar e refaz o plano sozinho (registra `hardware-mudou`).
2. Até medir, usa a estimativa do plano.
3. `node ajustar.mjs` mede e grava o ajuste do hardware novo; `POST /_plataforma/recarregar` passa a usar.
4. Modelos maiores que antes não cabiam aparecem no `planejar.mjs` como "cabe".

## O que não foi testado

- Outro hardware: a troca de peça só foi simulada no planejador, nunca feita.
- O modo jogo com o modelo de verdade durante uma partida inteira. O gatilho e a volta têm teste com processos falsos.
- Prioridade entre clientes. A plataforma atende na ordem de chegada: uma pergunta do chat espera o pedido de fundo que estiver na frente.
