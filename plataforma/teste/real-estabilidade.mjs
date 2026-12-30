// Estabilidade com o modelo de verdade: sobe o serviço numa porta de teste (8090) e passa pelos casos
// que derrubam um servidor 24 h. Precisa da placa livre e de nenhum jogo aberto. Não roda no
// "node --test teste/" (lá tudo é com servidor falso); rode à mão: node teste/real-estabilidade.mjs
//
// Casos: lista sem carregar, primeira chamada (carga a frio), segunda (quente), streaming cortado no
// meio, página de outro site, troca de modelo, processo do modelo morto (volta na chamada seguinte),
// pausa (placa liberada de verdade), descarga por ociosidade e encerramento sem processo órfão.

import { spawn, spawnSync } from 'node:child_process'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONTAR_LLAMA_SERVER } from '../../raiz.mjs'
import { reservarPlaca } from '../reserva.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const PORTA = 8090
const BASE = `http://127.0.0.1:${PORTA}`
const OCIOSO = 45
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const resultados = []
const vram = () => Number(spawnSync('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { encoding: 'utf8' }).stdout.trim())
const orfaos = () => Number(spawnSync('powershell', ['-NoProfile', '-Command', CONTAR_LLAMA_SERVER], { encoding: 'utf8' }).stdout.trim())

function caso(nome, ok, detalhe) {
  resultados.push({ nome, ok, detalhe })
  console.log(`${ok ? 'ok  ' : 'FALHOU'} ${nome}${detalhe ? ` — ${detalhe}` : ''}`)
}
const estado = async () => (await fetch(`${BASE}/_plataforma/estado`)).json()
async function chat(modelo, texto, extra = {}) {
  const t = Date.now()
  const r = await fetch(`${BASE}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json', ...(extra.headers ?? {}) }, body: JSON.stringify({ model: modelo, messages: [{ role: 'user', content: texto }], max_tokens: extra.max ?? 16, temperature: 0 }) })
  const corpo = await r.text()
  let j = null
  try { j = JSON.parse(corpo) } catch {}
  return { status: r.status, ms: Date.now() - t, texto: j?.choices?.[0]?.message?.content ?? corpo.slice(0, 200), modelo: j?.model }
}
function pedidoCru({ host, origin }) {
  return new Promise((ok) => {
    const req = http.request({ host: '127.0.0.1', port: PORTA, path: '/v1/models', headers: { host, ...(origin ? { origin } : {}) } }, (res) => { res.resume(); ok(res.statusCode) })
    req.on('error', () => ok(0))
    req.end()
  })
}

// O serviço do dia a dia (porta 8080) sai da placa enquanto este teste roda; a pausa vence sozinha se o teste cair.
const soltarPlaca = await reservarPlaca({ chave: 'medicao', motivo: 'teste de estabilidade da plataforma com o modelo de verdade' })
await dormir(2500)
if (orfaos() > 0) { console.error('Já há um llama-server da pasta de trabalho aberto (prova, chat ou servidor.ps1). Feche antes.'); process.exit(2) }
const vramBase = vram()
const logArq = path.join(process.env.TEMP ?? '.', 'plataforma-real-estabilidade.log')
const fd = fs.openSync(logArq, 'w')
const svc = spawn(process.execPath, [path.join(AQUI, '..', 'servico.mjs'), '--porta', String(PORTA), '--porta-interna', '8091', '--dormir', String(OCIOSO)], { stdio: ['ignore', fd, fd], windowsHide: true })
fs.closeSync(fd)
console.log(`serviço pid ${svc.pid}, log em ${logArq}; placa em uso antes: ${vramBase} MiB`)

try {
  let pronto = false
  for (let i = 0; i < 240 && !pronto; i++) { try { pronto = (await fetch(`${BASE}/health`)).ok } catch {} if (!pronto) await dormir(500) }
  caso('serviço sobe', pronto)
  if (!pronto) throw new Error('não subiu')

  const lista = await (await fetch(`${BASE}/v1/models`)).json()
  const e0 = await estado()
  caso('lista modelos sem carregar nada', lista.data?.length >= 2 && e0.modelos.length === 0, lista.data?.map((m) => `${m.id}:${m.estado}`).join(', '))

  const frio = await chat('qwen-local-35b', 'Responda apenas com a palavra: pronto')
  caso('primeira chamada carrega o 35B', frio.status === 200 && frio.modelo === 'qwen-35b', `${(frio.ms / 1000).toFixed(1)} s, "${frio.texto.trim()}"`)
  const vram35 = vram()
  const quente = await chat('qwen-35b', 'Quanto é 7 vezes 8? Só o número.')
  caso('segunda chamada já quente', quente.status === 200 && quente.ms < 10_000, `${(quente.ms / 1000).toFixed(1)} s, "${quente.texto.trim()}"; placa ${vram35} MiB`)

  // Streaming cortado no meio: o pedido não pode ficar preso como "em andamento".
  const ctl = new AbortController()
  const rs = await fetch(`${BASE}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'qwen-35b', stream: true, max_tokens: 400, messages: [{ role: 'user', content: 'Conte de 1 a 300 por extenso.' }] }), signal: ctl.signal })
  const leitor = rs.body.getReader()
  let pedacos = 0
  try { while (pedacos < 8) { const { done } = await leitor.read(); if (done) break; pedacos++ } } catch {}
  ctl.abort()
  await dormir(1500)
  const e1 = await estado()
  caso('streaming cortado não fica preso', pedacos >= 8 && e1.modelos[0]?.emAndamento === 0, `${pedacos} pedaços recebidos, em andamento ${e1.modelos[0]?.emAndamento}`)

  caso('página de outro site é recusada', (await pedidoCru({ host: `127.0.0.1:${PORTA}`, origin: 'https://exemplo-malicioso.com' })) === 403)
  caso('nome de host estranho é recusado', (await pedidoCru({ host: 'exemplo-malicioso.com' })) === 403)

  const troca = await chat('qwen-9b', 'Responda apenas com a palavra: nove')
  const e2 = await estado()
  caso('troca para o 9B descarrega o 35B', troca.status === 200 && e2.modelos.length === 1 && e2.modelos[0].id === 'qwen-9b', `${(troca.ms / 1000).toFixed(1)} s, "${troca.texto.trim()}"`)

  // Processo do modelo morto por fora: a chamada seguinte tem de funcionar.
  spawnSync('taskkill', ['/F', '/PID', String(e2.modelos[0].pid)])
  await dormir(1000)
  const depois = await chat('qwen-9b', 'Responda apenas com a palavra: voltei')
  caso('modelo morto volta na chamada seguinte', depois.status === 200, `${(depois.ms / 1000).toFixed(1)} s, "${depois.texto.trim()}"`)

  await fetch(`${BASE}/_plataforma/pausar?motivo=teste`, { method: 'POST' })
  await dormir(2000)
  const vramPausa = vram()
  const recusada = await chat('qwen-9b', 'oi')
  caso('pausa libera a placa e recusa com 503', recusada.status === 503 && vramPausa < vramBase + 300, `placa ${vramPausa} MiB (antes de tudo ${vramBase})`)
  await fetch(`${BASE}/_plataforma/retomar`, { method: 'POST' })
  const retomou = await chat('qwen-9b', 'Responda apenas com a palavra: ok')
  caso('retomar volta a atender', retomou.status === 200, `${(retomou.ms / 1000).toFixed(1)} s`)

  console.log(`esperando ${OCIOSO + 20} s sem uso...`)
  await dormir((OCIOSO + 20) * 1000)
  const e3 = await estado()
  const vramOcioso = vram()
  caso('descarrega sozinho quando ocioso', e3.modelos.length === 0 && vramOcioso < vramBase + 300, `placa ${vramOcioso} MiB`)
} catch (e) {
  caso('execução', false, e.message)
} finally {
  spawnSync('taskkill', ['/T', '/F', '/PID', String(svc.pid)])
  await dormir(2000)
  caso('nenhum llama-server órfão depois de encerrar', orfaos() === 0)
  const falhas = resultados.filter((r) => !r.ok).length
  console.log(`\n${resultados.length - falhas}/${resultados.length} casos ok`)
  fs.writeFileSync(path.join(AQUI, '..', 'medicoes', `estabilidade-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`), JSON.stringify({ vramBase, resultados }, null, 2))
  process.exit(falhas ? 1 : 0)
}
