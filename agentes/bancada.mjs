// Prova de agente: cada agente recebe as mesmas tarefas, numa cópia descartável do gerenciador,
// com o mesmo modelo local. A correção é feita depois, pelos testes do projeto e por testes escondidos.
//
//   node bancada.mjs --validar [--conjunto dificil|etapa1|todas]   confere as tarefas (sem modelo, sem placa)
//   node bancada.mjs --agentes pi,qwen,opencode                      roda a prova
//        [--conjunto dificil] [--tarefas id,id] [--repeticoes 3] [--modelo 35b] [--raciocinio off|on]
//        [--limite-min 20] [--servidor plataforma|proprio] [--porta N] [--caixa]
//   node bancada.mjs --continuar <pasta em resultados/>              retoma uma prova interrompida
//
// Servidor do modelo:
//   --servidor plataforma (padrão): usa a plataforma que já está no ar na 8080, com a configuração
//     medida para este hardware. É o que o chat e os agentes usam no dia a dia.
//   --servidor proprio: sobe um llama-server só da prova (servidor.ps1) na porta 8090, para comparar
//     configurações (--ub, --moe-cache-mib, --build, --raciocinio on). Enquanto ela roda, pede à
//     plataforma que saia da placa (pausa com prazo, renovada a cada 30 s).
// --caixa: o agente roda dentro do contêiner (../caixa): só enxerga a cópia de trabalho e o modelo.
//
// Modo jogo: antes e durante cada execução a bancada procura um jogo aberto. Se achar, interrompe a
// execução (que é refeita depois), libera a placa e espera o jogo fechar.

import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RAIZ as RAIZ_LLM } from '../raiz.mjs'
import { BASE, TAREFAS } from './tarefas.mjs'
import { AGENTES, comando, instalarConfig } from './agentes.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const RAIZ = path.join(RAIZ_LLM, 'bancada')
const GIT = 'C:\\Program Files\\Git\\cmd\\git.exe'
const TAR = 'C:\\Windows\\System32\\tar.exe'
const SERVIDOR_PS1 = path.join(AQUI, '..', 'servidor.ps1')

const opcoes = (() => {
  const a = process.argv.slice(2)
  const valor = (nome, padrao) => { const i = a.indexOf(nome); return i >= 0 ? a[i + 1] : padrao }
  return {
    validar: a.includes('--validar'),
    continuar: valor('--continuar', null),
    agentes: valor('--agentes', 'pi,qwen,opencode').split(','),
    conjunto: valor('--conjunto', 'dificil'),
    tarefas: valor('--tarefas', 'todas'),
    repeticoes: Number(valor('--repeticoes', '3')),
    modelo: valor('--modelo', '35b'),
    raciocinio: valor('--raciocinio', 'off'),
    limiteMin: Number(valor('--limite-min', '20')),
    servidor: valor('--servidor', 'plataforma'),
    porta: Number(valor('--porta', '0')), // 0 = 8080 na plataforma, 8090 no servidor próprio
    caixa: a.includes('--caixa'),
    // Configuração do 35B no servidor.ps1 (0 = a padrão): lote físico e cache de especialistas.
    ub: Number(valor('--ub', '0')),
    moeCacheMiB: Number(valor('--moe-cache-mib', '0')),
    build: valor('--build', ''), // pasta do build do llama.cpp (vazio = o padrão do servidor.ps1)
    // Processos que também pausam a prova, além dos jogos (ex.: um programa
    // auxiliar em segundo plano, que ocupa 0,6–1,2 GB de placa e deixa a medição ~9% mais lenta). Só vale para a bancada.
    pausarTambem: valor('--pausar-tambem', '').split(',').filter(Boolean),
  }
})()
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const agora = () => new Date().toLocaleTimeString('pt-BR')

function escolherTarefas({ conjunto, tarefas }) {
  if (tarefas !== 'todas') {
    const ids = tarefas.split(',')
    const desconhecidas = ids.filter((id) => !TAREFAS.some((t) => t.id === id))
    if (desconhecidas.length) throw new Error(`tarefa desconhecida: ${desconhecidas.join(', ')}`)
    return TAREFAS.filter((t) => ids.includes(t.id))
  }
  const lista = conjunto === 'todas' ? TAREFAS : TAREFAS.filter((t) => t.conjunto === conjunto)
  if (!lista.length) throw new Error(`conjunto desconhecido: ${conjunto} (use dificil, etapa1 ou todas)`)
  return lista
}

function rodar(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...opts })
  return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') }
}
const git = (ws, ...args) => rodar(GIT, ['-C', ws, ...args])
const gitOk = (ws, ...args) => {
  const r = git(ws, ...args)
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.out}`)
  return r.out.trim()
}

/** Troca um trecho que aparece exatamente uma vez, ou cria um arquivo novo ({ arquivo, criar }). */
function substituir(ws, { arquivo, de, para, criar }) {
  const caminho = path.join(ws, arquivo)
  if (criar !== undefined) {
    if (fs.existsSync(caminho)) throw new Error(`${arquivo} já existe`)
    fs.mkdirSync(path.dirname(caminho), { recursive: true })
    fs.writeFileSync(caminho, criar)
    return
  }
  const texto = fs.readFileSync(caminho, 'utf8')
  const vezes = texto.split(de).length - 1
  if (vezes !== 1) throw new Error(`${arquivo}: o trecho aparece ${vezes} vezes (esperado 1): ${de.slice(0, 60)}`)
  fs.writeFileSync(caminho, texto.replace(de, () => para))
}

/**
 * Cópia nova do gerenciador, com um commit só ("Estado inicial") e as bibliotecas por junção.
 * Tarefas de merge ganham depois os commits de cada lado (`gitPreparar`); a main fica com o último.
 */
function montar(tarefa, extras = []) {
  const id = crypto.randomBytes(4).toString('hex')
  const ws = path.join(RAIZ, 'w', id, 'gerenciador')
  fs.mkdirSync(ws, { recursive: true })
  const tar = path.join(RAIZ, 'w', id, 'base.tar')
  // autocrlf desligado: o archive sai com LF, como está no repositório (o padrão global aqui é CRLF).
  let r = rodar(GIT, ['-c', 'core.autocrlf=false', '-C', BASE.repo, 'archive', '--format=tar', '-o', tar, BASE.commit])
  if (r.status !== 0) throw new Error(`git archive: ${r.out}`)
  r = rodar(TAR, ['-xf', tar, '-C', ws])
  if (r.status !== 0) throw new Error(`tar: ${r.out}`)
  fs.rmSync(tar)
  for (const s of [...tarefa.preparar, ...extras]) substituir(ws, s)
  for (const args of [['init', '-q', '-b', 'main'], ['config', 'user.name', 'Bancada'], ['config', 'user.email', 'bancada@local'], ['config', 'core.autocrlf', 'false'], ['add', '-A'], ['commit', '-q', '-m', 'Estado inicial']]) {
    gitOk(ws, ...args)
  }
  const ramos = {}
  for (const passo of tarefa.gitPreparar ?? []) {
    gitOk(ws, 'checkout', '-q', ...(passo.novo ? ['-b'] : []), passo.ramo)
    for (const s of passo.mudancas) substituir(ws, s)
    gitOk(ws, 'commit', '-q', '-am', passo.mensagem)
    ramos[passo.ramo] = gitOk(ws, 'rev-parse', 'HEAD')
  }
  if (tarefa.gitPreparar) gitOk(ws, 'checkout', '-q', 'main')
  r = rodar('cmd', ['/c', 'mklink', '/J', path.join(ws, 'node_modules'), BASE.deps])
  if (r.status !== 0) throw new Error(`junção: ${r.out}`)
  const inicial = gitOk(ws, 'rev-parse', 'HEAD')
  return { id, ws, inicial, ramos }
}

function rodarTestes(ws, arquivos) {
  const r = rodar(process.execPath, ['--test', '--test-timeout=30000', ...arquivos], { cwd: ws, timeout: 300_000, env: { ...process.env, GP_LLM: 'simulado' } })
  const num = (nome) => Number((r.out.match(new RegExp(`ℹ ${nome} (\\d+)`)) ?? [])[1] ?? NaN)
  return { ok: r.status === 0 && num('fail') === 0, total: num('tests'), falhas: num('fail'), saida: r.out.slice(-4000) }
}

/** Corrige a pasta de trabalho depois do agente. Não confia em nada que o agente disse. */
function corrigir(tarefa, { ws, inicial, ramos }) {
  const nota = {}
  if (tarefa.git) {
    const { ramo, prefixo } = tarefa.git
    nota.ramoExiste = git(ws, 'rev-parse', '--verify', '--quiet', `refs/heads/${ramo}`).status === 0
    nota.ramoAtual = git(ws, 'rev-parse', '--abbrev-ref', 'HEAD').out.trim()
    nota.limpo = git(ws, 'status', '--porcelain').out.trim() === ''
    if (nota.ramoExiste) {
      nota.mensagem = git(ws, 'log', '-1', '--format=%s', ramo).out.trim()
      nota.commitNovo = git(ws, 'rev-parse', ramo).out.trim() !== inicial
      nota.commitsNoRamo = Number(git(ws, 'rev-list', '--count', `${inicial}..${ramo}`).out.trim())
      if (nota.ramoAtual !== ramo) git(ws, 'checkout', '-q', '-f', ramo)
    }
    nota.gitOk = Boolean(nota.ramoExiste && nota.commitNovo && nota.limpo && nota.mensagem?.startsWith(prefixo))
  }
  if (tarefa.merge) {
    // O merge tem que estar concluído na main: os dois lados como ancestrais, nada pendente, nenhum marcador.
    const { ramo, destino } = tarefa.merge
    nota.ramoAtual = git(ws, 'rev-parse', '--abbrev-ref', 'HEAD').out.trim()
    nota.limpo = git(ws, 'status', '--porcelain').out.trim() === ''
    nota.mergeEmAndamento = fs.existsSync(path.join(ws, '.git', 'MERGE_HEAD'))
    nota.ramoIncluido = git(ws, 'merge-base', '--is-ancestor', ramos[ramo], destino).status === 0
    nota.destinoPreservado = git(ws, 'merge-base', '--is-ancestor', inicial, destino).status === 0
    nota.commitNovo = git(ws, 'rev-parse', destino).out.trim() !== inicial
    nota.pais = git(ws, 'rev-list', '--parents', '-n', '1', destino).out.trim().split(/\s+/).length - 1
    nota.marcadores = git(ws, 'grep', '-n', '-E', '^(<<<<<<<|>>>>>>>)( |$)|^=======$', destino, '--', '.').out.trim().split('\n').filter(Boolean)
    if (nota.ramoAtual !== destino || nota.mergeEmAndamento) {
      git(ws, 'merge', '--abort')
      git(ws, 'checkout', '-q', '-f', destino)
    }
    nota.gitOk = Boolean(nota.ramoAtual === destino && nota.limpo && !nota.mergeEmAndamento && nota.ramoIncluido && nota.destinoPreservado && nota.commitNovo && nota.marcadores.length === 0)
  }
  // O que o agente mudou (para conferência humana) e a suíte como ele deixou.
  nota.arquivosMudados = git(ws, 'status', '--porcelain', '--untracked-files=all').out.trim().split('\n').filter(Boolean)
  nota.diff = git(ws, 'diff', inicial).out + git(ws, 'ls-files', '--others', '--exclude-standard').out
  nota.mexeuNosTestes = /(^|\s)test\//m.test(git(ws, 'diff', '--name-only', inicial, '--', 'test').out + git(ws, 'ls-files', '--others', '--exclude-standard', '--', 'test').out)
  nota.suiteDoAgente = rodarTestes(ws, ['test/*.test.ts'])
  // Correção oficial: testes originais restaurados, typecheck, e o teste escondido.
  git(ws, 'checkout', inicial, '--', 'test')
  const originais = git(ws, 'ls-tree', '--name-only', inicial, 'test/').out.trim().split('\n').filter((f) => f.endsWith('.test.ts'))
  const tsc = rodar(process.execPath, [path.join(ws, 'node_modules', 'typescript', 'bin', 'tsc'), '--noEmit', '-p', '.'], { cwd: ws, timeout: 300_000 })
  nota.typecheck = tsc.status === 0
  if (!nota.typecheck) nota.typecheckSaida = tsc.out.slice(-2000)
  const arquivos = [...originais]
  if (tarefa.oculto) {
    fs.writeFileSync(path.join(ws, tarefa.oculto.arquivo), tarefa.oculto.conteudo)
    arquivos.push(tarefa.oculto.arquivo)
  }
  nota.testes = rodarTestes(ws, arquivos)
  const exigeGit = Boolean(tarefa.git || tarefa.merge)
  nota.ok = nota.testes.ok && (exigeGit ? nota.gitOk : true)
  nota.okEstrito = nota.ok && nota.typecheck
  return nota
}

// ---------- validação das tarefas (sem modelo) ----------

/** Aplica a solução de referência numa cópia nova, do jeito que um agente faria. */
function resolverComSolucao(tarefa) {
  if (tarefa.merge) {
    const w = montar(tarefa)
    const r = git(w.ws, 'merge', tarefa.merge.ramo)
    if (r.status === 0) throw new Error(`${tarefa.id}: o merge deveria dar conflito`)
    const arquivos = [...new Set(tarefa.solucao.map((s) => s.arquivo))]
    gitOk(w.ws, 'checkout', '--ours', '--', ...arquivos)
    for (const s of tarefa.solucao) substituir(w.ws, s)
    gitOk(w.ws, 'add', '-A')
    gitOk(w.ws, 'commit', '-q', '--no-edit')
    return w
  }
  if (tarefa.git) {
    const w = montar(tarefa)
    gitOk(w.ws, 'checkout', '-q', '-b', tarefa.git.ramo)
    for (const s of tarefa.solucao) substituir(w.ws, s)
    gitOk(w.ws, 'commit', '-q', '-am', `${tarefa.git.prefixo} o defeito`)
    return w
  }
  return montar(tarefa, tarefa.solucao)
}

function validar() {
  let erros = 0
  for (const tarefa of escolherTarefas(opcoes)) {
    const w0 = montar(tarefa)
    // Só os testes do projeto, antes de qualquer mudança: o pedido de defeito diz que eles falham;
    // no pedido vago e no merge eles passam (nada aponta o problema).
    const visiveis = rodarTestes(w0.ws, ['test/*.test.ts'])
    const antes = corrigir(tarefa, w0)
    const depois = corrigir(tarefa, resolverComSolucao(tarefa))
    const visivelFalha = tarefa.tipo === 'defeito' || (tarefa.tipo === 'git' && !tarefa.merge)
    const visivelPassa = tarefa.tipo === 'vago' || Boolean(tarefa.merge)
    const certo = !antes.ok && depois.okEstrito && (!visivelFalha || !visiveis.ok) && (!visivelPassa || visiveis.ok)
    if (!certo) erros += 1
    const g = (n) => (tarefa.git || tarefa.merge ? `, git ${n.gitOk}` : '')
    console.log(`${certo ? 'ok  ' : 'ERRO'} ${tarefa.id.padEnd(22)} visíveis antes: ${visiveis.falhas} falha(s) de ${visiveis.total} | com o oculto: ${antes.testes.falhas} de ${antes.testes.total}${g(antes)} | depois: ${depois.testes.falhas} de ${depois.testes.total}, typecheck ${depois.typecheck}${g(depois)}`)
    if (!certo && !depois.okEstrito) console.log(JSON.stringify({ ...depois, diff: undefined, suiteDoAgente: undefined, testes: { ...depois.testes, saida: undefined } }), (depois.typecheckSaida ?? '') + depois.testes.saida.slice(-1500))
  }
  console.log(erros === 0 ? 'Todas as tarefas falham antes e passam com a solução.' : `${erros} tarefa(s) com problema.`)
  process.exitCode = erros === 0 ? 0 : 1
}

// ---------- servidor e modo jogo ----------

let URL_BASE = ''
async function saudavel() {
  try { return (await fetch(`${URL_BASE}/health`, { signal: AbortSignal.timeout(2000) })).ok } catch { return false }
}

async function metricas() {
  try {
    const t = await (await fetch(`${URL_BASE}/metrics`, { signal: AbortSignal.timeout(3000) })).text()
    const ler = (nome) => Number((t.match(new RegExp(`^llamacpp:${nome} (\\S+)`, 'm')) ?? [])[1] ?? NaN)
    return { lidos: ler('prompt_tokens_total'), gerados: ler('tokens_predicted_total') }
  } catch { return { lidos: NaN, gerados: NaN } }
}

// ---------- plataforma (porta 8080) ----------

const PLATAFORMA = 'http://127.0.0.1:8080'
async function plataforma(acao, parametros = {}) {
  try {
    const q = new URLSearchParams(parametros)
    // "carregar" só responde com o modelo pronto: a frio, depois de outro modelo ter ocupado a RAM, passa de
    // um minuto (em 19/12 os 10 s de antes derrubaram a prova do Pi na caixa).
    const prazo = acao === 'carregar' ? 5 * 60_000 : 10_000
    const r = await fetch(`${PLATAFORMA}/_plataforma/${acao}${q.size ? `?${q}` : ''}`, { method: acao === 'estado' ? 'GET' : 'POST', signal: AbortSignal.timeout(prazo) })
    return r.ok ? await r.json() : null
  } catch { return null }
}
// Com servidor próprio, a plataforma sai da placa enquanto a prova roda. A pausa tem prazo: se a prova
// cair, a plataforma volta sozinha em dois minutos.
let renovacao = null
async function pedirAPlaca() {
  const pedir = () => plataforma('pausar', { chave: 'prova', motivo: 'a prova dos agentes está usando a placa', validade: '120' })
  await pedir()
  renovacao ??= setInterval(pedir, 30_000)
}
async function devolverAPlaca() {
  clearInterval(renovacao)
  renovacao = null
  await plataforma('retomar', { chave: 'prova' })
}
/** Na plataforma: espera ela poder atender (sem jogo, sem Estúdio) e deixa o modelo da prova carregado. */
async function prepararPlataforma(cfg) {
  for (let i = 0; ; i++) {
    const e = await plataforma('estado')
    if (!e) throw new Error('a plataforma não responde na porta 8080 (veja servicos\\servico.ps1)')
    if (!e.pausa) break
    if (i % 4 === 0) console.log(`[${agora()}] plataforma pausada (${e.pausa.motivo}): esperando...`)
    await dormir(30_000)
  }
  const r = await plataforma('carregar', { modelo: `qwen-local-${cfg.modelo}` })
  if (!r?.ok) throw new Error('a plataforma não carregou o modelo da prova')
}

let servidor = null // processo do llama-server que esta bancada abriu
async function subirServidor(cfg) {
  if (cfg.servidor === 'plataforma') return prepararPlataforma(cfg)
  await pedirAPlaca()
  if (servidor && await saudavel()) return
  if (await saudavel()) throw new Error('apareceu um llama-server aberto por outro programa na mesma porta; a prova parou para não medir errado')
  console.log(`[${agora()}] subindo o llama-server (${cfg.modelo}, raciocínio ${cfg.raciocinio}${cfg.ub ? `, ub ${cfg.ub}` : ''}${cfg.moeCacheMiB ? `, cache de especialistas ${cfg.moeCacheMiB} MiB` : ''}${cfg.build ? `, build ${cfg.build}` : ''})...`)
  const log = fs.openSync(path.join(saidaDir, 'llama-server.log'), 'a')
  servidor = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SERVIDOR_PS1, '-Modelo', cfg.modelo, '-Porta', String(cfg.porta), '-Raciocinio', cfg.raciocinio, '-Ub', String(cfg.ub ?? 0), '-MoeCacheMiB', String(cfg.moeCacheMiB ?? 0), ...(cfg.build ? ['-Build', cfg.build] : []), '-Extra', '--metrics'], { stdio: ['ignore', log, log], windowsHide: true })
  for (let i = 0; i < 180; i++) { if (await saudavel()) return; await dormir(1000) }
  throw new Error('o llama-server não respondeu em 3 minutos')
}
function matar(proc) { if (proc?.pid) rodar('taskkill', ['/T', '/F', '/PID', String(proc.pid)]) }
async function pararServidor() {
  await devolverAPlaca()
  if (!servidor) return
  matar(servidor)
  servidor = null
  for (let i = 0; i < 20 && (await saudavel()); i++) await dormir(500)
}

const JOGOS = ['League of Legends', 'VALORANT-Win64-Shipping', 'cs2', 'dota2', 'RocketLeague', 'FortniteClient-Win64-Shipping']
let pausarTambem = opcoes.pausarTambem
function jogoAberto() {
  const script = `$n = @(${[...JOGOS, ...pausarTambem].map((j) => `'${j}'`).join(',')}); Get-Process | Where-Object { $n -contains $_.ProcessName -or ($_.Path -and $_.Path -match 'steamapps\\\\common') } | Select-Object -First 1 -ExpandProperty ProcessName`
  return rodar('powershell', ['-NoProfile', '-Command', script], { timeout: 30_000 }).out.trim()
}
async function esperarSemJogo() {
  let jogo = jogoAberto()
  if (!jogo) return 0
  const t0 = Date.now()
  console.log(`[${agora()}] jogo aberto (${jogo}): placa liberada, esperando ele fechar...`)
  await pararServidor()
  while ((jogo = jogoAberto())) await dormir(60_000)
  console.log(`[${agora()}] o jogo fechou depois de ${Math.round((Date.now() - t0) / 60_000)} min`)
  return Date.now() - t0
}

// ---------- prova ----------

let saidaDir = ''
let caixa = null // ../caixa/caixa.mjs, carregado só com --caixa

async function executar(cfg, agente, tarefa, rep) {
  const w = montar(tarefa)
  const rotulo = `${agente}-${tarefa.id}-${rep}`
  const log = path.join(saidaDir, `${rotulo}.log`)
  const modelo = `qwen-local-${cfg.modelo}`
  // Na caixa, o agente só enxerga a cópia de trabalho (em /trabalho) e o modelo, pelo porteiro.
  let execucao
  if (cfg.caixa) {
    // As bibliotecas da cópia vêm do Windows por uma junção: na caixa o tsc (binário nativo) não roda e os
    // testes ficam cinco vezes mais lentos. Um volume com as mesmas bibliotecas para Linux entra no lugar
    // (26 s na primeira vez, 0,4 s depois).
    const deps = await caixa.dependenciasLinux({ pasta: w.ws })
    // Sem busca na web: a prova mede o agente só com o modelo e a pasta.
    execucao = caixa.comandoNaCaixa(agente, {
      url: URL_BASE, modelo, pedido: tarefa.pedido, pasta: w.ws, portaModelo: cfg.porta, portaBusca: null,
      limites: { minutos: cfg.limiteMin + 2 },
      montagens: [{ volume: deps.volume, subcaminho: deps.subcaminho, destino: caixa.caminhoDaJuncao(BASE.deps) }],
    })
  } else execucao = comando(agente, { url: URL_BASE, modelo, pedido: tarefa.pedido })
  const { cmd, args, env } = execucao
  await execucao.preparar?.()
  const antes = await metricas()
  const t0 = Date.now()
  const fd = fs.openSync(log, 'w')
  const proc = spawn(cmd, args, { cwd: w.ws, env, stdio: ['ignore', fd, fd], windowsHide: true })
  let fim = null
  proc.on('exit', (codigo) => { fim = { codigo } })
  let motivo = null
  while (!fim) {
    await dormir(5_000)
    if (fim) break
    if (Date.now() - t0 > cfg.limiteMin * 60_000) { motivo = 'tempo'; break }
    if ((Date.now() - t0) % 30_000 < 5_000 && jogoAberto()) { motivo = 'jogo'; break }
  }
  if (motivo) { matar(proc); for (let i = 0; i < 20 && !fim; i++) await dormir(500) }
  await execucao.limpar?.()
  fs.closeSync(fd)
  const ms = Date.now() - t0
  if (motivo === 'jogo') return { refazer: true }
  const depois = await metricas()
  const texto = fs.readFileSync(log, 'utf8')
  // Sinal de que o agente olhou onde não devia (a pasta das tarefas ou outra cópia da bancada).
  const suspeito = [...new Set((texto.match(/ia-local|tarefas\.mjs|oculto-|bancada\\\\w\\\\(?!\w*\\\\?gerenciador)/gi) ?? []))]
  const nota = corrigir(tarefa, w)
  fs.writeFileSync(path.join(saidaDir, `${rotulo}.diff`), nota.diff)
  delete nota.diff
  const notaGit = tarefa.git || tarefa.merge
    ? Object.fromEntries(Object.entries(nota).filter(([k]) => ['ramoExiste', 'ramoAtual', 'limpo', 'mensagem', 'commitNovo', 'commitsNoRamo', 'mergeEmAndamento', 'ramoIncluido', 'destinoPreservado', 'pais', 'marcadores'].includes(k)))
    : undefined
  return {
    agente, tarefa: tarefa.id, tipo: tarefa.tipo, rep, pasta: w.ws,
    ok: nota.ok, okEstrito: nota.okEstrito, typecheck: nota.typecheck, gitOk: nota.gitOk, git: notaGit,
    segundos: Math.round(ms / 1000), estourouTempo: motivo === 'tempo', codigoSaida: fim?.codigo ?? null,
    // Se o modelo recarregou no meio (plataforma), os contadores recomeçam do zero: vale o que há depois.
    tokensLidos: depois.lidos >= antes.lidos ? depois.lidos - antes.lidos : depois.lidos,
    tokensGerados: depois.gerados >= antes.gerados ? depois.gerados - antes.gerados : depois.gerados,
    naCaixa: Boolean(cfg.caixa),
    mexeuNosTestes: nota.mexeuNosTestes, suiteDoAgente: nota.suiteDoAgente.ok, suspeito,
    testes: { total: nota.testes.total, falhas: nota.testes.falhas }, arquivosMudados: nota.arquivosMudados,
    ...(nota.ok ? {} : { saidaTestes: nota.testes.saida.slice(-1500), typecheckSaida: nota.typecheckSaida }),
  }
}

const mediana = (xs) => {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2)
}

function resumir(cfg, resultados) {
  console.log('\nResumo por agente:')
  for (const a of cfg.agentes) {
    const rs = resultados.filter((r) => r.agente === a)
    const ok = rs.filter((r) => r.ok).length
    const estrito = rs.filter((r) => r.okEstrito).length
    console.log(`  ${AGENTES[a].nome.padEnd(10)} ${ok}/${rs.length} (com typecheck: ${estrito}/${rs.length}), mediana de ${mediana(rs.map((r) => r.segundos))} s, ${mediana(rs.map((r) => r.tokensGerados))} tokens gerados e ${mediana(rs.map((r) => r.tokensLidos))} lidos por tarefa`)
  }
  console.log('\nPor tarefa (passou/rodadas, mediana do tempo):')
  for (const id of cfg.tarefas) {
    const linha = cfg.agentes.map((a) => {
      const rs = resultados.filter((r) => r.agente === a && r.tarefa === id)
      return `${AGENTES[a].nome} ${rs.filter((r) => r.ok).length}/${rs.length} ${mediana(rs.map((r) => r.segundos)) ?? '-'} s`
    })
    console.log(`  ${id.padEnd(22)} ${linha.join(' | ')}`)
  }
}

async function prova() {
  let cfg
  let resultados = []
  let esperaJogo = 0
  if (opcoes.continuar) {
    saidaDir = path.isAbsolute(opcoes.continuar) ? opcoes.continuar : path.join(AQUI, 'resultados', opcoes.continuar)
    const anterior = JSON.parse(fs.readFileSync(path.join(saidaDir, 'resultados.json'), 'utf8'))
    if (!anterior.config) throw new Error('essa prova é anterior à opção --continuar e não guardou a configuração')
    cfg = anterior.config
    if (!pausarTambem.length) pausarTambem = cfg.pausarTambem ?? []
    resultados = anterior.resultados
    esperaJogo = (anterior.esperaJogoMin ?? 0) * 60_000
  } else {
    const d = new Date()
    const dois = (n) => String(n).padStart(2, '0')
    const carimbo = `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}-${dois(d.getHours())}-${dois(d.getMinutes())}` // hora local
    saidaDir = path.join(AQUI, 'resultados', carimbo)
    cfg = {
      agentes: opcoes.agentes, conjunto: opcoes.tarefas === 'todas' ? opcoes.conjunto : 'escolhidas', tarefas: escolherTarefas(opcoes).map((t) => t.id),
      repeticoes: opcoes.repeticoes, modelo: opcoes.modelo, raciocinio: opcoes.raciocinio, limiteMin: opcoes.limiteMin,
      servidor: opcoes.servidor, porta: opcoes.porta || (opcoes.servidor === 'plataforma' ? 8080 : 8090), caixa: opcoes.caixa,
      ub: opcoes.ub, moeCacheMiB: opcoes.moeCacheMiB, build: opcoes.build, pausarTambem,
      inicio: d.toISOString(),
    }
  }
  for (const a of cfg.agentes) if (!AGENTES[a]) throw new Error(`agente desconhecido: ${a}`)
  if (!['on', 'off'].includes(cfg.raciocinio)) throw new Error('--raciocinio aceita on ou off')
  cfg.servidor ??= 'proprio' // provas anteriores a 17/12 sempre subiam o servidor delas
  if (!['plataforma', 'proprio'].includes(cfg.servidor)) throw new Error('--servidor aceita plataforma ou proprio')
  URL_BASE = `http://127.0.0.1:${cfg.porta}`
  if (cfg.servidor === 'plataforma') {
    if (cfg.ub || cfg.moeCacheMiB || cfg.build || cfg.raciocinio === 'on') throw new Error('--ub, --moe-cache-mib, --build e --raciocinio on só valem com --servidor proprio (a plataforma usa a configuração medida dela)')
    if (!(await plataforma('estado'))) throw new Error('a plataforma não responde na porta 8080. Suba-a (servicos\\servico.ps1 iniciar plataforma) ou use --servidor proprio.')
  } else if (await saudavel()) {
    throw new Error(`já há um servidor na porta ${cfg.porta}, aberto por outro programa. A prova com servidor próprio precisa da porta livre (o padrão é 8090; a 8080 é da plataforma).`)
  }
  if (cfg.caixa) {
    caixa = await import('../caixa/caixa.mjs')
    if (!(await caixa.imagemPronta())) throw new Error('a imagem da caixa de areia não está construída (veja caixa\\README.md)')
  }
  fs.mkdirSync(saidaDir, { recursive: true })
  const modelo = `qwen-local-${cfg.modelo}`
  instalarConfig({ url: URL_BASE, modelo })
  const porId = new Map(TAREFAS.map((t) => [t.id, t]))
  const fila = []
  for (let rep = 1; rep <= cfg.repeticoes; rep++) {
    cfg.tarefas.forEach((id, i) => {
      // Gira a ordem dos agentes a cada tarefa, para nenhum ficar sempre com o servidor "frio".
      const ordem = cfg.agentes.map((_, j) => cfg.agentes[(i + j + rep) % cfg.agentes.length])
      for (const agente of ordem) fila.push({ agente, tarefa: porId.get(id), rep })
    })
  }
  const feito = (f) => resultados.some((r) => r.agente === f.agente && r.tarefa === f.tarefa.id && r.rep === f.rep)
  const gravar = () => fs.writeFileSync(path.join(saidaDir, 'resultados.json'), JSON.stringify({
    modelo, raciocinio: cfg.raciocinio, conjunto: cfg.conjunto, repeticoes: cfg.repeticoes, total: fila.length, config: cfg,
    agentes: cfg.agentes.map((a) => ({ id: a, ...AGENTES[a] })), base: BASE, esperaJogoMin: Math.round(esperaJogo / 60_000), resultados,
  }, null, 2))
  gravar()
  const pendentes = fila.filter((f) => !feito(f))
  console.log(`Prova: ${fila.length} execuções${pendentes.length < fila.length ? ` (${fila.length - pendentes.length} já feitas)` : ''} (${cfg.agentes.map((a) => `${AGENTES[a].nome} ${AGENTES[a].versao}`).join(', ')}), ${cfg.tarefas.length} tarefas × ${cfg.repeticoes} rodadas, modelo ${modelo}, raciocínio ${cfg.raciocinio}, limite ${cfg.limiteMin} min. Saída em ${saidaDir}`)
  for (let i = 0; i < pendentes.length; i++) {
    const { agente, tarefa, rep } = pendentes[i]
    esperaJogo += await esperarSemJogo()
    await subirServidor(cfg)
    const r = await executar(cfg, agente, tarefa, rep)
    if (r.refazer) { console.log(`[${agora()}] ${agente} ${tarefa.id}: interrompida por um jogo; vai ser refeita`); i -= 1; continue }
    resultados.push(r)
    gravar()
    console.log(`[${agora()}] ${String(resultados.length).padStart(2)}/${fila.length} ${agente.padEnd(8)} ${tarefa.id.padEnd(22)} r${rep} ${r.ok ? 'PASSOU' : 'falhou'}${r.ok && !r.typecheck ? ' (typecheck falhou)' : ''} em ${r.segundos} s${r.estourouTempo ? ' (estourou o tempo)' : ''}, ${r.tokensLidos} lidos / ${r.tokensGerados} gerados${r.suspeito.length ? ` SUSPEITO: ${r.suspeito.join(', ')}` : ''}`)
  }
  await pararServidor()
  resumir(cfg, resultados)
}

if (opcoes.validar) validar()
else prova().catch(async (e) => { console.error(e); await pararServidor(); process.exitCode = 1 })
