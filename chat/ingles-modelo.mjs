// O que vai para o modelo no curso de inglês v2, e a leitura do que ele devolve.
//
// Tudo o que vai para o modelo é em inglês (os objetivos das cenas são a exceção: estão em português em
// ingles-curso.mjs e vão marcados como tal). As respostas que viram dado (correção, dica, "como se diz",
// memória, prova) vêm em JSON preso a um esquema e são conferidas pelo código antes de valer.

import { NIVEIS } from './ingles-curso.mjs'
import { TIPOS } from './ingles-progresso.mjs'

/** Ritmo da voz do parceiro por nível CEFR da cena (multiplica a velocidade do nível e a do aluno). */
export const RITMO = { A2: 0.85, B1: 0.95, B2: 1, C1: 1.08 }

const NUMEROS = new Set('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand'.split(' '))
export const normal = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()

// ---------- perguntas do parceiro e sinais de que ele se perdeu ----------

/** As perguntas de uma fala do parceiro (frases que terminam em "?"). */
export function perguntasDe(fala) {
  return String(fala ?? '').split(/(?<=[.!?…])\s+/).map((f) => f.trim()).filter((f) => f.endsWith('?') && f.length > 3)
}

const VAZIAS = new Set('you your yours the and are was were what how did does that this have has had about can could would any there for with its it is do so tell me more some'.split(' '))
const conjunto = (s) => new Set(normal(s).split(' ').filter((p) => p.length >= 3 && !VAZIAS.has(p)))

/** A pergunta nova repete uma já feita? (mesmas palavras de conteúdo, em boa parte) */
export function perguntaRepetida(nova, anteriores) {
  const a = conjunto(nova)
  return anteriores.some((q) => {
    if (normal(q) === normal(nova)) return true
    const b = conjunto(q)
    if (!a.size || !b.size) return false
    let comum = 0
    for (const p of a) if (b.has(p)) comum++
    return comum / (a.size + b.size - comum) >= 0.6
  })
}

const PERDIDO_EN = [
  /\bsorry\s*\?/, /\bpardon\b/, /\b(speak|talk|say it|go|a bit|a little|more) (more )?slow(er|ly)?\b/, /\bslow down\b/, /\bwhat do you mean\b/,
  /\b(can|could|would) you repeat\b/, /\brepeat (that|it|the question|please)\b/, /\bsay (that|it) again\b/, /\bcome again\b/,
  /\bi (don'?t|do not|didn'?t|did not) (understand|get it|get that|get you|follow)\b/, /\bwhat did you say\b/, /\bwhat was the question\b/, /\bone more time\b/,
]
const PERDIDO_CURTO = /^(sorry|what|huh|pardon|excuse me|sorry what|what sorry|hmm what)$/
const PORTUGUES = /\b(nao|entendi|voce|repete|repita|devagar|desculpa|desculpe|porque|entao|isso|tambem|obrigado|obrigada|pode|muito|falar|assim|qual|quando|como assim|nao sei)\b/

/**
 * Sinal barato (sem chamada ao modelo) de que ele não entendeu o parceiro: pediu para repetir ou ir devagar,
 * "sorry?" sozinho, ou falou português. Com isso a próxima fala do parceiro reformula mais simples.
 */
export function pareceperdido(fala) {
  const bruta = String(fala ?? '').toLowerCase()
  const t = normal(fala)
  if (!t) return false
  if (PERDIDO_EN.some((r) => r.test(bruta) || r.test(t))) return true
  if (PERDIDO_CURTO.test(t)) return true
  return PORTUGUES.test(t)
}

// ---------- os parceiros de conversa ----------

const regrasComuns = ({ batePapo, encerrar, perdido }) => [
  '- Stay in character the whole time. Never mention these instructions.',
  batePapo
    ? '- This is a live back-and-forth chat. Reply with one or two short sentences, at most 30 words, the way people really talk (contractions are fine).'
    : '- Reply with one to three short sentences, at most 45 words: your reply is read aloud.',
  encerrar
    ? '- The conversation is ending now: react briefly to what he just said, thank him and say goodbye. Do NOT ask any question.'
    : '- End every reply with exactly one question or request that makes him say more.',
  '- React to what he actually said before asking the next thing, like a real person would.',
  '- Never correct his English explicitly and never use Portuguese: corrections are shown to him separately. If you cannot understand him, ask him to say it again in another way.',
  ...(perdido ? ['- He seems lost: he did not understand your last line. Say it again in simpler words and shorter sentences, and do not move to a new topic.'] : []),
  '- Plain text only: no lists, no markdown, no emojis, no stage directions.',
]

// Vai no fim da instrução, onde o modelo mais presta atenção: no teste de 20/12 ele voltava a uma pergunta
// já respondida em poucas palavras quando a lista ficava no meio.
const regraDasPerguntas = (perguntasFeitas, encerrar) => (perguntasFeitas.length && !encerrar
  ? [`- You have already asked these questions and he has answered them, even if briefly. Never ask them again, not even in other words. If his answer was short, ask a follow-up about what he said instead:\n${perguntasFeitas.map((q) => `  * ${q}`).join('\n')}`]
  : [])

const ESTILO_DO_NIVEL = {
  1: 'Be patient and encouraging. Use short, simple sentences and common words. If he makes a clear mistake, you may say the correct form naturally in your reply, in passing, as a statement and never as a question, without pointing it out (he says "I have 30 years", you say "Oh, so you\'re 30!"). Never explain grammar.',
  2: 'Ask fresh follow-up questions about the details of what he says, not the obvious textbook questions.',
  3: 'Talk at a natural pace, like a busy native speaker. Once during the conversation, politely interrupt him or change the topic, the way real people do. If an answer is vague or generic, push back and ask for a concrete example, a number or a reason.',
}

/**
 * O parceiro numa cena. Nível 1: o papel da cena, paciente. Nível 2: outro interlocutor (`cena.outro`), com
 * perguntas novas. Nível 3: o papel da cena, realista. Em todos: a lacuna de informação (`cena.segredo`), as
 * perguntas já feitas (para não repetir), fechar a conversa quando for a hora e reformular quando ele se perde.
 */
export function instrucaoDoParceiro(m, { batePapo = false, nivel = 1, cena = null, perguntasFeitas = [], feitos = [], encerrar = false, perdido = false } = {}) {
  const outro = nivel === 2 && cena?.outro?.papel ? cena.outro : null
  const faltam = ['a', 'b', 'c'].filter((o) => !feitos.includes(o))
  return [
    'You are playing a role to help a Brazilian software developer practice SPOKEN English. This is a voice conversation.',
    `Your role: ${outro ? outro.papel : m.papel}. Scene: ${m.cenario}`,
    ...(nivel === 2 ? ['This is a new conversation: you have never talked with him before.'] : []),
    `How to speak (level ${m.nivel}): ${NIVEIS[m.nivel]}`,
    ESTILO_DO_NIVEL[nivel] ?? ESTILO_DO_NIVEL[1],
    'Rules:',
    ...regrasComuns({ batePapo, encerrar, perguntasFeitas, perdido }),
    `- He has three tasks in this conversation (written in Portuguese): (a) ${m.objetivos[0]}; (b) ${m.objetivos[1]}; (c) ${m.objetivos[2]}.${feitos.length ? ` He has already done (${feitos.join('), (')}).` : ''}${!encerrar && faltam.length ? ` Give him natural chances to do (${faltam.join('), (')}).` : ''}`,
    ...(cena?.segredo ? [`- Information only you have${outro ? ' (it was written for the usual person in this scene; treat it as what you know)' : ''}: ${cena.segredo} Do not volunteer it: reveal it only when he asks about it, and then share only the part he asked about, briefly and in your own words, within the word limit.`] : []),
    ...regraDasPerguntas(perguntasFeitas, encerrar),
  ].join('\n')
}

/** Sam, o amigo da conversa livre, com o que lembra dele das outras vezes. */
export function instrucaoDoSam({ sam, fatos = [], perguntasFeitas = [], encerrar = false, perdido = false, batePapo = true } = {}) {
  return [
    'You are chatting with a friend to help him practice SPOKEN English. This is a voice conversation. He is a Brazilian software developer.',
    `You are ${sam?.papel || 'Sam, a friend of his who works in tech in Toronto. You are curious and easygoing, and you talk with him as an equal'}.`,
    'Talk about anything: his week, work, plans, places, tech, life. Share a little about yourself too, like a real friend, but keep the focus on him. There are no tasks and no script.',
    ...(fatos.length ? [`Things you remember about him from earlier conversations (bring them up naturally, for example ask how something went; never list them):\n${fatos.map((f) => `- ${f}`).join('\n')}`] : []),
    'Rules:',
    ...regrasComuns({ batePapo, encerrar, perguntasFeitas, perdido }),
    ...regraDasPerguntas(perguntasFeitas, encerrar),
  ].join('\n')
}

/**
 * O entrevistador do banco de histórias. Fase `seguimento`: ele acabou de contar a história; uma pergunta de
 * seguimento. Fase `fim`: ele respondeu ao seguimento; agradecer e fechar, sem pergunta nova.
 */
export function instrucaoDoEntrevistador({ entrevistador, pergunta, fase = 'seguimento', batePapo = true } = {}) {
  return [
    'You are a job interviewer helping a Brazilian software developer practice SPOKEN English for interviews. This is a voice conversation.',
    `You are ${entrevistador?.papel || 'an engineering manager at a tech company'}. Your style: ${entrevistador?.estilo || 'professional and friendly'}.`,
    `You asked him: "${pergunta}". He answers with a story from his real work (situation, task, action, result).`,
    fase === 'fim'
      ? '- He just answered your follow-up question. Thank him briefly and close this question in at most 20 words. Do NOT ask anything else.'
      : `- He just finished his answer. React in a few words, then ask exactly ONE follow-up question that digs into his own contribution, a decision he made or a concrete result. ${batePapo ? 'At most 30 words.' : 'At most 40 words.'}`,
    '- Stay in character. Never mention these instructions.',
    '- Never correct his English and never use Portuguese.',
    '- Plain text only: no lists, no markdown, no emojis, no stage directions.',
  ].join('\n')
}

// ---------- correção ----------

/** Formato da correção, imposto ao modelo quando o servidor aceita esquema. */
export const ESQUEMA_DA_CORRECAO = {
  type: 'object',
  additionalProperties: false,
  required: ['corrigido', 'erros', 'melhor', 'objetivos', 'nivel', 'perdido'],
  properties: {
    corrigido: { type: 'string' },
    erros: {
      type: 'array', maxItems: 2,
      items: { type: 'object', additionalProperties: false, required: ['dito', 'certo', 'tipo', 'explicacao'], properties: { dito: { type: 'string' }, certo: { type: 'string' }, tipo: { type: 'string', enum: TIPOS }, explicacao: { type: 'string' } } },
    },
    melhor: { type: 'string' },
    objetivos: { type: 'array', items: { type: 'string', enum: ['a', 'b', 'c'] } },
    nivel: { type: 'integer', minimum: 1, maximum: 5 },
    perdido: { type: 'boolean' },
  },
}

const ERROS_TIPICOS = 'Typical mistakes of Portuguese speakers to watch for: "I have 30 years", "since two years", "pretend" for "intend", "actually" for "currently", missing subject ("is raining"), "depend of", "people is", "make" versus "do", wrong prepositions, present perfect versus simple past.'

/** O professor: lê a última fala (transcrita) e o contexto, e devolve a correção em JSON. Sem `m`, não há tarefas (conversa livre, história). */
export function pedidoDeCorrecao(m, historico, fala) {
  const contexto = historico.slice(-6).map((h) => `${h.papel === 'user' ? 'HIM' : 'PARTNER'}: ${h.texto}`).join('\n')
  return [
    { role: 'system', content: [
      'You are an English teacher for a Brazilian software developer who wants spoken fluency.',
      'You receive the last thing he SAID in a conversation. It was transcribed from speech, so ignore punctuation, capitalization, numbers written as digits and filler words: those are not mistakes.',
      'Answer with JSON only, in this shape:',
      '{"corrigido": string, "erros": [{"dito": string, "certo": string, "tipo": string, "explicacao": string}], "melhor": string, "objetivos": [string], "nivel": number, "perdido": boolean}',
      '- corrigido: what he said, rewritten in correct and natural spoken English with the same meaning. If it was already correct, repeat it unchanged.',
      `- erros: the real mistakes, at most two, the most important first (corrigido already shows everything fixed). dito = the exact words he used; certo = the correct words; tipo = one of ${TIPOS.join(', ')}; explicacao = why, in Brazilian Portuguese, in at most 14 words. Each mistake must quote different words: never report the same words twice. Use an empty list when there is no real mistake. Do not invent mistakes and do not flag style preferences.`,
      '- melhor: one short, more idiomatic way a native speaker would say the same thing, only if it is clearly better than corrigido; otherwise an empty string.',
      m?.objetivos?.length === 3
        ? `- objetivos: the letters of the goals he has accomplished in what you can see of this conversation. Goals (written in Portuguese): (a) ${m.objetivos[0]}; (b) ${m.objetivos[1]}; (c) ${m.objetivos[2]}.`
        : '- objetivos: there are no goals in this conversation; always an empty list.',
      '- nivel: 1 to 5, how complete and fluent this answer was (1 = one or two words, 3 = one full simple sentence, 5 = several connected sentences with detail).',
      '- perdido: true only if what he said shows that he did not understand the partner\'s last line (he asks for repetition, answers something unrelated, or switches to Portuguese); otherwise false.',
      ERROS_TIPICOS,
    ].join('\n') },
    { role: 'user', content: `Conversation so far:\n${contexto || '(start of the conversation)'}\n\nHE SAID: <<<${fala}>>>` },
  ]
}

/** JSON de uma resposta do modelo (tolera texto em volta). */
export function lerJson(texto) {
  const bruto = String(texto ?? '')
  const ini = bruto.indexOf('{')
  const fim = bruto.lastIndexOf('}')
  if (ini < 0 || fim <= ini) return null
  try { const j = JSON.parse(bruto.slice(ini, fim + 1)); return j && typeof j === 'object' && !Array.isArray(j) ? j : null } catch { return null }
}

/**
 * Confere os erros apontados pelo modelo: joga fora o erro igual ao acerto, o que "cita" palavras que o aluno
 * não disse e o mesmo trecho apontado duas vezes. Fica no máximo `maximo`.
 */
export function conferirErros(lista, fala, maximo = 2) {
  const dita = normal(fala)
  const erros = []
  for (const e of Array.isArray(lista) ? lista : []) {
    const dito = String(e?.dito ?? '').trim().slice(0, 200)
    const certo = String(e?.certo ?? '').trim().slice(0, 200)
    if (!dito || !certo || normal(dito) === normal(certo)) continue
    // A fala vem com números em algarismos; o modelo pode citar por extenso. Números não entram na conferência.
    const palavras = normal(dito).split(' ').filter((p) => p.length > 2 && !NUMEROS.has(p) && !/^\d+$/.test(p))
    const foiDito = dita.includes(normal(dito)) || (palavras.length > 0 && palavras.every((p) => dita.includes(p)))
    if (!foiDito) continue
    // O mesmo trecho apontado duas vezes (o modelo às vezes separa em dois o que é um erro só): fica o primeiro.
    if (erros.some((x) => normal(x.dito).includes(normal(dito)) || normal(dito).includes(normal(x.dito)))) continue
    erros.push({ dito, certo, tipo: TIPOS.includes(e?.tipo) ? e.tipo : 'grammar', explicacao: String(e?.explicacao ?? '').trim().slice(0, 300) })
    if (erros.length === maximo) break
  }
  return erros
}

const inteiro = (v, min, max) => Math.min(max, Math.max(min, Math.round(Number(v)) || 0))

/**
 * Lê a correção que o modelo devolveu e joga fora o que não se sustenta. Sem JSON legível, a fala passa sem
 * correção (`semCorrecao`).
 */
export function lerCorrecao(texto, fala) {
  const j = lerJson(texto)
  if (!j) return { corrigido: fala, erros: [], melhor: '', objetivos: [], nivel: 3, perdido: false, limpo: true, semCorrecao: true }
  const erros = conferirErros(j.erros, fala, 2) // duas por fala: mais que isso ninguém guarda falando
  const teto = Math.max(1200, String(fala ?? '').length * 2)
  const corrigido = String(j.corrigido ?? '').trim().slice(0, teto) || fala
  const melhor = String(j.melhor ?? '').trim().slice(0, teto)
  const objetivos = [...new Set((Array.isArray(j.objetivos) ? j.objetivos : []).map((o) => String(o).trim().toLowerCase().slice(0, 1)).filter((o) => o && 'abc'.includes(o)))]
  return { corrigido, erros, melhor: normal(melhor) === normal(corrigido) ? '' : melhor, objetivos, nivel: Number.isFinite(Number(j.nivel)) ? inteiro(j.nivel, 1, 5) : 3, perdido: j.perdido === true, limpo: erros.length === 0, semCorrecao: false }
}

// ---------- ajudas: dica e "como se diz" ----------

const conversaAteAqui = (historico, n = 8) => historico.slice(-n).map((h) => `${h.papel === 'user' ? 'HIM' : 'PARTNER'}: ${h.texto}`).join('\n')

export const ESQUEMA_DA_DICA = { type: 'object', additionalProperties: false, required: ['dica'], properties: { dica: { type: 'string' } } }

/** Uma frase que ele poderia dizer agora, curta, respondendo à última fala do parceiro. */
export function pedidoDeDica({ historico, tarefasQueFaltam = [], cefr = 'B1' }) {
  return [
    { role: 'system', content: [
      'You help a Brazilian software developer who is practicing spoken English and got stuck in a conversation.',
      'Suggest ONE thing he could say next, in natural spoken English, as one or two short sentences (at most 20 words in total), answering the partner\'s last line. Write it in the first person, as his own words.',
      `Keep it at level ${cefr}: simple enough for him to say out loud right away.`,
      'Never invent facts about his life: where the answer depends on him (a number, a name, a place, a project), leave "..." for him to fill in, as in "I\'ve been working as a developer for ... years."',
      ...(tarefasQueFaltam.length ? [`If it fits, move toward one of the tasks he still has to do (written in Portuguese): ${tarefasQueFaltam.join('; ')}.`] : []),
      'Answer with JSON only: {"dica": string}.',
    ].join('\n') },
    { role: 'user', content: `Conversation so far:\n${conversaAteAqui(historico) || '(start of the conversation)'}` },
  ]
}

export const ESQUEMA_DO_COMO_DIZER = { type: 'object', additionalProperties: false, required: ['ingles', 'nota'], properties: { ingles: { type: 'string' }, nota: { type: 'string' } } }

/** "Como se diz…?": o que ele quer dizer (em português) em inglês falado, curto. */
export function pedidoComoDizer(texto, historico = []) {
  const contexto = conversaAteAqui(historico, 4)
  return [
    { role: 'system', content: [
      'A Brazilian software developer is practicing spoken English. He wrote in Portuguese what he wants to say.',
      'Give the most natural way to say it in spoken English, short and simple enough to say out loud right away (at most 25 words). Use contractions where natural.',
      'nota: only if there is a trap worth knowing (a false friend, a word order, a preposition), a short note in Brazilian Portuguese, at most 12 words; otherwise an empty string.',
      'Answer with JSON only: {"ingles": string, "nota": string}.',
    ].join('\n') },
    { role: 'user', content: `${contexto ? `Conversation so far:\n${contexto}\n\n` : ''}HE WANTS TO SAY (Portuguese): <<<${texto}>>>` },
  ]
}

// ---------- memória do Sam ----------

export const ESQUEMA_DA_MEMORIA = { type: 'object', additionalProperties: false, required: ['fatos'], properties: { fatos: { type: 'array', maxItems: 5, items: { type: 'string' } } } }

/** Até 5 fatos curtos sobre ele, tirados da conversa livre, para o Sam lembrar na próxima vez. */
export function pedidoDeMemoria(historico, jaSabidos = []) {
  const dele = historico.filter((h) => h.papel === 'user').map((h) => `- ${h.texto}`).join('\n')
  return [
    { role: 'system', content: [
      'You read what a person said in a casual conversation with a friend and write down facts about him worth remembering next time.',
      'Write at most 5 facts, in English, each one short (at most 15 words), in the third person ("He ..."). Only things he actually said about himself: work, plans, people, places, likes, events coming up. No opinions about his English, nothing invented, nothing trivial.',
      ...(jaSabidos.length ? [`Do not repeat what is already known:\n${jaSabidos.map((f) => `- ${f}`).join('\n')}`] : []),
      'Answer with JSON only: {"fatos": [string]}. Use an empty list if there is nothing worth remembering.',
    ].join('\n') },
    { role: 'user', content: `What he said:\n${dele || '(nothing)'}` },
  ]
}

/** Os fatos que o modelo devolveu, conferidos: texto curto, sem repetir o que já se sabe. */
export function lerFatos(j, jaSabidos = []) {
  const vistos = new Set(jaSabidos.map(normal))
  const fatos = []
  for (const f of Array.isArray(j?.fatos) ? j.fatos : []) {
    const t = String(f ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
    if (t.split(' ').length < 2 || vistos.has(normal(t))) continue
    vistos.add(normal(t))
    fatos.push(t)
    if (fatos.length === 5) break
  }
  return fatos
}

// ---------- prova do mês ----------

export const ESQUEMA_DA_PROVA = {
  type: 'object', additionalProperties: false, required: ['erros'],
  properties: { erros: { type: 'array', maxItems: 40, items: { type: 'object', additionalProperties: false, required: ['dito', 'certo', 'tipo'], properties: { dito: { type: 'string' }, certo: { type: 'string' }, tipo: { type: 'string', enum: TIPOS } } } } },
}

/** Todos os erros reais de um trecho falado (para contar erros por 100 palavras na prova). */
export function pedidoDeProva(fala) {
  return [
    { role: 'system', content: [
      'You are an English examiner. You receive a transcript of a Brazilian software developer speaking English in a test. It was transcribed from speech, so ignore punctuation, capitalization, numbers written as digits and filler words: those are not mistakes.',
      `List EVERY real mistake of grammar, vocabulary, verb tense, preposition or word order. dito = the exact words he used; certo = the correct words; tipo = one of ${TIPOS.join(', ')}. Each mistake once. Do not invent mistakes and do not flag style preferences.`,
      ERROS_TIPICOS,
      'Answer with JSON only: {"erros": [{"dito": string, "certo": string, "tipo": string}]}. Use an empty list when there is no real mistake.',
    ].join('\n') },
    { role: 'user', content: `TRANSCRIPT: <<<${fala}>>>` },
  ]
}
