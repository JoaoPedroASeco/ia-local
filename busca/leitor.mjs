// Leitor de páginas: baixa uma URL pública e devolve o texto. Sem shell, sem navegador e sem
// executar JavaScript da página.
//
//   const pagina = await ler('https://example.com', { maxCaracteres: 20000 })
//   -> { url, urlFinal, titulo, texto, links: [urls absolutas], cortado }
//
// Segurança (a tabela completa está no README):
//   - só http e https, sem usuário/senha na URL;
//   - nunca acessa este PC, a rede de casa, a rede Tailscale nem endereço reservado (enderecos.mjs).
//     A conferência vale para o endereço em que a conexão é feita de verdade: ela acontece dentro
//     do `lookup` da conexão, então não há segunda consulta de DNS entre conferir e conectar;
//   - redirecionamento seguido à mão (no máximo 5), cada salto conferido de novo;
//   - no máximo 2 MB baixados e 15 s no total; só tipos de texto (HTML, texto, JSON, XML);
//   - sem cookies, sem Referer, User-Agent genérico.
//
// Erros saem como ErroLeitura, com mensagem em português e um `codigo`:
// url_invalida, esquema, credenciais, endereco_recusado, dns, conexao, tls, tempo,
// redirecionamentos, status, bloqueado, tipo.

import http from 'node:http'
import https from 'node:https'
import dns from 'node:dns'
import zlib from 'node:zlib'
import { conferirUrl, motivoDaRecusaIp, ErroEndereco } from './enderecos.mjs'
import { extrairHtml, xmlParaTexto, urlsDoTexto, limparInvisiveis, umaLinha } from './html.mjs'

export class ErroLeitura extends Error {
  constructor(mensagem, codigo) {
    super(mensagem)
    this.name = 'ErroLeitura'
    this.codigo = codigo
  }
}

// Nome simples e verdadeiro: o leitor não se passa por navegador.
export const AGENTE = 'LeitorLocal/1.0'
const LIMITE_BYTES = 2 * 1024 * 1024
const TEMPO_LIMITE_MS = 15_000
const MAX_SALTOS = 5
const REDIRECIONA = new Set([301, 302, 303, 307, 308])

const resolverPadrao = (nome) => dns.promises.lookup(nome, { all: true, order: 'ipv4first' })

function classificarTipo(contentType) {
  const t = String(contentType ?? '').split(';')[0].trim().toLowerCase()
  if (!t) return 'desconhecido'
  if (t === 'text/html' || t === 'application/xhtml+xml') return 'html'
  if (t === 'text/plain' || t === 'text/markdown' || t === 'text/x-markdown') return 'texto'
  if (t === 'application/json' || t === 'text/json' || t.endsWith('+json')) return 'json'
  if (t === 'application/xml' || t === 'text/xml' || (t.endsWith('+xml') && !t.startsWith('image/'))) return 'xml'
  return null
}

function erroDeTipo(contentType) {
  const t = String(contentType ?? '').split(';')[0].trim().toLowerCase()
  if (t === 'application/pdf') return new ErroLeitura('Esta URL é um PDF. O leitor só lê páginas de texto (HTML, texto puro, JSON e XML).', 'tipo')
  return new ErroLeitura(`Tipo de conteúdo não suportado (${t || 'desconhecido'}). O leitor só lê páginas de texto (HTML, texto puro, JSON e XML).`, 'tipo')
}

function traduzirErro(e, url, tempoLimiteMs) {
  if (e instanceof ErroLeitura) return e
  if (e instanceof ErroEndereco) return new ErroLeitura(e.message, e.codigo)
  const codigo = String(e?.code ?? '')
  const host = url?.hostname ?? ''
  if (e?.name === 'AbortError' || codigo === 'ABORT_ERR') return new ErroLeitura(`A página não respondeu em ${Math.round(tempoLimiteMs / 1000)} s.`, 'tempo')
  if (codigo === 'ENOTFOUND' || codigo === 'EAI_AGAIN' || codigo === 'ENODATA') return new ErroLeitura(`Não achei o site "${host}" (o nome não existe ou o DNS não respondeu).`, 'dns')
  if (codigo === 'ECONNREFUSED') return new ErroLeitura(`O site "${host}" recusou a conexão.`, 'conexao')
  if (/^(ERR_TLS|ERR_SSL|CERT_|DEPTH_ZERO|UNABLE_TO|SELF_SIGNED|ERR_OSSL)/.test(codigo)) return new ErroLeitura(`O certificado HTTPS de "${host}" não é válido (${codigo}).`, 'tls')
  if (codigo.startsWith('HPE_')) return new ErroLeitura(`O site "${host}" mandou uma resposta HTTP inválida (${codigo}).`, 'conexao')
  return new ErroLeitura(`Não consegui baixar a página de "${host}" (${codigo || e?.message || 'erro desconhecido'}).`, 'conexao')
}

function descompressor(codificacao) {
  const c = String(codificacao ?? '').trim().toLowerCase()
  if (!c || c === 'identity') return null
  if (c === 'gzip' || c === 'x-gzip') return zlib.createGunzip()
  if (c === 'deflate') return zlib.createInflate()
  if (c === 'br') return zlib.createBrotliDecompress()
  if (c === 'zstd' && zlib.createZstdDecompress) return zlib.createZstdDecompress()
  throw new ErroLeitura(`O site respondeu com uma compressão que o leitor não conhece (${c}).`, 'tipo')
}

// Um pedido GET, sem seguir redirecionamento. Devolve { status, cabecalhos, corpo, cortado }.
function pedir(url, { resolver, permitirEndereco, limiteBytes, sinal }) {
  return new Promise((resolve, reject) => {
    const modulo = url.protocol === 'https:' ? https : http
    const agente = new modulo.Agent({ keepAlive: false })
    let terminou = false
    let recusa = null
    const acabar = (erro, valor) => {
      if (terminou) return
      terminou = true
      agente.destroy()
      if (erro) reject(erro); else resolve(valor)
    }
    const conferirIp = (ip) => {
      const motivo = motivoDaRecusaIp(ip)
      if (!motivo || permitirEndereco?.(ip)) return null
      recusa = new ErroLeitura(`Endereço recusado: "${url.hostname}" leva a ${ip}, que é ${motivo}.`, 'endereco_recusado')
      return recusa
    }
    // É aqui que o nome vira endereço para esta conexão. Todos os endereços devolvidos precisam
    // ser públicos; a conexão usa exatamente esta lista.
    const lookup = (nome, opcoes, retorno) => {
      if (typeof opcoes === 'function') { retorno = opcoes; opcoes = {} }
      Promise.resolve().then(() => resolver(nome)).then((lista) => {
        const enderecos = (Array.isArray(lista) ? lista : [lista]).filter((e) => e?.address)
        if (!enderecos.length) { const e = new Error(`sem endereço para ${nome}`); e.code = 'ENOTFOUND'; return retorno(e) }
        for (const e of enderecos) { const erro = conferirIp(e.address); if (erro) return retorno(erro) }
        if (opcoes?.all) retorno(null, enderecos.map((e) => ({ address: e.address, family: e.family ?? (e.address.includes(':') ? 6 : 4) })))
        else retorno(null, enderecos[0].address, enderecos[0].family ?? (enderecos[0].address.includes(':') ? 6 : 4))
      }, (e) => retorno(e))
    }

    let req
    try {
      req = modulo.request(url, {
        method: 'GET',
        agent: agente,
        lookup,
        signal: sinal,
        headers: {
          'user-agent': AGENTE,
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8,application/xml;q=0.8,*/*;q=0.1',
          'accept-language': 'pt-BR,pt;q=0.9,en;q=0.8',
          'accept-encoding': 'gzip, deflate, br',
        },
      })
    } catch (e) { acabar(e); return }

    // Segunda conferência, com o endereço que o sistema diz ter conectado (cobre IP escrito na URL
    // e qualquer caminho que não passe pelo lookup).
    req.on('socket', (soquete) => {
      const conferir = () => { if (soquete.remoteAddress && conferirIp(soquete.remoteAddress)) req.destroy(recusa) }
      if (soquete.connecting) soquete.once('connect', conferir); else conferir()
    })
    // Caiu no meio do corpo (ou o tempo acabou): fica com o que veio, se der para ler alguma coisa.
    let parcial = null
    const falhar = (e) => { if (!recusa && parcial && parcial.total() >= 1024) parcial.entregar(true); else acabar(recusa ?? e) }
    req.on('error', falhar)
    req.on('response', (res) => {
      const status = res.statusCode ?? 0
      const cabecalhos = res.headers
      if (REDIRECIONA.has(status) || status < 200 || status >= 300) {
        res.destroy()
        acabar(null, { status, cabecalhos, corpo: Buffer.alloc(0), cortado: false })
        return
      }
      if (classificarTipo(cabecalhos['content-type']) === null) { res.destroy(); acabar(erroDeTipo(cabecalhos['content-type'])); return }
      let saida = res
      try {
        const d = descompressor(cabecalhos['content-encoding'])
        if (d) { saida = res.pipe(d); res.on('error', (e) => d.destroy(e)) }
      } catch (e) { res.destroy(); acabar(e); return }
      const partes = []
      let total = 0
      let bruto = 0
      const entregar = (cortado) => acabar(null, { status, cabecalhos, corpo: Buffer.concat(partes), cortado })
      parcial = { total: () => total, entregar }
      // O que chegou comprimido também conta, para uma resposta que nunca descomprime em nada.
      if (saida !== res) res.on('data', (c) => { bruto += c.length; if (bruto > limiteBytes) { res.destroy(); entregar(true) } })
      saida.on('data', (c) => {
        if (terminou) return
        if (total + c.length >= limiteBytes) {
          partes.push(c.subarray(0, limiteBytes - total))
          total = limiteBytes
          res.destroy()
          entregar(true)
        } else { partes.push(c); total += c.length }
      })
      saida.on('end', () => entregar(false))
      saida.on('error', falhar)
      if (saida !== res) res.on('error', falhar)
    })
    req.end()
  })
}

function descobrirCharset(corpo, contentType, tipo) {
  if (corpo[0] === 0xef && corpo[1] === 0xbb && corpo[2] === 0xbf) return 'utf-8'
  if (corpo[0] === 0xff && corpo[1] === 0xfe) return 'utf-16le'
  if (corpo[0] === 0xfe && corpo[1] === 0xff) return 'utf-16be'
  const doCabecalho = /charset\s*=\s*"?([^\s;"]+)/i.exec(String(contentType ?? ''))
  if (doCabecalho) return doCabecalho[1]
  if (tipo !== 'json' && tipo !== 'texto') {
    const inicio = corpo.subarray(0, 4096).toString('latin1')
    // Cobre <meta charset="..."> e <meta http-equiv="Content-Type" content="text/html; charset=...">.
    const meta = /<meta[^>]+charset\s*=\s*["']?\s*([a-zA-Z0-9_:.-]+)/i.exec(inicio)
    if (meta) return meta[1]
    const xml = /^\s*<\?xml[^>]*encoding\s*=\s*["']([a-zA-Z0-9_:.-]+)/i.exec(inicio)
    if (xml) return xml[1]
  }
  return 'utf-8'
}

function decodificar(corpo, charset) {
  let nome = String(charset).trim().toLowerCase()
  // Uma <meta> que diz utf-16 está errada por definição (se fosse, não daria para ler a meta).
  if (/^utf-?16/.test(nome) && !(corpo[0] === 0xff && corpo[1] === 0xfe) && !(corpo[0] === 0xfe && corpo[1] === 0xff)) nome = 'utf-8'
  let decodificador
  try { decodificador = new TextDecoder(nome) } catch { decodificador = new TextDecoder('utf-8') }
  return decodificador.decode(corpo)
}

function linksDoJson(valor) {
  const vistos = new Set()
  let visitados = 0
  const andar = (v) => {
    if (vistos.size >= 500 || ++visitados > 20000) return
    if (typeof v === 'string') { if (/^https?:\/\//i.test(v)) for (const u of urlsDoTexto(v)) vistos.add(u) } else if (Array.isArray(v)) v.forEach(andar)
    else if (v && typeof v === 'object') Object.values(v).forEach(andar)
  }
  andar(valor)
  return [...vistos]
}

function cortar(texto, max) {
  if (texto.length <= max) return { texto, cortado: false }
  let fim = max
  const quebra = texto.lastIndexOf('\n', max)
  const espaco = texto.lastIndexOf(' ', max)
  if (quebra > max - 600 && quebra > 0) fim = quebra
  else if (espaco > max - 120 && espaco > 0) fim = espaco
  const c = texto.charCodeAt(fim - 1)
  if (c >= 0xd800 && c <= 0xdbff) fim -= 1 // não corta no meio de um caractere de dois pedaços
  return { texto: texto.slice(0, fim).trimEnd(), cortado: true }
}

function tituloPelaUrl(url) {
  const ultimo = url.pathname.split('/').filter(Boolean).pop()
  let nome = ultimo ?? ''
  try { nome = decodeURIComponent(nome) } catch {}
  return umaLinha(nome) || url.hostname
}

/**
 * Cria um leitor. Sem opções é o leitor de verdade (o `ler` exportado abaixo).
 * `permitirEndereco(ip)` e `resolver(nome)` existem só para os testes, que sobem páginas falsas em
 * 127.0.0.1; nenhum programa deste módulo os usa, e não há variável de ambiente nem opção de
 * linha de comando que os ligue.
 */
export function criarLeitor({ permitirEndereco, resolver = resolverPadrao, limiteBytes = LIMITE_BYTES, tempoLimiteMs = TEMPO_LIMITE_MS, maxSaltos = MAX_SALTOS } = {}) {
  async function baixar(inicial, sinal) {
    let url = inicial
    for (let salto = 0; ; salto++) {
      let r
      try { r = await pedir(url, { resolver, permitirEndereco, limiteBytes, sinal }) } catch (e) { throw traduzirErro(e, url, tempoLimiteMs) }
      if (REDIRECIONA.has(r.status)) {
        const destino = r.cabecalhos.location
        if (!destino) throw new ErroLeitura(`O site respondeu ${r.status} sem dizer para onde ir.`, 'status')
        if (salto >= maxSaltos) throw new ErroLeitura(`A página redirecionou mais de ${maxSaltos} vezes.`, 'redirecionamentos')
        let proxima
        try { proxima = new URL(destino, url).href } catch { throw new ErroLeitura('O site redirecionou para um endereço inválido.', 'redirecionamentos') }
        // Cada salto passa pela mesma conferência da URL inicial.
        try { url = conferirUrl(proxima, { permitirEndereco }) } catch (e) { throw traduzirErro(e) }
        continue
      }
      if (r.status < 200 || r.status >= 300) {
        // Verificação de navegador (o desafio do Cloudflare, por exemplo): o leitor não tenta passar por ela.
        if (String(r.cabecalhos['cf-mitigated'] ?? '').toLowerCase() === 'challenge') {
          throw new ErroLeitura(`O site "${url.hostname}" exige uma verificação de navegador contra robôs e recusou o leitor (HTTP ${r.status}). Use outra fonte.`, 'bloqueado')
        }
        const nome = http.STATUS_CODES[r.status] ? ` (${http.STATUS_CODES[r.status]})` : ''
        const dica = r.status === 401 || r.status === 403 || r.status === 429 ? ' Pode ser bloqueio a leitores automáticos: tente outra fonte.' : ''
        throw new ErroLeitura(`O site respondeu ${r.status}${nome}.${dica}`, 'status')
      }
      return { ...r, url, saltos: salto }
    }
  }

  async function ler(endereco, { maxCaracteres = 20000 } = {}) {
    const max = Math.min(200_000, Math.max(200, Math.trunc(Number(maxCaracteres)) || 20000))
    let inicial
    try { inicial = conferirUrl(endereco, { permitirEndereco }) } catch (e) { throw traduzirErro(e) }
    const inicio = Date.now()
    const controle = new AbortController()
    const relogio = setTimeout(() => controle.abort(), tempoLimiteMs)
    let r
    try {
      r = await baixar(inicial, controle.signal)
    } finally {
      clearTimeout(relogio)
    }

    const corpo = r.corpo
    let tipo = classificarTipo(r.cabecalhos['content-type'])
    if (corpo.subarray(0, 5).toString('latin1') === '%PDF-') throw erroDeTipo('application/pdf')
    const utf16 = (corpo[0] === 0xff && corpo[1] === 0xfe) || (corpo[0] === 0xfe && corpo[1] === 0xff)
    if (!utf16 && corpo.subarray(0, 2048).includes(0)) throw new ErroLeitura('O conteúdo desta URL é binário, não é texto. O leitor só lê páginas de texto.', 'tipo')
    const bruto = decodificar(corpo, descobrirCharset(corpo, r.cabecalhos['content-type'], tipo))
    if (tipo === 'desconhecido') tipo = /<(?:!doctype\s+html|html|head|body|div|p|h1|a)\b/i.test(bruto.slice(0, 4096)) ? 'html' : 'texto'

    let titulo = ''
    let texto = ''
    let links = []
    let ancoras = []
    if (tipo === 'html') {
      const e = extrairHtml(bruto, { baseUrl: r.url.href })
      ;({ titulo, texto, links, ancoras } = e)
    } else if (tipo === 'xml') {
      const e = xmlParaTexto(bruto)
      texto = limparInvisiveis(e.texto)
      links = e.links
    } else if (tipo === 'json') {
      texto = bruto
      try { const j = JSON.parse(bruto); texto = JSON.stringify(j, null, 2); links = linksDoJson(j) } catch { links = urlsDoTexto(bruto) }
      texto = limparInvisiveis(texto)
    } else {
      texto = limparInvisiveis(bruto.replace(/\r\n?/g, '\n')).trim()
      links = urlsDoTexto(texto)
    }
    if (!ancoras.length) ancoras = links.map((url) => ({ texto: '', url, navegacao: false }))
    const corte = cortar(texto, max)
    return {
      url: inicial.href,
      urlFinal: r.url.href,
      titulo: titulo || tituloPelaUrl(r.url),
      texto: corte.texto,
      links,
      cortado: corte.cortado || r.cortado,
      // Extras, além do contrato:
      ancoras,
      tipo,
      bytes: corpo.length,
      caracteresTotais: texto.length,
      saltos: r.saltos,
      ms: Date.now() - inicio,
    }
  }

  return { ler }
}

/** O leitor de verdade: recusa qualquer endereço que não seja público. */
export const { ler } = criarLeitor()
