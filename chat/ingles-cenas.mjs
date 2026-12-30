// Conteúdo extra das cenas do curso de inglês v2 (ver INGLES-V2.md).
//
// CENAS[id] completa cada missão de `ingles-curso.mjs` (todas as 60, desafios incluídos):
//   expressoes: 5 blocos prontos para dizer na cena ({ en, pt }); `en` é para ele falar, `pt` é a dica na tela;
//   segredo:    o que o personagem sabe e só conta se ele perguntar (lacuna de informação; só vai para o modelo);
//   outro:      outro interlocutor para o nível 2 da mesma cena ({ papel, abertura }), no formato de `papel`.
// SAM é o parceiro fixo da conversa livre; ENTREVISTADORES, os três das rodadas do banco de histórias STAR;
// PERGUNTAS_COMPORTAMENTAIS, as perguntas que eles fazem; PROVA, a prova do mês (sempre igual).
//
// O que está em inglês vai para o modelo ou é para o aluno dizer; o que está em português aparece na tela.

const ex = (en, pt) => ({ en, pt })
const cena = (expressoes, segredo, papel, abertura) => ({ expressoes, segredo, outro: { papel, abertura } })

export const CENAS = {
  // e1u1 Apresentações (A2)
  e1u1m1: cena([
    ex("Nice to meet you. I'm...", 'Prazer em conhecer. Eu sou...'),
    ex("I'm originally from...", 'Eu sou de... (de onde você veio)'),
    ex("I've been working as a developer for... years.", 'Trabalho como desenvolvedor há... anos.'),
    ex("Today is my first day here.", 'Hoje é meu primeiro dia aqui.'),
    ex('What about you? What do you do here?', 'E você? O que você faz aqui?'),
  ], 'Emma has worked on the payments team for three years. There is a team lunch every Friday at noon, and she mentions it only if he asks about the team or the office.',
  'Omar, a backend developer on the same floor', "Hey, are you new here? I'm Omar, I work on the backend team. Where are you from?"),

  e1u1m2: cena([
    ex("It's a big city in the... of Brazil.", 'É uma cidade grande no... do Brasil.'),
    ex("It's famous for...", 'É famosa por... (o que a cidade tem de conhecido)'),
    ex('The weather is much hotter than here.', 'O clima é bem mais quente que aqui.'),
    ex('What I like most about it is...', 'O que eu mais gosto de lá é...'),
    ex("The only thing I don't like is...", 'A única coisa de que não gosto é...'),
  ], 'Liam has never been to South America, but his sister is planning a trip to Brazil next year and wants to know which one city she should visit.',
  'Zoe, a data analyst who sits next to him', "I heard you just moved here from Brazil. What's your hometown like?"),

  e1u1m3: cena([
    ex("I'm a software developer.", 'Sou desenvolvedor de software.'),
    ex('Basically, I build apps that...', 'Basicamente, eu crio aplicativos que...'),
    ex('I work mostly with...', 'Trabalho principalmente com... (as tecnologias)'),
    ex('What I like most is solving problems.', 'O que eu mais gosto é resolver problemas.'),
    ex('How about you? What kind of design do you do?', 'E você? Que tipo de design você faz?'),
  ], 'Sophie designs mobile apps for a small startup that is looking for a freelance developer for a three-month project. She mentions it only if he asks about her work.',
  'Lucas, a product manager at the same meetup', "Hi, I'm Lucas. Is this your first time at this meetup? What kind of work do you do?"),

  e1u1m4: cena([
    ex('Let me tell you a little about myself.', 'Deixa eu contar um pouco sobre mim.'),
    ex("I've been working as a developer for... years.", 'Trabalho como desenvolvedor há... anos.'),
    ex('I mostly work with..., ... and...', 'Trabalho principalmente com..., ... e... (liste as tecnologias)'),
    ex('Before this, I worked at...', 'Antes disso, eu trabalhei na...'),
    ex('Could you tell me a bit about the team?', 'Pode me contar um pouco sobre o time?'),
  ], 'His team has six developers, and his manager is on vacation until next Monday. His work laptop will only be ready tomorrow morning.',
  'Derek, an HR coordinator', "Good morning and welcome! I'm Derek from HR. Before we get to the forms, could you tell me a bit about your background?"),

  // e1u2 Rotina e dia a dia (A2)
  e1u2m1: cena([
    ex('I usually start work at...', 'Normalmente começo a trabalhar às...'),
    ex('I take a lunch break around noon.', 'Faço uma pausa para o almoço por volta do meio-dia.'),
    ex("I'm usually done by...", 'Normalmente termino por volta das...'),
    ex('After work, I usually...', 'Depois do trabalho, eu costumo...'),
    ex('What time works best for you?', 'Que horário é melhor para você?'),
  ], "Noah works from Vancouver, three hours behind Toronto. He can't do meetings before 10 a.m. his time because he takes his kids to school.",
  'Ava, a project coordinator', "Hi! I'm putting together the team schedule. What time do you usually start and finish work?"),

  e1u2m2: cena([
    ex("I'm going to...", 'Eu vou... (plano já decidido)'),
    ex('I might... if the weather is good.', 'Talvez eu... se o tempo estiver bom.'),
    ex('Nothing special, just relaxing at home.', 'Nada de especial, só descansar em casa.'),
    ex('That sounds fun!', 'Parece divertido!'),
    ex('Would you like to join us?', 'Quer ir com a gente?'),
  ], 'Olivia is going to a jazz festival by the lake on Saturday afternoon. Tickets are 25 dollars, and a few people from the office are going too.',
  'Ryan, a coworker from the sales team', 'Hey, the weekend is almost here! What are you doing on Saturday?'),

  e1u2m3: cena([
    ex('It was really nice, thanks.', 'Foi muito bom, obrigado.'),
    ex('I went to... with...', 'Eu fui a/ao... com...'),
    ex("We had a barbecue at a friend's place.", 'Fizemos um churrasco na casa de um amigo.'),
    ex('It was really relaxing.', 'Foi bem tranquilo.'),
    ex('How about yours? Did you do anything fun?', 'E o seu? Fez algo divertido?'),
  ], 'Ethan ran his first half marathon on Sunday and finished in two hours and five minutes. He is very proud, but he talks about it only if asked about his weekend.',
  'Mia, a coworker from the design team', 'Good morning! You look relaxed. What did you do over the weekend?'),

  e1u2m4: cena([
    ex('So far, so good.', 'Até agora, tudo bem.'),
    ex('Last weekend, I went to...', 'No último fim de semana, eu fui a...'),
    ex("Next week, I'm going to...", 'Na semana que vem, eu vou...'),
    ex('What about you? How long have you been here?', 'E você? Há quanto tempo está aqui?'),
    ex('That sounds interesting. Tell me more.', 'Parece interessante. Me conte mais.'),
  ], 'Grace has been at the company for five years and leads the mobile team. Her team is hiring, and she is looking for someone who knows React Native.',
  'Victor, a QA engineer from another team', "Hi, I'm Victor from QA. You must be the new developer. How's your first week going?"),

  // e1u3 Sobrevivência (A2)
  e1u3m1: cena([
    ex('Could I have a..., please?', 'Eu queria um..., por favor. (pedido educado)'),
    ex('A medium latte with oat milk, please.', 'Um latte médio com leite de aveia, por favor.'),
    ex('For here, please. / To go, please.', 'Para comer aqui, por favor. / Para viagem, por favor.'),
    ex("That's all, thanks.", 'Só isso, obrigado.'),
    ex('How much is it?', 'Quanto é?'),
  ], 'Today there is a breakfast deal: any medium coffee and a muffin for 6 dollars. Oat milk costs 75 cents extra.',
  'Marco, a cashier at a bakery near his hotel', 'Morning! Are you ready to order, or do you need a minute?'),

  e1u3m2: cena([
    ex('Excuse me, how do I get to...?', 'Com licença, como eu chego a...?'),
    ex('Is it far from here?', 'Fica longe daqui?'),
    ex('So I go straight and turn left at the lights, right?', 'Então eu sigo reto e viro à esquerda no semáforo, certo?'),
    ex('How long does it take on foot?', 'Quanto tempo leva a pé?'),
    ex('Thanks a lot, I really appreciate it.', 'Muito obrigado, agradeço de verdade.'),
  ], 'The station is a 15-minute walk, but the number 6 bus stops right across the street and takes 5 minutes. The bus costs 3 dollars and takes cards.',
  'Jenny, a student waiting at a bus stop', 'Hi, are you okay? Are you trying to find something?'),

  e1u3m3: cena([
    ex('I need a SIM card with a data plan.', 'Preciso de um chip com plano de dados.'),
    ex("What's included in this plan?", 'O que está incluído neste plano?'),
    ex('Is there a contract, or can I cancel anytime?', 'Tem contrato ou posso cancelar quando quiser?'),
    ex("I'm staying for about...", 'Vou ficar mais ou menos...'),
    ex("I'll take the monthly one.", 'Vou ficar com o mensal.'),
  ], 'The prepaid plan is 35 dollars a month with 20 GB; the contract plan is 55 dollars with unlimited data but needs a local address. New customers get the first month at half price this week.',
  'Kim, a salesperson at a phone kiosk in the mall', 'Hi there! Did you just arrive in the city? What kind of plan do you need?'),

  e1u3m4: cena([
    ex('The purpose of my visit is...', 'O motivo da minha visita é...'),
    ex("I'm staying for... weeks.", 'Vou ficar... semanas.'),
    ex("I'll be staying at...", 'Vou ficar hospedado em...'),
    ex('I work as a software developer.', 'Trabalho como desenvolvedor de software.'),
    ex('Sorry, could you repeat that, please?', 'Desculpe, pode repetir, por favor?'),
  ], 'The officer needs to see his return ticket and the address where he is staying. If he asks, the officer says he can stay up to six months as a visitor.',
  'Officer Grant, a border services officer', 'Next, please. Good evening. Where are you traveling from today?'),

  // e2u1 Reuniões (B1)
  e2u1m1: cena([
    ex('Yesterday I finished...', 'Ontem eu terminei...'),
    ex("Today I'm going to focus on...", 'Hoje vou me concentrar em...'),
    ex("I'm blocked by... Could someone take a look?", 'Estou travado por... Alguém pode dar uma olhada?'),
    ex('No blockers for now.', 'Nenhum bloqueio por enquanto.'),
    ex("I'll sync with... after the call.", 'Vou alinhar com... depois da chamada.'),
  ], 'Priya knows the API team is deploying a fix at 2 p.m. today, which may solve his blocker. She also knows the release date moved to next Wednesday.',
  'Kenji, the scrum master filling in for Priya', "Morning, team. Priya is out today, so I'll run the stand-up. Can you start us off with your update?"),

  e2u1m2: cena([
    ex("I'm not sure I understand this part.", 'Não tenho certeza se entendi esta parte.'),
    ex('Could you say that again, please?', 'Pode repetir, por favor?'),
    ex('What do you mean by...?', 'O que você quer dizer com...?'),
    ex('Could you give me an example?', 'Pode me dar um exemplo?'),
    ex('So, just to confirm, you want me to...', 'Então, só para confirmar, você quer que eu...'),
  ], 'The task is to add pagination to the orders API, 20 items per page. The deadline is Thursday, and the old endpoint must keep working for the mobile app.',
  'Fatima, a tech lead from the platform team', "Hi! Daniel said you had a question about the ticket. What's not clear?"),

  e2u1m3: cena([
    ex('It should..., but instead it...', 'Deveria..., mas em vez disso...'),
    ex('It works on my machine, but it fails in production.', 'Funciona na minha máquina, mas falha em produção.'),
    ex("I think it's caused by...", 'Acho que é causado por...'),
    ex('Can you send me the steps to reproduce it?', 'Pode me mandar os passos para reproduzir?'),
    ex("I'll have a fix ready by...", 'Vou ter uma correção pronta até...'),
  ], 'Hannah saw the bug only in Safari on iPhone, when the cart has more than ten items. She has a screen recording and the error ID 4512.',
  'Leo, a customer support lead', "Hi, we're getting customer complaints about the checkout page. Can you tell me what's happening?"),

  e2u1m4: cena([
    ex('Realistically, it would take...', 'Sendo realista, levaria...'),
    ex('I see your point, but...', 'Entendo seu ponto, mas...'),
    ex('What if we split it into two phases?', 'E se a gente dividisse em duas fases?'),
    ex('We could deliver... first and... later.', 'Podemos entregar... primeiro e... depois.'),
    ex('Just to confirm, we agreed that...', 'Só para confirmar, combinamos que...'),
  ], 'Marcus has a demo with an important client next Friday, but the client only needs to see the sales charts, not the whole dashboard. He says this only if asked why the date matters.',
  'Sandra, the head of product', "Marcus is out today, so I'm covering planning. The dashboard has to ship next Friday. Is that doable?"),

  // e2u2 Código e colaboração (B1)
  e2u2m1: cena([
    ex("That's a fair point.", 'É um ponto justo.'),
    ex('I did it that way because...', 'Fiz assim porque...'),
    ex("I'll split it into smaller functions.", 'Vou dividir em funções menores.'),
    ex("You're right, I should have added tests.", 'Você tem razão, eu deveria ter adicionado testes.'),
    ex("I'd rather keep it this way, because...", 'Prefiro manter assim, porque...'),
  ], "Aiden is fine with the code style, but the team rule is at least one test for every new function, and the PR has to be merged before Thursday's release.",
  'Tessa, a senior engineer reviewing his pull request', "I left a few comments on your PR. Why aren't there any tests for the new code?"),

  e2u2m2: cena([
    ex('We use... on the front end and... on the back end.', 'Usamos... no front-end e... no back-end.'),
    ex('This part is responsible for...', 'Esta parte é responsável por...'),
    ex('We chose it because...', 'Escolhemos porque...'),
    ex('The main drawback is...', 'A principal desvantagem é...'),
    ex('Does that make sense so far?', 'Faz sentido até aqui?'),
  ], 'Chloe comes from a Python and Django background and has never used Node. She has to fix her first bug in the payments service by Friday.',
  'Arjun, a contractor who just joined for three months', 'Hi, I start on the project tomorrow. Could you give me a quick overview of how everything fits together?'),

  e2u2m3: cena([
    ex("First, I'm going to...", 'Primeiro, eu vou...'),
    ex('Then I check whether...', 'Depois eu verifico se...'),
    ex("I'm doing it this way because...", 'Estou fazendo assim porque...'),
    ex('Hold on, let me think for a second.', 'Espera, deixa eu pensar um segundo.'),
    ex('What do you think? Does that make sense?', 'O que você acha? Faz sentido?'),
  ], 'Ben knows that some users in the list have no active field at all, so the code will crash on them. He gives this hint only if asked what could go wrong.',
  'Ines, a senior developer pairing with him', 'Your turn to drive. Before you type anything, how are you planning to filter the users?'),

  e2u2m4: cena([
    ex("Here's what we know so far.", 'Isto é o que sabemos até agora.'),
    ex('The most likely cause is...', 'A causa mais provável é...'),
    ex("We've already tried...", 'Já tentamos...'),
    ex('The next step is to...', 'O próximo passo é...'),
    ex("I'll give you an update in fifteen minutes.", 'Te dou uma atualização em quinze minutos.'),
  ], 'Rachel knows a database migration was deployed 20 minutes ago, and rolling it back takes about five minutes. The CEO wants an update every 15 minutes.',
  'Gabriel, the CTO joining the incident call', 'I just joined the call. The site is still down, right? Where are we?'),

  // e2u3 Comunicação no time (B1)
  e2u3m1: cena([
    ex("It's... in the morning here.", 'Aqui são... da manhã.'),
    ex("How's the weather over there?", 'Como está o tempo aí?'),
    ex('It must be pretty late for you.', 'Deve estar bem tarde para você.'),
    ex('How was your weekend?', 'Como foi seu fim de semana?'),
    ex('Shall we get started?', 'Vamos começar?'),
  ], "Yuki is joining from Tokyo, where it's late at night, and she just came back from a ski trip in Hokkaido.",
  'Lars, a teammate in Sweden', 'Hi there! Sorry, my camera is a bit slow today. Is it morning or afternoon where you are?'),

  e2u3m2: cena([
    ex("We're on track with...", 'Estamos dentro do prazo com...'),
    ex('Unfortunately,... is taking longer than expected.', 'Infelizmente,... está demorando mais que o esperado.'),
    ex('The main risk is...', 'O principal risco é...'),
    ex("To finish on time, I'd need...", 'Para terminar no prazo, eu precisaria de...'),
    ex("I'll keep you posted.", 'Vou te manter informado.'),
  ], 'Laura has budget for one contractor for two months if he asks for help. The director wants a demo of the project on the 15th of next month.',
  'Stephen, the director of engineering', 'Laura asked me to join today. Give me the short version: are we going to hit the deadline?'),

  e2u3m3: cena([
    ex("I'd love to help, but...", 'Eu adoraria ajudar, mas...'),
    ex("I'm at full capacity this week.", 'Estou no meu limite esta semana.'),
    ex('Could it wait until next Monday?', 'Pode esperar até a próxima segunda?'),
    ex('What I can do is...', 'O que eu posso fazer é...'),
    ex('Maybe someone else on the team could help.', 'Talvez outra pessoa do time possa ajudar.'),
  ], 'The report is for a client meeting on Friday morning, so Thursday night would still work. Only the data export is urgent; the charts can come later.',
  'Nadia, a project manager from the marketing team', 'Hi! Sorry to bother you. Do you have time to build a quick landing page for us this week?'),

  e2u3m4: cena([
    ex("One thing I'm proud of is...", 'Uma coisa de que me orgulho é...'),
    ex("That's fair feedback. I'll work on it.", 'É um feedback justo. Vou trabalhar nisso.'),
    ex('Could you give me an example?', 'Pode me dar um exemplo?'),
    ex("In the next year, I'd like to...", 'No próximo ano, eu gostaria de...'),
    ex("To get there, I'd need...", 'Para chegar lá, eu precisaria de...'),
  ], 'Laura has a tech lead position opening in six months and thinks he could be a candidate if he speaks up more in meetings. There is also a training budget of 2,000 dollars per person.',
  'Monica, his skip-level manager', "Thanks for making time for this skip-level chat. What's been going well for you lately?"),

  // e3u1 Triagem com o recrutador (B1)
  e3u1m1: cena([
    ex("I'm a software developer with... years of experience.", 'Sou desenvolvedor de software com... anos de experiência.'),
    ex("Most recently, I've been working on...", 'Mais recentemente, tenho trabalhado em...'),
    ex('For example, I helped cut... by... percent.', 'Por exemplo, ajudei a reduzir... em... por cento. (resultado com número)'),
    ex("That's why this role caught my attention.", 'Por isso esta vaga chamou minha atenção.'),
    ex("I'm looking for a role where I can...", 'Procuro uma vaga em que eu possa...'),
  ], 'The role is on the AI platform team, eight engineers, hybrid with two office days a week in Toronto. The hiring manager is Andrea, and the next step is a technical interview with her.',
  'Kevin, another recruiter on the same talent team', "Hi, thanks for joining. I'm Kevin, covering for Jessica today. Could you walk me through your background?"),

  e3u1m2: cena([
    ex("I'm looking for new challenges.", 'Estou buscando novos desafios.'),
    ex("I've learned a lot in my current role, but...", 'Aprendi muito no meu trabalho atual, mas...'),
    ex('What attracts me to your company is...', 'O que me atrai na sua empresa é...'),
    ex('The timing feels right because...', 'O momento parece certo porque...'),
    ex('I want to grow as an engineer.', 'Quero crescer como engenheiro.'),
  ], 'The company just raised new funding and is launching an AI assistant product next year. The team values people who ship fast and write things down.',
  'Kevin, another recruiter on the same talent team', 'Thanks for your patience. So tell me, why are you interested in joining us right now?'),

  e3u1m3: cena([
    ex("I'm based in Brazil, and I would need visa sponsorship.", 'Moro no Brasil e precisaria de patrocínio de visto.'),
    ex("I'm open to relocating.", 'Estou aberto a me mudar.'),
    ex('My notice period is... weeks.', 'Meu aviso prévio é de... semanas.'),
    ex('I could start in about two months.', 'Eu poderia começar em uns dois meses.'),
    ex("I'm looking for something in the range of...", 'Estou buscando algo na faixa de...'),
  ], 'The company sponsors work permits, and the process takes about three months. The salary band is 120,000 to 145,000 Canadian dollars, plus a 10 percent bonus.',
  'Kevin, another recruiter on the same talent team', 'Before we wrap up, a few practical questions. Do you currently have the right to work in Canada?'),

  e3u1m4: cena([
    ex("In a nutshell, I'm a developer who...", 'Resumindo, sou um desenvolvedor que...'),
    ex('What attracts me to this role is...', 'O que me atrai nesta vaga é...'),
    ex('I would need visa sponsorship, and I could start in...', 'Eu precisaria de patrocínio de visto e poderia começar em...'),
    ex("I'm looking for something in the range of...", 'Estou buscando algo na faixa de...'),
    ex('What does success look like in this role?', 'Como seria ter sucesso nesta vaga? (boa pergunta para o recrutador)'),
  ], 'The process has three more steps: a technical interview, a system design round and a meeting with the VP. The team is replacing someone who was promoted, and the start date is flexible.',
  'Natalie, a talent acquisition partner', "Hi, it's Natalie from talent acquisition. Thanks for making time. Shall we jump right in?"),

  // e3u2 Perguntas comportamentais (B2)
  e3u2m1: cena([
    ex('The goal was to...', 'O objetivo era...'),
    ex('I was responsible for...', 'Eu era responsável por...'),
    ex('What I did specifically was...', 'O que eu fiz especificamente foi...'),
    ex('The biggest challenge was...', 'O maior desafio foi...'),
    ex('As a result, we cut... by... percent.', 'Como resultado, reduzimos... em... por cento.'),
  ], "Andrea's team is struggling with slow AI responses and high cloud costs. She says this if he asks what the team works on, and she cares most about measurable results.",
  'Tyler, a senior engineering manager on the same team', "Let's start with something you built. Which project best shows what you can do, and why?"),

  e3u2m2: cena([
    ex('We had different opinions about...', 'Tínhamos opiniões diferentes sobre...'),
    ex('I could see why they felt that way.', 'Eu entendia por que pensavam assim.'),
    ex('I suggested we look at the data together.', 'Sugeri que olhássemos os dados juntos.'),
    ex('In the end, we agreed to...', 'No fim, concordamos em...'),
    ex('What I took away from it was...', 'O que eu tirei disso foi...'),
  ], 'Andrea had a conflict with a product manager last year about a launch date, so she listens for whether he blames the other person. Her team debates architecture a lot.',
  'Tyler, a senior engineering manager on the same team', "Teams don't always agree. Can you walk me through a disagreement you had with a colleague?"),

  e3u2m3: cena([
    ex('I underestimated how long it would take.', 'Subestimei quanto tempo levaria.'),
    ex('I took responsibility and told the team right away.', 'Assumi a responsabilidade e avisei o time na hora.'),
    ex('To fix it, I...', 'Para consertar, eu...'),
    ex('Looking back, I should have...', 'Olhando para trás, eu deveria ter...'),
    ex('Since then, I always...', 'Desde então, eu sempre...'),
  ], 'Andrea values people who admit mistakes early. Her team runs a blameless post-mortem after every incident, and she mentions it if he asks how the team handles failure.',
  'Tyler, a senior engineering manager on the same team', "Nobody gets everything right. What's a failure from your career that taught you something important?"),

  e3u2m4: cena([
    ex('Let me give you some context first.', 'Deixa eu dar um contexto primeiro.'),
    ex('My role was to...', 'Meu papel era...'),
    ex('What I did was...', 'O que eu fiz foi...'),
    ex('As a result,... went from... to...', 'Como resultado,... foi de... para...'),
    ex('The main lesson for me was...', 'A principal lição para mim foi...'),
  ], 'David will make the hiring decision after this round. He worries that his team has many good coders but few people who explain results clearly to the business.',
  'Lauren, a VP of engineering', "I'll keep this to three behavioral questions. Let's begin: what's a decision you made that changed the direction of a project?"),

  // e3u3 Conversa técnica (B2)
  e3u3m1: cena([
    ex('Think of it like an open-book exam.', 'Pense nisso como uma prova com consulta.'),
    ex('In simple terms, it...', 'Em termos simples, isso...'),
    ex('For example, a support bot that reads your manuals.', 'Por exemplo, um bot de suporte que lê os seus manuais.'),
    ex('The reason it matters is...', 'O motivo de isso importar é...'),
    ex('The main limitation is...', 'A principal limitação é...'),
  ], "Nina's team wants an internal assistant that answers HR policy questions. Her main worry is that it will make up answers, and she has a budget of 20,000 dollars.",
  'Greg, a sales director', 'Our clients keep asking if we use RAG. What is it, in plain English, and should I care?'),

  e3u3m2: cena([
    ex('At a high level, there are three main components.', 'Em alto nível, há três componentes principais.'),
    ex('This service talks to... through...', 'Este serviço conversa com... por meio de...'),
    ex('We went with... because...', 'Escolhemos... porque...'),
    ex('We measured it and found that...', 'Medimos e descobrimos que...'),
    ex('If I started again, I would...', 'Se eu começasse de novo, eu...'),
  ], "Raj's team runs models on its own GPUs and is fighting high memory use. He is impressed by candidates who give real numbers, like latency or tokens per second.",
  'Mei, a principal engineer', "Let's go deep on one system you designed. What problem was it solving, and how is it built?"),

  e3u3m3: cena([
    ex('Let me make sure I understand the problem.', 'Deixa eu garantir que entendi o problema.'),
    ex("Can I assume there's exactly one solution?", 'Posso assumir que existe exatamente uma solução?'),
    ex('A brute-force solution would be...', 'Uma solução de força bruta seria...'),
    ex('We can do better with a hash map.', 'Dá para melhorar com um hash map.'),
    ex('That would run in linear time, with linear extra space.', 'Isso rodaria em tempo linear, com espaço extra linear.'),
  ], 'The list can have negative numbers and duplicates, and it is not sorted. There is always exactly one valid answer, and she wants the indexes, not the values.',
  'Jonas, a senior engineer running the coding round', 'Okay, here is the problem: you get a list of numbers and a target sum. How would you find a pair that adds up to it?'),

  e3u3m4: cena([
    ex('Before jumping in, let me clarify the requirements.', 'Antes de começar, deixa eu esclarecer os requisitos.'),
    ex('How would we measure success here?', 'Como mediríamos o sucesso aqui?'),
    ex('At a high level, the flow looks like this.', 'Em alto nível, o fluxo é assim.'),
    ex('The trade-off here is between... and...', 'O trade-off aqui é entre... e...'),
    ex('If cost becomes a problem, we could...', 'Se o custo virar um problema, poderíamos...'),
  ], 'The company has about 5,000 internal documents and 2,000 support questions a day, and wants answers in under three seconds. The budget is 3,000 dollars a month.',
  'Mei, a principal engineer', "Today's design problem is a chatbot that answers customer questions from our help center. What would you ask me first?"),

  // e4u1 Moradia e contas (B1)
  e4u1m1: cena([
    ex('Are the bills included in the rent?', 'As contas estão incluídas no aluguel?'),
    ex('How much is the deposit?', 'Quanto é a caução?'),
    ex('Are pets allowed?', 'Pode ter animais?'),
    ex('How long is the lease?', 'Qual é o prazo do contrato?'),
    ex("I'd like to think about it and get back to you.", 'Gostaria de pensar e te dar um retorno.'),
  ], 'The rent is 2,100 a month with water and heating included; electricity is extra. The deposit is one month of rent, and two other people are viewing the flat tomorrow.',
  'Ms. Rivera, a property manager for the same building', 'Hi, thanks for coming. This unit just became available. Do you have any questions before we look around?'),

  e4u1m2: cena([
    ex("I'd like to open a checking account.", 'Gostaria de abrir uma conta corrente.'),
    ex("I just moved here, so I don't have proof of address yet.", 'Acabei de me mudar, então ainda não tenho comprovante de endereço.'),
    ex('Is my passport enough as ID?', 'Meu passaporte serve como documento?'),
    ex('Are there any monthly fees?', 'Tem alguma taxa mensal?'),
    ex('How long until I get my debit card?', 'Em quanto tempo recebo meu cartão de débito?'),
  ], 'Newcomers get a free account for the first year; after that it costs 15 dollars a month. The bank accepts a job offer letter instead of proof of address.',
  'Daniela, a personal banker at another branch', 'Hi, welcome! I see you booked an appointment. Are you here to open a new account?'),

  e4u1m3: cena([
    ex("I'd like to set up internet at my new place.", 'Gostaria de instalar internet na minha casa nova.'),
    ex('Let me spell that for you.', 'Deixa eu soletrar para você.'),
    ex("Sorry, the line isn't great. Could you say that again?", 'Desculpe, a ligação não está boa. Pode repetir?'),
    ex("What's the difference between the two plans?", 'Qual é a diferença entre os dois planos?'),
    ex('Is there anything available on Saturday morning?', 'Tem algum horário no sábado de manhã?'),
  ], 'The basic plan is 60 dollars a month for 300 Mbps and the fast plan is 85 for 1 Gbps. There is a one-time installation fee of 50 dollars, waived with a one-year contract.',
  'Tanya, a sales agent at the same internet provider', "Hi, you've reached QuickNet sales, this is Tanya. Are you calling about a new installation?"),

  e4u1m4: cena([
    ex('I really like the place, but...', 'Gostei muito do lugar, mas...'),
    ex("It's a bit over my budget.", 'Está um pouco acima do meu orçamento.'),
    ex('Would you consider... if I...?', 'Você aceitaria... se eu...?'),
    ex('How about a one-year lease instead?', 'Que tal um contrato de um ano?'),
    ex('Just to confirm,... a month, starting on...', 'Só para confirmar,... por mês, a partir de...'),
  ], 'Mr. Collins would accept 1,950 a month for a lease of 18 months or more, and he can include a parking spot. He wants to rent it quickly because it has been empty for a month.',
  'Ms. Rivera, the property manager', 'Good news, the owner approved your application. The rent is 2,100 on a 24-month lease. Shall we go over the contract?'),

  // e4u2 Saúde e serviços (B1)
  e4u2m1: cena([
    ex("I've had a sore throat for three days.", 'Estou com dor de garganta há três dias.'),
    ex('It gets worse at night.', 'Piora à noite.'),
    ex("I'm allergic to... / I don't have any allergies.", 'Sou alérgico a... / Não tenho alergias.'),
    ex("I'm not taking any medication right now.", 'Não estou tomando nenhum remédio agora.'),
    ex('How often should I take it?', 'Com que frequência devo tomar?'),
  ], 'Dr. Patel thinks it is a viral infection and will recommend rest and fluids, not antibiotics, unless there is a fever above 38.5 degrees. A follow-up visit is needed only if it lasts more than a week.',
  'Dr. Morgan, a doctor at a walk-in clinic', "Hi there, I'm Dr. Morgan. So, what seems to be the problem today?"),

  e4u2m2: cena([
    ex('Do you have anything for a headache?', 'Tem alguma coisa para dor de cabeça?'),
    ex("I'm here to pick up a prescription.", 'Vim buscar um remédio com receita.'),
    ex('So I take one tablet twice a day?', 'Então eu tomo um comprimido duas vezes por dia?'),
    ex('Should I take it with food?', 'Devo tomar junto com comida?'),
    ex('Are there any side effects?', 'Tem algum efeito colateral?'),
  ], "The prescription will be ready in 20 minutes. The headache tablets cost 9 dollars, and he shouldn't take more than six in 24 hours or drink alcohol with them.",
  'Leon, a pharmacy assistant', 'Hi! Are you picking something up, or can I help you find something?'),

  e4u2m3: cena([
    ex('I was charged twice for the same month.', 'Fui cobrado duas vezes pelo mesmo mês.'),
    ex('The second charge was on... for... dollars.', 'A segunda cobrança foi no dia... no valor de... dólares.'),
    ex("I'd prefer a refund rather than a credit.", 'Prefiro um reembolso em vez de crédito.'),
    ex('How long will the refund take?', 'Quanto tempo leva o reembolso?'),
    ex('Could you give me a reference number?', 'Pode me dar um número de protocolo?'),
  ], 'The double charge was a system error that hit many customers on the 3rd. A refund is allowed but takes five to seven business days; a credit is instant.',
  'Jordan, a billing specialist at the same phone company', "Hi, I'm Jordan from billing. I understand you have a question about your bill. What's going on?"),

  e4u2m4: cena([
    ex("I'm here to apply for a social insurance number.", 'Vim pedir um número de seguro social.'),
    ex('My immigration status is...', 'Minha situação migratória é...'),
    ex('Here are my documents.', 'Aqui estão meus documentos.'),
    ex('Sorry, could you speak a little more slowly?', 'Desculpe, pode falar um pouco mais devagar?'),
    ex('So what are the next steps?', 'Então, quais são os próximos passos?'),
  ], 'He needs his passport and his work permit; proof of address is not required. The number is issued today, on paper, and he should share it only with his employer and his bank.',
  'Officer Bennett, a clerk at the same service office', 'Good morning. Do you have an appointment, or are you here as a walk-in?'),

  // e4u3 Vida social (B2)
  e4u3m1: cena([
    ex('I moved in last week.', 'Eu me mudei semana passada.'),
    ex("I'm originally from...", 'Eu sou de... (de onde você veio)'),
    ex('Is there a good supermarket around here?', 'Tem um bom supermercado por aqui?'),
    ex("That's very kind of you.", 'É muito gentil da sua parte.'),
    ex("I'd love to, but could we make it another day?", 'Eu adoraria, mas podemos deixar para outro dia?'),
  ], 'Margaret has lived in the building for 30 years. The garbage goes out on Tuesday nights, and the best bakery is on the corner, but it closes at 2 p.m.',
  'Kofi, a young neighbor from upstairs', "Hey! Are you the one who just moved into 3B? I'm Kofi, from upstairs. How are you settling in?"),

  e4u3m2: cena([
    ex("I'm in! What time were you thinking?", 'Tô dentro! Que horas vocês estavam pensando?'),
    ex('How about somewhere closer to downtown?', 'Que tal um lugar mais perto do centro?'),
    ex('Could we push it back to nine?', 'Dá para passar para as nove?'),
    ex('Who else is coming?', 'Quem mais vai?'),
    ex('Sounds good. See you there at eight.', 'Combinado. Te vejo lá às oito.'),
  ], "The plan is a pub called The Fox and Hound on Queen Street at 8. It's a coworker's birthday, so everyone is chipping in for a cake, and the kitchen closes at 10.",
  'Hailey, a friend from work', "Hey, it's Hailey! We're doing karaoke on Saturday night. Want to come along?"),

  e4u3m3: cena([
    ex('What I miss the most is...', 'O que eu mais sinto falta é...'),
    ex('Back home, people tend to...', 'Lá no Brasil, as pessoas costumam...'),
    ex('People here tend to be more reserved.', 'As pessoas aqui tendem a ser mais reservadas.'),
    ex('I was surprised that...', 'Me surpreendeu que...'),
    ex('It took me a while to get used to...', 'Demorei um pouco para me acostumar com...'),
  ], "Claire is planning a two-week trip to Brazil in February and can't decide between Rio and Salvador. She is vegetarian and a bit worried about the food.",
  'Ahmed, a friend of a friend at the same dinner', "So you're the one from Brazil! I hear the food is amazing there. What's the one dish I have to try?"),

  e4u3m4: cena([
    ex('Oh, that reminds me of...', 'Ah, isso me lembra de...'),
    ex('So there I was,...', 'Então lá estava eu,... (para contar uma história)'),
    ex('Long story short,...', 'Resumindo a história,...'),
    ex('Personally, I think... because...', 'Pessoalmente, acho que... porque...'),
    ex('No way! What happened next?', 'Não acredito! E aí, o que aconteceu?'),
  ], "Claire's worst trip was in Lisbon, when she missed her flight and slept at the airport. Her friend Ben is a chef and has strong opinions about Brazilian food.",
  'Sofia, the host of a birthday dinner, and her friends (you speak for the group)', "Okay, new topic! What's the best trip you've ever taken, and what made it so good?"),

  // e5u1 Liderar e convencer (B2)
  e5u1m1: cena([
    ex('My recommendation is to...', 'Minha recomendação é...'),
    ex('The main benefit is...', 'O principal benefício é...'),
    ex('It would cost about... and pay for itself in...', 'Custaria cerca de... e se pagaria em...'),
    ex("The biggest risk is..., and here's how we'd handle it.", 'O maior risco é..., e é assim que lidaríamos com ele.'),
    ex('What I need from you is...', 'O que eu preciso de você é...'),
  ], "Helen has 50,000 dollars left in this quarter's budget. Last month a bad AI answer reached a big customer, so quality risk is on her mind.",
  'Frank, the CFO', "I only have a few minutes before my next call. What's the idea, and what will it cost us?"),

  e5u1m2: cena([
    ex("I see where you're coming from, but...", 'Entendo seu ponto de vista, mas...'),
    ex('My concern with a full rewrite is...', 'Minha preocupação com reescrever tudo é...'),
    ex("Based on what we've seen so far,...", 'Com base no que vimos até agora,...'),
    ex('What if we tried it on one module first?', 'E se a gente testasse em um módulo primeiro?'),
    ex('Could we agree to revisit this in a month?', 'Podemos combinar de rever isso daqui a um mês?'),
  ], 'The last rewrite Viktor led took 18 months instead of six. The billing module is the one causing most of the bugs right now.',
  'Ingrid, a principal engineer', "I've looked at the code, and it's beyond saving. We should start from scratch. Can you really argue otherwise?"),

  e5u1m3: cena([
    ex('Thanks for making time. I wanted to talk about...', 'Obrigado pelo tempo. Queria conversar sobre...'),
    ex("I've noticed that...", 'Tenho notado que...'),
    ex('For example, in your last two pull requests,...', 'Por exemplo, nos seus dois últimos pull requests,...'),
    ex("I understand you've been under a lot of pressure.", 'Entendo que você tem estado sob muita pressão.'),
    ex("Let's agree on...", 'Vamos combinar...'),
  ], 'Sam has been covering for a teammate on leave, doing two jobs for a month. Nobody has ever taught him how to write integration tests.',
  'Kyle, a mid-level developer on his team', 'Hey, you sent me a meeting invite. Did I do something wrong?'),

  e5u1m4: cena([
    ex('The goal of this meeting is to decide...', 'O objetivo desta reunião é decidir...'),
    ex('Let me make sure I understand both sides.', 'Deixa eu garantir que entendi os dois lados.'),
    ex('Sorry to cut in, but...', 'Desculpe interromper, mas...'),
    ex('So, to sum up,...', 'Então, resumindo,...'),
    ex('Who will own this, and by when?', 'Quem fica responsável e até quando?'),
  ], 'Marketing already paid 40,000 dollars for launch ads, which can be moved once at no cost if they are told by Friday. QA still has two critical bugs open.',
  'Patricia, the COO, with two other directors (you speak for them, one at a time)', 'Thanks, everyone. I have a hard stop in thirty minutes. What decision do you need from us?'),

  // e5u2 Oferta e negociação (B2)
  e5u2m1: cena([
    ex("Thank you, I'm really excited about this.", 'Obrigado, estou muito animado com isso.'),
    ex('Could you walk me through the full package?', 'Pode me explicar o pacote completo?'),
    ex('How is the bonus calculated?', 'Como o bônus é calculado?'),
    ex('Is there any flexibility on the start date?', 'Existe alguma flexibilidade na data de início?'),
    ex('Could I have until Friday to get back to you?', 'Posso ter até sexta para te dar uma resposta?'),
  ], 'The base salary is 135,000 Canadian dollars, with a 10 percent bonus, 20 vacation days and a start date of March 1. The written offer expires in seven days.',
  'Kevin, another recruiter on the same talent team', "Hi, it's Kevin! I'm calling with some good news. Do you have a moment to talk about an offer?"),

  e5u2m2: cena([
    ex('Based on my experience and the market, I was expecting...', 'Com base na minha experiência e no mercado, eu esperava...'),
    ex('Is there any flexibility on the base salary?', 'Existe alguma flexibilidade no salário base?'),
    ex('I understand, but...', 'Entendo, mas...'),
    ex("If the base can't move, could we look at...?", 'Se o salário base não pode mudar, podemos olhar...?'),
    ex("If we can get to that number, I'm ready to sign.", 'Se chegarmos a esse número, estou pronto para assinar.'),
  ], "Jessica can go up to 145,000 on the base salary, or add a 10,000 signing bonus instead. She can't change the number of vacation days.",
  'Kevin, another recruiter on the same talent team', 'Thanks for calling back. Jessica mentioned you had some thoughts on the numbers. What did you have in mind?'),

  e5u2m3: cena([
    ex('How long does the visa process usually take?', 'Quanto tempo o processo de visto costuma levar?'),
    ex('Does the package cover temporary housing?', 'O pacote cobre moradia temporária?'),
    ex('Would that also cover...?', 'Isso também cobriria...?'),
    ex('Who takes care of the paperwork?', 'Quem cuida da papelada?'),
    ex('Realistically, I could start in...', 'Sendo realista, eu poderia começar em...'),
  ], 'The company pays for flights, 30 days of temporary housing and an immigration lawyer. The work permit usually takes 8 to 12 weeks.',
  'Anika, a relocation consultant hired by the company', "Hello! I'll be helping with your move. To start, what questions do you have about the visa process?"),

  e5u2m4: cena([
    ex('My top priority is...', 'Minha prioridade número um é...'),
    ex('I have another offer, and...', 'Tenho outra oferta, e...'),
    ex('If you can..., I can...', 'Se vocês puderem..., eu posso...'),
    ex("I'd be happy to... in exchange for...", 'Eu toparia... em troca de...'),
    ex('Just to confirm everything we agreed on,...', 'Só para confirmar tudo o que combinamos,...'),
  ], 'Helen can approve a base salary of 150,000 or two extra weeks of vacation, but not both, and she can allow fully remote work for the first three months. She needs an answer by 6 p.m. today.',
  'Richard, the CTO', "Helen told me you're close to a decision. I'd love to get this done today. What's standing in the way?"),

  // e5u3 Sem roteiro (C1)
  e5u3m1: cena([
    ex('I see it differently.', 'Eu vejo de outro jeito.'),
    ex("That's true to some extent, but...", 'Até certo ponto é verdade, mas...'),
    ex('The way I see it,...', 'Do meu ponto de vista,...'),
    ex("I'll grant you that, but it doesn't change the fact that...", 'Isso eu te concedo, mas não muda o fato de que...'),
    ex("Let's not lose sight of...", 'Não vamos perder de vista...'),
  ], "Owen's main evidence is a report claiming that junior developer job postings fell 30 percent last year; he cites it only if asked for data.",
  'Bianca, a product designer who loves a good argument', "Hot take: in five years, nobody will need to learn to code, because AI will do it all. Can you convince me I'm wrong?"),

  e5u3m2: cena([
    ex('It all started when...', 'Tudo começou quando...'),
    ex('At first,..., but then...', 'No começo,..., mas depois...'),
    ex('That turned out to be a turning point.', 'Aquilo acabou sendo um ponto de virada.'),
    ex('Long story short,...', 'Resumindo,...'),
    ex('Looking back, I realize that...', 'Olhando para trás, percebo que...'),
  ], 'Maya moved from Mexico to Canada ten years ago and struggled with English at first. Each episode is 30 minutes, and she always ends by asking for one piece of advice.',
  'Felix, the host of a career-change podcast', 'Thanks for joining us! Our listeners love origin stories. What was the moment you decided to work in tech?'),

  e5u3m3: cena([
    ex("It's basically a program that learns from examples.", 'É basicamente um programa que aprende com exemplos.'),
    ex("It's a bit like...", 'É mais ou menos como...'),
    ex('To put it in perspective,...', 'Para colocar em perspectiva,...'),
    ex("That's a fair concern, but...", 'É uma preocupação válida, mas...'),
    ex("I wouldn't worry about that, because...", 'Eu não me preocuparia com isso, porque...'),
  ], "George's grandson is 16 and wants to study computer science. George keeps reading that AI will steal jobs and is quietly worried about the boy's future.",
  'Doris, a retired teacher he meets at a community event', 'My daughter says computers can think now. Is that true, or is it just a fancy calculator?'),

  e5u3m4: cena([
    ex("That's a great question. Let me think for a second.", 'Ótima pergunta. Deixa eu pensar um segundo.'),
    ex("Just so I'm answering the right question, do you mean...?", 'Só para eu responder a pergunta certa, você quer dizer...?'),
    ex("I see it differently, and here's why.", 'Eu vejo diferente, e explico por quê.'),
    ex('Looking back, I realize that...', 'Olhando para trás, percebo que...'),
    ex('What would you expect me to achieve in the first six months?', 'O que vocês esperariam que eu alcançasse nos primeiros seis meses?'),
  ], 'The panel is hiring for a new AI evaluation team, where the hardest part is explaining model quality to executives. They have one other finalist with more years of experience.',
  'Victoria and Hiroshi, two directors on the final panel (you speak for both)', "Let's skip the small talk. What's the hardest technical decision you've made, and would you make it again?"),
}

/** Parceiro fixo da conversa livre (5 a 10 minutos, sem tarefas). */
export const SAM = {
  nome: 'Sam',
  papel: "Sam, a friend who works as a software engineer in Toronto. Curious and relaxed, Sam talks as an equal, shares bits of their own life and loves hearing about his projects, what he is learning and his plans.",
  abertura: "Hey, good to hear from you! It's been a while. What have you been working on lately?",
}

/** Entrevistadores das rodadas 1 a 3 do banco de histórias STAR, do mais gentil ao mais exigente. */
export const ENTREVISTADORES = [
  { papel: 'Lisa, a friendly HR screener at a tech company', estilo: 'Warm and encouraging. Asks one simple follow-up question about what happened or how he felt. Never interrupts.' },
  { papel: 'Mark, an engineering manager', estilo: 'Polite but focused. Asks for specifics: what exactly he did himself, which tools he used and what the measurable result was.' },
  { papel: 'Dana, a senior staff engineer', estilo: 'Direct and skeptical. Probes trade-offs, alternatives he rejected and the real impact. Pushes back on vague claims and asks what he would do differently.' },
]

/** Perguntas comportamentais comuns em entrevistas de engenharia de software e de IA. */
export const PERGUNTAS_COMPORTAMENTAIS = [
  'Tell me about a time you had a conflict with a teammate. How did you resolve it?',
  'Tell me about a time you failed. What did you learn from it?',
  'Describe a time you led a project or an initiative without formal authority.',
  'Tell me about a time you had to deliver under a tight deadline.',
  'Tell me about a time the requirements were unclear. How did you move forward?',
  'Walk me through a production incident you were involved in. What did you do?',
  'Tell me about a time you disagreed with a decision your manager or team made.',
  'Tell me about a time you mentored or helped a less experienced colleague.',
  'Tell me about a time you had to learn a new technology quickly.',
  "What's the project with the biggest impact you've worked on, and what was your part in it?",
  'Tell me about a time you had too many priorities. How did you decide what to do first?',
  'Tell me about a time you received difficult feedback. What did you do with it?',
]

/** Prova do mês (e de entrada): sempre as mesmas três tarefas, nas mesmas condições. */
export const PROVA = {
  tarefas: [
    { id: 'projeto', titulo: 'Um projeto seu', instrucao: 'Fale por 2 minutos sobre um projeto que você construiu: o problema, como funciona, o que você fez e o resultado.', tipo: 'monologo', segundos: 120 },
    { id: 'fim-de-semana', titulo: 'Seu último fim de semana', instrucao: 'Conte por 1 minuto e meio o que você fez no último fim de semana: onde foi, com quem e como foi.', tipo: 'monologo', segundos: 90 },
    // `segundos` aqui é por pergunta.
    { id: 'recrutador', titulo: 'Triagem com recrutador', instrucao: 'Responda em inglês às três perguntas do recrutador, cerca de 1 minuto cada.', tipo: 'perguntas', segundos: 60, perguntas: [
      'Could you tell me a bit about yourself and your current role?',
      'What are you looking for in your next role, and why now?',
      'What are your salary expectations, and when could you start?',
    ] },
  ],
}
