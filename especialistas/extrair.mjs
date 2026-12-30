// De um arquivo no disco ao texto que vai para o índice: Markdown, texto puro, HTML (sem a marcação),
// código e, se o leitor opcional estiver instalado, PDF. Devolve { texto, titulos } ou { ignorado: motivo }.

import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const CODIGO = ['.js', '.mjs', '.ts', '.tsx', '.json', '.ps1', '.sh', '.py', '.yml', '.yaml', '.toml', '.ini', '.css', '.sql']
export const TIPOS = {
  '.md': 'markdown', '.markdown': 'markdown', '.txt': 'texto', '.html': 'html', '.htm': 'html', '.pdf': 'pdf',
  ...Object.fromEntries(CODIGO.map((e) => [e, 'codigo'])),
}
export const EXTENSOES = Object.keys(TIPOS)
export const LIMITE_TEXTO = 5 * 1024 * 1024
export const LIMITE_PDF = 20 * 1024 * 1024
export const SEM_LEITOR_DE_PDF = 'leitor de PDF não instalado'

export const tipoDe = (arquivo) => TIPOS[path.extname(String(arquivo)).toLowerCase()] ?? null
export const limiteDe = (tipo) => (tipo === 'pdf' ? LIMITE_PDF : LIMITE_TEXTO)
const megas = (bytes) => `${Math.round(bytes / 1024 / 1024)} MB`
export const motivoDoTamanho = (tipo) => `acima de ${megas(limiteDe(tipo))}`

/** Bytes para texto: UTF-8 (com ou sem BOM), UTF-16 com BOM ou, se não for UTF-8 válido, Windows-1252. null = binário. */
export function decodificar(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return new TextDecoder('utf-16le').decode(buffer)
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) return new TextDecoder('utf-16be').decode(buffer)
  if (buffer.subarray(0, 8192).includes(0)) return null
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer) } catch { return new TextDecoder('windows-1252').decode(buffer) }
}

const limparTitulo = (t) => t.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '').replace(/\s+/g, ' ').trim().slice(0, 120)

/** Títulos de Markdown (# até ######), fora dos blocos de código. */
export function titulosDeMarkdown(texto) {
  const titulos = []
  let cerca = null
  let inicio = 0
  for (const linha of texto.split('\n')) {
    const abre = /^\s{0,3}(```+|~~~+)/.exec(linha)
    if (abre) {
      if (!cerca) cerca = abre[1][0]
      else if (abre[1][0] === cerca) cerca = null
    } else if (!cerca) {
      const m = /^ {0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(linha)
      const titulo = m && limparTitulo(m[2])
      if (titulo) titulos.push({ inicio, nivel: m[1].length, titulo, corta: true })
    }
    inicio += linha.length + 1
  }
  return titulos
}

const ENTIDADES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', bull: '•', middot: '·', times: '×', copy: '©', reg: '®', deg: '°', ordm: 'º', ordf: 'ª', euro: '€',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', agrave: 'à', atilde: 'ã', otilde: 'õ', acirc: 'â', ecirc: 'ê', ocirc: 'ô',
  ccedil: 'ç', uuml: 'ü', ntilde: 'ñ', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', Agrave: 'À', Atilde: 'Ã', Otilde: 'Õ',
  Acirc: 'Â', Ecirc: 'Ê', Ocirc: 'Ô', Ccedil: 'Ç',
}
function entidades(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (tudo, nome) => {
    if (nome[0] !== '#') return ENTIDADES[nome] ?? ENTIDADES[nome.toLowerCase()] ?? tudo
    const codigo = nome[1].toLowerCase() === 'x' ? parseInt(nome.slice(2), 16) : parseInt(nome.slice(1), 10)
    return codigo > 0 && codigo <= 0x10ffff && !(codigo >= 0xd800 && codigo <= 0xdfff) ? String.fromCodePoint(codigo) : ' '
  })
}
const semMarcas = (s) => s.replace(/<[^>]*>/g, '')

/** HTML sem a marcação: títulos viram "# ...", parágrafos e itens viram linhas, script e estilo somem. */
export function textoDeHtml(html) {
  let s = html.replace(/<!--[\s\S]*?-->/g, ' ')
  const tituloDaPagina = /<title[^>]*>([\s\S]*?)<\/title\s*>/i.exec(s)?.[1]
  s = s.replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
  // Fora de <pre>, quebra de linha do arquivo não significa nada.
  const pre = []
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre\s*>/gi, (_, dentro) => `\u0000${pre.push(semMarcas(dentro)) - 1}\u0000`)
  s = s.replace(/\s+/g, ' ')
  s = s.replace(/<h([1-6])\b[^>]*>(.*?)<\/h\1\s*>/gi, (_, n, t) => `\n\n${'#'.repeat(Number(n))} ${semMarcas(t).trim()}\n\n`)
  s = s.replace(/<li\b[^>]*>/gi, '\n- ').replace(/<\/t[dh]\s*>/gi, ' | ').replace(/<br\s*\/?>/gi, '\n')
  s = s.replace(/<\/?(p|div|section|article|header|footer|main|aside|nav|ul|ol|table|blockquote|dl|dt|dd|figure|figcaption|form|hr)\b[^>]*>/gi, '\n\n')
  s = s.replace(/<\/li\s*>/gi, '').replace(/<\/?tr\b[^>]*>/gi, '\n')
  s = entidades(semMarcas(s)).replace(/[ \t\f\v ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  // O conteúdo de <pre> volta por último, com os espaços e as quebras de linha como estavam.
  s = s.replace(/\n*\u0000(\d+)\u0000\n*/g, (_, i) => `\n\n${entidades(pre[Number(i)]).replace(/^\n+|\s+$/g, '')}\n\n`).trim()
  const titulo = tituloDaPagina && entidades(semMarcas(tituloDaPagina)).replace(/\s+/g, ' ').trim()
  return titulo && !/^# /m.test(s) ? `# ${titulo}\n\n${s}` : s
}

// O leitor de PDF (pdfjs-dist, da Mozilla) é opcional e fica fora do repositório: instalar-pdf.ps1.
const leitores = new Map()
function leitorDePdf(pastaLib) {
  const pacote = path.join(pastaLib, 'node_modules', 'pdfjs-dist')
  const entrada = path.join(pacote, 'legacy', 'build', 'pdf.mjs')
  if (!fs.existsSync(entrada)) return null
  if (!leitores.has(entrada)) {
    // Ao ser carregado sem a biblioteca de desenho, o leitor avisa que não consegue desenhar páginas.
    // Aqui só se lê o texto: esses três avisos ficam fora do registro, e só eles.
    const avisar = console.warn
    console.warn = (...a) => { if (!/^Warning: Cannot (polyfill|load "@napi-rs\/canvas")/.test(String(a[0]))) avisar(...a) }
    const carregando = import(pathToFileURL(entrada).href).then((pdfjs) => ({ pdfjs, pacote }))
    carregando.catch(() => {}).finally(() => { console.warn = avisar })
    leitores.set(entrada, carregando)
  }
  return leitores.get(entrada)
}
export const temLeitorDePdf = (pastaLib) => fs.existsSync(path.join(pastaLib, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs'))

async function textoDePdf(buffer, pastaLib) {
  const carregando = leitorDePdf(pastaLib)
  if (!carregando) return { ignorado: SEM_LEITOR_DE_PDF }
  let tarefa
  try {
    const { pdfjs, pacote } = await carregando
    // O leitor quer as pastas de apoio com barra normal e barra no fim.
    const apoio = (nome) => `${path.join(pacote, nome).replaceAll('\\', '/')}/`
    tarefa = pdfjs.getDocument({
      data: new Uint8Array(buffer), // cópia: o leitor fica com o buffer que recebe
      isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0,
      cMapUrl: apoio('cmaps'), cMapPacked: true, standardFontDataUrl: apoio('standard_fonts'),
    })
    const doc = await tarefa.promise
    const titulos = []
    let texto = ''
    for (let n = 1; n <= doc.numPages; n++) {
      const pagina = await doc.getPage(n)
      const { items } = await pagina.getTextContent()
      let linhas = ''
      let y = null
      for (const item of items) {
        if (typeof item.str !== 'string') continue
        const altura = item.height || 10
        const yItem = item.transform?.[5]
        // Linha nova quando a posição vertical muda; parágrafo novo quando o salto passa de uma linha e meia.
        if (y !== null && yItem !== undefined && linhas && !linhas.endsWith('\n') && Math.abs(yItem - y) > altura * 0.5) linhas += '\n'
        if (y !== null && yItem !== undefined && linhas.endsWith('\n') && !linhas.endsWith('\n\n') && Math.abs(yItem - y) > altura * 1.8) linhas += '\n'
        linhas += item.str
        if (item.hasEOL) linhas += '\n'
        if (yItem !== undefined && item.str.trim()) y = yItem
      }
      linhas = linhas.replace(/[ \t]+\n/g, '\n').trim()
      pagina.cleanup()
      if (!linhas) continue
      if (texto) texto += '\n\n'
      titulos.push({ inicio: texto.length, nivel: 1, titulo: `página ${n}`, corta: false })
      texto += linhas
    }
    return texto.trim() ? { texto, titulos } : { ignorado: 'PDF sem texto (digitalizado?)' }
  } catch (e) {
    return { ignorado: `PDF ilegível (${String(e?.name ?? 'erro')})` }
  } finally {
    await tarefa?.destroy().catch(() => {})
  }
}

/** Texto e títulos de um arquivo já lido. `tipo` vem de tipoDe(). */
export async function extrair(tipo, buffer, { pastaLib } = {}) {
  if (tipo === 'pdf') return textoDePdf(buffer, pastaLib ?? '')
  const bruto = decodificar(buffer)
  if (bruto === null) return { ignorado: 'arquivo binário' }
  const limpo = bruto.replace(/^﻿/, '').replace(/\r\n?/g, '\n').normalize('NFC')
  const texto = tipo === 'html' ? textoDeHtml(limpo) : limpo
  if (!texto.trim()) return { ignorado: 'arquivo vazio' }
  return { texto, titulos: tipo === 'markdown' || tipo === 'html' ? titulosDeMarkdown(texto) : [] }
}
