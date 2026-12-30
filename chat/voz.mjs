// Motor de voz do curso de inglês: ouvir (fala para texto) e falar (texto para voz), neste PC, no processador.
//
// Os modelos (Parakeet para ouvir, Kokoro para falar, Silero para achar a fala) rodam pelo sherpa-onnx num
// processo à parte (voz-processo.mjs): uma falha nele não derruba o chat, e desligar devolve a memória na hora.
// O processo liga no primeiro uso e desliga depois de 10 minutos parado. Nada vai para a placa de vídeo: ela
// fica com o modelo de texto, que é quem mais precisa dela numa conversa.
//
// Biblioteca e modelos ficam fora do repositório, em %LLM_RAIZ%\voz (instalar-voz.mjs).

import { fork } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RAIZ } from '../raiz.mjs'

export const RAIZ_VOZ = process.env.VOZ_RAIZ ?? path.join(RAIZ, 'voz')
export const TAXA_ENTRADA = 16000

// ---------- o que existe (o processo filho acha os arquivos dentro de cada pasta) ----------

export const MODELOS_DE_OUVIR = {
  'parakeet-0.6b': { nome: 'Parakeet TDT 0.6B v2 (NVIDIA)', pasta: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8', tipo: 'transducer' },
  'parakeet-110m': { nome: 'Parakeet TDT 110M (NVIDIA)', pasta: 'sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8', tipo: 'transducer' },
  'moonshine-base': { nome: 'Moonshine Base (Useful Sensors)', pasta: 'sherpa-onnx-moonshine-base-en-quantized-2026-02-27', tipo: 'moonshine' },
}
export const MODELOS_DE_FALAR = {
  kokoro: { nome: 'Kokoro 82M v1.0', pasta: 'kokoro-multi-lang-v1_0' },
  'kokoro-int8': { nome: 'Kokoro 82M v1.0 (int8)', pasta: 'kokoro-int8-multi-lang-v1_0' },
}
export const ARQUIVO_VAD = 'silero_vad.onnx'

// Vozes em inglês do Kokoro v1.0, com o número de cada uma no arquivo de vozes do sherpa-onnx.
// Conferido em 19/12/2026 no metadado id2speaker do model.onnx do kokoro-multi-lang-v1_0 (0 af_alloy ... 27 bm_lewis,
// depois as outras línguas); voz-processo.mjs recusa um arquivo de vozes com menos de 28.
export const VOZES = [
  { id: 'af_heart', sid: 3, nome: 'Heart', sotaque: 'americano', genero: 'f' },
  { id: 'af_bella', sid: 2, nome: 'Bella', sotaque: 'americano', genero: 'f' },
  { id: 'af_nicole', sid: 6, nome: 'Nicole', sotaque: 'americano', genero: 'f' },
  { id: 'af_sarah', sid: 9, nome: 'Sarah', sotaque: 'americano', genero: 'f' },
  { id: 'am_michael', sid: 16, nome: 'Michael', sotaque: 'americano', genero: 'm' },
  { id: 'am_adam', sid: 11, nome: 'Adam', sotaque: 'americano', genero: 'm' },
  { id: 'am_eric', sid: 13, nome: 'Eric', sotaque: 'americano', genero: 'm' },
  { id: 'bf_emma', sid: 21, nome: 'Emma', sotaque: 'britânico', genero: 'f' },
  { id: 'bf_isabella', sid: 22, nome: 'Isabella', sotaque: 'britânico', genero: 'f' },
  { id: 'bm_george', sid: 26, nome: 'George', sotaque: 'britânico', genero: 'm' },
  { id: 'bm_lewis', sid: 27, nome: 'Lewis', sotaque: 'britânico', genero: 'm' },
]
export const VOZ_PADRAO = 'af_heart'
export const vozPorId = (id) => VOZES.find((v) => v.id === id) ?? VOZES.find((v) => v.id === VOZ_PADRAO)

// ---------- funções puras (conferidas por teste) ----------

/** PCM de 16 bits (little-endian) para amostras de -1 a 1. */
export function pcm16ParaFloat(buf) {
  const n = Math.floor(buf.length / 2)
  const saida = new Float32Array(n)
  for (let i = 0; i < n; i++) saida[i] = buf.readInt16LE(i * 2) / 32768
  return saida
}

/** Amostras de -1 a 1 para PCM de 16 bits, num Buffer. */
export function floatParaPcm16(amostras) {
  const buf = Buffer.alloc(amostras.length * 2)
  for (let i = 0; i < amostras.length; i++) {
    const v = Math.max(-1, Math.min(1, amostras[i]))
    buf.writeInt16LE(Math.round(v < 0 ? v * 32768 : v * 32767), i * 2)
  }
  return buf
}

/** Arquivo WAV (PCM 16 bits, mono). */
export function wav(amostras, taxa) {
  const dados = floatParaPcm16(amostras)
  const cab = Buffer.alloc(44)
  cab.write('RIFF', 0); cab.writeUInt32LE(36 + dados.length, 4); cab.write('WAVE', 8)
  cab.write('fmt ', 12); cab.writeUInt32LE(16, 16); cab.writeUInt16LE(1, 20); cab.writeUInt16LE(1, 22)
  cab.writeUInt32LE(taxa, 24); cab.writeUInt32LE(taxa * 2, 28); cab.writeUInt16LE(2, 32); cab.writeUInt16LE(16, 34)
  cab.write('data', 36); cab.writeUInt32LE(dados.length, 40)
  return Buffer.concat([cab, dados])
}

/** Volume médio (RMS) em dBFS: -100 é silêncio, 0 é o máximo. */
export function dbfs(amostras) {
  if (!amostras.length) return -100
  let soma = 0
  for (const v of amostras) soma += v * v
  return Math.max(-100, 20 * Math.log10(Math.sqrt(soma / amostras.length) + 1e-10))
}

const ABREVIACOES = /\b(?:mr|mrs|ms|dr|st|vs|etc|e\.g|i\.e|no|approx)\.$/i

/**
 * Corta o texto que chega aos pedaços em frases prontas para a voz. Uma frase só está pronta quando a pontuação
 * final vem seguida de espaço (ou o texto acabou): "3." pode ser o começo de "3.5". Frase muito curta ("Oh.")
 * junta com a seguinte, para a voz não sair picotada.
 */
export function dividirFrases(texto, { fim = false, minimo = 12 } = {}) {
  const prontas = []
  let inicio = 0
  const re = /[.!?…]+["')\]]?\s+/g
  let m
  while ((m = re.exec(texto))) {
    const corte = m.index + m[0].length
    const frase = texto.slice(inicio, corte).trim()
    if (ABREVIACOES.test(texto.slice(inicio, m.index + m[0].trimEnd().length))) continue
    if (frase.length < minimo) continue // fica para juntar com a próxima
    prontas.push(frase)
    inicio = corte
  }
  let resto = texto.slice(inicio)
  if (fim && resto.trim()) { prontas.push(resto.trim()); resto = '' }
  return { prontas, resto }
}

/**
 * Tira o que a voz não deve ler: marcação, emojis e rubricas (*smiles*, [laughs]). Ênfase no meio da frase
 * (I *really* like it) perde só os asteriscos: a palavra fica.
 */
export function paraFala(texto) {
  return String(texto ?? '')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/(^|[.!?]\s+)\*[a-z][^*\n]{0,60}\*\s*/g, '$1')
    .replace(/\s*\*[a-z][^*\n]{0,60}\*\s*$/g, '')
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/\[[^\]\n]{1,80}\]/g, ' ')
    .replace(/[`#_~>|]/g, ' ')
    .replace(/\p{Extended_Pictographic}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// ---------- texto para a voz: números, siglas e palavras fora do dicionário ----------
// O Kokoro do sherpa-onnx 2.x lê só o que está no dicionário (sem espeak): número seria pulado em silêncio.
// Aqui ele vira palavra; siglas, derivadas e nomes ficam com voz-fonemas.mjs.

const UM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const DEZ = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

/** Inteiro por extenso, em inglês ("thirty", "one thousand two hundred"). */
export function porExtenso(n) {
  n = Math.floor(Math.abs(n))
  if (n < 20) return UM[n]
  if (n < 100) return DEZ[Math.floor(n / 10)] + (n % 10 ? ` ${UM[n % 10]}` : '')
  if (n < 1000) return `${UM[Math.floor(n / 100)]} hundred${n % 100 ? ` ${porExtenso(n % 100)}` : ''}`
  for (const [valor, nome] of [[1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand']]) {
    if (n >= valor) return `${porExtenso(Math.floor(n / valor))} ${nome}${n % valor ? ` ${porExtenso(n % valor)}` : ''}`
  }
  return String(n)
}
/** Ano do jeito falado: 2020 = "twenty twenty", 1999 = "nineteen ninety nine", 2005 = "two thousand five". */
export function ano(n) {
  if (n >= 2000 && n < 2010) return porExtenso(n)
  const a = Math.floor(n / 100)
  const b = n % 100
  return `${porExtenso(a)} ${b === 0 ? 'hundred' : b < 10 ? `oh ${UM[b]}` : porExtenso(b)}`
}
function ordinal(n) {
  const p = porExtenso(n).split(' ')
  const u = p.pop()
  const especiais = { one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' }
  return [...p, especiais[u] ?? (u.endsWith('y') ? `${u.slice(0, -1)}ieth` : `${u}th`)].join(' ')
}
const decimais = (d) => d.split('').map((c) => UM[Number(c)]).join(' ')

/** Troca números por palavras: dinheiro, porcentagem, hora, ordinal, ano, decimal, intervalo e inteiro. */
export function numerosPorExtenso(texto) {
  return String(texto)
    .replace(/(\d),(?=\d{3}\b)/g, '$1')
    .replace(/(R\$|US\$|\$|€|£)\s?(\d+)(?:\.(\d{1,2}))?\b/g, (_, moeda, inteiro, centavos) => {
      const nome = moeda === 'R$' ? ['real', 'reais'] : moeda === '€' ? ['euro', 'euros'] : moeda === '£' ? ['pound', 'pounds'] : ['dollar', 'dollars']
      const i = Number(inteiro)
      const c = centavos ? Number(centavos.padEnd(2, '0')) : 0
      return `${porExtenso(i)} ${i === 1 ? nome[0] : nome[1]}${c ? ` and ${porExtenso(c)} ${c === 1 ? 'cent' : 'cents'}` : ''}`
    })
    .replace(/\b(\d+)(?:\.(\d+))?\s?%/g, (_, i, d) => `${porExtenso(Number(i))}${d ? ` point ${decimais(d)}` : ''} percent`)
    .replace(/\b(\d{1,2}):(\d{2})\b(\s?[ap]\.?m(?:\.(?=\s+[a-z]))?)?/gi, (_, h, m, ap) => `${porExtenso(Number(h))}${m === '00' ? (ap ? '' : " o'clock") : Number(m) < 10 ? ` oh ${UM[Number(m)]}` : ` ${porExtenso(Number(m))}`}${ap ? ` ${ap.replace(/[.\s]/g, '').toLowerCase().split('').join(' ')}` : ''}`)
    .replace(/\b(\d{1,2})\s?([ap])\.?m(?:\.(?=\s+[a-z]))?(?![a-z])/gi, (_, h, ap) => `${porExtenso(Number(h))} ${ap.toLowerCase()} m`)
    .replace(/\b(\d+)(st|nd|rd|th)\b/gi, (_, n) => ordinal(Number(n)))
    .replace(/\b(\d+)\s?[-–]\s?(\d+)\b/g, (_, a, b) => `${a} to ${b}`)
    .replace(/\b(\d+)\.(\d+)\b/g, (_, i, d) => `${porExtenso(Number(i))} point ${decimais(d)}`)
    .replace(/\b\d+\b/g, (d) => {
      const n = Number(d)
      if (d.length === 4 && n >= 1100 && n < 2100) return ano(n)
      return d.length > 12 ? d.split('').map((c) => UM[Number(c)]).join(' ') : porExtenso(n)
    })
}

/** Ruídos que o reconhecimento às vezes devolve sozinhos: não são uma fala. */
export function soPreenchimento(texto) {
  const resto = String(texto ?? '').toLowerCase().replace(/\b(uh+|um+|hmm+|hm+|mm+|ah+|eh+|er+|oh)\b/g, ' ').replace(/[^a-z0-9]+/g, '')
  return resto.length === 0
}

// ---------- o processo ----------

const PROCESSO = path.join(path.dirname(fileURLToPath(import.meta.url)), 'voz-processo.mjs')

/**
 * O motor. `ouvir(amostras)` e `falar(texto, { aoPedaco })` mandam o pedido ao processo filho, que liga sozinho.
 * Sem a biblioteca ou sem os modelos, `disponivel()` diz o que falta e os pedidos voltam com { ok: false }.
 */
export function criarVoz({ raiz = RAIZ_VOZ, ociosoMs = 10 * 60_000, ouvirCom = process.env.VOZ_OUVIR ?? 'parakeet-0.6b', falarCom = process.env.VOZ_FALAR ?? 'kokoro', fios = {}, arquivoProcesso = process.env.VOZ_PROCESSO ?? PROCESSO } = {}) {
  let filho = null
  let ligando = null
  let seq = 0
  let relogio = null
  let pedidosFeitos = 0
  const pendentes = new Map()

  const existe = (...p) => fs.existsSync(path.join(raiz, ...p))
  function disponivel() {
    const lib = existe('lib', 'node_modules', 'sherpa-onnx-node', 'package.json')
    const ouvir = lib && existe('modelos', MODELOS_DE_OUVIR[ouvirCom]?.pasta ?? '-')
    const falar = lib && existe('modelos', MODELOS_DE_FALAR[falarCom]?.pasta ?? '-')
    return { lib, ouvir, falar, vad: lib && existe('modelos', ARQUIVO_VAD), conversa: ouvir && falar, ouvirCom, falarCom, ligado: Boolean(filho), pedidos: pedidosFeitos }
  }

  function adiarDesligar() {
    clearTimeout(relogio)
    relogio = setTimeout(() => { if (pendentes.size === 0) desligar() }, ociosoMs)
    relogio.unref?.()
  }

  function ligar() {
    if (filho) return Promise.resolve(filho)
    ligando ??= new Promise((resolve, reject) => {
      const p = fork(arquivoProcesso, [], {
        serialization: 'advanced',
        stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
        env: { ...process.env, VOZ_RAIZ: raiz, VOZ_OUVIR: ouvirCom, VOZ_FALAR: falarCom, VOZ_FIOS: JSON.stringify(fios) },
        windowsHide: true,
      })
      const falhou = (erro) => { ligando = null; reject(erro) }
      p.once('error', falhou)
      p.once('message', (m) => {
        if (m?.tipo !== 'pronto') return falhou(new Error('o motor de voz não respondeu'))
        filho = p
        ligando = null
        p.on('message', receber)
        resolve(p)
      })
      p.once('exit', (codigo) => {
        if (filho === p) filho = null
        if (ligando) falhou(new Error(`o motor de voz fechou ao ligar (código ${codigo})`))
        for (const [, pend] of pendentes) pend.resolve({ ok: false, erro: 'O motor de voz fechou no meio do pedido.' })
        pendentes.clear()
      })
    })
    return ligando
  }

  function receber(m) {
    const pend = pendentes.get(m?.id)
    if (!pend) return
    if (m.pedaco) return pend.aoPedaco?.(m.pedaco, m.taxa)
    pendentes.delete(m.id)
    adiarDesligar()
    pend.resolve(m)
  }

  async function pedir(tipo, dados, { aoPedaco, signal } = {}) {
    const d = disponivel()
    const precisa = tipo === 'ouvir' ? d.ouvir : tipo === 'falar' ? d.falar : tipo === 'vad' ? d.vad : d.lib
    if (!precisa) return { ok: false, erro: 'O motor de voz não está instalado neste PC.' }
    let p
    try { p = await ligar() } catch (e) { return { ok: false, erro: e.message } }
    const id = ++seq
    pedidosFeitos++
    clearTimeout(relogio)
    return new Promise((resolve) => {
      pendentes.set(id, { resolve, aoPedaco })
      if (signal) {
        if (signal.aborted) { pendentes.delete(id); return resolve({ ok: false, cancelado: true }) }
        signal.addEventListener('abort', () => { if (pendentes.has(id)) p.send({ id: ++seq, tipo: 'cancelar', alvo: id }) }, { once: true })
      }
      p.send({ id, tipo, ...dados })
    })
  }

  function desligar() {
    clearTimeout(relogio)
    const p = filho
    filho = null
    if (p) { try { p.kill() } catch { /* já saiu */ } }
  }

  return {
    disponivel,
    /** Amostras a 16 kHz para texto. Com vad, confere antes se há fala (senão { ok, texto: '', semFala }). */
    ouvir: (amostras, { vad = false, ...opcoes } = {}) => pedir('ouvir', { amostras, vad }, opcoes),
    /** Texto para voz, em pedaços (aoPedaco(amostras, taxa)). Devolve { ok, ms, taxa, segundos }. */
    falar: (texto, { voz = VOZ_PADRAO, velocidade = 1, aoPedaco, signal } = {}) => pedir('falar', { texto: paraFala(texto), sid: vozPorId(voz).sid, velocidade: Math.min(1.5, Math.max(0.5, Number(velocidade) || 1)) }, { aoPedaco, signal }),
    /** Quanto de fala há nas amostras (Silero). Devolve { ok, segundos }. */
    temFala: (amostras) => pedir('vad', { amostras }),
    /** Carrega os modelos antes do primeiro pedido (a primeira carga leva alguns segundos). */
    aquecer: () => pedir('aquecer', {}),
    /** Memória do processo de voz, em MiB (para as medições). */
    memoria: () => pedir('memoria', {}),
    desligar,
  }
}
