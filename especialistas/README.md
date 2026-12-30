# Especialistas por assunto, com documentação local

Um especialista é um **perfil sobre o mesmo modelo local**: uma instrução de sistema e uma coleção de documentos locais. Nada é treinado e nada sai da máquina. O modelo consulta os documentos por uma ferramenta, `consultar_documentos`, escrevendo ele mesmo a consulta. Por isso a busca é por palavras (SQLite FTS5, ordenação BM25): sem embeddings (vetores que representam o sentido do texto), sem placa de vídeo, sem serviço a mais. Feito em 17/12/2026.

Este módulo é a parte que o chat importa. A tela e as rotas ficam no `../chat`.

## Os perfis

Ficam em `perfis.json`. Cada um tem `id`, `nome`, `descricao` (a linha da tela), `instrucao` (a instrução de sistema), `documentos` e `pastas`.

| Perfil | O que indexa |
|---|---|
| `geral` | Nada. Sem instrução extra e sem documentos (`"documentos": false`). |
| `codigo` (Código e DevOps) | Todos os `.md` deste repositório, mais o que estiver em `docs\codigo\`. Quando as medições abaixo foram feitas, incluía também quatro relatórios que não estão aqui. |
| `pessoal` (Perguntas pessoais) | Só `docs\pessoal\`. Começa vazio. |
| `musica` (Produção musical) | Só `docs\musica\`. Começa vazio. |

Em `pastas`, cada entrada é `{ "pasta": "...", "padroes": ["**/*.md"] }`. Pasta relativa conta a partir desta. Nos padrões, `**` atravessa subpastas e `*` fica dentro de um nome.

## Onde soltar documentos e como reindexar

Solte os arquivos em `%LLM_RAIZ%\especialistas\docs\<perfil>\` (subpastas valem) e rode:

```powershell
node cli.mjs indexar              # todos os perfis com documentos; só refaz o que mudou
node cli.mjs indexar musica       # um perfil
node cli.mjs situacao             # o que há no índice de cada perfil e o que ficou de fora
node cli.mjs consultar codigo "modo jogo placa"   # ver o que a busca devolve
```

A indexação compara tamanho e data; se mudaram, compara o sha256 do conteúdo. Arquivo igual não é lido de novo, e o que sumiu do disco sai do índice. O índice é `%LLM_RAIZ%\especialistas\indice.db`; apagá-lo, com o chat parado, é seguro (a próxima indexação refaz tudo).

**Formatos aceitos:** `.md`, `.txt`, `.html` e `.htm` (sem a marcação, o script e o estilo), código (`.js .mjs .ts .tsx .json .ps1 .sh .py .yml .yaml .toml .ini .css .sql`) e `.pdf` com texto, se o leitor opcional estiver instalado. Texto em UTF-8, UTF-16 com BOM ou ANSI do Windows.

**Fica de fora, com o motivo na `situacao`:** tipo não suportado, arquivo binário, vazio, texto acima de 5 MB, PDF acima de 20 MB, PDF digitalizado (sem texto) e PDF sem o leitor instalado. `node_modules` e `.git` nem são percorridos, e atalhos e junções não são seguidos.

## PDF (opcional)

O repositório não tem dependência do npm. O leitor de PDF é o `pdfjs-dist` da Mozilla (Apache-2.0), instalado fora do repositório:

```powershell
powershell -ExecutionPolicy Bypass -File .\instalar-pdf.ps1            # instala em %LLM_RAIZ%\especialistas\lib
powershell -ExecutionPolicy Bypass -File .\instalar-pdf.ps1 -Remover
```

**Instalado em 17/12/2026: versão 6.5.438**, fixa no script, com o sha512 do pacote conferido contra o registro do npm, sem a dependência opcional de desenho (`@napi-rs/canvas`) e sem rodar script de instalação. Funciona no Node 26 sem ambiente gráfico: só o texto é lido, cada página vira a seção "página N". Sem a pasta `lib`, o índice ignora PDF com o motivo "leitor de PDF não instalado" e todo o resto funciona igual.

## Como o chat usa

```js
import { abrirIndice, carregarPerfis, perfilPorId, prepararPerfil, BANCO } from '../especialistas/ferramentas.mjs'

const perfis = carregarPerfis()                  // [{ id, nome, descricao, instrucao, documentos, pastas }]
const indice = abrirIndice(BANCO)                // uma vez, ao subir o chat
await indice.indexar(perfilPorId(perfis, 'codigo'))   // ao subir e quando alguém pedir (só refaz o que mudou)

// A cada conversa com um perfil:
const { instrucao, ferramentas, executar } = prepararPerfil({ indice, perfil: perfilPorId(perfis, 'codigo') })
// instrucao   -> mensagem de sistema ('' no perfil geral)
// ferramentas -> vai em `tools` do pedido ao llama-server; [] quando o perfil não tem documento indexado
// Quando o modelo devolver tool_calls:
const { texto, fontes } = executar(chamada.function.name, chamada.function.arguments)
// texto  -> conteúdo da mensagem { role: 'tool', tool_call_id: chamada.id, content: texto }
// fontes -> [{ titulo, arquivo }], uma por trecho, na ordem dos números [1], [2]... (para a tela)
```

- `FERRAMENTA` e `criarExecutor({ indice, perfilId, k = 6, maxCaracteres = 9000 })` também são exportados, para quem quiser montar à mão. `executar` é síncrono, aceita os argumentos como objeto ou como o texto JSON do modelo e **nunca lança exceção**: sem resultado, consulta vazia, ferramenta desconhecida e índice fora do ar viram um texto curto.
- O texto devolvido numera os trechos e põe cada um dentro de `<documento arquivo="..." secao="...">`, com o aviso de que aquilo é dado e não instrução. Um documento não consegue fechar a própria marca.
- Do índice: `indexar(perfil, { aoProgresso })`, `consultar(perfilId, consulta, { k })`, `situacao(perfilId)`, `adicionarArquivo(perfilId, nome, buffer)`, `removerArquivo(perfilId, nome)`, `pastaDeDocumentos(perfilId)` e `fechar()`. `indexar`, `adicionarArquivo` e `removerArquivo` devolvem promessa.
- `adicionarArquivo` grava em `docs\<perfil>\` e já indexa. Usa só o nome do arquivo (pasta e unidade são descartadas), recusa com `Recusa` extensão não suportada, arquivo vazio, texto acima de 5 MB e qualquer arquivo acima de 20 MB. `removerArquivo` só apaga dentro de `docs\<perfil>\`.
- O índice não sabe quais perfis existem: quem não deve oferecer envio de arquivo no perfil `geral` é a tela.

## Como a busca funciona

1. **Pedaços** de cerca de 1.200 caracteres com cerca de 150 de sobreposição. O corte procura um título, depois o fim de um parágrafo, de uma linha, de uma frase. Cada pedaço guarda o arquivo, a seção ("Título › Seção › Subseção"), a posição e o texto.
2. **Consulta:** só letras e números passam, sem acento e em minúsculas; saem as palavras vazias do português e do inglês; cada palavra é buscada pelo começo ("orcam" acha "orçamento") e as palavras são ligadas por OU. Número puro e sigla de duas letras são buscados inteiros. Nada do que o modelo escreve vira operador do FTS.
3. **Ordenação:** BM25, com a palavra no título da seção valendo 4, no nome do arquivo 2 e no corpo 1. Cada perfil tem a sua tabela de busca, para a raridade de uma palavra ser contada só na coleção dele.
4. **Vizinhos:** pedaços seguidos do mesmo arquivo voltam colados num trecho só (até três), sem repetir a sobreposição.

## Números medidos (17/12/2026, Ryzen 5 7600X, sem placa de vídeo)

| O quê | Medido |
|---|---|
| Perfil `codigo`: 11 arquivos, cerca de 270 KB de texto, cerca de 300 pedaços | indexação do zero em 41–49 ms (seis rodadas, num estado temporário); sem nada mudado, 6–7 ms |
| Tamanho do índice | 1,06 MB (`indice.db`) |
| Consulta | menos de 1 ms em média (0,4 a 0,9 ms nas rodadas da prova) |
| PDF sintético de 400 páginas (2,2 MB, escrito pelo próprio teste) | 0,7 s para ler e indexar, 1.971 pedaços; o mesmo texto em `.md` leva 0,09 s; consulta de 4 ms em média nesse índice |

**Prova de recuperação** (`teste/prova.mjs`): 25 perguntas fixas sobre os documentos reais do perfil `codigo`, cada uma com a consulta que um modelo escreveria (3 a 6 palavras-chave, em português), o arquivo em que a resposta está e um pedaço literal da resposta. Conta em quantas o arquivo certo aparece entre os primeiros trechos devolvidos. Resultados em `medicoes/prova-2026-12-17.json`.

**O que se repete aqui.** Dez das 25 perguntas tinham a resposta em relatórios que não estão neste repositório e saíram de `teste/prova.mjs`. Com as 15 que ficaram, sobre os READMEs atuais (30/12/2026), o arquivo certo apareceu em 1º em 13 e entre os 3 primeiros em 15 de 15. A tabela abaixo é da prova original.

| Busca | Arquivo certo em 1º | entre os 3 | entre os 6 | Trecho com a resposta entre os 3 | entre os 6 |
|---|---|---|---|---|---|
| Base: começo de palavra, sem palavras vazias, OU, BM25 com o título pesando mais, vizinhos colados | 24 | 24 (96%) | 24 (96%) | 24 | 24 |
| **A que ficou:** a base mais plural e singular ("medições" acha "medição") | 24 | 25 (100%) | 25 (100%) | 25 | 25 |
| A que ficou, recebendo a pergunta inteira em vez de palavras-chave | 22 | 23 (92%) | 23 (92%) | 22 | 22 (88%) |

- **A base já passava dos 80%**, então nenhum ajuste era obrigatório. O de plural e singular rendeu uma pergunta entre os 3 primeiros e uma entre os 6, o que em 25 perguntas é ruído. Ficou porque o defeito que ele corrige é certo e tem teste: "medições" não começa com "medição", nem "locais" com "local".
- **Pesos não se escolhem com esta prova:** título com peso 1, 2, 4 ou 8 deu o mesmo resultado entre os 3 e entre os 6, e mudou no máximo uma pergunta no 1º lugar. Ficou 4, o do desenho inicial.
- **Palavras-chave rendem mais que a pergunta inteira.** Com a pergunta inteira, o trecho com a resposta faltou em 3 das 25: a pergunta traz palavras que o documento não usa (um sinônimo, um verbo conjugado de outro jeito) e palavras de enchimento que casam com outros arquivos. É o que a descrição da ferramenta pede ao modelo para evitar. Essa medida também mostrou "deste" passando como palavra de busca; as contrações (deste, nesse, daquele) entraram na lista de palavras vazias.
- **A prova é fácil.** São 11 arquivos, e quem escreveu as perguntas leu os documentos. Ela pega busca quebrada; não separa duas buscas boas.
- **Os números mexem em uma ou duas perguntas quando a documentação muda.** Este README também está no índice (é um `.md` do repositório) e concorre com os outros; por isso ele não repete as palavras das perguntas. O README da plataforma também foi editado, por outro trabalho, enquanto a prova rodava. Entre uma rodada e outra, o 1º lugar variou de 22 a 24, e a base ficou em 24 ou 25 entre os 6. Na primeira medição, com 10 arquivos e antes de este README existir, a base deu 23 em 1º, 24 entre os 3 e 25 entre os 6.
- **O que a prova achou de verdade foi um defeito, não um ajuste de busca.** A primeira versão guardava o índice sem o texto (`contentless_delete`). Ao reindexar um arquivo de vários pedaços no índice de verdade, o `node:sqlite` passou a lançar `RangeError` em todo comando. Os testes não pegavam, porque só reindexavam arquivos de um pedaço. A tabela de busca agora guarda o texto, e há teste para isso.

## Testes

```powershell
node --test teste/       # 48 testes, em pastas e banco temporários; nunca o índice de verdade
node teste/prova.mjs     # a prova de recuperação, no índice de verdade (grava em medicoes/)
```

Os testes de PDF usam o leitor instalado em `lib` e escrevem os PDFs de teste byte a byte; sem o leitor, quatro deles são pulados.

## O que não foi testado

- **O modelo escrevendo a consulta: só um caso.** As consultas da prova foram escritas por quem montou o teste. Com o 35B de verdade, pelo chat, houve uma pergunta em 19/12 (`../chat/teste/real-busca-docs.mjs`): ele chamou a ferramenta, achou o trecho e citou o arquivo (9 de 9 conferências). O 9B não foi testado.
- **Pergunta em português contra documento em inglês.** A busca não traduz. A instrução dos perfis e a descrição da ferramenta mandam tentar o termo em inglês, e isso depende do modelo. Manuais de DAW costumam ser em inglês.
- **Os perfis `pessoal` e `musica` com documentos de verdade.** Nenhum manual foi baixado para os testes.
- **PDF de verdade.** Os testes usam PDFs de texto escritos por eles mesmos (uma coluna, fonte padrão, até 400 páginas). Não foi testado: manual com duas colunas, tabelas, fontes embutidas, PDF com senha. PDF digitalizado é ignorado, porque não há OCR.
- **Coleção grande.** O maior índice medido teve cerca de 4.000 pedaços, e era sintético.
- **Dois programas escrevendo no índice ao mesmo tempo** (o chat e o `cli.mjs`). O banco está em modo WAL e espera até 5 s pelo outro, mas não há teste disso.
- **Verbo conjugado e sinônimo.** A busca é por palavra: "instalo" não acha "instalar", e "carro" não acha "automóvel". Não há lista de sinônimos nem radical de verbo.
- **Arquivo com o acento separado da letra no nome** (vindo de um Mac): o padrão foi testado, um arquivo assim no disco, não.

## Arquivos

| Arquivo | O que é |
|---|---|
| `perfis.json` | Os perfis: instrução e pastas. Editável. |
| `perfis.mjs` | Lê e confere o `perfis.json`; diz onde fica o estado (`ESPECIALISTAS_ESTADO` troca a pasta, para teste). |
| `varrer.mjs` | Quais arquivos entram: `docs\<perfil>\` e os padrões das pastas. |
| `extrair.mjs` | Do arquivo ao texto: Markdown, texto, HTML, código e PDF. |
| `pedacos.mjs` | O corte em pedaços e a colagem de vizinhos. |
| `termos.mjs` | Da consulta à expressão de busca: palavras vazias, começo de palavra, plural. |
| `indice.mjs` | O índice (SQLite): indexar, consultar, situação, adicionar e remover arquivo. |
| `ferramentas.mjs` | O que o chat importa: a ferramenta, o executor e `prepararPerfil`. |
| `cli.mjs` | Linha de comando. |
| `instalar-pdf.ps1` | Instala ou remove o leitor de PDF. |
| `teste/` | Testes e a prova de recuperação (`prova.mjs`, com 15 perguntas). |
| `medicoes/` | Resultados da prova, por dia. |
