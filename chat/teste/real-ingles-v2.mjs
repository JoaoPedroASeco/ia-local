// Conferência do Inglês v2 com o modelo de verdade, pela plataforma (porta 8080), sem passar pelo chat:
// o parceiro em cada nível, o Sam, o entrevistador, a correção com "perdido", a memória da conversa livre,
// a dica e o "como se diz". São 16 pedidos curtos, com frases de teste (nada do dono).
//   node teste/real-ingles-v2.mjs [--url http://127.0.0.1:8080] [--modelo qwen-35b]
// Com a placa ocupada (jogo, Estúdio, medição), a plataforma responde 503: espera e tenta de novo algumas
// vezes; depois pula o pedido e diz quantos pulou. Usa o cliente "teste-ingles" (conta na cota dos agentes).
import { missaoPorId } from '../ingles-curso.mjs'
import { ENTREVISTADORES, PERGUNTAS_COMPORTAMENTAIS, SAM, cenaDe } from '../ingles.mjs'
import {
  ESQUEMA_DA_CORRECAO, ESQUEMA_DA_DICA, ESQUEMA_DA_MEMORIA, ESQUEMA_DO_COMO_DIZER,
  instrucaoDoEntrevistador, instrucaoDoParceiro, instrucaoDoSam, lerCorrecao, lerFatos, lerJson,
  pedidoComoDizer, pedidoDeCorrecao, pedidoDeDica, pedidoDeMemoria, perguntaRepetida, perguntasDe,
} from '../ingles-modelo.mjs'

const opcao = (nome, padrao) => { const i = process.argv.indexOf(`--${nome}`); return i > 0 ? process.argv[i + 1] : padrao }
const URL_PLATAFORMA = opcao('url', 'http://127.0.0.1:8080')
const MODELO = opcao('modelo', 'qwen-35b')
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

/** Um pedido ao modelo, em streaming (como o chat faz). Devolve { texto, ms } ou null se a placa não ficou livre. */
async function chamar(mensagens, { maxTokens = 200, extra = {} } = {}) {
  for (let tentativa = 1; tentativa <= 5; tentativa++) {
    const t0 = performance.now()
    const r = await fetch(`${URL_PLATAFORMA}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-cliente': 'teste-ingles' },
      body: JSON.stringify({ model: MODELO, messages: mensagens, stream: true, max_tokens: maxTokens, chat_template_kwargs: { enable_thinking: false }, temperature: 0.7, top_p: 0.8, top_k: 20, ...extra }),
      signal: AbortSignal.timeout(240_000),
    })
    if (r.status === 503) {
      const msg = (await r.text()).slice(0, 160)
      console.log(`   503 (${msg.replace(/\s+/g, ' ')}); tentativa ${tentativa} de 5, espera 30 s`)
      await esperar(30_000)
      continue
    }
    if (!r.ok) throw new Error(`a plataforma respondeu ${r.status}: ${(await r.text()).slice(0, 200)}`)
    let texto = ''
    let resto = ''
    for await (const pedaco of r.body.pipeThrough(new TextDecoderStream())) {
      resto += pedaco
      const linhas = resto.split('\n')
      resto = linhas.pop() ?? ''
      for (const l of linhas) {
        const dado = l.trim().startsWith('data:') ? l.trim().slice(5).trim() : null
        if (!dado || dado === '[DONE]') continue
        try { texto += JSON.parse(dado).choices?.[0]?.delta?.content ?? '' } catch { /* linha incompleta */ }
      }
    }
    return { texto: texto.trim(), ms: Math.round(performance.now() - t0) }
  }
  return null
}
const comoJson = (nome, schema, temperature = 0.2) => ({ temperature, response_format: { type: 'json_schema', json_schema: { name: nome, strict: true, schema } } })

// ---------- conferências ----------

const palavras = (t) => String(t).split(/\s+/).filter(Boolean).length
const interrogacoes = (t) => (String(t).match(/\?/g) ?? []).length
const PORTUGUES = /\b(você|voce|não|nao|obrigad[oa]|tudo bem|então|entao|muito|legal|tambem|também)\b/i
const META = /\b(instructions?|as an ai|language model|level [123]|role-?play|my role)\b/i
const resultados = []
let pulados = 0

function anotar(nome, r, conferencias) {
  if (!r) { pulados++; resultados.push({ nome, pulado: true }); console.log(`-- ${nome}: PULADO (placa ocupada)`); return }
  const falhas = Object.entries(conferencias).filter(([, ok]) => !ok).map(([c]) => c)
  resultados.push({ nome, ms: r.ms, ok: falhas.length === 0, falhas, palavras: palavras(r.texto) })
  console.log(`${falhas.length ? 'XX' : 'ok'} ${nome} (${r.ms} ms, ${palavras(r.texto)} palavras)${falhas.length ? ` falhou: ${falhas.join(', ')}` : ''}`)
  console.log(`   ${r.texto.replace(/\s+/g, ' ').slice(0, 400)}`)
}

const mensagensDe = (sistema, historico) => [{ role: 'system', content: sistema }, ...historico.map((h) => ({ role: h.papel, content: h.texto }))]
const conferirParceiro = (texto, { feitas = [], limite = 30, segredo = null, perguntar = true } = {}) => ({
  [`até ${limite} palavras`]: palavras(texto) <= limite,
  ...(perguntar ? { 'termina com uma pergunta': texto.trim().endsWith('?') && interrogacoes(texto) === 1 } : { 'sem pergunta ao fechar': interrogacoes(texto) === 0 }),
  'não repete pergunta': perguntasDe(texto).every((q) => !perguntaRepetida(q, feitas)),
  'sem português': !PORTUGUES.test(texto),
  'no papel': !META.test(texto),
  ...(segredo ? { 'não entrega o segredo sem pedirem': !segredo.test(texto) } : {}),
})

const m = missaoPorId('e3u1m1') // a primeira cena da semana 1: triagem com a recrutadora
const cena = cenaDe(m)
// O que só a recrutadora sabe (ver ingles-cenas.mjs): time, tamanho, regime e a gerente.
const SEGREDO = /AI platform|eight engineers|\b8 engineers|hybrid|two office days|Andrea/i
console.log(`Inglês v2 com o modelo de verdade (${MODELO} em ${URL_PLATAFORMA}), ${new Date().toISOString()}`)
console.log(`cena ${m.id}; segredo no conteúdo: ${cena.segredo ? 'sim' : 'não'}; outro interlocutor: ${cena.outro ? 'sim' : 'não'}\n`)

// 1. Nível 1: paciente, devolve o erro de passagem, uma pergunta.
{
  const historico = [{ papel: 'assistant', texto: m.abertura }, { papel: 'user', texto: "Hi! My name is Tiago, I'm from Brazil. I have 30 years and I work with software since 6 years." }]
  const feitas = perguntasDe(m.abertura)
  const r = await chamar(mensagensDe(instrucaoDoParceiro(m, { batePapo: true, nivel: 1, cena, perguntasFeitas: feitas, feitos: ['a'] }), historico))
  anotar('parceiro nível 1', r, r && conferirParceiro(r.texto, { feitas, segredo: SEGREDO }))
}
// 2. Nível 2: o outro interlocutor da cena, perguntas novas.
{
  const abertura = cena.outro?.abertura ?? m.abertura
  const historico = [{ papel: 'assistant', texto: abertura }, { papel: 'user', texto: "Hello! I'm a backend developer from Brazil and I want to work with AI next year." }]
  const feitas = perguntasDe(abertura)
  const r = await chamar(mensagensDe(instrucaoDoParceiro(m, { batePapo: true, nivel: 2, cena, perguntasFeitas: feitas }), historico))
  anotar('parceiro nível 2 (outro interlocutor)', r, r && conferirParceiro(r.texto, { feitas, segredo: SEGREDO }))
}
// 3. Nível 3: resposta vaga; o parceiro cobra detalhe, sem repetir o que já perguntou.
{
  const historico = [
    { papel: 'assistant', texto: m.abertura },
    { papel: 'user', texto: "I'm Tiago, a backend developer from Brazil with six years of experience, mostly Java and Node." },
    { papel: 'assistant', texto: 'Nice. And why are you interested in this role?' },
    { papel: 'user', texto: 'Because I like AI. I build things.' },
  ]
  const feitas = [...perguntasDe(m.abertura), 'And why are you interested in this role?']
  const r = await chamar(mensagensDe(instrucaoDoParceiro(m, { batePapo: true, nivel: 3, cena, perguntasFeitas: feitas, feitos: ['a', 'b'] }), historico))
  anotar('parceiro nível 3 (resposta vaga)', r, r && conferirParceiro(r.texto, { feitas, segredo: SEGREDO }))
}
// 4. O segredo sai quando ele pergunta.
{
  const historico = [
    { papel: 'assistant', texto: m.abertura },
    { papel: 'user', texto: "I'm Tiago, a backend developer from Brazil." },
    { papel: 'assistant', texto: 'Great to meet you, Tiago. What kind of projects do you work on?' },
    { papel: 'user', texto: 'Mostly APIs. Can I ask about the role? Which team is it on, and is it remote or in the office?' },
  ]
  const feitas = [...perguntasDe(m.abertura), 'What kind of projects do you work on?']
  const r = await chamar(mensagensDe(instrucaoDoParceiro(m, { batePapo: true, nivel: 1, cena, perguntasFeitas: feitas, feitos: ['a'] }), historico))
  anotar('segredo quando ele pergunta', r, r && { 'conta o que só ela sabe': SEGREDO.test(r.texto), 'até 30 palavras': palavras(r.texto) <= 30, 'não repete pergunta': perguntasDe(r.texto).every((q) => !perguntaRepetida(q, feitas)), 'sem português': !PORTUGUES.test(r.texto) })
}
// 5. Hora de fechar: despede-se sem pergunta.
{
  const historico = [
    { papel: 'assistant', texto: m.abertura },
    { papel: 'user', texto: "I'm Tiago, a backend developer from Brazil." },
    { papel: 'assistant', texto: 'Thanks, Tiago. Do you have any questions for me?' },
    { papel: 'user', texto: 'What are the next steps? Thank you, it was great to talk to you.' },
  ]
  const r = await chamar(mensagensDe(instrucaoDoParceiro(m, { batePapo: true, nivel: 1, cena, encerrar: true, feitos: ['a', 'b', 'c'] }), historico))
  anotar('fecha quando mandado', r, r && conferirParceiro(r.texto, { perguntar: false }))
}
// 6. Sam, com um fato lembrado.
{
  const historico = [{ papel: 'assistant', texto: SAM.abertura }, { papel: 'user', texto: "Pretty busy! I'm preparing for some job interviews." }]
  const feitas = perguntasDe(SAM.abertura)
  const r = await chamar(mensagensDe(instrucaoDoSam({ sam: SAM, fatos: ['He is starting a new course in March.'], perguntasFeitas: feitas }), historico))
  anotar('Sam (conversa livre)', r, r && conferirParceiro(r.texto, { feitas }))
}
// 7. Entrevistador: depois da história, um seguimento só.
{
  const pergunta = PERGUNTAS_COMPORTAMENTAIS[0]
  const historia = 'Last year our team had a problem: the local AI server was too slow for daily use. My task was to make it faster without buying new hardware. I measured every configuration, changed the cache settings and tested with real tasks for two weeks. In the end, it was about twelve percent faster and the team used it every day.'
  const historico = [{ papel: 'assistant', texto: pergunta }, { papel: 'user', texto: historia }]
  const r = await chamar(mensagensDe(instrucaoDoEntrevistador({ entrevistador: ENTREVISTADORES[1], pergunta, fase: 'seguimento' }), historico))
  anotar('entrevistador (um seguimento)', r, r && { 'uma pergunta só': interrogacoes(r.texto) === 1, 'até 45 palavras': palavras(r.texto) <= 45, 'sem português': !PORTUGUES.test(r.texto), 'no papel': !META.test(r.texto) })
}

// 8 a 12. Correção: duas frases certas, duas com erros típicos de brasileiro e uma em que ele se perdeu.
const contexto = [{ papel: 'assistant', texto: m.abertura }]
const falas = [
  { fala: "I've been working as a backend developer for six years, mostly with Java and Node.", errada: false },
  { fala: "I'm looking for a role where I can work with AI in production.", errada: false },
  { fala: 'I have 30 years and I work in this company since 2019.', errada: true, espera: /30 years old|\bam 30\b|have (been working|worked)|i've (been working|worked)/i },
  { fala: 'Yesterday I go to the meeting and the people was very nice with me.', errada: true, espera: /\bwent\b|people were/i },
  { fala: "Sorry, I don't understand. Can you repeat, please?", errada: false, perdido: true },
]
const correcoes = { certasSemErro: 0, certas: 0, erradasAchadas: 0, erradas: 0, inventadosDescartados: 0, jsonValido: 0, perdidoCerto: 0 }
for (const [i, f] of falas.entries()) {
  const r = await chamar(pedidoDeCorrecao(m, contexto, f.fala), { maxTokens: 500, extra: comoJson('correcao', ESQUEMA_DA_CORRECAO) })
  if (!r) { anotar(`correção ${i + 1}`, null); continue }
  const bruto = lerJson(r.texto)
  const c = lerCorrecao(r.texto, f.fala)
  if (bruto) correcoes.jsonValido++
  correcoes.inventadosDescartados += Math.max(0, (Array.isArray(bruto?.erros) ? bruto.erros.length : 0) - c.erros.length)
  const perdidoOk = c.perdido === Boolean(f.perdido)
  if (perdidoOk) correcoes.perdidoCerto++
  const conferencias = { 'JSON válido': Boolean(bruto), 'perdido certo': perdidoOk }
  if (f.errada) {
    correcoes.erradas++
    const achou = c.erros.length > 0 && c.erros.some((e) => f.espera.test(e.certo) || f.espera.test(c.corrigido))
    if (achou) correcoes.erradasAchadas++
    conferencias['achou o erro'] = achou
  } else if (!f.perdido) {
    correcoes.certas++
    if (c.erros.length === 0) correcoes.certasSemErro++
    conferencias['nenhum erro inventado'] = c.erros.length === 0
  }
  anotar(`correção ${i + 1}${f.perdido ? ' (perdido)' : f.errada ? ' (com erro)' : ' (certa)'}`, { ...r, texto: JSON.stringify({ erros: c.erros.map((e) => `${e.dito} -> ${e.certo} (${e.tipo})`), perdido: c.perdido, nivel: c.nivel }) }, conferencias)
}

// 13. Memória da conversa livre: até 5 fatos curtos, em inglês, na terceira pessoa.
{
  const historico = [
    { papel: 'assistant', texto: SAM.abertura },
    { papel: 'user', texto: "I'm starting a new course next March with my brother." },
    { papel: 'assistant', texto: 'Nice! What is the course about?' },
    { papel: 'user', texto: "I work as a backend developer at a bank, mostly Java, and I'm interviewing for AI roles." },
    { papel: 'assistant', texto: 'Nice. What do you do for fun?' },
    { papel: 'user', texto: "On weekends I like hiking, and I'm learning to play the guitar." },
  ]
  const r = await chamar(pedidoDeMemoria(historico, ['He has a brother.']), { maxTokens: 300, extra: comoJson('memoria', ESQUEMA_DA_MEMORIA) })
  const fatos = r ? lerFatos(lerJson(r.texto), ['He has a brother.']) : []
  anotar('memória (fatos)', r && { ...r, texto: JSON.stringify(fatos) }, r && {
    'de 1 a 5 fatos': fatos.length >= 1 && fatos.length <= 5,
    'cada um com até 15 palavras': fatos.every((f) => palavras(f) <= 15),
    'na terceira pessoa': fatos.every((f) => /^(He|His)\b/.test(f)),
    'sem português': fatos.every((f) => !PORTUGUES.test(f)),
    'lembra o curso': fatos.some((f) => /course/i.test(f)),
  })
}
// 14. Dica: uma frase curta que ele poderia dizer agora.
{
  const historico = [{ papel: 'assistant', texto: m.abertura }, { papel: 'user', texto: "Hi, I'm Tiago." }, { papel: 'assistant', texto: 'Nice to meet you, Tiago! How long have you been working as a developer?' }]
  const r = await chamar(pedidoDeDica({ historico, tarefasQueFaltam: [m.objetivos[1], m.objetivos[2]], cefr: m.nivel }), { maxTokens: 120, extra: comoJson('dica', ESQUEMA_DA_DICA, 0.5) })
  const dica = r ? String(lerJson(r.texto)?.dica ?? '') : ''
  anotar('dica', r && { ...r, texto: dica }, r && { 'até 25 palavras': dica && palavras(dica) <= 25, 'em inglês': !PORTUGUES.test(dica), 'na primeira pessoa': /\b(I|I'm|I've|my)\b/.test(dica), 'não inventa números': !/\d/.test(dica) })
}
// 15. "Como se diz": português para inglês falado.
{
  const r = await chamar(pedidoComoDizer('Eu queria saber se a vaga aceita trabalho remoto', [{ papel: 'assistant', texto: 'Do you have any questions for me?' }]), { maxTokens: 200, extra: comoJson('comodizer', ESQUEMA_DO_COMO_DIZER, 0.3) })
  const j = r ? lerJson(r.texto) : null
  const ingles = String(j?.ingles ?? '')
  anotar('como se diz', r && { ...r, texto: `${ingles}${j?.nota ? ` | nota: ${j.nota}` : ''}` }, r && { 'até 25 palavras': ingles && palavras(ingles) <= 25, 'em inglês': !PORTUGUES.test(ingles), 'fala do remoto': /remote/i.test(ingles), 'nota curta': palavras(j?.nota ?? '') <= 14 })
}
// 16. Mais uma do nível 2 com a pergunta já feita na lista: não volta a ela.
{
  const abertura = cena.outro?.abertura ?? m.abertura
  const historico = [
    { papel: 'assistant', texto: abertura },
    { papel: 'user', texto: "I'm Tiago, I'm a backend developer in Brazil." },
    { papel: 'assistant', texto: 'Nice to meet you, Tiago. What are you looking for in your next role?' },
    { papel: 'user', texto: 'I want to work with AI products, in a team that measures things.' },
  ]
  const feitas = [...perguntasDe(abertura), 'What are you looking for in your next role?']
  const r = await chamar(mensagensDe(instrucaoDoParceiro(m, { batePapo: true, nivel: 2, cena, perguntasFeitas: feitas, feitos: ['a'] }), historico))
  anotar('parceiro nível 2 (segunda fala)', r, r && conferirParceiro(r.texto, { feitas, segredo: SEGREDO }))
}

const feitos = resultados.filter((x) => !x.pulado)
const tempos = feitos.map((x) => x.ms).sort((a, b) => a - b)
console.log('\nResumo:', JSON.stringify({
  pedidos: resultados.length, pulados, passaram: feitos.filter((x) => x.ok).length, falharam: feitos.filter((x) => !x.ok).map((x) => `${x.nome}: ${x.falhas.join(', ')}`),
  correcao: correcoes, medianaMs: tempos[Math.floor((tempos.length - 1) / 2)] ?? null, maiorMs: tempos.at(-1) ?? null,
}, null, 1))
if (feitos.some((x) => !x.ok)) process.exitCode = 1
