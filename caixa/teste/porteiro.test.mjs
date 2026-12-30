// Testes do porteiro sozinho, sem Docker: ele roda neste processo, em 127.0.0.1, na frente de
// serviços de mentira. As mesmas regras são conferidas de dentro da caixa em caixa.test.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import { criarPorteiro, dentroDaRede, lerChave, lerDestino, ROTAS_BUSCA, ROTAS_MODELO } from '../porteiro.mjs'
import { apagar, esperar, iniciarBuscaFalsa, iniciarJanela, iniciarModeloFalso, pastaTemporaria } from './apoio.mjs'

async function montar({ chave = null, limiteCorpo, rede = null, esperaConexaoMs } = {}) {
  const modelo = await iniciarModeloFalso({ chave })
  const busca = await iniciarBuscaFalsa()
  const registros = []
  const porteiro = criarPorteiro({
    escuta: '127.0.0.1', rede, esperaConexaoMs, registrar: (o) => registros.push(o),
    destinos: [
      { nome: 'modelo', porta: 0, alvo: { host: '127.0.0.1', porta: modelo.porta }, chave, rotas: ROTAS_MODELO, limiteCorpo },
      { nome: 'busca', porta: 0, alvo: { host: '127.0.0.1', porta: busca.porta }, rotas: ROTAS_BUSCA, limiteCorpo: 1024 },
    ],
  })
  await porteiro.iniciar()
  const portas = porteiro.portas()
  return { modelo, busca, porteiro, portas, registros, fechar: async () => { await porteiro.parar(); await modelo.fechar(); await busca.fechar() } }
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

/** Manda bytes crus e devolve a primeira linha da resposta (para o que o cliente HTTP do Node não deixa escrever). */
function cru(porta, texto) {
  return new Promise((resolve) => {
    const s = net.connect(porta, '127.0.0.1', () => s.write(texto))
    let tudo = ''
    s.on('data', (c) => { tudo += c })
    s.on('close', () => resolve(tudo.split('\r\n')[0]))
    s.on('error', () => resolve(tudo.split('\r\n')[0] || 'ERRO'))
    setTimeout(() => s.destroy(), 3000)
  })
}

test('repassa o modelo com o Host reescrito, sem a chave, a origem e os cookies do cliente', async () => {
  const m = await montar()
  try {
    const saude = await pedir(m.portas.modelo, { caminho: '/health' })
    assert.equal(saude.status, 200)
    const r = await pedir(m.portas.modelo, {
      metodo: 'POST', caminho: '/v1/chat/completions', corpo: { model: 'x', messages: [{ role: 'user', content: 'oi' }] },
      cabecalhos: { authorization: 'Bearer local', origin: 'http://pagina.exemplo', referer: 'http://pagina.exemplo/a', cookie: 'a=1', 'x-api-key': 'k', 'x-forwarded-for': '1.2.3.4' },
    })
    assert.equal(r.status, 200, r.texto)
    assert.match(r.json.choices[0].message.content, /modelo de mentira/)
    const visto = m.modelo.estado.pedidos.at(-1)
    assert.equal(visto.host, `127.0.0.1:${m.modelo.porta}`, 'o Host que chega ao modelo é o que o serviço de verdade aceita')
    assert.equal(visto.autorizacao, null, 'a chave que o agente inventa ("local") não sobe')
    assert.equal(visto.origem, null)
    assert.equal(visto.cookie, null)
    assert.equal(m.modelo.estado.recusados.length, 0)
    assert.deepEqual(m.registros.map((x) => x.status), [200, 200])
  } finally { await m.fechar() }
})

test('acrescenta a chave do modelo, vinda de arquivo, e o cliente nunca a vê', async () => {
  const dir = pastaTemporaria('porteiro-chave-')
  try {
    const arquivo = path.join(dir, 'chave.txt')
    fs.writeFileSync(arquivo, '# chave de teste\r\n\r\nchave-de-teste-123\r\noutra\r\n')
    const chave = lerChave(arquivo)
    assert.equal(chave, 'chave-de-teste-123')
    const m = await montar({ chave })
    try {
      const r = await pedir(m.portas.modelo, { metodo: 'POST', caminho: '/v1/chat/completions', corpo: { messages: [{ role: 'user', content: 'oi' }] }, cabecalhos: { authorization: 'Bearer errada' } })
      assert.equal(r.status, 200, r.texto)
      assert.equal(m.modelo.estado.pedidos.at(-1).autorizacao, `Bearer ${chave}`)
      assert.ok(!JSON.stringify(r.headers).includes(chave) && !r.texto.includes(chave))
      assert.ok(!JSON.stringify(m.registros).includes(chave), 'a chave não vai para o registro')
    } finally { await m.fechar() }
  } finally { apagar(dir) }
})

test('recusa tudo que não está na lista de cada destino, sem tocar no destino', async () => {
  const m = await montar()
  try {
    const casos = [
      ['modelo', 'GET', '/'],
      ['modelo', 'GET', '/_plataforma/estado'],
      ['modelo', 'POST', '/_plataforma/pausar'],
      ['modelo', 'POST', '/_plataforma/descarregar'],
      ['modelo', 'GET', '/slots'],
      ['modelo', 'GET', '/metrics'],
      ['modelo', 'GET', '/props'],
      ['modelo', 'POST', '/v1/chat/completions/../../_plataforma/pausar'],
      ['modelo', 'POST', '/v1/chat/completions/'],
      ['modelo', 'POST', '//v1/chat/completions'],
      ['modelo', 'POST', '/V1/chat/completions'],
      ['modelo', 'GET', '/v1/chat/completions'],
      ['modelo', 'DELETE', '/v1/models'],
      ['modelo', 'POST', '/buscar'],
      ['busca', 'GET', '/'],
      ['busca', 'GET', '/buscar'],
      ['busca', 'POST', '/v1/chat/completions'],
      ['busca', 'POST', '/ler/../admin'],
    ]
    for (const [destino, metodo, caminho] of casos) {
      const r = await pedir(m.portas[destino], { metodo, caminho, corpo: metodo === 'POST' ? {} : undefined })
      assert.equal(r.status, 403, `${destino} ${metodo} ${caminho} deveria ser recusado, veio ${r.status}`)
      assert.equal(r.json.error.type, 'porteiro')
    }
    assert.equal(m.modelo.estado.pedidos.length + m.modelo.estado.recusados.length, 0, 'nada chegou ao modelo')
    assert.equal(m.busca.estado.pedidos.length + m.busca.estado.recusados.length, 0, 'nada chegou à busca')
    assert.equal(m.registros.filter((x) => x.recusado).length, casos.length, 'toda recusa fica no registro')
    // O que está na lista passa, com query e tudo.
    assert.equal((await pedir(m.portas.modelo, { caminho: '/v1/models?x=1' })).status, 200)
    assert.equal((await pedir(m.portas.busca, { caminho: '/saude' })).json.servico, 'busca-de-mentira')
    assert.equal((await pedir(m.portas.busca, { metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'node' } })).json.consulta, 'node')
    assert.equal(m.busca.estado.pedidos.at(-1).host, `127.0.0.1:${m.busca.porta}`)
  } finally { await m.fechar() }
})

test('não é proxy genérico: URL absoluta, CONNECT e Host forjado não mudam o destino', async () => {
  const m = await montar()
  const janela = await iniciarJanela()
  try {
    const p = m.portas.modelo
    assert.match(await cru(p, `GET http://127.0.0.1:${janela.porta}/ HTTP/1.1\r\nHost: 127.0.0.1:${janela.porta}\r\n\r\n`), /^HTTP\/1\.1 400/)
    assert.match(await cru(p, `CONNECT 127.0.0.1:${janela.porta} HTTP/1.1\r\nHost: 127.0.0.1:${janela.porta}\r\n\r\n`), /^HTTP\/1\.1 405/)
    assert.match(await cru(p, `GET /health HTTP/1.1\r\nHost: 127.0.0.1:${janela.porta}\r\nConnection: close\r\n\r\n`), /^HTTP\/1\.1 200/)
    assert.equal(m.modelo.estado.pedidos.at(-1).host, `127.0.0.1:${m.modelo.porta}`, 'o Host forjado foi trocado')
    // Pedido de upgrade (websocket) não vira túnel: é tratado como pedido comum e cai na lista.
    assert.match(await cru(p, 'GET /qualquer HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n'), /^HTTP\/1\.1 403/)
    assert.equal(janela.vistos.length, 0, 'ninguém chegou à janela')
  } finally { await m.fechar(); await janela.fechar() }
})

test('streaming passa pedaço a pedaço, sem juntar', async () => {
  const m = await montar()
  try {
    const t0 = Date.now()
    const res = await fetch(`http://127.0.0.1:${m.portas.modelo}/v1/chat/completions`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stream: true, pedacos: 6, intervalo: 150, messages: [{ role: 'user', content: 'devagar' }] }) })
    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type'), /text\/event-stream/)
    const chegadas = []
    let texto = ''
    for await (const pedaco of res.body) { chegadas.push(Date.now() - t0); texto += Buffer.from(pedaco).toString('utf8') }
    assert.ok(texto.includes('p0 ') && texto.includes('p5 ') && texto.trimEnd().endsWith('data: [DONE]'))
    assert.ok(chegadas.length >= 5, `chegou em ${chegadas.length} leituras`)
    const espalhado = chegadas.at(-1) - chegadas[0]
    assert.ok(espalhado >= 500, `os pedaços deveriam chegar ao longo de ~900 ms, chegaram em ${espalhado} ms: ${chegadas.join(', ')}`)
  } finally { await m.fechar() }
})

test('cliente que desiste corta o pedido de cima', async () => {
  const m = await montar()
  try {
    const controle = new AbortController()
    const res = await fetch(`http://127.0.0.1:${m.portas.modelo}/v1/chat/completions`, { method: 'POST', signal: controle.signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ stream: true, pedacos: 60, intervalo: 100, messages: [{ role: 'user', content: 'devagar' }] }) })
    const leitor = res.body.getReader()
    await leitor.read()
    controle.abort()
    assert.ok(await esperar(() => m.modelo.estado.abortados === 1, 3000), 'o modelo deveria ver o pedido cortado')
    assert.ok(m.modelo.estado.enviados < 30, `o modelo parou cedo (${m.modelo.estado.enviados} de 60 pedaços)`)
    assert.ok(await esperar(() => m.registros.some((x) => x.desistiu), 2000), 'a desistência fica no registro')
  } finally { await m.fechar() }
})

test('corpo grande demais é recusado; destino fora do ar vira 502', async () => {
  const m = await montar({ limiteCorpo: 2000 })
  try {
    const grande = await pedir(m.portas.modelo, { metodo: 'POST', caminho: '/v1/chat/completions', corpo: { messages: [{ role: 'user', content: 'x'.repeat(5000) }] } })
    assert.equal(grande.status, 413)
    // Sem content-length (em pedaços): o limite vale do mesmo jeito.
    const emPedacos = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: m.portas.modelo, method: 'POST', path: '/v1/chat/completions', headers: { 'content-type': 'application/json' } }, (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)) })
      req.on('error', (e) => resolve(e.code))
      req.write('{"messages":[{"role":"user","content":"')
      req.write('y'.repeat(6000))
      req.end('"}]}')
    })
    assert.ok(emPedacos === 413 || emPedacos === 'ECONNRESET', `veio ${emPedacos}`)
    assert.equal(m.modelo.estado.pedidos.filter((x) => x.corpo?.messages).length, 0, 'o corpo grande não chegou inteiro ao modelo')
    await m.modelo.fechar()
    const fora = await pedir(m.portas.modelo, { caminho: '/health' })
    assert.equal(fora.status, 502)
    assert.equal(fora.json.error.type, 'porteiro')
  } finally { await m.fechar() }
})

test('só atende a rede configurada', async () => {
  const m = await montar({ rede: '10.99.0.0/16' }) // 127.0.0.1 está fora dela
  try {
    const r = await pedir(m.portas.modelo, { caminho: '/health' })
    assert.equal(r.status, 403)
    assert.equal(m.modelo.estado.pedidos.length, 0)
  } finally { await m.fechar() }
  assert.equal(dentroDaRede('172.19.0.2', '172.19.0.0/16'), true)
  assert.equal(dentroDaRede('::ffff:172.19.0.2', '172.19.0.0/16'), true)
  assert.equal(dentroDaRede('172.20.0.2', '172.19.0.0/16'), false)
  assert.equal(dentroDaRede('192.168.65.254', '172.19.0.0/16'), false)
  assert.equal(dentroDaRede('10.0.0.1', '0.0.0.0/0'), true)
  assert.equal(dentroDaRede('fdc4::1', '172.19.0.0/16'), false)
  assert.equal(dentroDaRede('lixo', '172.19.0.0/16'), false)
  assert.deepEqual(lerDestino('host.docker.internal:8080'), { host: 'host.docker.internal', porta: 8080 })
  assert.throws(() => lerDestino('sem-porta'))
  assert.throws(() => lerDestino('x:99999'))
})
