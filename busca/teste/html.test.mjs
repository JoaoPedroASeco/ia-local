// Extração de texto do HTML (sem rede). node --test teste/
import test from 'node:test'
import assert from 'node:assert/strict'
import { extrairHtml, xmlParaTexto, urlsDoTexto, decodificarEntidades, limparInvisiveis } from '../html.mjs'
import { ARTIGO } from './falsos.mjs'

const BASE = 'https://site.exemplo/dir/pagina.html'
const texto = (html) => extrairHtml(html, { baseUrl: BASE }).texto

test('página comum: título, parágrafos, lista, código e tabela em texto parecido com Markdown', () => {
  const r = extrairHtml(ARTIGO, { baseUrl: 'https://site.exemplo/artigo' })
  assert.equal(r.titulo, 'Artigo de teste & exemplo')
  assert.equal(r.texto, [
    '# Como definir um tempo limite',
    '',
    'Primeiro parágrafo, com um link relativo e um link de fora.',
    '',
    '- item um',
    '- item dois',
    '',
    '```js',
    'const r = await fetch(url, { signal: AbortSignal.timeout(5000) })',
    '```',
    '',
    '| Opção | Padrão |',
    '| --- | --- |',
    '| timeout | 15 s |',
    '',
    'Último parágrafo.',
  ].join('\n'))
})

test('tira script, style, noscript, svg, iframe, comentário e as áreas de navegação', () => {
  const t = texto(`<html><head><style>.a{}</style><script>alert('<b>x</b>')</script></head><body>
    <header>CABECALHO</header><nav>MENU</nav><aside>LATERAL</aside>
    <p>visível</p><noscript>SEM-SCRIPT</noscript><svg><title>ICONE</title><text>SVG</text></svg>
    <iframe src="x">IFRAME</iframe><!-- COMENTARIO --><form><input value="CAMPO"><button>BOTAO</button></form>
    <template>MODELO</template><select><option>OPCAO</option></select><textarea>AREA</textarea>
    <footer>RODAPE</footer><p>fim</p></body></html>`)
  assert.equal(t, 'visível\n\nfim')
})

test('tira o que a página esconde de quem lê', () => {
  const t = texto(`<p>um</p>
    <div hidden>ESCONDIDO <div>ANINHADO</div> AINDA</div>
    <span aria-hidden="true">ICONE</span>
    <div style="color:red; display : none">CSS</div>
    <p style="visibility:hidden">INVISIVEL</p>
    <p>dois</p>`)
  assert.equal(t, 'um\n\ndois')
})

test('um <p hidden> ou <li hidden> sem fechamento não engole o resto da página', () => {
  assert.equal(texto('<p>antes</p><p hidden>SECRETO<p>depois</p><p>fim</p>'), 'antes\n\ndepois\n\nfim')
  assert.equal(texto('<ul><li>a<li hidden>SECRETO<li>c</ul><p>fim</p>'), '- a\n- c\n\nfim')
  assert.equal(texto('<ul><li hidden>S1<ul><li>S2</li></ul></li><li>visível</li></ul>'), '- visível')
  assert.equal(texto('<div><p hidden>SECRETO</div><p>depois</p>'), 'depois')
  assert.equal(texto('<table><tr><td hidden>SECRETO<td>b<td>c</table>'), '| b | c |\n| --- | --- |')
})

test('o corpo escondido até o JavaScript rodar ainda é lido', () => {
  assert.equal(texto('<html><body style="display:none"><main hidden><p>conteúdo</p></main></body></html>'), 'conteúdo')
})

test('caracteres invisíveis e de controle somem', () => {
  const invisiveis = '​‍⁠﻿­‮\u{E0049}\u{E0047}\u{E004E}\u0007'
  assert.equal(texto(`<p>a${invisiveis}b</p>`), 'ab')
  assert.equal(limparInvisiveis(`x${invisiveis}y`), 'xy')
  assert.equal(texto('<p>a&#8203;b&#x200d;c&shy;d</p>'), 'abcd')
})

test('entidades: nomes, números, Windows-1252 e as desconhecidas', () => {
  assert.equal(decodificarEntidades('&amp; &lt;b&gt; &quot;x&quot; &apos;y&apos;'), '& <b> "x" \'y\'')
  assert.equal(decodificarEntidades('a&ccedil;&atilde;o cora&ccedil;&atilde;o p&atilde;o &Eacute; &yuml; &nbsp;|'), 'ação coração pão É ÿ  |')
  assert.equal(decodificarEntidades('&#231;&#xe7;&#XE7; &#128512; &#x1F600;'), 'ççç 😀 😀')
  assert.equal(decodificarEntidades('&#147;aspas&#148; &#150; &#133;'), '“aspas” – …')
  assert.equal(decodificarEntidades('&mdash; &hellip; &euro; &rarr; &alpha;&Omega; &copy; &reg;'), '— … € → αΩ © ®')
  assert.equal(decodificarEntidades('&naoexiste; &amp &copy 2026 &para=1 &#0; &#xD800; &#99999999;'), '&naoexiste; & © 2026 &para=1 � � �')
  assert.equal(texto('<p>caf&eacute;&nbsp;com&nbsp;leite &lt;script&gt;</p>'), 'café com leite <script>')
})

test('títulos, listas aninhadas e numeradas, citação e linha', () => {
  const t = texto(`<h1>Um</h1><h2>Dois <em>com ênfase</em></h2><h6>Seis</h6>
    <ul><li>a</li><li>b<ul><li>b1</li><li>b2</li></ul></li><li></li></ul>
    <ol start="3"><li>três</li><li>quatro</li></ol>
    <blockquote><p>citação</p><p>segunda linha</p></blockquote><hr><p>fim</p>`)
  assert.equal(t, ['# Um', '', '## Dois com ênfase', '', '###### Seis', '', '- a', '- b', '  - b1', '  - b2', '', '3. três', '4. quatro', '',
    '> citação', '>', '> segunda linha', '', '---', '', 'fim'].join('\n'))
})

test('código: bloco com linguagem, espaços preservados e código no meio da frase', () => {
  const t = texto('<p>Use <code>npm test</code> ou <code></code>nada.</p><pre><code class="hljs language-python">def f(x):\n    return x &lt; 1\n\n\nprint(f(2))</code></pre><pre>sem\tlinguagem<br>duas linhas</pre>')
  assert.equal(t, 'Use `npm test` ou nada.\n\n```python\ndef f(x):\n    return x < 1\n\n\nprint(f(2))\n```\n\n```\nsem\tlinguagem\nduas linhas\n```')
  assert.match(texto('<pre>tem ``` dentro</pre>'), /^~~~~\ntem ``` dentro\n~~~~$/)
})

test('tabelas: simples vira tabela, de desenho vira blocos, célula sem fechar funciona', () => {
  assert.equal(texto('<table><caption>Preços</caption><thead><tr><th>Item<th>Valor</tr></thead><tbody><tr><td>a|b<td>1<tr><td>c</td></tr></tbody></table>'),
    'Preços\n\n| Item | Valor |\n| --- | --- |\n| a\\|b | 1 |\n| c |  |')
  assert.equal(texto('<table><tr><td><table><tr><td>x</td><td>y</td></tr></table></td><td><p>um</p><p>dois</p></td></tr></table>'),
    '| x | y |\n| --- | --- |\n\num\n\ndois')
  assert.equal(texto('<table><tr><td>só uma coluna</td></tr><tr><td>outra linha</td></tr></table>'), 'só uma coluna\n\noutra linha')
})

test('links: absolutos, sem fragmento, sem repetição, com <base> e sem esquemas estranhos', () => {
  const r = extrairHtml(`<html><head><base href="/base/"></head><body>
    <a href="a.html">A</a> <a href="a.html#parte">A de novo</a> <a href="/raiz?x=1&amp;y=2">Raiz</a>
    <a href="https://outro.exemplo/p#z">Outro</a> <a href="//cdn.exemplo/x">Sem esquema</a>
    <a href="#topo">Âncora</a> <a href="javascript:alert(1)">JS</a> <a href="mailto:a@b.c">Mail</a>
    <a href="https://u:s@senha.exemplo/">Senha</a> <a>sem href</a> <a href="">vazio</a>
    <a href="b.html"><h3>Título dentro do link</h3></a>
    <nav><a href="/menu">Menu</a></nav><div hidden><a href="/escondido">Escondido</a></div>
    </body></html>`, { baseUrl: BASE })
  assert.deepEqual(r.links, [
    'https://site.exemplo/base/a.html', 'https://site.exemplo/raiz?x=1&y=2', 'https://outro.exemplo/p', 'https://cdn.exemplo/x',
    'https://site.exemplo/base/', 'https://site.exemplo/base/b.html', 'https://site.exemplo/menu',
  ])
  const porUrl = Object.fromEntries(r.ancoras.map((a) => [a.url, a]))
  assert.equal(porUrl['https://site.exemplo/base/a.html'].texto, 'A')
  assert.equal(porUrl['https://site.exemplo/base/b.html'].texto, 'Título dentro do link')
  assert.equal(porUrl['https://site.exemplo/menu'].navegacao, true)
  assert.equal(porUrl['https://outro.exemplo/p'].navegacao, false)
})

test('página inteira dentro de um <form> (site antigo) ainda é lida', () => {
  const corpo = `<p>${'Texto de verdade da página. '.repeat(12)}</p>`
  const r = extrairHtml(`<html><body><form id="aspnetForm"><input type="hidden" value="x">${corpo}</form></body></html>`, { baseUrl: BASE })
  assert.ok(r.texto.startsWith('Texto de verdade da página.'))
  assert.ok(r.texto.length > 300)
})

test('o <header> de dentro do artigo fica; o do site sai', () => {
  assert.equal(texto('<header><h1>Nome do site</h1></header><article><header><h1>Título do texto</h1></header><p>corpo</p></article>'), '# Título do texto\n\ncorpo')
})

test('áreas marcadas por role (navigation, banner, dialog...) saem; role=main vale como <main>', () => {
  const r = extrairHtml(`<body><a href="#conteudo" class="skip-to-content">Skip to content</a><a href="#c">Pular para o conteúdo</a>
    <div role="navigation"><div><a href="/guia">Guia</a></div><div>MENU</div></div>
    <div role="banner">TOPO</div><div role="dialog">Aceita os cookies?</div><div role="search">BUSCA</div>
    <div role="main" id="conteudo"><header><h1>Título do texto</h1></header>
      <h2>Seção<span><a class="mark" href="#secao">#</a></span></h2><h3>Outra <a href="#outra">¶</a></h3>
      <p>Corpo com <a href="#nota">uma nota</a>.</p>
      <pre class="language-json"><code>{ "a": 1 }\n</code><div class="code-toolbar"><span class="code-language">json</span><button>copy</button></div></pre>
    </div>
    <div role="contentinfo">RODAPE</div><div role="complementary">LATERAL</div></body>`, { baseUrl: BASE })
  assert.equal(r.texto, '# Título do texto\n\n## Seção\n\n### Outra\n\nCorpo com uma nota.\n\n```json\n{ "a": 1 }\n```')
  assert.deepEqual(r.links, ['https://site.exemplo/guia'])
  assert.equal(r.ancoras[0].navegacao, true)
})

test('HTML quebrado: tags sem fechar, aspas faltando, cortado no meio, sinais soltos', () => {
  assert.equal(texto('<p>um<p>dois<div>três <b>quatro'), 'um\n\ndois\n\ntrês quatro')
  assert.equal(texto('<p>a < b e c > d</p>'), 'a < b e c > d')
  assert.equal(texto('<p title="sem fim>texto</p><p>outro'), '')
  assert.equal(texto('<p>antes</p><a href="x'), 'antes')
  assert.equal(texto('<p>antes</p><script>var a = 1'), 'antes')
  assert.equal(texto('<p>antes</p><!-- comentário sem fim <p>depois</p>'), 'antes')
  assert.equal(texto('<p>ok</p><'), 'ok\n\n<')
  assert.equal(texto(''), '')
  assert.equal(texto('texto sem tag nenhuma'), 'texto sem tag nenhuma')
  assert.equal(texto('<h2>título sem fechar<p>parágrafo'), '## título sem fechar parágrafo')
  assert.equal(texto('<td>célula solta</td><li>item solto'), 'célula solta\n- item solto')
  assert.equal(texto('<P CLASS=x>MAIÚSCULAS</P><BR/><Br>fim'), 'MAIÚSCULAS\n\nfim')
})

test('título: <title>, depois og:title, depois o primeiro h1', () => {
  assert.equal(extrairHtml('<title>  Um\n título </title><h1>H1</h1>').titulo, 'Um título')
  assert.equal(extrairHtml('<meta property="og:title" content="Do og &amp; cia"><h1>H1</h1>').titulo, 'Do og & cia')
  assert.equal(extrairHtml('<p>x</p><h1>Só o <b>H1</b></h1>').titulo, 'Só o H1')
  assert.equal(extrairHtml('<p>nada</p>').titulo, '')
})

test('um HTML grande e repetitivo é processado depressa', () => {
  const grande = `<html><body>${'<div class="a"><p>linha <b>com</b> <a href="/x">link</a> &amp; texto</p></div>\n'.repeat(20000)}</body></html>`
  const inicio = Date.now()
  const r = extrairHtml(grande, { baseUrl: BASE })
  assert.ok(Date.now() - inicio < 5000, `levou ${Date.now() - inicio} ms`)
  assert.ok(r.texto.length > 300000)
  assert.deepEqual(r.links, ['https://site.exemplo/x'])
  // Entrada feita para ser lenta: milhares de aspas sem fechar e de "<" soltos.
  const ruim = '<a href="'.repeat(20000) + '<'.repeat(20000)
  const t0 = Date.now()
  extrairHtml(ruim, { baseUrl: BASE })
  assert.ok(Date.now() - t0 < 5000, `levou ${Date.now() - t0} ms`)
})

test('XML (RSS): um elemento por linha, CDATA lido, links achados', () => {
  const r = xmlParaTexto('<?xml version="1.0"?><rss><channel><title>Notícias &amp; cia</title><item><title><![CDATA[Primeira & única]]></title><link>https://feed.exemplo/1</link><description><![CDATA[<p>Resumo <b>curto</b></p>]]></description></item></channel></rss>')
  assert.equal(r.texto, 'Notícias & cia\nPrimeira & única\nhttps://feed.exemplo/1\nResumo curto')
  assert.deepEqual(r.links, ['https://feed.exemplo/1'])
})

test('URLs soltas num texto: sem pontuação do fim e sem fragmento', () => {
  assert.deepEqual(urlsDoTexto('Veja https://a.exemplo/x. E (https://pt.wikipedia.org/wiki/Node_(software)), http://b.exemplo/y?z=1#frag! Fim: "https://c.exemplo/".'),
    ['https://a.exemplo/x', 'https://pt.wikipedia.org/wiki/Node_(software)', 'http://b.exemplo/y?z=1', 'https://c.exemplo/'])
  assert.deepEqual(urlsDoTexto('nada aqui, nem ftp://x.exemplo nem https://u:s@senha.exemplo/'), [])
})
