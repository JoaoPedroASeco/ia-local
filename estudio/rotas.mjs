// Rotas do Estúdio, montadas pelo servidor do chat em /api/estudio/.
// O chat entrega o "ambiente": quem está usando a placa e como ligar ou desligar o modelo de texto.

import fs from 'node:fs'
import path from 'node:path'
import { ENTRADAS, SAIDAS, garantirPastas } from './config.mjs'
import { ffmpegDisponivel, informacao, listarOperacoes } from './edicao.mjs'
import * as motor from './motor.mjs'
import { listar as listarReceitas } from './receitas.mjs'
import { abrirFila } from './trabalhos.mjs'

const TIPOS = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg',
  '.srt': 'text/plain; charset=utf-8', '.ass': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8',
}
const ENVIO = new Set(['.png', '.jpg', '.jpeg', '.webp', '.mp4', '.webm', '.mov', '.mkv', '.mp3', '.wav', '.flac', '.m4a', '.ogg'])
const LIMITE_ENVIO = 8 * 1024 ** 3
export const midiaDe = (nome) => (TIPOS[path.extname(nome).toLowerCase()] ?? '').split('/')[0] || 'outro'

function dentro(base, relativo) {
  const alvo = path.normalize(path.join(base, relativo))
  return alvo.startsWith(base + path.sep) && fs.existsSync(alvo) && fs.statSync(alvo).isFile() ? alvo : null
}

/** Serve um arquivo de mídia, com suporte a "Range" (o player de vídeo pede pedaços). */
function servir(req, res, alvo, seguranca) {
  const tipo = TIPOS[path.extname(alvo).toLowerCase()]
  if (!tipo) { res.writeHead(415, seguranca); return res.end() }
  const total = fs.statSync(alvo).size
  const base = { 'content-type': tipo, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600', 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(path.basename(alvo))}`, ...seguranca }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
  if (m && (m[1] || m[2])) {
    const ini = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2]))
    const fim = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1
    if (ini > fim || ini >= total) { res.writeHead(416, { 'content-range': `bytes */${total}`, ...seguranca }); return res.end() }
    res.writeHead(206, { ...base, 'content-range': `bytes ${ini}-${fim}/${total}`, 'content-length': fim - ini + 1 })
    return fs.createReadStream(alvo, { start: ini, end: fim }).pipe(res)
  }
  res.writeHead(200, { ...base, 'content-length': total })
  fs.createReadStream(alvo).pipe(res)
}

function nomeSeguro(nome) {
  const ext = path.extname(nome).toLowerCase()
  const base = path.basename(nome, path.extname(nome)).normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'arquivo'
  return { ext, nome: `${Date.now().toString(36)}-${base}${ext}` }
}

export function criarEstudio(ambiente) {
  garantirPastas()
  const fila = abrirFila(ambiente)

  const comUrls = (t) => t && ({ ...t, arquivos: t.arquivos.map((a) => ({ caminho: a, url: `/api/estudio/arquivo/saida/${a.split('/').map(encodeURIComponent).join('/')}`, midia: midiaDe(a) })) })

  function descrever(nome) {
    const alvo = path.join(ENTRADAS, nome)
    const midia = midiaDe(nome)
    let info = null
    if (midia === 'video' || midia === 'audio') { try { info = informacao(alvo) } catch { /* sem FFmpeg ou arquivo ilegível */ } }
    return { nome, midia, bytes: fs.statSync(alvo).size, url: `/api/estudio/arquivo/entrada/${encodeURIComponent(nome)}`, info }
  }

  async function receber(req, nomeOriginal) {
    const { ext, nome } = nomeSeguro(String(nomeOriginal ?? ''))
    if (!ENVIO.has(ext)) throw Object.assign(new Error('Tipo de arquivo não aceito. Use imagem (PNG, JPG, WebP), vídeo (MP4, MOV, WebM, MKV) ou áudio (MP3, WAV, M4A, FLAC).'), { status: 415 })
    const destino = path.join(ENTRADAS, nome)
    let tamanho = 0
    const saida = fs.createWriteStream(destino)
    try {
      for await (const pedaco of req) {
        tamanho += pedaco.length
        if (tamanho > LIMITE_ENVIO) throw Object.assign(new Error('Arquivo grande demais (limite de 8 GB).'), { status: 413 })
        if (!saida.write(pedaco)) await new Promise((r) => saida.once('drain', r))
      }
      await new Promise((ok, erro) => saida.end((e) => (e ? erro(e) : ok())))
    } catch (e) {
      saida.destroy()
      fs.rmSync(destino, { force: true })
      throw e
    }
    if (!tamanho) { fs.rmSync(destino, { force: true }); throw Object.assign(new Error('Arquivo vazio.'), { status: 400 }) }
    return descrever(nome)
  }

  /** `partes` é o caminho depois de /api/estudio/. */
  async function api(req, res, url, partes, { json, lerCorpo, seguranca }) {
    const metodo = req.method
    const [a, b, c] = partes

    if (a === 'estado' && metodo === 'GET') {
      return json(res, 200, {
        motor: await motor.estadoMotor(), ffmpeg: ffmpegDisponivel(), ocupado: fila.ocupado(), atual: fila.atual(),
        receitas: listarReceitas(), operacoes: listarOperacoes(), pastas: { saidas: SAIDAS, entradas: ENTRADAS },
      })
    }
    if (a === 'motor' && metodo === 'POST') {
      if (b === 'ligar') {
        const p = ambiente.processos(true)
        if (p.jogo) return json(res, 200, { ok: false, erro: `Há um jogo aberto (${p.jogo}).` })
        if (p.provaRodando) return json(res, 200, { ok: false, erro: 'A prova dos agentes está usando a placa.' })
        return json(res, 200, await motor.ligarMotor())
      }
      if (b === 'desligar') return json(res, 200, fila.ocupado() ? { ok: false, erro: 'Há um trabalho rodando. Cancele antes.' } : await motor.desligarMotor())
    }
    if (a === 'enviar' && metodo === 'POST') return json(res, 201, await receber(req, url.searchParams.get('nome')))
    if (a === 'entradas' && metodo === 'GET') {
      const nomes = fs.readdirSync(ENTRADAS).filter((n) => ENVIO.has(path.extname(n).toLowerCase()))
        .map((n) => ({ n, t: fs.statSync(path.join(ENTRADAS, n)).mtimeMs })).sort((x, y) => y.t - x.t).slice(0, 40)
      return json(res, 200, nomes.map(({ n }) => ({ nome: n, midia: midiaDe(n), url: `/api/estudio/arquivo/entrada/${encodeURIComponent(n)}` })))
    }
    if (a === 'arquivo' && metodo === 'GET') {
      const resto = partes.slice(2).map(decodeURIComponent).join('/')
      const alvo = b === 'saida' ? dentro(SAIDAS, resto) : b === 'entrada' ? dentro(ENTRADAS, resto) : null
      if (!alvo) return json(res, 404, { erro: 'Arquivo não encontrado.' })
      return servir(req, res, alvo, seguranca)
    }
    if (a === 'trabalhos') {
      const id = b ? Number(b) : null
      if (!id && metodo === 'GET') return json(res, 200, fila.listar({ tipo: url.searchParams.get('tipo') || undefined, limite: Number(url.searchParams.get('limite')) || 60 }).map(comUrls))
      if (!id && metodo === 'POST') return json(res, 201, comUrls(fila.criar(await lerCorpo(req))))
      const t = fila.obter(id)
      if (!t || t.apagado) return json(res, 404, { erro: 'Trabalho não encontrado.' })
      if (!c && metodo === 'GET') return json(res, 200, comUrls(t))
      if (c === 'cancelar' && metodo === 'POST') return json(res, 200, comUrls(fila.cancelar(id)))
      if (c === 'apagar' && metodo === 'POST') return json(res, 200, { ok: fila.apagar(id) })
      if (c === 'usar' && metodo === 'POST') {
        // Leva um resultado para a pasta de entradas, para servir de base a outro trabalho.
        const corpo = await lerCorpo(req)
        const origem = t.arquivos.includes(corpo.arquivo) ? dentro(SAIDAS, corpo.arquivo) : null
        if (!origem) return json(res, 404, { erro: 'Arquivo não encontrado neste trabalho.' })
        const { nome } = nomeSeguro(`t${id}-${path.basename(origem)}`)
        fs.copyFileSync(origem, path.join(ENTRADAS, nome))
        return json(res, 201, descrever(nome))
      }
    }
    return json(res, 404, { erro: 'Rota não encontrada.' })
  }

  // motorLigado: o chat usa para manter a plataforma do modelo de texto pausada enquanto o motor ocupa a placa.
  return { api, cederPlaca: fila.cederPlaca, ocupado: fila.ocupado, fechar: fila.fechar, fila, motorLigado: async () => Boolean((await motor.estadoMotor()).ligado) }
}
