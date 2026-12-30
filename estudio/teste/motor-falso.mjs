// Um ComfyUI de mentira para testar o Estúdio sem placa: aceita o grafo, "gera" um PNG de 1 pixel
// na pasta de saída depois de um instante e responde às rotas que o motor.mjs usa.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

export function iniciarMotorFalso(porta, pastaSaida, { demoraMs = 400 } = {}) {
  const pedidos = new Map()
  const recebidos = []
  let seq = 0
  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const json = (status, dado) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(dado)) }
    let corpo = ''
    for await (const p of req) corpo += p
    const j = corpo ? JSON.parse(corpo) : {}
    if (url.pathname === '/system_stats') return json(200, { system: { comfyui_version: 'falso' }, devices: [{ name: 'cuda:0 falso', type: 'cuda', vram_total: 8 * 2 ** 30, vram_free: 6 * 2 ** 30 }] })
    if (url.pathname === '/prompt' && req.method === 'POST') {
      recebidos.push(j.prompt)
      const erro = Object.values(j.prompt).find((n) => String(n.inputs.text ?? n.inputs.prompt ?? '').includes('ERRO-DE-VALIDACAO'))
      if (erro) return json(400, { error: { message: 'Prompt outputs failed validation' }, node_errors: { 1: { class_type: 'CLIPTextEncode', errors: [{ message: 'Value not in list', details: 'texto proibido no teste' }] } } })
      const id = `falso-${++seq}`
      const prefixos = Object.values(j.prompt).map((n) => n.inputs.filename_prefix).filter(Boolean)
      const falhar = Object.values(j.prompt).some((n) => String(n.inputs.text ?? n.inputs.prompt ?? '').includes('ERRO-NA-EXECUCAO'))
      const lento = Object.values(j.prompt).some((n) => String(n.inputs.text ?? n.inputs.prompt ?? '').includes('DEMORADO'))
      const mudo = Object.values(j.prompt).some((n) => String(n.inputs.text ?? n.inputs.prompt ?? '').includes('INSTAVEL')) ? 4 : 0
      const p = { pronto: false, interrompido: false, saidas: {}, falhar, mudo }
      pedidos.set(id, p)
      setTimeout(() => {
        if (p.interrompido) return
        if (!falhar) {
          prefixos.forEach((pref, i) => {
            const alvo = path.join(pastaSaida, `${pref}_00001_.png`)
            fs.mkdirSync(path.dirname(alvo), { recursive: true })
            fs.writeFileSync(alvo, PNG)
            p.saidas[String(i)] = { images: [{ filename: path.basename(alvo), subfolder: path.dirname(pref).replaceAll('\\', '/'), type: 'output' }] }
          })
        }
        p.pronto = true
      }, lento ? 60_000 : demoraMs)
      return json(200, { prompt_id: id, number: seq, node_errors: {} })
    }
    const m = /^\/history\/(.+)$/.exec(url.pathname)
    if (m) {
      // INSTAVEL: as primeiras consultas ficam sem resposta, como o ComfyUI carregando um modelo grande.
      if (pedidos.get(m[1])?.mudo > 0) { pedidos.get(m[1]).mudo--; return req.socket.destroy() }
      const p = pedidos.get(m[1])
      if (!p || (!p.pronto && !p.interrompido)) return json(200, {})
      if (p.interrompido) return json(200, { [m[1]]: { status: { status_str: 'error', completed: false, messages: [['execution_interrupted', {}]] }, outputs: {} } })
      if (p.falhar) return json(200, { [m[1]]: { status: { status_str: 'error', completed: false, messages: [['execution_error', { node_type: 'KSampler', exception_message: 'CUDA out of memory (teste)' }]] }, outputs: {} } })
      return json(200, { [m[1]]: { status: { status_str: 'success', completed: true, messages: [] }, outputs: p.saidas } })
    }
    if (url.pathname === '/interrupt' || url.pathname === '/queue') { for (const p of pedidos.values()) if (!p.pronto) p.interrompido = true; return json(200, {}) }
    if (url.pathname === '/free') return json(200, {})
    json(404, {})
  })
  return new Promise((ok) => servidor.listen(porta, '127.0.0.1', () => ok({ recebidos, fechar: () => servidor.close() })))
}
