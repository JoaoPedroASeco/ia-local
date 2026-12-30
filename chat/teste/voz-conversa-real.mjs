// Conversa por voz de ponta a ponta com o modelo de verdade: mede quanto o aluno espera entre parar de
// falar e ouvir o parceiro. Sobe um chat à parte (porta 4405, banco e progresso temporários) falando com a
// plataforma de verdade (8080), que carrega o 35B no primeiro pedido. Não mexe no chat da 4400 nem no
// progresso do usuário. Precisa da placa livre (sem jogo, sem trabalho do Estúdio).
//
//   node teste/voz-conversa-real.mjs [--missao e1u1m1] [--falas 6]
//
// As falas do aluno são geradas pela própria voz (Kokoro, voz masculina americana, a 16 kHz): o tempo de
// reconhecimento é realista, o acerto não (voz limpa e sem sotaque).

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)
const opcao = (nome, padrao) => { const i = args.indexOf(`--${nome}`); return i >= 0 ? args[i + 1] : padrao }
const MISSAO = opcao('missao', 'e1u1m1') // do aquecimento: aberta num progresso novo
const N = Number(opcao('falas', 6))
const PORTA = 4405
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'voz-conversa-real-'))
const ORIGEM = `http://127.0.0.1:${PORTA}`

Object.assign(process.env, {
  CHAT_PORTA: String(PORTA),
  CHAT_DB: path.join(TMP, 'chat.db'),
  LLAMA_URL: process.env.LLAMA_URL ?? 'http://127.0.0.1:8080',
  CHAT_SEM_LIGAR: '1',
  CHAT_SEM_VIGIA_DO_ESTUDIO: '1',
  CHAT_REMOTO: path.join(TMP, 'remoto.json'),
  ESTUDIO_RAIZ: path.join(TMP, 'estudio'), ESTUDIO_MOTOR_URL: 'http://127.0.0.1:1', ESTUDIO_IGNORAR_PLACA: '1',
  CENTRAL_SEM_OPERAR: '1', CHAT_ASSISTENTE: 'off', CENTRAL_DIR: path.join(TMP, 'central'), CENTRAL_GERENCIADOR_URL: 'http://127.0.0.1:1',
  CHAT_ESPECIALISTAS_DB: path.join(TMP, 'indice.db'), CHAT_ESPECIALISTAS_DOCS: path.join(TMP, 'docs'),
})

const { criarVoz, TAXA_ENTRADA, floatParaPcm16 } = await import('../voz.mjs')
await import('../servidor.mjs')

// Falas do aluno na missão "Prazer em conhecer", com erros típicos de quem fala português.
const FALAS = [
  "Hi, nice to meet you! My name is Tiago and I'm from Recife, in the northeast of Brazil.",
  'I have thirty years and I work as a software developer since six years.',
  'I work with React and Node in a company of logistics, it is very interesting.',
  "In the weekends I like to play video games and go to the park with my friends.",
  'I want to visit Canada because the people is very friendly and the parks are more better.',
  'What about you? What do you do in the company?',
  'I am agree, the first day is always a little bit stressful.',
  "Thank you so much, I'm very happy to be part of the team.",
]

const api = async (metodo, rota, corpo, cabecalhos = {}) => {
  const r = await fetch(`${ORIGEM}${rota}`, { method: metodo, headers: { origin: ORIGEM, ...(corpo instanceof Uint8Array ? { 'content-type': 'application/octet-stream' } : corpo ? { 'content-type': 'application/json' } : {}), ...cabecalhos }, body: corpo instanceof Uint8Array ? corpo : corpo ? JSON.stringify(corpo) : undefined })
  return r
}

/** Gera a fala do aluno e devolve PCM16 a 16 kHz. */
async function falaDoAluno(voz, texto) {
  const pedacos = []
  let taxa = 24000
  await voz.falar(texto, { voz: 'am_michael', aoPedaco: (a, t) => { pedacos.push(a); taxa = t } })
  const total = new Float32Array(pedacos.reduce((n, p) => n + p.length, 0))
  let i = 0
  for (const p of pedacos) { total.set(p, i); i += p.length }
  const passo = taxa / TAXA_ENTRADA
  const saida = new Float32Array(Math.floor(total.length / passo))
  for (let j = 0; j < saida.length; j++) {
    const a = Math.floor(j * passo); const b = Math.min(total.length, Math.floor((j + 1) * passo))
    let s = 0; for (let k = a; k < b; k++) s += total[k]; saida[j] = s / Math.max(1, b - a)
  }
  return { pcm: new Uint8Array(floatParaPcm16(saida)), segundos: saida.length / TAXA_ENTRADA }
}

/** Manda a fala e mede os eventos da resposta. */
async function turno(sessao, pcm) {
  const t0 = performance.now()
  const r = await api('POST', `/api/ingles/conversar?sessao=${sessao}&voz=af_heart`, pcm)
  if (r.status !== 200) throw new Error(`conversar: ${r.status} ${await r.text()}`)
  const marcas = {}
  let resposta = ''
  let ouvi = ''
  let audioSegundos = 0
  const decodificador = new TextDecoder()
  let resto = ''
  for await (const pedaco of r.body) {
    resto += decodificador.decode(pedaco, { stream: true })
    let i
    while ((i = resto.indexOf('\n\n')) >= 0) {
      const bloco = resto.slice(0, i); resto = resto.slice(i + 2)
      const nome = /^event: (.+)$/m.exec(bloco)?.[1]
      const dado = JSON.parse(/^data: (.+)$/m.exec(bloco)?.[1] ?? '{}')
      const t = Math.round(performance.now() - t0)
      if (!(nome in marcas) || nome === 'fim') marcas[nome] = t
      if (nome === 'ouvi') ouvi = dado.texto
      if (nome === 'resposta') resposta = dado.texto
      if (nome === 'audio') audioSegundos += Buffer.from(dado.pcm, 'base64').length / 2 / dado.taxa
      if (nome === 'erro') throw new Error(dado.erro)
    }
  }
  return { marcas, ouvi, resposta, audioSegundos }
}

const mediana = (l) => { const s = [...l].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null }

try {
  const voz = criarVoz()
  console.log(`Conversa por voz de ponta a ponta, ${new Date().toISOString()}, missão ${MISSAO}`)
  const ini = await api('POST', '/api/ingles/iniciar', { missao: MISSAO })
  const inicio = await ini.json()
  if (ini.status !== 201) throw new Error(`iniciar: ${ini.status} ${JSON.stringify(inicio)}`)
  console.log(`abertura (${inicio.abertura?.length ?? 0} caracteres)`)
  const linhas = []
  for (const texto of FALAS.slice(0, N)) {
    const { pcm, segundos } = await falaDoAluno(voz, texto)
    const t = await turno(inicio.sessao, pcm)
    const c0 = performance.now()
    const corr = await api('POST', '/api/ingles/corrigir', { sessao: inicio.sessao })
    const correcao = await corr.json()
    const corrigirMs = Math.round(performance.now() - c0)
    const palavras = t.resposta.split(/\s+/).filter(Boolean).length
    linhas.push({ texto, segundos, ...t.marcas, corrigirMs, palavras, audioSegundos: Number(t.audioSegundos.toFixed(2)), ouviCerto: t.ouvi, adiado: Boolean(correcao.adiado), erros: correcao.correcao?.erros?.length ?? null })
    console.log(`fala ${segundos.toFixed(1)} s -> ouvi ${t.marcas.ouvi} ms, primeiro texto ${t.marcas.texto} ms, primeira voz ${t.marcas.audio} ms, resposta ${t.marcas.resposta} ms (${palavras} palavras, ${t.audioSegundos.toFixed(1)} s de voz), fim ${t.marcas.fim} ms; correção ${corrigirMs} ms`)
    console.log(`   aluno: ${texto}\n   ouvi:  ${t.ouvi}\n   parceiro: ${t.resposta}`)
  }
  // A primeira fala inclui carregar o reconhecimento e a voz; o resumo usa as outras.
  const resto = linhas.slice(1)
  const resumo = {
    ouviMs: mediana(resto.map((l) => l.ouvi)), primeiroTextoMs: mediana(resto.map((l) => l.texto)), primeiraVozMs: mediana(resto.map((l) => l.audio)),
    respostaMs: mediana(resto.map((l) => l.resposta)), fimMs: mediana(resto.map((l) => l.fim)), corrigirMs: mediana(resto.map((l) => l.corrigirMs)), palavras: mediana(resto.map((l) => l.palavras)),
  }
  console.log('\nMedianas (sem a primeira fala):', JSON.stringify(resumo))
  const pasta = path.join(AQUI, 'resultados')
  fs.mkdirSync(pasta, { recursive: true })
  const arq = path.join(pasta, `voz-conversa-real-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`)
  fs.writeFileSync(arq, JSON.stringify({ quando: new Date().toISOString(), missao: MISSAO, resumo, linhas }, null, 2))
  console.log(`Resultado em ${arq}`)
  voz.desligar()
} catch (e) {
  console.error('FALHOU:', e.message)
  process.exitCode = 1
} finally {
  // O banco temporário fica preso enquanto o servidor está aberto: o que não sair agora fica na pasta temporária.
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* fica para a limpeza do Windows */ }
  process.exit()
}
