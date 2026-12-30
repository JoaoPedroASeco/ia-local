'use strict'
// Módulo 5: da trilha à vaga (semana 15).

PLANO.modulos.push({
  id: 'm5',
  titulo: 'Da trilha à vaga',
  resumo: 'Uma semana para transformar os quatro projetos em portfólio, currículo, treino de entrevista e uma rotina de candidaturas.',
  projeto: 'Portfólio fechado, currículo com números e dez candidaturas enviadas.',
  semanas: [
    {
      titulo: 'Portfólio, currículo e entrevistas',
      aulas: [
        {
          id: 'm5s15a1', titulo: 'Portfólio que se lê em dois minutos',
          objetivo: 'Deixar os quatro repositórios prontos para quem tem pouco tempo.',
          conceitos: ['Quem avalia lê o começo do README e olha uma demonstração.', 'Um número por projeto, logo no topo.', 'Instruções para rodar que funcionam do zero.'],
          pratica: ['Reescreva o topo de cada README: o que é, o número e a demonstração.', 'Teste as instruções de cada um numa pasta limpa.', 'Fixe os quatro no seu perfil do GitHub.', 'Escreva o README do perfil.'],
          entrega: 'Quatro repositórios revisados e o perfil arrumado.',
          perguntas: ['O que alguém entende do seu projeto em 30 segundos?', 'Qual README ainda não tem número?'],
          caso: 'Os READMEs do ia-local abrem com o que foi medido e onde, antes de qualquer explicação.',
        },
        {
          id: 'm5s15a2', titulo: 'Currículo e perfil com resultado medido',
          objetivo: 'Escrever experiência de IA como resultado, não como lista de ferramentas.',
          conceitos: ['Verbo, o que fez, e o número.', 'Palavras das vagas: RAG, avaliação, agentes, MCP, produção.', 'Projeto próprio conta quando tem medição.'],
          pratica: ['Escreva seis linhas de currículo, uma ou duas por projeto, cada uma com número.', 'Atualize o LinkedIn com as mesmas linhas.', 'Peça ao tutor para criticar como recrutador técnico.', 'Reescreva.'],
          entrega: 'Currículo e perfil atualizados.',
          perguntas: ['Qual linha sua não tem número?', 'O que sua primeira linha diz sobre o tipo de vaga que você quer?'],
          caso: 'Exemplo daqui: "medi três agentes de código em 45 execuções com testes escondidos; o melhor resolveu 15 de 15 lendo metade dos tokens".',
        },
        {
          id: 'm5s15a3', titulo: 'Treino de entrevista técnica',
          objetivo: 'Responder em voz alta as perguntas que mais aparecem.',
          conceitos: ['Resposta em três partes: o conceito, a troca e um caso seu.', 'Dizer "não sei, eu conferiria assim" é resposta boa.', 'Exemplos dos seus projetos valem mais que definição.'],
          pratica: ['Peça ao tutor 20 perguntas: RAG, avaliação, agentes, MCP, produção e segurança.', 'Responda cada uma em até 2 minutos.', 'Anote as cinco em que você travou.', 'Estude e responda de novo.'],
          entrega: 'Lista das 20 perguntas com a sua resposta resumida.',
          perguntas: ['Em que assunto você ainda trava?', 'Qual caso seu serve para mais perguntas?'],
          caso: 'Cada "caso real" das aulas anteriores é uma história pronta para entrevista.',
        },
        {
          id: 'm5s15a4', titulo: 'Desenho de sistema com IA',
          objetivo: 'Desenhar um sistema ao vivo, explicando as trocas.',
          conceitos: ['Começar pelos requisitos e pelo que será medido.', 'Componentes, fluxo de dados, falhas e custo.', 'Dizer o que você deixaria para depois.'],
          pratica: ['Faça com o tutor: assistente de atendimento com base de conhecimento.', 'Faça outra: agente que resolve tarefas num repositório.', 'Em cada uma, desenhe e fale por 20 minutos.', 'Peça a crítica e refaça o ponto mais fraco.'],
          entrega: 'Dois desenhos com as decisões e as trocas anotadas.',
          perguntas: ['O que você pergunta antes de desenhar?', 'Como você avaliaria o sistema que desenhou?'],
          caso: 'O desenho da plataforma daqui: portaria, um processo por modelo, plano, ajuste e portão, com o motivo de cada peça.',
        },
        {
          id: 'm5s15a5', titulo: 'Plano de candidaturas',
          objetivo: 'Sair com candidaturas enviadas e uma rotina para as próximas.',
          conceitos: ['Nomes de vaga: engenheiro de IA, de LLM, de IA generativa, de produto com IA.', 'Mensagem curta, com o projeto que casa com a vaga.', 'Rotina semanal e acompanhamento.'],
          pratica: ['Liste 10 vagas que casam com os seus projetos.', 'Escreva uma mensagem para cada, citando um projeto e um número.', 'Envie as 10.', 'Monte a planilha de acompanhamento e a rotina da semana.'],
          entrega: 'Dez candidaturas enviadas e a planilha de acompanhamento.',
          perguntas: ['Qual projeto casa com cada tipo de vaga?', 'Qual a sua meta de candidaturas por semana?'],
          caso: 'Você chega aqui com quatro projetos publicados, cada um com medição e com o que não foi provado.',
        },
      ],
    },
  ],
})
