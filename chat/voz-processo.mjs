// Processo do motor de voz (aberto por voz.mjs com fork). Carrega os modelos no primeiro uso e atende,
// pela IPC, pedidos de ouvir (amostras a 16 kHz para texto), falar (texto para amostras, em pedaços) e
// achar fala (Silero). Não abre porta nenhuma e não fala com a internet.

import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { criarFonetizador, lerDicionario, paraCodigos } from './voz-fonemas.mjs'
import { ARQUIVO_VAD, MODELOS_DE_FALAR, MODELOS_DE_OUVIR, TAXA_ENTRADA, numerosPorExtenso, paraFala } from './voz.mjs'

const LEXICO_EXTRA = path.join(path.dirname(fileURLToPath(import.meta.url)), 'voz-lexico.txt')

const RAIZ = process.env.VOZ_RAIZ
const MODELOS = path.join(RAIZ, 'modelos')
const OUVIR = process.env.VOZ_OUVIR ?? 'parakeet-0.6b'
const FALAR = process.env.VOZ_FALAR ?? 'kokoro'
const FIOS = { ouvir: 4, falar: 3, ...JSON.parse(process.env.VOZ_FIOS || '{}') }

const exigir = createRequire(path.join(RAIZ, 'lib', 'package.json'))
const sherpa = exigir('sherpa-onnx-node')

/** O arquivo da pasta que casa com o padrão, preferindo a versão int8. */
function achar(pasta, padrao) {
  const nomes = fs.readdirSync(pasta).filter((n) => padrao.test(n))
  const escolhido = nomes.find((n) => /int8/i.test(n)) ?? nomes[0]
  if (!escolhido) throw new Error(`não achei ${padrao} em ${pasta}`)
  return path.join(pasta, escolhido)
}

let reconhecedor = null
let voz = null
let detector = null
let fonetizar = null

async function carregarOuvir() {
  if (reconhecedor) return reconhecedor
  const def = MODELOS_DE_OUVIR[OUVIR]
  const pasta = path.join(MODELOS, def.pasta)
  const modelConfig = { tokens: achar(pasta, /^tokens\.txt$/), numThreads: FIOS.ouvir, provider: 'cpu', debug: 0 }
  if (def.tipo === 'transducer') {
    modelConfig.transducer = { encoder: achar(pasta, /^encoder.*\.onnx$/), decoder: achar(pasta, /^decoder.*\.onnx$/), joiner: achar(pasta, /^joiner.*\.onnx$/) }
    modelConfig.modelType = 'nemo_transducer'
  } else if (def.tipo === 'moonshine') {
    const nomes = fs.readdirSync(pasta)
    const um = (re) => { const n = nomes.filter((x) => re.test(x)); return n.length ? path.join(pasta, n.find((x) => /int8|quant/i.test(x)) ?? n[0]) : undefined }
    // Formato antigo (quatro arquivos) ou novo (codificador e decodificador único, .ort): só vai o que existe.
    const partes = { preprocessor: um(/^preprocess/), encoder: um(/^encode/), uncachedDecoder: um(/^uncached/), cachedDecoder: um(/^cached/), mergedDecoder: um(/merged/) }
    modelConfig.moonshine = Object.fromEntries(Object.entries(partes).filter(([, v]) => v))
  }
  reconhecedor = await sherpa.OfflineRecognizer.createAsync({ featConfig: { sampleRate: TAXA_ENTRADA, featureDim: 80 }, modelConfig })
  return reconhecedor
}

async function carregarFalar() {
  if (voz) return voz
  const pasta = path.join(MODELOS, MODELOS_DE_FALAR[FALAR].pasta)
  const americano = achar(pasta, /^lexicon-us-en\.txt$/)
  const britanico = fs.existsSync(path.join(pasta, 'lexicon-gb-en.txt')) ? path.join(pasta, 'lexicon-gb-en.txt') : null
  const tokens = achar(pasta, /^tokens\.txt$/)
  // Dicionário extra (nomes brasileiros, termos de dev): só entra a linha cujos símbolos o modelo conhece.
  const simbolos = new Set(fs.readFileSync(tokens, 'utf8').split('\n').map((l) => l.split(' ')[0]).filter(Boolean))
  const extra = fs.existsSync(LEXICO_EXTRA) ? fs.readFileSync(LEXICO_EXTRA, 'utf8').split(/\r?\n/).filter((l) => l.trim()) : []
  const validas = extra.filter((l) => l.trim().split(/\s+/).slice(1).every((s) => simbolos.has(s)))
  if (validas.length < extra.length) console.error(`voz: ${extra.length - validas.length} linha(s) do dicionário extra com símbolo desconhecido ficaram de fora`)
  const arquivoExtra = path.join(RAIZ, 'lexico-extra.txt')
  fs.writeFileSync(arquivoExtra, validas.join('\n') + '\n')
  // A pronúncia sai daqui (voz-fonemas.mjs): americano primeiro, formas derivadas, britânico só no fim.
  fonetizar = criarFonetizador({
    americano: lerDicionario(fs.readFileSync(americano, 'utf8')),
    britanico: britanico ? lerDicionario(fs.readFileSync(britanico, 'utf8')) : new Map(),
    extra: lerDicionario(validas.join('\n')),
  })
  const kokoro = {
    model: achar(pasta, /^model.*\.onnx$/),
    voices: achar(pasta, /^voices\.bin$/),
    tokens,
    // Só para o caminho de reserva (texto direto). No sherpa-onnx o último dicionário vence: o extra vai depois.
    lexicon: [americano, arquivoExtra].join(','),
  }
  const v = await sherpa.OfflineTts.createAsync({ model: { kokoro, numThreads: FIOS.falar, provider: 'cpu', debug: 0 }, maxNumSentences: 1 })
  // As vozes em inglês são as 28 primeiras da tabela (voz.mjs): um arquivo de vozes menor é outro modelo.
  if (v.numSpeakers < 28) throw new Error(`o arquivo de vozes tem ${v.numSpeakers} vozes; esperava ao menos 28`)
  voz = v
  return voz
}

function carregarVad() {
  detector ??= { config: { sileroVad: { model: path.join(MODELOS, ARQUIVO_VAD), threshold: 0.5, minSilenceDuration: 0.25, minSpeechDuration: 0.15, windowSize: 512, maxSpeechDuration: 30 }, sampleRate: TAXA_ENTRADA, numThreads: 1, provider: 'cpu', debug: 0 } }
  return detector
}

/** Segundos de fala nas amostras, pelo Silero. */
function segundosDeFala(amostras) {
  const { config } = carregarVad()
  const vad = new sherpa.Vad(config, 60)
  const janela = 512
  let fala = 0
  for (let i = 0; i + janela <= amostras.length; i += janela) {
    vad.acceptWaveform(amostras.subarray(i, i + janela))
    while (!vad.isEmpty()) { fala += vad.front().samples.length; vad.pop() }
  }
  vad.flush()
  while (!vad.isEmpty()) { fala += vad.front().samples.length; vad.pop() }
  return fala / TAXA_ENTRADA
}
const temVad = () => fs.existsSync(path.join(MODELOS, ARQUIVO_VAD))

const cancelados = new Set()

async function atender(m) {
  const t0 = performance.now()
  if (m.tipo === 'cancelar') { cancelados.add(m.alvo); return }
  try {
    if (m.tipo === 'aquecer') {
      await Promise.all([carregarOuvir().catch(() => null), carregarFalar().catch(() => null)])
      return process.send({ id: m.id, ok: true, ms: Math.round(performance.now() - t0), ouvir: Boolean(reconhecedor), falar: Boolean(voz) })
    }
    if (m.tipo === 'ouvir') {
      // Tosse, porta, ruído: sem fala de verdade o trecho nem vai ao reconhecimento (que às vezes inventa palavras).
      if (m.vad && temVad()) {
        const fala = segundosDeFala(m.amostras)
        if (fala < 0.2) return process.send({ id: m.id, ok: true, texto: '', semFala: true, falaSegundos: fala, ms: Math.round(performance.now() - t0) })
      }
      const r = await carregarOuvir()
      const carga = Math.round(performance.now() - t0)
      const fluxo = r.createStream()
      // Um pouco de silêncio no fim ajuda o modelo a fechar a última palavra.
      const amostras = new Float32Array(m.amostras.length + TAXA_ENTRADA * 0.3)
      amostras.set(m.amostras)
      fluxo.acceptWaveform({ sampleRate: TAXA_ENTRADA, samples: amostras })
      const resultado = await r.decodeAsync(fluxo)
      const texto = String(resultado?.text ?? '').replace(/\s+/g, ' ').trim()
      return process.send({ id: m.id, ok: true, texto, ms: Math.round(performance.now() - t0) - carga, cargaMs: carga, segundos: m.amostras.length / TAXA_ENTRADA })
    }
    if (m.tipo === 'falar') {
      const v = await carregarFalar()
      const carga = Math.round(performance.now() - t0)
      if (!m.texto) return process.send({ id: m.id, ok: true, ms: 0, taxa: v.sampleRate, segundos: 0 })
      let primeiro = null
      let amostras = 0
      const texto = numerosPorExtenso(paraFala(m.texto))
      const { frases, desconhecidas } = fonetizar(texto)
      if (!frases.length) return process.send({ id: m.id, ok: true, ms: 0, cargaMs: carga, taxa: v.sampleRate, segundos: 0, desconhecidas: desconhecidas.length })
      const r = await v.generateAsync({
        text: texto, sid: m.sid, speed: m.velocidade,
        generationConfig: { sid: m.sid, speed: m.velocidade, phonemeCodepoints: paraCodigos(frases) },
        onProgress: ({ samples }) => {
          if (cancelados.has(m.id)) return 0
          if (samples?.length) {
            primeiro ??= Math.round(performance.now() - t0) - carga
            amostras += samples.length
            process.send({ id: m.id, pedaco: Float32Array.from(samples), taxa: v.sampleRate })
          }
          return 1
        },
      })
      // Sem pedaços pelo caminho (versões que só devolvem no fim): manda tudo de uma vez.
      if (!amostras && r?.samples?.length && !cancelados.has(m.id)) {
        primeiro = Math.round(performance.now() - t0) - carga
        amostras = r.samples.length
        process.send({ id: m.id, pedaco: Float32Array.from(r.samples), taxa: v.sampleRate })
      }
      const cancelado = cancelados.delete(m.id)
      return process.send({ id: m.id, ok: !cancelado, cancelado, ms: Math.round(performance.now() - t0) - carga, cargaMs: carga, primeiroMs: primeiro, taxa: v.sampleRate, segundos: amostras / v.sampleRate, desconhecidas: desconhecidas.length })
    }
    if (m.tipo === 'memoria') return process.send({ id: m.id, ok: true, rssMiB: Math.round(process.memoryUsage.rss() / 1048576) })
    if (m.tipo === 'vad') return process.send({ id: m.id, ok: true, segundos: segundosDeFala(m.amostras), ms: Math.round(performance.now() - t0) })
    process.send({ id: m.id, ok: false, erro: `pedido desconhecido: ${m.tipo}` })
  } catch (e) {
    process.send({ id: m.id, ok: false, erro: `Motor de voz: ${e.message}` })
  }
}

process.on('message', (m) => { atender(m) })
process.on('disconnect', () => process.exit(0))
process.send({ tipo: 'pronto' })
