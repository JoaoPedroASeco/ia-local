# Caixa de areia dos agentes de código

Um contêiner Docker em que o Pi, o Qwen Code ou o OpenCode trabalham sozinhos numa pasta. Nenhum dos três isola o disco no Windows, e o Pi não pede permissão para nada: aqui o agente só enxerga a pasta de trabalho, não tem internet e não alcança o Windows, a não ser o modelo local e o serviço de busca, por um porteiro. Feito e medido em 17/12/2026, em Windows 11 com Docker Desktop 29.10.1 e WSL 2. O raciocínio e a comparação com outras saídas estão em [ia-local-agentes-de-codigo](https://github.com/JoaoPedroASeco/ia-local-agentes-de-codigo).

## Desenho

Cada execução cria três coisas com nome único (`caixa-<id>...`) e as remove no fim:

| Peça | Onde fica | O que faz |
|---|---|---|
| Rede `caixa-<id>` | Docker, `--internal`, gateway `isolated` | Sem rota para fora: nem internet, nem Windows, nem a máquina do Docker. |
| Porteiro `caixa-<id>-porteiro` | Na rede interna e na rede comum (`bridge`) | `porteiro.mjs`. Só repassa `porteiro:8080` → modelo do Windows e `porteiro:4410` → busca do Windows. |
| Agente `caixa-<id>-agente` | Só na rede interna | O agente, com a pasta em `/trabalho`. |

O porteiro:
- chama `host.docker.internal:<porta>` com o `Host` reescrito para `127.0.0.1:<porta>`, que é o que o serviço do modelo exige;
- acrescenta a chave do modelo, se houver, lida de um arquivo que só ele monta. O agente não vê a chave;
- tira o que o cliente mandar de `Authorization`, `Origin`, `Cookie` e `X-Forwarded-*`;
- só aceita o que está na lista de cada destino (em `porteiro.mjs`):
  - modelo: `GET /health`, `GET /v1/models` e `POST` em `/v1/chat/completions`, `/v1/completions`, `/v1/embeddings`, `/v1/responses`, `/v1/messages` e `/v1/messages/count_tokens`;
  - busca: `GET /saude`, `POST /buscar` e `POST /ler`;
- recusa o resto com 403, sem tocar no destino: `/_plataforma/*`, `/slots`, `/metrics`, `/props`, URL absoluta, `CONNECT`. O `Host` forjado não muda o destino, que vem só da configuração;
- passa o streaming (SSE) pedaço a pedaço e corta o pedido no modelo quando o cliente desiste;
- só escuta no endereço da rede interna (outro contêiner da rede comum não o usa) e não publica porta no Windows;
- anota cada pedido (método, caminho, resposta, tempo; nunca o corpo nem a chave). Ao fechar a caixa o registro vai para `%LLM_RAIZ%\caixa\registros\`.

O contêiner do agente roda com:
- usuário sem root (`agente`, uid 1000), `--cap-drop ALL`, `no-new-privileges`, o seccomp padrão do Docker;
- raiz somente leitura, com tmpfs em `/tmp` e em `/home/agente` (some ao fechar);
- limites: 4 GB de RAM sem swap, 4 CPUs, 512 processos e, se pedido, um tempo máximo (mudam em `limites`);
- do disco do Windows, só a pasta de trabalho (leitura e escrita) e a configuração do agente (só leitura);
- nenhuma variável de ambiente do Windows: entra só o que o `caixa.mjs` escreve (endereços do porteiro, fuso, git);
- sem socket do Docker, sem `--privileged`, sem porta publicada.

A configuração de cada agente sai dos modelos de `../agentes/config/` (não alterados), com o endereço `http://porteiro:8080/v1`.

## O que foi medido sobre o `host.docker.internal`

- **Um contêiner comum alcança um serviço do Windows que escuta só em 127.0.0.1.** Pelo `host.docker.internal` (192.168.65.254), a conexão chega ao serviço com origem **127.0.0.1**. Por isso o porteiro funciona sem abrir nada no Windows.
- **Isso vale para qualquer contêiner fora de rede interna** (o da busca, por exemplo): todos alcançam tudo o que escuta em 127.0.0.1 no Windows (chat, assistente, modelo), e o serviço enxerga 127.0.0.1. "Só aceito conexões do próprio PC" não separa o Windows dos contêineres.
- O endereço IPv6 do `host.docker.internal` não responde (`ENETUNREACH`); o porteiro usa o IPv4.
- Da rede interna: `host.docker.internal` não resolve, 192.168.65.254 dá `ENETUNREACH`, não há rota padrão, e nome de fora falha em 3 ms (o DNS do Docker não repassa a consulta).
- Com o gateway `isolated`, a ponte da rede não tem endereço na máquina do Docker. Sem ele, o gateway responde (recusando as portas testadas).

## O que isola (coberto por teste)

- Internet: conexão direta, DNS e HTTPS falham de dentro da caixa. O mesmo teste, feito do porteiro, conecta.
- Windows: outra porta do Windows, `host.docker.internal` direto, o IP do Windows na rede local e o endereço do porteiro na rede comum não respondem. A mesma porta, pedida de um contêiner comum, responde.
- Disco: um arquivo ao lado da pasta de trabalho não existe em lugar nenhum do contêiner.
- Outra caixa: duas ao mesmo tempo têm redes, porteiros e pastas separados.

## O que NÃO isola

- **O modelo recebe o que o agente ler.** Tudo o que está na pasta pode ir para o modelo local, e fica no cache e nos registros dele.
- **A busca é uma saída para a internet.** `POST /ler` manda o serviço de busca abrir qualquer endereço. Um texto malicioso lido pelo agente (página, arquivo, README) pode mandá-lo pôr conteúdo da pasta numa URL. Se o serviço de busca não recusasse endereços locais (o de `../busca` recusa), também daria para alcançar o chat (4400) e o assistente (4300) por ele. Sem busca: `portaBusca: null` (na prova) ou `-PortaBusca 0`.
- **A pasta de trabalho é do agente.** Ele pode apagar, reescrever e fazer commit do que quiser nela, inclusive no `.git`. Use pasta com cópia ou com git.
- **O que o agente escreve roda fora da caixa se você rodar.** Testes, scripts do `package.json`, ganchos e configuração do git (`.git/hooks`, `.git/config`) passam a ser código não confiável. Rodar `npm test` ou `git status` nessa pasta pelo Windows executa isso fora da caixa. A correção da prova hoje faz exatamente isso.
- **O porteiro alcança mais do que repassa.** Ele está na rede comum: tem internet e alcança qualquer porta de 127.0.0.1 do Windows. Só o código do `porteiro.mjs` limita os dois destinos. Um defeito nele, ou no HTTP do Node, abriria esse caminho.
- **O modelo e a busca ficam à mercê do agente.** Não há limite de pedidos nem de tokens.
- **O disco não tem cota.** O agente pode encher o disco do Windows pela pasta de trabalho.
- **É um contêiner, não uma máquina virtual separada.** O Docker Desktop monta o `C:` inteiro na máquina dele. Quem escapar do contêiner (falha do kernel ou do Docker) alcança tudo.
- **Links.** Um link criado na caixa não é seguido por programas do Windows (medido: `EACCES` no Node), mas o Git Bash segue (medido com `cat`).

## Como usar

Construir a imagem (uma vez, e de novo quando `imagem/` ou `porteiro.mjs` mudarem):

```powershell
node caixa.mjs construir     # ~1 min com internet; com o cache, menos de 1 s
node caixa.mjs pronta        # a imagem existe e bate com os arquivos de agora?
```

À mão, com o modelo ligado:

```powershell
powershell -ExecutionPolicy Bypass -File .\abrir.ps1 -Agente pi -Pasta C:\caminho\do\projeto
```

`-Agente pi|qwen|opencode|terminal` (padrão `qwen`; `terminal` abre um bash na caixa), `-Modelo 35b|9b`, `-Porta 8080`, `-PortaBusca 4410` (0 desliga), `-ChaveArquivo`, `-Automatico` (Qwen sem perguntar), `-DepsLinux`, `-Pedido "texto"` (um pedido só, sem interface).

Na prova (`../agentes/bancada.mjs --caixa`), ou em qualquer programa:

```js
import { comandoNaCaixa } from '../caixa/caixa.mjs'

const c = comandoNaCaixa('pi', { url: 'http://127.0.0.1:8080', modelo: 'qwen-local-35b', pedido, pasta, portaBusca: null })
await c.preparar()                       // rede + porteiro (~0,5 s)
try {
  const proc = spawn(c.cmd, c.args, { env: c.env, cwd: pasta, stdio: ['ignore', fd, fd] })
  // ... esperar o fim ...
} finally {
  await c.limpar()                       // derruba o agente (se ainda rodar), o porteiro e a rede (~0,65 s)
}
```

```
comandoNaCaixa(agente, { url, modelo, pedido, pasta, portaModelo, portaBusca, limites, ...extras })
  -> { cmd, args, env, preparar(), limpar(), id, caixa }
```

- `agente`: `'pi'`, `'qwen'` ou `'opencode'`.
- `url`: endereço do modelo no Windows. Só a porta é usada; outro host é recusado.
- `pedido`: sem ele, a linha é a da sessão interativa.
- `portaModelo`: padrão, a da `url` (ou 8080). `portaBusca`: padrão 4410; `null` desliga.
- `limites`: `{ memoria: '4g', cpus: 4, processos: 512, tmp: '512m', casa: '1g', minutos: 0 }`. Com `minutos`, o próprio contêiner encerra o comando que passar do tempo (saída 124), mesmo que ninguém chame o `limpar()`.
- extras: `chaveArquivo` (ou `chave`), `montagens`, `juncoes`, `git: { autocrlf }`, `registro`, `automatico`, `permitirPastaAmpla`.
- `preparar()` e `limpar()` devolvem promessas. `limpar()` pode ser chamada mais de uma vez.
- **Matar o `docker.exe` não para o contêiner.** Quem para é o `limpar()`: chame sempre, também depois de estourar o tempo.
- Para rodar outra coisa na mesma caixa (um teste, um `git status`): `criarCaixa({ pasta, ... })` e `caixa.comando(['npm', 'test'])`.

Se um programa morrer entre o `preparar()` e o `limpar()` (ou a janela do `abrir.ps1` for fechada à força), ficam o porteiro e a rede, e o agente pode continuar rodando até acabar: `node caixa.mjs listar` mostra e `node caixa.mjs faxina` remove tudo (derruba também caixas em uso).

## Pasta do Windows dentro do contêiner

- **Dono e permissão:** os arquivos do Windows aparecem como do root, com permissão 777. O git recusaria o repositório; a imagem tem `safe.directory = *`.
- **Bit de execução:** `core.filemode=false` vai por variável de ambiente e vale por cima do repositório.
- **Fim de linha:** `core.autocrlf` dentro da caixa é o que o git do Windows usa naquela pasta (lido na chamada). Nas cópias da prova é `false`. Numa pasta comum costuma ser `true` (padrão do Git for Windows): sem espelhar, toda a árvore apareceria modificada. `git: { autocrlf: 'false' }` força.
- **Identidade:** vale a do repositório. Sem ela, o commit sai como "Agente na caixa". A configuração global do Windows não entra.
- **Junção:** aparece como link para `/mnt/host/c/...`, que não existe no contêiner. A caixa monta o alvo da junção `node_modules` nesse lugar, só para leitura. Outras junções ficam quebradas, salvo `juncoes: ['nome']` ou `montagens`.
- **Junção e `.gitignore`:** como link, a junção não casa com `node_modules/` do `.gitignore`. A caixa manda o git ignorar o nome, senão um `git add -A` levaria o link para o commit.
- **Fuso:** o do Windows vai em `TZ`.

### `node_modules` vindo do Windows

Medido com a cópia de trabalho da prova (código do assistente pessoal na marca `base-da-bancada`, 146 testes):

| Onde | `npm test` | `tsc --noEmit` |
|---|---|---|
| Windows | 4,4 s, 146 de 146 | 0,3 s |
| Caixa, bibliotecas do Windows pela junção | 21 a 25 s, 144 de 146 | **falha**: falta `@typescript/typescript-linux-x64` |
| Caixa, bibliotecas para Linux num volume | 4,2 a 4,7 s, 144 de 146 | 0,9 s |

- **Binário nativo:** as dependências do assistente têm dois, o `tsc` do TypeScript 7 e o `sharp`. Com as bibliotecas do Windows, nenhum dos dois roda na caixa. Os testes rodam porque não usam nenhum.
- **Lentidão:** ler 9.770 arquivos de bibliotecas pela pasta do Windows custa cinco vezes o tempo.
- **Dois testes do assistente falham no Linux com qualquer biblioteca** (`backup.test.ts` e `saude.test.ts`, os da "segunda pasta que falha"): o código espera o erro que o Windows dá para um arquivo no lugar de uma pasta, e o Linux dá `ENOTDIR`. Dentro da caixa o agente vê dois testes falhando antes de mexer em qualquer coisa.

Bibliotecas para Linux:

```js
import { caminhoDaJuncao, comandoNaCaixa, dependenciasLinux } from '../caixa/caixa.mjs'

const d = await dependenciasLinux({ pasta })   // npm ci num volume; 26 s e 812 MB no assistente; depois, 0,4 s
comandoNaCaixa(agente, { /* ... */ pasta,
  montagens: [{ volume: d.volume, subcaminho: d.subcaminho, destino: caminhoDaJuncao(BASE.deps) }] })
// projeto sem junção: destino '/trabalho/node_modules' (se a pasta não tiver node_modules, o Docker cria um vazio nela)
```

`dependenciasLinux` é o único ponto desta pasta, além da construção da imagem, que usa a internet: um contêiner à parte, sem root, só com o `package.json` e o `package-lock.json` montados. Pela linha de comando: `node caixa.mjs deps --pasta C:\x`, ou `-DepsLinux` no `abrir.ps1`. Os volumes ficam (`node caixa.mjs listar`); `node caixa.mjs faxina --deps` apaga.

## Números (17/12/2026)

| O quê | Medida |
|---|---|
| Imagem `llm-caixa:latest` | 1,54 GB (`docker images`) |
| Construir do zero | 60 s (21 s são o `npm ci` dos agentes) |
| Construir com cache | 0,8 s |
| `preparar()` | mediana 479 ms (462 a 547, 10 vezes) |
| Um comando qualquer na caixa (`true`) | mediana 459 ms |
| `limpar()` | mediana 650 ms (623 a 725) |
| Agente de verdade contra o modelo de mentira, do início ao fim | Pi 1,3 s; OpenCode 1,8 s; Qwen Code 2,1 s |
| Todos os testes | 33, em cerca de 1 min |

A caixa acrescenta ~1,6 s a cada execução de agente (abrir, subir o contêiner, fechar).

## Imagem

- Base: `node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389` (Debian 13, o mesmo Node do Windows).
- Pacotes: git 2.47.3, ripgrep 14.1.1, fd 10.2.0, ca-certificates, patch, less, procps, tzdata. As versões dos pacotes do Debian não estão fixadas.
- Agentes: Pi 1.10.0, Qwen Code 0.30.0 e OpenCode 2.5.1, por `npm ci` com uma cópia do `package-lock.json` de `%LLM_RAIZ%\harness` (mesmas versões, integridade conferida). A construção falha se algum não responder na versão esperada.
- O OpenCode instalou limpo no Linux. Ele traz quatro binários de ~270 MB; a imagem guarda um.
- O `/tmp` da caixa permite execução: o OpenCode extrai uma biblioteca lá e a carrega.
- Nenhum segredo na imagem. O rótulo `llm-caixa.assinatura` guarda o resumo dos arquivos; `imagemPronta()` compara.

## Testes

```powershell
node --test teste/
```

- `teste/caixa.test.mjs` (25): Docker de verdade. Modelo, busca e "janela" são serviços de mentira em 127.0.0.1, em porta que o sistema escolhe. Precisa do Docker aberto e de internet (constrói a imagem na primeira vez, e um teste confere, do porteiro, que a internet existe).
- `teste/porteiro.test.mjs` (8): o porteiro sozinho, sem Docker.
- O estado dos testes vai para uma pasta temporária, não para `%LLM_RAIZ%\caixa`. O último teste confere que não sobrou contêiner, rede nem pasta.

Os três agentes de verdade rodam na caixa contra o modelo de mentira e terminam com código 0, em dois roteiros: resposta final simples, e um pedido de ferramenta de terminal (`bash` no Pi, `run_shell_command` no Qwen Code, `shell` no OpenCode) cujo arquivo aparece na pasta do Windows.

## O que não foi testado

- **Qwen Code e OpenCode com o modelo de verdade.** Só o Pi rodou na caixa com o 35B, pela plataforma: passou em 5 de 5 na prova difícil em 19/12, uma rodada, com mediana de 253 s por tarefa (`../agentes/README.md`). Os testes desta pasta usam um modelo de mentira, que faz as mesmas conferências de `Host`, origem e chave que o serviço.
- **O serviço de busca de verdade** (4410): só um de mentira com as três rotas.
- **Sessão interativa com teclado.** A tela dos três agentes sobe na caixa (conferido com terminal alocado, sem entrada), e o `abrir.ps1` foi testado com `-Pedido`. Ninguém digitou num terminal de verdade.
- **Tarefa longa:** horas de uso, memória no limite, muitos arquivos. A tarefa mais longa levou 685 s.
- **Reinício do Docker Desktop ou do PC com uma caixa aberta.**
- **Docker mais antigo.** Usa duas redes num `docker run` só, `volume-subpath` e o gateway `isolated`. Só o último tem alternativa no código.
- **Tentativa de fuga do contêiner.** Os testes conferem a configuração e o que se alcança, não a resistência do Docker.
- **Pasta em outra unidade ou em rede** (só `C:`), e caminho com vírgula (recusado).

## Arquivos

- `caixa.mjs`: a biblioteca e a linha de comando.
- `porteiro.mjs`: o proxy (vai para dentro da imagem).
- `abrir.ps1`: uso manual.
- `imagem/`: `Dockerfile`, `entrada.sh` (copia a configuração para a pasta do usuário), `gitconfig`, `package.json` e `package-lock.json` dos agentes.
- `teste/`: os testes e os serviços de mentira (`apoio.mjs`).
- Estado fora do git: `%LLM_RAIZ%\caixa\` (`exec\<id>\` de cada execução aberta e `registros\`).
