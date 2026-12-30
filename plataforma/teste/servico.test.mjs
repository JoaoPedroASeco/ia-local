// Testes do serviço com um llama-server falso (sem placa, sem modelo). node --test teste/
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { criarServico, argumentosModelo } from '../servico.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const FALSO = path.join(AQUI, 'falso-roteador.mjs')
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

let portaLivre = 18600 + Math.floor(Math.random() * 300)
const novaPorta = () => (portaLivre += 10)

function montar({ jogo = { valor: null }, chaveArquivo = null, dormirSegundos = 60, dormirLeveSegundos = 300, cargaMs = 0, ollama = null, esperaMaxSegundos = 20, minutoMs, dir: pasta } = {}) {
  const dir = pasta ?? fs.mkdtempSync(path.join(os.tmpdir(), 'plataforma-teste-'))
  const registro = path.join(dir, 'registro.jsonl')
  const porta = novaPorta()
  const cfg = {
    estado: dir, porta, portaRoteador: porta + 1, modeloPadrao: 'qwen-35b',
    jogos: { intervaloSegundos: 0.2 }, seguranca: { chaveArquivo }, ocioso: { dormirSegundos, dormirLeveSegundos },
  }
  const s = criarServico({
    cfg, estadoDir: dir,
    catalogo: [{ id: 'qwen-35b', apelidos: ['qwen-local-35b'] }, { id: 'qwen-9b' }],
    comandoModelo: ({ modelo, porta: p, chave }) => [process.execPath, [FALSO, '--port', String(p), '--api-key', chave, '--alias', modelo.id, '--registro', registro, '--carga-ms', String(cargaMs)]],
    prepararConfigs: () => ({}),
    limparOrfaos: () => [],
    ollama: ollama ?? undefined,
    esperaMaxSegundos,
    minutoMs,
    jogoAberto: async () => jogo.valor,
    intervaloSaudeMs: 150,
    esperaDepoisDoJogoSegundos: 0.4,
    esperaCargaMs: 8000,
  })
  const ler = () => (fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  return { s, porta, dir, ler, jogo }
}

function pedir(porta, { metodo = 'GET', caminho = '/', corpo, cabecalhos = {} } = {}) {
  return new Promise((resolve, reject) => {
    const dados = corpo === undefined ? null : Buffer.from(typeof corpo === 'string' ? corpo : JSON.stringify(corpo))
    const req = http.request({ host: '127.0.0.1', port: porta, method: metodo, path: caminho, headers: { ...(dados ? { 'content-type': 'application/json', 'content-length': dados.length } : {}), ...cabecalhos } }, (res) => {
      const partes = []
      res.on('data', (c) => partes.push(c))
      res.on('end', () => { const t = Buffer.concat(partes).toString('utf8'); let j = null; try { j = JSON.parse(t) } catch {} resolve({ status: res.statusCode, texto: t, json: j, headers: res.headers }) })
    })
    req.on('error', reject)
    req.end(dados ?? undefined)
  })
}
const chat = (porta, corpo, cabecalhos) => pedir(porta, { metodo: 'POST', caminho: '/v1/chat/completions', corpo: { messages: [], ...corpo }, cabecalhos })

async function esperar(cond, ms = 8000) {
  const fim = Date.now() + ms
  while (Date.now() < fim) { if (await cond()) return true; await dormir(50) }
  return false
}

test('sobe o modelo na primeira chamada, espera carregar e troca nome desconhecido pelo padrão', async () => {
  const { s, porta, ler } = montar({ cargaMs: 400 })
  await s.iniciar()
  try {
    assert.equal(s.modelos().size, 0, 'não deve carregar nada antes do primeiro pedido')
    const h = await pedir(porta, { caminho: '/health' })
    assert.equal(h.status, 200)
    const lista = await pedir(porta, { caminho: '/v1/models' })
    assert.deepEqual(lista.json.data.map((m) => m.id), ['qwen-35b', 'qwen-9b'])
    assert.equal(s.modelos().size, 0, '/v1/models não deve carregar modelo')
    for (const [enviado, esperado] of [['qualquer-coisa', 'qwen-35b'], ['qwen-local-35b', 'qwen-35b'], [undefined, 'qwen-35b']]) {
      const r = await chat(porta, { model: enviado })
      assert.equal(r.status, 200)
      assert.equal(r.json.model, esperado)
      assert.equal(r.json.servidor, 'qwen-35b')
    }
    assert.equal(ler().filter((x) => x.subiu).length, 1, 'subiu mais de um processo para o mesmo modelo')
    assert.ok(ler().filter((x) => x.rota).every((x) => x.auth === true && x.origin === null), 'a chave interna precisa ir em todo pedido e o Origin não pode passar')
  } finally { await s.parar() }
})

test('troca de modelo: com máximo de 1, derruba o atual e sobe o pedido', async () => {
  const { s, porta, ler } = montar()
  await s.iniciar()
  try {
    assert.equal((await chat(porta, { model: 'qwen-35b' })).json.servidor, 'qwen-35b')
    const r = await chat(porta, { model: 'qwen-9b' })
    assert.equal(r.json.servidor, 'qwen-9b')
    assert.deepEqual([...s.modelos().keys()], ['qwen-9b'])
    assert.ok(s.estado().eventos.some((e) => e.tipo === 'modelo-descarregado' && e.id === 'qwen-35b' && /troca/.test(e.motivo)))
    // pedidos simultâneos para o mesmo modelo não sobem dois processos
    const varios = await Promise.all([1, 2, 3].map(() => chat(porta, { model: 'qwen-35b' })))
    assert.ok(varios.every((x) => x.json.servidor === 'qwen-35b'))
    assert.equal(ler().filter((x) => x.subiu && x.alias === 'qwen-35b').length, 2)
  } finally { await s.parar() }
})

test('troca espera o pedido em andamento do outro modelo terminar', async () => {
  const { s, porta } = montar()
  await s.iniciar()
  try {
    const longo = chat(porta, { model: 'qwen-35b', stream: true, max_tokens: 25, intervalo: 30 })
    await esperar(() => s.modelos().get('qwen-35b')?.emAndamento === 1)
    const outro = await chat(porta, { model: 'qwen-9b' })
    assert.equal(outro.json.servidor, 'qwen-9b')
    const r = await longo
    assert.equal((r.texto.match(/data: \{/g) ?? []).length, 25, 'a troca cortou o stream em andamento')
  } finally { await s.parar() }
})

test('recusa página de outro site, host estranho e, com chave configurada, cliente sem chave', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'plataforma-chave-'))
  const arq = path.join(dir, 'chaves.txt')
  fs.writeFileSync(arq, '# comentário\nsegredo-de-teste-123\n')
  const { s, porta } = montar({ chaveArquivo: arq })
  await s.iniciar()
  try {
    const ok = { authorization: 'Bearer segredo-de-teste-123' }
    assert.equal((await chat(porta, {}, { origin: 'https://site-qualquer.example', ...ok })).status, 403)
    assert.equal((await chat(porta, {}, { host: 'ataque.example:80', ...ok })).status, 403)
    assert.equal((await chat(porta, {})).status, 401)
    assert.equal((await chat(porta, {}, { authorization: 'Bearer segredo-de-teste-12X' })).status, 401)
    assert.equal((await chat(porta, {}, ok)).status, 200)
    assert.equal((await chat(porta, {}, { 'x-api-key': 'segredo-de-teste-123' })).status, 200)
    assert.equal((await chat(porta, {}, { origin: `http://127.0.0.1:${porta}`, ...ok })).status, 200, 'mesma origem é aceita')
    assert.equal((await pedir(porta, { caminho: '/_plataforma/estado' })).status, 401, 'rotas próprias também pedem a chave')
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/pausar' })).status, 401)
    assert.equal((await pedir(porta, { caminho: '/_plataforma/estado', cabecalhos: ok })).status, 200)
    assert.equal((await pedir(porta, { caminho: '/health' })).status, 200, '/health fica aberto (só situação)')
    assert.equal((await pedir(porta, { caminho: '/slots', cabecalhos: ok })).status, 403, '/slots desligado')
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/slots/0?action=erase', cabecalhos: ok })).status, 403)
  } finally { await s.parar() }
})

test('processo que cai volta no próximo pedido; o que trava é derrubado', async () => {
  const { s, porta, ler } = montar()
  await s.iniciar()
  try {
    await chat(porta, {})
    await pedir(porta, { metodo: 'POST', caminho: '/_falso/cair', corpo: {} })
    assert.ok(await esperar(() => s.modelos().size === 0), 'a queda não foi percebida')
    assert.equal((await chat(porta, {})).status, 200)
    assert.equal(ler().filter((x) => x.subiu).length, 2)
    await pedir(porta, { metodo: 'POST', caminho: '/_falso/travar', corpo: {} })
    assert.ok(await esperar(() => s.estado().eventos.some((e) => e.tipo === 'modelo-sem-resposta'), 20000), 'o travamento não foi percebido')
    assert.ok(await esperar(() => s.modelos().size === 0))
    assert.equal((await chat(porta, {})).status, 200, 'não voltou depois de travar (a espera por quedas deve ser de 1–2 s)')
  } finally { await s.parar() }
})

test('descarrega o modelo ocioso', async () => {
  const { s, porta } = montar({ dormirSegundos: 0.5 })
  await s.iniciar()
  try {
    await chat(porta, {})
    assert.equal(s.modelos().size, 1)
    assert.ok(await esperar(() => s.modelos().size === 0, 5000), 'não descarregou')
    assert.ok(s.estado().eventos.some((e) => e.tipo === 'modelo-descarregado' && /ocioso/.test(e.motivo)))
  } finally { await s.parar() }
})

test('cliente leve: só o assistente usou, o modelo sai cedo; com outro cliente junto, vale a ociosidade normal', async () => {
  const { s, porta } = montar({ dormirSegundos: 60, dormirLeveSegundos: 0.5 })
  await s.iniciar()
  try {
    assert.equal((await chat(porta, {}, { 'x-cliente': 'assistente' })).status, 200)
    assert.ok(await esperar(() => s.modelos().size === 0, 5000), 'não descarregou cedo')
    assert.ok(s.estado().eventos.some((e) => e.tipo === 'modelo-descarregado' && /usado só por assistente/.test(e.motivo)))
    await chat(porta, {}, { 'x-cliente': 'chat' })
    await chat(porta, {}, { 'x-cliente': 'assistente' })
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(s.modelos().size, 1, 'o chat usou há pouco: o modelo fica')
    await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/descarregar' })
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/carregar?modelo=qwen-35b' })).status, 200)
    await new Promise((r) => setTimeout(r, 1500))
    assert.equal(s.modelos().size, 1, 'carga pedida (chat, bancada) conta como uso')
  } finally { await s.parar() }
})

test('modo jogo: derruba o modelo, responde 503 com o motivo e volta quando o jogo fecha', async () => {
  const jogo = { valor: null }
  const { s, porta } = montar({ jogo })
  await s.iniciar()
  try {
    await chat(porta, {})
    jogo.valor = 'League of Legends'
    assert.ok(await esperar(() => s.estado().fase === 'pausado' && s.modelos().size === 0), 'não pausou')
    const r = await chat(porta, {})
    assert.equal(r.status, 503)
    assert.match(r.json.error.message, /League of Legends/)
    assert.equal(r.headers['retry-after'], '60')
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/retomar' })).status, 409, 'não pode retomar à mão com jogo aberto')
    jogo.valor = null
    await dormir(250)
    assert.equal(s.estado().fase, 'pausado', 'espera um pouco antes de voltar (launcher que fecha e reabre)')
    jogo.valor = 'League of Legends'
    await dormir(300)
    jogo.valor = null
    assert.equal(s.estado().fase, 'pausado', 'o jogo reabriu: a espera recomeça')
    assert.ok(await esperar(() => s.estado().fase === 'pronto'), 'não voltou depois do jogo')
    assert.equal((await chat(porta, {})).status, 200)
  } finally { await s.parar() }
})

test('jogo aberto no meio de um carregamento: o pedido recebe 503, sem processo órfão', async () => {
  const jogo = { valor: null }
  const { s, porta } = montar({ jogo, cargaMs: 3000 })
  await s.iniciar()
  try {
    const p = chat(porta, {})
    await esperar(() => s.modelos().size === 1)
    jogo.valor = 'cs2'
    const r = await p
    assert.equal(r.status, 503)
    assert.equal(s.modelos().size, 0)
  } finally { await s.parar() }
})

test('pausar, retomar e descarregar à mão', async () => {
  const { s, porta } = montar()
  await s.iniciar()
  try {
    await chat(porta, {})
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/pausar?motivo=prova' })).status, 200)
    const e = await pedir(porta, { caminho: '/_plataforma/estado' })
    assert.equal(e.json.fase, 'pausado')
    assert.equal(e.json.pausa.motivo, 'prova')
    assert.equal(s.modelos().size, 0)
    assert.equal((await pedir(porta, { caminho: '/health' })).status, 503)
    await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/retomar' })
    assert.equal((await chat(porta, {})).status, 200)
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/descarregar' })).status, 200)
    assert.equal(s.modelos().size, 0)
    assert.equal((await pedir(porta, { caminho: '/_plataforma/pausar' })).status, 405, 'ação só por POST')
  } finally { await s.parar() }
})

test('repassa o stream e corta o pedido no modelo quando o cliente desiste', async () => {
  const { s, porta, ler } = montar()
  await s.iniciar()
  try {
    const r = await chat(porta, { stream: true, max_tokens: 4 })
    assert.equal((r.texto.match(/data: \{/g) ?? []).length, 4)
    assert.match(r.texto, /\[DONE\]/)
    await new Promise((resolve) => {
      const dados = Buffer.from(JSON.stringify({ stream: true, max_tokens: 1000, intervalo: 10, messages: [] }))
      const req = http.request({ host: '127.0.0.1', port: porta, method: 'POST', path: '/v1/chat/completions', headers: { 'content-type': 'application/json', 'content-length': dados.length } }, (res) => {
        let n = 0
        res.on('data', () => { n += 1; if (n === 5) { req.destroy(); resolve() } })
      })
      req.on('error', () => resolve())
      req.end(dados)
    })
    assert.ok(await esperar(() => ler().some((x) => x.abortado)), 'o modelo continuou gerando depois que o cliente saiu')
    assert.ok(await esperar(() => s.estado().pedidos.emAndamento === 0 && s.modelos().get('qwen-35b').emAndamento === 0), 'contador de pedidos ficou preso')
  } finally { await s.parar() }
})

test('rotas sem modelo no corpo vão para o modelo carregado', async () => {
  const { s, porta } = montar()
  await s.iniciar()
  try {
    await chat(porta, { model: 'qwen-9b' })
    const m = await pedir(porta, { caminho: '/metrics' })
    assert.match(m.texto, /servidor qwen-9b/)
  } finally { await s.parar() }
})

test('argumentos do llama-server: chave, só local, CORS fechado, fit desligado e o ajuste do hardware', () => {
  const a = argumentosModelo({ modelo: { id: 'qwen-35b', arquivo: 'x.gguf', raciocinio: 'off' }, config: { ctx: 65536, ub: 2048, ncmoe: 40, moeCacheMib: 1024 }, moe: true, porta: 8081, chave: 'k', cfg: {} })
  const v = (f) => a[a.indexOf(f) + 1]
  assert.equal(v('--host'), '127.0.0.1')
  assert.equal(v('--api-key'), 'k')
  assert.equal(v('--cors-origins'), 'localhost')
  assert.equal(v('--fit'), 'off')
  assert.equal(v('--n-cpu-moe'), '40')
  assert.equal(v('--moe-cache-mib'), '1024')
  assert.equal(v('-b'), '2048')
  assert.ok(a.includes('--no-webui'))
  const b = argumentosModelo({ modelo: { id: 'qwen-35b', arquivo: 'x.gguf' }, config: { ctx: 65536, ub: 2048 }, moe: false, porta: 8081, chaveArquivo: 'C:\\chave.txt', cfg: {} })
  assert.equal(b[b.indexOf('--api-key-file') + 1], 'C:\\chave.txt', 'chave interna por arquivo')
  assert.ok(!b.includes('--api-key'), 'chave fora da linha de comando')
  assert.ok(!a.includes('--moe-cache-cpu-share'), 'sem o campo, sem a opção')
  const c = argumentosModelo({ modelo: { id: 'qwen-35b', arquivo: 'x.gguf' }, config: { ctx: 65536, ub: 4096, ncmoe: 40, moeCacheMib: 1024, moeCpuShare: 0.66 }, moe: true, porta: 8081, chave: 'k', cfg: {} })
  assert.equal(c[c.indexOf('--moe-cache-cpu-share') + 1], '0.66', 'cpu-share do ajuste')
  const d = argumentosModelo({ modelo: { id: 'qwen-35b', arquivo: 'x.gguf' }, config: { ctx: 131072, ub: 4096, ncmoe: 40, moeCpuShare: 0.66 }, moe: true, porta: 8081, chave: 'k', cfg: {} })
  assert.ok(!d.includes('--moe-cache-cpu-share'), 'cpu-share só com o cache de especialistas ligado')
})

// ---------- pausas com chave e prazo ----------

test('pausas com chave: o jogo fecha e a pausa do Estúdio continua valendo', async () => {
  const jogo = { valor: null }
  const { s, porta } = montar({ jogo })
  await s.iniciar()
  try {
    await chat(porta, {})
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/pausar?chave=estudio&motivo=Est%C3%BAdio%20gerando&validade=60' })).status, 200)
    assert.equal(s.modelos().size, 0)
    jogo.valor = 'cs2'
    assert.ok(await esperar(() => s.pausas().has('jogo')), 'o jogo não entrou como pausa')
    jogo.valor = null
    assert.ok(await esperar(() => !s.pausas().has('jogo')), 'a pausa do jogo não saiu')
    assert.equal(s.estado().fase, 'pausado', 'o jogo fechou, mas o Estúdio ainda está com a placa')
    const r = await chat(porta, {})
    assert.equal(r.status, 503)
    assert.match(r.json.error.message, /Estúdio gerando/)
    const e = await pedir(porta, { caminho: '/_plataforma/estado' })
    assert.deepEqual(e.json.pausas.map((p) => p.chave), ['estudio'])
    assert.ok(e.json.pausas[0].venceEm > 50)
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/retomar' })).status, 200, 'retomar à mão não é erro')
    assert.equal(s.estado().fase, 'pausado', 'retomar sem chave não tira a pausa de outro dono')
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/retomar?chave=estudio' })).status, 200)
    assert.equal(s.estado().fase, 'pronto')
    assert.equal((await chat(porta, {})).status, 200)
    for (const chave of ['jogo', 'ollama']) {
      assert.equal((await pedir(porta, { metodo: 'POST', caminho: `/_plataforma/pausar?chave=${chave}` })).status, 400, 'chaves do serviço não são de cliente')
      assert.equal((await pedir(porta, { metodo: 'POST', caminho: `/_plataforma/retomar?chave=${chave}` })).status, 400)
    }
  } finally { await s.parar() }
})

test('pausa com prazo vence sozinha se ninguém renova, e dura enquanto é renovada', async () => {
  const { s, porta } = montar()
  await s.iniciar()
  try {
    s.pausar('prova rodando', { chave: 'prova', validadeSegundos: 0.6 })
    assert.equal(s.estado().fase, 'pausado')
    for (let i = 0; i < 4; i++) { await dormir(300); s.pausar('prova rodando', { chave: 'prova', validadeSegundos: 0.6 }) }
    assert.equal(s.estado().fase, 'pausado', 'renovada, não pode vencer')
    assert.ok(await esperar(() => s.estado().fase === 'pronto', 3000), 'não venceu')
    assert.ok(s.estado().eventos.some((e) => e.tipo === 'pausa-venceu' && e.chave === 'prova'))
    assert.equal((await chat(porta, {})).status, 200)
  } finally { await s.parar() }
})

test('carregar pela rota: espera ficar pronto; modelo desconhecido é 404; /vivo responde mesmo pausado', async () => {
  const { s, porta } = montar({ cargaMs: 300 })
  await s.iniciar()
  try {
    const r = await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/carregar?modelo=qwen-local-35b' })
    assert.equal(r.status, 200)
    assert.equal(r.json.modelo, 'qwen-35b')
    assert.equal(s.modelos().get('qwen-35b').fase, 'pronto')
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/carregar?modelo=nao-existe' })).status, 404)
    const e = await pedir(porta, { caminho: '/_plataforma/estado' })
    assert.deepEqual(e.json.catalogo.map((m) => [m.id, m.padrao]), [['qwen-35b', true], ['qwen-9b', false]])
    s.pausar('teste')
    assert.equal((await pedir(porta, { caminho: '/vivo' })).status, 200)
    assert.equal((await pedir(porta, { caminho: '/health' })).status, 503)
    assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/_plataforma/carregar' })).status, 503)
  } finally { await s.parar() }
})

// ---------- Ollama do assistente pessoal ----------

function ollamaFalso() {
  const estado = { modelos: [], pedidos: [], sairComPedido: true }
  const srv = http.createServer((req, res) => {
    const partes = []
    req.on('data', (c) => partes.push(c))
    req.on('end', () => {
      if (req.url === '/api/ps') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ models: estado.modelos })) }
      if (req.url === '/api/generate') {
        const j = JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')
        estado.pedidos.push(j)
        if (j.keep_alive === 0 && estado.sairComPedido) estado.modelos = estado.modelos.filter((m) => m.name !== j.model)
        res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"done":true}')
      }
      res.writeHead(404); res.end()
    })
  })
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ estado, url: `http://127.0.0.1:${srv.address().port}`, fechar: () => new Promise((r) => { srv.closeAllConnections?.(); srv.close(() => r()) }) })))
}
const NO_OLLAMA = { name: 'qwen3.5:9b', size_vram: 6 * 1024 ** 3, expires_at: '2026-12-17T20:00:00Z' }

test('Ollama na placa: termina o pedido em andamento, tira o modelo, segura o pedido novo e volta quando ele sai', async () => {
  const oll = await ollamaFalso()
  const { s, porta } = montar({ ollama: { politica: 'ceder', url: oll.url, intervaloSegundos: 0.1, quietoSegundos: 600 } })
  await s.iniciar()
  try {
    const longo = chat(porta, { stream: true, max_tokens: 20, intervalo: 30 })
    assert.ok(await esperar(() => s.modelos().get('qwen-35b')?.emAndamento === 1))
    oll.estado.modelos = [NO_OLLAMA]
    assert.ok(await esperar(() => s.estado().espera), 'não percebeu o Ollama')
    assert.equal(s.estado().fase, 'pronto', 'pausa suave não é "pausado"')
    assert.equal((await pedir(porta, { caminho: '/health' })).json.espera.includes('assistente'), true)
    const r = await longo
    assert.equal((r.texto.match(/data: \{/g) ?? []).length, 20, 'o pedido em andamento foi cortado')
    assert.ok(await esperar(() => s.modelos().size === 0), 'não tirou o modelo da placa')
    let respondeu = false
    const novo = chat(porta, {}).then((x) => { respondeu = true; return x })
    await dormir(700)
    assert.equal(respondeu, false, 'o pedido novo devia esperar')
    assert.equal(s.estado().pedidos.esperando, 1)
    assert.equal(s.modelos().size, 0, 'não pode carregar com o Ollama na placa')
    assert.equal(oll.estado.pedidos.length, 0, 'ainda não era hora de pedir a saída')
    oll.estado.modelos = []
    assert.equal((await novo).status, 200)
    assert.equal(s.estado().espera, null)
    assert.ok(s.estado().eventos.some((e) => e.tipo === 'retomado' && e.chave === 'ollama'))
  } finally { await s.parar(); await oll.fechar() }
})

test('Ollama quieto e pedido nosso esperando: pede a saída (keep_alive 0) uma vez e segue', async () => {
  const oll = await ollamaFalso()
  oll.estado.modelos = [NO_OLLAMA]
  const { s, porta } = montar({ ollama: { politica: 'ceder', url: oll.url, intervaloSegundos: 0.1, quietoSegundos: 0.5 } })
  await s.iniciar()
  try {
    await dormir(400)
    assert.equal(s.estado().espera, null, 'sem nada nosso na placa e sem pedido, não há o que ceder')
    assert.equal(oll.estado.pedidos.length, 0, 'sem pedido nosso esperando, não mexe no Ollama')
    const t0 = Date.now()
    const r = await chat(porta, {})
    assert.equal(r.status, 200)
    assert.ok(Date.now() - t0 >= 400, 'devia ter esperado o tempo de quietude')
    assert.deepEqual(oll.estado.pedidos, [{ model: 'qwen3.5:9b', keep_alive: 0 }])
    assert.ok(s.estado().eventos.some((e) => e.tipo === 'ollama-pedido-de-saida'))
  } finally { await s.parar(); await oll.fechar() }
})

test('Ollama que não sai: o pedido vira 503 com o motivo depois do limite de espera; fechado ou desligado não atrapalha', async () => {
  const oll = await ollamaFalso()
  oll.estado.modelos = [NO_OLLAMA]
  oll.estado.sairComPedido = false
  const { s, porta } = montar({ ollama: { politica: 'ceder', url: oll.url, intervaloSegundos: 0.1, quietoSegundos: 0.2 }, esperaMaxSegundos: 1 })
  await s.iniciar()
  try {
    const r = await chat(porta, {})
    assert.equal(r.status, 503)
    assert.match(r.json.error.message, /assistente/)
    assert.equal(oll.estado.pedidos.length, 1, 'pede a saída uma vez só enquanto nada muda')
    await oll.fechar()
    assert.ok(await esperar(() => !s.estado().espera), 'Ollama fechado tem de liberar')
    assert.equal((await chat(porta, {})).status, 200)
  } finally { await s.parar() }
  const semOllama = montar({ ollama: { politica: 'ignorar', url: 'http://127.0.0.1:9' } })
  await semOllama.s.iniciar()
  try { assert.equal((await chat(semOllama.porta, {})).status, 200) } finally { await semOllama.s.parar() }
})

test('Ollama entra no meio da carga: a plataforma cede, espera e carrega de novo sem devolver erro', async () => {
  const oll = await ollamaFalso()
  const { s, porta, ler } = montar({ cargaMs: 1200, ollama: { politica: 'ceder', url: oll.url, intervaloSegundos: 0.1, quietoSegundos: 600 } })
  await s.iniciar()
  try {
    const p = chat(porta, {})
    assert.ok(await esperar(() => s.modelos().get('qwen-35b')?.fase === 'carregando'))
    oll.estado.modelos = [NO_OLLAMA]
    assert.ok(await esperar(() => s.modelos().size === 0), 'devia ter largado a carga')
    await dormir(300)
    oll.estado.modelos = []
    const r = await p
    assert.equal(r.status, 200)
    assert.equal(ler().filter((x) => x.subiu).length, 2)
  } finally { await s.parar(); await oll.fechar() }
})

// ---------- limites e uso ----------

const limites = (porta, corpo) => pedir(porta, { metodo: 'POST', caminho: '/_plataforma/limites', corpo })
const estadoDe = async (porta) => (await pedir(porta, { caminho: '/_plataforma/estado' })).json

test('uso do dia: conta pedidos e tokens por cliente; o chat se identifica pelo cabeçalho e o resto é agente', async () => {
  const { s, porta } = montar()
  await s.iniciar()
  try {
    await chat(porta, {}, { 'x-cliente': 'chat' })
    await chat(porta, { stream: true, max_tokens: 4 }, { 'x-cliente': 'chat' })
    await chat(porta, {})
    await chat(porta, {}, { 'x-cliente': 'Nome Inválido!' })
    await pedir(porta, { caminho: '/metrics' }) // não é geração: não conta
    const e = await estadoDe(porta)
    assert.deepEqual({ ...e.uso.clientes.chat, segundos: 0 }, { pedidos: 2, lidos: 52, gerados: 6, segundos: 0, cortados: 0, recusados: 0 })
    assert.deepEqual({ ...e.uso.clientes.agentes, segundos: 0 }, { pedidos: 2, lidos: 80, gerados: 4, segundos: 0, cortados: 0, recusados: 0 })
    assert.equal(e.uso.tokensDosAgentes, 84)
    assert.deepEqual(e.limites, { pedidoMinutos: 30, tokensDiaAgentes: 10_000_000 })
    assert.match(e.uso.dia, /^\d{4}-\d\d-\d\d$/)
  } finally { await s.parar() }
})

test('cota diária dos agentes: acabou, o agente recebe 429 com o motivo; o chat continua; zero desliga a cota', async () => {
  const { s, porta, ler } = montar()
  await s.iniciar()
  try {
    assert.equal((await limites(porta, { tokensDiaAgentes: 50 })).status, 200)
    assert.equal((await chat(porta, {})).status, 200) // 42 tokens: ainda abaixo de 50
    assert.equal((await chat(porta, {})).status, 200) // passa de 50 depois de responder
    const chegaram = ler().filter((x) => x.rota).length
    const recusado = await chat(porta, {})
    assert.equal(recusado.status, 429)
    assert.equal(recusado.json.error.type, 'rate_limit_error')
    assert.match(recusado.json.error.message, /cota de hoje dos agentes acabou/)
    assert.equal(ler().filter((x) => x.rota).length, chegaram, 'o pedido recusado não chegou ao modelo')
    assert.equal((await chat(porta, {}, { 'x-cliente': 'chat' })).status, 200, 'o chat não entra na cota dos agentes')
    assert.equal((await chat(porta, {}, { 'x-cliente': 'assistente' })).status, 200, 'nem o assistente pessoal')
    assert.equal((await estadoDe(porta)).uso.clientes.agentes.recusados, 1)
    await limites(porta, { tokensDiaAgentes: 0 })
    assert.equal((await chat(porta, {})).status, 200)
  } finally { await s.parar() }
})

test('tempo máximo de um pedido: passou, a plataforma encerra o pedido e o modelo para de gerar', async () => {
  const { s, porta, ler } = montar({ minutoMs: 150 })
  await s.iniciar()
  try {
    await chat(porta, {}) // carrega o modelo antes, para a carga não entrar no tempo
    await limites(porta, { pedidoMinutos: 2 }) // 2 "minutos" de 150 ms
    const t0 = Date.now()
    const r = await chat(porta, { stream: true, max_tokens: 1000, intervalo: 20 })
    assert.ok(Date.now() - t0 < 2500, 'o pedido não foi cortado no tempo')
    assert.doesNotMatch(r.texto, /\[DONE\]/)
    assert.ok((r.texto.match(/data: \{/g) ?? []).length > 3, 'o começo da resposta chegou ao cliente')
    assert.ok(await esperar(() => ler().some((x) => x.abortado)), 'o modelo continuou gerando depois do corte')
    assert.ok(await esperar(() => s.estado().pedidos.emAndamento === 0), 'contador de pedidos ficou preso')
    const e = await estadoDe(porta)
    assert.equal(e.uso.clientes.agentes.cortados, 1)
    assert.ok(e.eventos.some((x) => x.tipo === 'pedido-cortado' && x.minutos === 2))
    // Pedido curto continua passando inteiro.
    const curto = await chat(porta, { stream: true, max_tokens: 3, intervalo: 10 })
    assert.match(curto.texto, /\[DONE\]/)
  } finally { await s.parar() }
})

test('limites: valor inválido é recusado, o que foi gravado e o uso do dia sobrevivem ao reinício', async () => {
  const primeiro = montar()
  await primeiro.s.iniciar()
  try {
    for (const ruim of [{ pedidoMinutos: -1 }, { pedidoMinutos: 'dez' }, { tokensDiaAgentes: 2e9 }]) assert.equal((await limites(primeiro.porta, ruim)).status, 400, JSON.stringify(ruim))
    assert.deepEqual((await limites(primeiro.porta, { pedidoMinutos: 12, tokensDiaAgentes: 777 })).json.limites, { pedidoMinutos: 12, tokensDiaAgentes: 777 })
    assert.deepEqual((await limites(primeiro.porta, { pedidoMinutos: 15 })).json.limites, { pedidoMinutos: 15, tokensDiaAgentes: 777 }, 'campo que não veio fica como estava')
    await chat(primeiro.porta, {})
  } finally { await primeiro.s.parar() }
  const segundo = montar({ dir: primeiro.dir })
  await segundo.s.iniciar()
  try {
    const e = await estadoDe(segundo.porta)
    assert.deepEqual(e.limites, { pedidoMinutos: 15, tokensDiaAgentes: 777 })
    assert.equal(e.uso.clientes.agentes.pedidos, 1)
    assert.equal(e.uso.tokensDosAgentes, 42)
  } finally { await segundo.s.parar() }
})
