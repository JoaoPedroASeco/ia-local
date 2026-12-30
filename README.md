# IA local num PC de 8 GB de placa

Código de um conjunto de programas que rodou modelos abertos de IA num PC de mesa comum: servidor de modelo de texto, chat no navegador, busca na web, agentes de código, especialistas com documentos locais, estúdio de imagem e vídeo, curso de inglês por voz e uma tela para operar tudo.

**In English.** This repository holds the code of a set of local AI programs that ran open models on an ordinary desktop PC (Windows 11, RTX 3060 with 8 GB, 32 GB of RAM): a text-model service, a browser chat, web search, coding agents, document-backed assistants, an image and video studio, and a voice-based English course. It was built and measured in December 2026, and the environment was taken down on 30 December 2026. The code stays here as a record, with every measurement and its limits; documentation and code comments are in Portuguese.

> **O ambiente foi desmontado em 30/12/2026.** A decisão passou a ser desenvolver com modelos hospedados. O código fica como registro: ninguém mantém este repositório, e as versões, os endereços de download e os sha256 são os de dezembro de 2026. Onde um texto diz "está no ar" ou "roda", leia como o desenho do programa, e não como um serviço em funcionamento.

## Resultados que importam

Tudo medido no mesmo PC: Windows 11, Ryzen 5 7600X, 32 GB de RAM a 6000 MT/s e RTX 3060 de 8 GB. "t/s" é tokens por segundo.

| O que se mediu | Resultado | Onde está |
|---|---|---|
| Modelo escolhido: Qwen3.6-35B-A3B em Q3_K_M, com os 40 blocos de especialistas na RAM (15/12, 64k de contexto) | gera a 23–31 t/s e lê a 950–1.500 t/s, com pico de 5.794 MiB (5,8 GB) na placa inteira; com 33 blocos na RAM a placa lota | [etapa 0](docs/etapa-0-motor-e-modelo.md) |
| Acerto em 12 funções de JavaScript, 3 rodadas | 83% no 35B contra 47% no 9B; chamadas de ferramenta, 24 de 24 nos dois | [etapa 0](docs/etapa-0-motor-e-modelo.md) |
| Agentes de código em 5 tarefas difíceis, 3 rodadas cada | Pi 15 de 15 (mediana de 131 s), Qwen Code 13 de 15, OpenCode 13 de 15 | [agentes](agentes/README.md) |
| Ganho de configuração com agente de verdade | build b13361 com cache de especialistas: −12% de tempo de modelo; outro ajuste que prometia 4–5% virou empate | [plataforma](plataforma/README.md) |
| Ler 20 mil tokens de prompt | uns 13 a 18 s | [etapa 0](docs/etapa-0-motor-e-modelo.md) |
| Imagem de 1 megapixel; vídeo de 5 s em 480p | 14–17 s (Z-Image Turbo); cerca de 6 min (Wan 2.2 14B) | [estúdio](estudio/README.md) |
| Conversa por voz em inglês, com o 35B | primeira voz da resposta em 1,15 s depois que a fala chega ao servidor (mediana, voz sintética) | [chat](chat/README.md) |
| Busca de documentos por palavras, sem embeddings | documento certo entre os 3 primeiros em 25 de 25 perguntas (prova fácil) | [especialistas](especialistas/README.md) |

Lição que se repetiu: **ganho medido em cenário sintético encolhe com agente de verdade.** Por isso o repositório tem uma prova de agentes própria e um portão que só troca de versão do motor ou de modelo depois de medir.

## As partes

| Pasta | O que é | Como rodava |
|---|---|---|
| [`plataforma/`](plataforma/README.md) | O modelo de texto num endereço fixo (`127.0.0.1:8080`): carrega no primeiro pedido, troca de modelo, sai da placa quando um jogo abre, cede a placa ao Estúdio e a um Ollama de outro programa, e só troca de versão do motor com medição. | serviço `plataforma` |
| [`chat/`](chat/README.md) | Chat no navegador (`127.0.0.1:4400`): histórico, modelo por conversa, busca na web, anexos, especialistas, plano de estudos e curso de inglês por voz. | serviço `chat-local` |
| [`busca/`](busca/README.md) | Busca na web: SearXNG no Docker (`127.0.0.1:8888`), leitor de páginas que não roda nada e recusa endereços internos, serviço para os agentes (`127.0.0.1:4410`), servidor MCP e linha de comando. | contêiner `searxng-local` e serviço `busca` |
| [`especialistas/`](especialistas/README.md) | Perfis sobre o mesmo modelo, cada um com instruções e um índice de documentos locais que o modelo consulta e cita. | dentro do chat |
| [`agentes/`](agentes/README.md) | Pi, Qwen Code e OpenCode ligados ao modelo local, e a prova que mede cada um em tarefas reais. | sob demanda |
| [`caixa/`](caixa/README.md) | Caixa de areia: o agente roda num contêiner que só enxerga a pasta de trabalho e o modelo, sem internet. | sob demanda |
| [`estudio/`](estudio/README.md) | Imagem, vídeo, edição e música, com ComfyUI e FFmpeg. | aba do chat |
| [`central/`](central/README.md) | Saúde de tudo, filas, uso, gasto, operações e rotinas. | tela do chat |
| [`servicos/`](servicos/README.md) | `servico.ps1`: liga, acompanha e encerra os serviços pelo Agendador de Tarefas do Windows. | sob demanda |
| [`testes/`](testes/README.md) | Prova rápida do modelo e a rodada noturna das provas que usam a placa. | sob demanda |
| [`ui/`](ui/README.md) | Biblioteca visual do chat e do assistente pessoal. | copiada para cada app |
| `servidor.ps1` | Sobe um `llama-server` solto, sem a plataforma, para medir. | sob demanda |
| `raiz.mjs` | Diz onde fica a pasta de trabalho. | usado por todos |
| `etapas.json` | As etapas do projeto, lidas pela tela Andamento do chat. | dado |

Quem usa a placa de vídeo pede a vez à plataforma: jogo aberto, Estúdio gerando, prova dos agentes e medições são pausas com chave e prazo, e o modelo de texto volta quando todas saem.

Todos os serviços escutam só em `127.0.0.1`. O acesso de fora, quando ligado, passava pelo Tailscale (uma rede privada entre aparelhos), restrito a uma conta.

## O que é preciso para rodar

- Windows 11. Os scripts são de PowerShell 5.1 e o código usa o Agendador de Tarefas, o `nvidia-smi` e caminhos do Windows.
- Node.js 26 ou mais novo, em `C:\Program Files\nodejs`. Os programas não têm dependências do npm: usam o `node:sqlite` e o testador do próprio Node.
- Git para Windows.
- Placa NVIDIA para o modelo de texto e o Estúdio. Tudo foi medido em 8 GB; o planejador da plataforma calcula o que cabe em outra placa.
- Docker Desktop para a busca (SearXNG) e para a caixa de areia.
- Espaço em disco: 16,6 GB para o modelo de texto principal e 189 GB para os 36 arquivos de modelo do Estúdio, se baixar todos.

Os modelos, o llama.cpp, o ComfyUI, o FFmpeg e os agentes **não estão no repositório**. Cada README diz de onde vieram e como foram conferidos.

### A pasta de trabalho (`LLM_RAIZ`)

Tudo o que é pesado ou pessoal fica fora do repositório, numa pasta de trabalho: motores, modelos, índices, históricos e registros. O padrão é a pasta `llm` dentro da pasta do usuário do Windows. Para usar outra, defina a variável antes de abrir os programas:

```powershell
$env:LLM_RAIZ = 'D:\llm'                                                # só nesta janela
[Environment]::SetEnvironmentVariable('LLM_RAIZ', 'D:\llm', 'User')     # sempre, para o seu usuário
```

Nos textos, `%LLM_RAIZ%` é essa pasta. O código a lê em `raiz.mjs`. Nos resultados gravados, `%REPO%` é a raiz deste repositório.

## Como subir

O dia a dia era pelos serviços:

```powershell
powershell -ExecutionPolicy Bypass -File .\servicos\servico.ps1                       # situação de tudo
powershell -ExecutionPolicy Bypass -File .\servicos\servico.ps1 instalar plataforma   # modelo de texto, porta 8080
powershell -ExecutionPolicy Bypass -File .\servicos\servico.ps1 instalar chat-local   # chat, porta 4400
powershell -ExecutionPolicy Bypass -File .\chat\abrir.ps1                             # abre o chat no navegador
```

Antes disso, a build do llama.cpp tem de estar em `%LLM_RAIZ%\llama.cpp\` e o modelo em `%LLM_RAIZ%\models\`, nos caminhos do `plataforma/config.json` e do `plataforma/catalogo.json`.

Para medir ou experimentar sem a plataforma, `servidor.ps1` sobe um `llama-server` solto:

```powershell
powershell -ExecutionPolicy Bypass -File .\servidor.ps1 -Modelo 35b
```

Parâmetros: `-Modelo 9b|35b|27b`, `-Contexto 65536`, `-Porta 8080`, `-CpuMoe 40`, `-Ub`, `-MoeCacheMiB`, `-Raciocinio off|on|auto`, `-Build b12977` e `-Extra '--metrics'`. O servidor atende a API da OpenAI (`/v1/chat/completions`) e a da Anthropic (`/v1/messages`), e tem uma interface web em `http://127.0.0.1:8080/`. Ele sobe sem chave: prefira a plataforma, que recusa chamadas de páginas abertas no navegador.

## Testes que não precisam de placa

Usam modelos, motores e serviços de mentira, em portas sorteadas ou reservadas a teste.

```powershell
node central/rodar-testes.mjs                 # central, chat, inglês, Estúdio e plataforma, uma bateria depois da outra
node --test plataforma/teste/
node --test busca/teste/
node --test especialistas/teste/
node --test estudio/teste/
node --test testes/teste/
node --test chat/teste/interface.test.mjs chat/teste/ingles.test.mjs chat/teste/ingles-v2.test.mjs chat/teste/ingles-cenas.test.mjs
node chat/teste/testar.mjs
node chat/teste/testar-plataforma.mjs
```

Sem o que eles usam, alguns casos são pulados: quatro testes de PDF dos especialistas (leitor opcional), quatro do planejador da plataforma (arquivo do modelo) e os de edição do `node estudio/teste/servico.mjs` (FFmpeg).

Precisam de mais alguma coisa, mas não de placa: `node --test caixa/teste/` (Docker e internet) e `servicos\teste\testar.ps1` (Agendador de Tarefas do Windows; cria e apaga tarefas numa pasta própria).

O chat de demonstração, com modelo falso, abre em http://127.0.0.1:4401 com `node chat/teste/demo.mjs`.

## Documentação por tema

Este repositório tem o código e o registro técnico de cada parte. As decisões, a pesquisa e as lições estão nos outros:

| Repositório | O que tem |
|---|---|
| [ia-local-decisoes](https://github.com/JoaoPedroASeco/ia-local-decisoes) | Porta de entrada: mapa, linha do tempo, decisões, lições e o desmonte. |
| [ia-local-modelos-de-texto](https://github.com/JoaoPedroASeco/ia-local-modelos-de-texto) | Escolha, configuração e medições dos modelos de texto em 8 GB. |
| [ia-local-agentes-de-codigo](https://github.com/JoaoPedroASeco/ia-local-agentes-de-codigo) | Agentes de código com modelo local, caixa isolada e busca. |
| [ia-local-imagem-e-video](https://github.com/JoaoPedroASeco/ia-local-imagem-e-video) | Imagem, vídeo, edição e música em 8 GB. |
| [ia-local-voz-e-ingles](https://github.com/JoaoPedroASeco/ia-local-voz-e-ingles) | Conversa por voz em tempo real e o curso de inglês. |
| [ia-local-ux](https://github.com/JoaoPedroASeco/ia-local-ux) | Interface de assistentes e agentes, e a biblioteca visual. |
| [ia-local-agentes-proativos](https://github.com/JoaoPedroASeco/ia-local-agentes-proativos) | Quando um agente deve agir sozinho. |
| [ia-local-servicos-e-seguranca](https://github.com/JoaoPedroASeco/ia-local-servicos-e-seguranca) | Serviços no Windows, acesso remoto, segurança e a central. |
| [plano-de-estudos-engenharia-de-ia](https://github.com/JoaoPedroASeco/plano-de-estudos-engenharia-de-ia) | O plano de 15 semanas da tela Estudos. |
| [ia-local-assistente](https://github.com/JoaoPedroASeco/ia-local-assistente) | Código do assistente pessoal, que usava a mesma plataforma. A central e a biblioteca visual o procuram numa pasta ao lado desta. |
