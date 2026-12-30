# Serviços pelo Agendador de Tarefas do Windows

`servico.ps1` liga, acompanha e encerra programas pelo Agendador de Tarefas do Windows, sem
administrador. Quem abre o programa é o Agendador, não a janela de terminal, o editor ou o agente
de código que deu a ordem. Por isso o programa continua de pé quando eles fecham ou travam, e
qualquer terminal consegue ver a situação e encerrar.

O motivo prático: um servidor aberto por uma ferramenta de desenvolvimento morre junto com ela. A
discussão está em [ia-local-servicos-e-seguranca](https://github.com/JoaoPedroASeco/ia-local-servicos-e-seguranca).

## Uso

```powershell
powershell -ExecutionPolicy Bypass -File .\servico.ps1                       # situação de tudo
powershell -ExecutionPolicy Bypass -File .\servico.ps1 instalar chat-local   # cria a tarefa e liga
powershell -ExecutionPolicy Bypass -File .\servico.ps1 parar chat-local      # encerra e não deixa voltar
powershell -ExecutionPolicy Bypass -File .\servico.ps1 iniciar chat-local
powershell -ExecutionPolicy Bypass -File .\servico.ps1 reiniciar chat-local
powershell -ExecutionPolicy Bypass -File .\servico.ps1 log chat-local
powershell -ExecutionPolicy Bypass -File .\servico.ps1 remover chat-local    # o registro fica
```

Rodada longa que precisa sobreviver à sessão (uma prova da bancada, por exemplo):

```powershell
powershell -ExecutionPolicy Bypass -File .\servico.ps1 rodar prova-dificil -Pasta ..\agentes -Comando "node bancada.mjs --conjunto dificil"
```

- O nome da rodada: letras minúsculas, números e hífen, de 2 a 40 caracteres, e não pode ser o de um serviço fixo.
- Sem `-Pasta`, vale a pasta atual. A definição fica em `<nome>.avulso.json`, na pasta de estado; enquanto ela existir, a rodada aparece na situação (`terminou`, com a última linha do registro).
- `log`, `parar` e `remover` funcionam com o nome da rodada. Ela não começa de novo enquanto a anterior com o mesmo nome estiver rodando.

## Serviços declarados (`servicos.json`)

Fixos, todos com `"manter": true` e tarefa `\Locais\<nome>`:

| Nome | O que é | Porta | Saúde | Pasta e comando |
|---|---|---|---|---|
| `plataforma` | Modelo de texto | 8080 | `http://127.0.0.1:8080/vivo` | `../plataforma`, `node servico.mjs` |
| `chat-local` | Chat local e Estúdio | 4400 | `http://127.0.0.1:4400/api/estado` | `../chat`, `node servidor.mjs` |
| `busca` | Busca na web para os agentes | 4410 | `http://127.0.0.1:4410/saude` | `../busca`, `node servico.mjs` |

Observados (cuidados por outro programa; aqui só se olha a saúde):

| Nome | Quem cuida | Saúde |
|---|---|---|
| `gerenciador` | o vigia do [assistente pessoal](https://github.com/JoaoPedroASeco/ia-local-assistente) | `http://127.0.0.1:4300/api/health` |
| `ollama` | o próprio Ollama, aberto com o Windows | `http://127.0.0.1:11434/api/version` |

## Como funciona

- Serviço fixo: declarado em `servicos.json` (nome, pasta, comando, porta e endereço de saúde).
  Com `"manter": true` a tarefa é chamada a cada minuto: de pé, o Agendador ignora a chamada; caído
  ou com o PC recém-ligado, abre de novo. Nos testes voltou em 11 a 15 s; o limite é 1 minuto.
- Rodada avulsa (`rodar`): tarefa sem gatilho, roda uma vez.
- Tarefas na pasta `\Locais\` do Agendador, só do usuário, sem administrador, sem senha guardada.
- Estado e registros em `%LLM_RAIZ%\servicos\` (`<nome>.cmd` é o lançador, `<nome>.log`
  o registro, que gira ao passar de 10 MB).
- `observados` no `servicos.json` são programas cuidados por outro mecanismo (o vigia do
  assistente, o Ollama): a situação só mostra se respondem.

## Limites

- A tarefa só roda com a sessão do Windows aberta. Depois de reiniciar o PC, nada sobe até alguém
  entrar na conta.
- `parar` encerra a árvore inteira do serviço. No chat, isso inclui o modelo e o motor do Estúdio
  que ele tiver ligado, e a fila do Estúdio se perde.
- Nunca derruba programa que não foi aberto por ele. Se a porta está ocupada, recusa e diz por quem.
- `%` dentro do comando precisa ser escrito `%%` (o lançador é um `.cmd`).
- O lançador de um serviço que está de pé não é reescrito: mudança no comando ou na pasta do
  `servicos.json` só vale depois de `reiniciar`.

## O que foi conferido

Os três serviços rodaram por aqui até o desmonte, em 30/12/2026:

- `chat-local`, desde 17/12. A troca do modo antigo para este levou 2,9 s. Depois dela o chat ligou
  o modelo 9B, respondeu e desligou, com a linhagem `llama-server < powershell < node < cmd <
  conhost < svchost`: nenhum programa de desenvolvimento no caminho.
- `plataforma`, desde 18/12. No primeiro pedido ela carregou o 35B em 17 s; "tirar da placa" pelo
  chat devolveu a placa.
- `busca`, desde 19/12. Detalhes em `..\busca\README.md`.

Derrubados de propósito em 18/12, o chat voltou sozinho em 9 s e a plataforma em 62 s. A volta
depois de reiniciar o PC não foi testada.

## Teste

```powershell
powershell -ExecutionPolicy Bypass -File .\teste\testar.ps1
```

35 conferências em cerca de 2 minutos, com o Agendador de verdade, na pasta de tarefas
`\Locais-teste\`, com estado próprio e serviços de mentira nas portas 4498 e 4499. Não toca em
serviço nenhum em uso e apaga o que criou.

## Reinício que ficava parado (19/12/2026)

Um `reiniciar chat-local` com o motor do Estúdio pesado na memória parou o serviço e não ligou de novo: as tarefas usam "IgnoreNew" e o Agendador ainda contava a instância anterior, então ignorou o pedido de início sem erro. Agora o `parar` encerra também a instância da tarefa, e o `iniciar` pede de novo aos 10 e aos 25 s se nenhum processo do serviço subiu.
