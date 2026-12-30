// Serviço HTTP da busca na web, para os agentes. Escuta só em 127.0.0.1 (porta 4410).
//
// Rotas (corpo e resposta sempre em JSON):
//   GET  /saude                                   o serviço está de pé; diz se o SearXNG responde
//   POST /buscar  { consulta, n?, sessao? }        -> { texto, fontes, resultados, semResposta }
//   POST /ler     { url, sessao?, maxCaracteres? } -> { texto, fontes, pagina }
//   POST /usuario { texto, sessao? }               -> { novas }   (pede a chave; veja abaixo)
//
// `texto` é o que se entrega ao modelo: o que veio da internet já está entre as marcas de conteúdo
// de terceiros (ferramentas.mjs). Erro volta como { erro, codigo } com o status HTTP do caso.
//
// Sessões: cada `sessao` (texto de até 64 caracteres; sem ela vale "padrao") guarda as URLs que
// podem ser lidas (politica.mjs). Ficam na memória e somem depois de 2 h sem uso.
//
// /usuario registra na sessão as URLs de um texto escrito pelo usuário. Quem chama é o programa
// que recebe o pedido da pessoa, nunca o modelo: por isso exige "Authorization: Bearer <chave>",
// com a chave de C:\Users\<você>\llm\busca\chave-usuario.txt (criada ao iniciar, fora do git).
//
// Segurança: só conexões deste PC, Host conferido (barra DNS rebinding), pedido vindo de página
// da web recusado (Origin e Sec-Fetch-Site), só Content-Type application/json, corpo pequeno.
//
// Uso: node servico.mjs [--porta 4410] [--searx http://127.0.0.1:8888]

import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { RAIZ } from '../raiz.mjs'
import { criarExecutor } from './ferramentas.mjs'
import { saude as saudeDoSearx, SEARX_URL } from './searx.mjs'

export const PORTA = 4410
// Pasta do estado, fora do git. BUSCA_ESTADO troca (os testes usam uma pasta temporária).
export const ESTADO = process.env.BUSCA_ESTADO || path.join(RAIZ, 'busca')
const LOCAIS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const DUAS_HORAS = 2 * 60 * 60 * 1000

class ErroHttp extends Error {
  constructor(status, mensagem, codigo = 'pedido') {
    super(mensagem)
    this.status = status
    this.codigo = codigo
  }
}

function statusDoCodigo(codigo) {
  switch (codigo) {
    case 'argumento': case 'ferramenta': case 'url_invalida': case 'esquema': case 'credenciais': return 400
    case 'url_fora_da_sessao': case 'endereco_recusado': return 403
    case 'tipo': return 415
    case 'tempo': return 504
    case 'searxng_fora': case 'searxng_config': case 'searxng_erro': return 503
    default: return 502
  }
}

/** Lê a chave do arquivo; cria o arquivo com uma chave sorteada se ele não existir. */
export function chaveDoArquivo(arquivo) {
  try {
    const lida = fs.readFileSync(arquivo, 'utf8').trim()
    if (lida.length >= 32) return lida
  } catch {}
  const nova = crypto.randomBytes(32).toString('hex')
  fs.mkdirSync(path.dirname(arquivo), { recursive: true })
  fs.writeFileSync(arquivo, nova + '\n', { mode: 0o600 })
  return nova
}

/**
 * Cria o serviço. Opções: porta (0 sorteia uma livre), searxUrl, chaveUsuario (sem ela a rota
 * /usuario fica desligada), validadeMs, maxSessoes, maxSimultaneos, aoRegistro(linha).
 * `buscar`, `ler` e `agora` existem para os testes.
 */
export function criarServico(op = {}) {
  const searxUrl = op.searxUrl ?? SEARX_URL
  const validadeMs = op.validadeMs ?? DUAS_HORAS
  const maxSessoes = op.maxSessoes ?? 200
  const maxSimultaneos = op.maxSimultaneos ?? 8
  const agora = op.agora ?? Date.now
  const chaveUsuario = op.chaveUsuario ?? null
  const sessoes = new Map() // id -> { executor, criada, uso }
  let porta = op.porta ?? PORTA
  let hosts = new Set()
  let origens = new Set()
  let servidor = null
  let faxina = null
  let emAndamento = 0

  function limparVencidas() {
    const t = agora()
    for (const [id, s] of sessoes) if (t - s.uso > validadeMs) sessoes.delete(id)
  }

  function sessaoDe(id) {
    const nome = id === undefined || id === null || id === '' ? 'padrao' : id
    if (typeof nome !== 'string' || nome.length > 64 || !nome.trim()) throw new ErroHttp(400, 'O campo "sessao" é um texto de até 64 caracteres.', 'argumento')
    limparVencidas()
    let s = sessoes.get(nome)
    if (!s) {
      if (sessoes.size >= maxSessoes) {
        // Sem espaço: sai a que está há mais tempo sem uso.
        let antiga = null
        for (const [k, v] of sessoes) if (!antiga || v.uso < antiga[1].uso) antiga = [k, v]
        sessoes.delete(antiga[0])
      }
      s = { executor: criarExecutor({ searxUrl, buscar: op.buscar, ler: op.ler }), criada: agora(), uso: agora() }
      sessoes.set(nome, s)
    }
    s.uso = agora()
    return s
  }

  function responder(res, status, corpo) {
    const dados = Buffer.from(JSON.stringify(corpo))
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': dados.length,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    })
    res.end(dados)
  }

  async function lerJson(req, limite) {
    if (!/^application\/json\s*(?:;|$)/i.test(String(req.headers['content-type'] ?? ''))) throw new ErroHttp(415, 'Mande o corpo em JSON, com Content-Type: application/json.', 'argumento')
    const partes = []
    let n = 0
    for await (const c of req) {
      n += c.length
      if (n > limite) throw new ErroHttp(413, 'Corpo grande demais.', 'argumento')
      partes.push(c)
    }
    let j
    try { j = JSON.parse(Buffer.concat(partes).toString('utf8')) } catch { throw new ErroHttp(400, 'O corpo não é JSON válido.', 'argumento') }
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new ErroHttp(400, 'O corpo precisa ser um objeto JSON.', 'argumento')
    return j
  }

  function chaveConfere(req) {
    if (!chaveUsuario) return false
    const recebida = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim()
    const a = Buffer.from(recebida)
    const b = Buffer.from(chaveUsuario)
    return a.length === b.length && crypto.timingSafeEqual(a, b)
  }

  const hostDe = (url) => { try { return new URL(url).hostname } catch { return '?' } }

  async function rota(req, res, caminho, nota) {
    if (caminho === '/saude') {
      if (req.method !== 'GET') throw new ErroHttp(405, 'Use GET.')
      limparVencidas()
      return responder(res, 200, { ok: true, servico: 'busca', porta, sessoes: sessoes.size, searxng: await saudeDoSearx({ searxUrl }) })
    }
    if (caminho !== '/buscar' && caminho !== '/ler' && caminho !== '/usuario') throw new ErroHttp(404, 'Rota desconhecida. As rotas são GET /saude, POST /buscar e POST /ler.')
    if (req.method !== 'POST') throw new ErroHttp(405, 'Use POST.')

    if (caminho === '/usuario') {
      if (!chaveConfere(req)) throw new ErroHttp(403, 'A rota /usuario pede a chave do serviço (Authorization: Bearer ...).', 'chave')
      const corpo = await lerJson(req, 256 * 1024)
      if (typeof corpo.texto !== 'string') throw new ErroHttp(400, 'Falta o campo "texto".', 'argumento')
      const s = sessaoDe(corpo.sessao)
      return responder(res, 200, { novas: s.executor.sessao.textoDoUsuario(corpo.texto) })
    }

    const corpo = await lerJson(req, 64 * 1024)
    const s = sessaoDe(corpo.sessao)
    if (emAndamento >= maxSimultaneos) throw new ErroHttp(429, 'Muitos pedidos ao mesmo tempo. Tente de novo em instantes.', 'ocupado')
    emAndamento++
    let r
    try {
      if (caminho === '/buscar') {
        r = await s.executor.executar('buscar_na_web', { consulta: corpo.consulta, n: corpo.n, idioma: corpo.idioma, categoria: corpo.categoria, periodo: corpo.periodo })
      } else {
        if (typeof corpo.url === 'string') nota.host = hostDe(corpo.url)
        r = await s.executor.executar('ler_pagina', { url: corpo.url, maxCaracteres: corpo.maxCaracteres })
      }
    } finally {
      emAndamento--
    }
    if (r.erro) {
      nota.codigo = r.codigo
      return responder(res, statusDoCodigo(r.codigo), { erro: r.texto, codigo: r.codigo })
    }
    if (caminho === '/buscar') return responder(res, 200, { texto: r.texto, fontes: r.fontes, resultados: r.dados.resultados, semResposta: r.dados.semResposta })
    return responder(res, 200, { texto: r.texto, fontes: r.fontes, pagina: r.dados })
  }

  async function atender(req, res) {
    const inicio = Date.now()
    const nota = {}
    let caminho = '?'
    try {
      if (!LOCAIS.has(req.socket.remoteAddress)) throw new ErroHttp(403, 'Só aceito conexões deste PC.')
      if (!hosts.has(String(req.headers.host ?? '').toLowerCase())) throw new ErroHttp(403, 'Host não aceito.')
      const origem = req.headers.origin
      if (origem !== undefined && !origens.has(origem)) throw new ErroHttp(403, 'Pedido vindo de uma página da web: recusado.')
      const site = req.headers['sec-fetch-site']
      if (site !== undefined && site !== 'same-origin' && site !== 'none') throw new ErroHttp(403, 'Pedido vindo de uma página da web: recusado.')
      caminho = new URL(req.url, `http://127.0.0.1:${porta}`).pathname
      await rota(req, res, caminho, nota)
    } catch (e) {
      const status = e instanceof ErroHttp ? e.status : 500
      nota.codigo = e instanceof ErroHttp ? e.codigo : 'interno'
      if (!res.headersSent) responder(res, status, { erro: e instanceof ErroHttp ? e.message : 'Erro interno do serviço de busca.', codigo: nota.codigo })
      else res.destroy()
    } finally {
      // O registro não guarda a consulta nem a URL inteira: só a rota, o resultado e o site.
      const limpo = (v) => String(v).replace(/[^\x21-\x7e]/g, '?').slice(0, 60)
      op.aoRegistro?.(`${new Date().toISOString().slice(11, 19)} ${limpo(req.method)} ${limpo(caminho)} ${res.statusCode} ${Date.now() - inicio}ms${nota.host ? ` site=${limpo(nota.host)}` : ''}${nota.codigo ? ` codigo=${limpo(nota.codigo)}` : ''}`)
    }
  }

  async function iniciar() {
    servidor = http.createServer(atender)
    servidor.headersTimeout = 15_000
    servidor.requestTimeout = 30_000
    await new Promise((resolve, reject) => { servidor.once('error', reject); servidor.listen(porta, '127.0.0.1', resolve) })
    porta = servidor.address().port
    hosts = new Set([`127.0.0.1:${porta}`, `localhost:${porta}`])
    origens = new Set([`http://127.0.0.1:${porta}`, `http://localhost:${porta}`])
    faxina = setInterval(limparVencidas, 10 * 60 * 1000)
    faxina.unref()
    return { porta, url: `http://127.0.0.1:${porta}` }
  }

  async function parar() {
    clearInterval(faxina)
    if (servidor) await new Promise((r) => { servidor.close(() => r()); servidor.closeAllConnections?.() })
    servidor = null
  }

  return { iniciar, parar, porta: () => porta, sessoes: () => sessoes.size }
}

if (import.meta.main) {
  const arg = (nome) => { const i = process.argv.indexOf(nome); return i > 0 ? process.argv[i + 1] : undefined }
  const porta = Number(arg('--porta') ?? process.env.BUSCA_PORTA ?? PORTA)
  if (!Number.isInteger(porta) || porta < 1 || porta > 65535) { console.error('Porta inválida.'); process.exit(1) }
  const searxUrl = arg('--searx') ?? SEARX_URL
  let chaveUsuario = null
  try { chaveUsuario = chaveDoArquivo(path.join(ESTADO, 'chave-usuario.txt')) } catch (e) { console.error(`Sem a chave da rota /usuario (${e.message}): a rota fica desligada.`) }
  const servico = criarServico({ porta, searxUrl, chaveUsuario, aoRegistro: (linha) => console.log(linha) })
  const sair = async () => { await servico.parar(); process.exit(0) }
  process.on('SIGINT', sair)
  process.on('SIGTERM', sair)
  try {
    const { url } = await servico.iniciar()
    console.log(`Busca na web em ${url} (SearXNG em ${searxUrl})`)
    const s = await saudeDoSearx({ searxUrl })
    if (!s.ok) console.log(`Aviso: o SearXNG não respondeu (${s.erro}). Suba com subir.ps1; o serviço continua de pé.`)
  } catch (e) {
    console.error(e.code === 'EADDRINUSE' ? `A porta ${porta} já está em uso. Não iniciei.` : `Não consegui iniciar: ${e.message}`)
    process.exit(1)
  }
}
