# Central

Um lugar só para ver e operar o que rodava no PC: a IA local (modelo, chat, Estúdio, busca), o assistente pessoal e o acesso pelo celular. Feita em 18/12/2026; o ambiente foi desmontado em 30/12. As lições de operação estão em [ia-local-servicos-e-seguranca](https://github.com/JoaoPedroASeco/ia-local-servicos-e-seguranca).

Abre pela tela **Central** do chat: http://127.0.0.1:4400/#/central.

## A ideia

A central une a operação, não o código. Cada serviço continua sendo um programa à parte, com quem cuida dele (o Agendador do Windows, o vigia do assistente, o Docker). A central:

- pergunta a cada peça como está, a cada minuto;
- manda operações de uma lista fechada, e registra cada uma;
- guarda os limites e entrega a quem aplica;
- roda uma fila de trabalhos, um por vez, com tempo máximo;
- dispara rotinas com hora marcada, que só ligam depois de um teste que passou.

Ela mora dentro do chat (`chat/servidor.mjs` monta `/api/central`), porque o chat já tem a tela, o acesso remoto e o Agendador cuidando dele. Se o chat cair, a central cai junto e volta com ele; o resto continua rodando.

## As quatro partes

| Parte | O que faz | Quem aplica |
|---|---|---|
| 1. Painel | Saúde das 9 peças (no ar, parado sob demanda, fora do ar), placa, memória, disco, filas do modelo, do chat, do Estúdio e da própria central, gasto e uso. Registra cada queda e cada volta; o registro sobrevive ao reinício do chat sem repetir. | a central |
| 2. Operações | Ligar, parar e reiniciar a plataforma; reiniciar o chat, a busca dos agentes e o assistente; tirar o modelo da placa (plataforma e Ollama); desligar o motor do Estúdio; cópia do chat e do assistente. Cada operação fica registrada com a origem (o próprio PC, acesso remoto ou rotina) e o resultado. As que interrompem algo pedem confirmação na tela. | `servicos/servico.ps1`, rotas da plataforma, do Estúdio e do assistente |
| 3. Limites | Teto de gasto pago por dia e por mês; tempo máximo de um pedido ao modelo; cota diária de tokens dos agentes; tempo máximo de um trabalho da fila. | o assistente (dinheiro), a plataforma (modelo), a central (fila) |
| 4. Fila e rotinas | Um trabalho por vez. Trabalho que usa a placa espera ela ficar livre (sem jogo, sem prova, sem Estúdio, sem resposta em andamento) e desiste depois de 2 horas. Passou do tempo, é encerrado com a árvore de processos. | a central |

Rotinas (nascem desligadas; só ligam depois de um teste que passou):

| Rotina | Quando | Situação até o desmonte |
|---|---|---|
| Cópia diária do chat | todo dia às 03:10 | ligada em 18/12, depois do teste |
| Testes automáticos (`rodar-testes.mjs`) | todo dia às 03:30 | ligada em 18/12, depois do teste (140 testes na época) |
| Prova rápida do modelo | domingo às 04:00, usa a placa | ligada em 19/12, depois do teste (24 de 24 em ferramentas, 11 de 12 em código) |

A cópia do banco do chat é feita pelo próprio SQLite (`VACUUM INTO`) e conferida (`integrity_check`); ficam as 14 mais novas em `%LLM_RAIZ%\chat\copias\central-*`.

## Limites: o que cada um faz de verdade

- **Dinheiro (IA paga).** O único gasto em dinheiro previsto é o Claude, que o assistente pessoal pode usar na segunda opinião (ou na rotina, se `GP_CLAUDE_RESERVA=1`). O assistente trava sozinho: passou do teto, a chamada é recusada antes de sair do computador e fica registrada como falha sem custo (`src/llm/cap.ts` do [ia-local-assistente](https://github.com/JoaoPedroASeco/ia-local-assistente)). A central lê o gasto e o teto em `GET /api/system` do assistente e grava o teto em `PUT /api/system/spending-cap`; a resposta diz se o assistente aceitou (`aplicado`, `sem-suporte` ou `falhou`), e a tela diz se a trava está ativa.
- **Modelo local.** A plataforma corta o pedido de geração que passa de `pedidoMinutos` (padrão 30) e para o llama-server; e recusa com 429 os pedidos dos agentes quando a soma de tokens do dia passa de `tokensDiaAgentes` (padrão 10 milhões). O chat e o assistente se identificam com o cabeçalho `x-cliente` (`chat`, `assistente`) e ficam fora da cota; o resto conta como "agentes". Tokens lidos são os que o modelo processou de fato (`prompt_n`, sem o que veio do cache), mais os gerados. É freio contra descuido, não barreira de segurança: um programa pode mandar `x-cliente: chat`. Zero desliga.
- **Fila da central.** Trabalho que passa de `trabalhoMinutos` (padrão 45; a rotina pode ter um limite menor) é encerrado. Vale só para a fila da central, não para a do Estúdio.

Limite aberto demais deixa de proteger: com o tempo por pedido alto, um pedido preso segura a única vaga do modelo pelo tempo todo.

## Onde ficam os dados

- `%LLM_RAIZ%\central\central.db`: eventos de saúde, operações, trabalhos, rotinas, gasto por dia e os limites guardados.
- `%LLM_RAIZ%\plataforma\limites.json` e `uso.json`: os limites que a plataforma aplica e o uso do dia por cliente.

## Rotas

| Rota | O que faz |
|---|---|
| `GET /api/central` | O painel inteiro. |
| `POST /api/central/conferir` | Confere tudo agora e devolve o painel. |
| `POST /api/central/operar` `{ peca, acao }` | Uma operação da lista da peça. Fora da lista: 400. |
| `PUT /api/central/orcamento` | Grava os limites e entrega a quem aplica. |
| `POST /api/central/rotinas/<id>/testar\|rodar\|ligar\|desligar` | Rotinas. Ligar sem teste aprovado: 409. |
| `POST /api/central/trabalhos/<id>/cancelar` | Tira da fila ou encerra o que está rodando. |

Escrita segue a proteção do chat: corpo JSON e Origin do próprio chat (ou do endereço do Tailscale, com a conta autorizada).

## Testes

Na raiz do repositório:

```powershell
node --test central\teste\       # 10 testes, tudo de mentira (peças, operações, gasto, processos)
node central\rodar-testes.mjs    # baterias sem placa: central, chat, inglês, Estúdio e plataforma
```

A bateria do chat (`chat/teste/testar.mjs`) tem 3 casos da central contra peças de mentira. O chat de teste (4401) e a demonstração sobem com `CENTRAL_SEM_OPERAR=1`: olham os serviços de verdade só para ler, nunca operam nenhum e não escrevem no teto do assistente.

**Teste de queda (18/12):** o chat e a plataforma, derrubados de propósito, voltaram sozinhos em 9 s e 62 s, e a central registrou a queda e a volta da plataforma.

## O que faltou

- Avisar fora da tela quando um serviço cai ou um teto estoura: o aviso ficou só na tela.
- Registrar a troca de um limite: ela é gravada, mas não deixa linha entre as operações.
- Testar a volta depois de reiniciar o PC. As tarefas do Agendador só rodam com a sessão do Windows aberta.
