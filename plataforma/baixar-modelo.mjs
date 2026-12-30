// Baixa arquivos de modelo de um repositório público do Hugging Face, conferindo o sha256 que o próprio
// Hugging Face publica para cada arquivo (o "oid" do LFS). Retoma de onde parou; só grava o nome final
// depois de conferido. Nada é executado: são arquivos de pesos (GGUF).
//
//   node baixar-modelo.mjs <dono/repo> <pasta-destino> <caminho no repo> [<caminho> ...]
//   node baixar-modelo.mjs unsloth/Qwen4-35B-A3B-GGUF %LLM_RAIZ%\models\qwen4-35b-a3b UD-IQ4_XS/Qwen4-35B-A3B-UD-IQ4_XS-00001-of-00002.gguf
//
// O arquivo vai para <pasta-destino>\<nome do arquivo> (sem as subpastas do repositório, para as partes
// de um GGUF dividido ficarem juntas). Durante o download o nome termina em .parcial.
// Sai com código 0 só se todos os arquivos estiverem conferidos.

import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

const HF = 'https://huggingface.co'
const CURL = 'C:\\Windows\\System32\\curl.exe'
const CAB = { 'user-agent': 'plataforma-local' }
const agora = () => new Date().toTimeString().slice(0, 8)
const log = (...a) => console.log(agora(), ...a)
const GB = (n) => (n / 1e9).toFixed(2) + ' GB'

/** Tamanho e sha256 de cada arquivo, pela API do Hugging Face. */
export async function infoDoRepo(repo) {
  const r = await fetch(`${HF}/api/models/${repo}/tree/main?recursive=1`, { headers: CAB, signal: AbortSignal.timeout(60_000) })
  if (!r.ok) throw new Error(`o Hugging Face respondeu ${r.status} ao listar ${repo}`)
  const mapa = new Map()
  for (const f of await r.json()) if (f.type === 'file') mapa.set(f.path, { tamanho: f.size, sha256: f.lfs?.oid ?? null })
  return mapa
}

export function sha256DoArquivo(arquivo) {
  return new Promise((ok, erro) => {
    const h = crypto.createHash('sha256')
    fs.createReadStream(arquivo, { highWaterMark: 8 * 1024 * 1024 }).on('data', (d) => h.update(d)).on('error', erro).on('end', () => ok(h.digest('hex')))
  })
}

async function baixarUm(repo, caminho, destino, info) {
  const final = path.join(destino, path.basename(caminho))
  const parcial = final + '.parcial'
  if (!info?.sha256) throw new Error(`${caminho}: o Hugging Face não publica sha256 para ele; não baixo sem conferir`)
  if (fs.existsSync(final)) {
    log(`${path.basename(final)}: já existe, conferindo o sha256...`)
    if ((await sha256DoArquivo(final)) === info.sha256) { log('  conferido.'); return final }
    throw new Error(`${final} existe com sha256 diferente; apague à mão se quiser baixar de novo`)
  }
  const url = `${HF}/${repo}/resolve/main/${caminho.split('/').map(encodeURIComponent).join('/')}`
  // Com o curl do Windows: medido em 19/12/2026, 29 MB/s contra 1 MB/s do fetch do Node no mesmo arquivo.
  if (fs.existsSync(CURL)) {
    for (let tentativa = 1; tentativa <= 20; tentativa++) {
      const ja = fs.existsSync(parcial) ? fs.statSync(parcial).size : 0
      if (ja === info.tamanho) break
      if (ja > info.tamanho) { fs.rmSync(parcial); continue }
      log(`${path.basename(caminho)}: ${ja ? `retomando em ${GB(ja)}` : 'começando'} de ${GB(info.tamanho)} pelo curl (tentativa ${tentativa})`)
      const t0 = Date.now()
      const r = spawnSync(CURL, ['-L', '--fail', '-s', '-S', '--connect-timeout', '30', '--speed-time', '60', '--speed-limit', '100000', '-C', '-', '-A', CAB['user-agent'], '-o', parcial, url], { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true })
      const agoraTem = fs.existsSync(parcial) ? fs.statSync(parcial).size : 0
      log(`  ${GB(agoraTem)} de ${GB(info.tamanho)} (${(((agoraTem - ja) / 1e6) / Math.max(1, (Date.now() - t0) / 1000)).toFixed(1)} MB/s), curl saiu com ${r.status}`)
      if (agoraTem !== info.tamanho) await new Promise((ok) => setTimeout(ok, 15_000))
    }
  }
  for (let tentativa = 1; tentativa <= 20; tentativa++) {
    const ja = fs.existsSync(parcial) ? fs.statSync(parcial).size : 0
    if (ja === info.tamanho) break
    if (ja > info.tamanho) { fs.rmSync(parcial); continue }
    log(`${path.basename(caminho)}: ${ja ? `retomando em ${GB(ja)}` : 'começando'} de ${GB(info.tamanho)} (tentativa ${tentativa})`)
    try {
      const r = await fetch(url, {
        headers: { ...CAB, ...(ja ? { range: `bytes=${ja}-` } : {}) }, redirect: 'follow',
      })
      if (ja && r.status !== 206) throw new Error(`pedi a continuação e veio ${r.status}`)
      if (!ja && r.status !== 200) throw new Error(`respondeu ${r.status}`)
      const saida = fs.createWriteStream(parcial, { flags: ja ? 'a' : 'w' })
      let recebido = ja, ultimo = Date.now(), marcado = ja
      for await (const pedaco of r.body) {
        if (!saida.write(pedaco)) await new Promise((ok) => saida.once('drain', ok))
        recebido += pedaco.length
        if (Date.now() - ultimo > 30_000) {
          log(`  ${GB(recebido)} de ${GB(info.tamanho)} (${(((recebido - marcado) / 1e6) / ((Date.now() - ultimo) / 1000)).toFixed(1)} MB/s)`)
          ultimo = Date.now(); marcado = recebido
        }
      }
      await new Promise((ok, erro) => saida.end((e) => (e ? erro(e) : ok())))
    } catch (e) {
      log(`  falhou: ${e.message}; tentando de novo em 15 s`)
      await new Promise((ok) => setTimeout(ok, 15_000))
    }
  }
  if (!fs.existsSync(parcial) || fs.statSync(parcial).size !== info.tamanho) throw new Error(`${caminho}: não completou depois de 20 tentativas`)
  log(`${path.basename(caminho)}: completo, conferindo o sha256...`)
  const sha = await sha256DoArquivo(parcial)
  if (sha !== info.sha256) { fs.renameSync(parcial, parcial + '.errado'); throw new Error(`${caminho}: sha256 ${sha} diferente do publicado ${info.sha256} (guardado como .errado)`) }
  fs.renameSync(parcial, final)
  log(`  conferido: ${info.sha256}`)
  return final
}

async function principal() {
  const [repo, destino, ...caminhos] = process.argv.slice(2)
  if (!repo || !destino || !caminhos.length) { console.error('uso: node baixar-modelo.mjs <dono/repo> <pasta-destino> <caminho> [...]'); process.exit(2) }
  fs.mkdirSync(destino, { recursive: true })
  const infos = await infoDoRepo(repo)
  const total = caminhos.reduce((s, c) => s + (infos.get(c)?.tamanho ?? 0), 0)
  log(`${repo}: ${caminhos.length} arquivo(s), ${GB(total)}, para ${destino}`)
  const t0 = Date.now()
  const registro = { repo, origem: `${HF}/${repo}`, baixadoEm: new Date().toISOString(), arquivos: [] }
  for (const c of caminhos) {
    const info = infos.get(c)
    if (!info) throw new Error(`${c} não existe em ${repo}`)
    const arquivo = await baixarUm(repo, c, destino, info)
    registro.arquivos.push({ caminho: c, arquivo, tamanho: info.tamanho, sha256: info.sha256 })
  }
  fs.writeFileSync(path.join(destino, 'origem.json'), JSON.stringify(registro, null, 2) + '\n')
  log(`tudo conferido em ${((Date.now() - t0) / 60000).toFixed(1)} min`)
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/')}`) principal().catch((e) => { log('ERRO:', e.message); process.exit(1) })
