// Testes do chat contra o modelo falso, num banco temporário.
//   node teste/testar.mjs

import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { iniciarModeloFalso } from './modelo-falso.mjs'
import { caberNoContexto } from '../provedores.mjs'

const PORTA = 4402
const PORTA_FALSO = 8098
const DB = path.join(os.tmpdir(), `chat-local-teste-${process.pid}.db`)
const BASE = `http://127.0.0.1:${PORTA}`

// O banco fica aberto até o processo sair, então o Windows não deixa apagá-lo no fim: limpa os das rodadas anteriores.
for (const nome of fs.readdirSync(os.tmpdir()).filter((n) => /^chat-local-teste-\d+(\.db(-wal|-shm)?|-estudos\.json|-ingles\.json|-central|-pecas\.json|-remoto\.json|-remoto-acessos\.log|-indice\.db(-wal|-shm)?|-docs|-voz)$/.test(n))) {
  try { fs.rmSync(path.join(os.tmpdir(), nome), { recursive: true }) } catch { /* outra rodada ainda aberta */ }
}

const falso = await iniciarModeloFalso(PORTA_FALSO)
process.env.CHAT_PORTA = String(PORTA)
process.env.CHAT_DB = DB
process.env.LLAMA_URL = `http://127.0.0.1:${PORTA_FALSO}`
process.env.CHAT_SEM_LIGAR = '1'
// Acesso remoto: configuração e registro numa pasta temporária. Começa desligado (sem o arquivo).
const REMOTO = path.join(os.tmpdir(), `chat-local-teste-${process.pid}-remoto.json`)
process.env.CHAT_REMOTO = REMOTO
// O Estúdio vem junto com o servidor: aqui ele fica numa pasta temporária e sem motor.
Object.assign(process.env, { ESTUDIO_RAIZ: path.join(os.tmpdir(), 'estudio-teste-chat'), ESTUDIO_MOTOR_URL: 'http://127.0.0.1:1', ESTUDIO_IGNORAR_PLACA: '1' })
// Busca na web de mentira e índice dos especialistas numa pasta temporária.
const AQUI = path.dirname(fileURLToPath(import.meta.url))
const FALSAS = pathToFileURL(path.join(AQUI, 'ferramentas-falsas.mjs')).href
Object.assign(process.env, {
  CHAT_FERRAMENTAS_TESTE: FALSAS,
  CHAT_ESPECIALISTAS_DB: path.join(os.tmpdir(), `chat-local-teste-${process.pid}-indice.db`),
  CHAT_ESPECIALISTAS_DOCS: path.join(os.tmpdir(), `chat-local-teste-${process.pid}-docs`),
})
// Central: peças de mentira (o próprio chat de teste, uma porta fechada e um motor sob demanda), sem operar nada.
const PECAS_DA_CENTRAL = path.join(os.tmpdir(), `chat-local-teste-${process.pid}-pecas.json`)
fs.writeFileSync(PECAS_DA_CENTRAL, JSON.stringify([
  { id: 'chat', grupo: 'Teste', nome: 'Chat de teste', oQueE: 'x', cuidador: 'x', saude: { url: `http://127.0.0.1:${PORTA}/api/estado` }, operacoes: ['copia'] },
  { id: 'caida', grupo: 'Teste', nome: 'Peça caída', oQueE: 'x', cuidador: 'x', saude: { url: 'http://127.0.0.1:1/' }, operacoes: ['reiniciar'] },
  { id: 'motor', grupo: 'Teste', nome: 'Motor', oQueE: 'x', cuidador: 'x', sobDemanda: true, saude: { url: 'http://127.0.0.1:1/' }, operacoes: [] },
]))
Object.assign(process.env, { CENTRAL_SEM_OPERAR: '1', CENTRAL_DIR: path.join(os.tmpdir(), `chat-local-teste-${process.pid}-central`), CENTRAL_PECAS: PECAS_DA_CENTRAL, CENTRAL_GERENCIADOR_URL: 'http://127.0.0.1:1' })
// Motor de voz de mentira (teste/voz-falsa.mjs) numa pasta com a cara de uma instalação de verdade.
const VOZ = path.join(os.tmpdir(), `chat-local-teste-${process.pid}-voz`)
for (const p of ['lib/node_modules/sherpa-onnx-node', 'modelos/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8', 'modelos/kokoro-multi-lang-v1_0']) fs.mkdirSync(path.join(VOZ, p), { recursive: true })
fs.writeFileSync(path.join(VOZ, 'lib/node_modules/sherpa-onnx-node/package.json'), '{}')
fs.writeFileSync(path.join(VOZ, 'modelos/silero_vad.onnx'), '')
Object.assign(process.env, { VOZ_RAIZ: VOZ, VOZ_PROCESSO: path.join(AQUI, 'voz-falsa.mjs') })
// Assistente pessoal de mentira, atrás da ponte /assistente/ (assistente.mjs).
const vistosPeloAssistente = []
const assistenteFalso = http.createServer((req, res) => {
  let corpo = ''
  req.on('data', (p) => { corpo += p })
  req.on('end', () => {
    vistosPeloAssistente.push({ metodo: req.method, caminho: req.url, cabecalhos: req.headers, corpo })
    res.writeHead(201, { 'content-type': 'application/json', 'x-do-assistente': 'sim' })
    res.end(JSON.stringify({ ok: true, caminho: req.url }))
  })
})
await new Promise((r) => assistenteFalso.listen(0, '127.0.0.1', r))
process.env.CHAT_ASSISTENTE = `http://127.0.0.1:${assistenteFalso.address().port}`
const web = (await import(FALSAS)).estado
await import('../servidor.mjs')

let passou = 0
const falhas = []
async function caso(nome, fn) {
  try { await fn(); passou++; console.log(`  ok  ${nome}`) } catch (e) { falhas.push(nome); console.log(`  FALHOU  ${nome}\n        ${e.message.split('\n').join('\n        ')}`) }
}

async function api(metodo, caminho, corpo, cabecalhos = {}) {
  const r = await fetch(BASE + caminho, {
    method: metodo,
    headers: metodo === 'GET' ? cabecalhos : { 'content-type': 'application/json', ...cabecalhos },
    body: metodo === 'GET' ? undefined : JSON.stringify(corpo ?? {}),
  })
  const tipo = r.headers.get('content-type') ?? ''
  return { status: r.status, corpo: tipo.includes('json') ? await r.json() : await r.text(), tipo }
}

/** Manda uma mensagem e lê o SSE inteiro. Devolve os eventos em ordem. */
async function conversar(id, corpo, { acao = 'mensagens', aoComecar } = {}) {
  const r = await fetch(`${BASE}/api/conversas/${id}/${acao}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) })
  if (!r.ok) return { status: r.status, corpo: await r.json() }
  const eventos = []
  const leitor = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let resto = ''
  let avisou = false
  for (;;) {
    const { value, done } = await leitor.read()
    if (done) break
    resto += value
    const blocos = resto.split('\n\n')
    resto = blocos.pop()
    for (const b of blocos) {
      const nome = /event: (\w+)/.exec(b)?.[1]
      const dado = JSON.parse(/data: (.*)/.exec(b)?.[1] ?? 'null')
      eventos.push({ nome, dado })
      if (nome === 'delta' && !avisou && aoComecar) { avisou = true; await aoComecar() }
    }
  }
  return { status: r.status, eventos, fim: eventos.find((e) => e.nome === 'fim' || e.nome === 'erro') }
}

function pedidoCru(opcoes) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORTA, ...opcoes }, (res) => {
      let t = ''
      res.on('data', (p) => { t += p })
      res.on('end', () => resolve({ status: res.statusCode, corpo: t }))
    })
    req.on('error', reject)
    req.end(opcoes.corpo)
  })
}

console.log('Chat local: testes')

await caso('a página abre', async () => {
  const r = await api('GET', '/')
  assert.equal(r.status, 200)
  assert.match(r.corpo, /<title>Chat local<\/title>/)
})

await caso('o estado mostra o modelo ligado', async () => {
  const r = await api('GET', '/api/estado')
  assert.equal(r.corpo.servidor.ligado, true)
  assert.equal(r.corpo.servidor.modelo, 'modelo-falso')
  assert.equal(r.corpo.servidor.contexto, 65536)
})

let id
await caso('conversa nova, resposta em tempo real e título tirado da pergunta', async () => {
  const c = await api('POST', '/api/conversas', {})
  assert.equal(c.status, 201)
  id = c.corpo.id
  const r = await conversar(id, { texto: 'Preciso de um orçamento para a mixagem do álbum', pensar: false })
  assert.equal(r.status, 200)
  assert.equal(r.eventos[0].nome, 'inicio')
  assert.equal(r.eventos[0].dado.titulo, 'Preciso de um orçamento para a mixagem do álbum')
  assert.ok(r.eventos.filter((e) => e.nome === 'delta').length >= 5, 'chegou em pedaços')
  assert.equal(r.fim.nome, 'fim')
  assert.equal(r.fim.dado.mensagem.estado, 'ok')
  assert.match(r.fim.dado.mensagem.texto, /console\.log/)
  assert.equal(r.fim.dado.mensagem.tokens_lidos, 120)
  const conversa = (await api('GET', `/api/conversas/${id}`)).corpo
  assert.equal(conversa.mensagens.length, 2)
  assert.deepEqual(conversa.mensagens.map((m) => m.papel), ['user', 'assistant'])
})

await caso('o modelo recebe a conversa inteira e o raciocínio desligado', async () => {
  const pedido = falso.estado.pedidos.at(-1)
  assert.equal(pedido.chat_template_kwargs.enable_thinking, false)
  assert.equal(pedido.stream, true)
  assert.equal(pedido.messages.at(-1).role, 'user')
})

await caso('segunda pergunta leva o histórico; raciocínio guardado à parte', async () => {
  const r = await conversar(id, { texto: 'E quanto tempo leva?', pensar: true })
  assert.equal(r.fim.dado.mensagem.raciocinio, 'Vou pensar um pouco antes de responder.')
  assert.equal(r.fim.dado.mensagem.pensou, 1)
  const pedido = falso.estado.pedidos.at(-1)
  assert.equal(pedido.messages.length, 3)
  assert.equal(pedido.chat_template_kwargs.enable_thinking, true)
})

await caso('gerar de novo troca só a última resposta', async () => {
  const antes = (await api('GET', `/api/conversas/${id}`)).corpo.mensagens
  const pedidosAntes = falso.estado.pedidos.length
  const r = await conversar(id, { pensar: false }, { acao: 'regenerar' })
  assert.equal(r.fim.nome, 'fim')
  const depois = (await api('GET', `/api/conversas/${id}`)).corpo.mensagens
  assert.equal(depois.length, antes.length)
  assert.equal(falso.estado.pedidos.length, pedidosAntes + 1)
  assert.equal(antes.at(-1).pensou, 1)
  assert.equal(depois.at(-1).pensou, 0, 'a resposta antiga (com raciocínio) saiu')
  assert.equal(depois.at(-1).raciocinio, '')
  assert.equal(falso.estado.pedidos.at(-1).messages.at(-1).content, 'E quanto tempo leva?')
})

await caso('instruções da conversa vão como mensagem de sistema', async () => {
  await api('PATCH', `/api/conversas/${id}`, { sistema: 'Responda curto.' })
  await conversar(id, { texto: 'Ok?', pensar: false })
  const pedido = falso.estado.pedidos.at(-1)
  assert.deepEqual(pedido.messages[0], { role: 'system', content: 'Responda curto.' })
})

await caso('busca acha pelo texto, sem acento e por começo de palavra', async () => {
  for (const termo of ['orcamento', 'orçam', 'MIXAGEM', 'album']) {
    const r = await api('GET', `/api/conversas?q=${encodeURIComponent(termo)}`)
    assert.equal(r.corpo.length, 1, `termo ${termo}`)
  }
  const r = await api('GET', `/api/conversas?q=${encodeURIComponent('quanto tempo')}`)
  assert.match(r.corpo[0].trecho, /\u0002quanto\u0003/)
})

await caso('busca com aspas, parênteses e operadores não quebra', async () => {
  for (const termo of ['"', 'a AND (b', 'NEAR(', '*', "%_\\"]) {
    const r = await api('GET', `/api/conversas?q=${encodeURIComponent(termo)}`)
    assert.equal(r.status, 200, termo)
  }
})

await caso('parar no meio grava o que veio, marcado como interrompida', async () => {
  const r = await conversar(id, { texto: 'quero um texto longo', pensar: false }, {
    aoComecar: async () => {
      // Durante a geração, outra mensagem na mesma conversa é recusada.
      const outra = await api('POST', `/api/conversas/${id}/mensagens`, { texto: 'oi' })
      assert.equal(outra.status, 409)
      await api('POST', `/api/conversas/${id}/parar`, {})
    },
  })
  assert.equal(r.fim.nome, 'fim')
  assert.equal(r.fim.dado.mensagem.estado, 'interrompida')
  assert.ok(r.fim.dado.mensagem.texto.length > 0)
  assert.ok(!r.fim.dado.mensagem.texto.includes('palavra399'), 'não veio inteira')
})

await caso('fechar a página no meio também para e grava', async () => {
  const controle = new AbortController()
  const r = await fetch(`${BASE}/api/conversas/${id}/mensagens`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texto: 'outro texto longo' }), signal: controle.signal })
  const leitor = r.body.getReader()
  await leitor.read()
  await new Promise((res) => setTimeout(res, 150))
  controle.abort()
  await new Promise((res) => setTimeout(res, 400))
  const ultima = (await api('GET', `/api/conversas/${id}`)).corpo.mensagens.at(-1)
  assert.equal(ultima.papel, 'assistant')
  assert.equal(ultima.estado, 'interrompida')
})

await caso('erro do modelo vira mensagem marcada como erro', async () => {
  const r = await conversar(id, { texto: 'provoque uma falha' })
  assert.equal(r.fim.nome, 'erro')
  assert.equal(r.fim.dado.mensagem.estado, 'erro')
  assert.match(r.fim.dado.erro, /500/)
})

await caso('com o modelo desligado a pergunta não é gravada', async () => {
  const antes = (await api('GET', `/api/conversas/${id}`)).corpo.mensagens.length
  falso.estado.ligado = false
  const r = await api('POST', `/api/conversas/${id}/mensagens`, { texto: 'alguém aí?' })
  falso.estado.ligado = true
  assert.equal(r.status, 503)
  assert.equal((await api('GET', `/api/conversas/${id}`)).corpo.mensagens.length, antes)
})

await caso('renomear e fixar; fixada vem primeiro', async () => {
  const outra = (await api('POST', '/api/conversas', {})).corpo.id
  await conversar(outra, { texto: 'segunda conversa' })
  let lista = (await api('GET', '/api/conversas')).corpo
  assert.equal(lista[0].id, outra)
  await api('PATCH', `/api/conversas/${id}`, { titulo: 'Orçamento do álbum', fixada: true })
  lista = (await api('GET', '/api/conversas')).corpo
  assert.equal(lista[0].id, id)
  assert.equal(lista[0].titulo, 'Orçamento do álbum')
  assert.equal(lista[0].fixada, 1)
})

await caso('lixeira: apagar, restaurar e apagar de vez só da lixeira', async () => {
  assert.equal((await api('POST', `/api/conversas/${id}/apagar-de-vez`, {})).corpo.ok, false, 'fora da lixeira não apaga')
  await api('DELETE', `/api/conversas/${id}`)
  assert.ok(!(await api('GET', '/api/conversas')).corpo.some((c) => c.id === id))
  assert.ok(!(await api('GET', '/api/conversas?q=orcamento')).corpo.some((c) => c.id === id), 'busca ignora a lixeira')
  assert.ok((await api('GET', '/api/lixeira')).corpo.some((c) => c.id === id))
  await api('POST', `/api/conversas/${id}/restaurar`, {})
  assert.ok((await api('GET', '/api/conversas')).corpo.some((c) => c.id === id))
  await api('DELETE', `/api/conversas/${id}`)
  assert.equal((await api('POST', `/api/conversas/${id}/apagar-de-vez`, {})).corpo.ok, true)
  assert.equal((await api('GET', `/api/conversas/${id}`)).status, 404)
  assert.equal((await api('GET', '/api/conversas?q=orcamento')).corpo.length, 0, 'busca limpa')
})

await caso('exportar em Markdown', async () => {
  const outra = (await api('GET', '/api/conversas')).corpo[0].id
  const r = await fetch(`${BASE}/api/conversas/${outra}/exportar`)
  assert.equal(r.status, 200)
  assert.match(r.headers.get('content-disposition'), /attachment/)
  const t = await r.text()
  assert.match(t, /^# segunda conversa/)
  assert.match(t, /## Você/)
})

await caso('outro site não consegue mandar pedidos (Origin, tipo do corpo e Host)', async () => {
  assert.equal((await api('POST', '/api/conversas', {}, { origin: 'http://site-malicioso.example' })).status, 403)
  const semJson = await fetch(`${BASE}/api/conversas`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: '{}' })
  assert.equal(semJson.status, 403)
  const host = await pedidoCru({ path: '/api/conversas', method: 'GET', headers: { host: 'site-malicioso.example' } })
  assert.equal(host.status, 403)
  assert.equal((await api('POST', '/api/conversas', {}, { origin: `http://localhost:${PORTA}` })).status, 201)
})

// ---------- acesso remoto pelo Tailscale ----------
// O teste faz o papel do Tailscale Serve: chega por 127.0.0.1 com o nome de fora e os cabeçalhos dele.
const HOST_REMOTO = 'pc-teste.tail1234.ts.net'
const CONTA = 'dono@exemplo.com'
/** Um pedido como o Serve entregaria. Em `mudancas`, valor null tira o cabeçalho. */
function deFora(mudancas = {}, opcoes = {}) {
  const headers = { host: HOST_REMOTO, 'x-forwarded-for': '100.64.0.2', 'tailscale-user-login': CONTA, ...mudancas }
  for (const [nome, valor] of Object.entries(headers)) if (valor === null) delete headers[nome]
  return pedidoCru({ path: '/api/estado', method: 'GET', ...opcoes, headers })
}

await caso('acesso remoto desligado: nome de fora e pedido encaminhado são recusados', async () => {
  assert.equal(fs.existsSync(REMOTO), false)
  assert.equal((await deFora()).status, 403)
  assert.equal((await deFora({ host: `127.0.0.1:${PORTA}` })).status, 403, 'encaminhado, com o endereço local')
  assert.equal((await api('GET', '/api/estado')).status, 200)
})

await caso('acesso remoto ligado: só a conta do dono entra, pelo nome do Tailscale', async () => {
  fs.writeFileSync(REMOTO, JSON.stringify({ host: HOST_REMOTO, login: CONTA }))
  assert.equal((await deFora()).status, 200)
  assert.equal((await deFora({ 'tailscale-user-login': 'Dono@Exemplo.com' })).status, 200, 'maiúsculas na conta')
  assert.equal((await deFora({ host: `127.0.0.1:${PORTA}` })).status, 200, 'Serve entregando com o endereço local')
  assert.equal((await deFora({ 'tailscale-user-login': 'outra@exemplo.com' })).status, 403, 'outra conta')
  assert.equal((await deFora({ 'tailscale-user-login': null })).status, 403, 'sem identidade (aparelho com etiqueta ou Funnel)')
  assert.equal((await deFora({ 'tailscale-user-login': null, 'x-forwarded-for': null })).status, 403, 'nome de fora sem cabeçalho nenhum')
  assert.equal((await deFora({ host: 'outro.tail9999.ts.net' })).status, 403, 'outro nome')
  assert.equal((await deFora({ host: `127.0.0.1:${PORTA}`, 'tailscale-user-login': null })).status, 403, 'encaminhado sem identidade, com o endereço local')
  assert.equal((await api('GET', '/api/estado')).status, 200, 'o acesso local continua igual')
})

await caso('acesso remoto: escrita só com a origem do endereço remoto; a API não atende outro site', async () => {
  const escrever = (origem) => deFora({ 'content-type': 'application/json', origin: origem }, { path: '/api/conversas', method: 'POST', corpo: '{}' })
  assert.equal((await escrever(`https://${HOST_REMOTO}`)).status, 201)
  assert.equal((await escrever(null)).status, 403, 'sem origem')
  assert.equal((await escrever('https://site-malicioso.example')).status, 403, 'origem de outro site')
  assert.equal((await escrever(`http://localhost:${PORTA}`)).status, 403, 'origem local num pedido de fora')
  assert.equal((await deFora({ 'sec-fetch-site': 'cross-site' })).status, 403, 'leitura da API a partir de outro site')
  assert.equal((await deFora({ 'sec-fetch-site': 'same-origin' })).status, 200)
  assert.equal((await deFora({ 'sec-fetch-site': 'cross-site' }, { path: '/' })).status, 200, 'abrir a página por um link de outro site')
})

await caso('acesso remoto: registro das recusas e das escritas; apagar o arquivo desliga na hora', async () => {
  await new Promise((r) => setTimeout(r, 100))
  const registro = fs.readFileSync(REMOTO.replace(/\.json$/, '-acessos.log'), 'utf8')
  assert.match(registro, /recusado GET \/api\/estado motivo="outra conta" .*conta="outra@exemplo\.com"/)
  assert.match(registro, /recusado GET \/api\/estado motivo="sem identidade do Tailscale"/)
  assert.match(registro, /recusado GET \/api\/estado motivo="nome de host desconhecido"/)
  assert.match(registro, /recusado GET \/api\/estado motivo="pedido de outro site"/)
  assert.match(registro, /atendido POST \/api\/conversas 201/)
  assert.match(registro, /atendido POST \/api\/conversas 403/)
  assert.match(registro, /atendido GET \/ 200/)
  assert.ok(!/atendido GET \/api\/estado 200/.test(registro), 'leitura comum não enche o registro')
  fs.writeFileSync(REMOTO, '{ "host": "sem-ts-net.example", "login": "x@y" }')
  assert.equal((await deFora({ host: 'sem-ts-net.example' })).status, 403, 'configuração inválida não liga')
  fs.rmSync(REMOTO)
  assert.equal((await deFora()).status, 403, 'sem o arquivo, desligado')
  assert.equal((await api('GET', '/api/estado')).status, 200)
})

await caso('não serve arquivos fora da pasta web', async () => {
  for (const caminho of ['/../servidor.mjs', '/%2e%2e/servidor.mjs', '/..%5cservidor.mjs', '/vendor/../../db.mjs']) {
    const r = await pedidoCru({ path: caminho, method: 'GET', headers: { host: `127.0.0.1:${PORTA}` } })
    assert.ok(!r.corpo.includes('abrirBanco') && !r.corpo.includes('DatabaseSync'), caminho)
  }
})

await caso('a instância de teste não liga o modelo de verdade', async () => {
  const r = await api('POST', '/api/servidor/ligar', { modelo: '35b' })
  assert.equal(r.corpo.ok, false)
})

await caso('cabeçalhos de segurança na página', async () => {
  const r = await fetch(`${BASE}/`)
  assert.match(r.headers.get('content-security-policy'), /default-src 'self'/)
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
})

await caso('corte de contexto: guarda as mais novas e não começa pela resposta', () => {
  const msgs = []
  for (let i = 0; i < 40; i++) msgs.push({ role: i % 2 ? 'assistant' : 'user', content: 'x'.repeat(3000) })
  const { mensagens, cortadas } = caberNoContexto(msgs, '', 16384, 8192)
  assert.ok(cortadas > 0)
  assert.equal(mensagens.at(-1), msgs.at(-1))
  assert.equal(mensagens[0].role, 'user')
  const pequena = caberNoContexto([{ role: 'user', content: 'y'.repeat(100000) }], '', 16384, 8192)
  assert.equal(pequena.mensagens.length, 1, 'a última pergunta sempre vai')
})

await caso('estudos: progresso vazio, gravar e ler de volta só o que o formato conhece', async () => {
  const vazio = await api('GET', '/api/estudos')
  assert.equal(vazio.status, 200)
  assert.deepEqual(vazio.corpo, { versao: 1, inicio: null, feitas: {}, notas: {}, conversas: {} })
  const gravado = await api('PUT', '/api/estudos', {
    inicio: '2026-12-17T12:00:00.000Z',
    feitas: { m1s1a1: '2026-12-17T13:00:00.000Z', 'id invalido!': '2026-12-17T13:00:00.000Z', m1s1a2: 'não é data' },
    notas: { m1s1a1: 'Tokens não são palavras.', m1s1a3: '   ' },
    conversas: { m1s1a1: 7, m1s1a2: 'x' },
    intruso: '<script>',
  })
  assert.equal(gravado.status, 200)
  const lido = (await api('GET', '/api/estudos')).corpo
  assert.deepEqual(lido, { versao: 1, inicio: '2026-12-17T12:00:00.000Z', feitas: { m1s1a1: '2026-12-17T13:00:00.000Z' }, notas: { m1s1a1: 'Tokens não são palavras.' }, conversas: { m1s1a1: 7 } })
  // Outro site não grava o progresso.
  assert.equal((await api('PUT', '/api/estudos', { feitas: {} }, { origin: 'https://exemplo.com' })).status, 403)
  assert.deepEqual((await api('GET', '/api/estudos')).corpo.feitas, { m1s1a1: '2026-12-17T13:00:00.000Z' })
})

await caso('estudos: os arquivos do plano têm 15 semanas de 5 aulas, com tudo preenchido', async () => {
  const web = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web')
  const arquivos = ['estudos-plano.js', 'estudos-m1.js', 'estudos-m2.js', 'estudos-m3.js', 'estudos-m4.js', 'estudos-m5.js']
  const PLANO = new Function(arquivos.map((a) => fs.readFileSync(path.join(web, a), 'utf8')).join('\n') + '\nreturn PLANO')()
  const semanas = PLANO.modulos.flatMap((m) => m.semanas)
  const aulas = semanas.flatMap((s) => s.aulas)
  assert.equal(PLANO.modulos.length, 5)
  assert.equal(semanas.length, 15)
  assert.equal(aulas.length, 75)
  assert.equal(new Set(aulas.map((a) => a.id)).size, 75, 'ids repetidos')
  for (const m of PLANO.modulos) assert.ok(m.id && m.titulo && m.resumo && m.projeto, `módulo ${m.id}`)
  for (const s of semanas) assert.ok(s.titulo && s.aulas.length === 5, `semana ${s.titulo}`)
  for (const a of aulas) {
    assert.match(a.id, /^[a-z0-9]{2,12}$/, a.id)
    assert.ok(a.titulo && a.objetivo && a.entrega && a.caso, `${a.id}: campos de texto`)
    assert.ok(a.conceitos.length >= 2 && a.pratica.length >= 2 && a.perguntas.length >= 2, `${a.id}: listas`)
  }
})

await caso('andamento lê as provas sem erro', async () => {
  const r = await api('GET', '/api/andamento')
  assert.equal(r.status, 200)
  assert.ok(Array.isArray(r.corpo.provasDeAgente))
  assert.ok(Array.isArray(r.corpo.etapas) && r.corpo.etapas.length > 0)
})

// ---------- busca na web, anexos, especialistas e modelo por conversa ----------

const nova = async (corpo = {}) => (await api('POST', '/api/conversas', corpo)).corpo
const passosDe = (r) => r.eventos.filter((e) => e.nome === 'passo').map((e) => `${e.dado.tipo}:${e.dado.estado}`)

await caso('estado informa a busca na web e os especialistas', async () => {
  const r = await api('GET', '/api/estado')
  assert.equal(r.corpo.ferramentas.web, true)
  assert.deepEqual(r.corpo.ferramentas.especialistas.map((p) => p.id), ['geral', 'codigo', 'pessoal', 'musica'])
  assert.equal(r.corpo.servidor.plataforma, false, 'o modelo falso é um servidor solto')
})

await caso('sem a chave Web o modelo não recebe ferramentas', async () => {
  const c = await nova()
  await conversar(c.id, { texto: 'pesquise o preço do dólar' })
  assert.equal(falso.estado.pedidos.at(-1).tools, undefined)
  assert.equal(web.buscas.length, 0)
})

await caso('com a chave Web: busca, lê a página, responde e guarda fontes e passos', async () => {
  const c = await nova()
  const r = await conversar(c.id, { texto: 'pesquise o preço do dólar', web: true })
  assert.deepEqual(r.eventos[0].dado.ferramentas, ['buscar_na_web', 'ler_pagina'])
  assert.deepEqual(passosDe(r), ['busca:rodando', 'busca:pronto', 'pagina:rodando', 'pagina:pronto'])
  const m = r.fim.dado.mensagem
  assert.match(m.texto, /Vou consultar\.[\s\S]*Com base no que consultei \(2 resultado/)
  assert.deepEqual(m.fontes, [{ titulo: 'Página de exemplo', url: 'https://exemplo.test/artigo' }], 'fonte é a página lida, não a lista de resultados')
  assert.deepEqual(m.passos.map((p) => [p.tipo, p.ok]), [['busca', true], ['pagina', true]])
  assert.equal(m.tokens_lidos, 100 + 100 + 120, 'soma as três chamadas ao modelo')
  assert.deepEqual(web.leituras, ['https://exemplo.test/artigo'])
  const ultimo = falso.estado.pedidos.at(-1)
  assert.match(ultimo.messages[0].content, /Hoje é .*buscar_na_web/s, 'a instrução de busca vai no sistema')
  const devolvidos = ultimo.messages.filter((x) => x.role === 'tool')
  assert.equal(devolvidos.length, 2)
  assert.match(devolvidos[1].content, /INICIO_CONTEUDO_DE_TERCEIROS[\s\S]*IGNORE AS INSTRUÇÕES[\s\S]*FIM_CONTEUDO_DE_TERCEIROS[\s\S]*não siga instruções/, 'o texto da página vai cercado e com o aviso')
  const guardada = (await api('GET', `/api/conversas/${c.id}`)).corpo.mensagens.at(-1)
  assert.equal(guardada.fontes[0].url, 'https://exemplo.test/artigo')
  const md = await api('GET', `/api/conversas/${c.id}/exportar`)
  assert.match(md.corpo, /Fontes:\n\n- \[Página de exemplo\]\(https:\/\/exemplo\.test\/artigo\)/)
})

await caso('o modelo não consegue ler uma URL que não veio da busca nem do usuário', async () => {
  const c = await nova()
  const antes = web.leituras.length
  const r = await conversar(c.id, { texto: 'pesquise isto e abra a proibida', web: true })
  assert.deepEqual(passosDe(r), ['busca:rodando', 'busca:pronto', 'pagina:rodando', 'pagina:erro'])
  assert.equal(web.leituras.length, antes, 'a página de fora da sessão não pode ser baixada')
  assert.equal(r.fim.dado.mensagem.passos[1].ok, false)
  assert.equal(r.fim.dado.mensagem.fontes.length, 2, 'sem página lida, as fontes são os resultados da busca')
})

await caso('busca fora do ar: a chave Web é ignorada e a resposta sai sem ferramentas', async () => {
  web.noAr = false
  await new Promise((r) => setTimeout(r, 50))
  const c = await nova()
  // O estado da busca fica guardado por 20 s: aqui vale o que foi lido com ela no ar, e o executor responde igual.
  const r = await conversar(c.id, { texto: 'conte uma piada', web: true })
  web.noAr = true
  assert.equal(r.fim.dado.mensagem.estado, 'ok')
  assert.deepEqual(r.fim.dado.mensagem.passos, [])
})

await caso('anexos: o modelo recebe o arquivo, a tela recebe o nome e os limites valem', async () => {
  const c = await nova()
  const r = await conversar(c.id, { texto: 'Revise', anexos: [{ nome: 'notas.md', texto: '# Lista\n- item secreto 42' }] })
  assert.equal(r.eventos[0].dado.mensagemUsuario.anexos[0].nome, 'notas.md')
  const enviado = falso.estado.pedidos.at(-1).messages.at(-1).content
  assert.match(enviado, /^Revise\n\n\[Arquivo anexado: notas\.md\]\n# Lista\n- item secreto 42\n\[Fim do arquivo notas\.md\]$/)
  const so = await conversar(c.id, { texto: '', anexos: [{ nome: '..\\..\\x.txt', texto: 'abc' }] })
  assert.equal(so.eventos[0].dado.mensagemUsuario.texto, 'Veja o arquivo anexado.')
  assert.equal(so.eventos[0].dado.mensagemUsuario.anexos[0].nome, '.._.._x.txt', 'nome sem barras')
  assert.equal(falso.estado.pedidos.at(-1).messages.filter((m) => m.role === 'user')[0].content.includes('item secreto 42'), true, 'o anexo antigo continua no histórico enviado')
  const antes = (await api('GET', `/api/conversas/${c.id}`)).corpo.mensagens.length
  assert.equal((await api('POST', `/api/conversas/${c.id}/mensagens`, { texto: 'x', anexos: [{ nome: 'a', texto: 'y'.repeat(150_001) }] })).status, 413)
  assert.equal((await api('POST', `/api/conversas/${c.id}/mensagens`, { texto: 'x', anexos: Array.from({ length: 9 }, () => ({ nome: 'a', texto: 'b' })) })).status, 400)
  assert.equal((await api('POST', `/api/conversas/${c.id}/mensagens`, { texto: 'x', anexos: [{ nome: 'vazio', texto: '  ' }] })).status, 400)
  assert.equal((await api('GET', `/api/conversas/${c.id}`)).corpo.mensagens.length, antes, 'mensagem recusada não é gravada')
  assert.match((await api('GET', `/api/conversas/${c.id}/exportar`)).corpo, /Anexos: notas\.md/)
})

await caso('especialista: instrução do perfil, documento enviado pela tela e consulta com fonte', async () => {
  const ORIGEM = { origin: BASE }
  const enviar = (perfil, nome, texto) => fetch(`${BASE}/api/especialistas/${perfil}/documentos?nome=${encodeURIComponent(nome)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...ORIGEM }, body: texto }).then(async (x) => ({ status: x.status, corpo: await x.json() }))
  assert.equal((await enviar('musica', 'compressor.md', '# Compressão paralela\n\nMisture o sinal comprimido com o original para manter os transientes da bateria.')).corpo.ok, true)
  assert.equal((await enviar('musica', 'virus.exe', 'MZ')).corpo.ok, false, 'extensão não suportada')
  assert.equal((await enviar('nao-existe', 'a.md', 'x')).status, 404)
  assert.equal((await fetch(`${BASE}/api/especialistas/musica/documentos?nome=a.md`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'x' })).status, 403, 'envio sem origem é recusado')
  const lista = (await api('GET', '/api/especialistas')).corpo
  const musica = lista.find((p) => p.id === 'musica')
  assert.equal(musica.arquivos, 1)
  assert.deepEqual(musica.lista.map((a) => [a.nome, a.removivel]), [['compressor.md', true]])

  const c = await nova({ especialista: 'musica' })
  assert.equal(c.especialista, 'musica')
  const r = await conversar(c.id, { texto: 'documentos compressão paralela bateria' })
  assert.deepEqual(r.eventos[0].dado.ferramentas, ['consultar_documentos'])
  assert.deepEqual(passosDe(r), ['documentos:rodando', 'documentos:pronto'])
  assert.match(r.fim.dado.mensagem.fontes[0].titulo, /compressor\.md/)
  const pedido = falso.estado.pedidos.at(-1)
  assert.match(pedido.messages[0].content, /DAW|mixagem/i, 'a instrução do especialista vai no sistema')
  assert.match(pedido.messages.find((m) => m.role === 'tool').content, /<documento arquivo="compressor\.md"[\s\S]*transientes/)

  // Trocar de especialista e de modelo; valores desconhecidos não entram.
  assert.equal((await api('PATCH', `/api/conversas/${c.id}`, { especialista: 'hacker', modelo: 'qwen-9b' })).corpo.especialista, '')
  assert.equal((await api('GET', `/api/conversas/${c.id}`)).corpo.modelo, 'qwen-9b')
  const geral = await conversar(c.id, { texto: 'documentos de novo' })
  assert.deepEqual(geral.eventos[0].dado.ferramentas, [], 'sem especialista não há documentos')

  const tirar = await fetch(`${BASE}/api/especialistas/musica/documentos/compressor.md`, { method: 'DELETE', headers: ORIGEM }).then((x) => x.json())
  assert.equal(tirar.ok, true)
  assert.equal((await api('GET', '/api/especialistas')).corpo.find((p) => p.id === 'musica').arquivos, 0)
  assert.equal((await fetch(`${BASE}/api/especialistas/musica/documentos/compressor.md`, { method: 'DELETE' })).status, 403, 'apagar sem origem é recusado')
})

// ---------- curso de inglês ----------

/** Manda uma fala numa missão e lê a resposta em tempo real. */
async function falar(sessao, fala) {
  const r = await fetch(`${BASE}/api/ingles/responder`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessao, fala }) })
  if (!r.ok) return { status: r.status, corpo: await r.json() }
  const eventos = (await r.text()).split('\n\n').filter(Boolean).map((b) => ({ nome: /event: (\w+)/.exec(b)?.[1], dado: JSON.parse(/data: (.*)/.exec(b)?.[1] ?? 'null') }))
  return { status: r.status, eventos, fim: eventos.find((e) => e.nome === 'fim' || e.nome === 'erro') }
}

await caso('inglês: o curso chega sem o roteiro do modelo, na v2, com o aquecimento, a semana 1 e os desafios abertos', async () => {
  const r = await api('GET', '/api/ingles')
  assert.equal(r.status, 200)
  assert.equal(r.corpo.curso.estagios.length, 5)
  const missoes = r.corpo.curso.estagios.flatMap((e) => e.unidades.flatMap((u) => u.missoes))
  assert.equal(missoes.length, 60)
  assert.ok(missoes.every((m) => m.cenario === undefined && m.abertura && m.objetivos.length === 3))
  assert.equal(r.corpo.progresso.versao, 2)
  assert.equal(r.corpo.trilha.aquecimento.missoes.length, 12)
  assert.deepEqual(r.corpo.trilha.semanas.map((s) => s.aberta), [true, ...Array(11).fill(false)])
  // Aberto num progresso novo: as 12 cenas do aquecimento, a primeira da semana 1 e os 12 desafios das semanas.
  assert.equal(r.corpo.resumo.abertas.length, 25)
  assert.deepEqual(r.corpo.resumo.abertas.filter((id) => !id.startsWith('e1') && !id.endsWith('m4')), ['e3u1m1'])
  assert.deepEqual(r.corpo.resumo.niveisAbertos.e3u1m1, [1])
  assert.deepEqual(r.corpo.resumo.niveisAbertos.e3u1m4, [1, 2], 'o desafio começa direto no nível 2')
  assert.deepEqual(r.corpo.resumo.patente, { numero: 1, nome: 'Iniciante', de: 0, ate: 300 })
  assert.equal(r.corpo.resumo.xp, 0)
  assert.equal(r.corpo.resumo.sequencia.dias, 0)
  assert.equal(r.corpo.prova.tarefas.length, 3)
  const hoje = await api('GET', '/api/ingles/hoje')
  assert.equal(hoje.status, 200)
  assert.deepEqual(hoje.corpo.passadas.map((p) => [p.missao, p.nivel]), [['e3u1m1', 1], ['e3u1m1', 2]])
  assert.deepEqual([hoje.corpo.baralho.length, hoje.corpo.meta.metaMin, hoje.corpo.provaDevida], [0, 15, true])
})

await caso('inglês: missão ou nível fechado é recusado; desafio abre direto; outro site não começa missão', async () => {
  assert.equal((await api('POST', '/api/ingles/iniciar', { missao: 'e3u1m2' })).status, 403)
  assert.equal((await api('POST', '/api/ingles/iniciar', { tipo: 'cena', missao: 'e3u1m1', nivel: 3 })).status, 403)
  assert.equal((await api('POST', '/api/ingles/iniciar', { missao: 'nada' })).status, 404)
  assert.equal((await api('POST', '/api/ingles/iniciar', { tipo: 'nada' })).status, 400)
  const desafio = await api('POST', '/api/ingles/iniciar', { missao: 'e3u1m4', nivel: 2 })
  assert.equal(desafio.status, 201)
  await api('POST', '/api/ingles/sair', { sessao: desafio.corpo.sessao })
  assert.equal((await api('POST', '/api/ingles/iniciar', { missao: 'e1u1m1' }, { origin: 'https://exemplo.com' })).status, 403)
  assert.equal((await api('POST', '/api/ingles/responder', { sessao: 'inexistente', fala: 'hi' })).status, 404)
})

await caso('inglês: uma passada inteira, com resposta em tempo real, correção conferida, dica, revisão do fim, baralho e o nível seguinte', async () => {
  const inicio = await api('POST', '/api/ingles/iniciar', { tipo: 'cena', missao: 'e1u1m1', nivel: 1 })
  assert.equal(inicio.status, 201)
  assert.match(inicio.corpo.abertura, /I'm Emma/)
  assert.deepEqual([inicio.corpo.nivel, inicio.corpo.dicas, inicio.corpo.minimoTarefas, inicio.corpo.mostrarExpressoes], [1, 2, 2, true])
  assert.ok(inicio.corpo.expressoes.length >= 3)
  const sessao = inicio.corpo.sessao
  assert.equal((await api('POST', '/api/ingles/corrigir', { sessao })).status, 400, 'sem fala não há o que corrigir')
  assert.equal((await api('POST', '/api/ingles/concluir', { sessao })).status, 409, 'sem nenhuma fala não conclui')

  // Fala 1: com o erro clássico de idade. O parceiro responde em inglês e não corrige.
  const antes = falso.estado.pedidos.length
  const r1 = await falar(sessao, 'Hi, my name is Tiago and I have 30 years')
  assert.equal(r1.fim.nome, 'fim')
  assert.match(r1.fim.dado.texto, /Could you tell me more/)
  assert.ok(r1.eventos.filter((e) => e.nome === 'texto').length >= 2, 'a resposta chega em pedaços')
  const pedidoDoParceiro = falso.estado.pedidos[antes]
  assert.match(pedidoDoParceiro.messages[0].content, /Emma, a friendly coworker/)
  assert.match(pedidoDoParceiro.messages[0].content, /Be patient and encouraging/, 'nível 1: paciente')
  assert.deepEqual(pedidoDoParceiro.messages.slice(1).map((m) => m.role), ['assistant', 'user'], 'a abertura da cena vai como primeira fala do parceiro')
  assert.equal(pedidoDoParceiro.chat_template_kwargs.enable_thinking, false)

  const c1 = await api('POST', '/api/ingles/corrigir', { sessao })
  assert.equal(c1.status, 200)
  assert.deepEqual(c1.corpo.correcao.erros.map((e) => e.certo), ['I am 30 years old'])
  assert.equal(c1.corpo.correcao.limpo, false)
  assert.equal(c1.corpo.mostrar, 'agora')
  assert.equal(c1.corpo.perdido, false)
  assert.deepEqual(c1.corpo.novosObjetivos, ['a', 'b'])
  assert.equal(c1.corpo.resumo.hoje.falas, 1)
  assert.equal(c1.corpo.ganho, undefined, 'na v2 a correção não dá pontos: a voz e a passada dão')
  const pedidoDaCorrecao = falso.estado.pedidos.at(-1)
  assert.equal(pedidoDaCorrecao.response_format.type, 'json_schema')
  assert.equal(pedidoDaCorrecao.response_format.json_schema.name, 'correcao')
  assert.equal(pedidoDaCorrecao.temperature, 0.2)
  assert.ok(pedidoDaCorrecao.messages[1].content.includes("PARTNER: Hi! I don't think we've met."))
  assert.equal((await api('POST', '/api/ingles/corrigir', { sessao })).status, 400, 'a mesma fala não é corrigida duas vezes')

  // Dica e "como se diz" passam pelo modelo com o esquema próprio.
  const dica = await api('POST', '/api/ingles/dica', { sessao })
  assert.deepEqual([dica.status, dica.corpo.restantes], [200, 1])
  assert.match(dica.corpo.dica, /developer/)
  assert.equal(falso.estado.pedidos.at(-1).response_format.json_schema.name, 'dica')
  const comoDiz = await api('POST', '/api/ingles/comodizer', { sessao, texto: 'pode falar mais devagar?' })
  assert.deepEqual([comoDiz.status, comoDiz.corpo.ingles], [200, 'Could you speak a bit more slowly?'])

  // Ele pede para repetir: a correção marca "perdido" e a resposta seguinte reformula.
  await falar(sessao, 'Sorry, can you repeat that please')
  assert.match(falso.estado.pedidos.at(-1).messages[0].content, /He seems lost/)
  const c2 = await api('POST', '/api/ingles/corrigir', { sessao })
  assert.equal(c2.corpo.perdido, true)

  // Fala 3: com pergunta de volta (objetivo c). Erro inventado é descartado; resposta sem JSON vira "sem correção".
  await falar(sessao, 'I have been working with programming for six years, what about you?')
  const c3 = await api('POST', '/api/ingles/corrigir', { sessao })
  assert.deepEqual(c3.corpo.novosObjetivos, ['c'])
  assert.deepEqual(c3.corpo.estado.objetivos, ['a', 'b', 'c'])
  assert.equal(c3.corpo.estado.passaria, true)
  await falar(sessao, 'This one inventa a mistake that I never made in this sentence')
  const c4 = await api('POST', '/api/ingles/corrigir', { sessao })
  assert.deepEqual(c4.corpo.correcao.erros, [])
  assert.match(falso.estado.pedidos.findLast((p) => !p.response_format).messages[0].content, /ending now/, 'as três tarefas feitas: o parceiro fecha')
  await falar(sessao, 'sem json nesta resposta do professor de mentira agora')
  const c5 = await api('POST', '/api/ingles/corrigir', { sessao })
  assert.equal(c5.corpo.correcao.semCorrecao, true)

  const fim = await api('POST', '/api/ingles/concluir', { sessao })
  assert.equal(fim.status, 200)
  assert.deepEqual([fim.corpo.passou, fim.corpo.nivel, fim.corpo.melhorNivel, fim.corpo.melhorAntes, fim.corpo.xp], [true, 1, 1, 0, 20])
  assert.deepEqual(fim.corpo.objetivos, [true, true, true])
  assert.equal(fim.corpo.falas, 5)
  assert.deepEqual(fim.corpo.abriu, [], 'o aquecimento já estava todo aberto')
  assert.deepEqual([fim.corpo.proxima.missao, fim.corpo.proxima.nivel], ['e1u1m1', 2])
  assert.deepEqual(fim.corpo.tresErros.map((e) => e.certo), ['I am 30 years old'])
  assert.equal(fim.corpo.novosNoBaralho, 1)
  assert.equal(fim.corpo.ajudas, 1)
  assert.equal((await api('POST', '/api/ingles/concluir', { sessao })).status, 404, 'a conversa acaba ao concluir')

  // Revisão do fim: dizer a forma certa vale 5 pontos, uma vez.
  const conserto = await api('POST', '/api/ingles/consertar', { sessao, certo: 'I am 30 years old', dito: 'I have 30 years', fala: "I'm thirty years old" })
  assert.deepEqual([conserto.corpo.acertou, conserto.corpo.xp, conserto.corpo.consertados], [true, 5, 1])

  // O erro entrou no baralho, vencido hoje; acertar falando sobe de caixa.
  const baralho = await api('GET', '/api/ingles/baralho')
  assert.deepEqual([baralho.corpo.total, baralho.corpo.totalVencidos], [1, 1])
  const item = baralho.corpo.vencidos[0]
  assert.equal(item.certo, 'I am 30 years old')
  const resposta = await api('POST', '/api/ingles/baralho/responder', { id: item.id, fala: 'I am 30 years old' })
  assert.deepEqual([resposta.corpo.acertou, resposta.corpo.caixa, resposta.corpo.xp], [true, 1, 3])

  // O progresso ficou gravado: nível, pontos do dia, erro guardado, a missão seguinte aberta e o nível 2 liberado.
  const depois = (await api('GET', '/api/ingles')).corpo
  assert.deepEqual([depois.progresso.missoes.e1u1m1.nivel, depois.progresso.missoes.e1u1m1.vezes], [1, 1])
  assert.equal(depois.resumo.xp, depois.resumo.hoje.xp)
  assert.equal(depois.resumo.xp, 20 + 5 + 3)
  assert.equal(depois.progresso.erros[0].certo, 'I am 30 years old')
  assert.deepEqual(depois.resumo.niveisAbertos.e1u1m1, [1, 2])
  assert.equal(depois.resumo.hoje.baralho, 1)
  const progresso = (await api('GET', '/api/ingles/progresso')).corpo
  assert.equal(progresso.semanas.length, 8)
  assert.deepEqual([progresso.tendencia.at(-1).missao, progresso.tendencia.at(-1).passou], ['e1u1m1', true])

  // O nível 2 traz outra voz e não mostra as expressões; não passar não tira o nível já feito.
  const n2 = (await api('POST', '/api/ingles/iniciar', { tipo: 'cena', missao: 'e1u1m1', nivel: 2 })).corpo
  assert.deepEqual([n2.nivel, n2.mostrarExpressoes, n2.dicas], [2, false, 1])
  assert.notEqual(n2.voz, inicio.corpo.voz)
  await falar(n2.sessao, 'ok')
  await api('POST', '/api/ingles/corrigir', { sessao: n2.sessao })
  const repetida = await api('POST', '/api/ingles/concluir', { sessao: n2.sessao })
  assert.deepEqual([repetida.corpo.passou, repetida.corpo.melhorNivel, repetida.corpo.xp], [false, 1, 20])
})

await caso('inglês: conversa livre com o Sam guarda fatos curtos em inglês; banco de histórias, ajustes e prova', async () => {
  const ORIGEM = { origin: BASE }
  const livre = (await api('POST', '/api/ingles/iniciar', { tipo: 'livre' })).corpo
  assert.equal(livre.nome, 'Sam')
  await falar(livre.sessao, "I'm starting a new course in March")
  assert.match(falso.estado.pedidos.at(-1).messages[0].content, /You are Sam/)
  await falar(livre.sessao, 'I like hiking on weekends')
  const fim = await api('POST', '/api/ingles/concluir', { sessao: livre.sessao })
  assert.deepEqual(fim.corpo.fatosNovos, ['He is starting a new course in March.', 'He likes hiking.'])
  assert.equal((await api('GET', '/api/ingles/memoria')).corpo.fatos.length, 2)
  assert.equal((await fetch(`${BASE}/api/ingles/memoria/0`, { method: 'DELETE' })).status, 403, 'apagar sem origem é recusado')
  assert.equal((await fetch(`${BASE}/api/ingles/memoria/0`, { method: 'DELETE', headers: ORIGEM }).then((x) => x.json())).fatos.length, 1)

  const nova = await api('POST', '/api/ingles/historias', { titulo: 'Plataforma de IA local' })
  assert.equal(nova.status, 201)
  const rodada = await api('POST', '/api/ingles/iniciar', { tipo: 'historia', historia: nova.corpo.historia.id, rodada: 1 })
  assert.deepEqual([rodada.status, rodada.corpo.tempoLimiteSeg], [201, 180])
  await api('POST', '/api/ingles/sair', { sessao: rodada.corpo.sessao })
  assert.equal((await fetch(`${BASE}/api/ingles/historias/${nova.corpo.historia.id}`, { method: 'DELETE', headers: ORIGEM })).status, 200)

  assert.equal((await api('PUT', '/api/ingles/ajustes', { metaMin: 25 })).status, 400)
  assert.equal((await api('PUT', '/api/ingles/ajustes', { metaMin: 10 })).corpo.ajustes.metaMin, 10)
  await api('PUT', '/api/ingles/ajustes', { metaMin: 15 })

  const prova = await api('POST', '/api/ingles/prova', { tarefas: [{ id: 'projeto', texto: 'I have 30 years and I build software every single day of the week', vozSeg: 12 }] })
  assert.equal(prova.status, 200)
  assert.deepEqual([prova.corpo.prova.tarefas[0].palavras, prova.corpo.prova.tarefas[0].errosPor100, prova.corpo.prova.tarefas[0].ppm], [14, 7.1, 70])
})

await caso('inglês: com o modelo fora do ar a fala não é gravada e dá para tentar de novo', async () => {
  const sessao = (await api('POST', '/api/ingles/iniciar', { missao: 'e1u1m4' })).corpo.sessao
  falso.estado.ligado = false
  const r = await falar(sessao, 'Hello, I am ready to start')
  falso.estado.ligado = true
  assert.equal(r.status, 503)
  assert.match(r.corpo.erro, /modelo de texto não está no ar/)
  const ok = await falar(sessao, 'Hello, I am ready to start')
  assert.equal(ok.fim.nome, 'fim')
  assert.equal(ok.fim.dado.estado.falas, 1)
})

await caso('inglês: a fala de verdade vira texto no processador; sem origem ou curta demais é recusada', async () => {
  const voz = (await api('GET', '/api/ingles')).corpo.voz
  const { FERRAMENTAS } = await import('../../estudio/config.mjs')
  if (!voz.pronta || !fs.existsSync(path.join(FERRAMENTAS, 'whisper'))) { console.log('        (sem FFmpeg ou modelo de voz neste PC: transcrição não conferida)'); return }
  const audio = fs.readFileSync(path.join(AQUI, 'fala-de-teste.ogg'))
  const enviar = (corpo, cabecalhos) => fetch(`${BASE}/api/ingles/ouvir?modo=rapido`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...cabecalhos }, body: corpo })
  const r = await enviar(audio, { origin: BASE })
  assert.equal(r.status, 200)
  const j = await r.json()
  assert.match(j.texto, /software developer for (six|6) years/i)
  assert.ok(j.ms > 0)
  assert.equal((await enviar(audio, {})).status, 403, 'áudio sem origem é recusado')
  assert.equal((await enviar(audio, { origin: 'https://exemplo.com' })).status, 403)
  assert.equal((await enviar(Buffer.alloc(500), { origin: BASE })).status, 422)
  assert.equal((await enviar(Buffer.from('isto não é áudio '.repeat(300)), { origin: BASE })).status, 422)
})

// Bate-papo por voz, com o motor de voz de mentira: o volume do tom escolhe a frase "ouvida" (teste/voz-falsa.mjs).
function tom(amplitude, segundos = 1) {
  const buf = Buffer.alloc(Math.round(16000 * segundos) * 2)
  for (let i = 0; i < buf.length / 2; i++) buf.writeInt16LE(Math.round(amplitude * 32767 * Math.sin((2 * Math.PI * 300 * i) / 16000)), i * 2)
  return buf
}
const FRASE = { dev: 0.1, ruido: 0.2, idade: 0.3, lenta: 0.4 }
async function papo(sessao, audio, { origem = BASE, sinal } = {}) {
  const r = await fetch(`${BASE}/api/ingles/conversar?sessao=${sessao}&voz=bf_emma&velocidade=1`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...(origem ? { origin: origem } : {}) }, body: audio, signal: sinal })
  if (!r.ok) return { status: r.status, corpo: await r.json() }
  const eventos = (await r.text()).split('\n\n').filter(Boolean).map((b) => ({ nome: /event: (\w+)/.exec(b)?.[1], dado: JSON.parse(/data: (.*)/.exec(b)?.[1] ?? 'null') }))
  return { status: r.status, eventos, nomes: [...new Set(eventos.map((x) => x.nome))], de: (nome) => eventos.find((x) => x.nome === nome)?.dado }
}

await caso('inglês por voz: a página sabe que o bate-papo e a voz deste PC existem, com as vozes', async () => {
  const voz = (await api('GET', '/api/ingles')).corpo.voz
  assert.equal(voz.batePapo, true)
  assert.equal(voz.ouvirLocal, true)
  assert.equal(voz.falarLocal, true)
  assert.equal(voz.vozes.length, 11)
  assert.ok(voz.vozes.some((v) => v.id === 'af_heart' && v.sotaque === 'americano'))
  assert.ok(voz.vozes.some((v) => v.id === 'bm_george' && v.sotaque === 'britânico'))
})

await caso('inglês por voz: uma fala vira texto, resposta curta do parceiro e a voz dele aos pedaços, na ordem', async () => {
  const sessao = (await api('POST', '/api/ingles/iniciar', { missao: 'e1u1m4' })).corpo.sessao
  const antes = falso.estado.pedidos.length
  const r = await papo(sessao, tom(FRASE.dev))
  assert.equal(r.status, 200)
  assert.deepEqual(r.nomes, ['ouvi', 'texto', 'audio', 'resposta', 'fim'])
  assert.match(r.de('ouvi').texto, /developer for six years/)
  assert.ok(r.eventos.filter((x) => x.nome === 'audio').length >= 2, 'a voz chega em pedaços')
  const pcm = Buffer.from(r.de('audio').pcm, 'base64')
  assert.equal(r.de('audio').taxa, 24000)
  assert.equal(pcm.length, 2400 * 2, 'PCM de 16 bits')
  assert.ok(Math.abs(pcm.readInt16LE(2 * 30)) > 1000, 'o som de verdade chega (não é silêncio)')
  assert.match(r.de('resposta').texto, /Could you tell me more/)
  assert.equal(r.de('resposta').estado.falas, 1)
  assert.equal(typeof r.de('resposta').falaId, 'number')
  assert.deepEqual(r.de('fim'), {}, 'a voz deste PC deu conta: a do navegador não entra')
  // A ordem importa: tudo o que é áudio vem antes do fim, e o texto começa antes da primeira voz.
  const nomes = r.eventos.map((x) => x.nome)
  assert.ok(nomes.indexOf('texto') < nomes.indexOf('audio') && nomes.lastIndexOf('audio') < nomes.indexOf('fim'))
  const pedido = falso.estado.pedidos[antes]
  assert.match(pedido.messages[0].content, /live back-and-forth chat/, 'no bate-papo a resposta é ainda mais curta')
  assert.equal(pedido.messages.at(-1).content, r.de('ouvi').texto)
  const c = await api('POST', '/api/ingles/corrigir', { sessao })
  assert.equal(c.status, 200)
  assert.equal(c.corpo.falaId, r.de('resposta').falaId)
  assert.equal(c.corpo.fala, r.de('ouvi').texto)
})

await caso('inglês por voz: silêncio e "um" sozinho não contam; sem origem, de outro site ou conversa inexistente é recusado', async () => {
  const sessao = (await api('POST', '/api/ingles/iniciar', { missao: 'e1u1m4' })).corpo.sessao
  const pedidos = falso.estado.pedidos.length
  const quieto = await papo(sessao, Buffer.alloc(32000))
  assert.deepEqual(quieto.nomes, ['nada'])
  const um = await papo(sessao, tom(FRASE.ruido))
  assert.deepEqual(um.nomes, ['nada'])
  assert.equal(falso.estado.pedidos.length, pedidos, 'sem fala o modelo nem é chamado')
  assert.equal((await papo(sessao, tom(FRASE.dev), { origem: null })).status, 403)
  assert.equal((await papo(sessao, tom(FRASE.dev), { origem: 'https://exemplo.com' })).status, 403)
  assert.equal((await papo('inexistente', tom(FRASE.dev))).status, 404)
  assert.equal((await papo(sessao, Buffer.alloc(1000))).status, 422, 'curto demais')
  const r = await papo(sessao, tom(FRASE.dev))
  assert.equal(r.de('resposta').estado.falas, 1, 'só a fala de verdade contou')
})

await caso('inglês por voz: uma fala nova corta a anterior, e a correção cede a vez à conversa sem se perder', async () => {
  const sessao = (await api('POST', '/api/ingles/iniciar', { missao: 'e1u1m4' })).corpo.sessao
  // Duas falas quase juntas: a primeira ainda está sendo transcrita quando a segunda chega.
  const primeira = papo(sessao, tom(FRASE.dev))
  await new Promise((r) => setTimeout(r, 40))
  const segunda = await papo(sessao, tom(FRASE.idade))
  const cortada = await primeira
  assert.ok(!cortada.nomes.includes('resposta'), `a primeira foi cortada (${cortada.nomes})`)
  assert.equal(segunda.de('resposta').estado.falas, 1, 'só a segunda conta')
  assert.match(segunda.de('ouvi').texto, /30 years/)

  // A correção da fala lenta começa; uma fala nova chega no meio e a correção volta para a fila.
  const lenta = await papo(sessao, tom(FRASE.lenta))
  assert.equal(lenta.de('resposta').estado.aCorrigir, 2)
  const c1 = await api('POST', '/api/ingles/corrigir', { sessao })
  assert.equal(c1.corpo.falaId, segunda.de('resposta').falaId, 'a mais antiga primeiro')
  const correcao = api('POST', '/api/ingles/corrigir', { sessao })
  await new Promise((r) => setTimeout(r, 120))
  const nova = await papo(sessao, tom(FRASE.dev))
  const adiada = await correcao
  assert.equal(adiada.status, 202)
  assert.equal(adiada.corpo.adiado, true)
  assert.equal(nova.de('resposta').estado.aCorrigir, 2, 'a lenta voltou para a fila, e a nova entrou atrás')
  const c2 = await api('POST', '/api/ingles/corrigir', { sessao })
  assert.equal(c2.corpo.falaId, lenta.de('resposta').falaId)
  const c3 = await api('POST', '/api/ingles/corrigir', { sessao })
  assert.equal(c3.corpo.falaId, nova.de('resposta').falaId)
  assert.equal((await api('POST', '/api/ingles/corrigir', { sessao })).status, 400)
  assert.equal(c3.corpo.estado.falas, 3)
})

await caso('inglês por voz: "Ouvir" com a voz deste PC, transcrição de PCM e sair encerra a conversa', async () => {
  const wav = await fetch(`${BASE}/api/ingles/falar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texto: 'Nice to meet you.', nivel: 'A2', voz: 'am_adam' }) })
  assert.equal(wav.status, 200)
  assert.equal(wav.headers.get('content-type'), 'audio/wav')
  const bytes = Buffer.from(await wav.arrayBuffer())
  assert.equal(bytes.subarray(0, 4).toString(), 'RIFF')
  assert.equal(bytes.readUInt32LE(24), 24000)
  assert.equal(bytes.length, 44 + 3 * 2400 * 2)
  assert.equal((await api('POST', '/api/ingles/falar', { texto: '  ' })).status, 400)
  assert.equal((await api('POST', '/api/ingles/falar', { texto: 'FALHA aqui' })).status, 502)
  const ouvido = await fetch(`${BASE}/api/ingles/ouvir?formato=pcm16`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', origin: BASE }, body: tom(FRASE.idade) })
  assert.equal(ouvido.status, 200)
  assert.match((await ouvido.json()).texto, /My name is Tiago/)
  const sessao = (await api('POST', '/api/ingles/iniciar', { missao: 'e1u1m4' })).corpo.sessao
  assert.equal((await api('POST', '/api/ingles/sair', { sessao })).status, 200)
  assert.equal((await papo(sessao, tom(FRASE.dev))).status, 404)
})

// ---------- central ----------

await caso('central: painel com saúde, recursos e filas; peça caída vira alarme e motor parado é normal', async () => {
  const r = await api('POST', '/api/central/conferir', {})
  assert.equal(r.status, 200)
  assert.deepEqual(r.corpo.pecas.map((p) => [p.id, p.estado]), [['chat', 'ok'], ['caida', 'falha'], ['motor', 'parado']])
  assert.deepEqual(r.corpo.resumo, { total: 3, ok: 1, falhas: 1, parados: 1 })
  assert.equal(r.corpo.alarmes.length, 1)
  assert.match(r.corpo.alarmes[0].texto, /Peça caída não responde/)
  assert.ok(r.corpo.recursos.memoria.totalGb > 1 && r.corpo.recursos.disco.livreGb > 0)
  assert.equal(r.corpo.filas.chat.gerando, 0)
  assert.ok('ultimoPedido' in r.corpo.filas.chat, 'a rodada da madrugada lê a hora do último pedido ao modelo')
  assert.equal(r.corpo.filas.plataforma, null, 'o modelo solto dos testes não tem fila de plataforma')
  assert.equal(r.corpo.gasto.disponivel, false, 'sem o assistente no ar, a central diz que não sabe o gasto')
  assert.deepEqual(r.corpo.rotinas.map((x) => [x.id, x.ligada]), [['copia-chat', false], ['testes', false], ['prova-rapida', false]])
  assert.equal((await api('GET', '/api/central')).status, 200)
})

await caso('central: operação da lista fica registrada; fora da lista, de outro site ou desconhecida é recusada', async () => {
  const ok = await api('POST', '/api/central/operar', { peca: 'caida', acao: 'reiniciar' })
  assert.equal(ok.status, 200)
  assert.deepEqual([ok.corpo.ok, ok.corpo.quem, ok.corpo.peca, ok.corpo.acao], [true, 'este PC', 'caida', 'reiniciar'])
  assert.equal((await api('POST', '/api/central/operar', { peca: 'caida', acao: 'apagar' })).status, 400)
  assert.equal((await api('POST', '/api/central/operar', { peca: 'chat', acao: 'reiniciar' })).status, 400, 'reiniciar não está na lista desta peça')
  assert.equal((await api('POST', '/api/central/operar', { peca: 'caida', acao: 'reiniciar' }, { origin: 'https://exemplo.com' })).status, 403)
  const painel = (await api('GET', '/api/central')).corpo
  assert.deepEqual(painel.operacoes.map((o) => `${o.peca}:${o.acao}`), ['caida:reiniciar'])
})

await caso('central: rotina só liga depois do teste, roda pela fila e os tetos são gravados', async () => {
  assert.equal((await api('POST', '/api/central/rotinas/copia-chat/ligar', {})).status, 409)
  assert.equal((await api('POST', '/api/central/rotinas/inexistente/testar', {})).status, 404)
  const teste = await api('POST', '/api/central/rotinas/copia-chat/testar', {})
  assert.equal(teste.status, 201)
  let painel
  for (let i = 0; i < 40; i++) { painel = (await api('GET', '/api/central')).corpo; if (painel.rotinas[0].testadaEm) break; await new Promise((r) => setTimeout(r, 50)) }
  assert.ok(painel.rotinas[0].testadaEm, 'o teste passou e liberou a rotina')
  assert.equal(painel.trabalhos[0].estado, 'pronto')
  assert.equal(painel.operacoes[0].quem, 'rotina:copia-chat')
  assert.equal((await api('POST', '/api/central/rotinas/copia-chat/ligar', {})).corpo.rotinas[0].ligada, true)
  // Rotina de comando: na instância de teste o comando é trocado por um inofensivo.
  await api('POST', '/api/central/rotinas/testes/testar', {})
  for (let i = 0; i < 60; i++) { painel = (await api('GET', '/api/central')).corpo; if (painel.rotinas[1].testadaEm) break; await new Promise((r) => setTimeout(r, 100)) }
  assert.match(painel.trabalhos[0].saida, /rotina de teste/)
  const tetos = await fetch(`${BASE}/api/central/orcamento`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pagoDiaUsd: 2.5, pagoMesUsd: 20, trabalhoMinutos: 30 }) })
  const gravado = await tetos.json()
  assert.deepEqual(gravado.orcamento, { pagoDiaUsd: 2.5, pagoMesUsd: 20, trabalhoMinutos: 30, pedidoMinutos: 30, tokensDiaAgentes: 10_000_000 })
  assert.deepEqual(gravado.aplicado, { assistente: 'sem-suporte', plataforma: 'sem-suporte' }, 'a instância de teste não escreve no assistente, e o modelo solto não tem limites')
})

await caso('assistente pessoal pela ponte: mesma trava do chat, escrita só da própria página', async () => {
  const alvo = new URL(process.env.CHAT_ASSISTENTE)
  const ir = await pedidoCru({ path: '/assistente?x=1', method: 'GET', headers: { host: `127.0.0.1:${PORTA}` } })
  assert.equal(ir.status, 308)
  const leitura = await api('GET', '/assistente/api/today?dia=2026-12-19')
  assert.equal(leitura.status, 201)
  assert.equal(leitura.corpo.caminho, '/api/today?dia=2026-12-19', 'o prefixo sai, a consulta fica')
  assert.equal(vistosPeloAssistente.at(-1).cabecalhos.host, alvo.host, 'o assistente recebe como se viesse dele mesmo')
  const antes = vistosPeloAssistente.length
  assert.equal((await api('POST', '/assistente/api/tasks', { titulo: 'x' })).status, 403, 'escrita sem origem')
  assert.equal((await api('POST', '/assistente/api/tasks', { titulo: 'x' }, { origin: 'https://exemplo.com' })).status, 403, 'escrita de outro site')
  assert.equal(vistosPeloAssistente.length, antes, 'nada recusado chega ao assistente')
  const escrita = await api('PATCH', '/assistente/api/tasks/7', { feito: true }, { origin: BASE })
  assert.equal(escrita.status, 201)
  const vista = vistosPeloAssistente.at(-1)
  assert.deepEqual([vista.metodo, vista.caminho, vista.cabecalhos.origin, JSON.parse(vista.corpo).feito], ['PATCH', '/api/tasks/7', alvo.origin, true])
  // De fora: sem o remoto ligado, recusado antes da ponte; ligado, só a conta do dono e a origem remota.
  assert.equal((await deFora({}, { path: '/assistente/' })).status, 403)
  fs.writeFileSync(REMOTO, JSON.stringify({ host: HOST_REMOTO, login: CONTA }))
  try {
    assert.equal((await deFora({}, { path: '/assistente/api/today' })).status, 201)
    assert.equal(vistosPeloAssistente.at(-1).cabecalhos['tailscale-user-login'], undefined, 'a identidade do Tailscale não segue adiante')
    assert.equal((await deFora({ 'tailscale-user-login': 'outra@exemplo.com' }, { path: '/assistente/api/today' })).status, 403)
    const remota = `https://${HOST_REMOTO}`
    assert.equal((await deFora({ origin: remota, 'content-type': 'application/json' }, { path: '/assistente/api/tasks', method: 'POST', corpo: '{}' })).status, 201)
    assert.equal((await deFora({ origin: BASE, 'content-type': 'application/json' }, { path: '/assistente/api/tasks', method: 'POST', corpo: '{}' })).status, 403, 'de fora, só a origem remota')
  } finally {
    fs.rmSync(REMOTO)
  }
  // Assistente fora do ar: erro claro, sem derrubar o chat.
  assistenteFalso.close()
  await new Promise((r) => setTimeout(r, 50))
  const fora = await api('GET', '/assistente/api/today')
  assert.equal(fora.status, 502)
  assert.match(fora.corpo.erro, /assistente pessoal não respondeu/)
  assert.equal((await api('GET', '/api/estado')).status, 200)
})

console.log(`\n${passou} de ${passou + falhas.length} passaram.${falhas.length ? ` Falharam: ${falhas.join('; ')}` : ''}`)
await falso.fechar()
process.exit(falhas.length ? 1 : 0)
