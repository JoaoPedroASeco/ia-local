// Medição de verdade: a plataforma cedendo a placa ao modelo do assistente pessoal (Ollama).
// Precisa da plataforma no ar (porta do config.json), do Ollama aberto com o modelo do gerenciador,
// da placa livre e de nenhum jogo aberto. Usa os dois modelos de verdade: leva uns 3 a 5 minutos.
//
//   node teste/real-ollama.mjs [--modelo-ollama qwen3.5:9b]
//
// O que confere:
//   1. Pedir a saída (keep_alive 0) no meio de uma resposta do Ollama não corta a resposta: o modelo
//      sai quando ela termina. É a premissa do pedido de saída da plataforma.
//   2. Com o modelo da plataforma na placa, o Ollama carrega o dele: a plataforma percebe, termina o que
//      estava fazendo e tira o modelo dela da placa (em quanto tempo, e quanto a placa ocupou no pico).
//   3. Um pedido novo à plataforma espera, o Ollama recebe o pedido de saída depois do tempo de quietude,
//      sai, e o pedido é atendido (quanto tempo esperou).
// Grava o resultado em medicoes/ollama-<data>.json.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { AQUI, carregarConfig } from '../planejar.mjs'
import { jogoAberto } from '../jogos.mjs'

const cfg = carregarConfig()
const PLAT = `http://127.0.0.1:${cfg.porta}`
const OLL = cfg.ollama?.url ?? 'http://127.0.0.1:11434'
const arg = (n, padrao) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : padrao }
const MODELO_OLLAMA = arg('--modelo-ollama', 'qwen3.5:9b')
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const t0 = Date.now()
const s = () => Math.round((Date.now() - t0) / 100) / 10
const log = (m) => console.log(`[${String(s()).padStart(6)} s] ${m}`)

const vram = () => Number((spawnSync('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { encoding: 'utf8', windowsHide: true }).stdout ?? '').trim().split(/\r?\n/)[0]) || null
const estado = async () => (await fetch(`${PLAT}/_plataforma/estado`, { signal: AbortSignal.timeout(5000) })).json()
const ps = async () => ((await (await fetch(`${OLL}/api/ps`, { signal: AbortSignal.timeout(5000) })).json()).models ?? [])
async function esperar(cond, ms, passo = 500) { const fim = Date.now() + ms; while (Date.now() < fim) { const v = await cond(); if (v) return v; await dormir(passo) } return null }
const chat = (conteudo, maxTokens = 40) => fetch(`${PLAT}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: conteudo }], max_tokens: maxTokens }), signal: AbortSignal.timeout(15 * 60_000) })
const ollama = (corpo) => fetch(`${OLL}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: MODELO_OLLAMA, stream: false, ...corpo }), signal: AbortSignal.timeout(10 * 60_000) }).then((r) => r.json())

const res = { quando: new Date().toISOString(), modeloOllama: MODELO_OLLAMA, politica: cfg.ollama, passos: {} }
const jogo = await jogoAberto(cfg.jogos)
if (jogo) { console.error(`Há um jogo aberto (${jogo}): não meço agora.`); process.exit(2) }
let e = await estado().catch(() => null)
if (!e) { console.error(`A plataforma não responde em ${PLAT}.`); process.exit(2) }
if (e.pausa) { console.error(`A plataforma está pausada: ${e.pausa.motivo}.`); process.exit(2) }
if ((await ps().catch(() => null)) === null) { console.error(`O Ollama não responde em ${OLL}.`); process.exit(2) }
res.vramAntesMiB = vram()

// ---- 1. keep_alive 0 no meio de uma resposta do Ollama
log(`1. Ollama gerando uma resposta longa (${MODELO_OLLAMA}); peço a saída no meio`)
const longa = ollama({ prompt: 'Conte de 1 a 150, um número por linha, sem mais nada.', options: { num_predict: 400 } })
await esperar(async () => (await ps()).length > 0, 120_000)
await dormir(4000)
const antesDoPedido = (await ps())[0]
const tPedido = Date.now()
await ollama({ keep_alive: 0 })
const naHora = await ps()
const r1 = await longa
const depois = await esperar(async () => (await ps()).length === 0, 60_000)
res.passos.pedidoDeSaidaNoMeio = {
  respostaInteira: r1.done === true && r1.done_reason !== 'unload',
  motivoDoFim: r1.done_reason ?? null,
  tokensGerados: r1.eval_count ?? null,
  continuouCarregadoDuranteAResposta: naHora.length > 0,
  expiraAntes: antesDoPedido?.expires_at ?? null,
  expiraDepoisDoPedido: naHora[0]?.expires_at ?? null,
  saiuDepoisDaResposta: Boolean(depois),
  segundosEntrePedidoEFim: Math.round((Date.now() - tPedido) / 100) / 10,
}
log(`   resposta inteira: ${res.passos.pedidoDeSaidaNoMeio.respostaInteira} (${r1.eval_count} tokens, fim "${r1.done_reason}"); saiu da placa depois: ${Boolean(depois)}`)

// ---- 2. plataforma com o modelo na placa; o Ollama carrega o dele
log('2. carregando o modelo da plataforma')
await fetch(`${PLAT}/_plataforma/carregar`, { method: 'POST', signal: AbortSignal.timeout(6 * 60_000) })
await (await chat('Responda só: pronto.')).text()
res.vramComAPlataformaMiB = vram()
log(`   plataforma pronta, placa em ${res.vramComAPlataformaMiB} MiB; agora o Ollama carrega o ${MODELO_OLLAMA}`)
const tOllama = Date.now()
let pico = vram()
const vigia = setInterval(() => { const v = vram(); if (v > pico) pico = v }, 500)
const curta = ollama({ prompt: 'Resuma em uma frase: o céu é azul por causa da dispersão da luz.', options: { num_predict: 60 } })
const percebeu = await esperar(async () => (await estado()).espera, 60_000, 250)
const tPercebeu = Date.now()
const cedeu = await esperar(async () => (await estado()).modelos.length === 0, 300_000, 250)
const tCedeu = Date.now()
const r2 = await curta
res.passos.cedeu = {
  percebeuEmSegundos: percebeu ? Math.round((tPercebeu - tOllama) / 100) / 10 : null,
  tirouOModeloEmSegundos: cedeu ? Math.round((tCedeu - tOllama) / 100) / 10 : null,
  picoDaPlacaMiB: pico,
  ollamaTokensPorSegundo: r2.eval_count && r2.eval_duration ? Math.round((r2.eval_count / (r2.eval_duration / 1e9)) * 10) / 10 : null,
  ollamaCargaSegundos: r2.load_duration ? Math.round(r2.load_duration / 1e8) / 10 : null,
}
log(`   percebeu em ${res.passos.cedeu.percebeuEmSegundos} s, tirou o modelo em ${res.passos.cedeu.tirouOModeloEmSegundos} s, pico da placa ${pico} MiB`)

// ---- 3. pedido novo espera; a plataforma pede a saída e atende
log('3. pedido novo à plataforma com o Ollama ainda carregado')
const tEspera = Date.now()
const resposta = await chat('Responda só: voltei.')
const corpo = await resposta.json().catch(() => ({}))
clearInterval(vigia)
e = await estado()
res.passos.voltou = {
  status: resposta.status,
  esperouSegundos: Math.round((Date.now() - tEspera) / 100) / 10,
  pediuSaida: e.eventos.some((x) => x.tipo === 'ollama-pedido-de-saida'),
  ollamaSaiu: (await ps()).length === 0,
  texto: corpo.choices?.[0]?.message?.content?.slice(0, 40) ?? null,
}
res.vramFinalMiB = vram()
log(`   atendido com ${resposta.status} depois de ${res.passos.voltou.esperouSegundos} s (quietude configurada: ${cfg.ollama?.quietoSegundos ?? 45} s)`)

const arq = path.join(AQUI, 'medicoes', `ollama-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`)
fs.writeFileSync(arq, JSON.stringify(res, null, 2))
console.log(`\nGravado em ${arq}`)
console.log(JSON.stringify(res.passos, null, 2))
