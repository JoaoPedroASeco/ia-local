// Baixa os modelos das receitas, direto dos repositórios oficiais no Hugging Face, e confere o sha256.
//
//   node baixar.mjs --listar                 o que cada receita pede e o que falta
//   node baixar.mjs z-turbo qwen21-editar    baixa o que falta dessas receitas
//   node baixar.mjs --tudo                   todas as receitas
//
// Só safetensors (dados, não código). Um arquivo só entra na pasta de modelos depois de conferido.

import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { RECEITAS, modelosDe, receita } from './receitas.mjs'

const GB = (b) => `${(b / 1e9).toFixed(1)} GB`
const agora = () => new Date().toLocaleTimeString('pt-BR')

export function sha256(arquivo) {
  return new Promise((ok, erro) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(arquivo, { highWaterMark: 8 * 1024 * 1024 }).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', erro)
  })
}

function curl(url, destino) {
  return new Promise((ok) => {
    const p = spawn('curl.exe', ['-L', '--fail', '--silent', '--show-error', '--retry', '5', '--retry-delay', '5', '-C', '-', '-o', destino, url], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    let err = ''
    p.stderr.on('data', (d) => { err += d })
    p.on('close', (codigo) => ok({ codigo, err: err.trim() }))
  })
}

/** Baixa um arquivo do catálogo. Devolve { ok, segundos } ou { ok: false, erro }. */
export async function baixarArquivo(m, log = console.log) {
  if (m.presente) return { ok: true, jaTinha: true }
  fs.mkdirSync(path.dirname(m.destino), { recursive: true })
  const parcial = `${m.destino}.parcial`
  const t0 = Date.now()
  const r = await curl(m.url, parcial)
  if (r.codigo !== 0) return { ok: false, erro: `curl saiu com ${r.codigo}: ${r.err.slice(0, 200)}` }
  const tamanho = fs.statSync(parcial).size
  if (tamanho !== m.bytes) return { ok: false, erro: `tamanho ${tamanho}, esperado ${m.bytes}` }
  const soma = await sha256(parcial)
  if (soma !== m.sha256) { fs.rmSync(parcial); return { ok: false, erro: `sha256 ${soma}, esperado ${m.sha256} (arquivo apagado)` } }
  fs.renameSync(parcial, m.destino)
  const segundos = (Date.now() - t0) / 1000
  log(`[${agora()}] ok  ${m.chave}  ${GB(m.bytes)} em ${segundos.toFixed(0)} s (${(m.bytes / 1e6 / segundos).toFixed(0)} MB/s, sha256 conferido)`)
  return { ok: true, segundos }
}

/** Arquivos que faltam para um conjunto de receitas, sem repetir. */
export function faltando(ids) {
  const vistos = new Map()
  for (const id of ids) {
    const r = receita(id)
    if (!r) throw new Error(`receita desconhecida: ${id}`)
    for (const m of modelosDe(r)) if (!m.presente) vistos.set(m.chave, m)
  }
  return [...vistos.values()]
}

async function emParalelo(itens, n, fn) {
  const fila = [...itens]
  const resultados = []
  await Promise.all(Array.from({ length: n }, async () => {
    for (let item; (item = fila.shift());) resultados.push([item, await fn(item)])
  }))
  return resultados
}

if (process.argv[1]?.endsWith('baixar.mjs')) {
  const args = process.argv.slice(2)
  if (args.includes('--listar') || !args.length) {
    for (const r of RECEITAS) {
      const ms = modelosDe(r)
      const falta = ms.filter((m) => !m.presente)
      console.log(`${r.id.padEnd(22)} ${GB(ms.reduce((s, m) => s + m.bytes, 0)).padStart(8)}  ${falta.length ? `faltam ${falta.length} arquivos (${GB(falta.reduce((s, m) => s + m.bytes, 0))})` : 'pronta'}`)
    }
    process.exit(0)
  }
  const ids = args.includes('--tudo') ? RECEITAS.map((r) => r.id) : args.filter((a) => !a.startsWith('--'))
  const lista = faltando(ids) // na ordem das receitas pedidas: a primeira fica pronta primeiro
  if (!lista.length) { console.log('Nada a baixar: tudo presente.'); process.exit(0) }
  console.log(`[${agora()}] ${lista.length} arquivos, ${GB(lista.reduce((s, m) => s + m.bytes, 0))}:`)
  for (const m of lista) console.log(`   ${GB(m.bytes).padStart(8)}  ${m.chave}  <-  ${m.url.replace('https://huggingface.co/', '')}`)
  const res = await emParalelo(lista, Number(process.env.ESTUDIO_PARALELO ?? 6), (m) => baixarArquivo(m))
  const falhas = res.filter(([, r]) => !r.ok)
  for (const [m, r] of falhas) console.log(`[${agora()}] FALHOU ${m.chave}: ${r.erro}`)
  console.log(`[${agora()}] fim: ${res.length - falhas.length} de ${res.length} baixados e conferidos`)
  process.exit(falhas.length ? 1 : 0)
}
