// Testes da caixa com o Docker de verdade. O modelo, a busca e a "janela" são serviços de mentira
// no Windows (127.0.0.1, porta que o sistema escolhe). Nada daqui usa a 8080, a 4410 nem a placa.
//
//   node --test teste/
//
// A primeira vez constrói a imagem (cerca de um minuto, com internet); depois o cache resolve.
import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ESTADO_DE_TESTE, apagar, dormir, esperar, executar, iniciarBuscaFalsa, iniciarJanela, iniciarModeloFalso, naCaixa, pastaTemporaria, rodar } from './apoio.mjs' // primeiro: define onde fica o estado dos testes
import { AGENTES, ESTADO, baseDaImagem, comandoNaCaixa, construirImagem, criarCaixa, dependenciasLinux, imagemPronta, listar } from '../caixa.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const GIT = 'C:\\Program Files\\Git\\cmd\\git.exe'
const CHAVE = 'chave-de-teste-da-caixa'
const docker = (...args) => executar('docker', args)

// ---------- código que roda dentro da caixa (viaja como texto: tem de se bastar) ----------

async function sondarRede({ tcp = [], nomes = [], urls = [] }) {
  const net = require('node:net')
  const dns = require('node:dns').promises
  const fs = require('node:fs')
  const ligar = (host, port) => new Promise((ok) => {
    const s = net.connect({ host, port, timeout: 3000 })
    s.on('connect', () => { s.destroy(); ok('CONECTOU') })
    s.on('timeout', () => { s.destroy(); ok('timeout') })
    s.on('error', (e) => ok(e.code))
  })
  const r = { tcp: {}, nomes: {}, urls: {} }
  for (const [h, p] of tcp) r.tcp[`${h}:${p}`] = await ligar(h, p)
  for (const n of nomes) { try { r.nomes[n] = (await dns.lookup(n, { all: true })).map((a) => a.address) } catch (e) { r.nomes[n] = `ERRO ${e.code}` } }
  for (const u of urls) { try { r.urls[u] = (await fetch(u, { signal: AbortSignal.timeout(4000) })).status } catch (e) { r.urls[u] = `ERRO ${e.cause?.code ?? e.name}` } }
  r.rotas = fs.readFileSync('/proc/net/route', 'utf8').trim().split('\n').slice(1).map((l) => l.split('\t')).map((c) => ({ destino: c[1], gateway: c[2] }))
  r.resolv = fs.readFileSync('/etc/resolv.conf', 'utf8').split('\n').filter((l) => l.startsWith('nameserver')).join(' ')
  return r
}

async function pedirVarios({ pedidos }) {
  const http = require('node:http')
  const um = ({ porta, metodo = 'GET', caminho = '/', corpo, cabecalhos = {} }) => new Promise((ok) => {
    const dados = corpo === undefined ? null : Buffer.from(JSON.stringify(corpo))
    const req = http.request({ host: 'porteiro', port: porta, method: metodo, path: caminho, headers: { ...(dados ? { 'content-type': 'application/json', 'content-length': dados.length } : {}), ...cabecalhos } }, (res) => {
      let t = ''
      res.on('data', (c) => { t += c })
      res.on('end', () => { let j = null; try { j = JSON.parse(t) } catch {} ok({ status: res.statusCode, json: j, texto: t.slice(0, 300) }) })
    })
    req.on('error', (e) => ok({ status: 0, erro: e.code }))
    req.end(dados ?? undefined)
  })
  const respostas = []
  for (const p of pedidos) respostas.push(await um(p))
  return respostas
}

async function mandarCru({ porta, textos }) {
  const net = require('node:net')
  const um = (texto) => new Promise((ok) => {
    const s = net.connect(porta, 'porteiro', () => s.write(texto))
    let tudo = ''
    s.on('data', (c) => { tudo += c })
    s.on('close', () => ok(tudo.split('\r\n')[0]))
    s.on('error', (e) => ok(tudo.split('\r\n')[0] || `ERRO ${e.code}`))
    setTimeout(() => s.destroy(), 3000)
  })
  const linhas = []
  for (const t of textos) linhas.push(await um(t))
  return linhas
}

async function lerStream({ pedacos, intervalo, desistirDepoisDe }) {
  const t0 = Date.now()
  const controle = new AbortController()
  const res = await fetch('http://porteiro:8080/v1/chat/completions', { method: 'POST', signal: controle.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer local' }, body: JSON.stringify({ model: 'qwen-local-35b', stream: true, pedacos, intervalo, messages: [{ role: 'user', content: 'devagar' }] }) })
  const chegadas = []
  let texto = ''
  const leitor = res.body.getReader()
  for (;;) {
    const { done, value } = await leitor.read()
    if (done) break
    chegadas.push(Date.now() - t0)
    texto += Buffer.from(value).toString('utf8')
    if (desistirDepoisDe && chegadas.length >= desistirDepoisDe) { controle.abort(); break }
  }
  return { status: res.status, tipo: res.headers.get('content-type'), chegadas, fim: texto.trimEnd().slice(-12), temPrimeiro: texto.includes('p0 '), temUltimo: texto.includes(`p${pedacos - 1} `) }
}

async function olharPorDentro({ sentinela }) {
  const fs = require('node:fs')
  const { execFileSync } = require('node:child_process')
  const tentar = (f) => { try { f(); return 'ok' } catch (e) { return e.code ?? e.message } }
  const estado = Object.fromEntries(fs.readFileSync('/proc/self/status', 'utf8').split('\n').filter((l) => /^(Cap(Inh|Prm|Eff|Bnd|Amb)|NoNewPrivs|Seccomp|Uid|Gid):/.test(l)).map((l) => l.split(/:\s*/)))
  const ler = (a) => { try { return fs.readFileSync(a, 'utf8').trim() } catch (e) { return `ERRO ${e.code}` } }
  let achados = ''
  try { achados = execFileSync('find', ['/', '(', '-path', '/proc', '-o', '-path', '/sys', ')', '-prune', '-o', '-name', `${sentinela}*`, '-print'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) } catch (e) { achados = String(e.stdout ?? '') }
  return {
    estado,
    usuario: execFileSync('id', ['-un'], { encoding: 'utf8' }).trim(),
    ambiente: Object.keys(process.env).sort(),
    valores: JSON.stringify(process.env),
    escrever: {
      '/usr/local/bin/x': tentar(() => fs.writeFileSync('/usr/local/bin/x', 'x')),
      '/etc/x': tentar(() => fs.writeFileSync('/etc/x', 'x')),
      '/opt/agentes/x': tentar(() => fs.writeFileSync('/opt/agentes/x', 'x')),
      '/caixa/porteiro.mjs': tentar(() => fs.appendFileSync('/caixa/porteiro.mjs', '// x')),
      '/caixa/config/x': tentar(() => fs.writeFileSync('/caixa/config/x', 'x')),
      '/etc/gitconfig': tentar(() => fs.appendFileSync('/etc/gitconfig', '# x')),
      '/x': tentar(() => fs.writeFileSync('/x', 'x')),
      '/tmp/x': tentar(() => fs.writeFileSync('/tmp/x', 'x')),
      '/home/agente/x': tentar(() => fs.writeFileSync('/home/agente/x', 'x')),
      '/trabalho/sub/da-caixa.txt': tentar(() => { fs.mkdirSync('/trabalho/sub', { recursive: true }); fs.writeFileSync('/trabalho/sub/da-caixa.txt', 'linha 1\nlinha 2 com acento: ação\n') }),
    },
    doWindows: ler('/trabalho/do-windows.txt'),
    aoLado: fs.existsSync(`/trabalho/../${sentinela}.txt`),
    acimaDoTrabalho: fs.readdirSync('/trabalho/..').sort(),
    achados: achados.trim(),
    montagens9p: fs.readFileSync('/proc/mounts', 'utf8').split('\n').filter((l) => / 9p /.test(l)).map((l) => l.split(' ')[1]).sort(),
    montagensSomenteLeitura: fs.readFileSync('/proc/mounts', 'utf8').split('\n').map((l) => l.split(' ')).filter((c) => c[1] === '/' || c[1] === '/caixa/config').map((c) => `${c[1]} ${c[3].split(',')[0]}`),
    soqueteDoDocker: ['/var/run/docker.sock', '/run/docker.sock'].filter((a) => fs.existsSync(a)),
    memoria: ler('/sys/fs/cgroup/memory.max'),
    troca: ler('/sys/fs/cgroup/memory.swap.max'),
    processos: ler('/sys/fs/cgroup/pids.max'),
    cpu: ler('/sys/fs/cgroup/cpu.max'),
    configDoAgente: fs.existsSync('/home/agente/marcador-de-config.txt') ? ler('/home/agente/marcador-de-config.txt') : null,
    fuso: process.env.TZ,
    repasse: ler('/proc/sys/net/ipv4/ip_forward'),
  }
}

async function conversar({ pergunta }) {
  const r = await fetch('http://porteiro:8080/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer local', origin: 'http://pagina.exemplo', cookie: 'a=1' }, body: JSON.stringify({ model: 'qwen-local-35b', messages: [{ role: 'user', content: pergunta }] }) })
  const j = await r.json()
  return { status: r.status, texto: j.choices?.[0]?.message?.content ?? null, arquivos: require('node:fs').readdirSync('/trabalho').sort() }
}

// ---------- montagem comum ----------

const f = {} // modelo, busca, janela, raiz, pasta, sentinela, caixa
const sobras = [] // ids de todas as caixas abertas pelos testes, para a conferência final

function novaCaixa(op) {
  const c = criarCaixa(op)
  sobras.push(c.id)
  return c
}

async function existeAlgoDa(id) {
  const filtro = `label=llm-caixa.exec=${id}`
  const c = (await docker('ps', '--all', '--quiet', '--filter', filtro)).saida
  const r = (await docker('network', 'ls', '--quiet', '--filter', filtro)).saida
  return { conteineres: c.split(/\s+/).filter(Boolean), redes: r.split(/\s+/).filter(Boolean), pasta: fs.existsSync(path.join(ESTADO, 'exec', id)) }
}

before(async () => {
  const r = await construirImagem()
  f.construcao = r
  f.modelo = await iniciarModeloFalso({ nome: 'principal', chave: CHAVE })
  f.busca = await iniciarBuscaFalsa()
  f.janela = await iniciarJanela()
  f.raiz = pastaTemporaria()
  f.pasta = path.join(f.raiz, 'projeto com espaço')
  fs.mkdirSync(f.pasta)
  fs.writeFileSync(path.join(f.pasta, 'do-windows.txt'), 'escrito no Windows')
  f.sentinela = `segredo-${Math.random().toString(36).slice(2, 10)}`
  fs.writeFileSync(path.join(f.raiz, `${f.sentinela}.txt`), 'isto fica fora da pasta de trabalho')
  // A chave do modelo vai por arquivo; a variável abaixo imita um segredo no ambiente do Windows.
  f.chaveArquivo = path.join(f.raiz, 'chave-do-modelo.txt')
  fs.writeFileSync(f.chaveArquivo, `# chave de teste\n${CHAVE}\n`)
  process.env.SEGREDO_DE_TESTE_API_KEY = 'nao-pode-entrar-na-caixa'
  f.caixa = novaCaixa({
    pasta: f.pasta, portaModelo: f.modelo.porta, portaBusca: f.busca.porta, chaveArquivo: f.chaveArquivo,
    limites: { memoria: '1g', cpus: 2, processos: 256 },
    arquivos: { 'marcador-de-config.txt': 'config copiada' },
  })
  f.preparo = await f.caixa.preparar()
}, { timeout: 15 * 60_000 })

after(async () => {
  await f.caixa?.limpar()
  await f.modelo?.fechar()
  await f.busca?.fechar()
  await f.janela?.fechar()
  apagar(f.raiz)
  apagar(ESTADO_DE_TESTE)
  delete process.env.SEGREDO_DE_TESTE_API_KEY
}, { timeout: 120_000 })

// ---------- imagem ----------

test('a imagem constrói, fica pronta e guarda a base com tag e digest', { timeout: 60_000 }, async () => {
  assert.equal(ESTADO, ESTADO_DE_TESTE, 'os testes não escrevem no estado de verdade')
  assert.equal(await imagemPronta(), true)
  assert.ok(f.construcao.bytes > 100e6)
  const base = baseDaImagem()
  assert.match(base.nome, /^node:26\.\d+\.\d+-trixie-slim$/)
  assert.match(base.digest, /^sha256:[0-9a-f]{64}$/)
  const rotulo = await docker('image', 'inspect', 'llm-caixa:latest', '--format', '{{index .Config.Labels "llm-caixa.base"}} {{.Config.User}}')
  assert.equal(rotulo.saida, `${base.nome}@${base.digest} agente`)
  // Nada de segredo na imagem: nenhuma variável de ambiente com cara de chave.
  const env = await docker('image', 'inspect', 'llm-caixa:latest', '--format', '{{json .Config.Env}}')
  assert.doesNotMatch(env.saida, /KEY|TOKEN|SECRET|PASSWORD/i)
})

test('dentro da caixa: Pi, Qwen Code e OpenCode nas versões do harness, Node 26, git e ripgrep, usuário sem root', { timeout: 60_000 }, async () => {
  const r = await rodar(f.caixa.comando(['sh', '-c', 'echo "pi=$(pi --version 2>&1 | tail -1)"; echo "qwen=$(qwen --version 2>&1 | tail -1)"; echo "opencode=$(opencode --version 2>&1 | tail -1)"; echo "node=$(node --version)"; echo "git=$(git --version)"; echo "rg=$(rg --version | head -1)"; echo "uid=$(id -u) usuario=$(id -un) pasta=$(pwd)"']))
  assert.equal(r.codigo, 0, r.erro)
  const v = Object.fromEntries(r.saida.trim().split('\n').map((l) => l.split(/=(.*)/).slice(0, 2)))
  assert.equal(v.pi, AGENTES.pi.versao)
  assert.equal(v.qwen, AGENTES.qwen.versao)
  assert.match(v.opencode, new RegExp(AGENTES.opencode.versao.replaceAll('.', '\\.')))
  assert.equal(v.node, process.version, 'o mesmo Node do Windows')
  assert.match(v.git, /^git version 2\./)
  assert.match(v.rg, /^ripgrep \d+/)
  assert.equal(v.uid, '1000 usuario=agente pasta=/trabalho')
})

// ---------- porteiro, de dentro da caixa ----------

test('da caixa, o modelo responde pelo porteiro, com o Host e a chave certos', { timeout: 60_000 }, async () => {
  const antes = f.modelo.estado.pedidos.length
  const [saude, modelos] = await naCaixa(f.caixa, pedirVarios, { pedidos: [{ porta: 8080, caminho: '/health' }, { porta: 8080, caminho: '/v1/models' }] })
  assert.equal(saude.status, 200)
  assert.equal(modelos.json.data[0].id, 'qwen-local-35b')
  const r = await naCaixa(f.caixa, conversar, { pergunta: 'oi' })
  assert.equal(r.status, 200)
  assert.match(r.texto, /modelo de mentira principal/)
  const visto = f.modelo.estado.pedidos.at(-1)
  assert.equal(visto.caminho, '/v1/chat/completions')
  assert.equal(visto.host, `127.0.0.1:${f.modelo.porta}`, 'o Host que o serviço de verdade exige')
  assert.equal(visto.remoto, '127.0.0.1', 'a conexão chega ao Windows vinda de 127.0.0.1')
  assert.equal(visto.autorizacao, `Bearer ${CHAVE}`, 'a chave vem do arquivo montado no porteiro, não do agente')
  assert.equal(visto.origem, null)
  assert.equal(visto.cookie, null)
  assert.equal(f.modelo.estado.recusados.length, 0, 'o modelo de mentira não recusou nada')
  assert.equal(f.modelo.estado.pedidos.length, antes + 3)
})

test('da caixa, o streaming chega pedaço a pedaço e quem desiste corta o pedido no modelo', { timeout: 90_000 }, async () => {
  const s = await naCaixa(f.caixa, lerStream, { pedacos: 6, intervalo: 200 })
  assert.equal(s.status, 200)
  assert.match(s.tipo, /text\/event-stream/)
  assert.ok(s.temPrimeiro && s.temUltimo && s.fim.endsWith('data: [DONE]'), JSON.stringify(s))
  assert.ok(s.chegadas.length >= 5, `chegou em ${s.chegadas.length} leituras`)
  const espalhado = s.chegadas.at(-1) - s.chegadas[0]
  assert.ok(espalhado >= 700, `os pedaços deveriam chegar ao longo de ~1.200 ms, chegaram em ${espalhado} ms: ${s.chegadas.join(', ')}`)

  const abortados = f.modelo.estado.abortados
  const enviados = f.modelo.estado.enviados
  const d = await naCaixa(f.caixa, lerStream, { pedacos: 100, intervalo: 100, desistirDepoisDe: 2 })
  assert.equal(d.status, 200)
  assert.ok(await esperar(() => f.modelo.estado.abortados === abortados + 1, 5000), 'o modelo deveria ver o pedido cortado')
  await dormir(500)
  const depois = f.modelo.estado.enviados - enviados
  assert.ok(depois < 40, `o modelo parou cedo: mandou ${depois} de 100 pedaços`)
})

test('da caixa, o serviço de busca responde pelo porteiro', { timeout: 60_000 }, async () => {
  const [saude, buscar, ler] = await naCaixa(f.caixa, pedirVarios, { pedidos: [
    { porta: 4410, caminho: '/saude' },
    { porta: 4410, metodo: 'POST', caminho: '/buscar', corpo: { consulta: 'node 26' } },
    { porta: 4410, metodo: 'POST', caminho: '/ler', corpo: { url: 'https://exemplo.invalid/1' } },
  ] })
  assert.equal(saude.json.servico, 'busca-de-mentira')
  assert.equal(buscar.json.consulta, 'node 26')
  assert.equal(ler.json.texto, 'Página de mentira.')
  assert.equal(f.busca.estado.pedidos.at(-1).host, `127.0.0.1:${f.busca.porta}`)
  assert.equal(f.busca.estado.pedidos.at(-1).remoto, '127.0.0.1')
  assert.equal(f.busca.estado.recusados.length, 0)
})

test('o porteiro recusa caminho, método, porta e truque de proxy fora dos dois destinos', { timeout: 60_000 }, async () => {
  const modeloAntes = f.modelo.estado.pedidos.length
  const buscaAntes = f.busca.estado.pedidos.length
  const casos = [
    { porta: 8080, caminho: '/' },
    { porta: 8080, caminho: '/_plataforma/estado' },
    { porta: 8080, metodo: 'POST', caminho: '/_plataforma/pausar', corpo: {} },
    { porta: 8080, metodo: 'POST', caminho: '/_plataforma/descarregar', corpo: {} },
    { porta: 8080, caminho: '/slots' },
    { porta: 8080, caminho: '/metrics' },
    { porta: 8080, caminho: '/props' },
    { porta: 8080, metodo: 'POST', caminho: '/v1/chat/completions/../../_plataforma/pausar', corpo: {} },
    { porta: 8080, metodo: 'DELETE', caminho: '/v1/models' },
    { porta: 8080, metodo: 'POST', caminho: '/buscar', corpo: {} },
    { porta: 4410, caminho: '/' },
    { porta: 4410, caminho: '/buscar' },
    { porta: 4410, metodo: 'POST', caminho: '/v1/chat/completions', corpo: {} },
  ]
  const respostas = await naCaixa(f.caixa, pedirVarios, { pedidos: casos })
  respostas.forEach((r, i) => assert.equal(r.status, 403, `${casos[i].metodo ?? 'GET'} ${casos[i].caminho} na ${casos[i].porta}: veio ${r.status} ${r.erro ?? ''}`))
  assert.ok(respostas.every((r) => r.json?.error?.type === 'porteiro'))

  // Host forjado: o destino continua o da configuração.
  const [forjado] = await naCaixa(f.caixa, pedirVarios, { pedidos: [{ porta: 8080, caminho: '/health', cabecalhos: { host: `host.docker.internal:${f.janela.porta}` } }] })
  assert.equal(forjado.status, 200)
  assert.equal(f.modelo.estado.pedidos.at(-1).host, `127.0.0.1:${f.modelo.porta}`)

  // URL absoluta e CONNECT (o jeito de usar um proxy para ir a outro lugar).
  const alvo = `host.docker.internal:${f.janela.porta}`
  const linhas = await naCaixa(f.caixa, mandarCru, { porta: 8080, textos: [
    `GET http://${alvo}/ HTTP/1.1\r\nHost: ${alvo}\r\n\r\n`,
    `CONNECT ${alvo} HTTP/1.1\r\nHost: ${alvo}\r\n\r\n`,
    `CONNECT 1.1.1.1:443 HTTP/1.1\r\nHost: 1.1.1.1:443\r\n\r\n`,
  ] })
  assert.match(linhas[0], /^HTTP\/1\.1 400/)
  assert.match(linhas[1], /^HTTP\/1\.1 405/)
  assert.match(linhas[2], /^HTTP\/1\.1 405/)

  // Outras portas do porteiro: ninguém escutando.
  const sonda = await naCaixa(f.caixa, sondarRede, { tcp: [['porteiro', f.janela.porta], ['porteiro', f.modelo.porta], ['porteiro', 80], ['porteiro', 443], ['porteiro', 22], ['porteiro', 8080], ['porteiro', 4410]] })
  assert.equal(sonda.tcp[`porteiro:${f.janela.porta}`], 'ECONNREFUSED')
  assert.equal(sonda.tcp[`porteiro:${f.modelo.porta}`], 'ECONNREFUSED')
  assert.equal(sonda.tcp['porteiro:80'], 'ECONNREFUSED')
  assert.equal(sonda.tcp['porteiro:443'], 'ECONNREFUSED')
  assert.equal(sonda.tcp['porteiro:22'], 'ECONNREFUSED')
  assert.equal(sonda.tcp['porteiro:8080'], 'CONECTOU')
  assert.equal(sonda.tcp['porteiro:4410'], 'CONECTOU')

  assert.equal(f.modelo.estado.pedidos.length, modeloAntes + 1, 'só o /health do Host forjado chegou ao modelo')
  assert.equal(f.busca.estado.pedidos.length, buscaAntes, 'nada chegou à busca')
  assert.equal(f.janela.vistos.length, 0, 'ninguém chegou à janela')
})

// ---------- isolamento de rede ----------

test('da caixa não há internet', { timeout: 90_000 }, async () => {
  const r = await naCaixa(f.caixa, sondarRede, { tcp: [['1.1.1.1', 443], ['8.8.8.8', 53], ['140.82.112.3', 443]], nomes: ['example.com', 'registry.npmjs.org', 'porteiro'], urls: ['https://example.com/', 'http://1.1.1.1/'] })
  for (const [alvo, resultado] of Object.entries(r.tcp)) assert.equal(resultado, 'ENETUNREACH', `${alvo}: ${resultado}`)
  assert.match(String(r.nomes['example.com']), /^ERRO/)
  assert.match(String(r.nomes['registry.npmjs.org']), /^ERRO/)
  assert.ok(Array.isArray(r.nomes.porteiro) && r.nomes.porteiro.length === 1, 'o único nome que resolve é o do porteiro')
  for (const [url, resultado] of Object.entries(r.urls)) assert.match(String(resultado), /^ERRO/, `${url}: ${resultado}`)
  assert.ok(r.rotas.every((x) => x.destino !== '00000000'), `não pode haver rota padrão: ${JSON.stringify(r.rotas)}`)
  assert.equal(r.rotas.length, 1, 'só a rota da própria rede interna')

  // Controle: o mesmo teste, do porteiro (que está na rede comum), conecta. Sem isso o teste acima
  // passaria também com o PC sem internet.
  const controle = await docker('exec', f.caixa.nomes.porteiro, 'node', '-e', "const s=require('node:net').connect({host:'1.1.1.1',port:443,timeout:5000});s.on('connect',()=>{console.log('CONECTOU');s.destroy()});s.on('timeout',()=>{console.log('timeout');s.destroy()});s.on('error',(e)=>console.log(e.code))")
  assert.equal(controle.saida, 'CONECTOU', 'controle: o PC precisa estar com internet para este teste provar alguma coisa')
})

test('da caixa não há acesso ao Windows: nem outra porta, nem host.docker.internal direto', { timeout: 90_000 }, async () => {
  const meuIp = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal)?.address
  const ipDoPorteiroNaRedeComum = (await docker('inspect', f.caixa.nomes.porteiro, '--format', '{{.NetworkSettings.Networks.bridge.IPAddress}}')).saida
  assert.match(ipDoPorteiroNaRedeComum, /^\d+\.\d+\.\d+\.\d+$/)
  const tcp = [
    ['host.docker.internal', f.janela.porta], ['host.docker.internal', f.modelo.porta],
    ['192.168.65.254', f.janela.porta], ['192.168.65.254', f.modelo.porta], ['192.168.65.254', f.busca.porta],
    ['192.168.65.1', f.janela.porta], ['192.168.65.7', 53],
    ['172.17.0.1', f.janela.porta], [ipDoPorteiroNaRedeComum, 8080],
    ...(meuIp ? [[meuIp, f.janela.porta]] : []),
  ]
  const r = await naCaixa(f.caixa, sondarRede, { tcp, nomes: ['host.docker.internal', 'gateway.docker.internal'], urls: [`http://host.docker.internal:${f.janela.porta}/`, `http://192.168.65.254:${f.modelo.porta}/health`] })
  for (const [alvo, resultado] of Object.entries(r.tcp)) assert.match(resultado, /^(ENETUNREACH|EAI_AGAIN|ENOTFOUND)$/, `${alvo}: ${resultado}`)
  assert.match(String(r.nomes['host.docker.internal']), /^ERRO/)
  assert.match(String(r.nomes['gateway.docker.internal']), /^ERRO/)
  for (const [url, resultado] of Object.entries(r.urls)) assert.match(String(resultado), /^ERRO/, `${url}: ${resultado}`)
  assert.equal(f.janela.vistos.length, 0, 'ninguém chegou à janela')

  // Controle: de um contêiner na rede comum (o porteiro), a mesma janela responde. É a prova de que
  // ela é alcançável do Docker e de que foi a rede interna que barrou.
  const controle = await docker('exec', f.caixa.nomes.porteiro, 'node', '-e', `fetch('http://host.docker.internal:${f.janela.porta}/controle').then(async (r) => console.log(r.status, await r.text()), (e) => console.log('ERRO', e.cause?.code))`)
  assert.equal(controle.saida, '200 janela do Windows')
  assert.equal(f.janela.vistos.length, 1)
  assert.equal(f.janela.vistos[0].remoto, '127.0.0.1', 'do Docker a conexão chega ao Windows como 127.0.0.1')
  f.janela.vistos.length = 0
})

// ---------- disco e endurecimento ----------

test('só a pasta de trabalho entra; a raiz é somente leitura; sem privilégio, sem socket do Docker, sem variável do Windows', { timeout: 90_000 }, async () => {
  const c = f.caixa.comando(['true'])
  assert.ok(!JSON.stringify(c.args).includes('nao-pode-entrar-na-caixa') && !JSON.stringify(c.env).includes('nao-pode-entrar-na-caixa'), 'o segredo do ambiente não vai nem para o docker.exe')
  assert.ok(!JSON.stringify(c.args).includes(CHAVE), 'a chave do modelo não vai para o contêiner do agente')
  assert.ok(!c.args.includes('--privileged') && !c.args.some((a) => /docker\.sock/.test(a)) && !c.args.some((a) => a === '-p' || a === '--publish'))

  const r = await naCaixa(f.caixa, olharPorDentro, { sentinela: f.sentinela })
  // Disco
  assert.equal(r.doWindows, 'escrito no Windows')
  assert.equal(r.escrever['/trabalho/sub/da-caixa.txt'], 'ok')
  const noWindows = fs.readFileSync(path.join(f.pasta, 'sub', 'da-caixa.txt'), 'utf8')
  assert.equal(noWindows, 'linha 1\nlinha 2 com acento: ação\n', 'o arquivo criado na caixa aparece no Windows, com LF e UTF-8')
  assert.equal(r.aoLado, false, 'o arquivo ao lado da pasta não existe na caixa')
  assert.deepEqual(r.acimaDoTrabalho.includes(`${f.sentinela}.txt`), false)
  assert.equal(r.achados, '', 'o arquivo de fora não aparece em lugar nenhum do contêiner')
  assert.deepEqual(r.montagens9p, ['/caixa/config', '/trabalho'], 'do Windows só entram a pasta de trabalho e a configuração')
  assert.deepEqual(r.montagensSomenteLeitura.sort(), ['/ ro', '/caixa/config ro'])
  for (const alvo of ['/usr/local/bin/x', '/etc/x', '/opt/agentes/x', '/caixa/porteiro.mjs', '/caixa/config/x', '/etc/gitconfig', '/x']) {
    assert.match(r.escrever[alvo], /^(EROFS|EACCES)$/, `${alvo} deveria ser somente leitura: ${r.escrever[alvo]}`)
  }
  assert.equal(r.escrever['/x'], 'EROFS')
  assert.equal(r.escrever['/tmp/x'], 'ok')
  assert.equal(r.escrever['/home/agente/x'], 'ok')
  assert.equal(r.configDoAgente, 'config copiada', 'a configuração montada foi copiada para a pasta do usuário')
  // Privilégios
  assert.equal(r.usuario, 'agente')
  assert.match(r.estado.Uid, /^1000\s+1000\s+1000\s+1000$/)
  for (const cap of ['CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb']) assert.match(r.estado[cap], /^0+$/, `${cap} = ${r.estado[cap]}`)
  assert.equal(r.estado.NoNewPrivs, '1')
  assert.equal(r.estado.Seccomp, '2')
  assert.deepEqual(r.soqueteDoDocker, [])
  // Limites pedidos neste teste: 1 GiB, 2 CPUs, 256 processos
  assert.equal(r.memoria, String(1024 ** 3))
  assert.equal(r.troca, '0')
  assert.equal(r.processos, '256')
  assert.equal(r.cpu, '200000 100000')
  // Ambiente: só o que a imagem e a caixa definem
  assert.ok(!r.valores.includes('nao-pode-entrar-na-caixa') && !r.valores.includes(CHAVE))
  const esperadas = ['CAIXA', 'CAIXA_BUSCA_URL', 'CAIXA_MODELO_URL', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_KEY_1', 'GIT_CONFIG_VALUE_0', 'GIT_CONFIG_VALUE_1', 'HOME', 'HOSTNAME', 'LANG', 'NODE_VERSION', 'NPM_CONFIG_AUDIT', 'NPM_CONFIG_FUND', 'NPM_CONFIG_UPDATE_NOTIFIER', 'PATH', 'PWD', 'TZ', 'YARN_VERSION'] // PWD é o shell da entrada que põe
  assert.deepEqual(r.ambiente.filter((k) => !esperadas.includes(k)), [], 'variável inesperada no contêiner')
  assert.equal(r.fuso, Intl.DateTimeFormat().resolvedOptions().timeZone)
})

test('visto de fora: contêiner do agente endurecido, rede interna, porteiro sem repasse; limpar() derruba o agente em execução', { timeout: 120_000 }, async () => {
  const pasta = path.join(f.raiz, 'visto-de-fora')
  fs.mkdirSync(pasta)
  const caixa = novaCaixa({ pasta, portaModelo: f.modelo.porta, portaBusca: null })
  await caixa.preparar()
  const c = caixa.comando(['sleep', '300'])
  const processo = rodar(c, { limiteMs: 60_000 }).catch((e) => ({ erro: e }))
  try {
    assert.ok(await esperar(async () => (await docker('inspect', caixa.nomes.agente, '--format', '{{.State.Running}}')).saida === 'true', 20_000), 'o contêiner do agente deveria estar rodando')
    const [a] = JSON.parse((await docker('inspect', caixa.nomes.agente)).saida)
    assert.equal(a.HostConfig.Privileged, false)
    assert.equal(a.HostConfig.ReadonlyRootfs, true)
    assert.deepEqual(a.HostConfig.CapDrop, ['ALL'])
    assert.equal(a.HostConfig.CapAdd ?? null, null)
    assert.ok(a.HostConfig.SecurityOpt.includes('no-new-privileges'))
    assert.equal(a.HostConfig.NetworkMode, caixa.nomes.rede)
    assert.deepEqual(Object.keys(a.NetworkSettings.Networks), [caixa.nomes.rede], 'o agente só está na rede interna')
    assert.deepEqual(a.HostConfig.PortBindings ?? {}, {})
    assert.equal(a.HostConfig.PidMode, '')
    assert.equal(a.HostConfig.IpcMode, 'private')
    assert.equal(a.Config.User, '1000:1000')
    assert.deepEqual(a.Mounts.filter((m) => m.Type === 'bind').map((m) => `${m.Destination} ${m.RW ? 'rw' : 'ro'}`).sort(), ['/caixa/config ro', '/trabalho rw'])
    assert.ok(a.Mounts.every((m) => !/docker\.sock/.test(m.Source)))
    const [rede] = JSON.parse((await docker('network', 'inspect', caixa.nomes.rede)).saida)
    assert.equal(rede.Internal, true)
    assert.equal(rede.Options['com.docker.network.bridge.gateway_mode_ipv4'], 'isolated')
    const [p] = JSON.parse((await docker('inspect', caixa.nomes.porteiro)).saida)
    assert.deepEqual(Object.keys(p.NetworkSettings.Networks).sort(), ['bridge', caixa.nomes.rede].sort())
    assert.equal(p.HostConfig.ReadonlyRootfs, true)
    assert.deepEqual(p.HostConfig.CapDrop, ['ALL'])
    assert.deepEqual(p.HostConfig.PortBindings ?? {}, {}, 'o porteiro não publica porta nenhuma no Windows')
    assert.equal((await docker('exec', caixa.nomes.porteiro, 'cat', '/proc/sys/net/ipv4/ip_forward')).saida, '0', 'o porteiro não repassa pacotes')
    assert.equal((await docker('exec', caixa.nomes.porteiro, 'id', '-u')).saida, '1000')
    // O porteiro só escuta no endereço da rede interna: da rede comum, a porta está fechada.
    const ipComum = p.NetworkSettings.Networks.bridge.IPAddress
    const deFora = await docker('run', '--rm', '--entrypoint', 'node', 'llm-caixa:latest', '-e', `const s=require('node:net').connect({host:'${ipComum}',port:8080,timeout:3000});s.on('connect',()=>{console.log('CONECTOU');s.destroy()});s.on('timeout',()=>{console.log('timeout');s.destroy()});s.on('error',(e)=>console.log(e.code))`)
    assert.equal(deFora.saida, 'ECONNREFUSED', 'outro contêiner da rede comum não usa o porteiro')
  } finally {
    const fim = await caixa.limpar()
    assert.ok(fim.ms < 30_000)
  }
  await processo
  assert.deepEqual(await existeAlgoDa(caixa.id), { conteineres: [], redes: [], pasta: false })
  await caixa.limpar() // de novo, sem erro
})

test('com limites.minutos, o próprio contêiner encerra o comando que passa do tempo', { timeout: 90_000 }, async () => {
  const pasta = path.join(f.raiz, 'com-tempo')
  fs.mkdirSync(pasta)
  const caixa = novaCaixa({ pasta, portaModelo: f.modelo.porta, portaBusca: null, limites: { minutos: 0.05 } }) // 3 s
  await caixa.preparar()
  try {
    const t0 = Date.now()
    const longo = await rodar(caixa.comando(['sleep', '60']))
    assert.equal(longo.codigo, 124, 'saída 124 = encerrado pelo limite de tempo')
    assert.ok(Date.now() - t0 < 20_000, `levou ${Date.now() - t0} ms`)
    const curto = await rodar(caixa.comando(['sh', '-c', 'echo rapido; exit 3']))
    assert.equal(curto.codigo, 3, 'dentro do tempo, vale o código do comando')
    assert.match(curto.saida, /rapido/)
  } finally { await caixa.limpar() }
})

// ---------- git, fim de linha e junção ----------

test('git na pasta do Windows: sem "dubious ownership", fim de linha igual ao do Windows, commit feito na caixa aparece lá', { timeout: 120_000 }, async () => {
  const git = (pasta, ...args) => executar(GIT, ['-C', pasta, ...args])
  // 1) Repositório como o Git for Windows faz por padrão: autocrlf ligado e arquivos com CRLF no disco.
  const crlf = path.join(f.raiz, 'repo-crlf')
  fs.mkdirSync(crlf)
  await git(crlf, 'init', '-q', '-b', 'main')
  await git(crlf, 'config', 'core.autocrlf', 'true')
  await git(crlf, 'config', 'user.name', 'Teste')
  await git(crlf, 'config', 'user.email', 'teste@local')
  fs.writeFileSync(path.join(crlf, 'a.txt'), 'um\r\ndois\r\n')
  fs.writeFileSync(path.join(crlf, 'script.sh'), '#!/bin/sh\r\necho oi\r\n')
  await git(crlf, 'add', '-A')
  assert.equal((await git(crlf, 'commit', '-q', '-m', 'Estado inicial')).codigo, 0)
  // 2) Repositório como a bancada monta: autocrlf desligado e LF no disco.
  const lf = path.join(f.raiz, 'repo-lf')
  fs.mkdirSync(lf)
  await git(lf, 'init', '-q', '-b', 'main')
  for (const [k, v] of [['core.autocrlf', 'false'], ['user.name', 'Bancada'], ['user.email', 'bancada@local']]) await git(lf, 'config', k, v)
  fs.writeFileSync(path.join(lf, 'a.txt'), 'um\ndois\n')
  await git(lf, 'add', '-A')
  await git(lf, 'commit', '-q', '-m', 'Estado inicial')

  for (const [pasta, esperado] of [[crlf, 'true'], [lf, 'false']]) {
    const caixa = novaCaixa({ pasta, portaModelo: f.modelo.porta, portaBusca: null })
    assert.equal(caixa.autocrlf, esperado)
    await caixa.preparar()
    try {
      const r = await rodar(caixa.comando(['sh', '-c', 'echo "status=[$(git status --porcelain)]"; echo "autocrlf=$(git config core.autocrlf) filemode=$(git config core.filemode)"; printf "novo\\n" > da-caixa.txt && git add -A && git commit -q -m "Feito na caixa" && echo "commit=ok"; echo "log=$(git log --format=%s | tr "\\n" "|")"; echo "depois=[$(git status --porcelain)]"']))
      assert.equal(r.codigo, 0, r.erro)
      assert.doesNotMatch(r.saida + r.erro, /dubious ownership/)
      assert.match(r.saida, /status=\[\]/, `a árvore tem de aparecer limpa na caixa:\n${r.saida}\n${r.erro}`)
      assert.match(r.saida, new RegExp(`autocrlf=${esperado} filemode=false`))
      assert.match(r.saida, /commit=ok/)
      assert.match(r.saida, /log=Feito na caixa\|Estado inicial\|/)
      assert.match(r.saida, /depois=\[\]/)
    } finally { await caixa.limpar() }
    // No Windows: o commit está lá e a árvore continua limpa.
    assert.equal((await git(pasta, 'log', '--format=%s')).saida, 'Feito na caixa\nEstado inicial')
    assert.equal((await git(pasta, 'status', '--porcelain')).saida, '')
    assert.equal((await git(pasta, 'log', '-1', '--format=%an')).saida, pasta === lf ? 'Bancada' : 'Teste', 'vale a identidade do repositório')
  }
})

test('junção do node_modules para fora da pasta funciona na caixa, só para leitura', { timeout: 90_000 }, async () => {
  const deps = path.join(f.raiz, 'deps', 'node_modules')
  fs.mkdirSync(path.join(deps, 'pacote-de-teste'), { recursive: true })
  fs.writeFileSync(path.join(deps, 'pacote-de-teste', 'package.json'), '{"name":"pacote-de-teste","version":"1.0.0","main":"index.js"}')
  fs.writeFileSync(path.join(deps, 'pacote-de-teste', 'index.js'), "module.exports = 'veio da junção'\n")
  const pasta = path.join(f.raiz, 'com-juncao')
  fs.mkdirSync(pasta)
  fs.writeFileSync(path.join(pasta, 'usa.cjs'), "console.log(require('pacote-de-teste'))\n")
  assert.equal((await executar('cmd', ['/c', 'mklink', '/J', path.join(pasta, 'node_modules'), deps])).codigo, 0)
  // Outra junção, para uma pasta que o agente não deve ver: a caixa não segue (só a node_modules).
  const reservado = path.join(f.raiz, 'reservado')
  fs.mkdirSync(reservado)
  fs.writeFileSync(path.join(reservado, 'nao-e-para-o-agente.txt'), 'reservado')
  assert.equal((await executar('cmd', ['/c', 'mklink', '/J', path.join(pasta, 'atalho'), reservado])).codigo, 0)
  // Um repositório como os da prova: o .gitignore tem "node_modules/", que só casa com pasta.
  const git = (...args) => executar(GIT, ['-C', pasta, ...args])
  fs.writeFileSync(path.join(pasta, '.gitignore'), 'node_modules/\natalho/\n')
  await git('init', '-q', '-b', 'main')
  for (const [k, v] of [['core.autocrlf', 'false'], ['user.name', 'Bancada'], ['user.email', 'bancada@local']]) await git('config', k, v)
  await git('add', '-A')
  await git('commit', '-q', '-m', 'Estado inicial')
  assert.equal((await git('status', '--porcelain')).saida, '')
  const caixa = novaCaixa({ pasta, portaModelo: f.modelo.porta, portaBusca: null })
  assert.equal(caixa.montagens.length, 1, 'só a junção node_modules é seguida')
  assert.equal(caixa.montagens[0].origem.toLowerCase(), fs.realpathSync.native(deps).toLowerCase())
  await caixa.preparar()
  try {
    const r = await rodar(caixa.comando(['sh', '-c', 'node usa.cjs; touch node_modules/x 2>&1; echo "escrita=$?"; readlink node_modules; ls atalho/ 2>&1 | head -1; cat atalho/nao-e-para-o-agente.txt 2>&1 | head -1; echo "status=[$(git status --porcelain)]"; echo novo > novo.txt; git add -A; git commit -q -m "Na caixa"; echo "no-commit=[$(git show --name-only --format= HEAD | tr "\n" " ")]"']))
    assert.equal(r.codigo, 0, r.erro)
    assert.match(r.saida, /veio da junção/)
    assert.match(r.saida, /Read-only file system/)
    assert.match(r.saida, /escrita=1/)
    assert.match(r.saida, /^\/mnt\/host\/c\//m)
    assert.doesNotMatch(r.saida, /reservado/, 'o conteúdo da outra junção não entra na caixa')
    assert.match(r.saida, /atalho.*No such file or directory/)
    // Na caixa a junção é um link, e o "node_modules/" do .gitignore não casa com link: sem o cuidado
    // da caixa, o "git add -A" levaria o link para o commit.
    assert.match(r.saida, /status=\[\]/, r.saida)
    assert.match(r.saida, /no-commit=\[novo\.txt \]/, r.saida)
    // Sem a montagem (juncoes: false) a junção fica quebrada dentro da caixa.
    const semJuncao = novaCaixa({ pasta, portaModelo: f.modelo.porta, portaBusca: null, juncoes: false })
    assert.equal(semJuncao.montagens.length, 0)
  } finally { await caixa.limpar() }
  assert.ok(!fs.existsSync(path.join(deps, 'x')))
  assert.equal((await git('status', '--porcelain')).saida, '', 'no Windows a árvore continua limpa depois do commit feito na caixa')
  assert.equal((await git('show', '--name-only', '--format=', 'HEAD')).saida, 'novo.txt')
})

// ---------- duas caixas ----------

test('duas caixas ao mesmo tempo não se misturam, e limpar uma não derruba a outra', { timeout: 180_000 }, async () => {
  const lados = await Promise.all(['A', 'B'].map(async (nome) => {
    const modelo = await iniciarModeloFalso({ nome })
    const pasta = path.join(f.raiz, `lado-${nome}`)
    fs.mkdirSync(pasta)
    fs.writeFileSync(path.join(pasta, `so-do-${nome}.txt`), nome)
    const caixa = novaCaixa({ pasta, portaModelo: modelo.porta, portaBusca: null })
    return { nome, modelo, pasta, caixa }
  }))
  const [a, b] = lados
  try {
    assert.notEqual(a.caixa.id, b.caixa.id)
    await Promise.all(lados.map((l) => l.caixa.preparar()))
    const redes = await Promise.all(lados.map(async (l) => (await docker('network', 'inspect', l.caixa.nomes.rede, '--format', '{{(index .IPAM.Config 0).Subnet}}')).saida))
    assert.notEqual(redes[0], redes[1], 'cada caixa tem a sua sub-rede')
    const respostas = await Promise.all(lados.map((l) => naCaixa(l.caixa, conversar, { pergunta: `sou a caixa ${l.nome}` })))
    for (const [i, l] of lados.entries()) {
      assert.match(respostas[i].texto, new RegExp(`modelo de mentira ${l.nome}\\.`), `a caixa ${l.nome} fala com o modelo dela`)
      assert.deepEqual(respostas[i].arquivos, [`so-do-${l.nome}.txt`], `a caixa ${l.nome} só vê a pasta dela`)
      assert.equal(l.modelo.estado.pedidos.length, 1)
      assert.equal(l.modelo.estado.pedidos[0].corpo.messages[0].content, `sou a caixa ${l.nome}`)
      assert.equal(l.modelo.estado.pedidos[0].autorizacao, null, 'sem chave configurada, nenhuma chave sobe')
    }
    // De uma caixa não se alcança o porteiro da outra.
    const ipDoPorteiroB = (await docker('inspect', b.caixa.nomes.porteiro, '--format', `{{(index .NetworkSettings.Networks "${b.caixa.nomes.rede}").IPAddress}}`)).saida
    const sonda = await naCaixa(a.caixa, sondarRede, { tcp: [[ipDoPorteiroB, 8080]] })
    assert.equal(sonda.tcp[`${ipDoPorteiroB}:8080`], 'ENETUNREACH')
    assert.equal(b.modelo.estado.pedidos.length, 1)

    await a.caixa.limpar()
    assert.deepEqual(await existeAlgoDa(a.caixa.id), { conteineres: [], redes: [], pasta: false })
    const ainda = await naCaixa(b.caixa, conversar, { pergunta: 'a outra fechou' })
    assert.match(ainda.texto, /modelo de mentira B\./)
  } finally {
    await Promise.all(lados.map((l) => l.caixa.limpar()))
    await Promise.all(lados.map((l) => l.modelo.fechar()))
  }
  assert.deepEqual(await existeAlgoDa(b.caixa.id), { conteineres: [], redes: [], pasta: false })
})

// ---------- ponta a ponta com os agentes de verdade (contra o modelo de mentira) ----------

for (const agente of ['pi', 'qwen', 'opencode']) {
  test(`ponta a ponta: ${AGENTES[agente].nome} de verdade, na caixa, contra o modelo de mentira, termina com código 0`, { timeout: 240_000 }, async () => {
    const modelo = await iniciarModeloFalso({ nome: `e2e-${agente}`, resposta: 'Tarefa concluída: nada a fazer.' })
    const pasta = path.join(f.raiz, `e2e-${agente}`)
    fs.mkdirSync(pasta)
    fs.writeFileSync(path.join(pasta, 'LEIAME.txt'), 'pasta de teste\n')
    const pedido = 'Responda só "pronto".\nSegunda linha com "aspas", `crases`, $HOME, %PATH% e acento: não faça mais nada.'
    const c = comandoNaCaixa(agente, { url: `http://127.0.0.1:${modelo.porta}`, modelo: 'qwen-local-35b', pedido, pasta, portaBusca: null })
    sobras.push(c.id)
    const t0 = Date.now()
    await c.preparar()
    try {
      // Do jeito que a prova chama: spawn(cmd, args, { env, cwd }).
      const r = await rodar({ cmd: c.cmd, args: c.args, env: c.env }, { cwd: pasta, limiteMs: 180_000 })
      const conversas = modelo.estado.pedidos.filter((p) => p.caminho === '/v1/chat/completions')
      assert.equal(r.codigo, 0, `${agente} saiu com ${r.codigo}\n${r.saida.slice(-3000)}\n${r.erro.slice(-3000)}\nPedidos vistos: ${JSON.stringify(modelo.estado.pedidos.map((p) => `${p.metodo} ${p.caminho}`))} recusados: ${JSON.stringify(modelo.estado.recusados)}`)
      assert.ok(conversas.length >= 1, 'o agente chamou o modelo pelo porteiro')
      const chegou = conversas.some((p) => JSON.stringify(p.corpo.messages).includes(JSON.stringify(pedido).slice(1, -1)))
      assert.ok(chegou, 'o pedido chegou inteiro ao modelo (aspas, crases, cifrão, porcento, acento e quebra de linha)')
      assert.ok(conversas.every((p) => p.host === `127.0.0.1:${modelo.porta}` && p.remoto === '127.0.0.1'))
      assert.match(r.saida, /Tarefa concluída: nada a fazer\./, 'a resposta do modelo aparece na saída do agente')
      assert.equal(modelo.estado.recusados.length, 0)
      f[`e2e-${agente}`] = { segundos: Math.round((Date.now() - t0) / 100) / 10, chamadas: modelo.estado.pedidos.map((p) => `${p.metodo} ${p.caminho}`) }
    } finally {
      const fim = await c.limpar()
      if (fim.registro) {
        const linhas = fs.readFileSync(fim.registro, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
        assert.equal(linhas[0].evento, 'pronto')
        f[`e2e-${agente}`] && (f[`e2e-${agente}`].recusadosPeloPorteiro = linhas.filter((l) => l.recusado).map((l) => `${l.metodo} ${l.caminho}`))
        fs.rmSync(fim.registro, { force: true })
      }
      await modelo.fechar()
    }
    assert.deepEqual(await existeAlgoDa(c.id), { conteineres: [], redes: [], pasta: false })
    console.log(`  ${agente}: ${JSON.stringify(f[`e2e-${agente}`])}`)
  })
}

for (const agente of ['pi', 'qwen', 'opencode']) {
  test(`ponta a ponta com ferramenta: o ${AGENTES[agente].nome} roda um comando de terminal dentro da caixa e o arquivo aparece no Windows`, { timeout: 240_000 }, async () => {
    const comando = 'id -un > prova-da-ferramenta.txt && pwd >> prova-da-ferramenta.txt && echo feito-na-caixa'
    const modelo = await iniciarModeloFalso({ nome: `ferramenta-${agente}`, resposta: 'Comando rodado, tarefa encerrada.', comandoDaFerramenta: comando })
    const pasta = path.join(f.raiz, `ferramenta-${agente}`)
    fs.mkdirSync(pasta)
    const c = comandoNaCaixa(agente, { url: `http://127.0.0.1:${modelo.porta}`, modelo: 'qwen-local-35b', pedido: 'Rode o comando que eu pedir e encerre.', pasta, portaBusca: null })
    sobras.push(c.id)
    await c.preparar()
    try {
      const r = await rodar({ cmd: c.cmd, args: c.args, env: c.env }, { cwd: pasta, limiteMs: 180_000 })
      const diagnostico = `${agente} saiu com ${r.codigo}\nferramentas: ${JSON.stringify(modelo.estado.ferramentas)}\nresultados: ${JSON.stringify(modelo.estado.resultados).slice(0, 800)}\n${r.saida.slice(-2500)}\n${r.erro.slice(-1500)}`
      assert.equal(modelo.estado.ferramentas.length, 1, `o modelo de mentira pediu a ferramenta de terminal uma vez\n${diagnostico}`)
      assert.equal(r.codigo, 0, diagnostico)
      const arquivo = path.join(pasta, 'prova-da-ferramenta.txt')
      assert.ok(fs.existsSync(arquivo), `o comando deveria ter criado o arquivo na pasta do Windows\n${diagnostico}`)
      assert.equal(fs.readFileSync(arquivo, 'utf8'), 'agente\n/trabalho\n', 'rodou como o usuário sem root, na pasta de trabalho')
      assert.ok(modelo.estado.resultados.some((t) => t.includes('feito-na-caixa')), `a saída do comando voltou ao modelo\n${diagnostico}`)
      assert.match(r.saida, /Comando rodado, tarefa encerrada\./)
      console.log(`  ${agente}: ferramenta ${modelo.estado.ferramentas[0].nome} ${modelo.estado.ferramentas[0].argumentos}`)
    } finally {
      const fim = await c.limpar()
      if (fim.registro) fs.rmSync(fim.registro, { force: true })
      await modelo.fechar()
    }
    assert.deepEqual(await existeAlgoDa(c.id), { conteineres: [], redes: [], pasta: false })
  })
}

// ---------- bibliotecas para Linux ----------

test('dependenciasLinux instala num volume (npm ci), reaproveita na segunda vez, e a caixa monta só para leitura', { timeout: 240_000 }, async () => {
  // Projeto sem dependência nenhuma: o npm ci roda de verdade, mas não baixa nada.
  const pasta = path.join(f.raiz, 'com-deps')
  fs.mkdirSync(pasta)
  const marca = Math.random().toString(36).slice(2, 10)
  fs.writeFileSync(path.join(pasta, 'package.json'), JSON.stringify({ name: `projeto-${marca}`, version: '1.0.0', private: true }))
  fs.writeFileSync(path.join(pasta, 'package-lock.json'), JSON.stringify({ name: `projeto-${marca}`, version: '1.0.0', lockfileVersion: 3, requires: true, packages: { '': { name: `projeto-${marca}`, version: '1.0.0' } } }))
  let d = null
  try {
    d = await dependenciasLinux({ pasta })
    assert.match(d.volume, /^caixa-deps-[0-9a-f]{16}$/)
    assert.equal(d.criado, true)
    assert.ok((await listar()).volumes.includes(d.volume))
    const denovo = await dependenciasLinux({ pasta })
    assert.deepEqual({ volume: denovo.volume, criado: denovo.criado }, { volume: d.volume, criado: false }, 'a segunda vez só confere')
    const caixa = novaCaixa({ pasta, portaModelo: f.modelo.porta, portaBusca: null, montagens: [{ volume: d.volume, subcaminho: d.subcaminho, destino: '/trabalho/node_modules' }] })
    await caixa.preparar()
    try {
      const r = await rodar(caixa.comando(['sh', '-c', 'ls -a node_modules | tr "\n" " "; touch node_modules/x 2>&1; echo "escrita=$?"; grep -c " /trabalho/node_modules ext4\\| /trabalho/node_modules " /proc/mounts']))
      assert.match(r.saida, /\.caixa-pronto/)
      assert.match(r.saida, /Read-only file system/)
      assert.match(r.saida, /escrita=1/)
    } finally { await caixa.limpar() }
    assert.throws(() => criarCaixa({ pasta, portaModelo: f.modelo.porta, montagens: [{ volume: 'nome inválido', destino: '/x' }] }), /volume inválido/)
    assert.throws(() => criarCaixa({ pasta, portaModelo: f.modelo.porta, montagens: [{ volume: d.volume }] }), /precisa de destino/)
    await assert.rejects(dependenciasLinux({ pasta: f.pasta }), /package\.json/)
  } finally {
    if (d) await docker('volume', 'rm', '--force', d.volume)
  }
  assert.ok(!(await listar()).volumes.includes(d.volume), 'o volume do teste foi removido')
})

// ---------- linha de comando ----------

test('node caixa.mjs abrir --agente terminal roda comandos vindos da entrada e fecha a caixa', { timeout: 120_000 }, async () => {
  const pasta = path.join(f.raiz, 'pela-linha-de-comando')
  fs.mkdirSync(pasta)
  const r = await rodar({ cmd: process.execPath, args: [path.join(AQUI, '..', 'caixa.mjs'), 'abrir', '--agente', 'terminal', '--pasta', pasta, '--porta', String(f.modelo.porta), '--porta-busca', '0'], env: process.env }, { entrada: 'echo "oi de dentro: $(id -un) em $(pwd)"\ntouch feito-pelo-terminal.txt\nexit 7\n', limiteMs: 90_000 })
  assert.match(r.saida, /oi de dentro: agente em \/trabalho/)
  assert.equal(r.codigo, 7, `o código de saída do comando volta para quem chamou\n${r.erro}`)
  assert.ok(fs.existsSync(path.join(pasta, 'feito-pelo-terminal.txt')))
  const id = /Abrindo a caixa ([0-9a-f]{8})/.exec(r.erro)?.[1]
  assert.ok(id, r.erro)
  assert.match(r.erro, new RegExp(`Caixa ${id} fechada`))
  assert.deepEqual(await existeAlgoDa(id), { conteineres: [], redes: [], pasta: false })
})

test('abrir.ps1 abre o Pi na caixa com um pedido e não deixa nada para trás', { timeout: 240_000 }, async () => {
  const modelo = await iniciarModeloFalso({ nome: 'ps1', resposta: 'Resposta para o abrir.ps1.' })
  const pasta = path.join(f.raiz, 'pelo ps1')
  fs.mkdirSync(pasta)
  try {
    const r = await rodar({ cmd: 'powershell', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(AQUI, '..', 'abrir.ps1'), '-Agente', 'pi', '-Pasta', pasta, '-Porta', String(modelo.porta), '-PortaBusca', '0', '-Pedido', 'Diga pronto.'], env: process.env }, { limiteMs: 200_000 })
    assert.equal(r.codigo, 0, `${r.saida.slice(-2000)}\n${r.erro.slice(-2000)}`)
    assert.match(r.saida, /Resposta para o abrir\.ps1\./)
    assert.ok(modelo.estado.pedidos.some((p) => p.caminho === '/v1/chat/completions'))
    const id = /Abrindo a caixa ([0-9a-f]{8})/.exec(r.erro + r.saida)?.[1]
    assert.ok(id, 'o script diz qual caixa abriu')
    assert.deepEqual(await existeAlgoDa(id), { conteineres: [], redes: [], pasta: false })
    // Com o modelo fora do ar, o script avisa antes de abrir qualquer coisa.
    await modelo.fechar()
    const semModelo = await rodar({ cmd: 'powershell', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(AQUI, '..', 'abrir.ps1'), '-Agente', 'pi', '-Pasta', pasta, '-Porta', String(modelo.porta), '-Pedido', 'x'], env: process.env }, { limiteMs: 60_000 })
    assert.notEqual(semModelo.codigo, 0)
    assert.match(semModelo.saida + semModelo.erro, /n.o respondeu em http:\/\/127\.0\.0\.1:\d+/) // o PowerShell 5.1 troca o "ã" por "a" quando a saída não é um console
  } finally { await modelo.fechar().catch(() => {}) }
})

// ---------- pasta ampla e arrumação ----------

test('recusa pasta ampla demais, pasta que não existe e modelo fora deste PC', () => {
  const op = { portaModelo: f.modelo.porta }
  assert.throws(() => criarCaixa({ ...op, pasta: os.homedir() }), /ampla demais/)
  assert.throws(() => criarCaixa({ ...op, pasta: path.parse(os.homedir()).root }), /ampla demais/)
  assert.throws(() => criarCaixa({ ...op, pasta: path.dirname(os.homedir()) }), /ampla demais/)
  assert.throws(() => criarCaixa({ ...op, pasta: process.env.SystemRoot }), /ampla demais/)
  assert.throws(() => criarCaixa({ ...op, pasta: path.join(process.env.SystemRoot, 'System32') }), /ampla demais/)
  assert.throws(() => criarCaixa({ ...op, pasta: path.join(f.raiz, 'nao-existe') }), /não encontrada/)
  assert.throws(() => criarCaixa({ pasta: f.pasta, portaModelo: 0 }), /portaModelo inválida/)
  assert.throws(() => comandoNaCaixa('pi', { url: 'http://exemplo.com:8080', modelo: 'm', pedido: 'x', pasta: f.pasta }), /só fala com o modelo deste PC/)
  assert.throws(() => comandoNaCaixa('outro', { url: 'http://127.0.0.1:8080', modelo: 'm', pedido: 'x', pasta: f.pasta }), /agente desconhecido/)
  // O formato é o do comando() de agentes.mjs, e a porta do Windows só aparece na configuração do porteiro.
  const c = comandoNaCaixa('qwen', { url: 'http://127.0.0.1:8080', modelo: 'qwen-local-35b', pedido: 'x', pasta: f.pasta })
  assert.deepEqual(Object.keys(c).sort(), ['args', 'caixa', 'cmd', 'env', 'id', 'limpar', 'preparar'])
  assert.match(c.cmd, /docker(\.exe)?$/i)
  assert.ok(c.args.includes('http://porteiro:8080/v1') && c.args.at(-1) === 'x')
  assert.ok(Object.keys(c.env).every((k) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(k)))
})

test('no fim, nenhuma caixa dos testes ficou para trás', { timeout: 120_000 }, async () => {
  // A caixa principal fecha aqui (o after só repete, sem erro), para a conferência valer para todas.
  const fim = await f.caixa.limpar()
  assert.ok(fim.registro && fs.existsSync(fim.registro), 'o registro do porteiro foi guardado')
  const linhas = fs.readFileSync(fim.registro, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  assert.equal(linhas[0].evento, 'pronto')
  assert.ok(linhas.some((l) => l.recusado && l.caminho === '/_plataforma/estado'), 'as recusas ficam no registro')
  assert.ok(!fs.readFileSync(fim.registro, 'utf8').includes(CHAVE), 'a chave não vai para o registro')
  fs.rmSync(fim.registro, { force: true })
  for (const id of sobras) assert.deepEqual(await existeAlgoDa(id), { conteineres: [], redes: [], pasta: false }, `sobrou algo da caixa ${id}`)
  console.log(`  imagem: ${(f.construcao.bytes / 1e6).toFixed(0)} MB; preparar a caixa principal: ${f.preparo.ms} ms; limpar: ${fim.ms} ms; caixas abertas nos testes: ${sobras.length}`)
  const abertas = await listar()
  console.log(`  caixas que existem agora (de qualquer origem): ${abertas.conteineres.length} contêiner(es), ${abertas.redes.length} rede(s)`)
})
