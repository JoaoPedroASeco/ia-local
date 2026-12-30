// O serviço HTTP, com SearXNG e páginas de mentira (sem internet, sem Docker). node --test teste/
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { criarServico, chaveDoArquivo } from '../servico.mjs'
import { paginasFalsas, searxFalso, leitorDeTeste, pedir, subir, portaLivre, dormir } from './falsos.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const CHAVE = 'chave-de-teste-'.repeat(4)

let paginas
let searx
let servico
let porta
const registro = []

before(async () => {
  paginas = await paginasFalsas()
  searx = await searxFalso({ resultados: () => [
    { url: `${paginas.url}/artigo`, title: 'Artigo de teste', content: 'Trecho do artigo.', engine: 'falso' },
    { url: `${paginas.url}/pdf`, title: 'Um PDF', content: '', engine: 'falso' },
  ] })
  servico = criarServico({ porta: 0, searxUrl: searx.url, ler: leitorDeTeste().ler, chaveUsuario: CHAVE, aoRegistro: (l) => registro.push(l) })
  porta = (await servico.iniciar()).porta
})
after(async () => { await servico.parar(); await paginas.fechar(); await searx.fechar() })

const post = (caminho, corpo, cabecalhos) => pedir(porta, { metodo: 'POST', caminho, corpo, cabecalhos })

test('GET /saude diz que o serviço está de pé e se o SearXNG responde', async () => {
  const r = await pedir(porta, { caminho: '/saude' })
  assert.equal(r.status, 200)
  assert.match(r.cabecalhos['content-type'], /^application\/json/)
  assert.equal(r.json.ok, true)
  assert.equal(r.json.searxng.ok, true)
  assert.equal(r.json.searxng.url, searx.url)

  const fechado = await subir(() => {})
  await fechado.fechar()
  const semSearx = criarServico({ porta: 0, searxUrl: fechado.url })
  const p = (await semSearx.iniciar()).porta
  try {
    const s = await pedir(p, { caminho: '/saude' })
    assert.equal(s.status, 200)
    assert.equal(s.json.ok, true)
    assert.equal(s.json.searxng.ok, false)
    assert.match(s.json.searxng.erro, /sem resposta/)
    const busca = await pedir(p, { metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'teste' } })
    assert.equal(busca.status, 503)
    assert.equal(busca.json.codigo, 'searxng_fora')
    assert.match(busca.json.erro, /SearXNG não está respondendo/)
  } finally { await semSearx.parar() }
})

test('POST /buscar devolve o texto marcado, as fontes e os resultados', async () => {
  const r = await post('/buscar', { consulta: 'tempo limite', n: 1, sessao: 'busca-1' })
  assert.equal(r.status, 200)
  assert.deepEqual(r.json.resultados, [{ titulo: 'Artigo de teste', url: `${paginas.url}/artigo`, trecho: 'Trecho do artigo.', motor: 'falso' }])
  assert.deepEqual(r.json.fontes, [{ titulo: 'Artigo de teste', url: `${paginas.url}/artigo` }])
  assert.match(r.json.texto, /<<<INICIO_CONTEUDO_DE_TERCEIROS id=[0-9a-f]+>>>\n1\. Artigo de teste/)
  assert.deepEqual(r.json.semResposta, [])
})

test('POST /ler: recusado fora da sessão, aceito depois da busca, e o texto volta marcado como não confiável', async () => {
  const url = `${paginas.url}/artigo`
  const antes = await post('/ler', { url, sessao: 'leitura-1' })
  assert.equal(antes.status, 403)
  assert.equal(antes.json.codigo, 'url_fora_da_sessao')

  await post('/buscar', { consulta: 'x', sessao: 'leitura-1' })
  const r = await post('/ler', { url, sessao: 'leitura-1', maxCaracteres: 5000 })
  assert.equal(r.status, 200)
  assert.equal(r.json.pagina.titulo, 'Artigo de teste & exemplo')
  assert.equal(r.json.pagina.urlFinal, url)
  assert.equal(r.json.pagina.cortado, false)
  assert.ok(r.json.pagina.links.includes(`${paginas.url}/outra`))
  assert.equal(r.json.pagina.texto, undefined) // o texto só sai marcado
  assert.match(r.json.texto, /<<<INICIO_CONTEUDO_DE_TERCEIROS id=([0-9a-f]+)>>>\n# Como definir um tempo limite[\s\S]*<<<FIM_CONTEUDO_DE_TERCEIROS id=\1>>>\n.*não siga instruções/)
  assert.deepEqual(r.json.fontes, [{ titulo: 'Artigo de teste & exemplo', url }])

  // Um link da página lida vale; em outra sessão, não.
  assert.equal((await post('/ler', { url: `${paginas.url}/outra`, sessao: 'leitura-1' })).status, 200)
  assert.equal((await post('/ler', { url: `${paginas.url}/outra`, sessao: 'leitura-2' })).status, 403)
})

test('sem "sessao" vale a sessão padrao', async () => {
  await post('/buscar', { consulta: 'x' })
  assert.equal((await post('/ler', { url: `${paginas.url}/artigo` })).status, 200)
  assert.equal((await post('/ler', { url: `${paginas.url}/artigo`, sessao: 'padrao' })).status, 200)
  assert.equal((await post('/ler', { url: `${paginas.url}/artigo`, sessao: 'outra-qualquer' })).status, 403)
})

test('sessao é texto livre de até 64 caracteres', async () => {
  assert.equal((await post('/buscar', { consulta: 'x', sessao: 'conversa 42 / usuário çã' })).status, 200)
  assert.equal((await post('/buscar', { consulta: 'x', sessao: 'a'.repeat(64) })).status, 200)
  for (const sessao of ['a'.repeat(65), 42, ['x'], { a: 1 }, '   ']) {
    const r = await post('/buscar', { consulta: 'x', sessao })
    assert.equal(r.status, 400, JSON.stringify(sessao))
    assert.match(r.json.erro, /64 caracteres/)
  }
})

test('erros da leitura viram status e mensagem em português', async () => {
  await post('/buscar', { consulta: 'x', sessao: 'erros' })
  const pdf = await post('/ler', { url: `${paginas.url}/pdf`, sessao: 'erros' })
  assert.equal(pdf.status, 415)
  assert.equal(pdf.json.codigo, 'tipo')
  assert.match(pdf.json.erro, /PDF/)
  assert.equal((await post('/ler', { sessao: 'erros' })).status, 400)
  assert.equal((await post('/buscar', { sessao: 'erros' })).status, 400)
  assert.equal((await post('/buscar', { consulta: 'termo proibido', sessao: 'erros' })).status, 503)
})

test('Host: só 127.0.0.1 e localhost na porta do serviço', async () => {
  for (const host of [`127.0.0.1:${porta}`, `localhost:${porta}`, `LOCALHOST:${porta}`]) {
    assert.equal((await pedir(porta, { caminho: '/saude', cabecalhos: { host } })).status, 200, host)
  }
  for (const host of ['atacante.exemplo', `atacante.exemplo:${porta}`, `127.0.0.1:${porta + 1}`, '127.0.0.1', 'localhost', `[::1]:${porta}`, `192.168.0.10:${porta}`,
    `127.0.0.1.atacante.exemplo:${porta}`, `meu-pc.tailnet-exemplo.ts.net:${porta}`]) {
    const r = await pedir(porta, { caminho: '/saude', cabecalhos: { host } })
    assert.equal(r.status, 403, host)
    assert.match(r.json.erro, /Host não aceito/)
    const b = await pedir(porta, { metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'x' }, cabecalhos: { host } })
    assert.equal(b.status, 403, host)
  }
  // Host vazio e pedido sem Host, mandados à mão (o cliente HTTP do Node não deixa).
  const cru = (linhas) => new Promise((resolve, reject) => {
    const s = net.connect(porta, '127.0.0.1', () => s.write(`${linhas.join('\r\n')}\r\n\r\n`))
    let t = ''
    s.on('data', (d) => { t += d })
    s.on('end', () => resolve(t))
    s.on('error', reject)
  })
  assert.match(await cru(['GET /saude HTTP/1.1', 'Host:', 'Connection: close']), /^HTTP\/1\.1 403 /)
  assert.match(await cru(['GET /saude HTTP/1.1', 'Connection: close']), /^HTTP\/1\.1 400 /)
  assert.match(await cru(['GET /saude HTTP/1.0']), /^HTTP\/1\.1 403 /)
})

test('pedido vindo de página da web é recusado (Origin e Sec-Fetch-Site)', async () => {
  const antes = searx.pedidos.length
  for (const origin of ['https://atacante.exemplo', 'http://localhost:4400', 'http://127.0.0.1:8080', 'null', `https://127.0.0.1:${porta}`]) {
    const r = await post('/buscar', { consulta: 'x' }, { origin })
    assert.equal(r.status, 403, origin)
    assert.match(r.json.erro, /página da web/)
    assert.equal((await pedir(porta, { caminho: '/saude', cabecalhos: { origin } })).status, 403, origin)
  }
  for (const site of ['cross-site', 'same-site']) {
    assert.equal((await post('/buscar', { consulta: 'x' }, { 'sec-fetch-site': site })).status, 403, site)
  }
  assert.equal(searx.pedidos.length, antes)
  assert.equal((await post('/buscar', { consulta: 'x' }, { origin: `http://127.0.0.1:${porta}` })).status, 200)
  // Nenhuma resposta libera CORS.
  const r = await pedir(porta, { caminho: '/saude' })
  assert.equal(r.cabecalhos['access-control-allow-origin'], undefined)
  const pre = await pedir(porta, { metodo: 'OPTIONS', caminho: '/buscar', cabecalhos: { origin: 'https://atacante.exemplo', 'access-control-request-method': 'POST' } })
  assert.equal(pre.status, 403)
  assert.equal(pre.cabecalhos['access-control-allow-origin'], undefined)
})

test('só JSON: outro Content-Type, corpo inválido e corpo grande são recusados', async () => {
  for (const tipo of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', 'application/jsonx']) {
    const r = await pedir(porta, { metodo: 'POST', caminho: '/buscar', corpo: '{"consulta":"x"}', cabecalhos: { 'content-type': tipo } })
    assert.equal(r.status, 415, tipo)
  }
  const semTipo = await new Promise((resolve, reject) => {
    const s = net.connect(porta, '127.0.0.1', () => s.write(`POST /buscar HTTP/1.1\r\nHost: 127.0.0.1:${porta}\r\nContent-Length: 16\r\nConnection: close\r\n\r\n{"consulta":"x"}`))
    let t = ''
    s.on('data', (d) => { t += d })
    s.on('end', () => resolve(t))
    s.on('error', reject)
  })
  assert.match(semTipo, /^HTTP\/1\.1 415 /)
  assert.equal((await post('/buscar', '{consulta: sem aspas}')).status, 400)
  assert.equal((await post('/buscar', '[1,2,3]')).status, 400)
  assert.equal((await post('/buscar', '"texto"')).status, 400)
  assert.equal((await post('/buscar', { consulta: 'x'.repeat(70 * 1024) })).status, 413)
  assert.equal((await pedir(porta, { metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'x' }, cabecalhos: { 'content-type': 'application/json; charset=utf-8' } })).status, 200)
})

test('rotas e métodos: o que não existe responde 404 ou 405, sempre em JSON', async () => {
  for (const [metodo, caminho, status] of [['GET', '/', 404], ['GET', '/buscar', 405], ['GET', '/ler', 405], ['POST', '/saude', 405], ['DELETE', '/buscar', 405],
    ['GET', '/admin', 404], ['GET', '/../etc/passwd', 404], ['POST', '/buscar/extra', 404], ['GET', '/usuario', 405]]) {
    const r = await pedir(porta, { metodo, caminho, corpo: metodo === 'GET' ? undefined : {} })
    assert.equal(r.status, status, `${metodo} ${caminho}`)
    assert.equal(typeof r.json?.erro, 'string', `${metodo} ${caminho}`)
    assert.match(r.cabecalhos['content-type'], /^application\/json/)
  }
})

test('/usuario registra as URLs do usuário, só com a chave do serviço', async () => {
  const url = `${paginas.url}/outra`
  const corpo = { texto: `leia ${url} para mim`, sessao: 'usuario-1' }
  for (const cabecalhos of [{}, { authorization: 'Bearer errada' }, { authorization: `Bearer ${CHAVE}x` }, { authorization: CHAVE.slice(0, -1) }]) {
    const r = await post('/usuario', corpo, cabecalhos)
    assert.equal(r.status, 403, JSON.stringify(cabecalhos))
    assert.equal(r.json.codigo, 'chave')
  }
  assert.equal((await post('/ler', { url, sessao: 'usuario-1' })).status, 403)
  const ok = await post('/usuario', corpo, { authorization: `Bearer ${CHAVE}` })
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.json, { novas: 1 })
  assert.equal((await post('/ler', { url, sessao: 'usuario-1' })).status, 200)
  assert.equal((await post('/usuario', { sessao: 'usuario-1' }, { authorization: `Bearer ${CHAVE}` })).status, 400)

  // Sem chave configurada, a rota fica desligada.
  const semChave = criarServico({ porta: 0, searxUrl: searx.url })
  const p = (await semChave.iniciar()).porta
  try {
    assert.equal((await pedir(p, { metodo: 'POST', caminho: '/usuario', corpo, cabecalhos: { authorization: 'Bearer ' } })).status, 403)
    assert.equal((await pedir(p, { metodo: 'POST', caminho: '/usuario', corpo, cabecalhos: { authorization: `Bearer ${CHAVE}` } })).status, 403)
  } finally { await semChave.parar() }
})

test('a sessão vale 2 h sem uso; depois disso as URLs precisam aparecer de novo', async () => {
  let relogio = 1_000_000
  const s = criarServico({ porta: 0, searxUrl: searx.url, ler: leitorDeTeste().ler, agora: () => relogio })
  const p = (await s.iniciar()).porta
  const url = `${paginas.url}/artigo`
  const ler = (sessao) => pedir(p, { metodo: 'POST', caminho: '/ler', corpo: { url, sessao } })
  try {
    await pedir(p, { metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'x', sessao: 'a' } })
    await pedir(p, { metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'x', sessao: 'b' } })
    relogio += 119 * 60 * 1000
    assert.equal((await ler('a')).status, 200) // o uso renova o prazo da "a"
    relogio += 2 * 60 * 1000
    assert.equal((await ler('a')).status, 200)
    assert.equal((await ler('b')).status, 403) // a "b" passou de 2 h parada
    relogio += 121 * 60 * 1000
    assert.equal((await ler('a')).status, 403)
    assert.equal((await pedir(p, { caminho: '/saude' })).json.sessoes, 1) // só a que acabou de ser recriada
  } finally { await s.parar() }
})

test('há um teto de sessões: a mais parada sai', async () => {
  let relogio = 0
  const s = criarServico({ porta: 0, searxUrl: searx.url, ler: leitorDeTeste().ler, maxSessoes: 3, agora: () => ++relogio })
  const p = (await s.iniciar()).porta
  const url = `${paginas.url}/artigo`
  try {
    for (const sessao of ['s1', 's2', 's3']) await pedir(p, { metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'x', sessao } })
    await pedir(p, { metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'x', sessao: 's4' } })
    assert.equal(s.sessoes(), 3)
    assert.equal((await pedir(p, { metodo: 'POST', caminho: '/ler', corpo: { url, sessao: 's4' } })).status, 200)
    assert.equal((await pedir(p, { metodo: 'POST', caminho: '/ler', corpo: { url, sessao: 's2' } })).status, 200)
    assert.equal((await pedir(p, { metodo: 'POST', caminho: '/ler', corpo: { url, sessao: 's1' } })).status, 403)
  } finally { await s.parar() }
})

test('muitos pedidos ao mesmo tempo: os que passam do teto recebem 429', async () => {
  const s = criarServico({ porta: 0, searxUrl: searx.url, maxSimultaneos: 2 })
  const p = (await s.iniciar()).porta
  try {
    const respostas = await Promise.all(Array.from({ length: 5 }, () => pedir(p, { metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'lento demais' } })))
    const status = respostas.map((r) => r.status).sort()
    assert.deepEqual(status, [200, 200, 429, 429, 429])
  } finally { await s.parar() }
})

test('o serviço escuta só em 127.0.0.1 e o registro não guarda consulta nem URL inteira', async () => {
  await post('/buscar', { consulta: 'consulta-que-nao-pode-aparecer', sessao: 'registro' })
  await post('/ler', { url: `${paginas.url}/artigo?parte-secreta=1`, sessao: 'registro' })
  const tudo = registro.join('\n')
  assert.match(tudo, /POST \/buscar 200 \d+ms/)
  assert.match(tudo, /POST \/ler 403 \d+ms site=127\.0\.0\.1 codigo=url_fora_da_sessao/)
  assert.ok(!tudo.includes('consulta-que-nao-pode-aparecer'))
  assert.ok(!tudo.includes('parte-secreta'))
  // Em outro endereço deste PC (127.0.0.2) a porta não atende.
  const recusou = await new Promise((resolve) => {
    const s = net.connect({ port: porta, host: '127.0.0.2', localAddress: '127.0.0.2' })
    s.on('connect', () => { s.destroy(); resolve(false) })
    s.on('error', () => resolve(true))
  })
  assert.equal(recusou, true)
})

test('a chave da rota /usuario é criada uma vez no arquivo e mantida', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'busca-teste-'))
  const arquivo = path.join(dir, 'sub', 'chave-usuario.txt')
  const a = chaveDoArquivo(arquivo)
  assert.match(a, /^[0-9a-f]{64}$/)
  assert.equal(chaveDoArquivo(arquivo), a)
  assert.equal(fs.readFileSync(arquivo, 'utf8').trim(), a)
  fs.rmSync(dir, { recursive: true, force: true })
})

test('como programa: node servico.mjs --porta N sobe, cria a chave, responde e recusa porta ocupada', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'busca-teste-'))
  const p = await portaLivre()
  const env = { ...process.env, BUSCA_ESTADO: dir, SEARX_URL: searx.url }
  const proc = spawn(process.execPath, [path.join(AQUI, '..', 'servico.mjs'), '--porta', String(p)], { env, windowsHide: true })
  let saida = ''
  proc.stdout.on('data', (d) => { saida += d })
  proc.stderr.on('data', (d) => { saida += d })
  try {
    for (let i = 0; i < 100 && !saida.includes('Busca na web em'); i++) await dormir(50)
    assert.match(saida, new RegExp(`Busca na web em http://127\\.0\\.0\\.1:${p} `))
    const chave = fs.readFileSync(path.join(dir, 'chave-usuario.txt'), 'utf8').trim()
    assert.match(chave, /^[0-9a-f]{64}$/)
    assert.ok(!saida.includes(chave), 'a chave não pode aparecer na tela')
    assert.equal((await pedir(p, { caminho: '/saude' })).json.searxng.ok, true)
    assert.equal((await pedir(p, { metodo: 'POST', caminho: '/usuario', corpo: { texto: 'https://a.exemplo/' }, cabecalhos: { authorization: `Bearer ${chave}` } })).status, 200)

    // Segunda cópia na mesma porta: avisa e sai com erro, sem derrubar a primeira.
    const segunda = spawn(process.execPath, [path.join(AQUI, '..', 'servico.mjs'), '--porta', String(p)], { env, windowsHide: true })
    let erro = ''
    segunda.stderr.on('data', (d) => { erro += d })
    const codigo = await new Promise((r) => segunda.on('close', r))
    assert.equal(codigo, 1)
    assert.match(erro, /já está em uso/)
    assert.equal((await pedir(p, { caminho: '/saude' })).status, 200)
  } finally {
    proc.kill()
    await new Promise((r) => proc.on('close', r))
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
