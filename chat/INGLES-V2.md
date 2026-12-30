# Inglês v2: cenas repetidas, baralho dos próprios erros e conversa livre

Desenho da segunda versão do curso de inglês do chat (20/12/2026). A primeira era uma sequência de cenas com estrelas; esta junta o método dos cursos em jogo, como o Duolingo, com a conversa livre por voz dos assistentes. A pesquisa e as lições estão em [ia-local-voz-e-ingles](https://github.com/JoaoPedroASeco/ia-local-voz-e-ingles).

O que o texto descreve foi implementado (`ingles*.mjs` e `web/ingles*.js`), testado com modelo e voz falsos e conferido com o 35B em 16 pedidos curtos. **Não foi testado** com voz humana, com microfone de celular, nem nas rodadas 2 e 3 das histórias.

A ideia central é um **laço**, não um chat colado numa trilha:

1. aprende 4 a 6 expressões da cena;
2. faz a mesma cena 2 ou 3 vezes, subindo de nível (apoio, sem apoio, realista);
3. diz em voz alta, do jeito certo, os 3 erros principais;
4. esses erros entram num baralho com repetição espaçada, que abre a lição do dia seguinte.

Tudo roda no PC: Parakeet (ouvir), o 35B pela plataforma (responder e corrigir) e Kokoro (falar). Nenhuma API paga.

## O que fica da v1

- As 60 cenas de `ingles-curso.mjs` (papel, cenário, abertura, 3 objetivos, frases, nível, turnos). Os 3 objetivos viram o **cartão de três tarefas**.
- O bate-papo por voz em cascata (`/conversar`, eventos SSE), a fila de correção que cede a vez à conversa, `lerCorrecao` com as conferências, o caminho de reserva (Whisper e `/responder`).
- XP e patentes calculados no servidor; a página só mostra.

## Trilha: aquecimento opcional e 12 semanas

- O estágio 1 ("Primeiros passos", A2) vira **Aquecimento**: opcional, todo aberto.
- As 12 unidades dos estágios 2 a 5 viram **12 semanas**, intercalando três trilhas:

| Semana | Unidade | Trilha |
|---|---|---|
| 1 | e3u1 Triagem com o recrutador | entrevista |
| 2 | e2u1 Reuniões | trabalho |
| 3 | e4u1 Moradia e contas | vida no exterior |
| 4 | e3u2 Perguntas comportamentais | entrevista |
| 5 | e2u2 Código e colaboração | trabalho |
| 6 | e4u2 Saúde e serviços | vida no exterior |
| 7 | e3u3 Conversa técnica | entrevista |
| 8 | e2u3 Comunicação no time | trabalho |
| 9 | e4u3 Vida social | vida no exterior |
| 10 | e5u1 Liderar e convencer | trabalho |
| 11 | e5u2 Oferta e negociação | entrevista |
| 12 | e5u3 Sem roteiro | tudo junto |

(Os títulos são os de `ingles-curso.mjs`; se divergirem, vale o arquivo.)

- Abertura: a semana 1 está aberta. A semana N+1 abre quando o desafio da semana N tem nível ≥ 2. Desafios ficam sempre abertos (quem sabe pula). Dentro da semana, a cena k+1 abre quando a cena k tem nível ≥ 1.

## Três níveis por cena (substituem as estrelas)

O "nível" de uma missão é o maior nível concluído com sucesso (0 a 3). O progresso v1 migra `estrelas` → `nivel` com o mesmo número.

| | Nível 1 · Com apoio | Nível 2 · Sem apoio | Nível 3 · Realista |
|---|---|---|---|
| Expressões | visíveis o tempo todo | escondidas (voltam na revisão) | escondidas |
| Interlocutor | o da cena | outro (`outro.papel`, `outro.abertura`) e outra voz | o da cena, voz britânica |
| Velocidade da voz | ×0,85 | ×1 | ×1,12 |
| Dicas | 2 | 1 | 0 |
| "Como se diz…?" (português) | liberado | liberado | conta como ajuda, sem limite de uso |
| Cartão de correção durante a cena | sim (conforme o modo) | sim (conforme o modo) | não: só no fim |
| Parceiro | paciente, reformula fácil, pode devolver a forma certa de passagem | perguntas de seguimento novas | ritmo natural, uma interrupção educada ou mudança de assunto, empurra respostas vagas |
| Passa se | ≥ 2 das 3 tarefas | 3 tarefas | 3 tarefas |

A velocidade final da voz = fator do nível × ajuste do aluno (Lento 0,85 · Normal 1 · Rápido 1,15) × `RITMO` do nível CEFR da cena, limitada a 0,7–1,3.

Regra de subir e descer (ideia do Birdbrain, faixa do meio): passou → a próxima sugestão sobe um nível; não passou → repete o mesmo nível; não passou duas vezes seguidas no mesmo nível (>1) → sugere o nível de baixo.

## A lição do dia (15 minutos)

A página monta a lição a partir de `GET /api/ingles/hoje`:

| Etapa | Tempo | O que acontece |
|---|---|---|
| 1. Aquecimento | ~3 min | 4 a 6 itens vencidos do baralho, falados. Enquanto isso o servidor já carrega o modelo e aquece a voz |
| 2. Preparo | ~1,5 min | objetivo, cartão de 3 tarefas, 4 a 6 expressões (ouvir e dizer uma vez), 45 s para planejar (pode pular) |
| 3. Cena, 1ª passada | ~4,5 min | conversa com objetivo e lacuna de informação, no nível sugerido |
| 4. Revisão | ~2 min | os 3 erros principais, cada um dito certo em voz alta; "Por quê?" sob demanda |
| 5. Cena, 2ª passada | ~3,5 min | a mesma cena um nível acima (outro interlocutor, outra voz); se já estava no 3, a próxima cena no nível 1 |
| 6. Fechamento | ~0,5 min | minutos de voz, erros consertados, itens novos no baralho, sequência, próximo passo |

Sem itens vencidos, o aquecimento é pulado. Num dia ruim, 5 respostas de baralho já contam como **dia leve** (mantém a sequência).

## Correção em camadas

1. Nada de correção falada durante a cena. O parceiro pode devolver a forma certa de passagem, sem apontar ("Oh, you're 30?").
2. Cartão silencioso com no máximo 2 itens por fala (já é assim no esquema).
3. **Alvos da semana**: os 1 ou 2 tipos de erro mais frequentes do aluno nos últimos 14 dias (fora `unnatural`). Erro de um tipo-alvo ganha "Diga certo" no cartão; dizer certo vale ponto ("erro consertado").
4. No fim da passada, os **3 erros principais** (prioridade: alvo, recorrente, o resto na ordem), cada um precisa ser dito certo em voz alta (pode pular depois de 2 tentativas). A explicação só aparece com "Por quê?".
5. Três modos (ajuste do aluno): **Suave** (cartões só no fim), **Padrão** (cartão e fim; "Diga certo" só nos alvos), **Rigoroso** (cartão em toda fala e "Diga certo" em todo erro). No nível 3, sempre só no fim.
6. Corrigir nunca tira ponto. O bônus de "fala sem erro" da v1 vira bônus de "erro consertado".
7. Pronúncia sem nota. A transcrição da fala aparece; se o reconhecedor errou, o aluno pode marcar "Acertei" no baralho.
8. O corretor devolve também `perdido` (o aluno parece não ter entendido): aí a próxima fala do parceiro reformula mais simples e devagar. Sem chamada extra: palavras como "sorry?", "slower", "what do you mean", "repeat" ou trechos em português fazem o mesmo na hora.

## Baralho (repetição espaçada)

- Itens vêm das correções (`dito` → `certo`, com `tipo` e `explicacao`) e, opcionalmente, das expressões das cenas feitas. Duplicata (mesmo `certo` normalizado) não entra de novo: soma uma falha no item que já existe.
- Caixas de Leitner 0 a 6 com intervalos 0, 1, 2, 4, 8, 16, 32 dias (intervalos iguais ou crescentes rendem o mesmo segundo Kim & Webb 2022; crescentes poupam tempo). Acertou: sobe uma caixa. Errou: volta para a caixa 1 (amanhã).
- Na revisão aparece "Você disse: «I have 30 years»" e o aluno **fala** a forma certa. O servidor compara a transcrição com `certo` (palavras normalizadas; acerto se a sobreposição for alta o bastante, por exemplo ≥ 0,8 das palavras de `certo`, na ordem). O aluno pode corrigir o veredito ("Acertei"/"Errei"), porque o reconhecedor erra.
- Na migração, os últimos erros da v1 (únicos, até 60) entram no baralho vencidos hoje. Teto de 400 itens (saem os de caixa mais alta e mais antigos).

## Conversa livre com memória (Sam)

- Personagem fixa: **Sam**, amigo que trabalha com tecnologia em Toronto, curioso, conversa de igual para igual. 5 a 10 minutos, sem tarefas, sem cartão durante (os erros aparecem no fim e vão para o baralho).
- Memória: ao concluir, uma chamada extrai da conversa até 5 fatos curtos sobre o aluno (em inglês), que somam à memória (sem duplicata, teto de 40). Os fatos entram na instrução do Sam na próxima vez ("Things you remember about him"). O aluno vê e apaga cada fato na tela.

## Banco de histórias STAR

STAR (situação, tarefa, ação, resultado) é um formato para responder a perguntas comportamentais de entrevista.

- O aluno cadastra de 8 a 12 histórias (título e notas, em português ou inglês) de projetos próprios.
- Treino em 3 rodadas com tempo decrescente: 3 min, 2 min, 1 min e meio, cada uma com um entrevistador diferente. Modo **monólogo**: a página transcreve os trechos (pelo `/ouvir`) e só manda a história inteira quando o aluno toca "Terminei" ou o tempo acaba; o entrevistador faz uma pergunta de seguimento; o aluno responde; acabou a rodada.
- O nível da história é a última rodada feita dentro do tempo (0 a 3). A lista de "prontidão para entrevista" conta histórias no nível 3 e semanas de entrevista com as cenas no nível 3.

## Meta, sequência e pontos

- **Meta do dia**: 15 minutos de lição **ou** 5 minutos da própria voz, o que vier primeiro. O aluno pode trocar para 10, 20 ou 30 minutos (a meta de voz é um terço disso).
- Tempo de voz: o servidor soma a duração do áudio que recebe (`/conversar`, `/ouvir`). Tempo de lição: soma, por passada concluída ou abandonada, o tempo desde o início (teto de 20 min por passada), mais 20 s por resposta de baralho.
- **Sequência**: dias com a meta ou com dia leve. Até **2 congelamentos automáticos por semana** (ISO) cobrem dias perdidos. É calculada, não gravada. O dia de hoje ainda não quebra a sequência.
- **Pontos** (calculados no servidor): 1 por 5 s da própria voz (teto de 12 por fala), passada concluída 10 × nível (+10 se passou), erro consertado 5, acerto no baralho 3. Patentes como na v1.
- Comemoração curta aos 3, 7, 14 e 30 dias de sequência, ao fechar uma semana e quando uma história chega ao nível 3. Nada de ligas, corações, gemas ou notificações insistentes.

## Medição

Por passada: segundos de voz, palavras, falas, palavras por minuto de voz, erros por 100 palavras, erros consertados, tarefas, se passou. Ficam no progresso (últimas 300 passadas) e alimentam a tela Progresso (minutos de voz por semana nas últimas 8 semanas, tendência de palavras por minuto e de erros por 100 palavras).

**Prova do mês** (e prova de entrada): três tarefas iguais sempre, nas mesmas condições: (1) 2 minutos sobre um projeto próprio, (2) 1 minuto e meio contando o último fim de semana, (3) três perguntas fixas de recrutador. Mede palavras por minuto, tamanho médio dos trechos sem pausa, erros por 100 palavras. O histórico aparece num gráfico simples.

Qualidade do tutor (para quem desenvolve): contagem de "Me cortou", dicas e "Como se diz" usados, perguntas repetidas do parceiro.

## Voz e turno

- Botões: **Segurar** (para de ouvir, a conversa continua), **Apertar para falar** com o mesmo peso do mãos livres (oferecido depois de 2 "Me cortou"), **Me cortou** (registra e, a partir do segundo na passada, oferece apertar para falar), velocidade Lento/Normal/Rápido (ajuste guardado), **Escrever** no lugar de falar, **Dica**, **Como se diz…?**, **Encerrar**.
- iPhone: a lição começa com um toque (destrava o áudio); `navigator.wakeLock` enquanto a lição está aberta; quando a aba sai da frente, a escuta pausa e aparece "Pausado — toque para continuar". Conversa com a tela travada não é meta.
- O fim da fala continua pelas pausas da v1. O Smart Turn v3 (modelo que decide se a pessoa terminou de falar) ficou para depois, medido com voz humana.

## Formato do progresso v2 (`chat-ingles.json`)

```js
{
  versao: 2, inicio, xp,
  missoes: { [id]: { nivel: 0..3, vezes, feita, ultima, falhas: { [nivel]: n } } },
  dias: { [AAAA-MM-DD]: { xp, falas, vozSeg, sessaoSeg, baralho } },
  erros: [...],            // como na v1, últimos 300
  baralho: [{ id, dito, certo, explicacao, tipo, origem, missao, caixa, proxima, acertos, falhas, criado }],
  ajustes: { correcao: 'suave'|'padrao'|'rigoroso', velocidade: 'lento'|'normal'|'rapido', voz, maosLivres, metaMin },
  memoria: { fatos: [string] },
  historias: [{ id, titulo, notas, nivel, vezes, ultima }],
  passadas: [{ quando, tipo: 'cena'|'livre'|'historia'|'prova', missao, nivel, vozSeg, palavras, falas, erros, consertados, objetivos, passou, ajudas }],
  provas: [{ quando, tarefas: [{ id, vozSeg, palavras, ppm, trechoMedio, errosPor100 }] }],
  metricas: { cortes, dicas, comoSeDiz, perguntasRepetidas }
}
```

`limparProgresso` aceita v1 e v2 e sempre devolve v2. O progresso é dado pessoal do aluno: quem mantém o programa confere só por contagens.

## API (`/api/ingles/...`)

Rotas da v1 que continuam: `GET /` (agora com a trilha v2, o progresso v2 e o resumo), `POST /ouvir`, `POST /conversar`, `POST /falar`, `POST /iniciar`, `POST /responder`, `POST /corrigir`, `POST /sair`, `POST /concluir`.

Mudanças e rotas novas:

- `GET /hoje` → `{ baralho: [itens vencidos, até 6], passadas: [{ missao, nivel }, { missao, nivel }], semana: { numero, unidade, titulo, trilha }, meta: { vozSeg, sessaoSeg, metaVozSeg, metaSessaoSeg, cumprida, leve }, sequencia: { dias, congelamentosUsados } }`.
- `POST /iniciar { tipo: 'cena', missao, nivel }` | `{ tipo: 'livre' }` | `{ tipo: 'historia', historia, rodada }` → `{ sessao, tipo, missao?, nivel?, papel, abertura, voz, velocidade, dicas, expressoes, tarefas, tempoLimiteSeg?, estado }`. Nível fechado → 403.
- `POST /dica { sessao }` → `{ dica, restantes }` (uma frase em inglês que o aluno poderia dizer agora); acima do limite → 409.
- `POST /comodizer { sessao?, texto }` → `{ ingles, nota? }` (português para inglês, curto).
- `POST /corte { sessao }` → `{ cortes, sugerirApertar }`.
- `POST /corrigir` → como na v1, mais `mostrar` (cartão agora ou só no fim), `alvo` por erro e `perdido`.
- `POST /consertar { sessao?, certo, fala }` → `{ acertou, semelhanca }` (dizer certo um erro do cartão ou da revisão; acerto vale ponto uma vez por erro).
- `POST /concluir` → `{ passou, nivel, melhorNivel, tresErros, vozSeg, palavras, ppm, errosPor100, consertados, xp, meta, sequencia, marcos, abriu, proxima, resumo }`. Livre: extrai e grava a memória. História: grava o nível da história.
- `GET /baralho` → `{ vencidos, total, porCaixa }`; `POST /baralho/responder { id, fala?, veredito?: 'acertei'|'errei' }` → `{ acertou, esperado, caixa, proxima }`.
- `GET /memoria`, `DELETE /memoria/:indice`.
- `GET /historias`, `POST /historias`, `PUT /historias/:id`, `DELETE /historias/:id`.
- `POST /prova { tarefas: [{ id, texto, vozSeg, trechos: [palavras por trecho] }] }` → métricas gravadas; `GET /progresso` → passadas resumidas por semana, provas, prontidão.
- `PUT /ajustes { correcao?, velocidade?, voz?, maosLivres?, metaMin? }`.

Toda rota que escreve recusa corpo inválido com 400 e mensagem em português. Nenhuma rota nova recebe áudio: o áudio continua só em `/ouvir` e `/conversar` (a lista de envios binários do `servidor.mjs` não muda).

## Fora desta versão

Smart Turn v3, pontuação de pronúncia, conversa com a tela travada, ligas e notificações push.
