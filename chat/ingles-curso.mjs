// Curso de inglês conversacional: 5 estágios, 15 unidades, 60 missões de conversa.
// Cada missão é uma cena: o modelo local faz um papel, puxa conversa e pergunta; o aluno responde falando.
// A quarta missão de cada unidade é o desafio: passar nele com 2 estrelas abre a unidade seguinte, e ele
// fica sempre aberto, para quem já sabe pular etapas.
//
// O que está em inglês vai para o modelo (papel, cenário, abertura) ou é para o aluno dizer (frases).
// O que está em português aparece na tela (título e objetivos). Os objetivos também vão para o modelo,
// que marca quais o aluno cumpriu: são sempre três, com as letras a, b e c.

/** Como o parceiro de conversa deve falar em cada nível. */
export const NIVEIS = {
  A2: 'Use short, simple sentences and very common words. Speak slowly and clearly. Avoid idioms and phrasal verbs.',
  B1: 'Use everyday language at a clear, normal pace. Connected but simple sentences. Very few idioms.',
  B2: 'Speak naturally, like with a colleague: normal pace, some idioms and phrasal verbs.',
  C1: 'Speak like a native professional: fast, idiomatic, with nuance. Challenge vague answers.',
}

const missao = (id, titulo, nivel, papel, cenario, abertura, objetivos, frases, turnos = 5, desafio = false) =>
  ({ id, titulo, nivel, papel, cenario, abertura, objetivos, frases, turnos, desafio })
const desafio = (id, titulo, nivel, papel, cenario, abertura, objetivos, turnos = 7) =>
  missao(id, titulo, nivel, papel, cenario, abertura, objetivos, [], turnos, true)

export const CURSO = {
  titulo: 'Inglês para trabalhar e morar fora',
  meta: 'Conversar sem travar em entrevistas, no trabalho e no dia a dia de um país de língua inglesa.',
  estagios: [
    {
      id: 'e1', titulo: 'Primeiros passos', resumo: 'Apresentar-se, falar da rotina e resolver o básico na rua.',
      unidades: [
        { id: 'e1u1', titulo: 'Apresentações', missoes: [
          missao('e1u1m1', 'Prazer em conhecer', 'A2', 'Emma, a friendly coworker', 'It is his first day at a tech company in Toronto. You meet him in the office kitchen.', "Hi! I don't think we've met. I'm Emma. What's your name?",
            ['Dizer seu nome e de onde você é', 'Dizer há quanto tempo trabalha com programação', 'Fazer uma pergunta de volta para a Emma'],
            ['Nice to meet you.', "I've been working as a developer for six years.", 'What about you?']),
          missao('e1u1m2', 'De onde você é', 'A2', 'Liam, a curious teammate', 'Lunch break at the office. You have never been to Brazil and want to know about the city he comes from.', "So, you're from Brazil, right? Which part of Brazil are you from?",
            ['Descrever sua cidade: tamanho, clima, o que tem', 'Dizer do que gosta e do que não gosta de lá', 'Comparar com o lugar onde quer morar'],
            ["It's a big city in the northeast of Brazil.", "It's known for its food.", 'The weather is much hotter than here.']),
          missao('e1u1m3', 'O que você faz', 'A2', 'Sophie, a designer you meet at a tech meetup', 'A tech meetup. You are a designer and do not know much about programming.', 'Nice to meet you! So, what do you do for work?',
            ['Explicar seu trabalho em palavras simples', 'Dizer com quais tecnologias trabalha', 'Contar o que mais gosta no trabalho'],
            ["I'm a software developer.", 'I build web and mobile apps.', 'What I like most is solving problems.']),
          desafio('e1u1m4', 'Primeiro dia no escritório', 'A2', 'Karen, the HR manager', 'Onboarding on his first day. Ask about him, his background and how he is settling in.', 'Welcome aboard! Before we start the paperwork, tell me a little about yourself.',
            ['Apresentar-se em três ou quatro frases seguidas', 'Falar da sua experiência e das tecnologias', 'Perguntar algo sobre a empresa ou o time']),
        ] },
        { id: 'e1u2', titulo: 'Rotina e dia a dia', missoes: [
          missao('e1u2m1', 'Sua rotina', 'A2', 'Noah, a teammate', 'Coffee break. You are comparing routines because the team works across time zones.', "I'm trying to find a good time for our meetings. What does a normal workday look like for you?",
            ['Descrever seu dia do começo ao fim, com horários', 'Usar usually, always ou sometimes', 'Dizer o que faz depois do trabalho'],
            ['I usually start at nine.', 'I take a break around noon.', 'After work, I go to the gym.']),
          missao('e1u2m2', 'Planos para o fim de semana', 'A2', 'Olivia, a coworker', 'Friday afternoon at the office.', 'Finally Friday! Do you have any plans for the weekend?',
            ['Contar dois planos usando going to', 'Perguntar os planos dela ou convidá-la para algo', 'Reagir ao que ela contar'],
            ["I'm going to visit some friends.", 'I might go hiking if the weather is good.', 'That sounds fun!']),
          missao('e1u2m3', 'Como foi o fim de semana', 'A2', 'Ethan, a coworker', 'Monday morning, a few minutes before the stand-up meeting.', 'Morning! How was your weekend? Did you do anything fun?',
            ['Contar o que fez usando o passado', 'Dar um detalhe: com quem, onde, como foi', 'Perguntar do fim de semana dele'],
            ['I went to the beach with my family.', 'It was really relaxing.', 'How about yours?']),
          desafio('e1u2m4', 'Papo no café', 'A2', 'Grace, a senior engineer from another team', 'You meet at the coffee machine and chat for a few minutes about work and life.', "Hey, you're the new developer, right? How are you finding it so far?",
            ['Falar do presente, do passado e de um plano futuro', 'Manter a conversa sem respostas de uma palavra', 'Fazer duas perguntas para ela']),
        ] },
        { id: 'e1u3', titulo: 'Sobrevivência', missoes: [
          missao('e1u3m1', 'Pedir comida', 'A2', 'a barista at a busy café', 'He is ordering breakfast. Ask about size, milk, for here or to go, and offer something extra.', 'Hi there! What can I get for you today?',
            ['Pedir uma bebida e algo para comer com educação', 'Responder sobre tamanho e se é para viagem', 'Perguntar o preço ou pedir a conta'],
            ['Could I have a medium latte, please?', 'For here, please.', 'How much is it?']),
          missao('e1u3m2', 'Pedir informação na rua', 'A2', 'a local person on the street', 'He is lost downtown and needs to get to the central train station. Give directions with two or three steps.', 'You look a bit lost. Can I help you?',
            ['Explicar aonde quer ir', 'Confirmar o caminho repetindo as instruções', 'Perguntar quanto tempo leva ou que transporte pegar'],
            ['Excuse me, how do I get to the train station?', 'So I turn left at the traffic lights, right?', 'How long does it take on foot?']),
          missao('e1u3m3', 'Comprar um chip de celular', 'A2', 'a salesperson at a mobile phone store', 'He just arrived in the country and needs a SIM card with a data plan. Offer two plans.', 'Hello! Are you looking for a phone or a plan today?',
            ['Explicar o que precisa', 'Perguntar o preço e o que está incluído', 'Dizer por quanto tempo fica e escolher um plano'],
            ['I need a SIM card with a data plan.', "What's included in this plan?", "I'll take the monthly one."]),
          desafio('e1u3m4', 'Imigração no aeroporto', 'A2', 'an immigration officer at the airport', 'Passport control. Be polite but direct. Ask the purpose of the visit, how long he will stay, where he will stay and what he does for work.', 'Good afternoon. Passport, please. What is the purpose of your visit?',
            ['Dizer o motivo da viagem e por quanto tempo fica', 'Dizer onde vai ficar e no que trabalha', 'Responder em frases completas, sem travar'], 6),
        ] },
      ],
    },
    {
      id: 'e2', titulo: 'Trabalho em inglês', resumo: 'Reuniões, revisão de código e conversa com time e gestor.',
      unidades: [
        { id: 'e2u1', titulo: 'Reuniões', missoes: [
          missao('e2u1m1', 'Reunião diária', 'B1', 'Priya, the team lead running the daily stand-up', 'Remote stand-up meeting. Ask what he did yesterday, what he is doing today and whether anything is blocking him. Ask one follow-up question.', "Good morning, everyone. Let's start with you. What did you work on yesterday?",
            ['Dizer o que fez ontem, no passado', 'Dizer o que vai fazer hoje', 'Explicar um bloqueio e pedir ajuda'],
            ['Yesterday I finished the login screen.', "Today I'm going to work on the tests.", "I'm blocked by the API. Could someone take a look?"]),
          missao('e2u1m2', 'Pedir ajuda e esclarecer', 'B1', 'Daniel, a senior developer', 'He does not understand a task. Give a slightly vague explanation first, so he has to ask you to clarify.', 'Sure, I have a few minutes. What do you need help with?',
            ['Explicar o que não entendeu', 'Pedir para repetir ou explicar de outro jeito', 'Confirmar o que entendeu com suas palavras'],
            ["I'm not sure I understand this part.", 'Could you say that again, please?', 'So, just to confirm, you want me to...']),
          missao('e2u1m3', 'Explicar um defeito', 'B1', 'Hannah, a QA engineer', 'You found a bug in his feature and want to know what happened and when it will be fixed.', "Hey, I found something weird on the checkout page. Do you know what's going on?",
            ['Descrever o que acontece e o que deveria acontecer', 'Explicar a causa provável', 'Dizer quando e como vai corrigir'],
            ['It works on my machine, but it fails in production.', 'The problem is caused by a missing validation.', "I'll have a fix ready by tomorrow."]),
          desafio('e2u1m4', 'Planejamento da sprint', 'B1', 'Marcus, the product manager', 'Sprint planning. You want a big feature done in one week. Push back a little when he gives estimates.', 'We need the new dashboard by next Friday. Can you get it done in a week?',
            ['Dar uma estimativa e justificar', 'Discordar com educação', 'Propor uma alternativa: dividir ou reduzir o escopo']),
        ] },
        { id: 'e2u2', titulo: 'Código e colaboração', missoes: [
          missao('e2u2m1', 'Revisão de código', 'B1', 'Aiden, a teammate reviewing his pull request', 'Video call about his pull request. Question two of his decisions: one very long function and no tests.', 'Thanks for the PR. I have a couple of questions. Why did you put all the logic in one function?',
            ['Explicar uma decisão técnica', 'Aceitar uma crítica e dizer o que vai mudar', 'Defender um ponto com um argumento'],
            ["That's a fair point.", 'I did it that way because it was simpler to test.', "I'll split it into smaller functions."]),
          missao('e2u2m2', 'Explicar a sua stack', 'B1', 'Chloe, a new teammate', 'You just joined and ask him to explain the project tech stack and why each piece was chosen.', "I'm still getting to know the project. Could you walk me through the tech stack?",
            ['Listar as tecnologias e o papel de cada uma', 'Explicar por que uma delas foi escolhida', 'Citar um problema ou limite'],
            ['We use React on the front end and Node on the back end.', 'We chose it because the team already knew it.', 'The main drawback is...']),
          missao('e2u2m3', 'Programar em par', 'B1', 'Ben, his pair programming partner', 'Pair programming. Ask him to explain what he is doing while he writes a function that filters a list of users.', "Okay, you drive and I'll watch. Can you talk me through what you're doing?",
            ['Narrar o que está fazendo, passo a passo', 'Explicar por que escolheu uma abordagem', 'Pedir a opinião do parceiro'],
            ["First, I'm going to loop through the list.", 'Then I check whether the user is active.', 'What do you think? Does that make sense?']),
          desafio('e2u2m4', 'Produção caiu', 'B1', 'Rachel, the on-call engineering manager', 'Incident call. The website is down and customers are complaining. Ask fast, direct questions about status, cause and next steps.', 'The site has been down for ten minutes. What do we know so far?',
            ['Dar a situação atual em frases curtas e claras', 'Dizer a causa provável e o que já foi tentado', 'Dizer o próximo passo e quando dará notícia'], 6),
        ] },
        { id: 'e2u3', titulo: 'Comunicação no time', missoes: [
          missao('e2u3m1', 'Conversa com o time remoto', 'B1', 'Yuki, a teammate in Japan', 'The first minutes of a video call, before the meeting starts. Make small talk about time zones, weather and the weekend.', 'Hi! Can you hear me okay? What time is it over there?',
            ['Conversar sobre hora, clima e rotina', 'Mostrar interesse com perguntas', 'Encerrar o papo e puxar o assunto da reunião'],
            ["It's eight in the morning here.", "How's the weather over there?", 'Shall we get started?']),
          missao('e2u3m2', 'Atualizar o gestor', 'B1', 'Laura, his manager', 'Weekly check-in. You want a clear status of his project: what is done, what is late and what he needs.', 'Thanks for joining. So, where are we with the project?',
            ['Resumir o que está pronto e o que falta', 'Dar uma má notícia com clareza', 'Pedir algo de que precisa'],
            ["We're on track with the first part.", 'Unfortunately, the integration is taking longer than expected.', "I'd need one more developer to finish on time."]),
          missao('e2u3m3', 'Dizer não', 'B1', 'Tom, a colleague from another team', 'You ask him to take an urgent extra task this week, but he is already overloaded. Insist a little before accepting his answer.', "Hey, I know you're busy, but could you help me with this report by Thursday?",
            ['Recusar com educação e dar o motivo', 'Oferecer uma alternativa', 'Manter o tom cordial até o fim'],
            ["I'd love to help, but I'm at full capacity this week.", 'Could it wait until next Monday?', 'Maybe someone else on the team can help.']),
          desafio('e2u3m4', 'Reunião com o gestor', 'B1', 'Laura, his manager', 'Quarterly one-on-one. Give him feedback (good work, but he should speak up more in meetings) and ask about his career goals.', 'I wanted to talk about how things are going. How do you feel about the last three months?',
            ['Falar das suas conquistas com exemplos', 'Responder a uma crítica sem ficar na defensiva', 'Dizer seus objetivos de carreira e do que precisa']),
        ] },
      ],
    },
    {
      id: 'e3', titulo: 'Entrevistas', resumo: 'Triagem com recrutador, perguntas comportamentais e conversa técnica.',
      unidades: [
        { id: 'e3u1', titulo: 'Triagem com o recrutador', missoes: [
          missao('e3u1m1', 'Fale sobre você', 'B1', 'Jessica, a recruiter at a Canadian tech company', 'First phone screen. Ask him to introduce himself, then ask follow-up questions about his experience.', 'Thanks for taking the time to talk today. To start, could you tell me a bit about yourself?',
            ['Apresentar-se em quatro a seis frases: presente, passado e futuro', 'Citar um resultado com número', 'Ligar sua experiência à vaga'],
            ["I'm a software developer with six years of experience.", "Most recently, I've been working on...", "I'm looking for a role where I can..."], 6),
          missao('e3u1m2', 'Por que esta empresa', 'B1', 'Jessica, a recruiter', 'Ask why he wants to leave his current job, why this company and why now.', 'So, what made you start looking for a new opportunity?',
            ['Explicar por que quer mudar, sem falar mal do emprego atual', 'Dizer o que atrai nesta empresa', 'Dizer o que procura no próximo trabalho'],
            ["I'm looking for new challenges.", 'What attracts me to your company is...', 'I want to grow as an engineer.'], 6),
          missao('e3u1m3', 'Visto, mudança e salário', 'B1', 'Jessica, a recruiter', 'The logistics part of the screen: location, visa sponsorship, notice period and salary expectations.', "Let's talk logistics. Where are you based, and would you need visa sponsorship?",
            ['Explicar sua situação de visto e a disposição para mudar', 'Dizer seu aviso prévio e quando pode começar', 'Falar de salário dando uma faixa'],
            ["I'm based in Brazil and I would need sponsorship.", 'I could start in about two months.', "I'm looking for something in the range of..."], 6),
          desafio('e3u1m4', 'Triagem completa', 'B1', 'Michael, a senior recruiter', 'A full recruiter screen: introduction, motivation, experience highlights, logistics, and time for his questions at the end.', 'Hi, this is Michael from the talent team. Is now still a good time to talk?',
            ['Apresentar-se e explicar sua motivação', 'Responder sobre visto, prazo e salário sem hesitar', 'Fazer duas boas perguntas ao recrutador'], 8),
        ] },
        { id: 'e3u2', titulo: 'Perguntas comportamentais', missoes: [
          missao('e3u2m1', 'Um projeto de que você se orgulha', 'B2', 'Andrea, an engineering manager', 'Behavioral interview. Ask about a project he is proud of and dig into his personal contribution, the challenges and the results.', "Tell me about a project you're really proud of. What was your role?",
            ['Contar a situação e a sua tarefa', 'Descrever o que você fez, dizendo I e não we', 'Dar o resultado com um número ou efeito concreto'],
            ['The goal was to...', 'I was responsible for...', 'As a result, we reduced the time by twelve percent.'], 6),
          missao('e3u2m2', 'Um conflito', 'B2', 'Andrea, an engineering manager', 'Ask about a time he disagreed with a teammate or manager, how he handled it and what happened.', 'Tell me about a time you disagreed with someone at work. How did you handle it?',
            ['Descrever o desacordo sem culpar a outra pessoa', 'Explicar o que você fez para resolver', 'Dizer o que aprendeu'],
            ['We had different opinions about...', 'I suggested we look at the data together.', 'In the end, we agreed to...'], 6),
          missao('e3u2m3', 'Um erro', 'B2', 'Andrea, an engineering manager', 'Ask about a mistake or failure, what he learned and what he does differently now.', 'Can you tell me about a mistake you made and what you learned from it?',
            ['Assumir o erro com clareza', 'Explicar o que fez para consertar', 'Dizer o que mudou no seu jeito de trabalhar'],
            ['I underestimated how long it would take.', 'I took responsibility and told the team right away.', 'Since then, I always...'], 6),
          desafio('e3u2m4', 'Rodada comportamental', 'B2', 'David, a director of engineering', 'A behavioral round with three questions in a row: a project he is proud of, a conflict, and a failure. Ask sharp follow-up questions.', "I have three questions for you today. First: what's the most impactful thing you've built?",
            ['Responder as três com situação, ação e resultado', 'Usar números em pelo menos uma resposta', 'Dar respostas de quatro a oito frases, sem se perder'], 8),
        ] },
        { id: 'e3u3', titulo: 'Conversa técnica', missoes: [
          missao('e3u3m1', 'Explicar um conceito', 'B2', 'Nina, a non-technical product manager', 'Technical communication interview. Ask him to explain what RAG (retrieval-augmented generation) is, in simple words, and why it matters.', "I keep hearing about RAG. Can you explain it to me like I'm not an engineer?",
            ['Explicar o conceito com uma analogia simples', 'Dar um exemplo de uso', 'Citar um limite ou risco'],
            ['Think of it like an open-book exam.', 'For example, a support bot that reads your manuals.', 'The main limitation is...'], 6),
          missao('e3u3m2', 'A arquitetura do seu projeto', 'B2', 'Raj, a staff engineer', 'Technical interview. Ask him to walk through the architecture of a project he built, such as a web service or an internal tool, and question the trade-offs.', 'Pick a project you know well and walk me through its architecture.',
            ['Descrever os componentes e como se falam', 'Justificar uma decisão com uma medição', 'Dizer o que faria diferente hoje'],
            ['There are three main components.', 'We measured it and found that...', 'If I started again, I would...'], 6),
          missao('e3u3m3', 'Pensar em voz alta', 'B2', 'Elena, an interviewer in a live coding round', 'Coding interview. The problem: find two numbers in a list that add up to a target. Ask him to think aloud. Ask for reasoning, never for code.', "Here's the problem: given a list of numbers and a target, find two numbers that add up to the target. How would you approach it?",
            ['Repetir o problema e fazer uma pergunta de esclarecimento', 'Explicar uma solução simples e depois uma melhor', 'Falar de complexidade e de casos de borda'],
            ['Let me make sure I understand the problem.', 'A brute-force solution would be...', 'We can do better with a hash map.'], 6),
          desafio('e3u3m4', 'Desenho de sistema', 'B2', 'Raj, a staff engineer', "System design interview: design a customer-support chatbot that answers from the company's documents. Challenge his choices about retrieval, evaluation and cost.", "Let's design a support chatbot that answers questions using our internal documents. Where would you start?",
            ['Começar pelos requisitos e por como medir', 'Descrever os componentes e o fluxo', 'Discutir uma troca entre custo, latência e qualidade'], 8),
        ] },
      ],
    },
    {
      id: 'e4', titulo: 'Morar fora', resumo: 'Moradia, banco, saúde, serviços e vida social.',
      unidades: [
        { id: 'e4u1', titulo: 'Moradia e contas', missoes: [
          missao('e4u1m1', 'Visitar um apartamento', 'B1', 'Mr. Collins, a landlord showing an apartment', 'Apartment viewing. Describe the flat briefly and answer his questions about rent, bills and rules.', "Come on in! This is the living room. It's a one-bedroom flat. What would you like to know?",
            ['Perguntar o aluguel, as contas incluídas e a caução', 'Perguntar as regras: animais, contrato, prazo', 'Dizer o que achou e qual o próximo passo'],
            ['Are the bills included in the rent?', 'How much is the deposit?', "I'd like to think about it and get back to you."]),
          missao('e4u1m2', 'Abrir conta no banco', 'B1', 'a bank clerk', 'He wants to open his first bank account as a newcomer. Ask for ID, proof of address and what kind of account he needs.', 'Good morning! How can I help you today?',
            ['Dizer que quer abrir uma conta e por quê', 'Responder sobre documentos e endereço', 'Perguntar sobre taxas ou cartão'],
            ["I'd like to open a checking account.", "I just moved here, so I don't have proof of address yet.", 'Are there any monthly fees?']),
          missao('e4u1m3', 'Instalar a internet por telefone', 'B1', 'Sam, a customer service agent at an internet provider', 'Phone call. He wants to set up home internet. Ask for his name and address, offer two plans and schedule the installation.', 'Thank you for calling QuickNet. My name is Sam. How can I help you?',
            ['Explicar o que quer, por telefone', 'Soletrar seu nome ou confirmar o endereço', 'Combinar dia e horário da instalação'],
            ["I'd like to set up internet at my new place.", 'Let me spell that for you.', 'Is there anything available on Saturday morning?']),
          desafio('e4u1m4', 'Negociar o contrato', 'B1', 'Mr. Collins, the landlord', 'He wants the apartment, but the rent is above his budget and the lease is for 24 months. Be firm but open to a reasonable offer.', 'So, are you ready to sign? The rent is 2,100 a month on a two-year lease.',
            ['Fazer uma contraproposta com argumento', 'Negociar o prazo ou algo incluído', 'Fechar um acordo e confirmar os termos']),
        ] },
        { id: 'e4u2', titulo: 'Saúde e serviços', missoes: [
          missao('e4u2m1', 'Consulta médica', 'B1', 'Dr. Patel, a family doctor', "Doctor's appointment. Ask about his symptoms, how long he has had them, allergies and current medication.", "Hello, I'm Dr. Patel. What brings you in today?",
            ['Descrever os sintomas e há quanto tempo', 'Responder sobre alergias e remédios', 'Perguntar sobre o tratamento'],
            ["I've had a sore throat for three days.", "I'm allergic to penicillin.", 'How often should I take it?']),
          missao('e4u2m2', 'Na farmácia', 'B1', 'a pharmacist', 'He needs something for a headache and has a prescription to pick up. Ask questions and explain how to take the medicine.', 'Hi, how can I help you?',
            ['Pedir um remédio e explicar o que sente', 'Repetir como tomar, para confirmar', 'Perguntar sobre efeitos colaterais ou preço'],
            ['Do you have anything for a headache?', 'So I take one tablet twice a day?', 'Are there any side effects?']),
          missao('e4u2m3', 'Resolver uma cobrança', 'B1', 'a customer support agent at a phone company', 'Phone call. He was charged twice this month. Make him explain the problem clearly; offer a credit first, not a refund.', 'Thanks for holding. How can I help you today?',
            ['Explicar o problema com datas e valores', 'Pedir o reembolso com firmeza e educação', 'Confirmar o combinado e pedir um número de protocolo'],
            ['I was charged twice for the same month.', "I'd prefer a refund rather than a credit.", 'Could you give me a reference number?']),
          desafio('e4u2m4', 'Órgão do governo', 'B1', 'an officer at a government service office', 'He is applying for a social insurance number. Ask for documents, immigration status, address and employment details. Speak formally and a little fast.', 'Next, please. What can I do for you today?',
            ['Explicar o que precisa e sua situação no país', 'Responder sobre documentos, endereço e emprego', 'Pedir para repetir quando não entender e confirmar os próximos passos']),
        ] },
        { id: 'e4u3', titulo: 'Vida social', missoes: [
          missao('e4u3m1', 'Conhecer os vizinhos', 'B2', 'Margaret, an elderly neighbor', 'He just moved in and meets you in the hallway. You are chatty and curious, and you invite him for tea.', "Oh, hello! You must be the new neighbor. I'm Margaret from next door. When did you move in?",
            ['Apresentar-se e contar de onde veio', 'Perguntar sobre o bairro', 'Aceitar ou recusar um convite com educação'],
            ['I moved in last week.', 'Is there a good supermarket around here?', "That's very kind of you."]),
          missao('e4u3m2', 'Combinar um programa', 'B2', 'Jake, a friend from work', 'A call to make plans for Saturday night. Suggest a pub, then negotiate time and place.', 'Hey! A few of us are going out on Saturday. Are you in?',
            ['Aceitar e sugerir lugar ou horário', 'Negociar uma mudança no plano', 'Confirmar o que ficou combinado'],
            ["I'm in! What time were you thinking?", 'How about somewhere closer to downtown?', 'Sounds good. See you there at eight.']),
          missao('e4u3m3', 'Falar do Brasil', 'B2', 'Claire, a friend at a dinner', 'You ask about Brazil: food, culture, what he misses and what surprised him abroad.', "I've always wanted to visit Brazil. What do you miss the most?",
            ['Descrever algo da cultura brasileira', 'Comparar um costume nos dois países', 'Contar uma surpresa ou choque cultural'],
            ['What I miss the most is the food.', 'People here tend to be more reserved.', 'I was surprised that...']),
          desafio('e4u3m4', 'Jantar com amigos', 'B2', 'Claire and her friends at a dinner party (you speak for the group)', 'A relaxed dinner. Topics jump around: travel, food, work, a funny story. Ask for opinions and for a story.', "So, we were just talking about the worst trip we've ever had. Do you have a travel disaster story?",
            ['Contar uma história com começo, meio e fim', 'Dar uma opinião e justificar', 'Reagir às histórias dos outros e fazer perguntas'], 8),
        ] },
      ],
    },
    {
      id: 'e5', titulo: 'Fluência profissional', resumo: 'Convencer, negociar a oferta e conversar sem roteiro.',
      unidades: [
        { id: 'e5u1', titulo: 'Liderar e convencer', missoes: [
          missao('e5u1m1', 'Apresentar uma proposta', 'B2', 'Helen, the VP of engineering', 'He has five minutes to pitch a technical proposal, such as adopting automated evaluation for AI features. Ask about cost, risk and timeline.', 'You have five minutes. What are you proposing, and why should we do it now?',
            ['Abrir com a conclusão e o benefício', 'Responder sobre custo e risco com dados', 'Fechar com um pedido claro'],
            ['My recommendation is to...', 'The main benefit is...', 'What I need from you is...'], 6),
          missao('e5u1m2', 'Discordar de um sênior', 'B2', 'Viktor, a senior architect', 'Design review. You strongly defend rewriting the whole system. He thinks an incremental approach is better.', "Honestly, I think the only real option is a full rewrite. Don't you agree?",
            ['Discordar com respeito e sem recuar', 'Sustentar a posição com dois argumentos', 'Propor um caminho que os dois aceitem'],
            ["I see where you're coming from, but...", 'My concern with a full rewrite is...', 'What if we tried it on one module first?'], 6),
          missao('e5u1m3', 'Dar feedback', 'B2', 'Sam, a junior developer on his team', 'He needs to tell you that your recent pull requests have had many bugs and few tests. Get a little defensive at first.', 'You wanted to talk to me? Is something wrong?',
            ['Dar o feedback com exemplos concretos', 'Ouvir e reconhecer o lado dele', 'Combinar um plano de melhoria'],
            ["I've noticed that...", "I understand you've been under pressure.", "Let's agree on..."], 6),
          desafio('e5u1m4', 'Liderar a reunião', 'B2', 'three stakeholders in a meeting (you speak for them, one at a time)', 'He leads a decision meeting about delaying a product launch. The stakeholders disagree with each other. Interrupt sometimes.', "Okay, we're all here. You called this meeting, so go ahead.",
            ['Abrir com o objetivo e a pauta', 'Mediar um desacordo e resumir as posições', 'Fechar com decisão, responsáveis e prazos'], 8),
        ] },
        { id: 'e5u2', titulo: 'Oferta e negociação', missoes: [
          missao('e5u2m1', 'Receber a oferta', 'B2', 'Jessica, the recruiter', 'You call with a job offer: base salary, bonus, vacation days and start date. He should ask questions before answering.', "I have great news! We'd like to offer you the position. Do you have a few minutes to go over the details?",
            ['Agradecer e mostrar interesse, sem aceitar na hora', 'Perguntar sobre salário, bônus e benefícios', 'Pedir prazo para responder'],
            ["Thank you, I'm really excited about this.", 'Could you walk me through the full package?', 'Could I have until Friday to get back to you?'], 6),
          missao('e5u2m2', 'Negociar o salário', 'B2', 'Jessica, the recruiter', 'He wants a higher base salary. Say the budget is limited, then give some room if he argues well.', 'So, have you had time to think about the offer?',
            ['Fazer o pedido com um número e uma justificativa', 'Responder a um não sem desistir', 'Chegar a um acordo ou a um próximo passo'],
            ['Based on my experience and the market, I was expecting...', 'Is there any flexibility on the base salary?', "If we can get to that number, I'm ready to sign."], 6),
          missao('e5u2m3', 'Mudança e data de início', 'B2', 'Paul, from the HR relocation team', 'Call about relocation: visa process, flights, temporary housing and start date.', "Congratulations on the offer! Let's talk about your move. Have you ever relocated internationally before?",
            ['Perguntar sobre o visto e os prazos', 'Negociar apoio: moradia temporária, passagens', 'Combinar uma data de início realista'],
            ['How long does the visa process usually take?', 'Does the package cover temporary housing?', 'Realistically, I could start in March.'], 6),
          desafio('e5u2m4', 'Negociação final', 'B2', 'Helen, the VP of engineering', 'Final call before signing. You have a counter-offer and a deadline. Be friendly, but press for a decision today.', 'I hear you had some questions about the offer. We really want you on the team. What would it take?',
            ['Dizer o que precisa para aceitar, em ordem de prioridade', 'Trocar uma concessão por outra', 'Fechar confirmando todos os termos']),
        ] },
        { id: 'e5u3', titulo: 'Sem roteiro', missoes: [
          missao('e5u3m1', 'Debate', 'C1', 'Owen, a colleague who loves to argue', 'Lunch debate: will AI replace most software developers in ten years? Take the opposite side of whatever he says.', "Honestly, I think in ten years most developers will be out of a job because of AI. What's your take?",
            ['Defender uma posição com três argumentos', 'Rebater um contra-argumento', 'Conceder um ponto sem perder a posição'],
            ['I see it differently.', "That's true to some extent, but...", 'The way I see it,...'], 7),
          missao('e5u3m2', 'Contar uma história longa', 'C1', 'Maya, a podcast host', 'A podcast about people who moved abroad for work. Let him talk at length; ask only short follow-up questions.', 'Welcome to the show! Take us back to the beginning. How did your journey into tech start?',
            ['Falar várias frases seguidas, sem parar', 'Usar conectores: so, then, eventually, in the end', 'Fechar a história com uma lição'],
            ['It all started when...', 'Long story short,...', 'Looking back, I realize that...'], 7),
          missao('e5u3m3', 'Explicar para um leigo', 'C1', 'George, his 70-year-old neighbor', 'You ask what he actually does with artificial intelligence and whether it is dangerous. Interrupt with very basic questions.', 'My grandson says you work with artificial intelligence. What is that, exactly? Is it going to take over the world?',
            ['Explicar sem jargão', 'Usar uma comparação do dia a dia', 'Responder a uma preocupação com calma'],
            ["It's basically a program that learns from examples.", "It's a bit like...", "I wouldn't worry about that, because..."], 7),
          desafio('e5u3m4', 'Entrevista final', 'C1', 'a panel of two interviewers at a top tech company (you speak for both)', 'Final-round interview at native speed, mixing behavioral, technical and personal questions. Interrupt, change topic quickly and challenge vague answers.', "Thanks for coming in. We'll jump around a bit. First, why should we hire you over someone with ten years of experience here?",
            ['Responder com estrutura, mesmo sob pressão', 'Pedir esclarecimento quando a pergunta for confusa', 'Encerrar com perguntas fortes para os entrevistadores'], 8),
        ] },
      ],
    },
  ],
}

/** Lista plana, na ordem do curso, com o lugar de cada missão. */
export const MISSOES = CURSO.estagios.flatMap((e, ie) => e.unidades.flatMap((u, iu) => u.missoes.map((m, im) => ({ ...m, estagio: e.id, unidade: u.id, numeroEstagio: ie + 1, numeroUnidade: iu + 1, numeroMissao: im + 1 }))))
export const UNIDADES = CURSO.estagios.flatMap((e) => e.unidades)
export const missaoPorId = (id) => MISSOES.find((m) => m.id === id) ?? null
