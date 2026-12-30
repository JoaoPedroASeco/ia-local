# Provas

| Arquivo | O que faz |
|---|---|
| `prova-rapida.mjs` | Prova rápida do modelo (ferramentas e código), usada pelo portão da plataforma. |
| `madrugada.mjs` | Rodada noturna das provas que usam a placa, só com o PC parado. |
| `resultados/` | Saída das provas (`madrugada-<data>.json` e `.md`; o registro longo de cada etapa não vai para o git). Neles, `%REPO%` é a raiz deste repositório. |
| `teste/` | 3 testes da rodada noturna, sem placa (`node --test teste/`). |

Os resultados da prova rápida por modelo estão em [`docs/etapa-0-motor-e-modelo.md`](../docs/etapa-0-motor-e-modelo.md); os do portão, em [`plataforma/README.md`](../plataforma/README.md). A análise está em [ia-local-modelos-de-texto](https://github.com/JoaoPedroASeco/ia-local-modelos-de-texto).

## Rodada noturna (19/12/2026)

As provas com a placa (modelo de verdade) não podem atrapalhar o uso. O `madrugada.mjs` roda uma etapa por vez e, antes de cada uma, espera:

- a janela das 2h às 7h (`--janela 2-7`);
- nenhum jogo aberto e nenhuma pausa na plataforma (Estúdio, prova dos agentes, medição);
- nenhum pedido em andamento na plataforma, Estúdio e fila da Central parados, chat sem gerar;
- o contador de pedidos do chat parado há 20 minutos (`--ocioso-min 20`): se alguém usar o chat nesse horário, a etapa espera.

Fora da janela, para e deixa o resto "para a próxima rodada"; com `--ate <data e hora>`, espera a janela da noite seguinte até esse limite.

**No meio de uma etapa** (desde 19/12), a cada 20 s, confere se o PC voltou a ser usado: pedido ao modelo pelo chat (a Central dá a hora do último, `filas.chat.ultimoPedido`), trabalho na fila do Estúdio ou jogo aberto. Se voltou, encerra a etapa, devolve a pausa da medição e repete a etapa quando o PC estiver parado de novo (até 3 tentativas; o motivo fica na observação). Do outro lado, a fila do Estúdio espera enquanto houver pausa `medicao` na plataforma, em vez de subir o motor com a placa ocupada.

Por quê: numa rodada, outro trabalho começou a usar a placa no meio do ajuste do Qwen4 Q3. Os dois a dividiram: as medições do ajuste falharam e o outro trabalho quase parou. O ajuste ainda saía com código 0 sem nenhuma medição válida (corrigido em `plataforma/ajustar.mjs`) e a rodada marcava "passou".

| Etapa | O que prova | Limite |
|---|---|---|
| `chat-reiniciar` | Carrega o código novo do chat (a Central passa a mostrar a busca dos agentes). | 3 min |
| `estabilidade` | `plataforma/teste/real-estabilidade.mjs` com o 35B. | 40 min |
| `ollama` | `plataforma/teste/real-ollama.mjs`: a plataforma cede a placa ao modelo do assistente. | 20 min |
| `agentes-web` | `agentes/web-prova.mjs`: Pi, Qwen Code e OpenCode respondendo com a busca de verdade. | 40 min |
| `chat-real` | `chat/teste/real-busca-docs.mjs`: o chat com o 35B buscando na web e consultando um documento. | 25 min |
| `qwen4-ajuste` | `plataforma/ajustar.mjs --modelo qwen4-35b` (descarrega o modelo da plataforma antes). | 100 min |
| `qwen4` | `plataforma/atualizar.mjs testar --modelo qwen4-35b`: portão contra o modelo atual. Não promove. | 120 min |
| `ciclo` | `plataforma/ciclo.mjs --agora`: build estável nova do llama.cpp, portão sem promover. | 120 min |
| `qwen4-mtp-ajuste`, `qwen4-mtp` | O mesmo para o Qwen4 com MTP. | 100 + 120 min |
| `qwen4-q3-ajuste`, `qwen4-q3` | O mesmo para o Qwen4 em formato Q3_K_XL, com MTP. | 100 + 120 min |
| `cpushare`, `cpushare2` | `plataforma/medir.mjs`: a opção `--moe-cache-cpu-share`, em ida e volta. | 45 + 45 min |
| `ornith-ajuste`, `ornith` | O mesmo para o Ornith-1.5-35B-A3B. | 100 + 120 min |
| `pi-caixa` | `agentes/bancada.mjs --agentes pi --caixa --repeticoes 1`: o Pi na caixa de areia, prova difícil. | 150 min |
| `prova-rapida` | A Central testa a rotina semanal da prova rápida e a liga se passar. Por último, porque ligada ela roda aos domingos às 4h. | 50 min |

Nada é promovido sozinho: build ou modelo que passar no portão fica esperando a decisão de quem opera.

Na raiz do repositório:

```powershell
node testes\madrugada.mjs --listar
node testes\madrugada.mjs --so estabilidade,ollama
node testes\madrugada.mjs --continuar testes\resultados\madrugada-<data>.json
```

Para rodar sem depender de janela aberta: `servicos\servico.ps1 rodar madrugada -Pasta testes -Comando '"C:\Program Files\nodejs\node.exe" madrugada.mjs --ate 2026-12-21T07:00'`. Acompanhe com `servico.ps1 log madrugada`; encerre com `servico.ps1 parar madrugada`.

Nos resultados, uma etapa de portão aparece como "passou" quando o programa terminou sem erro; o veredito sobre o modelo ou a build está na observação ("PASSOU" ou "NÃO PASSOU").
