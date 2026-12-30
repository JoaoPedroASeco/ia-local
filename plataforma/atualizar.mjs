// Troca de versão com portão: um build novo do llama.cpp (ou um modelo novo) só vira o padrão se
// medir igual ou melhor que o atual, aqui, neste hardware. Tudo fica anotado em historico.jsonl.
//
//   node atualizar.mjs novidades                 último release do llama.cpp no GitHub (só lê; não baixa nada)
//   node atualizar.mjs testar --build b13050      mede o build candidato contra o atual (velocidade e prova rápida)
//   node atualizar.mjs testar --modelo qwen4-35b  mede um modelo do catálogo contra o modelo padrão
//   node atualizar.mjs promover --build b13050   vira o padrão (só se o último teste dele passou; --forcar ignora)
//   node atualizar.mjs desfazer                  volta para o build anterior
//
// O download fica com o dono do PC (zip oficial do GitHub, conferido pelo sha256 do release), numa
// pasta nova ao lado das outras: %LLM_RAIZ%\llama.cpp\<build>\. Nada é apagado: a pasta antiga
// continua lá para o desfazer.

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { AQUI, carregarConfig, carregarCatalogo, extraArgs } from './planejar.mjs'
import { configuracoes } from './presets.mjs'
import { medirConfig, textoDeCodigo } from './medir.mjs'
import { argsDe, custo } from './ajustar.mjs'
import { detectar, impressaoDigital } from './hardware.mjs'
import { reservarPlaca } from './reserva.mjs'

const HIST = path.join(AQUI, 'historico.jsonl')
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const agora = () => new Date().toTimeString().slice(0, 8)

// Portão: o que o candidato pode perder em relação ao atual sem ser recusado.
// Ruído medido: a prova rápida varia 1–2 tarefas de código entre rodadas; velocidade varia ~3%.
export const PORTAO = { ferramentasPerda: 1, codigoPerda: 2, custoPiora: 0.03 }

export function decidir(atual, candidato) {
  const motivos = []
  if (candidato.erro) return { passou: false, motivos: [`candidato com erro: ${candidato.erro}`] }
  if (candidato.ferramentas < atual.ferramentas - PORTAO.ferramentasPerda) motivos.push(`ferramentas ${candidato.ferramentas} contra ${atual.ferramentas}`)
  if (candidato.codigo < atual.codigo - PORTAO.codigoPerda) motivos.push(`código ${candidato.codigo} contra ${atual.codigo}`)
  if (candidato.custo > atual.custo * (1 + PORTAO.custoPiora)) motivos.push(`${((candidato.custo / atual.custo - 1) * 100).toFixed(1)}% mais lento num agente`)
  return { passou: motivos.length === 0, motivos, ganhoVelocidade: +((1 - candidato.custo / atual.custo) * 100).toFixed(1) }
}

export function historico() {
  try { return fs.readFileSync(HIST, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] }
}
function anotar(e) { fs.appendFileSync(HIST, JSON.stringify({ quando: new Date().toISOString(), ...e }) + '\n') }

async function novidades(cfg) {
  // O llama.cpp solta vários builds por dia (b13361...) como pré-release; o "latest" do GitHub é o estável (v1.x).
  const cab = { headers: { accept: 'application/vnd.github+json', 'user-agent': 'plataforma-local' } }
  const r = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=1', cab)
  if (!r.ok) throw new Error(`GitHub respondeu ${r.status}`)
  const j = (await r.json())[0]
  const estavel = await (await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases/latest', cab)).json().catch(() => null)
  const zips = (j.assets ?? []).filter((a) => /^llama-.*bin-win-cuda-13.*x64\.zip$|^cudart-.*win-cuda-13.*x64\.zip$/i.test(a.name))
  console.log(`Build mais novo: ${j.tag_name} (${j.published_at?.slice(0, 16).replace('T', ' ')} UTC). Estável: ${estavel?.tag_name ?? '?'} (${estavel?.published_at?.slice(0, 10) ?? '?'}). Em uso: ${cfg.llama.build}.`)
  const n = Number(String(j.tag_name).replace(/\D/g, '')) - Number(cfg.llama.build.replace(/\D/g, ''))
  if (n > 0) console.log(`${n} builds depois do atual.`)
  for (const a of zips) console.log(`  ${a.name}  ${(a.size / 2 ** 20).toFixed(0)} MiB  ${a.digest ?? ''}\n    ${a.browser_download_url}`)
  console.log('  (o zip cudart só precisa ser baixado se o sha256 for diferente do que já está na pasta do build atual)')
  console.log(`\nPara testar: baixe os zips CUDA, confira o sha256, extraia em ${path.join(cfg.llama.pasta, j.tag_name)} e rode:\n  node atualizar.mjs testar --build ${j.tag_name}`)
}

// Sobe um llama-server numa porta de teste, roda a prova rápida contra ele e derruba.
async function provaRapida(cfg, exe, modelo, args, rotulo) {
  const porta = 8098
  const soltar = await reservarPlaca({ cfg, chave: 'medicao', motivo: 'medição da plataforma (ajuste ou portão de atualização)' })
  const log = fs.openSync(path.join(cfg.estado, 'medicoes', `${rotulo}-prova.log`), 'w')
  const todos = ['-m', modelo.arquivo, '--host', '127.0.0.1', '--port', String(porta), '-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0', '--jinja', '--reasoning', 'off', '--fit', 'off', '--no-webui', '--alias', modelo.id, ...args]
  const proc = spawn(exe, todos, { stdio: ['ignore', log, log], windowsHide: true })
  fs.closeSync(log)
  try {
    let ok = false
    for (let i = 0; i < 600 && !ok; i++) { try { ok = (await fetch(`http://127.0.0.1:${porta}/health`)).ok } catch {} if (!ok) await dormir(500) }
    if (!ok) return { erro: 'servidor não subiu' }
    // Sem travar este processo: a reserva da placa precisa ser renovada enquanto a prova roda.
    const r = await new Promise((ok) => {
      const p = spawn(process.execPath, [path.join(AQUI, '..', 'testes', 'prova-rapida.mjs'), '--url', `http://127.0.0.1:${porta}/v1`, '--modelo', modelo.id, '--rotulo', rotulo, '--repeticoes', '3'], { windowsHide: true })
      let stdout = ''
      let stderr = ''
      p.stdout.on('data', (d) => { stdout += d })
      p.stderr.on('data', (d) => { stderr += d })
      const limite = setTimeout(() => p.kill(), 60 * 60_000)
      p.on('close', () => { clearTimeout(limite); ok({ stdout, stderr }) })
      p.on('error', (e) => { clearTimeout(limite); ok({ stdout, stderr: String(e.message) }) })
    })
    const arq = /Resultado salvo em (.+\.json)/.exec(r.stdout ?? '')?.[1]
    if (!arq) return { erro: `prova rápida falhou: ${(r.stderr || r.stdout || '').slice(-300)}` }
    const j = JSON.parse(fs.readFileSync(arq.trim(), 'utf8'))
    return { ferramentas: j.ferramentas.filter((x) => x.ok).length, ferramentasTotal: j.ferramentas.length, codigo: j.codigo.filter((x) => x.passou).length, codigoTotal: j.codigo.length, arquivo: arq.trim() }
  } finally {
    spawnSync('taskkill', ['/T', '/F', '/PID', String(proc.pid)], { windowsHide: true })
    await dormir(1500)
    soltar()
  }
}

// Argumentos de uma configuração do plano ou do ajuste, iguais aos do ajuste e do serviço (inclui o
// cache de especialistas: até 16/12 o portão o esquecia e media as builds sem ele).
export function argsDaConfiguracao({ config, plano }) {
  return argsDe({ ...config, ncmoe: plano.moe ? config.ncmoe : undefined })
}

function argsDoModelo(cfg, modelo) {
  // Usa a configuração atual deste hardware (ajuste ou plano), sem o que é do serviço (porta, chave).
  let impressao
  try { impressao = fs.readFileSync(path.join(cfg.estado, 'ultima-impressao.txt'), 'utf8').trim() } catch { impressao = impressaoDigital(detectar({ llamaDir: cfg.llamaDir })) }
  const plano = JSON.parse(fs.readFileSync(path.join(cfg.estado, 'planos', `${impressao}.json`), 'utf8'))
  const c = configuracoes({ plano, catalogo: [modelo] })[0]
  if (!c) throw new Error(`sem configuração para ${modelo.id} neste hardware; rode node planejar.mjs`)
  return [...argsDaConfiguracao(c), ...extraArgs(modelo)]
}

async function avaliar(cfg, { exe, modelo, rotulo, texto }) {
  const args = argsDoModelo(cfg, modelo)
  console.log(`[${agora()}] ${rotulo}: velocidade (${args.join(' ')})...`)
  const v = await medirConfig({ cfg, nome: `${rotulo}-velocidade`, modelo: modelo.arquivo, args, cenarios: ['agente', 'geracaoNatural'], texto, exe })
  if (v.erro || v.interrompido) return { erro: v.erro ?? v.interrompido }
  const geracao = v.geracaoNatural?.geracao ?? v.agente.geracao // geração natural: a forçada favorece o cache de especialistas
  console.log(`[${agora()}] ${rotulo}: lê ${v.agente.leituraIncremental.toFixed(0)}, gera ${geracao.toFixed(1)} t/s; prova rápida...`)
  const q = await provaRapida(cfg, exe, modelo, args, rotulo)
  if (q.erro) return { erro: q.erro }
  console.log(`[${agora()}] ${rotulo}: ferramentas ${q.ferramentas}/${q.ferramentasTotal}, código ${q.codigo}/${q.codigoTotal}`)
  return { leitura: v.agente.leituraIncremental, geracao, custo: custo({ pp: v.agente.leituraIncremental, tg: geracao }, cfg.objetivo.lidosPorGerado), ferramentas: q.ferramentas, codigo: q.codigo, provaRapida: q.arquivo, args }
}

export async function testar(cfg, a) {
  const catalogo = carregarCatalogo()
  const padrao = catalogo.find((m) => m.id === cfg.modeloPadrao)
  const texto = textoDeCodigo()
  const exeAtual = path.join(cfg.llamaDir, 'llama-server.exe')
  let candidato, alvo
  if (a.build) {
    const exe = path.join(cfg.llama.pasta, a.build, 'llama-server.exe')
    if (!fs.existsSync(exe)) throw new Error(`não achei ${exe}`)
    const versao = spawnSync(exe, ['--version'], { encoding: 'utf8' })
    if (versao.status !== 0) throw new Error(`o build ${a.build} não roda: ${versao.stderr}`)
    alvo = { tipo: 'build', de: cfg.llama.build, para: a.build }
    candidato = { exe, modelo: padrao, rotulo: `candidato-${a.build}` }
  } else if (a.modelo) {
    const m = catalogo.find((x) => x.id === a.modelo)
    if (!m) throw new Error(`modelo ${a.modelo} não está no catálogo`)
    alvo = { tipo: 'modelo', de: padrao.id, para: m.id }
    candidato = { exe: exeAtual, modelo: m, rotulo: `candidato-${m.id}` }
  } else throw new Error('use --build <pasta> ou --modelo <id>')
  // Mede os dois na mesma sessão, para o estado da máquina (RAM, temperatura) valer para ambos.
  const atual = await avaliar(cfg, { exe: exeAtual, modelo: padrao, rotulo: `atual-${cfg.llama.build}`, texto })
  const cand = await avaliar(cfg, { ...candidato, texto })
  const veredito = atual.erro ? { passou: false, motivos: [`o atual falhou na medição: ${atual.erro}`] } : decidir(atual, cand)
  anotar({ acao: 'teste', ...alvo, atual, candidato: cand, veredito })
  console.log(veredito.passou ? `\nPASSOU (${veredito.ganhoVelocidade >= 0 ? '+' : ''}${veredito.ganhoVelocidade}% de velocidade num agente). Para usar: node atualizar.mjs promover --${alvo.tipo} ${alvo.para}` : `\nNÃO PASSOU: ${veredito.motivos.join('; ')}`)
  return { alvo, atual, candidato: cand, veredito }
}

export function promover(cfg, a) {
  if (!a.build) throw new Error('promover só troca build por enquanto; modelo padrão novo é uma linha no config.json (modeloPadrao)')
  // Teste marcado como inválido (por exemplo, medido com a configuração errada) não conta.
  const ultimo = historico().filter((e) => e.acao === 'teste' && e.para === a.build && !e.invalido).pop()
  if (!a.forcar && !ultimo?.veredito?.passou) throw new Error(`o build ${a.build} não tem teste aprovado (use testar antes, ou --forcar)`)
  const arq = path.join(AQUI, 'config.json')
  const c = JSON.parse(fs.readFileSync(arq, 'utf8'))
  const de = c.llama.build
  c.llama.build = a.build
  fs.writeFileSync(arq + '.novo', JSON.stringify(c, null, 2) + '\n')
  fs.renameSync(arq + '.novo', arq) // troca atômica
  anotar({ acao: 'promocao', tipo: 'build', de, para: a.build, forcado: Boolean(a.forcar) })
  console.log(`Build padrão: ${de} → ${a.build}. Com o serviço no ar: POST http://127.0.0.1:${c.porta}/_plataforma/recarregar (ou reinicie o serviço).`)
  return { de, para: a.build }
}

export function desfazer() {
  const promo = historico().filter((e) => e.acao === 'promocao' && e.tipo === 'build').pop()
  if (!promo) throw new Error('nada para desfazer')
  const arq = path.join(AQUI, 'config.json')
  const c = JSON.parse(fs.readFileSync(arq, 'utf8'))
  if (c.llama.build !== promo.para) throw new Error(`o build atual (${c.llama.build}) não é o da última promoção (${promo.para}); confira à mão`)
  c.llama.build = promo.de
  fs.writeFileSync(arq + '.novo', JSON.stringify(c, null, 2) + '\n')
  fs.renameSync(arq + '.novo', arq)
  anotar({ acao: 'promocao', tipo: 'build', de: promo.para, para: promo.de, desfazer: true })
  console.log(`Build padrão de volta para ${promo.de}.`)
  return { de: promo.para, para: promo.de }
}

function argumentos(argv) {
  const a = { _: [] }
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) a[argv[i].slice(2)] = true; else { a[argv[i].slice(2)] = v; i++ } } else a._.push(argv[i])
  return a
}

if (process.argv[1]?.endsWith('atualizar.mjs')) {
  const a = argumentos(process.argv.slice(2))
  const cfg = carregarConfig()
  try {
    const acao = a._[0]
    if (acao === 'novidades') await novidades(cfg)
    else if (acao === 'testar') await testar(cfg, a)
    else if (acao === 'promover') promover(cfg, a)
    else if (acao === 'desfazer') desfazer()
    else console.log('uso: node atualizar.mjs novidades | testar --build <pasta> | testar --modelo <id> | promover --build <pasta> | desfazer\n(o ciclo inteiro, de procurar a baixar e medir: node ciclo.mjs)')
  } catch (e) { console.error(e.message); process.exit(1) }
}
