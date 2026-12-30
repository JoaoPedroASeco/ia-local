// Serve uma CÓPIA da pasta web/ numa porta à parte, com a API do chat de teste por trás.
//
// A pasta web/ é servida do disco pelo chat de verdade (4400): mexer nela muda a tela de quem
// está usando, no próximo F5. Para desenvolver a interface sem esse risco, edite a cópia e só
// leve os arquivos prontos para web/ no fim.
//
//   node teste/demo.mjs            (API de teste, http://127.0.0.1:4401)
//   node teste/servir-copia.mjs    (http://127.0.0.1:4403, lê a cópia)
//
// COPIA_PASTA  pasta da cópia (padrão: chat/web-copia, fora do git; é criada a partir de web/ se não existir)
// COPIA_API    de onde vem /api/* (padrão: http://127.0.0.1:4401)
// COPIA_PORTA  porta (padrão: 4403)

import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web')
const PASTA = path.resolve(process.env.COPIA_PASTA ?? path.join(WEB, '..', 'web-copia'))
const API = new URL(process.env.COPIA_API ?? 'http://127.0.0.1:4401')
const PORTA = Number(process.env.COPIA_PORTA ?? 4403)

if (!fs.existsSync(path.join(PASTA, 'index.html'))) fs.cpSync(WEB, PASTA, { recursive: true })

// Os mesmos tipos e a mesma política do servidor de verdade, para o navegador se comportar igual.
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' }
const SEGURANCA = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
}

function repassar(req, res) {
  const cabecalhos = { ...req.headers, host: API.host }
  if (cabecalhos.origin) cabecalhos.origin = API.origin
  const pedido = http.request({ host: API.hostname, port: API.port, path: req.url, method: req.method, headers: cabecalhos }, (resposta) => {
    res.writeHead(resposta.statusCode, resposta.headers)
    resposta.pipe(res)
  })
  pedido.on('error', () => { res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify({ erro: `A API de teste não respondeu em ${API.origin}. Suba o chat de teste.` })) })
  req.pipe(pedido)
}

function servir(req, res) {
  const caminho = decodeURIComponent(new URL(req.url, 'http://x').pathname)
  const alvo = path.normalize(path.join(PASTA, caminho === '/' ? 'index.html' : caminho))
  if (!alvo.startsWith(PASTA + path.sep) || !fs.existsSync(alvo) || !fs.statSync(alvo).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', ...SEGURANCA })
    return res.end('Não encontrado.')
  }
  res.writeHead(200, { 'content-type': TIPOS[path.extname(alvo)] ?? 'application/octet-stream', 'cache-control': 'no-store', ...SEGURANCA })
  fs.createReadStream(alvo).pipe(res)
}

// /assistente/... vai para uma demonstração do assistente com dados fictícios (nunca o de verdade,
// na 4300). COPIA_ASSISTENTE=off desliga. Faz o papel da ponte do chat (assistente.mjs): o assistente
// recebe Host e Origin dele mesmo.
const ASSISTENTE = process.env.COPIA_ASSISTENTE ?? 'http://127.0.0.1:4312'
function repassarAssistente(req, res) {
  if (ASSISTENTE === 'off' || /:4300\b/.test(ASSISTENTE)) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Assistente de teste desligado.') }
  const alvo = new URL(ASSISTENTE)
  if (req.url === '/assistente') { res.writeHead(308, { location: '/assistente/' }); return res.end() }
  const cabecalhos = { ...req.headers, host: alvo.host }
  if (cabecalhos.origin) cabecalhos.origin = alvo.origin
  delete cabecalhos.referer
  const pedido = http.request({ host: alvo.hostname, port: alvo.port, path: req.url.slice('/assistente'.length) || '/', method: req.method, headers: cabecalhos }, (resposta) => {
    res.writeHead(resposta.statusCode, resposta.headers)
    resposta.pipe(res)
  })
  pedido.on('error', () => { res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }); res.end(`A demonstração do assistente não respondeu em ${alvo.origin}. Suba gp-etapa1-areas.`) })
  req.pipe(pedido)
}

http.createServer((req, res) => (req.url.startsWith('/api/') ? repassar(req, res) : req.url === '/assistente' || req.url.startsWith('/assistente/') ? repassarAssistente(req, res) : servir(req, res)))
  .listen(PORTA, '127.0.0.1', () => console.log(`Cópia da interface em http://127.0.0.1:${PORTA}\n  pasta: ${PASTA}\n  API:   ${API.origin}`))
