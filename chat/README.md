# Chat local

Chat no navegador que conversa com um modelo aberto no próprio PC e guarda todas as conversas em disco local. Feito em 15/12/2026; desde 17/12 fala com a plataforma (`../plataforma`, porta 8080), pesquisa na web, lê anexos e tem especialistas com documentos locais. Também traz o plano de estudos e o curso de inglês por voz. O ambiente foi desmontado em 30/12/2026.

Decisões e lições: [ia-local-voz-e-ingles](https://github.com/JoaoPedroASeco/ia-local-voz-e-ingles) (curso e voz), [ia-local-ux](https://github.com/JoaoPedroASeco/ia-local-ux) (tela) e [ia-local-servicos-e-seguranca](https://github.com/JoaoPedroASeco/ia-local-servicos-e-seguranca) (acesso remoto).

## Como abrir

```powershell
powershell -ExecutionPolicy Bypass -File .\abrir.ps1
```

Abre http://127.0.0.1:4400 e sobe o servidor do chat se ele não estiver de pé. Se o chat estiver instalado como serviço (`..\servicos\servico.ps1`), quem liga e encerra é o serviço: não suba outro na 4400 à mão. Para ver a tela sem modelo nenhum, `node teste/demo.mjs` abre um chat com modelo falso em http://127.0.0.1:4401.

O modelo é servido pela plataforma, outro serviço. Não há mais "ligar o modelo": ele carrega sozinho na primeira mensagem (20 a 40 segundos), sai da placa depois de 30 minutos sem uso, sai na hora quando um jogo abre e volta um minuto depois de o jogo fechar. A tela mostra o motivo quando ele está pausado. Em **Andamento** dá para carregar um modelo antes da hora ou tirá-lo da placa.

## O que tem

- Respostas em tempo real, com Markdown, tabelas e blocos de código com botão Copiar.
- Chave **Raciocínio**: o modelo pensa antes de responder (fica guardado e recolhido acima da resposta). Acerta mais em coisas difíceis e demora bem mais.
- Parar no meio (botão ou Esc): o que já veio é guardado, marcado como "interrompida".
- Gerar de novo a última resposta, copiar qualquer mensagem.
- Histórico: lista por Hoje / Ontem / 7 dias / 30 dias, fixar no topo, renomear, exportar em Markdown (menu ⋯ da lista, tocar e segurar no celular, ou tocar no título da conversa).
- Busca no texto de todas as conversas, sem diferença de acento e por começo de palavra ("orcam" acha "orçamento").
- Lixeira (Mais › Lixeira): apagar manda para lá, com "Desfazer" no aviso; só a lixeira apaga de vez.
- Instruções por conversa (ícone ao lado do título; no celular, na folha do título): valem para todas as respostas daquela conversa.
- **Modelo por conversa** (seletor no alto; no celular, na folha do título): 35B, o padrão, ou 9B, que gera mais rápido e erra mais. A plataforma troca o modelo na placa quando a conversa pede outro.
- **Web** (chave ao lado de Raciocínio; no celular, no botão + da caixa): o modelo pode pesquisar no SearXNG deste PC e ler páginas. A resposta mostra o que ele consultou e as fontes. Só lê página que veio de um resultado de busca, de um link escrito pelo usuário ou de uma página já lida: uma página maliciosa não consegue fazê-lo montar um endereço com dados da conversa.
- **Anexos** (clipe, ou soltando o arquivo na caixa): até 8 arquivos de texto por mensagem (código, notas, CSV, registros), 600 KB cada e 150 mil caracteres no total. Imagem e PDF ainda não entram por aqui (o PDF entra como documento de um especialista).
- **Especialistas** (seletor no alto): Geral, Código e DevOps, Perguntas pessoais e Produção musical. Cada um é o mesmo modelo com outras instruções e uma coleção de documentos deste PC, que ele consulta por palavras e cita como fonte. Os documentos se gerenciam em Andamento (adicionar, reindexar, tirar) ou soltando arquivos em `%LLM_RAIZ%\especialistas\docs\<especialista>\`. Detalhes em `../especialistas/README.md`.
- **Andamento**: modelo, placa de vídeo, Ollama (reserva do assistente pessoal), busca na web, jogo aberto, os especialistas e seus documentos, o motor (build em uso e o resultado do ciclo de melhoria, com promover e desfazer), a prova dos agentes ao vivo, as etapas (`../etapas.json`) e a prova rápida da etapa 0.
- **Central** (`#/central`, desde 18/12): o que está no ar, o que está na fila, uso do modelo, gasto com IA paga, limites, operações com registro e rotinas automáticas de tudo o que roda no PC, inclusive o assistente pessoal. Leia `../central/README.md`.
- Funciona no tema claro e escuro (segue o Windows) e em tela de celular.

## Tela e navegação (20/12/2026)

O chat e o assistente pessoal usam a mesma biblioteca visual (`../ui/`, leia o README de lá) e a mesma barra de navegação: **Chat**, **Assistente**, **Estúdio**, **Aprender** (Estudos e Inglês) e **Mais** (Central, Andamento, Lixeira). No celular ela fica embaixo; a partir de 900 px vira um trilho à esquerda. O desenho segue o iPhone e o Mac:

- **Celular:** a aba Chat abre a lista de conversas em tela cheia (como o Mensagens), com deslizar para a esquerda (Fixar e Lixeira) e tocar e segurar (menu). Dentro de uma conversa, a barra de abas some; volta-se pela seta. O título abre a folha da conversa (especialista, modelo, instruções, renomear, fixar, exportar, lixeira); o + da caixa abre anexar, Raciocínio e Web.
- **Páginas** (Estúdio, Aprender, Mais e as telas de dentro): título grande, que passa para a barra do topo ao rolar, e seta para a tela de cima.
- **Computador:** trilho, lista de conversas e a conversa, com os seletores no topo.
- **Teclado do celular:** a tela encolhe para a parte que o teclado deixa livre e a barra de abas some enquanto se digita (vem do `ui.js`).
- Rotas: `#/conversas`, `#/c/<id>`, `#/estudio`, `#/aprender`, `#/estudos`, `#/ingles`, `#/mais`, `#/central`, `#/andamento`, `#/lixeira`. `#/` abre uma conversa nova (no celular, a lista).
- Arquivos: `web/index.html`, `web/estilo.css`, `web/app.js`, `web/hubs.js` (telas Aprender e Mais) e `web/ui/` (cópia da biblioteca; não editar aqui).

## Estudos

A tela **Estudos** (`#/estudos`) é um plano diário de engenharia de IA: 15 semanas, 5 aulas por semana, cerca de 45 minutos cada, em cinco módulos (fundamentos e RAG; APIs em produção; agentes e MCP; operação, segurança e produto; carreira). Cada aula tem objetivo, conceitos, uma prática contra o modelo local, uma entrega para o portfólio, perguntas de conferência e um **caso real** tirado deste repositório. O plano em texto está em [plano-de-estudos-engenharia-de-ia](https://github.com/JoaoPedroASeco/plano-de-estudos-engenharia-de-ia).

- **Tutor:** o botão "Estudar com o tutor" cria uma conversa comum do chat com o roteiro da aula como instrução; o modelo local conduz. A primeira mensagem já fica escrita no campo, e a pessoa envia. Uma aula inteira conduzida pelo 35B não foi testada; o teste usa o modelo falso.
- **Progresso:** aulas feitas, anotações e a conversa de cada aula ficam em `%LLM_RAIZ%\chat\chat-estudos.json` (rotas `GET` e `PUT /api/estudos`, `estudos.mjs`) e, como cópia, no navegador. Um chat aberto antes desta versão não tem a rota: aí vale só a cópia do navegador, que sobe sozinha para o servidor depois do reinício.
- **Plano:** `web/estudos-plano.js` (cabeçalho e o ambiente que o tutor recebe) e `web/estudos-m1.js` a `m5.js` (as 75 aulas). A tela é `web/estudos.js`. Para mudar uma aula, edite o arquivo do módulo; o teste do chat confere que continuam 15 semanas de 5 aulas com tudo preenchido.
- Os nomes de campo de API não estão nas aulas, de propósito: elas mandam conferir na documentação da versão instalada.

## Inglês

A tela **Inglês** (`#/ingles`) é um curso de conversa por voz: 5 estágios, 15 unidades e 60 missões (primeiros passos, trabalho em inglês, entrevistas, vida no exterior e fluência profissional). Cada missão é uma cena: o modelo local faz um papel (colega, recrutadora, senhorio, médico) e pergunta; o aluno responde falando.

### Versão 2 (20/12/2026): o servidor

O desenho está em `INGLES-V2.md`. O servidor está dividido assim:

- `ingles-trilha.mjs`: aquecimento e as 12 semanas, os três níveis de cada cena, o que abre e a próxima passada;
- `ingles-baralho.mjs`: o baralho dos próprios erros (caixas 0 a 6) e a comparação da fala;
- `ingles-progresso.mjs`: o formato v2 (migra a v1 sozinho), a meta, a sequência com congelamentos, os pontos, os alvos da semana e as métricas;
- `ingles-modelo.mjs`: tudo o que vai para o modelo, em inglês (parceiro por nível, Sam, entrevistador, correção com `perdido`, dica, "como se diz", memória e prova) e a leitura do que volta;
- `ingles-cenas.mjs`: o conteúdo (expressões, segredo e o outro interlocutor de cada cena, Sam, entrevistadores, perguntas e prova). Se faltar uma entrada, vale a reserva de `ingles.mjs`;
- `ingles.mjs`: as sessões e as rotas.

Testes: `node --test teste/ingles-v2.test.mjs` (38: regras puras e rotas, com modelo e voz falsos) e 4 dos 11 casos do inglês em `teste/testar.mjs` (o curso, níveis fechados, uma passada inteira com baralho, e conversa livre, histórias, ajustes e prova). Com o modelo de verdade, pela plataforma: `node teste/real-ingles-v2.mjs` (16 pedidos curtos, cliente `teste-ingles`).

### Bate-papo por voz (19/12/2026)

O padrão é o **bate-papo em mãos livres**: o microfone fica aberto, a página percebe sozinha quando o aluno para de falar (pausa de 1,3 s no A2 a 0,85 s no C1, ajustável), e o parceiro responde com voz neural, frase por frase, enquanto o resto da resposta ainda está sendo escrito. Não há botão para apertar. Também dá para apertar para falar (chave "Mãos livres" desligada) ou escrever.

Uma fala, toda processada no PC, sem serviço pago:

1. **Achar a fala, na página** (`web/ingles-escuta.js`, `web/ingles-captura.js`): um AudioWorklet passa o microfone para 16 kHz; um detector por energia, que acompanha o ruído de fundo dos últimos 3 s, marca começo e fim da fala. O microfone abre com cancelamento de eco, então o alto-falante não costuma disparar o detector.
2. **Ouvir e responder** (`POST /api/ingles/conversar?sessao=...&voz=...`, áudio PCM de 16 bits no corpo; a resposta é um fluxo SSE): o Silero confere se havia fala de verdade (tosse e porta param aqui), o **Parakeet TDT 0.6B v2** transcreve, o 35B responde no papel da cena em até 30 palavras e o **Kokoro 82M** fala cada frase assim que ela fica pronta. Eventos: `ouvi`, `texto`, `audio`, `resposta`, `fim`, ou `nada`/`erro`.
3. **Corrigir** (`POST /api/ingles/corrigir`): como antes, o mesmo modelo devolve a correção em JSON, conferida pelo código. Ela fica numa fila por conversa e **cede a vez**: se o aluno fala enquanto ela é calculada, ela é interrompida e refeita depois (a resposta é 202 `{adiado: true}`). A página mostra "Corrigindo…" embaixo da fala e a correção chega sem interromper a conversa. Concluir a missão espera as correções que faltam (até 90 s).

Uma fala nova corta a resposta anterior que ainda estava sendo gerada. Com a opção "Deixar eu interromper o parceiro" (desligada por padrão; pede fone de ouvido), falar por cima cala o parceiro.

**A pronúncia** (`voz-fonemas.mjs`): o sherpa-onnx 2.x não usa mais o espeak e pula, em silêncio, toda palavra fora do dicionário ("that's", "weekends", "payments", números, siglas). E, com dois dicionários, o último vence: o britânico tomava o lugar do americano. Por isso a pronúncia é montada no código e entregue ao modelo em fonemas: dicionário extra (`voz-lexico.txt`, nomes brasileiros e termos de dev) e americano primeiro; plural, passado, gerúndio, comparativo e -ly derivados da palavra base; números por extenso (`numerosPorExtenso` em `voz.mjs`: anos, horas, dinheiro, porcentagem, ordinais); siglas soletradas (API, AWS); compostas divididas (GitHub, DevOps); "a", "an" e "the" na forma fraca; o britânico só no fim. Palavra sem jeito é pulada e contada (`desconhecidas` na resposta do processo).

**Motor:** `voz.mjs` abre `voz-processo.mjs` como processo filho (os modelos carregam no primeiro uso, ~2 s, e saem depois de 10 min parados; o servidor começa a carregar ao abrir a missão). Biblioteca sherpa-onnx-node 2.0.4 e modelos em `%LLM_RAIZ%\voz\`, instalados por `node instalar-voz.mjs` (sha256 conferido; `--todos` traz também os modelos de comparação). Sem os modelos, a página volta ao modo antigo (Whisper e voz do Windows). `VOZ_OUVIR` troca o reconhecedor (`parakeet-0.6b`, `parakeet-110m`, `moonshine-base`); `VOZ_FALAR=kokoro-int8` troca a voz.

**Medido em 19/12/2026** (`teste/voz-real.mjs`, resultado em `teste/resultados/voz-real-2026-12-19-15-45.json`): 10 frases com erros típicos de brasileiro, geradas pelo Kokoro em três vozes, limpas e com ruído de fundo, no Ryzen 5 7600X.

| Reconhecedor | Tempo por frase (mediana / máx.) | Erro de palavras, limpo / com ruído | Erros do aluno mantidos | RAM |
|---|---|---|---|---|
| **Parakeet TDT 0.6B v2 int8** (padrão) | 154 / 246 ms | 1,6% / 3,4% | 28 de 28 | 773 MiB |
| Parakeet TDT 110M int8 | 53 / 82 ms | 1,6% / 3,4% | 28 de 28 | 257 MiB |
| Moonshine base | 62 / 88 ms | 1,4% / 3,2% | 28 de 28 | 254 MiB |
| Whisper base.en (FFmpeg) | 859 / 1.042 ms | 0,7% / 4,2% | 27 de 28 | — |
| Whisper small.en (FFmpeg) | 2.106 / 2.389 ms | 0,7% / 2,0% | 28 de 28 | — |

Com voz sintética limpa os cinco empatam no acerto; o que separa é o tempo. O Parakeet 0.6B ficou como padrão porque tem 6,05% de erro médio em fala real no Open ASR Leaderboard (artigo arXiv 2510.06961, entre os cinco primeiros na época; o número dos dois menores no mesmo placar não foi conferido), e 154 ms já some perto do resto do caminho. **Falta o teste com voz humana e sotaque de verdade**: é ele que decidiria entre os três.

Voz: Kokoro fp32 carrega em 1,8 s e gera 4,5 s de fala em 1,4 s (3,2× mais rápido que o tempo real; primeiro pedaço em 0,4 s; 816 MiB). O int8 é **mais lento** neste processador (3,8 s, 1,2×) e fica só como opção.

De ponta a ponta com o **35B de verdade pela plataforma** (`teste/voz-conversa-real.mjs`, 19/12, uma rodada, missão `e1u1m1`, seis falas de aluno em voz sintética, resultado em `teste/resultados/voz-conversa-real-2026-12-19-20-03.json`). Medianas sem a primeira fala:

| Depois que a fala chega ao servidor | Tempo |
|---|---|
| reconhecimento (Parakeet) | 0,21 s |
| primeiro texto do 35B | 0,57 s |
| **primeira voz do parceiro** | **1,15 s** |
| resposta inteira (15 palavras) | 1,02 s |
| correção (em paralelo, aparece embaixo da fala) | 5,3 s |

Somando a pausa que marca o fim da fala na página (0,85–1,3 s), o aluno ouve o parceiro **uns 2 a 2,5 s depois de parar de falar**. A primeira fala do dia leva ~20 s: é a carga do 35B na placa (a plataforma o descarrega depois de 30 min parado). As correções acharam 2, 2, 1 e 2 erros nas quatro frases com erros plantados ("I have 30 years... since 6 years", "company of payments", "In the weekends", "the people is... more better") e nenhum nas duas frases certas. O parceiro às vezes repete o tipo de pergunta ("are you happy with your job here so far?").

### Como era antes (e continua de reserva)

1. **Ouvir** (`POST /api/ingles/ouvir`): o áudio do microfone vira texto com o Whisper só de inglês, no processador, pelo FFmpeg (ou com o Parakeet, com `?formato=pcm16`). É o que a opção "Conferir antes de enviar" usa.
2. **Responder** (`POST /api/ingles/responder`): o modelo responde no papel da cena, curto e sempre com uma pergunta. Sem os modelos de voz, o navegador lê em voz alta com a voz em inglês do Windows.
3. **Corrigir**, como acima.

A resposta vem antes da correção de propósito: a conversa segue enquanto a correção é calculada.

**Pontuação da versão 1** (a versão 2 trocou estrelas por níveis; ver `INGLES-V2.md`). O servidor calcula, a página só mostra:

- cada fala vale 10 pontos, mais 1 a cada 3 palavras (até 15), mais 5 se saiu sem erro, mais 5 por objetivo cumprido;
- cada missão tem três objetivos e um mínimo de falas. Uma estrela por chegar ao fim, duas com dois objetivos, três com os três e respostas desenvolvidas;
- concluir rende 30 pontos mais 20 por estrela; repetir rende 10 mais o que melhorar em estrelas;
- a meta do dia é de 60 pontos, e a sequência conta os dias seguidos em que ela foi batida;
- a quarta missão de cada unidade é o **desafio**: com duas estrelas, abre a unidade seguinte. Os desafios ficam sempre abertos, para quem já sabe pular etapas.

**Medido em 18/12/2026**, frase de 6 a 8 segundos:

| Passo | Tempo | Com o quê |
|---|---|---|
| Transcrever | 2,1–2,5 s (modo preciso) ou 0,9–1,0 s (modo rápido) | `ggml-small.en` e `ggml-base.en`, no processador. O `large-v3-turbo` levava 7–9 s no processador e 1,5 s na placa |
| Responder | 1,2–2,4 s inteira; o primeiro pedaço em 0,1 a 1,3 s (a primeira chamada depois de ligar o modelo levou 4,4 s) | Qwen 35B, `servidor.ps1` padrão |
| Corrigir | 2,9–8,5 s (mediana de 7,4 s) | o mesmo modelo, com saída presa ao esquema JSON |

Nas seis falas de teste, o parceiro ficou no papel e terminou com pergunta em todas; a correção veio em JSON válido em todas, achou os erros típicos de quem fala português ("I have 30 years", "since 6 years", "actually", "pretend", "fix until tomorrow") e não apontou erro nas duas frases certas. É uma amostra pequena, com fala de voz sintética: **nenhuma conversa foi feita com voz humana e sotaque de verdade**.

- Arquivos: `ingles-curso.mjs` (as 60 missões), `ingles.mjs` (regras, instruções ao modelo, transcrição e rotas), `voz.mjs` e `voz-processo.mjs` (motor de voz), `voz-fonemas.mjs` e `voz-lexico.txt` (pronúncia), `instalar-voz.mjs`, `web/ingles.js` (a tela), `web/ingles-escuta.js` (detector de fala e tocador) e `web/ingles-captura.js` (AudioWorklet). Progresso em `%LLM_RAIZ%\chat\chat-ingles.json`; a conversa de uma missão fica só na memória.
- Modelos de voz: Parakeet, Kokoro e Silero em `%LLM_RAIZ%\voz\modelos\` (dos lançamentos oficiais do `k2-fsa/sherpa-onnx`, sha256 conferido); os Whisper de reserva em `%LLM_RAIZ%\estudio\ferramentas\whisper\` (`ggerganov/whisper.cpp`).
- Testes: `node --test teste/ingles.test.mjs` (18: patente, formato, leitura da correção, frases, números, pronúncia, detector de fala) e 11 casos em `teste/testar.mjs` (5 do bate-papo, com um processo de voz falso em `teste/voz-falsa.mjs`). Com os modelos de verdade: `node teste/voz-real.mjs` (mede os reconhecedores e as vozes) e `node teste/voz-conversa-real.mjs` (conversa de ponta a ponta com a plataforma; precisa da placa livre).
- A pronúncia não é avaliada: o que aparece é o que o reconhecimento entendeu. Quando ele entende outra palavra, isso já é um sinal.

## Onde ficam os dados

`%LLM_RAIZ%\chat\chat.db` (SQLite, versão 2 desde 17/12: modelo e especialista por conversa; fontes, passos e anexos por mensagem). O chat fala com `127.0.0.1:8080` (modelo), `127.0.0.1:11434` (para mostrar o Ollama) e `127.0.0.1:8888` (SearXNG). Só a chave Web faz algo sair do PC: os termos da busca vão aos buscadores pelo SearXNG, e as páginas lidas são baixadas por ele.

## Segurança

- Escuta só em `127.0.0.1`. Não é acessível de outra máquina.
- Recusa pedidos com outro nome de host (protege contra DNS rebinding) e escrita vinda de outro site aberto no navegador (Origin e tipo do corpo conferidos).
- A página não carrega nada de fora (Content-Security-Policy), não mostra HTML cru vindo do modelo e só deixa links http, https e mailto.
- O texto que vem da web ou de um documento chega ao modelo cercado por marcas e com o aviso de que é dado, não instrução. As ferramentas do modelo no chat são só três (buscar, ler página, consultar documentos): nenhuma roda comando nem escreve em disco.
- O leitor de páginas recusa endereços do próprio PC, da rede local e da rede Tailscale (ver `../busca/README.md`).

## Limites conhecidos

- O modelo atende um pedido por vez. Com a prova dos agentes rodando, a mensagem espera na fila e atrasa a prova (a tela avisa).
- Contexto de 64k tokens: numa conversa muito longa, as mensagens mais antigas ficam de fora da resposta (a tela avisa quantas).
- O que o modelo leu na web ou nos documentos vale para aquela resposta; nas seguintes ele vê só o que escreveu (as fontes continuam na tela).
- Trocar de modelo no meio do dia custa a carga do outro (20 a 40 s) a cada troca: cabe um modelo por vez na placa.
- Sem imagem e sem PDF como anexo de mensagem.

## Para desenvolver

- `node --test teste/interface.test.mjs`: confere a tela sem navegador (todo id que o JS procura existe no HTML, ordem de carga, cópia da biblioteca igual à fonte, abas levam a rotas conhecidas). Com `CHAT_WEB_DIR=../web-copia`, confere a cópia de teste.
- Para mexer na tela sem mudar a que está em uso: `node teste/demo.mjs` (API de teste, porta 4401) e `node teste/servir-copia.mjs` (porta 4403), que serve uma cópia de `web/` em `web-copia/`, fora do git. Só no fim copie para `web/`, que o chat serve ao vivo do disco.
- `node teste/testar.mjs`: 50 testes (três da central, com peças de mentira e sem operar nada) contra um modelo falso solto, com busca de mentira e índice temporário (não usa a placa, a internet nem o histórico de verdade).
- `node teste/testar-plataforma.mjs`: 7 testes do chat falando com a plataforma de verdade, que sobe modelos falsos (carga sozinha, modelo por conversa, modo jogo, pausa do Estúdio).
- `node teste/real-busca-docs.mjs`: prova de ponta a ponta com o modelo de verdade, numa instância separada do chat. Em 19/12 passou nos dois casos: busca na web com fonte (7 de 7 conferências) e consulta a um documento (9 de 9). Resultado em `teste/resultados/`.
- `node teste/demo.mjs`: chat de teste em http://127.0.0.1:4401, com a plataforma e modelos falsos. Palavras na mensagem mudam o falso: "longo", "falha", "pesquise" (com a chave Web) e "documentos" (com um especialista que tenha arquivos).
- Arquivos: `servidor.mjs` (rotas e respostas em tempo real, com as voltas de ferramenta), `db.mjs` (histórico e busca), `provedores.mjs` (conversa com a plataforma ou com um llama-server solto; é aqui que entra uma API externa depois), `ferramentas.mjs` (junta a busca na web e os documentos dos especialistas), `andamento.mjs` (tela de andamento, só leitura), `web/` (HTML, CSS e JS puros, sem build). `web/vendor/marked.umd.js` é o marked 18.0.11 (MIT, licença ao lado).

## Assistente pessoal pela ponte (19/12/2026)

O assistente pessoal ([ia-local-assistente](https://github.com/JoaoPedroASeco/ia-local-assistente), http://127.0.0.1:4300) abre também em `/assistente/` deste chat (aba **Assistente** da barra de navegação; de lá, a aba **Chat** volta). Assim ele chega ao celular pelo mesmo endereço do Tailscale e com a mesma trava de conta. Nada de porta nova nem mudança no Tailscale. Código em `assistente.mjs`:

- quem chega de fora já passou pelo `remoto.mjs`; a API dele (`/assistente/api/...`) é tratada como API do chat;
- escrita só com a origem da própria página (de fora, a origem remota); o recusado nem chega ao assistente;
- o assistente recebe o pedido como se viesse dele mesmo (`Host` e `Origin` de 127.0.0.1:4300) e sem os cabeçalhos do Tailscale;
- assistente fora do ar: 502 com aviso, e o chat continua;
- `CHAT_ASSISTENTE=off` desliga a ponte (a demonstração e os testes reais sobem assim).

As telas do assistente usam endereços relativos para funcionar nos dois lugares. O service worker dele não registrou no navegador embutido usado nos testes (o mesmo erro acontece abrindo o assistente direto).

## Acesso remoto pelo Tailscale (só uma conta)

O chat continua escutando só em 127.0.0.1. Para abrir de outro aparelho, quem publica é o Tailscale
do PC (`tailscale serve --bg 4400`), dentro de uma rede privada, e o chat confere a conta de quem
chega (`remoto.mjs`).

- Liga com `%LLM_RAIZ%\chat\remoto.json`: `{ "host": "nome-do-pc.tailxxxx.ts.net", "login": "conta" }`.
  O arquivo fica fora do git. Sem ele, só 127.0.0.1/localhost, como antes.
- O arquivo é relido a cada pedido de fora: **apagar o arquivo desliga o acesso remoto na hora**, sem
  reiniciar o chat. Para tirar também do Tailscale: `tailscale serve reset`.
- Entra só quem chega com o cabeçalho `Tailscale-User-Login` igual à conta do arquivo. O Serve apaga
  esse cabeçalho se o cliente tentar mandá-lo. Aparelho com etiqueta, Funnel e conta de outra pessoa
  são recusados.
- Escrita de fora exige a origem `https://<host>`; a API não atende pedido vindo de outro site.
- Registro em `%LLM_RAIZ%\chat\remoto-acessos.log`: recusas, escritas e aberturas da página.
- Testes: quatro casos em `teste/testar.mjs`, que fazem o papel do Serve.
