// Testes do Estúdio pelo servidor do chat, com motor e modelo de texto falsos, em pastas temporárias.
//   node teste/servico.mjs
// Não usa a placa nem os modelos de verdade.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { iniciarModeloFalso } from '../../chat/teste/modelo-falso.mjs'
import { iniciarMotorFalso } from './motor-falso.mjs'

const PORTA = 4405 // a 4403 é da cópia da interface (servir-copia.mjs)
const BASE = `http://127.0.0.1:${PORTA}`
const RAIZ = fs.mkdtempSync(path.join(os.tmpdir(), 'estudio-teste-'))
const SAIDAS = path.join(RAIZ, 'saidas')
const ENTRADAS = path.join(RAIZ, 'entradas')

await iniciarModeloFalso(8097)
const motor = await iniciarMotorFalso(8189, SAIDAS)
Object.assign(process.env, {
  CHAT_PORTA: String(PORTA), CHAT_DB: path.join(RAIZ, 'chat.db'), LLAMA_URL: 'http://127.0.0.1:8097', CHAT_SEM_LIGAR: '1',
  ESTUDIO_RAIZ: RAIZ, ESTUDIO_MOTOR_URL: 'http://127.0.0.1:8189', ESTUDIO_SEM_CONFERIR_MODELOS: '1', ESTUDIO_IGNORAR_PLACA: '1',
})
await import('../../chat/servidor.mjs')
const { FFMPEG } = await import('../config.mjs')
const temFfmpeg = spawnSync(FFMPEG, ['-version'], { windowsHide: true }).status === 0

let passou = 0
const falhas = []
async function caso(nome, fn) {
  try { await fn(); passou++; console.log(`  ok  ${nome}`) } catch (e) { falhas.push(nome); console.log(`  FALHOU  ${nome}\n        ${String(e.message).split('\n').join('\n        ')}`) }
}
async function api(metodo, caminho, corpo, cabecalhos = {}) {
  const r = await fetch(BASE + caminho, {
    method: metodo, headers: metodo === 'GET' ? cabecalhos : { 'content-type': 'application/json', ...cabecalhos },
    body: metodo === 'GET' ? undefined : JSON.stringify(corpo ?? {}),
  })
  const tipo = r.headers.get('content-type') ?? ''
  return { status: r.status, corpo: tipo.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()), tipo, cabecalhos: r.headers }
}
const criar = (receita, parametros) => api('POST', '/api/estudio/trabalhos', { receita, parametros })
async function esperar(id, ms = 20_000) {
  const fim = Date.now() + ms
  for (;;) {
    const t = (await api('GET', `/api/estudio/trabalhos/${id}`)).corpo
    if (!['fila', 'esperando', 'rodando'].includes(t.estado)) return t
    if (Date.now() > fim) throw new Error(`o trabalho ${id} não terminou (estado ${t.estado})`)
    await new Promise((r) => setTimeout(r, 150))
  }
}
const enviar = (nome, dados, cabecalhos = { origin: BASE }) => fetch(`${BASE}/api/estudio/enviar?nome=${encodeURIComponent(nome)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...cabecalhos }, body: dados })
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64')

console.log('Estúdio (motor falso)')

await caso('estado: motor, receitas e operações', async () => {
  const { status, corpo } = await api('GET', '/api/estudio/estado')
  assert.equal(status, 200)
  assert.equal(corpo.motor.ligado, true)
  assert.ok(corpo.receitas.length >= 17)
  assert.ok(corpo.receitas.every((r) => r.pronta && r.bytes > 0 && r.campos.length))
  assert.ok(corpo.operacoes.some((o) => o.id === 'cortar'))
  assert.equal(corpo.ocupado, false)
})

let primeiro
await caso('gera uma imagem: fila, grafo certo, arquivo servido', async () => {
  const r = await criar('z-turbo', { prompt: 'um gato laranja', proporcao: '16:9', semente: 77 })
  assert.equal(r.status, 201)
  assert.equal(r.corpo.estado, 'fila')
  primeiro = await esperar(r.corpo.id)
  assert.equal(primeiro.estado, 'pronto', primeiro.erro)
  assert.equal(primeiro.arquivos.length, 1)
  assert.equal(primeiro.arquivos[0].midia, 'image')
  assert.ok(primeiro.segundos > 0)
  const grafo = motor.recebidos.at(-1)
  assert.equal(grafo['57:27'].inputs.text, 'um gato laranja')
  assert.equal(grafo['57:3'].inputs.seed, 77)
  assert.equal(grafo['9'].inputs.filename_prefix, `t${primeiro.id}/z-turbo`)
  assert.ok(grafo['57:13'].inputs.width > grafo['57:13'].inputs.height)
  const arq = await api('GET', primeiro.arquivos[0].url)
  assert.equal(arq.status, 200)
  assert.equal(arq.tipo, 'image/png')
  assert.equal(arq.corpo.subarray(1, 4).toString(), 'PNG')
  assert.equal(arq.cabecalhos.get('x-content-type-options'), 'nosniff')
})

await caso('pedido inválido: sem prompt, receita desconhecida, entrada que não existe', async () => {
  assert.equal((await criar('z-turbo', {})).status, 400)
  assert.equal((await criar('nao-existe', { prompt: 'x' })).status, 400)
  const r = await criar('qwen21-turbo-editar', { prompt: 'x', imagem: 'nao-existe.png' })
  assert.equal(r.status, 400)
  assert.match(r.corpo.erro, /não existe/)
})

await caso('o motor recusa o grafo: o trabalho termina com o motivo', async () => {
  const t = await esperar((await criar('z-turbo', { prompt: 'ERRO-DE-VALIDACAO' })).corpo.id)
  assert.equal(t.estado, 'erro')
  assert.match(t.erro, /recusou/)
  assert.match(t.erro, /texto proibido no teste/)
})

await caso('erro durante a geração aparece no trabalho', async () => {
  const t = await esperar((await criar('z-turbo', { prompt: 'ERRO-NA-EXECUCAO' })).corpo.id)
  assert.equal(t.estado, 'erro')
  assert.match(t.erro, /out of memory/)
  assert.equal(t.arquivos.length, 0)
})

await caso('motor mudo por alguns segundos (carregando modelo grande) não vira erro', async () => {
  const t = await esperar((await criar('z-turbo', { prompt: 'INSTAVEL' })).corpo.id, 40_000)
  assert.equal(t.estado, 'pronto', t.erro)
  assert.equal(t.arquivos.length, 1)
})

await caso('dois pedidos: um de cada vez, na ordem', async () => {
  const a = (await criar('z-turbo', { prompt: 'primeiro' })).corpo
  const b = (await criar('qwen21-turbo', { prompt: 'segundo' })).corpo
  const [ta, tb] = [await esperar(a.id), await esperar(b.id)]
  assert.equal(ta.estado, 'pronto'); assert.equal(tb.estado, 'pronto')
  assert.ok(new Date(tb.inicio) >= new Date(ta.fim), 'o segundo começou antes de o primeiro terminar')
})

await caso('cancelar um trabalho em andamento e um na fila', async () => {
  const longo = (await criar('z-turbo', { prompt: 'DEMORADO' })).corpo
  const naFila = (await criar('z-turbo', { prompt: 'depois' })).corpo
  await new Promise((r) => setTimeout(r, 600))
  assert.equal((await api('POST', `/api/estudio/trabalhos/${naFila.id}/cancelar`)).corpo.estado, 'cancelado')
  await api('POST', `/api/estudio/trabalhos/${longo.id}/cancelar`)
  assert.equal((await esperar(longo.id)).estado, 'cancelado')
})

let enviada
await caso('envio de arquivo: aceita imagem, recusa tipo estranho, outra origem e pedido sem origem', async () => {
  const ok = await enviar('Minha Foto (1).png', PNG)
  assert.equal(ok.status, 201)
  enviada = await ok.json()
  assert.match(enviada.nome, /^[a-z0-9]+-Minha-Foto-1\.png$/)
  assert.ok(fs.existsSync(path.join(ENTRADAS, enviada.nome)))
  assert.equal((await enviar('script.exe', PNG)).status, 415)
  assert.equal((await enviar('pagina.html', PNG)).status, 415)
  assert.equal((await enviar('a.png', PNG, { origin: 'http://site-malicioso.example' })).status, 403)
  assert.equal((await enviar('a.png', PNG, {})).status, 403)
  assert.equal((await enviar('..\\..\\fora.png', PNG)).status, 201) // o nome é refeito; nada sai da pasta
  assert.ok(!fs.existsSync(path.join(RAIZ, 'fora.png')))
})

await caso('edição com a imagem enviada e com um resultado reaproveitado', async () => {
  const t = await esperar((await criar('qwen21-turbo-editar', { prompt: 'troque o fundo', imagem: enviada.nome })).corpo.id)
  assert.equal(t.estado, 'pronto', t.erro)
  assert.equal(motor.recebidos.at(-1)['470'].inputs.image, enviada.nome)
  const usar = await api('POST', `/api/estudio/trabalhos/${primeiro.id}/usar`, { arquivo: primeiro.arquivos[0].caminho })
  assert.equal(usar.status, 201)
  assert.ok(fs.existsSync(path.join(ENTRADAS, usar.corpo.nome)))
  assert.equal((await api('POST', `/api/estudio/trabalhos/${primeiro.id}/usar`, { arquivo: '../../chat.db' })).status, 404)
  const v = await esperar((await criar('wan22-14b-i2v', { prompt: 'a câmera gira', imagem: usar.corpo.nome })).corpo.id)
  assert.equal(v.estado, 'pronto', v.erro)
  assert.equal(v.tipo, 'video')
})

await caso('arquivos: pedaço (Range), caminho fora da pasta e tipo não servido', async () => {
  const r = await fetch(BASE + primeiro.arquivos[0].url, { headers: { range: 'bytes=0-3' } })
  assert.equal(r.status, 206)
  assert.match(r.headers.get('content-range'), /^bytes 0-3\/\d+$/)
  assert.equal((await r.arrayBuffer()).byteLength, 4)
  assert.equal((await api('GET', '/api/estudio/arquivo/saida/..%2F..%2Fchat.db')).status, 404)
  assert.equal((await api('GET', '/api/estudio/arquivo/saida/%2e%2e/chat.db')).status, 404)
  assert.equal((await api('GET', '/api/estudio/arquivo/outro/x.png')).status, 404)
})

await caso('lista por tipo e apagar (some da lista e do disco)', async () => {
  const imagens = (await api('GET', '/api/estudio/trabalhos?tipo=imagem')).corpo
  assert.ok(imagens.length >= 4 && imagens.every((t) => t.tipo === 'imagem'))
  const pasta = path.join(SAIDAS, `t${primeiro.id}`)
  assert.ok(fs.existsSync(pasta))
  assert.equal((await api('POST', `/api/estudio/trabalhos/${primeiro.id}/apagar`)).corpo.ok, true)
  assert.ok(!fs.existsSync(pasta))
  assert.equal((await api('GET', `/api/estudio/trabalhos/${primeiro.id}`)).status, 404)
})

await caso('o chat informa se o Estúdio está ocupado', async () => {
  const e = (await api('GET', '/api/estado')).corpo
  assert.equal(e.estudioOcupado, false)
})

if (temFfmpeg) {
  const video = path.join(ENTRADAS, 'teste.mp4')
  const semAudio = path.join(ENTRADAS, 'mudo.mp4')
  spawnSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', video], { windowsHide: true })
  spawnSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240:rate=24:duration=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', semAudio], { windowsHide: true })
  const { informacao } = await import('../edicao.mjs')
  const saidaDe = (t) => path.join(SAIDAS, t.arquivos[0].caminho)
  const editar = async (op, p) => {
    const t = await esperar((await criar(op, p)).corpo.id, 90_000)
    assert.equal(t.estado, 'pronto', t.erro)
    assert.equal(t.tipo, 'edicao-video')
    return informacao(saidaDe(t))
  }

  await caso('edição: cortar dá a duração pedida', async () => {
    const i = await editar('cortar', { video: 'teste.mp4', inicio: 1, fim: 2.5, rapido: false })
    assert.ok(Math.abs(i.duracao - 1.5) < 0.15, `duração ${i.duracao}`)
    assert.equal(i.temAudio, true)
  })
  await caso('edição: vertical sai em 1080×1920 nos dois modos', async () => {
    for (const modo of ['desfoque', 'corte']) {
      const i = await editar('vertical', { video: 'teste.mp4', modo })
      assert.deepEqual([i.largura, i.altura], [1080, 1920])
    }
  })
  await caso('edição: velocidade 2× corta a duração pela metade, com áudio', async () => {
    const i = await editar('velocidade', { video: 'teste.mp4', fator: 2 })
    assert.ok(Math.abs(i.duracao - 2) < 0.2, `duração ${i.duracao}`)
    assert.equal(i.temAudio, true)
  })
  await caso('edição: juntar vídeos de tamanhos diferentes, um sem áudio, com e sem transição', async () => {
    const seco = await editar('juntar', { videos: ['teste.mp4', 'mudo.mp4'], transicao: 'corte' })
    assert.ok(Math.abs(seco.duracao - 6) < 0.3, `duração ${seco.duracao}`)
    assert.deepEqual([seco.largura, seco.altura], [640, 360])
    const suave = await editar('juntar', { videos: ['teste.mp4', 'mudo.mp4', 'teste.mp4'], transicao: 'suave' })
    assert.ok(Math.abs(suave.duracao - 9) < 0.4, `duração ${suave.duracao}`)
  })
  await caso('edição: título, converter, quadro e trilha', async () => {
    const titulo = await editar('titulo', { video: 'teste.mp4', texto: "Título: 100% 'teste' \\ ok", posicao: 'topo' })
    assert.ok(Math.abs(titulo.duracao - 4) < 0.2)
    const menor = await editar('comprimir', { video: 'teste.mp4', altura: 240 })
    assert.equal(menor.altura, 240)
    const t = await esperar((await criar('quadro', { video: 'teste.mp4', instante: 1 })).corpo.id, 60_000)
    assert.equal(t.arquivos[0].midia, 'image')
    spawnSync(FFMPEG, ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', path.join(ENTRADAS, 'som.wav')], { windowsHide: true })
    const trilha = await editar('trilha', { video: 'mudo.mp4', audio: 'som.wav', modo: 'trocar' })
    assert.equal(trilha.temAudio, true)
    assert.ok(Math.abs(trilha.duracao - 2) < 0.2)
  })
  await caso('edição: estabilizar em duas passadas', async () => {
    const i = await editar('estabilizar', { video: 'mudo.mp4' })
    assert.ok(Math.abs(i.duracao - 2) < 0.2)
    assert.ok(!fs.readdirSync(path.join(SAIDAS)).some((n) => n.endsWith('.trf')))
  })
  await caso('edição: pedido inválido é recusado antes de entrar na fila', async () => {
    assert.equal((await criar('cortar', { video: 'teste.mp4', inicio: 3, fim: 1 })).status, 400)
    assert.equal((await criar('juntar', { videos: ['teste.mp4'] })).status, 400)
    assert.equal((await criar('titulo', { video: 'teste.mp4', texto: ' ' })).status, 400)
    assert.equal((await criar('cortar', { video: '../../chat.db', inicio: 0, fim: 1 })).status, 400)
  })
} else {
  console.log('  (FFmpeg não encontrado: testes de edição pulados)')
}

console.log(`\n${passou} passaram, ${falhas.length} falharam${falhas.length ? `: ${falhas.join('; ')}` : ''}`)
process.exit(falhas.length ? 1 : 0)
