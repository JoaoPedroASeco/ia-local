// HTML para texto legível, parecido com Markdown. Sem dependências e sem executar nada da página:
// o HTML é só percorrido como texto.
//
// O que sai: títulos (#), parágrafos, listas (- e 1.), tabelas simples (| a | b |), blocos de
// código (```), citações (>) e a lista de links da página, já como URLs absolutas.
// O que é tirado: script, style, noscript, svg, iframe, formulários e campos, e as áreas de
// navegação (nav, header, footer, aside). Também some o que a página esconde de quem lê
// (atributo hidden, aria-hidden, display:none no próprio elemento, comentários) e os caracteres
// invisíveis: é o lugar preferido de quem tenta passar instruções escondidas para um modelo.
//
// É um extrator tolerante, não um navegador: aceita tag sem fechar, aspas faltando e HTML cortado
// no meio. Página que só tem conteúdo depois de rodar JavaScript sai vazia.

// ---------- entidades ----------

const NOMES_LATIN1 = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ')
const GREGAS_MAIUSCULAS = 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho - Sigma Tau Upsilon Phi Chi Psi Omega'.split(' ')
const GREGAS_MINUSCULAS = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega'.split(' ')

const ENTIDADES = new Map(Object.entries({
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„',
  bull: '•', trade: '™', euro: '€', dagger: '†', Dagger: '‡', permil: '‰', lsaquo: '‹', rsaquo: '›',
  larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔', lArr: '⇐', rArr: '⇒', hArr: '⇔',
  le: '≤', ge: '≥', ne: '≠', asymp: '≈', equiv: '≡', infin: '∞', minus: '−', sum: '∑', prod: '∏', radic: '√',
  part: '∂', nabla: '∇', isin: '∈', cap: '∩', cup: '∪', int: '∫', there4: '∴', forall: '∀', exist: '∃',
  prime: '′', Prime: '″', oline: '‾', frasl: '⁄', ensp: ' ', emsp: ' ', thinsp: ' ',
  zwnj: '', zwj: '', lrm: '', rlm: '',
  OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ', fnof: 'ƒ', circ: 'ˆ', tilde: '˜',
}))
NOMES_LATIN1.forEach((nome, i) => ENTIDADES.set(nome, String.fromCharCode(160 + i)))
GREGAS_MAIUSCULAS.forEach((nome, i) => { if (nome !== '-') ENTIDADES.set(nome, String.fromCharCode(913 + i)) })
GREGAS_MINUSCULAS.forEach((nome, i) => ENTIDADES.set(nome, String.fromCharCode(945 + i)))

// Sem o ponto e vírgula só valem as mais comuns (como nos navegadores).
const SEM_PONTO_E_VIRGULA = new Set(['amp', 'lt', 'gt', 'quot', 'nbsp', 'copy', 'reg'])
// Códigos 128 a 159 escritos como número: na prática são do Windows-1252.
const WINDOWS_1252 = [0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178]

function doCodigo(n) {
  if (n >= 128 && n <= 159) n = WINDOWS_1252[n - 128]
  if (!(n > 0) || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return '�'
  return String.fromCodePoint(n)
}

/** Troca &amp;, &#231;, &#xe7; e companhia pelo caractere. O que não conhece fica como veio. */
export function decodificarEntidades(texto) {
  if (!texto.includes('&')) return texto
  return texto.replace(/&(?:#x([0-9a-f]{1,8})|#(\d{1,8})|([a-z][a-z0-9]{1,31}))(;?)/gi, (tudo, hexa, decimal, nome, fim) => {
    if (hexa) return doCodigo(parseInt(hexa, 16))
    if (decimal) return doCodigo(parseInt(decimal, 10))
    if (!fim && !SEM_PONTO_E_VIRGULA.has(nome)) return tudo
    return ENTIDADES.has(nome) ? ENTIDADES.get(nome) : tudo
  })
}

// Controles, hífen invisível, espaços de largura zero, marcas de direção e os "tag characters"
// (U+E0000 a U+E007F), que escondem texto de quem lê mas não de um modelo.
const INVISIVEIS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F­​-‏‪-‮⁠-⁤⁦-⁯﻿￹-￻\u{E0000}-\u{E007F}]/gu

export function limparInvisiveis(texto) {
  return String(texto ?? '').replace(INVISIVEIS, '')
}

/** Texto de uma linha só: sem caracteres invisíveis e com os espaços juntados. */
export function umaLinha(texto) {
  return limparInvisiveis(texto).replace(/\s+/g, ' ').trim()
}

// ---------- leitura das tags ----------

const VAZIOS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
// O conteúdo destes não é HTML: vai até a tag de fechamento, sem olhar o que há dentro.
const CRUS = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes'])

const espaco = (c) => c === 32 || c === 10 || c === 9 || c === 13 || c === 12

function lerTag(html, i) {
  const n = html.length
  let k = i + 1
  const fecha = html.charCodeAt(k) === 47
  if (fecha) k++
  const c = html.charCodeAt(k) | 32
  if (!(c >= 97 && c <= 122)) return null
  const inicioNome = k
  while (k < n) { const ch = html.charCodeAt(k); if (espaco(ch) || ch === 47 || ch === 62) break; k++ }
  const nome = html.slice(inicioNome, k).toLowerCase()
  const attrs = Object.create(null)
  for (;;) {
    while (k < n) { const ch = html.charCodeAt(k); if (!espaco(ch) && ch !== 47) break; k++ }
    if (k >= n) break
    if (html.charCodeAt(k) === 62) { k++; break }
    const inicio = k
    while (k < n) { const ch = html.charCodeAt(k); if (espaco(ch) || ch === 61 || ch === 62 || ch === 47) break; k++ }
    if (k === inicio) { k++; continue } // um "=" solto
    const chave = html.slice(inicio, k).toLowerCase()
    while (k < n && espaco(html.charCodeAt(k))) k++
    let valor = ''
    if (html.charCodeAt(k) === 61) {
      k++
      while (k < n && espaco(html.charCodeAt(k))) k++
      const aspa = html[k]
      if (aspa === '"' || aspa === "'") {
        const f = html.indexOf(aspa, k + 1)
        if (f < 0) { valor = html.slice(k + 1); k = n } else { valor = html.slice(k + 1, f); k = f + 1 }
      } else {
        const a = k
        while (k < n) { const ch = html.charCodeAt(k); if (espaco(ch) || ch === 62) break; k++ }
        valor = html.slice(a, k)
      }
    }
    if (!(chave in attrs)) attrs[chave] = valor
  }
  return { fim: k, fecha, nome, attrs }
}

const fechamentos = new Map()

/** Percorre o HTML chamando abre(nome, attrs), fecha(nome) e texto(pedaco, cru). */
export function percorrer(html, { abre, fecha, texto }) {
  const n = html.length
  let i = 0
  while (i < n) {
    const lt = html.indexOf('<', i)
    if (lt < 0) { texto(html.slice(i), null); break }
    if (lt > i) texto(html.slice(i, lt), null)
    if (html.startsWith('<!--', lt)) { const f = html.indexOf('-->', lt + 4); i = f < 0 ? n : f + 3; continue }
    if (html.startsWith('<![CDATA[', lt)) {
      const f = html.indexOf(']]>', lt + 9)
      texto(html.slice(lt + 9, f < 0 ? n : f), 'cdata')
      i = f < 0 ? n : f + 3
      continue
    }
    const seguinte = html.charCodeAt(lt + 1)
    if (seguinte === 33 || seguinte === 63) { const f = html.indexOf('>', lt + 2); i = f < 0 ? n : f + 1; continue } // <!doctype> e <?xml?>
    const tag = lerTag(html, lt)
    if (!tag) { texto('<', null); i = lt + 1; continue }
    i = tag.fim
    if (tag.fecha) { fecha(tag.nome); continue }
    abre(tag.nome, tag.attrs)
    if (CRUS.has(tag.nome)) {
      let re = fechamentos.get(tag.nome)
      if (!re) { re = new RegExp(`</${tag.nome}(?=[\\s/>])`, 'gi'); fechamentos.set(tag.nome, re) }
      re.lastIndex = i
      const m = re.exec(html)
      const fimDoConteudo = m ? m.index : n
      if (fimDoConteudo > i) texto(html.slice(i, fimDoConteudo), tag.nome)
      i = fimDoConteudo
    }
  }
}

// ---------- montagem do texto ----------

// Nunca viram texto.
const REMOVER = new Set(['script', 'style', 'noscript', 'svg', 'iframe', 'template', 'canvas', 'object', 'select', 'button', 'dialog',
  'textarea', 'datalist', 'audio', 'video', 'map', 'math', 'xmp', 'noembed', 'noframes'])
// Navegação e formulários: saem do texto, mas os links de dentro entram na lista de links.
const REMOVER_NAVEGACAO = new Set(['nav', 'header', 'footer', 'aside', 'form'])
// O mesmo, quando a página marca a área pelo atributo role (<div role="navigation">), e as
// janelas por cima do texto (aviso de cookies).
const PAPEIS_DE_NAVEGACAO = new Set(['navigation', 'banner', 'contentinfo', 'complementary', 'search', 'dialog', 'alertdialog'])
// Nestes o "escondido" não vale: há página que esconde o corpo inteiro até o JavaScript rodar.
const NUNCA_ESCONDIDOS = new Set(['html', 'body', 'main', 'article'])
const BLOCOS = new Set(['p', 'div', 'section', 'article', 'main', 'figure', 'figcaption', 'details', 'summary', 'address', 'fieldset',
  'legend', 'dl', 'dt', 'header', 'footer', 'nav', 'aside', 'form', 'center', 'hgroup', 'body', 'html', 'caption', 'thead', 'tbody',
  'tfoot', 'menu', 'search'])

function novoBuf(tipo, extra) {
  return { tipo, s: '', nl: 0, espaco: false, colar: false, soMarcador: false, marcaPos: 0, marcaNl: 0, ...extra }
}

// Texto corrido (os espaços já juntados). Cuida do espaço entre pedaços e das quebras pendentes.
function emitir(b, t, op) {
  const miolo = t.trim()
  if (!miolo) { if (b.s && !b.nl && !b.colar) b.espaco = true; return }
  if (b.nl) { if (b.s) b.s += b.nl > 1 ? '\n\n' : '\n'; b.nl = 0 } else if (b.s && !b.colar && !op?.colaAntes && (b.espaco || t.charCodeAt(0) === 32)) b.s += ' '
  b.s += miolo
  b.espaco = t.charCodeAt(t.length - 1) === 32
  b.colar = Boolean(op?.colaDepois)
  b.soMarcador = false
}

function quebra(b, n) {
  if (b.soMarcador) return
  if (b.s) b.nl = Math.max(b.nl, n)
  b.espaco = false
  b.colar = false
}

// Item de lista vazio não deixa o marcador para trás.
function desfazerMarcador(b) {
  if (!b.soMarcador) return
  b.s = b.s.slice(0, b.marcaPos)
  b.nl = b.marcaNl
  b.soMarcador = false
  b.colar = false
}

function marcador(b, marca) {
  desfazerMarcador(b)
  b.marcaPos = b.s.length
  b.marcaNl = b.nl
  if (b.s) b.s += b.nl > 1 ? '\n\n' : '\n'
  b.nl = 0
  b.s += marca
  b.soMarcador = true
  b.colar = true
  b.espaco = false
}

// Bloco pronto (título, tabela, código, citação), separado do resto por uma linha em branco.
function bloco(b, texto) {
  if (!texto) return
  if (b.soMarcador && !texto.includes('\n')) { b.s += texto; b.soMarcador = false; b.nl = 2; b.espaco = false; b.colar = false; return }
  b.soMarcador = false
  if (b.s) b.s += '\n\n'
  b.s += texto
  b.nl = 2
  b.espaco = false
  b.colar = false
}

function linguagem(classe) {
  const m = /(?:^|\s)(?:language|lang|highlight-source)-([a-z0-9+#._-]{1,24})/i.exec(classe ?? '')
  return m ? m[1].toLowerCase() : ''
}

// Dentro de um trecho escondido: estas tags podem não ter fechamento (<p>, <li>, <td>...), e a
// tag seguinte é que encerra o trecho. Sem isso um <p hidden> sem </p> engoliria o resto da página.
const RECIPIENTES = new Set(['ul', 'ol', 'dl', 'table'])
const ENCERRAM_P = new Set(['ul', 'ol', 'li', 'dd', 'table', 'pre', 'blockquote', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])
const PARTES_DE_TABELA = new Set(['table', 'thead', 'tbody', 'tfoot'])

function fimImplicito(pulado, nome, abrindo) {
  switch (pulado) {
    case 'p': return abrindo ? nome === 'p' || BLOCOS.has(nome) || ENCERRAM_P.has(nome) : nome !== 'p' && (BLOCOS.has(nome) || ENCERRAM_P.has(nome))
    case 'li': return abrindo ? nome === 'li' : nome === 'ul' || nome === 'ol'
    case 'dt': case 'dd': return abrindo ? nome === 'dt' || nome === 'dd' : nome === 'dl'
    case 'tr': return abrindo ? nome === 'tr' : PARTES_DE_TABELA.has(nome)
    case 'td': case 'th': return abrindo ? nome === 'td' || nome === 'th' || nome === 'tr' : nome === 'tr' || PARTES_DE_TABELA.has(nome)
    default: return false
  }
}

function escondido(nome, attrs) {
  if (NUNCA_ESCONDIDOS.has(nome)) return false
  if ('hidden' in attrs && attrs.hidden.trim().toLowerCase() !== 'until-found') return true
  if (attrs['aria-hidden'] !== undefined && attrs['aria-hidden'].trim().toLowerCase() === 'true') return true
  const estilo = attrs.style
  return Boolean(estilo && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(estilo))
}

const MAX_LINKS = 500

function construir(html, { baseUrl, brando }) {
  const raiz = novoBuf('raiz')
  const pilha = [raiz]
  let b = raiz
  const listas = []
  let pular = null // { nome, prof, coletar }
  let ancoraPulada = null
  let titulo = null
  let tituloOg = null
  let primeiroH1 = null
  let emTitulo = false
  let emCodigo = 0
  let conteudo = 0 // dentro de <article> ou <main>
  let ancora = null // { href, buf, pos } ou { href, fixo }
  let base = null
  let baseDefinida = false
  let propria = null
  try { base = new URL(baseUrl); const p = new URL(base); p.hash = ''; propria = p.href } catch { base = null }
  const links = []
  const ancoras = []
  const indice = new Map()

  function registrarLink(href, textoDaAncora, navegacao) {
    if (!base || !href) return
    let u
    try { u = new URL(decodificarEntidades(href).trim(), base) } catch { return }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return
    u.hash = ''
    const url = u.href
    if (url === propria || url.length > 2000) return
    const texto = umaLinha(textoDaAncora).replace(/^[#>\-\s`|]+/, '').slice(0, 120)
    const existente = indice.get(url)
    if (existente) {
      if (!existente.texto && texto) existente.texto = texto
      if (!navegacao) existente.navegacao = false
      return
    }
    if (links.length >= MAX_LINKS) return
    const item = { texto, url, navegacao }
    indice.set(url, item)
    links.push(url)
    ancoras.push(item)
  }

  function empilhar(tipo, extra) { b = novoBuf(tipo, extra); pilha.push(b) }

  function desempilhar() {
    const f = pilha.pop()
    b = pilha[pilha.length - 1]
    if (ancora && ancora.buf === f) ancora = { href: ancora.href, fixo: f.s.slice(ancora.pos) }
    desfazerMarcador(f)
    switch (f.tipo) {
      case 'h': {
        const t = umaLinha(f.s)
        if (t) { if (f.nivel === 1 && primeiroH1 === null) primeiroH1 = t; bloco(b, `${'#'.repeat(f.nivel)} ${t}`) }
        break
      }
      case 'pre': {
        const t = f.s.replace(/\r\n?/g, '\n').replace(/^\n+/, '').replace(/\s+$/, '')
        if (t) { const cerca = t.includes('```') ? '~~~~' : '```'; bloco(b, `${cerca}${f.lang ?? ''}\n${t}\n${cerca}`) }
        break
      }
      case 'citacao': {
        const t = f.s.trim()
        if (t) bloco(b, t.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n'))
        break
      }
      case 'celula': {
        const t = topo('tabela')
        if (t) (t.atual ??= []).push({ texto: f.s.trim(), th: f.th })
        else bloco(b, f.s.trim())
        break
      }
      case 'tabela': finalizarTabela(f); break
    }
  }

  function topo(tipo) {
    for (let i = pilha.length - 1; i > 0; i--) if (pilha[i].tipo === tipo) return pilha[i]
    return null
  }

  // Fecha até o bloco aberto mais próximo do tipo pedido, sem atravessar célula nem tabela
  // (um </h2> solto dentro de uma célula não desmonta a tabela em volta).
  function fecharAte(tipo) {
    const deTabela = tipo === 'tabela' || tipo === 'celula'
    let i = pilha.length - 1
    while (i > 0 && pilha[i].tipo !== tipo) {
      if (!deTabela && (pilha[i].tipo === 'celula' || pilha[i].tipo === 'tabela')) return
      i--
    }
    if (i <= 0) return
    while (pilha.length > i) desempilhar()
  }

  // Fecha a célula aberta da tabela mais interna e devolve essa tabela (ou null).
  function fecharCelula() {
    let it = -1
    let ic = -1
    for (let i = pilha.length - 1; i > 0; i--) {
      if (ic < 0 && pilha[i].tipo === 'celula') ic = i
      if (pilha[i].tipo === 'tabela') { it = i; break }
    }
    if (it < 0) return null
    if (ic > it) while (pilha.length > ic) desempilhar()
    return pilha[it]
  }

  function finalizarTabela(t) {
    if (t.atual?.length) t.linhas.push(t.atual)
    const solto = t.s.trim()
    if (solto) bloco(b, solto)
    const linhas = t.linhas.filter((l) => l.some((c) => c.texto))
    if (!linhas.length) return
    const colunas = linhas.reduce((m, l) => Math.max(m, l.length), 0)
    // Tabela usada para desenhar a página (uma coluna, tabela dentro de tabela, células com
    // parágrafos): o conteúdo sai como blocos, na ordem.
    const desenho = t.desenho || colunas < 2 || linhas.some((l) => l.some((c) => c.texto.includes('\n') || c.texto.length > 300))
    if (desenho) { for (const l of linhas) for (const c of l) bloco(b, c.texto); return }
    const linha = (l) => `| ${Array.from({ length: colunas }, (_, i) => (l[i]?.texto ?? '').replace(/\|/g, '\\|')).join(' | ')} |`
    bloco(b, [linha(linhas[0]), `| ${Array(colunas).fill('---').join(' | ')} |`, ...linhas.slice(1).map(linha)].join('\n'))
  }

  function fecharAncora() {
    if (!ancora) return
    const noLugar = ancora.fixo === undefined && ancora.buf === b
    const texto = ancora.fixo ?? (noLugar ? b.s.slice(ancora.pos) : '')
    registrarLink(ancora.href, texto, false)
    // Dois links que só atrapalham a leitura saem do texto: o "#" (ou "¶") que os sites põem ao
    // lado de cada título e o "Pular para o conteúdo" do topo da página.
    if (noLugar && ancora.href.trimStart().startsWith('#') && ancora.pos <= b.s.length) {
      const visivel = texto.trim()
      const marcaDeTitulo = b.tipo === 'h' && /^[#¶§🔗]{1,3}$/u.test(visivel)
      const pularParaConteudo = /skip/i.test(ancora.classe ?? '') || /^(?:skip to|pular para|ir para o conte|saltar para)/i.test(visivel)
      if (marcaDeTitulo || pularParaConteudo) { b.s = b.s.slice(0, ancora.pos); b.soMarcador = false; b.colar = false }
    }
    ancora = null
  }

  function novaLinhaNoCodigo() { if (b.s && !b.s.endsWith('\n')) b.s += '\n' }

  function abre(nome, attrs) {
    if (pular) {
      if (!pular.aninhado && fimImplicito(pular.nome, nome, true)) {
        pular = null
        ancoraPulada = null
      } else {
        if (RECIPIENTES.has(nome)) pular.aninhado++
        if (nome === pular.nome && !VAZIOS.has(nome)) pular.prof++
        else if (pular.coletar && nome === 'a' && attrs.href) ancoraPulada = { href: attrs.href, texto: '' }
        return
      }
    }
    if (nome === 'title') { emTitulo = titulo === null; return }
    if (nome === 'base') {
      if (!baseDefinida && attrs.href && base) {
        try { const u = new URL(decodificarEntidades(attrs.href).trim(), base); if (u.protocol === 'http:' || u.protocol === 'https:') base = u } catch {}
        baseDefinida = true
      }
      return
    }
    if (nome === 'meta') {
      if (tituloOg === null && (attrs.property ?? attrs.name ?? '').toLowerCase() === 'og:title' && attrs.content) tituloOg = umaLinha(decodificarEntidades(attrs.content))
      return
    }
    if (REMOVER.has(nome)) { if (!VAZIOS.has(nome)) pular = { nome, prof: 1, aninhado: 0, coletar: false }; return }
    // O <header> de dentro de um <article> ou <main> costuma ter o título do texto: esse fica.
    if (!brando && REMOVER_NAVEGACAO.has(nome) && !(nome === 'header' && conteudo > 0)) { pular = { nome, prof: 1, aninhado: 0, coletar: true }; return }
    if (escondido(nome, attrs)) { if (!VAZIOS.has(nome)) pular = { nome, prof: 1, aninhado: 0, coletar: false }; return }
    const papel = attrs.role === undefined ? '' : attrs.role.trim().toLowerCase()
    if (papel) {
      if (!brando && PAPEIS_DE_NAVEGACAO.has(papel) && !VAZIOS.has(nome) && !NUNCA_ESCONDIDOS.has(nome)) { pular = { nome, prof: 1, aninhado: 0, coletar: true }; return }
      if (papel === 'main') conteudo++ // vale como <main>: o <header> daqui para a frente é do texto
    }

    if (b.tipo === 'pre') {
      if (nome === 'br') b.s += '\n'
      else if (nome === 'code') { b.lang ||= linguagem(attrs.class); b.codigo = 'aberto' } else if (BLOCOS.has(nome) || nome === 'li' || nome === 'tr') novaLinhaNoCodigo()
      return
    }
    switch (nome) {
      case 'br': if (!b.soMarcador) { if (b.s && b.nl < 1) b.nl = 1; b.espaco = false; b.colar = false } return
      case 'hr': bloco(b, '---'); return
      case 'article': case 'main': conteudo++; quebra(b, 2); return
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
        if (b.tipo === 'h') desempilhar() // título anterior sem fechar
        empilhar('h', { nivel: Number(nome[1]) })
        return
      case 'pre': empilhar('pre', { lang: linguagem(attrs.class) }); return
      case 'code': emitir(b, '`', { colaDepois: true }); emCodigo++; return
      case 'blockquote': empilhar('citacao'); return
      case 'ul': case 'ol':
        quebra(b, listas.length ? 1 : 2)
        listas.push({ tipo: nome, n: Number.parseInt(attrs.start, 10) || 1 })
        return
      case 'li': {
        const l = listas[listas.length - 1]
        marcador(b, `${'  '.repeat(Math.max(0, listas.length - 1))}${l?.tipo === 'ol' ? `${l.n++}. ` : '- '}`)
        return
      }
      case 'table': {
        const fora = topo('tabela')
        if (fora) fora.desenho = true
        empilhar('tabela', { linhas: [], atual: null, desenho: attrs.role === 'presentation' || attrs.role === 'none' })
        return
      }
      case 'tr': {
        const t = fecharCelula()
        if (!t) { quebra(b, 1); return }
        if (t.atual?.length) t.linhas.push(t.atual)
        t.atual = []
        return
      }
      case 'td': case 'th': {
        const t = fecharCelula()
        if (!t) { quebra(b, 1); return }
        t.atual ??= []
        empilhar('celula', { th: nome === 'th' })
        return
      }
      case 'a':
        fecharAncora()
        if (attrs.href) ancora = { href: attrs.href, classe: attrs.class, buf: b, pos: b.s.length }
        return
      case 'dd': quebra(b, 1); return
      default: if (BLOCOS.has(nome)) quebra(b, 2)
    }
  }

  function fecha(nome) {
    if (pular) {
      if (nome === pular.nome) {
        if (--pular.prof === 0) { pular = null; ancoraPulada = null }
        return
      }
      if (!pular.aninhado && fimImplicito(pular.nome, nome, false)) {
        pular = null
        ancoraPulada = null
      } else {
        if (pular.aninhado && RECIPIENTES.has(nome)) pular.aninhado--
        if (nome === 'a' && ancoraPulada) { registrarLink(ancoraPulada.href, ancoraPulada.texto, true); ancoraPulada = null }
        return
      }
    }
    if (nome === 'title') { emTitulo = false; return }
    if (b.tipo === 'pre' && nome !== 'pre') {
      if (nome === 'code' && b.codigo === 'aberto') b.codigo = 'fechado'
      else if (BLOCOS.has(nome) || nome === 'li' || nome === 'tr') novaLinhaNoCodigo()
      return
    }
    switch (nome) {
      case 'article': case 'main': if (conteudo > 0) conteudo--; quebra(b, 2); return
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': fecharAte('h'); return
      case 'pre': fecharAte('pre'); return
      case 'code':
        if (!emCodigo) return
        emCodigo--
        if (b.colar && b.s.endsWith('`')) {
          // <code></code> vazio: tira o acento grave que abriu.
          b.s = b.s.slice(0, -1)
          b.colar = false
          if (b.s.endsWith(' ')) { b.s = b.s.slice(0, -1); b.espaco = true }
        } else emitir(b, '`', { colaAntes: true })
        return
      case 'blockquote': fecharAte('citacao'); return
      case 'ul': case 'ol': desfazerMarcador(b); listas.pop(); quebra(b, listas.length ? 1 : 2); return
      case 'li': desfazerMarcador(b); quebra(b, 1); return
      case 'table': fecharAte('tabela'); return
      case 'tr': {
        const t = fecharCelula()
        if (t?.atual) { if (t.atual.length) t.linhas.push(t.atual); t.atual = null }
        return
      }
      case 'td': case 'th': fecharCelula(); return
      case 'a': fecharAncora(); return
      case 'p': quebra(b, 2); return
      default: if (BLOCOS.has(nome)) quebra(b, 2)
    }
  }

  function texto(t, cru) {
    if (pular) { if (ancoraPulada && !cru && ancoraPulada.texto.length < 200) ancoraPulada.texto += decodificarEntidades(t); return }
    if (cru === 'title') { if (emTitulo) titulo = umaLinha(decodificarEntidades(t)); return }
    if (cru && cru !== 'cdata') return
    if (b.tipo === 'pre') {
      // Depois do </code>, o que sobra dentro do <pre> é enfeite do site (nome da linguagem, "copiar").
      if (b.codigo !== 'fechado') b.s += cru ? t : decodificarEntidades(t)
      return
    }
    // Os invisíveis saem antes de juntar os espaços (o \s do JavaScript conta o U+FEFF como espaço).
    emitir(b, limparInvisiveis(cru ? t : decodificarEntidades(t)).replace(/\s+/g, ' '))
  }

  percorrer(html, { abre, fecha, texto })
  fecharAncora()
  while (pilha.length > 1) desempilhar()
  desfazerMarcador(raiz)

  return {
    titulo: titulo || tituloOg || primeiroH1 || '',
    texto: limparInvisiveis(raiz.s).trim(),
    links,
    ancoras,
  }
}

/**
 * Extrai o texto de uma página HTML.
 * Devolve { titulo, texto, links: [urls absolutas], ancoras: [{ texto, url, navegacao }] }.
 */
export function extrairHtml(html, { baseUrl } = {}) {
  const r = construir(String(html ?? ''), { baseUrl, brando: false })
  if (r.texto.length >= 200) return r
  // Quase nada sobrou: há site antigo com a página inteira dentro de um <form> ou de um <header>.
  // Tenta de novo mantendo as áreas de navegação e fica com o resultado se ele for bem maior.
  const brando = construir(String(html ?? ''), { baseUrl, brando: true })
  return brando.texto.length >= 200 && brando.texto.length > r.texto.length * 2 ? brando : r
}

// ---------- outros formatos ----------

const RE_URL = /https?:\/\/[^\s<>"'`\\^{}|\u0000-\u001f]+/gi

/** URLs http(s) soltas num texto, sem a pontuação do fim. No máximo 500. */
export function urlsDoTexto(texto) {
  const vistos = new Set()
  for (const m of String(texto ?? '').matchAll(RE_URL)) {
    let bruto = m[0].replace(/[.,;:!?…'"”’»>\]]+$/u, '')
    // Parêntese no fim só fica se abriu dentro da URL ("...wiki/Node_(software)").
    while (bruto.endsWith(')') && bruto.split('(').length <= bruto.split(')').length - 1) bruto = bruto.slice(0, -1).replace(/[.,;:!?]+$/, '')
    try {
      const u = new URL(bruto)
      if (u.username || u.password) continue
      u.hash = ''
      vistos.add(u.href)
      if (vistos.size >= MAX_LINKS) break
    } catch {}
  }
  return [...vistos]
}

/** XML (RSS, Atom, sitemap) para texto: uma linha por elemento com conteúdo. */
export function xmlParaTexto(xml) {
  const linhas = []
  let atual = ''
  const fechar = () => { const t = umaLinha(atual); if (t) linhas.push(t); atual = '' }
  percorrer(String(xml ?? ''), {
    abre: fechar,
    fecha: fechar,
    texto: (t, cru) => {
      // CDATA com HTML dentro (descrição de item de RSS) vira texto.
      if (cru === 'cdata') atual += t.includes('<') ? ` ${construir(t, { brando: true }).texto} ` : t
      else atual += decodificarEntidades(t.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'))
    },
  })
  fechar()
  const links = urlsDoTexto(decodificarEntidades(String(xml ?? '')))
  return { texto: linhas.join('\n'), links }
}
