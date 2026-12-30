// Apoio dos testes da caixa: serviços de mentira no Windows (modelo, busca e uma "janela" que ninguém
// deveria alcançar) e utilidades para rodar comandos. Tudo em 127.0.0.1, em porta que o sistema
// escolhe (nunca as portas dos serviços de verdade).

import http from 'node:http'
import { spawn, execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// O estado das caixas abertas pelos testes (configuração de cada execução e registros dos porteiros)
// vai para uma pasta temporária, e não para %LLM_RAIZ%\caixa. Tem de valer antes de o
// caixa.mjs ser carregado: por isso os testes importam este arquivo primeiro.
export const ESTADO_DE_TESTE = (process.env.LLM_CAIXA_ESTADO ??= fs.mkdtempSync(path.join(os.tmpdir(), 'caixa-estado-')))

export const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

export async function esperar(condicao, ms = 8000) {
  const fim = Date.now() + ms
  while (Date.now() < fim) { if (await condicao()) return true; await dormir(50) }
  return false
}

function escutar(servidor) {
  return new Promise((resolve, reject) => { servidor.once('error', reject); servidor.listen(0, '127.0.0.1', () => resolve(servidor.address().port)) })
}
const fechar = (servidor) => new Promise((r) => { servidor.closeAllConnections?.(); servidor.close(() => r()) })

async function lerCorpo(req) {
  const partes = []
  for await (const c of req) partes.push(c)
  return Buffer.concat(partes).toString('utf8')
}

// As mesmas conferências do serviço de verdade (plataforma/servico.mjs): só conexões deste PC, Host
// conhecido, nenhuma página de outro site e, se configurada, a chave.
function conferir(req, res, porta, chave) {
  const recusar = (status, mensagem) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: mensagem } })); return false }
  if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return recusar(403, 'só aceito conexões deste PC')
  if (![`127.0.0.1:${porta}`, `localhost:${porta}`].includes(req.headers.host ?? '')) return recusar(403, 'host não aceito')
  if (req.headers.origin) return recusar(403, 'pedido de página da web recusado')
  if (chave && new URL(req.url, 'http://x').pathname !== '/health' && req.headers.authorization !== `Bearer ${chave}`) return recusar(401, 'chave inválida')
  return true
}

/**
 * Imita o llama-server (API da OpenAI). Responde sempre uma mensagem final simples, sem chamar
 * ferramenta: um agente de verdade recebe a resposta e encerra.
 * Na última mensagem do usuário: "devagar" espaça os pedaços do streaming (corpo.pedacos e corpo.intervalo).
 *
 * Com comandoDaFerramenta, a primeira resposta pede a ferramenta de terminal do agente (a que tiver
 * "bash" ou "shell" no nome e um parâmetro "command") com esse comando; depois que o resultado volta,
 * vem a mensagem final. Serve para ver o agente trabalhando de verdade dentro da caixa.
 */
export async function iniciarModeloFalso({ nome = 'falso', chave = null, resposta = null, comandoDaFerramenta = null } = {}) {
  const estado = { nome, porta: 0, pedidos: [], recusados: [], abortados: 0, enviados: 0, ferramentas: [], resultados: [] }
  // Preenche os parâmetros obrigatórios da ferramenta pelo esquema que o agente mandou.
  const argumentosPara = (fn) => {
    const props = fn.parameters?.properties ?? {}
    const args = { command: comandoDaFerramenta }
    for (const k of fn.parameters?.required ?? []) {
      if (k in args) continue
      const tipo = props[k]?.type
      args[k] = tipo === 'boolean' ? false : tipo === 'number' || tipo === 'integer' ? 60 : tipo === 'array' ? [] : tipo === 'object' ? {} : 'teste da caixa'
    }
    return args
  }
  const texto = resposta ?? `Pronto. Aqui é o modelo de mentira ${nome}.`
  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const visto = { metodo: req.method, caminho: url.pathname, host: req.headers.host, remoto: req.socket.remoteAddress, autorizacao: req.headers.authorization ?? null, origem: req.headers.origin ?? null, cookie: req.headers.cookie ?? null }
    if (!conferir(req, res, estado.porta, chave)) { estado.recusados.push({ ...visto, status: res.statusCode }); return }
    const responder = (status, corpo) => { const t = JSON.stringify(corpo); res.writeHead(status, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(t) }); res.end(t) }
    if (url.pathname === '/health') { estado.pedidos.push(visto); return responder(200, { status: 'ok' }) }
    if (url.pathname === '/v1/models' && req.method === 'GET') { estado.pedidos.push(visto); return responder(200, { object: 'list', data: [{ id: 'qwen-local-35b', object: 'model', owned_by: nome }] }) }
    if (url.pathname !== '/v1/chat/completions' || req.method !== 'POST') { estado.pedidos.push(visto); return responder(404, { error: { message: 'rota desconhecida no modelo de mentira' } }) }

    let corpo = {}
    try { corpo = JSON.parse(await lerCorpo(req)) } catch {}
    estado.pedidos.push({ ...visto, corpo })
    const ultima = [...(corpo.messages ?? [])].reverse().find((m) => m.role === 'user')
    const pergunta = typeof ultima?.content === 'string' ? ultima.content : JSON.stringify(ultima?.content ?? '')
    const devagar = pergunta.includes('devagar')
    const base = { id: 'chatcmpl-falso', created: Math.floor(Date.now() / 1000), model: corpo.model ?? 'qwen-local-35b' }
    const uso = { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 }
    const voltas = (corpo.messages ?? []).filter((m) => m.role === 'tool')
    if (voltas.length) estado.resultados.push(...voltas.map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))))
    const terminal = comandoDaFerramenta && !voltas.length
      ? (corpo.tools ?? []).map((t) => t.function ?? t).find((fn) => /bash|shell/i.test(fn.name ?? '') && fn.parameters?.properties?.command)
      : null
    if (terminal) {
      const chamada = { id: 'call_falso_1', type: 'function', function: { name: terminal.name, arguments: JSON.stringify(argumentosPara(terminal)) } }
      estado.ferramentas.push({ nome: terminal.name, argumentos: chamada.function.arguments })
      if (!corpo.stream) {
        return responder(200, { ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: null, tool_calls: [chamada] }, finish_reason: 'tool_calls' }], usage: uso })
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const mandar = (o) => res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', ...o })}\n\n`)
      mandar({ choices: [{ index: 0, delta: { role: 'assistant', content: null, tool_calls: [{ index: 0, id: chamada.id, type: 'function', function: { name: terminal.name, arguments: '' } }] }, finish_reason: null }] })
      mandar({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: chamada.function.arguments } }] }, finish_reason: null }] })
      mandar({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })
      mandar({ choices: [], usage: uso })
      return res.end('data: [DONE]\n\n')
    }
    if (!corpo.stream) {
      return responder(200, { ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: texto }, finish_reason: 'stop' }], usage: uso })
    }
    const pedacos = devagar ? Array.from({ length: corpo.pedacos ?? 6 }, (_, i) => `p${i} `) : texto.match(/\S+\s*/g)
    const intervalo = devagar ? (corpo.intervalo ?? 200) : 5
    let fechado = false
    let terminou = false
    res.on('close', () => { fechado = true; if (!terminou) estado.abortados += 1 })
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
    const enviar = (o) => res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', ...o })}\n\n`)
    enviar({ choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] })
    for (const p of pedacos) {
      if (fechado) return
      enviar({ choices: [{ index: 0, delta: { content: p }, finish_reason: null }] })
      estado.enviados += 1
      await dormir(intervalo)
    }
    if (fechado) return
    enviar({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
    enviar({ choices: [], usage: uso })
    terminou = true
    res.end('data: [DONE]\n\n')
  })
  estado.porta = await escutar(servidor)
  return { estado, porta: estado.porta, fechar: () => fechar(servidor) }
}

/** Imita o serviço de busca (GET /saude, POST /buscar, POST /ler). */
export async function iniciarBuscaFalsa() {
  const estado = { porta: 0, pedidos: [], recusados: [] }
  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const visto = { metodo: req.method, caminho: url.pathname, host: req.headers.host, remoto: req.socket.remoteAddress }
    if (!conferir(req, res, estado.porta, null)) { estado.recusados.push({ ...visto, status: res.statusCode }); return }
    let corpo = {}
    try { corpo = JSON.parse(await lerCorpo(req) || '{}') } catch {}
    estado.pedidos.push({ ...visto, corpo })
    const responder = (status, o) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(o)) }
    if (url.pathname === '/saude' && req.method === 'GET') return responder(200, { ok: true, servico: 'busca-de-mentira' })
    if (url.pathname === '/buscar' && req.method === 'POST') return responder(200, { consulta: corpo.consulta ?? null, resultados: [{ titulo: 'Resultado de mentira', url: 'https://exemplo.invalid/1', trecho: 'trecho' }] })
    if (url.pathname === '/ler' && req.method === 'POST') return responder(200, { url: corpo.url ?? null, texto: 'Página de mentira.' })
    responder(404, { erro: 'rota desconhecida' })
  })
  estado.porta = await escutar(servidor)
  return { estado, porta: estado.porta, fechar: () => fechar(servidor) }
}

/** Um serviço qualquer do Windows, em 127.0.0.1: o que a caixa não pode alcançar. Anota quem chegou. */
export async function iniciarJanela() {
  const vistos = []
  const servidor = http.createServer((req, res) => { vistos.push({ remoto: req.socket.remoteAddress, host: req.headers.host, caminho: req.url }); res.end('janela do Windows') })
  const porta = await escutar(servidor)
  return { porta, vistos, fechar: () => fechar(servidor) }
}

/** Roda { cmd, args, env } (o que comando() devolve) e junta a saída. Nunca bloqueia: os serviços de mentira vivem neste processo. */
export function rodar({ cmd, args, env }, { limiteMs = 120_000, entrada = null, cwd = undefined } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { env, cwd, windowsHide: true, stdio: [entrada === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] })
    let saida = ''
    let erro = ''
    p.stdout.on('data', (c) => { saida += c })
    p.stderr.on('data', (c) => { erro += c })
    if (entrada !== null) p.stdin.end(entrada)
    const relogio = setTimeout(() => { p.kill(); reject(new Error(`passou de ${limiteMs} ms: ${cmd} ${args.slice(0, 4).join(' ')}...\n${saida.slice(-1500)}\n${erro.slice(-1500)}`)) }, limiteMs)
    p.on('error', (e) => { clearTimeout(relogio); reject(e) })
    p.on('exit', (codigo) => { clearTimeout(relogio); resolve({ codigo, saida, erro }) })
  })
}

/** Programa (sem argumento de shell) com a saída junta. */
export function executar(cmd, args, op = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 32 * 1024 * 1024, ...op }, (e, stdout, stderr) => resolve({ codigo: e ? (typeof e.code === 'number' ? e.code : 1) : 0, saida: `${stdout}${stderr}`.trim() }))
  })
}

/**
 * Roda uma função JavaScript dentro da caixa (node -e) e devolve o que ela retornou.
 * A função viaja como texto: tem de se bastar (use require lá dentro) e receber tudo pelo argumento.
 */
export async function naCaixa(caixa, funcao, argumento = {}, op = {}) {
  const codigo = `(${funcao})(${JSON.stringify(argumento)}).then((r) => console.log('\\n@@' + JSON.stringify(r ?? null)), (e) => { console.error(e); process.exit(1) })`
  const r = await rodar(caixa.comando(['node', '-e', codigo], op.comando), op)
  const marca = r.saida.lastIndexOf('\n@@')
  if (r.codigo !== 0 || marca < 0) throw new Error(`o código na caixa falhou (${r.codigo}):\n${r.saida.slice(-2000)}\n${r.erro.slice(-2000)}`)
  return JSON.parse(r.saida.slice(marca + 3))
}

/** Pasta temporária de teste (fora do repositório). */
export function pastaTemporaria(prefixo = 'caixa-teste-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefixo))
}
export function apagar(pasta) {
  try { fs.rmSync(pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch {}
}
