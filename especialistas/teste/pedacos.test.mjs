// Corte em pedaços, títulos de Markdown, HTML sem marcação e termos da consulta. Sem banco e sem disco.
import test from 'node:test'
import assert from 'node:assert/strict'
import { dividirEmPedacos, colar, TAMANHO, SOBREPOSICAO } from '../pedacos.mjs'
import { titulosDeMarkdown, textoDeHtml, decodificar, tipoDe } from '../extrair.mjs'
import { extrairTermos, expressaoFts, variantes } from '../termos.mjs'
import { padraoParaRegex } from '../varrer.mjs'

const frase = (i) => `Frase número ${i} do parágrafo, com palavras suficientes para ocupar espaço de verdade.`
const paragrafo = (n, de = 0) => Array.from({ length: n }, (_, i) => frase(de + i)).join(' ')

test('pedaços têm o tamanho pedido, são trechos exatos do texto e se sobrepõem', () => {
  const texto = Array.from({ length: 30 }, (_, i) => paragrafo(4, i * 4)).join('\n\n')
  const pedacos = dividirEmPedacos(texto)
  assert.ok(pedacos.length > 5)
  pedacos.forEach((p, i) => {
    assert.equal(p.posicao, i)
    assert.equal(p.texto, texto.slice(p.inicio, p.fim), 'o pedaço é um trecho exato do texto')
    assert.ok(p.texto.length <= TAMANHO * 1.15 + 1, `pedaço ${i} com ${p.texto.length} caracteres`)
    assert.equal(p.texto, p.texto.trim())
  })
  for (let i = 1; i < pedacos.length; i++) {
    const comum = pedacos[i - 1].fim - pedacos[i].inicio
    assert.ok(comum >= SOBREPOSICAO * 0.5 && comum <= SOBREPOSICAO * 1.7, `sobreposição de ${comum} entre ${i - 1} e ${i}`)
    assert.ok(pedacos[i].inicio > pedacos[i - 1].inicio)
  }
  assert.ok(pedacos.slice(0, -1).every((p) => p.texto.length >= TAMANHO * 0.5), 'nenhum pedaço do meio fica minúsculo')
  assert.equal(pedacos.at(-1).fim, texto.length)
})

test('corta no fim do parágrafo quando dá, e nunca no meio de uma palavra', () => {
  const texto = Array.from({ length: 12 }, (_, i) => paragrafo(3, i * 3)).join('\n\n')
  const pedacos = dividirEmPedacos(texto)
  for (const p of pedacos.slice(0, -1)) assert.equal(texto.slice(p.fim, p.fim + 2), '\n\n', 'o corte caiu entre dois parágrafos')
  const semParagrafo = paragrafo(60)
  for (const p of dividirEmPedacos(semParagrafo).slice(0, -1)) {
    assert.match(p.texto, /[.]$/, 'sem parágrafo, corta no fim da frase')
    assert.match(semParagrafo[p.fim], /\s/)
  }
  const semEspaco = 'x'.repeat(5000)
  const duros = dividirEmPedacos(semEspaco)
  assert.equal(colar(duros), semEspaco)
})

test('título começa um pedaço novo e dá nome à seção, com o caminho dos níveis', () => {
  const md = [
    '# Manual', '', paragrafo(3), '',
    '## Instalação', '', paragrafo(4, 10), '',
    '### No Windows', '', paragrafo(4, 20), '',
    '## Uso', '', paragrafo(3, 30),
  ].join('\n')
  const pedacos = dividirEmPedacos(md, { titulos: titulosDeMarkdown(md) })
  assert.deepEqual(pedacos.map((p) => p.secao), ['Manual', 'Manual › Instalação', 'Manual › Instalação › No Windows', 'Manual › Uso'])
  assert.ok(pedacos[1].texto.startsWith('## Instalação'))
  assert.ok(pedacos[2].texto.startsWith('### No Windows'))
  assert.ok(!pedacos[0].texto.includes('## Instalação'), 'pedaço cortado no título não invade a seção seguinte')
})

test('seção minúscula fica junto com a seguinte, e seção longa vira vários pedaços com o mesmo nome', () => {
  const md = ['# Guia', '', 'Uma linha só.', '', '## Detalhes', '', paragrafo(40)].join('\n')
  const pedacos = dividirEmPedacos(md, { titulos: titulosDeMarkdown(md) })
  assert.ok(pedacos.length >= 3)
  assert.ok(pedacos[0].texto.startsWith('# Guia') && pedacos[0].texto.includes('## Detalhes'))
  assert.ok(pedacos.every((p) => p.secao === 'Guia › Detalhes'))
})

test('títulos: # dentro de bloco de código não conta; marcação some do nome', () => {
  const md = ['# Um `código` e um [link](http://exemplo)', '', '```powershell', '# comentário, não título', '```', '', '## **Dois**', '', '#semespaço'].join('\n')
  const titulos = titulosDeMarkdown(md)
  assert.deepEqual(titulos.map((t) => [t.nivel, t.titulo]), [[1, 'Um código e um link'], [2, 'Dois']])
  assert.equal(md.slice(titulos[1].inicio, titulos[1].inicio + 10), '## **Dois*')
})

test('título de página de PDF dá nome à seção sem cortar o texto', () => {
  const pagina1 = paragrafo(12)
  const texto = `${pagina1}\n\n${paragrafo(12, 50)}`
  const titulos = [{ inicio: 0, nivel: 1, titulo: 'página 1', corta: false }, { inicio: pagina1.length + 2, nivel: 1, titulo: 'página 2', corta: false }]
  const pedacos = dividirEmPedacos(texto, { titulos })
  assert.equal(pedacos[0].secao, 'página 1')
  assert.equal(pedacos.at(-1).secao, 'página 2')
  assert.ok(pedacos.some((p) => p.inicio < pagina1.length && p.fim > pagina1.length + 2), 'um pedaço atravessa a virada de página')
})

test('colar junta vizinhos sem repetir a sobreposição', () => {
  const texto = Array.from({ length: 20 }, (_, i) => paragrafo(4, i * 4)).join('\n\n')
  const pedacos = dividirEmPedacos(texto)
  assert.equal(colar(pedacos), texto)
  assert.equal(colar(pedacos.slice(2, 5)), texto.slice(pedacos[2].inicio, pedacos[4].fim))
  assert.equal(colar([pedacos[0], pedacos[3]]), `${pedacos[0].texto}\n\n${pedacos[3].texto}`, 'pedaços que não se tocam ficam separados')
})

test('texto vazio ou só de espaços não gera pedaço', () => {
  assert.deepEqual(dividirEmPedacos(''), [])
  assert.deepEqual(dividirEmPedacos('  \n\n \t '), [])
  assert.equal(dividirEmPedacos('  oi  ')[0].texto, 'oi')
})

test('HTML: tira marcação, script e estilo; títulos viram #; entidades viram letras', () => {
  const html = `<!DOCTYPE html><html><head><title>P&aacute;gina de teste</title><style>p { color: red }</style>
    <script>var segredoDoScript = 1</script></head><body>
    <!-- comentário escondido -->
    <h1 class="x">Or&ccedil;amento <em>anual</em></h1>
    <p>Primeiro par&aacute;grafo,
       em duas linhas &amp; com entidade &#231; &#xE7;.</p>
    <ul><li>Item um</li><li>Item dois</li></ul>
    <h2>Detalhes</h2><pre>linha 1
  linha 2</pre>
    <table><tr><td>a</td><td>b</td></tr></table>
    </body></html>`
  const texto = textoDeHtml(html)
  assert.ok(!/[<>]/.test(texto), texto)
  for (const fora of ['segredoDoScript', 'color: red', 'comentário escondido', 'DOCTYPE']) assert.ok(!texto.includes(fora), fora)
  assert.match(texto, /^# Orçamento anual$/m)
  assert.match(texto, /^## Detalhes$/m)
  assert.ok(texto.includes('Primeiro parágrafo, em duas linhas & com entidade ç ç.'))
  assert.ok(texto.includes('- Item um\n- Item dois'))
  assert.ok(texto.includes('linha 1\n  linha 2'), 'o recuo dentro de <pre> fica')
  assert.ok(texto.includes('a | b'))
  assert.deepEqual(titulosDeMarkdown(texto).map((t) => t.titulo), ['Orçamento anual', 'Detalhes'])
  assert.match(textoDeHtml('<html><head><title>Só o título</title></head><body><p>corpo</p></body></html>'), /^# Só o título\n\ncorpo$/)
})

test('decodificar: UTF-8 com BOM, UTF-16, Windows-1252 e binário', () => {
  assert.equal(decodificar(Buffer.from('\ufeffação', 'utf8')).replace(/^\ufeff/, ''), 'ação')
  assert.equal(decodificar(Buffer.from('\ufeffação', 'utf16le')), 'ação')
  assert.equal(decodificar(Buffer.from([0x61, 0xe7, 0xe3, 0x6f])), 'ação', 'ANSI do Windows')
  assert.equal(decodificar(Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00, 0x08])), null)
})

test('tipos de arquivo', () => {
  for (const ext of ['md', 'txt', 'html', 'htm', 'pdf', 'js', 'mjs', 'ts', 'tsx', 'json', 'ps1', 'sh', 'py', 'yml', 'yaml', 'toml', 'ini', 'css', 'sql']) {
    assert.ok(tipoDe(`C:\\pasta\\arquivo.${ext.toUpperCase()}`), ext)
  }
  for (const nome of ['a.exe', 'a.docx', 'a.png', 'semextensao', 'a.md.bak', '.gitignore']) assert.equal(tipoDe(nome), null, nome)
})

test('termos: sem palavras vazias, sem acento, por começo de palavra; número e sigla curta inteiros', () => {
  const termos = (c, o) => extrairTermos(c, o).map((t) => t.termo + (t.prefixo ? '*' : ''))
  assert.deepEqual(termos('Como eu reinicio o serviço do chat?'), ['reinicio*', 'servico*', 'chat*'])
  assert.deepEqual(termos('the quick setup of 8 GB'), ['quick*', 'setup*', '8', 'gb'])
  assert.deepEqual(termos('ORÇAMENTO orçamento Orcamento'), ['orcamento*'])
  assert.deepEqual(termos('--n-cpu-moe q8_0 b13361'), ['cpu*', 'moe*', 'q8', '0', 'b13361*'])
  assert.deepEqual(termos('o que é isso'), ['que', 'isso'].map((t) => `${t}*`), 'só palavras vazias: busca por elas mesmo')
  assert.deepEqual(termos(''), [])
  assert.deepEqual(termos(null), [])
  assert.deepEqual(termos('"*:()^'), [])
  assert.equal(extrairTermos(Array.from({ length: 100 }, (_, i) => `palavra${i}`).join(' ')).length, 16, 'consulta enorme é cortada')
})

test('termos: plural e singular que o começo de palavra não cobre', () => {
  assert.deepEqual(variantes('medicoes'), ['medicao', 'medicoes'])
  assert.deepEqual(variantes('medicao'), ['medicao', 'medicoes'])
  assert.deepEqual(variantes('locais'), ['local', 'locais'])
  assert.deepEqual(variantes('imagens'), ['imagem', 'imagen'])
  assert.deepEqual(variantes('tokens'), ['tokem', 'token'])
  assert.deepEqual(variantes('servidores'), ['servidor'])
  assert.deepEqual(variantes('especialistas'), ['especialista'])
  assert.deepEqual(variantes('b13361s'), ['b13361s'], 'código com número fica como está')
  assert.deepEqual(extrairTermos('medições', { plural: false }).map((t) => t.termo), ['medicoes'])
})

test('expressão do FTS: tudo entre aspas, nada vira operador', () => {
  assert.equal(expressaoFts(extrairTermos('placa NEAR vídeo AND "8 GB" OR NOT col:x*')), '"placa"* OR "near"* OR "video"* OR "8" OR "gb" OR "col"*')
  assert.equal(expressaoFts([{ termo: 'a"b', prefixo: true }]), '"a""b"*')
})

test('padrões de arquivo: ** atravessa pastas, * fica no nome, sem diferença de maiúsculas e de acento composto', () => {
  const casa = (padrao, caminho) => padraoParaRegex(padrao).test(caminho.normalize('NFC'))
  assert.ok(casa('**/*.md', 'README.md'))
  assert.ok(casa('**/*.md', 'a/b/c/README.MD'))
  assert.ok(!casa('**/*.md', 'a/b/README.mdx'))
  assert.ok(casa('*IA local*.md', 'IA local decisões e resultados.md'))
  assert.ok(!casa('*IA local*.md', 'sub/IA local.md'), '* não atravessa pasta')
  assert.ok(casa('*Imagem e vídeo*.md', 'Imagem e vi\u0301deo locais 8 GB.md'), 'nome vindo de um Mac, com o acento separado da letra')
  assert.ok(!casa('*Plataforma de IA*.md', 'Outro assunto plano de plataforma.md'))
  assert.ok(casa('docs/**', 'docs/a/b.txt'))
  assert.ok(casa('a+b (1).txt', 'a+b (1).txt'))
})
