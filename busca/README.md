# Busca na web local

Busca na internet e leitura de páginas para o chat e para os agentes de código, saindo deste PC. São três camadas:

- **SearXNG** num contêiner Docker (`searxng-local`), só em `127.0.0.1:8888`. Junta os resultados de buscadores públicos.
- **Leitor de páginas** (`leitor.mjs`): baixa uma URL pública e devolve o texto. Não roda JavaScript, não abre navegador nem shell, e recusa endereços do próprio PC, da rede local e da rede Tailscale (rede privada entre aparelhos).
- **Serviço HTTP** (`servico.mjs`) em `127.0.0.1:4410`, para os agentes. Por cima dele, um servidor MCP (`mcp.mjs`) e uma linha de comando (`cli.mjs`).

Feito em 17/12/2026. O serviço da 4410 rodava pelo Agendador do Windows desde 19/12/2026; o ambiente foi desmontado em 30/12. As decisões estão em [ia-local-agentes-de-codigo](https://github.com/JoaoPedroASeco/ia-local-agentes-de-codigo).

## Peças

| Arquivo | O que faz |
|---|---|
| `compose.yml` | O contêiner do SearXNG: imagem fixada por tag e digest (`searxng/searxng:2026.12.16-8394d4f5b`), porta `127.0.0.1:8888`, usuário sem root (uid 977), sem capacidades, `no-new-privileges`, disco só leitura, `restart: unless-stopped`. |
| `searxng/settings.modelo.yml` | Modelo versionado do `settings.yml`: busca segura moderada, sem sugestão enquanto digita, `pt-BR`, formato JSON ligado, limitador desligado, Bing e Brave ligados além dos padrões. A chave fica como `__CHAVE__`. |
| `subir.ps1` | Sobe, para e mostra a situação do contêiner. Gera o `settings.yml` a partir do modelo, com a chave sorteada. |
| `searx.mjs` | Cliente do SearXNG (`/search?format=json`). Devolve título, URL, trecho e motor; tira repetidos e URL com nome interno; diz quais buscadores não responderam. |
| `enderecos.mjs` | A tabela de endereços que o leitor nunca acessa (proteção contra SSRF). |
| `leitor.mjs` | Baixa uma página pública e devolve título, texto e links. |
| `html.mjs` | HTML (e XML) para texto parecido com Markdown, sem dependências e sem executar nada. Tira o que a página esconde de quem lê e os caracteres invisíveis. |
| `politica.mjs` | A memória de URLs de uma sessão: decide o que pode ser lido. |
| `ferramentas.mjs` | As duas ferramentas do modelo, `buscar_na_web` e `ler_pagina`, no formato `tools` da API de chat, e o executor que aplica a política. É o que o chat importa. |
| `servico.mjs` | O serviço HTTP da 4410: sessões, chave da rota `/usuario` e as proteções. |
| `mcp.mjs` | Servidor MCP por stdio com as mesmas duas ferramentas. É só cliente do serviço. |
| `cli.mjs` | Linha de comando, com saída em Markdown. Também cliente do serviço, salvo com `--direto`. |
| `teste/` | 112 testes sem rede (`*.test.mjs`), os servidores falsos (`falsos.mjs`) e a prova com a internet de verdade (`real.mjs`). |

## Quem usa e por onde

| Quem | Por onde | Sessão |
|---|---|---|
| Chat local (chave **Web** da conversa) | Importa `ferramentas.mjs` direto (`../chat/ferramentas.mjs`) e fala com o SearXNG na 8888. Não passa pela 4410. | Uma por conversa, na memória do chat (as 50 usadas por último). |
| Agentes (Pi, Qwen Code, OpenCode) | Serviço da 4410, pelo MCP (`mcp.mjs`) ou pela linha de comando (`cli.mjs`). O MCP entra na configuração dos três com `..\agentes\abrir.ps1 -Web`; sem `-Web`, e na prova dos agentes, eles ficam sem busca. | A que o cliente mandar. O MCP sorteia uma por processo; a linha de comando usa `cli`. |
| Caixa de areia (`../caixa`) | O porteiro repassa `porteiro:4410` para a 4410 do Windows. Dentro do contêiner, o endereço vem em `CAIXA_BUSCA_URL`. | A que o cliente mandar. |
| Central do chat (`../central`) | Olha `GET /saude` a cada minuto e pode reiniciar o serviço. Aparece como "Busca para os agentes"; o SearXNG aparece à parte, como "Busca na web". | Nenhuma. |

Se o serviço da 4410 cair, o chat continua buscando: ele só depende do SearXNG.

## Política de leitura

`ler_pagina` (e `POST /ler`) só abre uma URL que já apareceu, igual, na mesma sessão:

- num resultado de busca;
- num texto escrito pelo usuário, com ou sem `https://` ("leia nodejs.org/api/http.html" vale);
- na lista de links de uma página já lida.

O motivo: uma página maliciosa pode convencer o modelo a "abrir" um endereço montado com dados da conversa (`https://site-do-atacante/?segredo=...`). O modelo não consegue ler uma URL que ele mesmo montou ou alterou, e esse caminho de vazamento fecha.

A comparação usa a URL normalizada e sem o fragmento (`#...`). Maiúsculas no nome do site, porta padrão e espaços nas pontas não contam; qualquer outra diferença, sim. Cada origem tem o seu teto (1.000 URLs do usuário, 3.000 da busca, 6.000 de páginas): uma página com milhares de links não empurra para fora o resto.

O que a política **não** fecha:

- Uma página pode oferecer vários links prontos e o modelo "escolher" um deles. Vaza poucos bits por leitura.
- **O texto da busca vai para os buscadores.** O modelo pode pôr o que quiser na consulta, e ela sai do PC.
- A sessão é só um nome. Quem fala com a 4410 escolhe a sessão, inclusive a de outro cliente.
- Um agente que roda comandos fora da caixa não precisa da política: `cli.mjs --direto` (ou qualquer programa com internet) lê a URL que ele quiser. A política vale para as chamadas de ferramenta do modelo, não contra quem tem shell.

### A chave da rota `/usuario`

`POST /usuario` registra na sessão as URLs de um texto do usuário. Quem chama é o programa que recebe o pedido da pessoa, nunca o modelo. Por isso a rota exige `Authorization: Bearer <chave>`.

- A chave fica em `%LLM_RAIZ%\busca\chave-usuario.txt`, fora do git. O serviço cria o arquivo ao iniciar, se ele não existir (32 bytes sorteados), e reaproveita nos inícios seguintes.
- Se não der para criar o arquivo, a rota fica desligada e o resto funciona.
- `cli.mjs liberar` lê a chave do arquivo: só funciona neste PC, fora de contêiner.
- A chave só separa o modelo do usuário quando o modelo não lê arquivos do Windows. Um agente fora da caixa, rodando com o mesmo usuário do Windows, consegue ler o arquivo.

## Proteções do serviço (4410)

| Proteção | O que faz |
|---|---|
| Endereço | Escuta só em `127.0.0.1`. Conexão de outro endereço recebe 403. |
| `Host` | Só `127.0.0.1:4410` e `localhost:4410`. Barra DNS rebinding. |
| `Origin` | Se vier, só a do próprio serviço. Pedido de uma página aberta no navegador é recusado. |
| `Sec-Fetch-Site` | Se vier, só `same-origin` ou `none`. |
| `Content-Type` | Só `application/json` (415 no resto). Uma página da web não manda esse tipo para outro site sem a pré-verificação do navegador, e o serviço recusa a pré-verificação. |
| Corpo | Até 64 KB em `/buscar` e `/ler` e 256 KB em `/usuario` (413 acima). Precisa ser um objeto JSON. |
| Tempo | 15 s para os cabeçalhos chegarem e 30 s para o pedido inteiro. |
| Carga | No máximo 8 buscas ou leituras ao mesmo tempo (429 acima). |
| Sessões | Na memória. Somem depois de 2 h sem uso; no máximo 200 (sai a mais parada). |
| Registro | Hora, método, rota, status, tempo, o site lido e o código do erro. Nunca a consulta nem a URL inteira. |

## O que o leitor recusa

| Regra | Detalhe |
|---|---|
| Esquema | Só `http` e `https`. URL com usuário ou senha, ou com mais de 2.000 caracteres, é recusada. |
| IP disfarçado | IP escrito em decimal, octal, hexa ou abreviado (`http://2130706433/`, `0x7f.1`) é recusado, mesmo quando o destino é público. |
| IPv4 | Só endereço público. Fora: `0.0.0.0/8`, `10/8`, `100.64/10` (CGNAT, usado pelo Tailscale), `127/8`, `169.254/16`, `172.16/12`, `192.168/16`, `198.18/15`, os blocos de documentação e uso especial (`192.0.0/24`, `192.0.2/24`, `192.88.99/24`, `198.51.100/24`, `203.0.113/24`), multicast e `240/4`. |
| IPv6 | Só o bloco global `2000::/3`, menos `2001::/23` (inclui Teredo), `2001:db8::/32`, 6to4 (`2002::/16`) e `3fff::/20`. Fora também: `::`, `::1`, IPv4 mapeado ou embutido, NAT64 (`64:ff9b::/32`), `fc00::/7`, `fe80::/10`, `fec0::/10` e multicast. |
| Nomes internos | `localhost`, `local`, `internal`, `ts.net`, `lan`, `home`, `home.arpa`, `corp`, `intranet`, `localdomain`, `test`, `invalid`, `onion` (e os subdomínios), e nome sem ponto. Recusados antes de qualquer consulta de DNS. |
| DNS | Todos os endereços que o nome devolve precisam ser públicos. A conferência acontece dentro do `lookup` da conexão, que usa exatamente essa lista: não há segunda consulta entre conferir e conectar. Depois de conectar, o endereço da conexão é conferido de novo. |
| Redirecionamento | Seguido à mão, no máximo 5. Cada salto passa pelas mesmas conferências. |
| Tamanho e tempo | No máximo 2 MB baixados (contando também o que chega comprimido, contra bomba de compressão) e 15 s no total. |
| Tipo | Só HTML, texto, Markdown, JSON e XML. PDF e conteúdo binário voltam como erro. |
| Rastros | Sem cookie, sem `Referer`, User-Agent `LeitorLocal/1.0` (não se passa por navegador). |
| Verificação contra robôs | O desafio do Cloudflare (`cf-mitigated: challenge`) não é contornado: volta como erro `bloqueado`. |

O gancho `permitirEndereco` do `criarLeitor` existe só para os testes (libera o `127.0.0.1` das páginas falsas). Nenhuma variável de ambiente nem opção de linha de comando o liga.

O `searx.mjs` também tira dos resultados as URLs com nome interno: o modelo nem chega a vê-las.

## O que volta ao modelo

- Busca: resultados numerados com título, URL e trecho.
- Página: título, URL final (e a original, se houve redirecionamento), texto e até 30 links, primeiro os do texto e depois os de menu e rodapé.
- Todo conteúdo da internet vai entre duas marcas com um código sorteado a cada chamada (`<<<INICIO_CONTEUDO_DE_TERCEIROS id=...>>>`), seguidas do aviso de que instruções ali dentro não são para seguir. A página não consegue escrever uma marca de fim que valha.
- Página maior que o limite (20.000 caracteres por padrão; de 200 a 200.000) é cortada, e o texto diz isso. Página sem texto legível também avisa (pode ser uma que só aparece com JavaScript).
- Erro volta como texto curto em português. As ferramentas nunca lançam exceção.

## Rotas do serviço

Corpo e resposta sempre em JSON.

| Rota | Corpo | Resposta |
|---|---|---|
| `GET /saude` | nenhum | `{ ok, servico, porta, sessoes, searxng: { ok, ms, url, erro? } }` |
| `POST /buscar` | `{ consulta, n?, idioma?, categoria?, periodo?, sessao? }` | `{ texto, fontes, resultados, semResposta }` |
| `POST /ler` | `{ url, sessao?, maxCaracteres? }` | `{ texto, fontes, pagina }` |
| `POST /usuario` | `{ texto, sessao? }`, com a chave | `{ novas }` |

- `texto` é o que se entrega ao modelo, já com as marcas.
- `sessao`: texto de até 64 caracteres. Sem ela vale `padrao`.
- `consulta`: até 400 caracteres. `n`: de 1 a 30 (padrão 8). `idioma`: `pt-BR`, `en`, `all`... `categoria`: geral, noticias, ti, ciencia, imagens, videos, mapas, musica, arquivos ou redes sociais. `periodo`: dia, semana, mes ou ano.
- Erro: `{ erro, codigo }`, com o status do caso:
  - 400: argumento ou URL inválida;
  - 403: `url_fora_da_sessao`, `endereco_recusado`, chave errada, `Host` ou origem recusados;
  - 404 e 405: rota ou método que não existe;
  - 415: tipo de conteúdo (do pedido ou da página);
  - 429: pedidos demais ao mesmo tempo;
  - 503: SearXNG fora do ar ou mal configurado;
  - 504: tempo esgotado (15 s na página, 20 s no SearXNG);
  - 502: o resto (DNS, conexão, TLS, status do site, bloqueio).

## Como subir e parar

### SearXNG (8888)

```powershell
powershell -ExecutionPolicy Bypass -File .\subir.ps1            # sobe e espera responder (até 90 s)
powershell -ExecutionPolicy Bypass -File .\subir.ps1 situacao   # contêiner, imagem, porta, saúde, versão e motores ligados
powershell -ExecutionPolicy Bypass -File .\subir.ps1 parar      # encerra e remove o contêiner
```

- Precisa do Docker Desktop aberto.
- `subir` gera `%LLM_RAIZ%\busca\searxng\settings.yml` a partir do modelo, ou refaz se o modelo mudou. A `secret_key` é sorteada ali, nunca aparece na tela e é mantida quando o arquivo é refeito. Se o arquivo ficou mais novo que o contêiner, reinicia o contêiner (o SearXNG só lê o arquivo ao iniciar).
- Recusa subir se a porta 8888 estiver com outro programa.
- `parar` deixa a configuração e o volume de cache.
- `situacao` avisa se a porta não estiver presa em `127.0.0.1`. Ela lê `/config`, que não faz busca.
- Com `restart: unless-stopped`, o contêiner volta sozinho quando o Docker Desktop abre, a menos que tenha sido parado.
- Para mudar a configuração, edite `searxng/settings.modelo.yml` e rode `subir.ps1` de novo. Não edite o `settings.yml` gerado. Ao trocar a versão da imagem, confira as opções de novo.
- Opções: `-Estado <pasta>` (padrão `%LLM_RAIZ%\busca`) e `-EsperaSegundos 90`.

### Serviço dos agentes (4410)

Roda pelo Agendador do Windows, como a tarefa `\Locais\busca` (declarada em `../servicos/servicos.json`). Se cair, o Agendador religa em até 1 minuto.

```powershell
powershell -ExecutionPolicy Bypass -File ..\servicos\servico.ps1                  # situação de tudo
powershell -ExecutionPolicy Bypass -File ..\servicos\servico.ps1 reiniciar busca  # carrega código novo
powershell -ExecutionPolicy Bypass -File ..\servicos\servico.ps1 log busca        # últimas linhas do registro
```

- Saúde: `http://127.0.0.1:4410/saude`. Diz também se o SearXNG responde.
- Registro: `%LLM_RAIZ%\servicos\busca.log`.
- A Central do chat mostra o serviço como "Busca para os agentes" e pode reiniciá-lo.
- O serviço sobe mesmo com o SearXNG fora. Nesse caso `/buscar` responde 503 e o registro avisa.
- Para testar à mão, use outra porta: `node servico.mjs --porta 4411 [--searx http://127.0.0.1:8888]`. Na 4410 ele recusa, porque o serviço já está lá.

## Linha de comando

```powershell
node cli.mjs buscar "node.js fetch timeout" --n 8 --periodo ano
node cli.mjs ler https://nodejs.org/api/http.html --max 20000
node cli.mjs liberar "leia nodejs.org/api/http.html"
node cli.mjs saude
```

- Fala com o serviço (`BUSCA_URL`, ou `CAIXA_BUSCA_URL`; padrão `http://127.0.0.1:4410`), na sessão `cli`. `--sessao <nome>` ou `BUSCA_SESSAO` trocam.
- `ler` só abre URL que apareceu na mesma sessão: busque antes, ou rode `liberar` com a URL.
- Outras opções de `buscar`: `--categoria noticias` e `--idioma pt-BR`.
- `--json` imprime a resposta crua do serviço.
- `--direto` busca e lê no próprio processo, sem o serviço e sem memória de sessão. A URL do `ler` conta como digitada pelo usuário; os endereços internos continuam recusados.
- Sai com 0 quando deu certo e 1 quando não.

## Servidor MCP

```powershell
node <pasta deste repositório>\busca\mcp.mjs
```

- Quem registra nos agentes é o `..\agentes\agentes.mjs` (`instalarConfig({ web: true })`, chamado por `abrir.ps1 -Web`), com o nome `busca-local` e `BUSCA_URL=http://127.0.0.1:4410`, no formato de cada um (conferido nos três em 19/12/2026). No Pi as ferramentas vão direto ao modelo (`exposure: direct`).
- Transporte stdio: uma mensagem JSON-RPC 2.0 por linha, só mensagens MCP no stdout, registro no stderr. Sai quando o stdin fecha.
- Ferramentas `buscar_na_web` (`consulta`) e `ler_pagina` (`url`), marcadas como só leitura e de mundo aberto. `n`, idioma, categoria e período não passam pelo MCP.
- Fala as revisões com handshake (`2025-11-25`, `2025-06-18`, `2025-03-26`, `2024-11-05`) e a `2026-07-28`, sem handshake (`server/discover`, versão em `_meta`, `resultType`, `ttlMs` e `cacheScope`; o OpenCode 2.5.1 recusa a lista sem os dois últimos). Conferido na especificação oficial em 17/12/2026.
- Falha da ferramenta volta como resultado com `isError: true`, para o modelo ler e se corrigir. `notifications/cancelled` interrompe a chamada.
- `BUSCA_URL` (ou `CAIXA_BUSCA_URL`) diz onde está o serviço. `BUSCA_SESSAO` fixa a sessão; sem ela, cada processo sorteia a sua (`mcp-<hex>`).
- O MCP não tem `liberar`. Para o modelo ler uma URL que o usuário citou, o programa que recebe o pedido roda `cli.mjs liberar --sessao <nome>` com o mesmo nome do `BUSCA_SESSAO`.
- Cada chamada ao serviço tem até 60 s.

## Variáveis de ambiente

| Variável | Quem lê | Padrão |
|---|---|---|
| `SEARX_URL` | `searx.mjs` (e quem o usa) | `http://127.0.0.1:8888` |
| `BUSCA_ESTADO` | `servico.mjs` e `cli.mjs liberar`; o `subir.ps1` passa o `-Estado` ao `compose.yml` por ela | `%LLM_RAIZ%\busca` |
| `BUSCA_PORTA` | `servico.mjs` (`--porta` vale por cima) | `4410` |
| `BUSCA_URL` | `mcp.mjs` e `cli.mjs` | `http://127.0.0.1:4410` |
| `CAIXA_BUSCA_URL` | `mcp.mjs` e `cli.mjs`, quando falta `BUSCA_URL` | posta pela caixa: `http://porteiro:4410` |
| `BUSCA_SESSAO` | `mcp.mjs` e `cli.mjs` | MCP: sorteada; linha de comando: `cli` |

## Testes

```powershell
node --test teste/     # 112 testes, sem rede e sem Docker
node teste/real.mjs    # com a internet de verdade; precisa do SearXNG no ar (--json imprime os números)
```

| Arquivo | Testes | O que cobre |
|---|---|---|
| `enderecos.test.mjs` | 12 | Faixas IPv4 e IPv6 recusadas e os vizinhos públicos que passam, nomes internos, IP disfarçado, o gancho de teste. |
| `leitor.test.mjs` | 21 | Páginas falsas em `127.0.0.1`: cabeçalhos do pedido, redirecionamentos (para endereço privado, para outro esquema, o sexto), DNS que leva a endereço privado, uma resolução por conexão, limite de 2 MB, bomba de compressão, tempo, charset, tipos, erros. |
| `html.test.mjs` | 19 | Extração para texto, o que sai (scripts, navegação, conteúdo escondido, caracteres invisíveis), tabelas, código, entidades, HTML quebrado, XML, links. |
| `politica.test.mjs` | 9 | O que cada origem libera, URL alterada, normalização, e-mail e URL com senha no texto do usuário, sessões separadas, tetos. |
| `searx.test.mjs` | 7 | Contra um SearXNG de mentira: formato, parâmetros, argumentos ruins, motores sem resposta, SearXNG fora do ar, 403, 500, resposta que não é JSON, demora. |
| `ferramentas.test.mjs` | 11 | As duas ferramentas: marcas, política, erros sem exceção, argumentos em JSON de texto, o leitor de verdade recusando este PC mesmo com a URL liberada. |
| `servico.test.mjs` | 17 | Rotas, sessões e validade de 2 h, `Host`, `Origin` e `Sec-Fetch-Site`, `Content-Type` e tamanho do corpo, chave de `/usuario`, teto de sessões, 429, registro sem consulta nem URL, o programa de verdade numa porta sorteada. |
| `mcp.test.mjs` | 9 | Handshake antigo e revisão `2026-07-28`, erros de protocolo, serviço fora do ar, cancelamento, pedidos ao mesmo tempo, sessão por processo, saída quando o stdin fecha. |
| `cli.test.mjs` | 7 | Saída em Markdown, opções, `ler` antes e depois da busca, `liberar` com a chave, `--json`, `saude`, uso errado, `--direto`. |

Os 112 passaram em 19/12/2026. Tudo roda em portas sorteadas de `127.0.0.1`, com o estado em pastas temporárias: nada toca na 4410, na 8888 nem em `%LLM_RAIZ%\busca`.

### Medição de 19/12/2026 (`node teste/real.mjs`)

Buscas, pedindo 8 resultados:

| Consulta | Opções | Tempo | Resultados | Observação |
|---|---|---|---|---|
| node.js fetch timeout | nenhuma | 1.263 ms | 8 | Bing e Google CSE; DuckDuckGo sem resposta (CAPTCHA) |
| previsão do tempo São Paulo | nenhuma | 864 ms | 8 | |
| python list comprehension | idioma `en` | 531 ms | 8 | |
| o que é DNS rebinding | nenhuma | 962 ms | 8 | |
| inteligência artificial | notícias, semana | 359 ms | 8 | Bing News; Reuters com erro HTTP |

Páginas, pelo leitor:

| Página | Tempo | Texto | Links |
|---|---|---|---|
| example.com | 93 ms | 156 caracteres | não anotado |
| iana.org/help/example-domains | 100 ms | 797 caracteres | 26 |
| nodejs.org/api/http.html | 347 ms | 19.952 caracteres, cortado no limite (a página tem 137.905) | 117 |

Pelo executor, o caminho do modelo (busca "node.js http module documentation" e leitura do primeiro resultado que deu para ler):

| Passo | Resultado |
|---|---|
| Busca | 850 ms, 8 fontes |
| Leitura de nodejs.org | 274 ms, 4.055 caracteres entregues ao modelo (com as marcas e os links) |
| URL que não apareceu na sessão | recusada |

O DuckDuckGo responde CAPTCHA ao SearXNG: os resultados vêm de Bing e Google CSE. O Brave, ligado no `settings.modelo.yml`, não apareceu entre os motores anotados.

## O que não foi testado / limites

- **Agente de verdade usando a busca: só uma pergunta.** Os testes daqui rodam o MCP e a linha de comando contra clientes e um SearXNG de mentira. Com o modelo de verdade, houve uma pergunta por agente em 19/12 (`../agentes/web-prova.mjs`): Qwen Code e OpenCode usaram a busca e citaram a página; o Pi respondeu sem usá-la. A prova dos agentes roda com a busca desligada.
- **Busca de dentro da caixa com o serviço de verdade.** O teste da caixa usou um serviço de busca de mentira com as três rotas. A imagem da caixa não traz `cli.mjs` nem `mcp.mjs`: lá dentro, só HTTP direto no porteiro.
- **Chat com modelo de verdade buscando: só uma pergunta.** Os testes do chat usam um modelo falso e uma busca de mentira. A prova de ponta a ponta de 19/12 (`../chat/teste/real-busca-docs.mjs`) passou em 7 de 7 conferências.
- **Volta sozinha deste serviço.** A volta depois de uma queda foi medida no chat e na plataforma (18/12), não aqui. A tarefa do Agendador só roda com a sessão do Windows aberta: depois de reiniciar o PC, ela espera alguém entrar na conta.
- **O SearXNG depende do Docker Desktop.** Com ele fechado, `/buscar` responde 503 e a busca do chat some.
- **`/saude` não faz busca.** SearXNG no ar não quer dizer que os buscadores estão respondendo (o DuckDuckGo já responde CAPTCHA). Buscadores também bloqueiam quem pede rápido demais, e o serviço não limita pedidos por cliente além dos 8 ao mesmo tempo.
- **Com a busca ligada, a web fala com o agente.** Um texto malicioso lido numa página pode tentar mandar o agente fazer coisas. O `abrir.ps1 -Web` recomenda o Qwen Code, que pergunta antes de agir.
- **Busca e leitura saem com o IP da rede em que o PC está.** O buscador vê a consulta e o site vê quem leu.
- **"Só conexões do próprio PC" não separa o Windows dos contêineres.** Qualquer contêiner do Docker Desktop fora de rede interna chega à 4410 com origem `127.0.0.1` (medido pela caixa, ver `../caixa/README.md`). Um programa assim pode mandar o `Host` e o `Content-Type` certos.
- **A chave de `/usuario` é um arquivo do usuário do Windows.** Qualquer programa que rode com esse usuário lê o arquivo.
- **As sessões ficam na memória.** Reiniciar o serviço apaga as URLs liberadas; elas precisam aparecer de novo.
- **O leitor não é um navegador.** Página que só tem conteúdo depois do JavaScript sai vazia, PDF não é lido, e site com verificação contra robôs recusa o leitor.

## Onde ficam os dados

- `%LLM_RAIZ%\busca\chave-usuario.txt`: a chave da rota `/usuario`.
- `%LLM_RAIZ%\busca\searxng\settings.yml`: gerado pelo `subir.ps1`, com a `secret_key`. Montado só para leitura no contêiner.
- Volume `cache` do projeto Docker `busca-local`: o cache do SearXNG. O registro do contêiner gira em 2 arquivos de 1 MB.
- `%LLM_RAIZ%\servicos\busca.log`: o registro do serviço da 4410.

Nada disso entra no git.
