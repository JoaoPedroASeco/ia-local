// Fila do Estúdio: um trabalho por vez, porque a placa é uma só.
// Antes de cada um confere quem está usando a placa (jogo, prova de agentes, modelo de texto, Ollama do
// gerenciador) e espera ou cede a vez. Guarda tudo em SQLite: parâmetros, tempo, pico de memória e arquivos.

import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { BANCO, ENTRADAS, OCIOSO_MIN, SAIDAS, garantirPastas } from './config.mjs'
import * as motor from './motor.mjs'
import { RECEITAS, modelosDe, montar, receita } from './receitas.mjs'
import { OPERACOES, executarOperacao } from './edicao.mjs'

const agora = () => new Date().toISOString()
// Nomes dos nós do ComfyUI em palavras de gente, para a tela.
const ETAPAS = {
  KSampler: 'gerando', KSamplerAdvanced: 'gerando', SamplerCustomAdvanced: 'gerando', VAEDecode: 'montando o resultado', VAEDecodeAudio: 'montando o áudio', VSRDecode: 'montando o vídeo',
  CLIPTextEncode: 'lendo o pedido', TextEncodeQwenImage21: 'lendo o pedido', TextEncodeMOSSImageEdit: 'lendo o pedido', TextGenerateV2: 'reescrevendo o pedido', TextEncodeAceMusicFlash: 'compondo', AceMusicFlashGenerateABC: 'compondo',
  UNETLoader: 'carregando o modelo', CLIPLoader: 'carregando o modelo', VAELoader: 'carregando o modelo', CheckpointLoaderSimple: 'carregando o modelo',
  SaveImage: 'salvando', SaveImageAdvanced: 'salvando', SaveVideo: 'salvando', CreateVideo: 'salvando', SaveAudioAdvanced: 'salvando', FrameInterpolate: 'criando quadros', VAEEncode: 'lendo a entrada',
}
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

export function abrirFila(ambiente, arquivo = BANCO) {
  garantirPastas()
  fs.mkdirSync(path.dirname(arquivo), { recursive: true })
  const db = new DatabaseSync(arquivo)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')
  db.exec(`CREATE TABLE IF NOT EXISTS trabalhos (
    id INTEGER PRIMARY KEY,
    criado TEXT NOT NULL,
    receita TEXT NOT NULL,
    tipo TEXT NOT NULL,
    parametros TEXT NOT NULL,
    estado TEXT NOT NULL DEFAULT 'fila',
    etapa TEXT NOT NULL DEFAULT '',
    progresso REAL NOT NULL DEFAULT 0,
    inicio TEXT, fim TEXT, segundos REAL, segundos_espera REAL,
    vram_pico INTEGER, arquivos TEXT NOT NULL DEFAULT '[]', erro TEXT, apagado TEXT
  )`)
  // O que estava no meio quando o servidor parou não terminou.
  db.prepare("UPDATE trabalhos SET estado = 'erro', erro = 'o servidor do chat reiniciou no meio do trabalho', fim = ? WHERE estado IN ('rodando', 'esperando')").run(agora())

  const linha = (t) => t && ({ ...t, parametros: JSON.parse(t.parametros), arquivos: JSON.parse(t.arquivos) })
  const obter = (id) => linha(db.prepare('SELECT * FROM trabalhos WHERE id = ?').get(id))
  const atualizar = (id, campos) => {
    const nomes = Object.keys(campos)
    db.prepare(`UPDATE trabalhos SET ${nomes.map((n) => `${n} = ?`).join(', ')} WHERE id = ?`).run(...nomes.map((n) => (typeof campos[n] === 'object' && campos[n] !== null ? JSON.stringify(campos[n]) : campos[n])), id)
  }

  const cancelados = new Set()
  let rodando = false
  let atual = null
  let temporizadorOcioso = null

  function listar({ tipo, limite = 60 } = {}) {
    const linhas = tipo
      ? db.prepare('SELECT * FROM trabalhos WHERE apagado IS NULL AND tipo = ? ORDER BY id DESC LIMIT ?').all(tipo, limite)
      : db.prepare('SELECT * FROM trabalhos WHERE apagado IS NULL ORDER BY id DESC LIMIT ?').all(limite)
    return linhas.map(linha)
  }

  /** Confere o pedido e põe na fila. Erros de pedido saem com status 400. */
  function criar({ receita: id, parametros = {} }) {
    const op = OPERACOES[id]
    const r = receita(id)
    if (!op && !r) throw Object.assign(new Error(`Receita desconhecida: ${id}`), { status: 400 })
    for (const campo of ['imagem', 'imagem2', 'video', 'audio']) {
      const v = parametros[campo]
      if (v && !fs.existsSync(path.join(ENTRADAS, path.basename(String(v))))) throw Object.assign(new Error(`O arquivo de entrada ${v} não existe.`), { status: 400 })
      if (v) parametros[campo] = path.basename(String(v))
    }
    if (Array.isArray(parametros.videos)) parametros.videos = parametros.videos.map((v) => path.basename(String(v)))
    let tipo
    if (r) {
      const falta = modelosDe(r).filter((m) => !m.presente)
      if (falta.length) throw Object.assign(new Error(`Faltam modelos de ${r.nome}: ${falta.map((m) => m.chave).join(', ')}. Rode: node baixar.mjs ${r.id}`), { status: 409 })
      parametros = montar(id, parametros, 'conferencia').parametros // valida e fixa a semente
      tipo = r.tipo
    } else {
      op.conferir(parametros)
      tipo = 'edicao-video'
    }
    const info = db.prepare('INSERT INTO trabalhos (criado, receita, tipo, parametros) VALUES (?, ?, ?, ?)').run(agora(), id, tipo, JSON.stringify(parametros))
    const novo = obter(Number(info.lastInsertRowid))
    queueMicrotask(processar)
    return novo
  }

  function cancelar(id) {
    const t = obter(id)
    if (!t) return null
    if (t.estado === 'fila') atualizar(id, { estado: 'cancelado', fim: agora() })
    else if (['rodando', 'esperando'].includes(t.estado)) cancelados.add(id)
    return obter(id)
  }

  function apagar(id) {
    const t = obter(id)
    if (!t) return false
    if (['rodando', 'esperando', 'fila'].includes(t.estado)) cancelar(id)
    fs.rmSync(path.join(SAIDAS, `t${id}`), { recursive: true, force: true })
    atualizar(id, { apagado: agora() })
    return true
  }

  // ---------- a vez da placa ----------

  /** Espera a placa ficar livre para o Estúdio. Devolve null quando pode seguir, ou o motivo do erro. */
  async function esperarAPlaca(id) {
    const limite = Date.now() + 6 * 3600_000
    let avisoOllama = 0
    for (;;) {
      if (cancelados.has(id)) return 'cancelado'
      const p = ambiente.processos(true)
      const llama = await ambiente.llama()
      let motivo = null
      if (p.jogo) motivo = `esperando o jogo fechar (${p.jogo})`
      else if (p.provaRodando) motivo = 'esperando a prova dos agentes terminar'
      else if (llama.ligado && !llama.doChat) motivo = llama.motivo ?? 'esperando: o modelo de texto foi ligado por outro programa'
      else if (llama.ligado) { ambiente.desligarLlama(); await dormir(1500); continue } // o chat ligou: o chat desliga
      else {
        const oll = await ambiente.ollama()
        if (oll.modelos?.length) {
          // O assistente pessoal carrega o modelo dele por alguns minutos de cada vez.
          avisoOllama ||= Date.now()
          if (Date.now() - avisoOllama < 12 * 60_000) motivo = 'esperando o modelo do assistente pessoal sair da placa'
        }
      }
      if (!motivo) return null
      if (Date.now() > limite) return `desisti depois de 6 horas ${motivo}`
      atualizar(id, { estado: 'esperando', etapa: motivo })
      await dormir(15_000)
    }
  }

  function medirPlaca() {
    return new Promise((ok) => {
      const p = spawn('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { windowsHide: true })
      let s = ''
      p.stdout.on('data', (d) => { s += d })
      p.on('close', () => ok(Number(s.trim()) || 0))
      p.on('error', () => ok(0))
    })
  }

  async function rodarNoMotor(t) {
    const ligou = await motor.ligarMotor()
    if (!ligou.ok) return { ok: false, erro: ligou.erro, arquivos: [] }
    const { grafo } = montar(t.receita, t.parametros, `t${t.id}`)
    const promptId = await motor.enfileirar(grafo)
    let ultimo = 0
    let etapaAtual = ''
    return motor.acompanhar(promptId, {
      grafo,
      cancelado: () => cancelados.has(t.id),
      aoProgresso: ({ etapa, valor, max }) => {
        // Mudança de etapa passa sempre; os passos dentro da mesma etapa, no máximo um a cada 0,7 s.
        if (etapa === etapaAtual && Date.now() - ultimo < 700) return
        ultimo = Date.now()
        etapaAtual = etapa
        atualizar(t.id, { etapa: ETAPAS[etapa] ?? etapa ?? '', progresso: max ? valor / max : 0 })
      },
    })
  }

  async function executar(t) {
    const tEspera = Date.now()
    const precisaDaPlaca = Boolean(receita(t.receita)) || OPERACOES[t.receita]?.usaPlaca
    if (precisaDaPlaca && process.env.ESTUDIO_IGNORAR_PLACA !== '1') {
      const impedimento = await esperarAPlaca(t.id)
      if (impedimento) return atualizar(t.id, { estado: impedimento === 'cancelado' ? 'cancelado' : 'erro', erro: impedimento === 'cancelado' ? null : impedimento, fim: agora() })
      // A placa é do Estúdio a partir daqui: o modelo de texto não carrega no meio do trabalho.
      await ambiente.reservarPlaca?.()
    }
    const t0 = Date.now()
    atualizar(t.id, { estado: 'rodando', etapa: 'preparando', progresso: 0, inicio: agora(), segundos_espera: (t0 - tEspera) / 1000 })
    let pico = 0
    const medidor = setInterval(async () => { pico = Math.max(pico, await medirPlaca()) }, 3000)
    let r
    try {
      r = receita(t.receita)
        ? await rodarNoMotor(t)
        : await executarOperacao(t.receita, t.parametros, {
          pasta: path.join(SAIDAS, `t${t.id}`), prefixo: `t${t.id}`, ambiente,
          desligarMotor: async () => { if ((await motor.estadoMotor()).ligado) await motor.desligarMotor() },
          cancelado: () => cancelados.has(t.id),
          aoProgresso: (progresso, etapa) => atualizar(t.id, { progresso, etapa: etapa ?? '' }),
        })
    } catch (e) {
      r = { ok: false, erro: e.message, arquivos: [] }
    } finally {
      clearInterval(medidor)
    }
    const cancelado = cancelados.delete(t.id)
    atualizar(t.id, {
      estado: cancelado ? 'cancelado' : r.ok ? 'pronto' : 'erro',
      erro: cancelado || r.ok ? null : String(r.erro ?? 'erro').slice(0, 1500),
      progresso: r.ok ? 1 : 0, etapa: '', fim: agora(), segundos: (Date.now() - t0) / 1000,
      vram_pico: pico || null, arquivos: r.arquivos ?? [],
    })
  }

  async function processar() {
    if (rodando) return
    rodando = true
    clearTimeout(temporizadorOcioso)
    try {
      for (;;) {
        const proximo = linha(db.prepare("SELECT * FROM trabalhos WHERE estado = 'fila' AND apagado IS NULL ORDER BY id LIMIT 1").get())
        if (!proximo) break
        atual = proximo.id
        await executar(proximo)
      }
    } finally {
      rodando = false
      atual = null
      // Sem trabalho por um tempo: o motor sai e devolve a placa.
      temporizadorOcioso = setTimeout(async () => { if (!rodando) await motor.desligarMotor() }, OCIOSO_MIN * 60_000)
      temporizadorOcioso.unref?.()
    }
  }

  /** O chat vai ligar o modelo de texto: o motor sai da placa (se não estiver trabalhando). */
  async function cederPlaca() {
    if (rodando) return { ok: false, erro: 'O Estúdio está gerando agora. Espere terminar ou cancele o trabalho.' }
    clearTimeout(temporizadorOcioso)
    if ((await motor.estadoMotor()).ligado) await motor.desligarMotor()
    return { ok: true }
  }

  queueMicrotask(processar) // retoma o que ficou na fila
  return { criar, obter, listar, cancelar, apagar, cederPlaca, ocupado: () => rodando, atual: () => atual, fechar: () => db.close(), receitas: RECEITAS }
}
