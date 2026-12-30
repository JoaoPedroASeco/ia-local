// PDF: com o leitor opcional instalado (instalar-pdf.ps1), o texto entra no índice; sem ele, o PDF é ignorado
// com o motivo. Os PDFs de teste são escritos aqui mesmo, byte a byte: nada é baixado.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirIndice } from '../indice.mjs'
import { temLeitorDePdf, SEM_LEITOR_DE_PDF } from '../extrair.mjs'
import { LIB } from '../perfis.mjs'

const instalado = temLeitorDePdf(LIB)
const pular = instalado ? false : `leitor de PDF não instalado em ${LIB} (rode instalar-pdf.ps1)`

/** Um PDF mínimo de texto: uma lista de linhas por página, em Helvetica, com os acentos do Windows-1252. */
export function pdfMinimo(paginas) {
  const texto = (s) => s.replace(/[\\()]/g, '\\$&')
  const objetos = []
  const ids = paginas.map((_, i) => 4 + i * 2)
  objetos[1] = '<< /Type /Catalog /Pages 2 0 R >>'
  objetos[2] = `<< /Type /Pages /Kids [${ids.map((n) => `${n} 0 R`).join(' ')}] /Count ${paginas.length} >>`
  objetos[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
  paginas.forEach((linhas, i) => {
    const desenho = linhas.length ? `BT /F1 12 Tf 72 720 Td 16 TL ${linhas.map((l) => `(${texto(l)}) Tj T*`).join(' ')} ET` : ''
    objetos[ids[i]] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${ids[i] + 1} 0 R >>`
    objetos[ids[i] + 1] = `<< /Length ${Buffer.byteLength(desenho, 'latin1')} >>\nstream\n${desenho}\nendstream`
  })
  let corpo = '%PDF-1.4\n'
  const posicoes = []
  for (let n = 1; n < objetos.length; n++) {
    posicoes[n] = Buffer.byteLength(corpo, 'latin1')
    corpo += `${n} 0 obj\n${objetos[n]}\nendobj\n`
  }
  const inicioDaTabela = Buffer.byteLength(corpo, 'latin1')
  corpo += `xref\n0 ${objetos.length}\n0000000000 65535 f \n`
  for (let n = 1; n < objetos.length; n++) corpo += `${String(posicoes[n]).padStart(10, '0')} 00000 n \n`
  corpo += `trailer\n<< /Size ${objetos.length} /Root 1 0 R >>\nstartxref\n${inicioDaTabela}\n%%EOF\n`
  return Buffer.from(corpo, 'latin1')
}

const criados = []
test.after(() => { for (const { raiz, indice } of criados) { indice.fechar(); fs.rmSync(raiz, { recursive: true, force: true }) } })
function ambiente(pastaLib) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'especialistas-pdf-'))
  const indice = abrirIndice(path.join(raiz, 'indice.db'), { pastaLib: pastaLib ?? path.join(raiz, 'sem-leitor') })
  const a = { raiz, indice, docs: indice.pastaDeDocumentos('musica'), perfil: { id: 'musica', documentos: true, pastas: [] } }
  fs.mkdirSync(a.docs, { recursive: true })
  criados.push(a)
  return a
}

const MANUAL = [
  ['Manual do sintetizador', 'O orçamento de ganho (gain staging) começa no pré-amplificador.', 'A segunda linha fala do oscilador.'],
  ['Capítulo de mixagem', 'O compressor paralelo soma o sinal seco ao comprimido.'],
]

test('sem o leitor, o PDF fica de fora com o motivo e o resto da pasta entra', async () => {
  const { indice, docs, perfil } = ambiente()
  fs.writeFileSync(path.join(docs, 'manual.pdf'), pdfMinimo(MANUAL))
  fs.writeFileSync(path.join(docs, 'nota.md'), 'Anotação sobre o oscilador.')
  const r = await indice.indexar(perfil)
  assert.equal(r.arquivos, 1)
  assert.deepEqual(r.ignorados, [{ arquivo: 'manual.pdf', motivo: SEM_LEITOR_DE_PDF }])
  assert.deepEqual(indice.consultar('musica', 'oscilador').map((t) => t.nome), ['nota.md'])
  assert.equal(indice.situacao('musica').leitorDePdf, false)
})

test('com o leitor, o texto do PDF entra no índice, com os acentos e a página como seção', { skip: pular }, async () => {
  const { indice, docs, perfil } = ambiente(LIB)
  fs.writeFileSync(path.join(docs, 'manual.pdf'), pdfMinimo(MANUAL))
  const r = await indice.indexar(perfil)
  assert.deepEqual([r.novos, r.arquivos, r.ignorados.length], [1, 1, 0])
  assert.equal(indice.situacao('musica').leitorDePdf, true)

  const [ganho] = indice.consultar('musica', 'orcamento ganho')
  assert.equal(ganho.nome, 'manual.pdf')
  assert.ok(ganho.texto.includes('O orçamento de ganho (gain staging) começa no pré-amplificador.'), ganho.texto)
  assert.ok(ganho.texto.includes('Manual do sintetizador\nO orçamento'), 'cada linha do PDF vira uma linha de texto')
  const paginas = indice.consultar('musica', 'compressor paralelo')
  assert.equal(paginas.length, 1)
  assert.ok(paginas[0].texto.includes('O compressor paralelo soma o sinal seco ao comprimido.'))
  assert.match(paginas[0].secao, /página [12]/)

  // Na segunda vez nada é lido de novo; trocar o arquivo reindexa.
  assert.equal((await indice.indexar(perfil)).inalterados, 1)
  fs.writeFileSync(path.join(docs, 'manual.pdf'), pdfMinimo([['Agora o manual fala de reverberação.']]))
  assert.equal((await indice.indexar(perfil)).alterados, 1)
  assert.deepEqual(indice.consultar('musica', 'compressor'), [])
  assert.equal(indice.consultar('musica', 'reverberacao').length, 1)
})

test('com o leitor: PDF de várias páginas guarda a página de cada trecho', { skip: pular }, async () => {
  const { indice, docs, perfil } = ambiente(LIB)
  const paginas = Array.from({ length: 6 }, (_, p) => Array.from({ length: 30 }, (_, l) => `Linha ${l} da folha ${p + 1} fala do assunto${p + 1}x e de mais nada que importe.`))
  fs.writeFileSync(path.join(docs, 'longo.pdf'), pdfMinimo(paginas))
  const r = await indice.indexar(perfil)
  assert.ok(r.pedacos >= 6, `${r.pedacos} pedaços`)
  for (const p of [1, 3, 6]) {
    const [t] = indice.consultar('musica', `assunto${p}x`)
    assert.equal(t.nome, 'longo.pdf')
    assert.ok(t.secao.includes(`página ${p}`) || t.secao.includes(`página ${p - 1}`), `assunto${p}x veio com a seção "${t.secao}"`)
    assert.ok(t.texto.includes(`da folha ${p} `))
  }
})

test('com o leitor: PDF sem texto e PDF quebrado ficam de fora com o motivo, sem derrubar a indexação', { skip: pular }, async () => {
  const { indice, docs, perfil } = ambiente(LIB)
  fs.writeFileSync(path.join(docs, 'digitalizado.pdf'), pdfMinimo([[]]))
  fs.writeFileSync(path.join(docs, 'quebrado.pdf'), Buffer.from('%PDF-1.4\nisto não é um PDF de verdade\n%%EOF\n', 'latin1'))
  fs.writeFileSync(path.join(docs, 'bom.pdf'), pdfMinimo([['Este aqui tem texto sobre equalizador.']]))
  const r = await indice.indexar(perfil)
  assert.equal(r.arquivos, 1)
  const motivos = Object.fromEntries(r.ignorados.map((i) => [i.arquivo, i.motivo]))
  assert.equal(motivos['digitalizado.pdf'], 'PDF sem texto (digitalizado?)')
  assert.match(motivos['quebrado.pdf'], /^PDF ilegível/)
  assert.deepEqual(indice.consultar('musica', 'equalizador').map((t) => t.nome), ['bom.pdf'])
})

test('com o leitor: adicionarArquivo aceita PDF e já devolve quantos pedaços entraram', { skip: pular }, async () => {
  const { indice } = ambiente(LIB)
  const r = await indice.adicionarArquivo('musica', 'C:\\Downloads\\Guia rápido.PDF', pdfMinimo(MANUAL))
  assert.deepEqual([r.nome, r.pedacos, r.substituiu, r.ignorado], ['Guia rápido.PDF', 1, false, undefined])
  assert.equal(indice.consultar('musica', 'oscilador')[0].nome, 'Guia rápido.PDF')
  assert.equal(await indice.removerArquivo('musica', 'Guia rápido.PDF'), true)
  assert.deepEqual(indice.consultar('musica', 'oscilador'), [])
})
