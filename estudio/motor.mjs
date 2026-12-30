// O motor de imagem e vídeo: um ComfyUI local, só em 127.0.0.1, aberto e fechado por aqui.
// Ele e o modelo de texto não cabem juntos na placa de 8 GB; quem decide a vez é o trabalhos.mjs.

import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { COMFY, ENTRADAS, LOGS, MOTOR_URL, PODE_LIGAR_MOTOR, PORTA_MOTOR, PYTHON, RAIZ, SAIDAS, garantirPastas } from './config.mjs'

const PIDFILE = path.join(RAIZ, 'motor.json')
const CLIENTE = crypto.randomUUID()
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

let proc = null

async function pedir(caminho, opcoes = {}) {
  const r = await fetch(MOTOR_URL + caminho, { signal: AbortSignal.timeout(opcoes.timeout ?? 15_000), ...opcoes })
  const txt = await r.text()
  let j = null
  try { j = JSON.parse(txt) } catch { /* resposta sem JSON */ }
  return { status: r.status, ok: r.ok, j, txt }
}

export async function estadoMotor() {
  try {
    const { j } = await pedir('/system_stats', { timeout: 2500 })
    const d = j?.devices?.[0]
    return {
      ligado: true, versao: j?.system?.comfyui_version ?? null, dispositivo: d?.name ?? null, tipo: d?.type ?? null,
      vramLivre: d?.vram_free ?? null, vramTotal: d?.vram_total ?? null, nosso: Boolean(pidNosso()),
    }
  } catch { return { ligado: false, nosso: false } }
}

/** PID do ComfyUI que o Estúdio abriu (mesmo depois de o chat reiniciar), conferido pela linha de comando. */
function pidNosso() {
  if (proc && proc.exitCode === null) return proc.pid
  let pid = null
  try { pid = JSON.parse(fs.readFileSync(PIDFILE, 'utf8')).pid } catch { return null }
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId = ${Number(pid)}").CommandLine`], { encoding: 'utf8', windowsHide: true, timeout: 15_000 })
  return (r.stdout ?? '').includes('ComfyUI') && (r.stdout ?? '').includes(`--port ${PORTA_MOTOR}`) ? pid : null
}

export function argumentosDoMotor() {
  const extra = (process.env.ESTUDIO_MOTOR_ARGS ?? '').split(' ').filter(Boolean)
  return ['-s', path.join(COMFY, 'ComfyUI', 'main.py'), '--listen', '127.0.0.1', '--port', String(PORTA_MOTOR), '--disable-auto-launch',
    '--disable-all-custom-nodes', '--offline', '--output-directory', SAIDAS, '--input-directory', ENTRADAS, '--user-directory', path.join(RAIZ, 'usuario'), ...extra]
}

/** O processo do motor que abrimos ainda existe? (Ele pode estar vivo e mudo: carregando um modelo grande, o ComfyUI não responde.) */
function motorVivo() {
  if (proc) return proc.exitCode === null
  try { process.kill(JSON.parse(fs.readFileSync(PIDFILE, 'utf8')).pid, 0); return true } catch { return false }
}

export async function ligarMotor() {
  if ((await estadoMotor()).ligado) return { ok: true, jaEstava: true }
  // Vivo mas ocupado: espera responder em vez de abrir um segundo.
  if (fs.existsSync(PIDFILE) && pidNosso()) {
    for (let i = 0; i < 300; i++) { if ((await estadoMotor()).ligado) return { ok: true, jaEstava: true }; await dormir(1000) }
    return { ok: false, erro: 'O motor está aberto mas não responde há 5 minutos.' }
  }
  if (!PODE_LIGAR_MOTOR) return { ok: false, erro: 'Esta instância não liga o motor (teste).' }
  if (!fs.existsSync(PYTHON)) return { ok: false, erro: `O ComfyUI não está instalado em ${COMFY}.` }
  garantirPastas()
  const log = fs.openSync(path.join(LOGS, 'comfy.log'), 'a')
  fs.writeSync(log, `\n===== ${new Date().toISOString()} ligando =====\n`)
  proc = spawn(PYTHON, argumentosDoMotor(), { cwd: COMFY, stdio: ['ignore', log, log], windowsHide: true })
  fs.writeFileSync(PIDFILE, JSON.stringify({ pid: proc.pid, inicio: new Date().toISOString() }))
  for (let i = 0; i < 180; i++) {
    if ((await estadoMotor()).ligado) return { ok: true }
    if (proc.exitCode !== null) break
    await dormir(1000)
  }
  return { ok: false, erro: `O motor não subiu. Veja ${path.join(LOGS, 'comfy.log')}.` }
}

/** Desliga só o motor que o Estúdio abriu. Devolve a placa inteira. */
export async function desligarMotor() {
  const pid = pidNosso()
  if (!pid) return { ok: false, erro: (await estadoMotor()).ligado ? 'Este ComfyUI foi aberto por outro programa; não mexo nele.' : 'O motor já está desligado.' }
  spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true })
  proc = null
  try { fs.rmSync(PIDFILE) } catch { /* já não existe */ }
  for (let i = 0; i < 20 && (await estadoMotor()).ligado; i++) await dormir(250)
  return { ok: true }
}

/** Manda um grafo. Erro de validação vira uma mensagem legível. */
export async function enfileirar(grafo) {
  const r = await pedir('/prompt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt: grafo, client_id: CLIENTE }), timeout: 60_000 })
  if (r.ok && r.j?.prompt_id) return r.j.prompt_id
  const nos = Object.entries(r.j?.node_errors ?? {}).map(([id, e]) => `${e.class_type ?? id}: ${(e.errors ?? []).map((x) => `${x.message}${x.details ? ` (${x.details})` : ''}`).join('; ')}`)
  throw new Error(`O motor recusou o pedido: ${r.j?.error?.message ?? r.txt.slice(0, 300)}${nos.length ? ` — ${nos.join(' | ').slice(0, 900)}` : ''}`)
}

export async function interromper(promptId) {
  await pedir('/queue', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ delete: [promptId] }) }).catch(() => {})
  await pedir('/interrupt', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt_id: promptId }) }).catch(() => {})
}

export async function liberarMemoria() {
  await pedir('/free', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unload_models: true, free_memory: true }) }).catch(() => {})
}

/** Arquivos que um trabalho terminado gravou na pasta de saída, como caminhos relativos a ela. */
export function arquivosDe(historico) {
  const achados = []
  for (const saida of Object.values(historico?.outputs ?? {})) {
    for (const lista of Object.values(saida)) {
      if (!Array.isArray(lista)) continue
      for (const item of lista) if (item && typeof item === 'object' && item.filename && item.type === 'output') achados.push(path.posix.join(item.subfolder ?? '', item.filename).replaceAll('\\', '/'))
    }
  }
  return [...new Set(achados)]
}

function erroDe(historico) {
  for (const [tipo, dado] of historico?.status?.messages ?? []) {
    if (tipo === 'execution_error') return `${dado.node_type ?? 'nó'}: ${String(dado.exception_message ?? '').trim().slice(0, 600)}`
    if (tipo === 'execution_interrupted') return 'interrompido'
  }
  return null
}

/**
 * Espera um pedido terminar. O progresso chega pelo WebSocket (melhor esforço); o fim é lido do histórico.
 * `aoProgresso({ etapa, valor, max })` é chamado a cada passo.
 */
export async function acompanhar(promptId, { aoProgresso = () => {}, cancelado = () => false, grafo = {} } = {}) {
  let ws = null
  try {
    ws = new WebSocket(`${MOTOR_URL.replace(/^http/, 'ws')}/ws?clientId=${CLIENTE}`)
    ws.addEventListener('message', (ev) => {
      if (typeof ev.data !== 'string') return
      let m
      try { m = JSON.parse(ev.data) } catch { return }
      const d = m.data ?? {}
      if (d.prompt_id && d.prompt_id !== promptId) return
      if (m.type === 'progress') aoProgresso({ etapa: grafo[d.node]?.class_type ?? null, valor: d.value, max: d.max })
      else if (m.type === 'executing' && d.node) aoProgresso({ etapa: grafo[d.node]?.class_type ?? null, valor: null, max: null })
    })
    ws.addEventListener('error', () => {})
  } catch { /* sem WebSocket: fica só o histórico */ }
  try {
    let pedidoDeParada = false
    let semResposta = 0
    for (;;) {
      if (cancelado() && !pedidoDeParada) { pedidoDeParada = true; await interromper(promptId) }
      const resposta = await pedir(`/history/${promptId}`, { timeout: 8000 }).catch(() => null)
      if (!resposta) {
        // Sem resposta não é queda: carregando um modelo de 14 GB o ComfyUI fica mudo por um minuto ou mais.
        // Só é queda se o processo sumiu, ou (motor de outro dono) depois de ~2 minutos de silêncio.
        semResposta++
        const nosso = Boolean(proc) || fs.existsSync(PIDFILE)
        if (nosso ? !motorVivo() : semResposta > 15) return { ok: false, erro: 'o motor caiu durante o trabalho', arquivos: [] }
        await dormir(1500)
        continue
      }
      semResposta = 0
      const h = resposta.j?.[promptId]
      if (h?.status?.completed || h?.status?.status_str === 'error') {
        const erro = h.status.status_str === 'error' ? (erroDe(h) ?? 'erro no motor') : null
        return { ok: !erro, erro, arquivos: arquivosDe(h) }
      }
      if (h && erroDe(h)) return { ok: false, erro: erroDe(h), arquivos: [] }
      await dormir(1500)
    }
  } finally {
    try { ws?.close() } catch { /* já fechado */ }
  }
}
