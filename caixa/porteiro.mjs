// Porteiro da caixa de areia: a única saída de rede do contêiner do agente.
//
// O contêiner do agente fica numa rede Docker interna (sem internet e sem rota para o Windows). O
// porteiro é outro contêiner, ligado a essa rede e à rede comum, e só repassa dois destinos fixos:
//
//   porteiro:8080  ->  modelo local do Windows   (host.docker.internal:<porta>, com Host 127.0.0.1:<porta>)
//   porteiro:4410  ->  serviço de busca do Windows (host.docker.internal:<porta>, idem)
//
// O que ele NÃO faz, de propósito: não é proxy genérico (recusa CONNECT, URL absoluta e qualquer
// caminho fora da lista de cada destino), não segue o cabeçalho Host do cliente, não repassa a
// chave, o Origin nem os cookies que o cliente mandar. O destino vem só da configuração.
//
// Respostas em streaming (SSE) passam pedaço a pedaço, sem juntar. Se o cliente desiste, o pedido
// de cima é cortado na hora, para o modelo parar de gerar.
//
// Configuração por variável de ambiente (é assim que o caixa.mjs sobe o contêiner):
//   PORTEIRO_MODELO=host.docker.internal:8080     destino do modelo (obrigatório)
//   PORTEIRO_BUSCA=host.docker.internal:4410      destino da busca (vazio = sem busca)
//   PORTEIRO_PORTA_MODELO=8080  PORTEIRO_PORTA_BUSCA=4410   portas em que o porteiro escuta
//   PORTEIRO_REDE=172.19.0.0/16   só escuta no endereço desta rede e só atende quem vem dela
//   PORTEIRO_ESCUTA=127.0.0.1     (no lugar da rede) endereço fixo para escutar
//   PORTEIRO_CHAVE_ARQUIVO=/run/porteiro/chave   chave do modelo (primeira linha útil); ou PORTEIRO_CHAVE
//
// Sem dependências: só o Node.

import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'

/** O que cada destino aceita. Qualquer outra coisa é recusada com 403, sem tocar no destino. */
export const ROTAS_MODELO = [
  ['GET', '/health'],
  ['GET', '/v1/models'],
  ['POST', '/v1/chat/completions'],
  ['POST', '/v1/completions'],
  ['POST', '/v1/embeddings'],
  ['POST', '/v1/responses'],
  ['POST', '/v1/messages'],
  ['POST', '/v1/messages/count_tokens'],
]
export const ROTAS_BUSCA = [
  ['GET', '/saude'],
  ['POST', '/buscar'],
  ['POST', '/ler'],
]

// Cabeçalhos de salto (valem para uma conexão só) e os que nunca sobem: o Host é reescrito, e a
// chave, a origem e os cookies do cliente ficam na porta.
const DE_SALTO = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade'])
const NAO_SOBE = new Set(['host', 'authorization', 'x-api-key', 'origin', 'referer', 'cookie', 'expect', 'forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip'])

/** "172.19.0.0/16" contém "172.19.0.2"? Só IPv4 (a rede interna da caixa é IPv4). */
export function dentroDaRede(endereco, rede) {
  const numero = (ip) => {
    const p = String(ip).split('.').map(Number)
    if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null
    return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0
  }
  const [base, bitsTxt] = String(rede).split('/')
  const bits = Number(bitsTxt)
  const a = numero(String(endereco).replace(/^::ffff:/i, ''))
  const b = numero(base)
  if (a === null || b === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false
  const mascara = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return (a & mascara) === (b & mascara)
}

/** Primeira linha útil do arquivo de chave (linhas vazias e com # são puladas, como na plataforma). */
export function lerChave(arquivo) {
  const linhas = fs.readFileSync(arquivo, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
  if (!linhas.length) throw new Error(`arquivo de chave vazio: ${arquivo}`)
  return linhas[0]
}

/** "host:porta" -> { host, porta } */
export function lerDestino(texto) {
  const m = /^(.+):(\d{1,5})$/.exec(String(texto ?? '').trim())
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 65535) throw new Error(`destino inválido: "${texto}" (use host:porta)`)
  return { host: m[1].replace(/^\[|\]$/g, ''), porta: Number(m[2]) }
}

/**
 * Cria os servidores do porteiro (um por destino), ainda sem escutar.
 *
 * destinos: [{ nome, porta, alvo: { host, porta }, hostEnviado?, chave?, rotas, limiteCorpo? }]
 * escuta:   endereço em que escutar; rede: CIDR de quem pode pedir (opcional)
 */
export function criarPorteiro({ destinos, escuta = '0.0.0.0', rede = null, registrar = () => {}, esperaConexaoMs = 10_000, ociosoMs = 30 * 60_000 }) {
  const servidores = []
  const pedidosVivos = new Set()

  function responder(res, status, mensagem) {
    const corpo = JSON.stringify({ error: { message: `porteiro: ${mensagem}`, type: 'porteiro', code: status } })
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(corpo), connection: 'close' })
    res.end(corpo)
  }

  function atender(destino, req, res) {
    const inicio = Date.now()
    const remoto = String(req.socket.remoteAddress ?? '').replace(/^::ffff:/i, '')
    const caminho = String(req.url ?? '').split('?')[0]
    const nota = { destino: destino.nome, metodo: req.method, caminho: caminho.slice(0, 200), de: remoto }
    const fim = (status, extra = {}) => registrar({ ...nota, status, ms: Date.now() - inicio, ...extra })
    const recusar = (status, mensagem) => { req.resume(); responder(res, status, mensagem); fim(status, { recusado: mensagem }) }

    if (rede && !dentroDaRede(remoto, rede)) return recusar(403, 'só atendo a rede interna da caixa')
    // Forma absoluta ("GET http://outro-lugar/") é pedido de proxy genérico: aqui o destino é fixo.
    if (!caminho.startsWith('/')) return recusar(400, 'não sou proxy genérico: use só o caminho')
    if (caminho === '/_porteiro/saude' && req.method === 'GET') {
      const corpo = JSON.stringify({ ok: true, destino: destino.nome })
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(corpo) })
      res.end(corpo)
      return fim(200)
    }
    if (!destino.rotas.some(([m, c]) => m === req.method && c === caminho)) return recusar(403, `${req.method} ${caminho.slice(0, 120)} não é liberado para ${destino.nome}`)

    const limite = destino.limiteCorpo ?? 32 * 1024 * 1024
    const declarado = Number(req.headers['content-length'] ?? 0)
    if (declarado > limite) return recusar(413, 'corpo grande demais')

    const cabecalhos = {}
    for (const [k, v] of Object.entries(req.headers)) if (!DE_SALTO.has(k) && !NAO_SOBE.has(k)) cabecalhos[k] = v
    cabecalhos.host = destino.hostEnviado ?? `127.0.0.1:${destino.alvo.porta}`
    if (destino.chave) cabecalhos.authorization = `Bearer ${destino.chave}`

    let acabou = false
    let recebido = 0
    let enviado = 0
    // family 4: no Docker Desktop o host.docker.internal também tem um endereço IPv6 que não responde.
    const cima = http.request({ host: destino.alvo.host, port: destino.alvo.porta, family: 4, method: req.method, path: req.url, headers: cabecalhos, agent: false })
    pedidosVivos.add(cima)
    const encerrar = (status, extra) => { if (acabou) return; acabou = true; clearTimeout(relogioConexao); pedidosVivos.delete(cima); fim(status, extra) }
    const falhar = (status, mensagem) => {
      if (acabou) return
      cima.destroy()
      if (!res.headersSent) { req.resume(); responder(res, status, mensagem) } else res.destroy()
      encerrar(status, { erro: mensagem })
    }

    const relogioConexao = setTimeout(() => falhar(504, `o destino ${destino.nome} não atendeu a conexão`), esperaConexaoMs)
    cima.on('socket', (s) => {
      const ligado = () => clearTimeout(relogioConexao)
      if (s.connecting) s.once('connect', ligado)
      else ligado()
    })
    cima.setTimeout(ociosoMs, () => falhar(504, `o destino ${destino.nome} ficou tempo demais sem responder`))
    cima.on('error', (e) => falhar(502, `falha ao falar com ${destino.nome} (${e.code ?? e.message})`))
    cima.on('response', (r) => {
      const volta = {}
      for (const [k, v] of Object.entries(r.headers)) if (!DE_SALTO.has(k)) volta[k] = v
      res.writeHead(r.statusCode, volta)
      res.flushHeaders() // o cabeçalho sai já: quem lê um SSE não espera o primeiro pedaço para saber que começou
      r.on('data', (c) => { enviado += c.length })
      r.pipe(res)
      r.on('end', () => encerrar(r.statusCode, { bytes: enviado }))
      r.on('error', () => { res.destroy(); encerrar(r.statusCode, { erro: 'a resposta do destino foi cortada', bytes: enviado }) })
    })
    // Cliente desistiu (fechou a conexão antes do fim): corta o pedido de cima.
    res.on('close', () => {
      if (res.writableFinished) return
      cima.destroy()
      encerrar(499, { desistiu: true, bytes: enviado })
    })

    // Corpo do pedido: repassado enquanto chega, com limite de tamanho.
    req.on('data', (c) => {
      recebido += c.length
      if (recebido > limite) return falhar(413, 'corpo grande demais')
      if (!cima.write(c)) req.pause()
    })
    cima.on('drain', () => req.resume())
    req.on('end', () => { if (!acabou) cima.end() })
    req.on('error', () => falhar(400, 'pedido cortado'))
  }

  for (const destino of destinos) {
    const servidor = http.createServer((req, res) => {
      try { atender(destino, req, res) } catch (e) {
        registrar({ destino: destino.nome, erro: `falha interna: ${e.message}` })
        if (!res.headersSent) responder(res, 500, 'falha interna')
        else res.destroy()
      }
    })
    // Túnel (CONNECT) é o jeito clássico de usar um proxy para ir a qualquer lugar: recusado.
    servidor.on('connect', (req, socket) => {
      registrar({ destino: destino.nome, metodo: 'CONNECT', caminho: String(req.url).slice(0, 200), status: 405, recusado: 'túnel' })
      socket.end('HTTP/1.1 405 Method Not Allowed\r\nconnection: close\r\ncontent-length: 0\r\n\r\n')
    })
    servidor.on('clientError', (_e, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nconnection: close\r\n\r\n') })
    servidor.requestTimeout = 0 // geração longa é normal
    servidor.headersTimeout = 30_000
    servidor.maxConnections = 128
    servidores.push({ destino, servidor })
  }

  return {
    async iniciar() {
      for (const { destino, servidor } of servidores) {
        await new Promise((resolve, reject) => { servidor.once('error', reject); servidor.listen(destino.porta, escuta, resolve) })
        destino.porta = servidor.address().port // porta 0 = o sistema escolhe (testes)
      }
      return servidores.map(({ destino }) => ({ nome: destino.nome, porta: destino.porta, alvo: `${destino.alvo.host}:${destino.alvo.porta}`, comChave: Boolean(destino.chave) }))
    },
    async parar() {
      for (const c of pedidosVivos) c.destroy()
      await Promise.all(servidores.map(({ servidor }) => new Promise((r) => { servidor.close(() => r()); servidor.closeAllConnections?.() })))
    },
    portas: () => Object.fromEntries(servidores.map(({ destino }) => [destino.nome, destino.porta])),
  }
}

/** Endereço IPv4 deste contêiner dentro da rede dada; espera um pouco, porque a interface pode demorar. */
async function enderecoNaRede(rede, esperaMs = 15_000) {
  const fim = Date.now() + esperaMs
  for (;;) {
    for (const lista of Object.values(os.networkInterfaces())) {
      for (const i of lista ?? []) if (i.family === 'IPv4' && !i.internal && dentroDaRede(i.address, rede)) return i.address
    }
    if (Date.now() > fim) throw new Error(`nenhuma interface na rede ${rede}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

if (process.argv[1]?.replaceAll('\\', '/').endsWith('/porteiro.mjs')) {
  const env = process.env
  const registrar = (o) => console.log(JSON.stringify({ quando: new Date().toISOString(), ...o }))
  try {
    const chave = env.PORTEIRO_CHAVE_ARQUIVO ? lerChave(env.PORTEIRO_CHAVE_ARQUIVO) : (env.PORTEIRO_CHAVE || null)
    const destinos = [{ nome: 'modelo', porta: Number(env.PORTEIRO_PORTA_MODELO ?? 8080), alvo: lerDestino(env.PORTEIRO_MODELO), chave, rotas: ROTAS_MODELO, limiteCorpo: 32 * 1024 * 1024 }]
    if (env.PORTEIRO_BUSCA) destinos.push({ nome: 'busca', porta: Number(env.PORTEIRO_PORTA_BUSCA ?? 4410), alvo: lerDestino(env.PORTEIRO_BUSCA), chave: null, rotas: ROTAS_BUSCA, limiteCorpo: 1024 * 1024 })
    const rede = env.PORTEIRO_REDE || null
    const escuta = env.PORTEIRO_ESCUTA || (rede ? await enderecoNaRede(rede) : '0.0.0.0')
    const porteiro = criarPorteiro({ destinos, escuta, rede, registrar })
    const sair = () => porteiro.parar().finally(() => process.exit(0))
    process.on('SIGTERM', sair)
    process.on('SIGINT', sair)
    const portas = await porteiro.iniciar()
    registrar({ evento: 'pronto', escuta, rede, portas })
  } catch (e) {
    registrar({ evento: 'erro', erro: e.message })
    process.exit(1)
  }
}
