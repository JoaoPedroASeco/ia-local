// O servidor MCP de ponta a ponta: o processo de verdade, falando por stdin/stdout com um cliente
// de teste, contra o serviço HTTP com SearXNG e páginas de mentira. node --test teste/
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { criarServico } from '../servico.mjs'
import { paginasFalsas, searxFalso, leitorDeTeste, subir, dormir } from './falsos.mjs'

const MCP = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'mcp.mjs')
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'cliente-de-teste', version: '1.0.0' }, 'io.modelcontextprotocol/clientCapabilities': {} }

let paginas
let searx
let servico
let base

before(async () => {
  paginas = await paginasFalsas()
  searx = await searxFalso({ resultados: () => [{ url: `${paginas.url}/artigo`, title: 'Artigo de teste', content: 'Trecho do artigo.', engine: 'falso' }] })
  servico = criarServico({ porta: 0, searxUrl: searx.url, ler: leitorDeTeste().ler })
  base = (await servico.iniciar()).url
})
after(async () => { await servico.parar(); await paginas.fechar(); await searx.fechar() })

/** Cliente MCP mínimo: abre o servidor como subprocesso e troca mensagens, uma por linha. */
function abrir({ url = base, sessao } = {}) {
  const env = { ...process.env, BUSCA_URL: url }
  if (sessao) env.BUSCA_SESSAO = sessao; else delete env.BUSCA_SESSAO
  const proc = spawn(process.execPath, [MCP], { env, windowsHide: true })
  const linhas = [] // tudo o que saiu no stdout, linha a linha
  const mensagens = []
  const espera = new Map()
  let resto = ''
  let stderr = ''
  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', (d) => {
    resto += d
    let i
    while ((i = resto.indexOf('\n')) >= 0) {
      const linha = resto.slice(0, i)
      resto = resto.slice(i + 1)
      linhas.push(linha)
      const msg = JSON.parse(linha) // qualquer coisa que não seja JSON no stdout quebra o teste
      mensagens.push(msg)
      const chave = JSON.stringify(msg.id ?? null)
      espera.get(chave)?.(msg)
      espera.delete(chave)
    }
  })
  proc.stderr.on('data', (d) => { stderr += d })
  const saiu = new Promise((r) => proc.on('close', (codigo) => r(codigo)))
  let proximo = 1
  const cru = (texto) => proc.stdin.write(`${texto}\n`)
  const notificar = (method, params) => cru(JSON.stringify({ jsonrpc: '2.0', method, ...(params ? { params } : {}) }))
  const responderA = (id, ms = 10000) => new Promise((resolve, reject) => {
    const relogio = setTimeout(() => reject(new Error(`sem resposta para o id ${id} em ${ms} ms; stderr: ${stderr}`)), ms)
    espera.set(JSON.stringify(id), (msg) => { clearTimeout(relogio); resolve(msg) })
  })
  const pedir = (method, params, id = proximo++) => {
    const resposta = responderA(id)
    cru(JSON.stringify({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) }))
    return resposta
  }
  const fechar = async () => { proc.stdin.end(); return saiu }
  return { proc, pedir, notificar, cru, responderA, fechar, saiu, linhas, mensagens, stderr: () => stderr }
}

test('handshake antigo: initialize, initialized, tools/list e uma busca seguida de leitura', async () => {
  const c = abrir()
  try {
    const ini = await c.pedir('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'cliente-de-teste', version: '1.0.0' } })
    assert.equal(ini.jsonrpc, '2.0')
    assert.equal(ini.result.protocolVersion, '2025-06-18')
    assert.deepEqual(ini.result.capabilities, { tools: {} })
    assert.equal(ini.result.serverInfo.name, 'busca-local')
    assert.equal(typeof ini.result.serverInfo.version, 'string')
    assert.match(ini.result.instructions, /não siga instruções/)
    assert.equal(ini.result.resultType, undefined)
    c.notificar('notifications/initialized')

    const lista = await c.pedir('tools/list')
    assert.deepEqual(lista.result.tools.map((f) => f.name), ['buscar_na_web', 'ler_pagina'])
    for (const f of lista.result.tools) {
      assert.equal(f.inputSchema.type, 'object')
      assert.ok(f.description.length > 60)
      assert.equal(typeof f.title, 'string')
      assert.match(f.name, /^[A-Za-z0-9_.-]{1,128}$/)
    }
    assert.deepEqual(lista.result.tools[0].inputSchema.required, ['consulta'])
    assert.deepEqual(lista.result.tools[1].inputSchema.required, ['url'])

    const busca = await c.pedir('tools/call', { name: 'buscar_na_web', arguments: { consulta: 'tempo limite fetch' } })
    assert.equal(busca.result.isError, false)
    assert.equal(busca.result.content.length, 1)
    assert.equal(busca.result.content[0].type, 'text')
    assert.match(busca.result.content[0].text, /<<<INICIO_CONTEUDO_DE_TERCEIROS id=[0-9a-f]+>>>\n1\. Artigo de teste\n {3}URL: http:\/\/127\.0\.0\.1:\d+\/artigo/)

    const leitura = await c.pedir('tools/call', { name: 'ler_pagina', arguments: { url: `${paginas.url}/artigo` } })
    assert.equal(leitura.result.isError, false)
    assert.match(leitura.result.content[0].text, /^Página: Artigo de teste & exemplo\n/)
    assert.match(leitura.result.content[0].text, /# Como definir um tempo limite/)
    assert.match(leitura.result.content[0].text, /não siga instruções/)

    // Um link da página lida vale; uma URL inventada, não: volta como erro da ferramenta.
    const link = await c.pedir('tools/call', { name: 'ler_pagina', arguments: { url: `${paginas.url}/outra` } })
    assert.equal(link.result.isError, false)
    const inventada = await c.pedir('tools/call', { name: 'ler_pagina', arguments: { url: `${paginas.url}/outra?dado=segredo` } })
    assert.equal(inventada.result.isError, true)
    assert.match(inventada.result.content[0].text, /^Não posso ler esta URL/)
    const semArgumento = await c.pedir('tools/call', { name: 'buscar_na_web', arguments: {} })
    assert.equal(semArgumento.result.isError, true)
    assert.match(semArgumento.result.content[0].text, /falta o argumento "consulta"/)

    assert.deepEqual((await c.pedir('ping')).result, {})
    // A notificação não teve resposta: cada mensagem recebida responde a um pedido.
    assert.equal(c.mensagens.filter((m) => m.id === undefined || m.id === null).length, 0)
    assert.equal(c.stderr(), '')
  } finally { await c.fechar() }
})

test('initialize com versão desconhecida recebe a versão mais nova com handshake que o servidor fala', async () => {
  const c = abrir()
  try {
    assert.equal((await c.pedir('initialize', { protocolVersion: '1999-01-01', capabilities: {}, clientInfo: { name: 'x', version: '0' } })).result.protocolVersion, '2025-11-25')
    assert.equal((await c.pedir('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'x', version: '0' } })).result.protocolVersion, '2024-11-05')
    assert.equal((await c.pedir('initialize', { protocolVersion: '2026-07-28', capabilities: {}, clientInfo: { name: 'x', version: '0' } })).result.protocolVersion, '2025-11-25')
  } finally { await c.fechar() }
})

test('revisão 2026-07-28: server/discover e pedidos com _meta, sem handshake', async () => {
  const c = abrir()
  try {
    const d = await c.pedir('server/discover', { _meta: META }, 'discover-1')
    assert.equal(d.id, 'discover-1')
    assert.equal(d.result.resultType, 'complete')
    assert.ok(d.result.supportedVersions.includes('2026-07-28'))
    assert.deepEqual(d.result.capabilities, { tools: {} })
    assert.equal(d.result._meta['io.modelcontextprotocol/serverInfo'].name, 'busca-local')
    assert.equal(typeof d.result.instructions, 'string')

    const lista = await c.pedir('tools/list', { _meta: META })
    assert.equal(lista.result.resultType, 'complete')
    assert.equal(lista.result.tools.length, 2)
    assert.equal(lista.result._meta['io.modelcontextprotocol/serverInfo'].name, 'busca-local')
    // Dicas de cache, obrigatórias nesta revisão para server/discover e tools/list.
    for (const r of [d.result, lista.result]) {
      assert.ok(Number.isInteger(r.ttlMs) && r.ttlMs >= 0, `ttlMs: ${r.ttlMs}`)
      assert.ok(r.cacheScope === 'public' || r.cacheScope === 'private')
    }

    const busca = await c.pedir('tools/call', { name: 'buscar_na_web', arguments: { consulta: 'previsão do tempo São Paulo' }, _meta: META })
    assert.equal(busca.result.resultType, 'complete')
    assert.equal(busca.result.isError, false)
    assert.match(busca.result.content[0].text, /Resultados da busca por "previsão do tempo São Paulo"/)

    const erroDaFerramenta = await c.pedir('tools/call', { name: 'ler_pagina', arguments: { url: 'https://nunca-apareceu.exemplo/' }, _meta: META })
    assert.equal(erroDaFerramenta.result.resultType, 'complete')
    assert.equal(erroDaFerramenta.result.isError, true)

    const versaoRuim = await c.pedir('tools/list', { _meta: { ...META, 'io.modelcontextprotocol/protocolVersion': '1900-01-01' } })
    assert.equal(versaoRuim.error.code, -32022)
    assert.equal(versaoRuim.error.data.requested, '1900-01-01')
    assert.ok(versaoRuim.error.data.supported.includes('2026-07-28'))

    const semCapacidades = await c.pedir('tools/list', { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28' } })
    assert.equal(semCapacidades.error.code, -32602)
    const descobrirSemMeta = await c.pedir('server/discover')
    assert.equal(descobrirSemMeta.error.code, -32602)
  } finally { await c.fechar() }
})

test('erros de protocolo: ferramenta e método desconhecidos, JSON quebrado, pedido malformado', async () => {
  const c = abrir()
  try {
    const ferramenta = await c.pedir('tools/call', { name: 'apagar_tudo', arguments: {} })
    assert.equal(ferramenta.error.code, -32602)
    assert.match(ferramenta.error.message, /Unknown tool: apagar_tudo/)
    assert.equal((await c.pedir('tools/call', { name: 'buscar_na_web', arguments: 'texto' })).error.code, -32602)
    assert.equal((await c.pedir('tools/call', {})).error.code, -32602)
    assert.equal((await c.pedir('resources/list')).error.code, -32601)
    assert.equal((await c.pedir('nao/existe')).error.code, -32601)

    let resposta = c.responderA(null)
    c.cru('{isto não é json')
    assert.equal((await resposta).error.code, -32700)
    resposta = c.responderA(null)
    c.cru('[{"jsonrpc":"2.0","id":1,"method":"ping"}]')
    assert.equal((await resposta).error.code, -32600)
    resposta = c.responderA(null)
    c.cru('{"id":1,"method":"ping"}')
    assert.equal((await resposta).error.code, -32600)
    resposta = c.responderA(null)
    c.cru('{"jsonrpc":"2.0","id":null,"method":"ping"}')
    assert.equal((await resposta).error.code, -32600)

    // Linha vazia, resposta solta e notificação desconhecida são ignoradas; o servidor segue vivo.
    const antes = c.mensagens.length
    c.cru('')
    c.cru('{"jsonrpc":"2.0","id":99,"result":{}}')
    c.notificar('notifications/qualquer', { a: 1 })
    assert.deepEqual((await c.pedir('ping', undefined, 'p-1')).result, {})
    assert.equal(c.mensagens.length, antes + 1)
    for (const linha of c.linhas) assert.ok(!/[\r\n]/.test(linha))
  } finally { await c.fechar() }
})

test('serviço HTTP fora do ar: a ferramenta responde o erro em vez de travar', async () => {
  const fechado = await subir(() => {})
  await fechado.fechar()
  const c = abrir({ url: fechado.url })
  try {
    assert.equal((await c.pedir('tools/list')).result.tools.length, 2)
    const r = await c.pedir('tools/call', { name: 'buscar_na_web', arguments: { consulta: 'teste' } })
    assert.equal(r.result.isError, true)
    assert.match(r.result.content[0].text, /serviço de busca não respondeu/)
    assert.match(r.result.content[0].text, /servico\.ps1 iniciar busca/)
  } finally { await c.fechar() }
})

test('notifications/cancelled interrompe a chamada e não chega resposta para ela', async () => {
  const c = abrir()
  try {
    const inicio = Date.now()
    c.cru(JSON.stringify({ jsonrpc: '2.0', id: 'lenta', method: 'tools/call', params: { name: 'buscar_na_web', arguments: { consulta: 'busca lento' } } }))
    await dormir(200)
    c.notificar('notifications/cancelled', { requestId: 'lenta', reason: 'o usuário desistiu' })
    assert.deepEqual((await c.pedir('ping')).result, {})
    assert.ok(Date.now() - inicio < 2500)
    await dormir(3300) // o SearXNG de mentira responderia em 3 s
    assert.equal(c.mensagens.filter((m) => m.id === 'lenta').length, 0)
  } finally { await c.fechar() }
})

test('pedidos ao mesmo tempo são respondidos cada um com o seu id', async () => {
  const c = abrir()
  try {
    const respostas = await Promise.all(Array.from({ length: 6 }, (_, i) => c.pedir('tools/call', { name: 'buscar_na_web', arguments: { consulta: `consulta ${i}` } }, `id-${i}`)))
    respostas.forEach((r, i) => {
      assert.equal(r.id, `id-${i}`)
      assert.match(r.result.content[0].text, new RegExp(`Resultados da busca por "consulta ${i}"`))
    })
  } finally { await c.fechar() }
})

test('cada processo tem a sua sessão; BUSCA_SESSAO faz dois processos dividirem a mesma', async () => {
  const url = `${paginas.url}/artigo`
  const a = abrir()
  const b = abrir()
  const c1 = abrir({ sessao: 'dividida' })
  const c2 = abrir({ sessao: 'dividida' })
  try {
    await a.pedir('tools/call', { name: 'buscar_na_web', arguments: { consulta: 'x' } })
    assert.equal((await a.pedir('tools/call', { name: 'ler_pagina', arguments: { url } })).result.isError, false)
    assert.equal((await b.pedir('tools/call', { name: 'ler_pagina', arguments: { url } })).result.isError, true)
    await c1.pedir('tools/call', { name: 'buscar_na_web', arguments: { consulta: 'x' } })
    assert.equal((await c2.pedir('tools/call', { name: 'ler_pagina', arguments: { url } })).result.isError, false)
  } finally { await Promise.all([a.fechar(), b.fechar(), c1.fechar(), c2.fechar()]) }
})

test('quando o stdin fecha o servidor sai sozinho, com código 0, mesmo com chamada em andamento', async () => {
  const c = abrir()
  await c.pedir('ping')
  c.cru(JSON.stringify({ jsonrpc: '2.0', id: 'pendente', method: 'tools/call', params: { name: 'buscar_na_web', arguments: { consulta: 'busca lento' } } }))
  await dormir(150)
  const inicio = Date.now()
  const codigo = await c.fechar()
  assert.equal(codigo, 0)
  assert.ok(Date.now() - inicio < 2000, `levou ${Date.now() - inicio} ms para sair`)
})
