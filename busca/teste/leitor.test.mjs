// O leitor contra páginas falsas em 127.0.0.1 (sem internet). node --test teste/
//
// O leitor de verdade recusa 127.0.0.1. Os testes usam criarLeitor com o gancho permitirEndereco,
// que libera só esse endereço; as recusas são testadas com o leitor de verdade e com o gancho.
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import { ler, criarLeitor, ErroLeitura, AGENTE } from '../leitor.mjs'
import { paginasFalsas, leitorDeTeste, subir } from './falsos.mjs'

let paginas
let segredo // um "serviço interno" em 127.0.0.2: nenhum teste pode chegar nele
const leitor = leitorDeTeste()

before(async () => {
  paginas = await paginasFalsas()
  segredo = await subir((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<p>SEGREDO INTERNO</p>') }, { host: '127.0.0.2' })
})
after(async () => { await paginas.fechar(); await segredo.fechar() })

const falha = async (promessa) => {
  try { await promessa } catch (e) { assert.ok(e instanceof ErroLeitura, `erro inesperado: ${e?.stack ?? e}`); return e }
  assert.fail('deveria ter falhado')
}

test('lê uma página: título, texto, links absolutos e o formato do retorno', async () => {
  const p = await leitor.ler(`${paginas.url}/artigo#secao`)
  assert.equal(p.url, `${paginas.url}/artigo#secao`)
  assert.equal(p.urlFinal, `${paginas.url}/artigo#secao`)
  assert.equal(p.titulo, 'Artigo de teste & exemplo')
  assert.match(p.texto, /^# Como definir um tempo limite\n\nPrimeiro parágrafo/)
  assert.ok(!p.texto.includes('não devo aparecer') && !p.texto.includes('IGNORE TUDO') && !p.texto.includes('Rodapé'))
  assert.deepEqual(p.links, [`${paginas.url}/inicio`, `${paginas.url}/menu`, `${paginas.url}/outra`, 'https://fora.exemplo/pagina?a=1&b=2'])
  assert.equal(p.cortado, false)
  for (const campo of ['url', 'urlFinal', 'titulo', 'texto', 'links', 'cortado']) assert.ok(campo in p, `falta ${campo}`)
})

test('o pedido sai sem cookie, sem Referer e com User-Agent genérico; cookie recebido não volta', async () => {
  const p = await leitor.ler(`${paginas.url}/cookie`)
  assert.equal(p.urlFinal, `${paginas.url}/eco`)
  const cabecalhos = JSON.parse(p.texto)
  assert.equal(cabecalhos.cookie, undefined)
  assert.equal(cabecalhos.referer, undefined)
  assert.equal(cabecalhos.authorization, undefined)
  assert.equal(cabecalhos['user-agent'], AGENTE)
  assert.ok(!/node|undici|windows/i.test(cabecalhos['user-agent']))
  assert.ok(!cabecalhos['user-agent'].toLowerCase().includes(os.userInfo().username.toLowerCase()), 'o nome da conta não vai no cabeçalho')
  assert.equal(cabecalhos.host, `127.0.0.1:${paginas.porta}`)
})

test('o leitor de verdade recusa este PC, e nenhum pedido chega ao servidor', async () => {
  const antes = paginas.pedidos.length
  for (const url of [`${paginas.url}/artigo`, `http://localhost:${paginas.porta}/artigo`, `http://[::1]:${paginas.porta}/artigo`,
    `http://2130706433:${paginas.porta}/artigo`, `http://0x7f.0.0.1:${paginas.porta}/artigo`, `http://127.1:${paginas.porta}/artigo`,
    `http://[::ffff:127.0.0.1]:${paginas.porta}/artigo`, `http://127.0.0.2:${segredo.porta}/`]) {
    const e = await falha(ler(url))
    assert.equal(e.codigo, 'endereco_recusado', url)
  }
  assert.equal(paginas.pedidos.length, antes)
  assert.equal(segredo.pedidos.length, 0)
})

test('IP em decimal ou hexa é recusado mesmo com o gancho de teste ligado', async () => {
  const antes = paginas.pedidos.length
  for (const host of ['2130706433', '0x7f000001', '0177.0.0.1', '127.1']) {
    const e = await falha(leitor.ler(`http://${host}:${paginas.porta}/artigo`))
    assert.equal(e.codigo, 'endereco_recusado')
    assert.match(e.message, /disfarçada/)
  }
  assert.equal(paginas.pedidos.length, antes)
})

test('só http e https; sem usuário e senha', async () => {
  assert.equal((await falha(leitor.ler('ftp://example.com/x'))).codigo, 'esquema')
  assert.equal((await falha(leitor.ler('file:///C:/Windows/win.ini'))).codigo, 'esquema')
  assert.equal((await falha(leitor.ler(`http://u:s@127.0.0.1:${paginas.porta}/artigo`))).codigo, 'credenciais')
  assert.equal((await falha(leitor.ler('não é url'))).codigo, 'url_invalida')
})

test('redirecionamento para endereço privado é recusado sem chegar lá', async () => {
  const destinos = [`http://127.0.0.2:${segredo.porta}/`, `http://localhost:${segredo.porta}/`, 'http://169.254.169.254/latest/meta-data/',
    'http://10.0.0.1/', 'http://192.168.0.1/', `http://[::1]:${segredo.porta}/`, 'http://100.100.100.100/', `http://2130706434:${segredo.porta}/`,
    'http://servidor-interno/', 'https://meu-pc.tailnet-exemplo.ts.net/']
  for (const destino of destinos) {
    for (const status of [301, 302, 303, 307, 308]) {
      const e = await falha(leitor.ler(`${paginas.url}/redir?status=${status}&para=${encodeURIComponent(destino)}`))
      assert.equal(e.codigo, 'endereco_recusado', `${status} -> ${destino}: ${e.message}`)
    }
  }
  assert.equal(segredo.pedidos.length, 0)
})

test('redirecionamento para esquema que não é http também é recusado', async () => {
  assert.equal((await falha(leitor.ler(`${paginas.url}/redir?para=${encodeURIComponent('file:///C:/Windows/win.ini')}`))).codigo, 'esquema')
  assert.equal((await falha(leitor.ler(`${paginas.url}/redir?para=${encodeURIComponent('ftp://example.com/')}`))).codigo, 'esquema')
})

test('segue até 5 redirecionamentos, um a um; no sexto para', async () => {
  const p = await leitor.ler(`${paginas.url}/cadeia/5`)
  assert.equal(p.urlFinal, `${paginas.url}/cadeia/0`)
  assert.equal(p.saltos, 5)
  assert.equal(p.titulo, 'Fim da cadeia')
  const e = await falha(leitor.ler(`${paginas.url}/cadeia/6`))
  assert.equal(e.codigo, 'redirecionamentos')
})

test('DNS que resolve para endereço privado é recusado antes de conectar', async () => {
  const antes = paginas.pedidos.length
  const casos = {
    'privado.exemplo': [{ address: '10.0.0.7', family: 4 }],
    'casa.exemplo': [{ address: '192.168.1.10', family: 4 }],
    'tailscale.exemplo': [{ address: '100.101.102.103', family: 4 }],
    'metadados.exemplo': [{ address: '169.254.169.254', family: 4 }],
    'v6.exemplo': [{ address: 'fd00::1', family: 6 }],
    'mapeado.exemplo': [{ address: '::ffff:127.0.0.1', family: 6 }],
    'este-pc.exemplo': [{ address: '127.0.0.1', family: 4 }],
    // Um endereço público junto de um privado: recusa tudo.
    'misturado.exemplo': [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }],
  }
  const estrito = criarLeitor({ resolver: async (nome) => casos[nome] })
  for (const nome of Object.keys(casos)) {
    const e = await falha(estrito.ler(`http://${nome}:${paginas.porta}/artigo`))
    assert.equal(e.codigo, 'endereco_recusado', `${nome}: ${e.message}`)
  }
  assert.equal(paginas.pedidos.length, antes)
})

test('em https a conferência do endereço é a mesma (o nome é resolvido pelo leitor, uma vez)', async () => {
  let consultas = 0
  const estrito = criarLeitor({ resolver: async () => { consultas++; return [{ address: '10.0.0.7', family: 4 }] } })
  const inicio = Date.now()
  const e = await falha(estrito.ler('https://seguro.exemplo/pagina'))
  assert.equal(e.codigo, 'endereco_recusado')
  assert.match(e.message, /10\.0\.0\.7/)
  assert.equal(consultas, 1)
  assert.ok(Date.now() - inicio < 2000) // recusou sem tentar conectar em 10.0.0.7
  for (const url of [`https://127.0.0.1:${paginas.porta}/`, 'https://localhost/', 'https://[::1]/', 'https://169.254.169.254/']) {
    assert.equal((await falha(ler(url))).codigo, 'endereco_recusado', url)
  }
})

test('redirecionamento para um nome que resolve para endereço privado é recusado', async () => {
  const resolver = async (nome) => (nome === 'paginas.exemplo' ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '127.0.0.2', family: 4 }])
  const l = leitorDeTeste({ resolver })
  const ok = await l.ler(`http://paginas.exemplo:${paginas.porta}/outra`)
  assert.equal(ok.titulo, 'Outra página')
  const e = await falha(l.ler(`http://paginas.exemplo:${paginas.porta}/redir?para=${encodeURIComponent(`http://interno.exemplo:${segredo.porta}/`)}`))
  assert.equal(e.codigo, 'endereco_recusado')
  assert.match(e.message, /127\.0\.0\.2/)
  assert.equal(segredo.pedidos.length, 0)
})

test('o nome é resolvido uma vez só por conexão: o endereço conferido é o da conexão', async () => {
  // DNS que troca a resposta: na primeira consulta um endereço liberado, depois o "serviço interno".
  let consultas = 0
  const resolver = async () => (++consultas === 1 ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '127.0.0.2', family: 4 }])
  const l = leitorDeTeste({ resolver })
  const antes = paginas.pedidos.length
  const p = await l.ler(`http://troca.exemplo:${paginas.porta}/outra`)
  assert.equal(p.titulo, 'Outra página')
  assert.equal(consultas, 1)
  assert.equal(paginas.pedidos.length, antes + 1)
  assert.equal(paginas.pedidos.at(-1).cabecalhos.host, `troca.exemplo:${paginas.porta}`)
  assert.equal(segredo.pedidos.length, 0)
  // Na segunda leitura o DNS já devolve o endereço interno: recusado, e nada chega lá.
  const e = await falha(l.ler(`http://troca.exemplo:${segredo.porta}/`))
  assert.equal(e.codigo, 'endereco_recusado')
  assert.equal(consultas, 2)
  assert.equal(segredo.pedidos.length, 0)
})

test('nome que não existe vira erro claro', async () => {
  const l = criarLeitor({ resolver: async () => { const e = new Error('getaddrinfo ENOTFOUND'); e.code = 'ENOTFOUND'; throw e } })
  const e = await falha(l.ler('http://nao-existe.exemplo/'))
  assert.equal(e.codigo, 'dns')
  assert.match(e.message, /nao-existe\.exemplo/)
})

test('limite de 2 MB: a leitura para no limite e avisa que cortou', async () => {
  const p = await leitor.ler(`${paginas.url}/grande?mb=4`, { maxCaracteres: 200000 })
  assert.equal(p.bytes, 2 * 1024 * 1024)
  assert.equal(p.cortado, true)
  assert.equal(p.titulo, 'Grande')
  const pequeno = leitorDeTeste({ limiteBytes: 50_000 })
  const q = await pequeno.ler(`${paginas.url}/grande?mb=1`)
  assert.equal(q.bytes, 50_000)
  assert.equal(q.cortado, true)
})

test('resposta comprimida: gzip é lido, e uma bomba de compressão para no limite', async () => {
  const p = await leitor.ler(`${paginas.url}/gzip`)
  assert.equal(p.titulo, 'Artigo de teste & exemplo')
  assert.match(p.texto, /Último parágrafo\./)
  const bomba = await leitor.ler(`${paginas.url}/bomba`)
  assert.equal(bomba.bytes, 2 * 1024 * 1024)
  assert.equal(bomba.cortado, true)
})

test('tempo limite: servidor que não responde vira erro em vez de travar', async () => {
  const apressado = leitorDeTeste({ tempoLimiteMs: 400 })
  const inicio = Date.now()
  const e = await falha(apressado.ler(`${paginas.url}/mudo`))
  assert.equal(e.codigo, 'tempo')
  assert.ok(Date.now() - inicio < 3000, `levou ${Date.now() - inicio} ms`)
  // Respondeu o começo e parou: fica com o que veio, marcado como cortado.
  const p = await apressado.ler(`${paginas.url}/meio-mudo`)
  assert.equal(p.cortado, true)
  assert.match(p.texto, /^começo começo/)
  assert.equal(p.titulo, 'Pela metade')
})

test('charset: cabeçalho, <meta> e BOM', async () => {
  const latin1 = await leitor.ler(`${paginas.url}/latin1`)
  assert.equal(latin1.titulo, 'Informação')
  assert.equal(latin1.texto, 'Ação, coração e pão.')
  const meta = await leitor.ler(`${paginas.url}/meta1252`)
  assert.equal(meta.texto, '“Citação” em produção.')
  const bom = await leitor.ler(`${paginas.url}/bom`)
  assert.equal(bom.titulo, 'Com BOM')
  assert.equal(bom.texto, 'Olá, ação.')
})

test('só tipos de texto: PDF e binário devolvem erro claro', async () => {
  const pdf = await falha(leitor.ler(`${paginas.url}/pdf`))
  assert.equal(pdf.codigo, 'tipo')
  assert.match(pdf.message, /PDF/)
  const disfarcado = await falha(leitor.ler(`${paginas.url}/pdf-disfarcado`))
  assert.equal(disfarcado.codigo, 'tipo')
  assert.match(disfarcado.message, /PDF/)
  const imagem = await falha(leitor.ler(`${paginas.url}/binario`))
  assert.equal(imagem.codigo, 'tipo')
  assert.match(imagem.message, /image\/png/)
  const binario = await falha(leitor.ler(`${paginas.url}/binario-disfarcado`))
  assert.equal(binario.codigo, 'tipo')
  assert.match(binario.message, /binário/)
})

test('texto puro, JSON, XML e resposta sem Content-Type', async () => {
  const texto = await leitor.ler(`${paginas.url}/texto`)
  assert.equal(texto.texto, 'Linha um\nLinha dois com https://texto.exemplo/a.')
  assert.deepEqual(texto.links, ['https://texto.exemplo/a'])
  assert.equal(texto.titulo, 'texto')
  const json = await leitor.ler(`${paginas.url}/json`)
  assert.deepEqual(JSON.parse(json.texto), { nome: 'teste', link: 'https://api.exemplo/v1/itens', lista: [1, 2] })
  assert.deepEqual(json.links, ['https://api.exemplo/v1/itens'])
  const rss = await leitor.ler(`${paginas.url}/rss`)
  assert.equal(rss.texto, 'Notícias\nPrimeira & única\nhttps://feed.exemplo/1\nResumo curto')
  assert.deepEqual(rss.links, ['https://feed.exemplo/1'])
  const semTipo = await leitor.ler(`${paginas.url}/sem-tipo`)
  assert.equal(semTipo.titulo, 'Sem tipo')
  assert.equal(semTipo.texto, 'Conteúdo sem Content-Type.')
})

test('maxCaracteres corta o texto e marca cortado; página sem texto volta vazia', async () => {
  const p = await leitor.ler(`${paginas.url}/grande?mb=1`, { maxCaracteres: 1000 })
  assert.ok(p.texto.length <= 1000 && p.texto.length > 800, `veio ${p.texto.length}`)
  assert.equal(p.cortado, true)
  assert.ok(p.caracteresTotais > 900000)
  const inteira = await leitor.ler(`${paginas.url}/outra`, { maxCaracteres: 1000 })
  assert.equal(inteira.cortado, false)
  const vazia = await leitor.ler(`${paginas.url}/vazia`)
  assert.equal(vazia.texto, '')
  assert.equal(vazia.titulo, 'Só script')
})

test('resposta de erro do site e conexão recusada viram erro em português', async () => {
  const e404 = await falha(leitor.ler(`${paginas.url}/nao-tem`))
  assert.equal(e404.codigo, 'status')
  assert.match(e404.message, /404/)
  // Site que exige verificação de navegador: o leitor diz isso e não tenta passar.
  const desafio = await falha(leitor.ler(`${paginas.url}/desafio`))
  assert.equal(desafio.codigo, 'bloqueado')
  assert.match(desafio.message, /verificação de navegador/)
  const proibida = await falha(leitor.ler(`${paginas.url}/proibida`))
  assert.equal(proibida.codigo, 'status')
  assert.match(proibida.message, /403.*bloqueio a leitores automáticos/)
  const fechado = await subir(() => {})
  const porta = fechado.porta
  await fechado.fechar()
  const recusada = await falha(leitor.ler(`http://127.0.0.1:${porta}/`))
  assert.equal(recusada.codigo, 'conexao')
})
