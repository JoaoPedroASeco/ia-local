// Mede o motor de voz de verdade (precisa do instalar-voz.mjs --todos). Não usa a placa nem o chat no ar.
//   node teste/voz-real.mjs                 todos os reconhecedores e as duas vozes
//   node teste/voz-real.mjs --sem-whisper   pula a comparação com o Whisper (FFmpeg)
//
// Frases com erros típicos de quem fala português são geradas pelo Kokoro em três vozes (americana feminina,
// americana masculina, britânica feminina), passadas para 16 kHz e, numa variante, com ruído de fundo.
// Para cada reconhecedor: tempo por frase, erro de palavras (WER) e quantos erros do aluno ele preservou.
// Um reconhecedor que "conserta" o inglês do aluno esconde justamente o que o curso precisa corrigir.
//
// A voz sintética é limpa e sem sotaque brasileiro: o número serve para comparar os modelos entre si,
// não para prever o acerto com a voz do aluno.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { criarVoz, wav } from '../voz.mjs'
import { ouvir as ouvirWhisper } from '../ingles.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const args = process.argv.slice(2)

const FRASES = [
  { texto: 'Hi, my name is Tiago and I have thirty years.', erro: 'i have thirty years' },
  { texto: 'I am working in this company since twenty twenty.', erro: 'i am working in this company since' },
  { texto: 'Yesterday I go to the office and talk with my manager about the project.', erro: 'yesterday i go to the office' },
  { texto: "She don't like to work on weekends, but she need to finish the deploy.", erro: "she don't like" },
  { texto: "I'm developer and I work with React and Node.", erro: "i'm developer" },
  { texto: 'Can you explain me how this API works?', erro: 'explain me how' },
  { texto: 'I have more than five years of experience with back end development.', erro: null },
  { texto: 'What do you think about remote work for software teams?', erro: null },
  { texto: 'In my last job, I was responsible for the payments service and the database migrations.', erro: null },
  { texto: 'I am agree with you, the meeting was very productive.', erro: 'i am agree' },
]
const VOZES = ['af_heart', 'am_michael', 'bf_emma']

// ---------- texto: normalização e WER ----------

const UNIDADES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const DEZENAS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
function ateCem(n) { return n < 20 ? UNIDADES[n] : `${DEZENAS[Math.floor(n / 10)]}${n % 10 ? ` ${UNIDADES[n % 10]}` : ''}` }
function numero(texto) {
  const n = Number(texto)
  if (texto.length === 4 && n >= 1100 && n < 2100) return `${ateCem(Math.floor(n / 100))} ${ateCem(n % 100)}`
  return n < 100 ? ateCem(n) : texto
}
export function normalizar(texto) {
  return String(texto).toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/\b\d+\b/g, (d) => numero(d))
    .replace(/-/g, ' ')
    .replace(/\bbackend\b/g, 'back end')
    .replace(/[^a-z0-9' ]+/g, ' ')
    .replace(/\bthiago\b|\btiego\b/g, 'tiago')
    .replace(/\bapi\b|\ba p i\b/g, 'api')
    .replace(/\s+/g, ' ')
    .trim()
}
function wer(referencia, hipotese) {
  const r = normalizar(referencia).split(' ')
  const h = normalizar(hipotese).split(' ').filter(Boolean)
  const d = Array.from({ length: r.length + 1 }, (_, i) => [i, ...Array(h.length).fill(0)])
  for (let j = 1; j <= h.length; j++) d[0][j] = j
  for (let i = 1; i <= r.length; i++) for (let j = 1; j <= h.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1))
  return d[r.length][h.length] / r.length
}

// ---------- áudio ----------

/** 24 kHz para 16 kHz: média de três (contra serrilhado) e interpolação linear. */
function para16k(amostras, taxa) {
  const suave = new Float32Array(amostras.length)
  for (let i = 0; i < amostras.length; i++) suave[i] = ((amostras[i - 1] ?? amostras[i]) + amostras[i] + (amostras[i + 1] ?? amostras[i])) / 3
  const passo = taxa / 16000
  const saida = new Float32Array(Math.floor(amostras.length / passo))
  for (let i = 0; i < saida.length; i++) { const p = i * passo; const a = Math.floor(p); saida[i] = suave[a] + (suave[Math.min(a + 1, suave.length - 1)] - suave[a]) * (p - a) }
  return saida
}
function comRuido(amostras, db = -38) {
  const amp = 10 ** (db / 20) * Math.sqrt(3)
  return amostras.map((v) => v + (Math.random() * 2 - 1) * amp)
}
const juntar = (p) => { const t = new Float32Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { t.set(x, i); i += x.length } return t }

async function sintetizar(voz, texto, vozId, velocidade = 1) {
  const pedacos = []
  let taxa = 24000
  const r = await voz.falar(texto, { voz: vozId, velocidade, aoPedaco: (a, t) => { pedacos.push(a); taxa = t } })
  if (!r.ok) throw new Error(r.erro)
  return { amostras: juntar(pedacos), taxa, ms: r.ms, primeiroMs: r.primeiroMs, cargaMs: r.cargaMs }
}

const mediana = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null }
const media = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length

// ---------- falar: Kokoro fp32 e int8 ----------

const resultado = { quando: new Date().toISOString(), cpu: os.cpus()[0].model, fios: os.cpus().length, falar: {}, ouvir: {} }
console.log(`Medição do motor de voz, ${resultado.quando} (${resultado.cpu})`)

const RESPOSTA = "That's great to hear! How long have you been working with React, and what do you like most about it?"
const amostrasPorVoz = {}
for (const falarCom of ['kokoro', 'kokoro-int8']) {
  const voz = criarVoz({ falarCom })
  if (!voz.disponivel().falar) { console.log(`${falarCom}: não instalado`); continue }
  const t0 = performance.now()
  const aquece = await sintetizar(voz, 'Hello there.', 'af_heart')
  const carga = Math.round(performance.now() - t0)
  const medidas = []
  for (let i = 0; i < 3; i++) {
    const s = await sintetizar(voz, RESPOSTA, 'af_heart')
    medidas.push({ ms: s.ms, primeiroMs: s.primeiroMs, segundos: s.amostras.length / s.taxa })
  }
  const segundos = medidas[0].segundos
  resultado.falar[falarCom] = { cargaMs: carga, frase: RESPOSTA, segundosDeAudio: +segundos.toFixed(2), msMediana: mediana(medidas.map((m) => m.ms)), primeiroPedacoMs: mediana(medidas.map((m) => m.primeiroMs)), vezesMaisRapidoQueTempoReal: +(segundos / (mediana(medidas.map((m) => m.ms)) / 1000)).toFixed(1), memoriaMiB: (await voz.memoria()).rssMiB }
  console.log(`falar ${falarCom}: carga ${carga} ms; ${segundos.toFixed(1)} s de áudio em ${resultado.falar[falarCom].msMediana} ms (primeiro pedaço ${resultado.falar[falarCom].primeiroPedacoMs} ms), memória ${resultado.falar[falarCom].memoriaMiB} MiB`)
  if (falarCom === 'kokoro') {
    // As frases de teste, uma vez por voz, já em 16 kHz.
    for (const v of VOZES) amostrasPorVoz[v] = await Promise.all(FRASES.map(async (f) => { const s = await sintetizar(voz, f.texto, v); return para16k(s.amostras, s.taxa) }))
  }
  voz.desligar()
  void aquece
}
if (!Object.keys(amostrasPorVoz).length) { console.log('Sem o Kokoro não há frases de teste.'); process.exit(1) }

// Algumas frases de exemplo, para ouvir depois se quiser.
const pastaAudio = path.join(os.tmpdir(), 'voz-real-amostras')
fs.mkdirSync(pastaAudio, { recursive: true })
for (const v of VOZES) fs.writeFileSync(path.join(pastaAudio, `${v}-0.wav`), wav(amostrasPorVoz[v][0], 16000))

// ---------- ouvir: cada reconhecedor ----------

const casos = []
for (const v of VOZES) for (const [i, a] of amostrasPorVoz[v].entries()) casos.push({ voz: v, frase: i, amostras: a, ruido: false })
for (const [i, a] of amostrasPorVoz.am_michael.entries()) casos.push({ voz: 'am_michael', frase: i, amostras: comRuido(a), ruido: true })

async function medirOuvir(nome, transcrever, extra = {}) {
  const linhas = []
  for (const c of casos) {
    const t0 = performance.now()
    const texto = await transcrever(c.amostras)
    const ms = Math.round(performance.now() - t0)
    const f = FRASES[c.frase]
    linhas.push({ voz: c.voz, ruido: c.ruido, frase: c.frase, texto, ms, segundos: c.amostras.length / 16000, wer: wer(f.texto, texto), errosPreservados: f.erro ? normalizar(texto).includes(f.erro) : null })
  }
  const limpas = linhas.filter((l) => !l.ruido)
  const comErro = linhas.filter((l) => l.errosPreservados !== null)
  const r = {
    ...extra,
    msMediana: mediana(linhas.map((l) => l.ms)),
    msMaximo: Math.max(...linhas.map((l) => l.ms)),
    werMedio: +media(limpas.map((l) => l.wer)).toFixed(3),
    werComRuido: +media(linhas.filter((l) => l.ruido).map((l) => l.wer)).toFixed(3),
    errosPreservados: `${comErro.filter((l) => l.errosPreservados).length} de ${comErro.length}`,
    exemplos: linhas.filter((l) => l.voz === 'am_michael' && !l.ruido).map((l) => l.texto),
    linhas,
  }
  resultado.ouvir[nome] = r
  console.log(`ouvir ${nome}: mediana ${r.msMediana} ms (máx ${r.msMaximo}), WER ${(r.werMedio * 100).toFixed(1)}% limpo / ${(r.werComRuido * 100).toFixed(1)}% com ruído, erros do aluno preservados ${r.errosPreservados}`)
}

for (const ouvirCom of ['parakeet-0.6b', 'parakeet-110m', 'moonshine-base']) {
  const voz = criarVoz({ ouvirCom })
  if (!voz.disponivel().ouvir) { console.log(`${ouvirCom}: não instalado`); continue }
  const t0 = performance.now()
  const primeiro = await voz.ouvir(casos[0].amostras)
  if (!primeiro.ok) { console.log(`${ouvirCom}: falhou (${primeiro.erro})`); voz.desligar(); continue }
  const carga = Math.round(performance.now() - t0)
  await medirOuvir(ouvirCom, async (a) => { const r = await voz.ouvir(a); return r.ok ? r.texto : `[erro: ${r.erro}]` }, { cargaMs: carga, memoriaMiB: (await voz.memoria()).rssMiB })
  voz.desligar()
}

if (!args.includes('--sem-whisper')) {
  for (const modo of ['rapido', 'preciso']) {
    await medirOuvir(`whisper-${modo === 'rapido' ? 'base.en' : 'small.en'}`, async (a) => {
      const arq = path.join(os.tmpdir(), `voz-real-${process.pid}.wav`)
      fs.writeFileSync(arq, wav(a, 16000))
      try { const r = await ouvirWhisper(arq, { modo }); return r.ok ? r.texto : '' } finally { fs.rmSync(arq, { force: true }) }
    }, { observacao: 'FFmpeg com o filtro Whisper, processo novo a cada frase (é como o curso funcionava)' })
  }
}

const pasta = path.join(AQUI, 'resultados')
fs.mkdirSync(pasta, { recursive: true })
const arquivo = path.join(pasta, `voz-real-${resultado.quando.slice(0, 16).replace(/[T:]/g, '-')}.json`)
fs.writeFileSync(arquivo, JSON.stringify(resultado, null, 1))
console.log(`\nResultado em ${arquivo}\nAmostras de áudio em ${pastaAudio}`)
