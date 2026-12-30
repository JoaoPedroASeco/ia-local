// Ciclo de melhoria: procura uma versão nova do llama.cpp, baixa, mede contra a atual e, se passar no
// portão, deixa pronta para virar o padrão. Um comando faz tudo; nada vira padrão sem passar na medição.
//
//   node ciclo.mjs                 um ciclo (só roda com a placa livre e dentro do horário do config)
//   node ciclo.mjs --agora         ignora o horário e a ociosidade (jogo aberto continua barrando)
//   node ciclo.mjs --promover      promove sozinho se o portão passar (padrão: espera o seu clique)
//   node ciclo.mjs --canal ultimo  mede o build mais novo de todos, e não a versão estável
//   node ciclo.mjs situacao        o que o último ciclo fez
//
// De onde vem: só dos lançamentos oficiais em github.com/ggml-org/llama.cpp. O zip é conferido pelo
// sha256 que o GitHub publica para o arquivo; sem sha256, ou diferente, nada é extraído nem executado.
// A build nova vai para uma pasta ao lado das outras (%LLM_RAIZ%\llama.cpp\<build>): a atual
// continua lá, e `node atualizar.mjs desfazer` volta um passo.
//
// O portão é o do atualizar.mjs: velocidade num agente (leitura e geração natural, com a configuração
// deste hardware) e a prova rápida (ferramentas e código), o candidato e o atual na mesma sessão.

import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { AQUI, carregarConfig } from './planejar.mjs'
import { jogoAberto } from './jogos.mjs'
import { historico, promover, testar } from './atualizar.mjs'

const REPO = 'https://api.github.com/repos/ggml-org/llama.cpp'
const ORIGEM_DOWNLOAD = 'https://github.com/ggml-org/llama.cpp/releases/download/'
const CAB = { headers: { accept: 'application/vnd.github+json', 'user-agent': 'plataforma-local' } }
const TAR = 'C:\\Windows\\System32\\tar.exe'
const numero = (build) => Number(String(build).replace(/\D/g, ''))
const agora = () => new Date().toTimeString().slice(0, 8)

async function github(caminho) {
  const r = await fetch(`${REPO}${caminho}`, { ...CAB, signal: AbortSignal.timeout(30_000) })
  if (!r.ok) throw new Error(`o GitHub respondeu ${r.status} em ${caminho}`)
  return r.json()
}

/** Build candidato: a versão estável mais nova (v1.x aponta para um build bNNNNN) ou o build mais novo. */
export async function candidato(canal = 'estavel') {
  if (canal === 'ultimo') {
    const j = (await github('/releases?per_page=1'))[0]
    return { build: j.tag_name, versao: null, publicado: j.published_at }
  }
  const estavel = await github('/releases/latest')
  // O lançamento estável traz um arquivo de texto com o build a que ele corresponde.
  const marca = (estavel.assets ?? []).find((a) => a.name === 'nightly-tag.txt')
  let build = null
  if (marca) {
    const t = await (await fetch(marca.browser_download_url, { signal: AbortSignal.timeout(30_000) })).text()
    build = /\bb\d{4,6}\b/.exec(t)?.[0] ?? null
  }
  if (!build) throw new Error(`não achei o build da versão estável ${estavel.tag_name}`)
  return { build, versao: estavel.tag_name, publicado: estavel.published_at }
}

/** Zips do Windows com CUDA de um build: o programa e, se preciso, as bibliotecas do CUDA. */
export function escolherArquivos(assets, cudaEmUso = '13') {
  const doCuda = (re) => (assets ?? []).filter((a) => re.test(a.name)).sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }))[0] ?? null
  const programa = doCuda(new RegExp(`^llama-b\\d+-bin-win-cuda-${cudaEmUso}\\.[\\d.]+-x64\\.zip$`))
  const cuda = doCuda(new RegExp(`^cudart-llama-bin-win-cuda-${cudaEmUso}\\.[\\d.]+-x64\\.zip$`))
  return { programa, cuda }
}

function sha256DoArquivo(arquivo) {
  const h = crypto.createHash('sha256')
  const fd = fs.openSync(arquivo, 'r')
  const buf = Buffer.alloc(4 << 20)
  try { for (let n; (n = fs.readSync(fd, buf, 0, buf.length)) > 0;) h.update(buf.subarray(0, n)) } finally { fs.closeSync(fd) }
  return h.digest('hex')
}

/** Baixa um arquivo de lançamento conferindo o sha256 publicado. Reaproveita um zip igual que já esteja no disco. */
export async function baixar(asset, pasta, { log = console.log, outrasPastas = [], origem = ORIGEM_DOWNLOAD } = {}) {
  const esperado = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? '')?.[1]?.toLowerCase()
  if (!esperado) throw new Error(`${asset.name}: o GitHub não publicou o sha256; não baixo sem ele`)
  if (!String(asset.browser_download_url).startsWith(origem)) throw new Error(`${asset.name}: endereço fora do repositório oficial`)
  fs.mkdirSync(pasta, { recursive: true })
  const destino = path.join(pasta, asset.name)
  for (const local of [destino, ...outrasPastas.map((p) => path.join(p, asset.name))]) {
    if (fs.existsSync(local) && fs.statSync(local).size === asset.size && sha256DoArquivo(local) === esperado) { log(`[${agora()}] ${asset.name}: já está no disco, sha256 conferido`); return local }
  }
  log(`[${agora()}] baixando ${asset.name} (${(asset.size / 2 ** 20).toFixed(0)} MiB)...`)
  const r = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(60 * 60_000) })
  if (!r.ok || !r.body) throw new Error(`${asset.name}: download respondeu ${r.status}`)
  const h = crypto.createHash('sha256')
  const parcial = `${destino}.parcial`
  await pipeline(Readable.fromWeb(r.body), async function* (fonte) { for await (const p of fonte) { h.update(p); yield p } }, fs.createWriteStream(parcial))
  const obtido = h.digest('hex')
  if (obtido !== esperado) { fs.rmSync(parcial, { force: true }); throw new Error(`${asset.name}: sha256 diferente do publicado (veio ${obtido.slice(0, 12)}…, esperava ${esperado.slice(0, 12)}…). Arquivo apagado.`) }
  fs.renameSync(parcial, destino)
  log(`[${agora()}] ${asset.name}: sha256 conferido`)
  return destino
}

/** Monta a pasta do build a partir dos zips conferidos e confirma que o programa roda. */
export function instalar(cfg, build, { zipPrograma, zipCuda }) {
  const pasta = path.join(cfg.llama.pasta, build)
  const exe = path.join(pasta, 'llama-server.exe')
  if (!fs.existsSync(exe)) {
    const nova = `${pasta}.montando`
    fs.rmSync(nova, { recursive: true, force: true })
    fs.mkdirSync(nova, { recursive: true })
    for (const zip of [zipPrograma, zipCuda].filter(Boolean)) {
      const r = spawnSync(TAR, ['-xf', zip, '-C', nova], { encoding: 'utf8', windowsHide: true })
      if (r.status !== 0) { fs.rmSync(nova, { recursive: true, force: true }); throw new Error(`não consegui extrair ${path.basename(zip)}: ${r.stderr}`) }
    }
    // Sem o zip do CUDA (igual ao que já está em uso), as bibliotecas vêm da pasta do build atual.
    if (!zipCuda) for (const n of fs.readdirSync(cfg.llamaDir).filter((x) => /^(cudart|cublas|cublasLt)64_\d+\.dll$/i.test(x))) fs.copyFileSync(path.join(cfg.llamaDir, n), path.join(nova, n))
    fs.renameSync(nova, pasta)
  }
  const v = spawnSync(exe, ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
  if (v.status !== 0) throw new Error(`o build ${build} não roda: ${(v.stderr || v.stdout || '').slice(0, 300)}`)
  return pasta
}

/** A placa está livre para uma medição de meia hora? Devolve null se sim, ou o motivo. */
export async function impedimento(cfg, { agoraMesmo = false } = {}) {
  const jogo = await jogoAberto(cfg.jogos)
  if (jogo) return `há um jogo aberto (${jogo})`
  if (agoraMesmo) return null
  const [ini, fim] = cfg.ciclo?.janela ?? [2, 7]
  const h = new Date().getHours()
  const naJanela = ini <= fim ? (h >= ini && h < fim) : (h >= ini || h < fim)
  if (!naJanela) return `fora do horário do ciclo (${ini}h às ${fim}h)`
  try {
    const e = await (await fetch(`http://127.0.0.1:${cfg.porta}/_plataforma/estado`, { signal: AbortSignal.timeout(5000) })).json()
    if (e.pausa) return `a plataforma está pausada (${e.pausa.motivo})`
    if (e.pedidos?.emAndamento > 0) return 'o modelo está respondendo alguém'
    const ocioso = e.pedidos?.ultimo ? (Date.now() - Date.parse(e.pedidos.ultimo)) / 60_000 : Infinity
    const minimo = cfg.ciclo?.ociosoMinutos ?? 20
    if (ocioso < minimo) return `o modelo foi usado há ${Math.round(ocioso)} min (espero ${minimo} min sem uso)`
  } catch { /* serviço fora do ar: ninguém usando por ali */ }
  try {
    const j = await (await fetch(`${cfg.ollama?.url ?? 'http://127.0.0.1:11434'}/api/ps`, { signal: AbortSignal.timeout(3000) })).json()
    if ((j.models ?? []).some((m) => (m.size_vram ?? 0) > 0)) return 'o modelo do assistente pessoal está na placa'
  } catch { /* Ollama fechado */ }
  return null
}

function gravarSituacao(cfg, s) {
  const arq = path.join(cfg.estado, 'ciclo.json')
  fs.mkdirSync(cfg.estado, { recursive: true })
  fs.writeFileSync(arq, JSON.stringify({ quando: new Date().toISOString(), ...s }, null, 2))
  return s
}
export function lerSituacao(cfg) {
  try { return JSON.parse(fs.readFileSync(path.join(cfg.estado, 'ciclo.json'), 'utf8')) } catch { return null }
}

export async function ciclo({ cfg = carregarConfig(), canal, agoraMesmo = false, promoverSozinho, log = console.log } = {}) {
  canal ??= cfg.ciclo?.canal ?? 'estavel'
  promoverSozinho ??= cfg.ciclo?.promover ?? false
  const emUso = cfg.llama.build
  const base = { canal, emUso }
  let alvo
  try { alvo = await candidato(canal) } catch (e) { return gravarSituacao(cfg, { ...base, situacao: 'erro', detalhe: `Não consegui consultar os lançamentos: ${e.message}` }) }
  Object.assign(base, { build: alvo.build, versao: alvo.versao, publicado: alvo.publicado })
  if (numero(alvo.build) <= numero(emUso)) return gravarSituacao(cfg, { ...base, situacao: 'em-dia', detalhe: `Em uso: ${emUso}. ${alvo.versao ? `A versão estável ${alvo.versao} é o build ${alvo.build}` : `O mais novo é ${alvo.build}`}: nada a fazer.` })
  // Já medido? Não mede duas vezes o mesmo build contra o mesmo atual.
  const anterior = historico().filter((e) => e.acao === 'teste' && e.para === alvo.build && e.de === emUso && !e.invalido).pop()
  if (anterior) {
    const passou = Boolean(anterior.veredito?.passou)
    if (passou && promoverSozinho) return finalizarPromocao(cfg, base, anterior.veredito, log)
    return gravarSituacao(cfg, { ...base, situacao: passou ? 'passou' : 'reprovou', veredito: anterior.veredito, detalhe: passou ? `O build ${alvo.build} já passou no portão (${sinal(anterior.veredito.ganhoVelocidade)}% de velocidade num agente). Falta promover.` : `O build ${alvo.build} já foi medido e não passou: ${anterior.veredito?.motivos?.join('; ')}.` })
  }
  const motivo = await impedimento(cfg, { agoraMesmo })
  if (motivo) return gravarSituacao(cfg, { ...base, situacao: 'esperando', detalhe: `Há um build novo (${alvo.build}${alvo.versao ? `, versão ${alvo.versao}` : ''}), mas ${motivo}. Tento de novo no próximo ciclo.` })

  try {
    const lancamento = await github(`/releases/tags/${alvo.build}`)
    const { programa, cuda } = escolherArquivos(lancamento.assets)
    if (!programa) throw new Error(`o build ${alvo.build} não tem o zip do Windows com CUDA 13`)
    const downloads = path.join(path.dirname(cfg.llama.pasta), 'downloads')
    const guardados = fs.existsSync(downloads) ? fs.readdirSync(downloads).map((n) => path.join(downloads, n)) : []
    const zipPrograma = await baixar(programa, path.join(downloads, alvo.build), { log })
    // As bibliotecas do CUDA mudam raramente: se o zip publicado for igual a um já baixado, usa o do disco.
    const zipCuda = cuda ? await baixar(cuda, path.join(downloads, alvo.build), { log, outrasPastas: guardados }) : null
    instalar(cfg, alvo.build, { zipPrograma, zipCuda })
    log(`[${agora()}] build ${alvo.build} instalado ao lado do atual; medindo os dois (uns 30 minutos)...`)
    const r = await testar(cfg, { build: alvo.build })
    if (!r.veredito.passou) return gravarSituacao(cfg, { ...base, situacao: 'reprovou', veredito: r.veredito, detalhe: `O build ${alvo.build} não passou no portão: ${r.veredito.motivos.join('; ')}. O padrão continua o ${emUso}.` })
    if (promoverSozinho) return finalizarPromocao(cfg, base, r.veredito, log)
    return gravarSituacao(cfg, { ...base, situacao: 'passou', veredito: r.veredito, detalhe: `O build ${alvo.build} passou no portão (${sinal(r.veredito.ganhoVelocidade)}% de velocidade num agente). Falta promover.` })
  } catch (e) {
    return gravarSituacao(cfg, { ...base, situacao: 'erro', detalhe: e.message })
  }
}

const sinal = (n) => `${n >= 0 ? '+' : ''}${n}`

async function finalizarPromocao(cfg, base, veredito, log) {
  promover(cfg, { build: base.build })
  let recarregou = false
  try { recarregou = (await fetch(`http://127.0.0.1:${cfg.porta}/_plataforma/recarregar`, { method: 'POST', signal: AbortSignal.timeout(11 * 60_000) })).ok } catch {}
  log(`[${agora()}] ${base.build} é o padrão${recarregou ? '; o serviço já usa a build nova' : ' (o serviço passa a usar ao reiniciar)'}`)
  return gravarSituacao(cfg, { ...base, situacao: 'promovido', veredito, detalhe: `O build ${base.build} passou no portão (${sinal(veredito.ganhoVelocidade)}%) e virou o padrão. Desfazer: node atualizar.mjs desfazer.` })
}

if (process.argv[1]?.endsWith('ciclo.mjs')) {
  const a = process.argv.slice(2)
  const cfg = carregarConfig()
  if (a[0] === 'situacao') {
    const s = lerSituacao(cfg)
    console.log(s ? `${s.quando.slice(0, 16).replace('T', ' ')} UTC — ${s.situacao}: ${s.detalhe}` : 'O ciclo ainda não rodou.')
  } else {
    const canal = a.includes('--canal') ? a[a.indexOf('--canal') + 1] : undefined
    const s = await ciclo({ cfg, canal, agoraMesmo: a.includes('--agora'), promoverSozinho: a.includes('--promover') ? true : undefined })
    console.log(`\n${s.situacao}: ${s.detalhe}`)
    process.exitCode = s.situacao === 'erro' ? 1 : 0
  }
}
