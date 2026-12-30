// O chat falando com a plataforma (../plataforma) de verdade, com um modelo falso no lugar do llama-server.
// Nada de placa: a plataforma sobe o modelo-falso.mjs como processo.
//   node teste/testar-plataforma.mjs

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { criarServico } from '../../plataforma/servico.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const PORTA = 4404
const PORTA_PLATAFORMA = 18480 + Math.floor(Math.random() * 100) * 2
const BASE = `http://127.0.0.1:${PORTA}`
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-plataforma-teste-'))
const registro = path.join(dir, 'pedidos.jsonl')

const plataforma = criarServico({
  cfg: { estado: dir, porta: PORTA_PLATAFORMA, portaRoteador: PORTA_PLATAFORMA + 1, modeloPadrao: 'qwen-35b', jogos: { intervaloSegundos: 3600 }, seguranca: {}, ocioso: { dormirSegundos: 600 } },
  estadoDir: dir,
  catalogo: [{ id: 'qwen-35b', nome: 'Qwen 35B', apelidos: ['qwen-local-35b'] }, { id: 'qwen-9b', nome: 'Qwen 9B', apelidos: ['qwen-local-9b'] }],
  comandoModelo: ({ modelo, porta }) => [process.execPath, [path.join(AQUI, 'modelo-falso.mjs'), '--port', String(porta), '--alias', modelo.id, '--registro', registro]],
  prepararConfigs: () => ({ 'qwen-35b': { config: { ctx: 65536 } }, 'qwen-9b': { config: { ctx: 32768 } } }),
  limparOrfaos: () => [],
  jogoAberto: async () => null,
  intervaloSaudeMs: 200,
})
await plataforma.iniciar()

Object.assign(process.env, {
  CHAT_PORTA: String(PORTA), CHAT_DB: path.join(dir, 'chat.db'), LLAMA_URL: `http://127.0.0.1:${PORTA_PLATAFORMA}`, CHAT_REMOTO: path.join(dir, 'remoto.json'),
  CHAT_SEARX_URL: 'http://127.0.0.1:1', CHAT_ESPECIALISTAS_DB: path.join(dir, 'indice.db'), CHAT_ESPECIALISTAS_DOCS: path.join(dir, 'docs'),
  ESTUDIO_RAIZ: path.join(dir, 'estudio'), ESTUDIO_MOTOR_URL: 'http://127.0.0.1:1', ESTUDIO_IGNORAR_PLACA: '1',
})
delete process.env.CHAT_SEM_LIGAR
await import('../servidor.mjs')

let passou = 0
const falhas = []
async function caso(nome, fn) {
  try { await fn(); passou++; console.log(`  ok  ${nome}`) } catch (e) { falhas.push(nome); console.log(`  FALHOU  ${nome}\n        ${e.message.split('\n').join('\n        ')}`) }
}
async function api(metodo, caminho, corpo) {
  const r = await fetch(BASE + caminho, { method: metodo, headers: metodo === 'GET' ? {} : { 'content-type': 'application/json' }, body: metodo === 'GET' ? undefined : JSON.stringify(corpo ?? {}) })
  return { status: r.status, corpo: await r.json() }
}
async function conversar(id, corpo) {
  const r = await fetch(`${BASE}/api/conversas/${id}/mensagens`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) })
  if (!r.ok) return { status: r.status, corpo: await r.json() }
  const eventos = (await r.text()).split('\n\n').filter(Boolean).map((b) => ({ nome: /event: (\w+)/.exec(b)?.[1], dado: JSON.parse(/data: (.*)/.exec(b)?.[1] ?? 'null') }))
  return { status: 200, eventos, fim: eventos.find((e) => e.nome === 'fim' || e.nome === 'erro') }
}
const pedidos = () => (fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

console.log('Chat local com a plataforma: testes')

await caso('estado: plataforma no ar, dois modelos no catálogo, nada na placa', async () => {
  const s = (await api('GET', '/api/estado')).corpo.servidor
  assert.equal(s.plataforma, true)
  assert.equal(s.ligado, true)
  assert.equal(s.doChat, true)
  assert.deepEqual(s.catalogo.map((m) => [m.id, m.ctx, m.padrao]), [['qwen-35b', 65536, true], ['qwen-9b', 32768, false]])
  assert.deepEqual(s.carregados, [])
})

let conversa
await caso('primeira mensagem carrega o modelo padrão sozinha e avisa que está carregando', async () => {
  conversa = (await api('POST', '/api/conversas', {})).corpo
  const r = await conversar(conversa.id, { texto: 'Olá' })
  assert.equal(r.status, 200)
  assert.equal(r.eventos[0].dado.modelo, 'qwen-35b')
  assert.match(r.eventos.find((e) => e.nome === 'estado').dado.texto, /Carregando o modelo/)
  assert.equal(r.fim.dado.mensagem.estado, 'ok')
  assert.equal(r.fim.dado.mensagem.modelo, 'qwen-35b')
  const s = (await api('GET', '/api/estado')).corpo.servidor
  assert.deepEqual(s.carregados, [{ id: 'qwen-35b', fase: 'pronto' }])
  const segunda = await conversar(conversa.id, { texto: 'De novo' })
  assert.equal(segunda.eventos.some((e) => e.nome === 'estado'), false, 'com o modelo na placa não há aviso de carga')
})

await caso('modelo por conversa: a plataforma troca para o 9B e o corte de contexto usa o tamanho dele', async () => {
  const c = (await api('POST', '/api/conversas', { modelo: 'qwen-9b' })).corpo
  assert.equal(c.modelo, 'qwen-9b')
  const r = await conversar(c.id, { texto: 'Rápido' })
  assert.equal(r.fim.dado.mensagem.modelo, 'qwen-9b')
  await dormir(150)
  assert.equal(pedidos().at(-1).alias, 'qwen-9b', 'o pedido foi para o processo do 9B')
  assert.deepEqual((await api('GET', '/api/estado')).corpo.servidor.carregados.map((m) => m.id), ['qwen-9b'])
  // Modelo que saiu do catálogo: vale o padrão, sem erro.
  await api('PATCH', `/api/conversas/${c.id}`, { modelo: 'modelo-antigo' })
  assert.equal((await conversar(c.id, { texto: 'E agora?' })).fim.dado.mensagem.modelo, 'qwen-35b')
})

await caso('botões de Andamento: tirar da placa e carregar pelo apelido', async () => {
  assert.equal((await api('POST', '/api/servidor/desligar')).corpo.ok, true)
  assert.deepEqual((await api('GET', '/api/estado')).corpo.servidor.carregados, [])
  const r = await api('POST', '/api/servidor/ligar', { modelo: '9b' })
  assert.equal(r.corpo.ok, true)
  assert.equal(r.corpo.modelo, 'qwen-9b')
  assert.equal((await api('POST', '/api/servidor/ligar', { modelo: 'nao-existe' })).corpo.ok, false)
})

await caso('modo jogo: a tela mostra o motivo e a mensagem não é gravada', async () => {
  plataforma.pausar('jogo aberto (cs2)', { chave: 'jogo' })
  const s = (await api('GET', '/api/estado')).corpo.servidor
  assert.equal(s.ligado, false)
  assert.match(s.pausa, /cs2/)
  const antes = (await api('GET', `/api/conversas/${conversa.id}`)).corpo.mensagens.length
  const r = await conversar(conversa.id, { texto: 'Tem alguém?' })
  assert.equal(r.status, 503)
  assert.match(r.corpo.erro, /pausado: jogo aberto \(cs2\)/)
  assert.equal((await api('GET', `/api/conversas/${conversa.id}`)).corpo.mensagens.length, antes)
  assert.equal((await api('POST', '/api/servidor/ligar', { modelo: '35b' })).corpo.ok, false, 'com jogo aberto não carrega')
  plataforma.retomar('teste', 'jogo')
  assert.equal((await conversar(conversa.id, { texto: 'Voltou?' })).fim.dado.mensagem.estado, 'ok')
})

await caso('pausa do Estúdio que sobrou de antes: com o Estúdio parado, o chat devolve a placa e responde', async () => {
  plataforma.pausar('o Estúdio está usando a placa', { chave: 'estudio', validadeSegundos: 90 })
  assert.equal((await api('GET', '/api/estado')).corpo.servidor.pausaChave, 'estudio')
  const r = await conversar(conversa.id, { texto: 'Pode responder?' })
  assert.equal(r.status, 200)
  assert.equal(r.fim.dado.mensagem.estado, 'ok')
  assert.equal(plataforma.pausas().has('estudio'), false)
})

await caso('plataforma fora do ar: a tela diz que o servidor não responde', async () => {
  await plataforma.parar()
  const s = (await api('GET', '/api/estado')).corpo.servidor
  assert.equal(s.ligado, false)
  assert.equal(s.plataforma, false)
  assert.equal((await conversar(conversa.id, { texto: 'Alô' })).status, 503)
})

console.log(`\n${passou} de ${passou + falhas.length} passaram.${falhas.length ? ` Falharam: ${falhas.join('; ')}` : ''}`)
process.exit(falhas.length ? 1 : 0)
