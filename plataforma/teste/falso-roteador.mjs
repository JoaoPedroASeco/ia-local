// Imitação de um llama-server, para testar o serviço sem placa nem modelo.
// node falso-roteador.mjs --port 9001 --api-key K --alias qwen-35b [--registro arq] [--carga-ms 300]
// Rotas de controle do teste: POST /_falso/cair (sai com erro), /_falso/travar (para de responder a /health).

import http from 'node:http'
import fs from 'node:fs'

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined }
const porta = Number(arg('port'))
const chave = arg('api-key') ?? (arg('api-key-file') ? (await import('node:fs')).readFileSync(arg('api-key-file'), 'utf8').trim() : null)
const alias = arg('alias') ?? 'falso'
const registro = arg('registro')
const pronto = Date.now() + Number(arg('carga-ms') ?? 0)
let travado = false

function anotar(o) { if (registro) fs.appendFileSync(registro, JSON.stringify({ alias, pid: process.pid, ...o }) + '\n') }
anotar({ subiu: true })

http.createServer(async (req, res) => {
  const partes = []
  for await (const c of req) partes.push(c)
  const corpo = Buffer.concat(partes).toString('utf8')
  if (req.url === '/health') {
    if (travado) return // nunca responde
    if (Date.now() < pronto) { res.writeHead(503); return res.end('{"error":{"message":"Loading model"}}') }
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"status":"ok"}')
  }
  if (req.url === '/_falso/cair') { res.end('tchau'); setTimeout(() => process.exit(7), 50); return }
  if (req.url === '/_falso/travar') { travado = true; res.end('travado'); return }
  if (req.headers.authorization !== `Bearer ${chave}`) { res.writeHead(401); return res.end('{"error":"sem chave"}') }
  if (req.url === '/metrics') { res.writeHead(200); return res.end(`llamacpp:prompt_tokens_total 10\n# servidor ${alias}\n`) }
  if (req.url === '/v1/chat/completions') {
    const j = JSON.parse(corpo || '{}')
    anotar({ rota: req.url, model: j.model, origin: req.headers.origin ?? null, auth: req.headers.authorization === `Bearer ${chave}` })
    if (j.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      let i = 0
      const n = j.max_tokens ?? 5
      const t = setInterval(() => {
        if (i >= n) { clearInterval(t); res.end('data: [DONE]\n\n'); anotar({ fimStream: true }); return }
        // O último pedaço traz os tokens, como o llama-server de verdade (timings).
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: `t${i}` } }], ...(i === n - 1 ? { timings: { prompt_n: 12, predicted_n: n } } : {}) })}\n\n`)
        i += 1
      }, Number(j.intervalo ?? 20))
      res.on('close', () => { if (i < n) { clearInterval(t); anotar({ abortado: true, enviados: i }) } })
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ model: j.model, servidor: alias, choices: [{ message: { role: 'assistant', content: 'oi' } }], usage: { prompt_tokens: 40, completion_tokens: 2 } }))
  }
  res.writeHead(404); res.end('{}')
}).listen(porta, '127.0.0.1')
