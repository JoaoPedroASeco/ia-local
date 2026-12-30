// Rodada de madrugada: as provas que usam a placa, uma de cada vez, só com o PC parado.
//
//   node madrugada.mjs                    roda tudo, começando só dentro da janela (2h às 7h)
//   node madrugada.mjs --agora            ignora a janela (a espera pelo chat parado continua)
//   node madrugada.mjs --so a,b           só estas etapas;  --pular a,b  todas menos estas
//   node madrugada.mjs --continuar <arq>  pula as etapas que já passaram no arquivo de resultado
//   node madrugada.mjs --listar           mostra as etapas e sai
//   node madrugada.mjs --ate 2026-12-21T07:00   fora da janela, espera a noite seguinte até essa hora
//
// Antes de cada etapa espera: nenhum jogo aberto; a plataforma sem pedido em andamento, na fila ou
// pausada por outro programa; o Estúdio parado; o chat sem gerar; e nenhum pedido novo do chat à
// plataforma (cliente "chat": conversa, Estudos, Inglês) há --ocioso-min minutos (padrão 20).
// No meio de uma etapa, a cada 20 s, confere se o PC voltou a ser usado (pedido do usuário ao modelo pelo
// chat, trabalho na fila do Estúdio, jogo aberto). Se voltou, encerra a etapa, devolve a placa e tenta a
// mesma etapa de novo quando o PC estiver parado outra vez (até 3 vezes). A primeira versão ia até o
// fim: outro trabalho aberto no meio de um ajuste divide a placa com ele, e os dois saem errados.
// Se a janela fechar com etapas por fazer, elas ficam para a próxima rodada (--continuar).
//
// Resultado em testes/resultados/madrugada-<data>.json (e .md), gravado a cada etapa.
// Feito para rodar solto do Claude: servicos\servico.ps1 rodar madrugada -Pasta ...\testes -Comando "node madrugada.mjs".

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { CONTAR_LLAMA_SERVER, RAIZ as RAIZ_LLM } from '../raiz.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const RAIZ = path.join(AQUI, '..')
const NODE = process.execPath
const PLAT = 'http://127.0.0.1:8080'
const CHAT = 'http://127.0.0.1:4400'
const a = process.argv.slice(2)
const valor = (n, p) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : p }
const lista = (n) => (valor(n, '') || '').split(',').filter(Boolean)
const AGORA_JA = a.includes('--agora')
const JANELA = (valor('--janela', '2-7')).split('-').map(Number)
const OCIOSO_MIN = Number(valor('--ocioso-min', '20'))
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const hora = () => new Date().toTimeString().slice(0, 8)
const log = (...x) => console.log(hora(), ...x)

// Etapas, na ordem. tipo "comando": processo filho; "rotina": a central testa e liga uma rotina.
const QWEN4 = path.join(RAIZ_LLM, 'models', 'qwen4-35b-a3b', 'origem.json')
const QWEN4_Q3 = path.join(RAIZ_LLM, 'models', 'qwen4-35b-a3b-q3kxl', 'origem.json')
const ORNITH = path.join(RAIZ_LLM, 'models', 'ornith-1.5-35b-a3b', 'origem.json')
export const ETAPAS = [
  // Carrega o código novo do chat (a Central passou a mostrar a busca dos agentes); fica fora uns 3 s.
  { id: 'chat-reiniciar', titulo: 'Chat: reiniciar com o código novo da Central', exe: 'powershell.exe', pasta: 'servicos', args: ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'servico.ps1', 'reiniciar', 'chat-local'], limiteMin: 3 },
  { id: 'estabilidade', titulo: 'Plataforma: estabilidade com o modelo de verdade', pasta: 'plataforma', args: ['teste/real-estabilidade.mjs'], limiteMin: 40 },
  { id: 'ollama', titulo: 'Plataforma: ceder a placa ao modelo do assistente (Ollama)', pasta: 'plataforma', args: ['teste/real-ollama.mjs'], limiteMin: 20 },
  { id: 'agentes-web', titulo: 'Agentes com busca na web (Pi, Qwen Code, OpenCode)', pasta: 'agentes', args: ['web-prova.mjs'], limiteMin: 40 },
  { id: 'chat-real', titulo: 'Chat com busca e documentos, modelo de verdade', pasta: 'chat', args: ['teste/real-busca-docs.mjs'], limiteMin: 25, precisaArquivo: 'chat/teste/real-busca-docs.mjs' },
  { id: 'qwen4-ajuste', titulo: 'Qwen4-35B-A3B: ajuste medido para este hardware', pasta: 'plataforma', args: ['ajustar.mjs', '--modelo', 'qwen4-35b'], limiteMin: 100, precisaArquivo: QWEN4, descarregar: true },
  { id: 'qwen4', titulo: 'Qwen4-35B-A3B: portão contra o modelo atual (velocidade e prova rápida)', pasta: 'plataforma', args: ['atualizar.mjs', 'testar', '--modelo', 'qwen4-35b'], limiteMin: 120, precisaArquivo: QWEN4 },
  { id: 'ciclo', titulo: 'Ciclo do llama.cpp: versão estável nova, portão (sem promover)', pasta: 'plataforma', args: ['ciclo.mjs', '--agora'], limiteMin: 120 },
  { id: 'qwen4-mtp-ajuste', titulo: 'Qwen4 com MTP (vários tokens por passo): ajuste medido', pasta: 'plataforma', args: ['ajustar.mjs', '--modelo', 'qwen4-35b-mtp'], limiteMin: 100, precisaArquivo: QWEN4, descarregar: true },
  { id: 'qwen4-mtp', titulo: 'Qwen4 com MTP: portão contra o modelo atual', pasta: 'plataforma', args: ['atualizar.mjs', 'testar', '--modelo', 'qwen4-35b-mtp'], limiteMin: 120, precisaArquivo: QWEN4 },
  { id: 'qwen4-q3-ajuste', titulo: 'Qwen4 em formato K (Q3_K_XL) com MTP: ajuste medido', pasta: 'plataforma', args: ['ajustar.mjs', '--modelo', 'qwen4-35b-q3-mtp'], limiteMin: 100, precisaArquivo: QWEN4_Q3, descarregar: true },
  { id: 'qwen4-q3', titulo: 'Qwen4 em formato K (Q3_K_XL) com MTP: portão contra o modelo atual', pasta: 'plataforma', args: ['atualizar.mjs', 'testar', '--modelo', 'qwen4-35b-q3-mtp'], limiteMin: 120, precisaArquivo: QWEN4_Q3 },
  // 20/12/2026: o achado da pesquisa de motores (--moe-cache-cpu-share, grátis) e o candidato da pesquisa de modelos.
  { id: 'cpushare', titulo: 'Cache de especialistas: parte das faltas calculada no processador (cpu-share), ida e volta', pasta: 'plataforma', args: ['medir.mjs', '--suite', 'cpushare'], limiteMin: 45 },
  { id: 'cpushare2', titulo: 'Cache de especialistas: refino do cpu-share (0,5 / 0,66 / 0,8 e cache de 1.536 MiB), ida e volta', pasta: 'plataforma', args: ['medir.mjs', '--suite', 'cpushare2'], limiteMin: 45 },
  { id: 'ornith-ajuste', titulo: 'Ornith-1.5-35B-A3B Q3_K_M: ajuste medido', pasta: 'plataforma', args: ['ajustar.mjs', '--modelo', 'ornith-35b'], limiteMin: 100, precisaArquivo: ORNITH, descarregar: true },
  { id: 'ornith', titulo: 'Ornith-1.5-35B-A3B Q3_K_M: portão contra o modelo atual (velocidade e prova rápida)', pasta: 'plataforma', args: ['atualizar.mjs', 'testar', '--modelo', 'ornith-35b'], limiteMin: 120, precisaArquivo: ORNITH },
  { id: 'pi-caixa', titulo: 'Pi na caixa de areia, prova difícil (1 rodada)', pasta: 'agentes', args: ['bancada.mjs', '--agentes', 'pi', '--caixa', '--repeticoes', '1'], limiteMin: 150 },
  // Por último: ligada, a rotina roda aos domingos às 4h e não pode cair no meio desta rodada.
  { id: 'prova-rapida', titulo: 'Central: testar e ligar a prova rápida semanal', tipo: 'rotina', rotina: 'prova-rapida', limiteMin: 50 },
]

async function json(url, op = {}) {
  const r = await fetch(url, { ...op, signal: AbortSignal.timeout(op.ms ?? 10_000) })
  if (!r.ok) throw new Error(`${url} respondeu ${r.status}`)
  return r.json()
}

// Atividade do chat: o contador de pedidos do cliente "chat" na plataforma.
let ultimaAtividade = null
let contadorChat = null
async function olharChat() {
  const e = await json(`${PLAT}/_plataforma/estado`)
  const n = `${e.uso?.dia}:${e.uso?.clientes?.chat?.pedidos ?? 0}`
  if (contadorChat === null) {
    contadorChat = n
    // Primeira olhada: a hora do último pedido de qualquer cliente (antes da rodada só há os do usuário).
    ultimaAtividade = e.pedidos?.ultimo ? new Date(e.pedidos.ultimo).getTime() : 0
  } else if (n !== contadorChat) { contadorChat = n; ultimaAtividade = Date.now() }
  return e
}

async function placaLivre() {
  const e = await olharChat()
  if (e.jogo) return `jogo aberto (${e.jogo.nome ?? e.jogo})`
  if (e.pausa || (e.pausas ?? []).length) return `plataforma pausada por ${(e.pausas ?? []).map((p) => p.chave).join(', ') || 'alguém'}`
  if (e.pedidos?.emAndamento || e.pedidos?.esperando) return 'plataforma atendendo pedido'
  try {
    const c = await json(`${CHAT}/api/central`)
    if (c.filas?.estudio?.ativos) return 'Estúdio trabalhando'
    if (c.filas?.chat?.gerando) return 'chat gerando resposta'
    if (c.filas?.central?.rodando) return 'rotina da central rodando'
  } catch { /* chat fora do ar não impede as provas */ }
  const parado = (Date.now() - ultimaAtividade) / 60_000
  if (parado < OCIOSO_MIN) return `chat usado há ${parado.toFixed(0)} min (espera ${OCIOSO_MIN})`
  return null
}

const naJanela = () => { const h = new Date().getHours(); return AGORA_JA || (h >= JANELA[0] && h < JANELA[1]) }

// --ate <data e hora>: fora da janela, espera a janela da noite seguinte até esse limite.
const ATE = valor('--ate', null) ? new Date(valor('--ate', null)).getTime() : 0

async function esperarVez(etapa) {
  let ultimoMotivo = ''
  for (;;) {
    if (!naJanela()) {
      if (Date.now() >= ATE) return 'fora da janela'
      if (ultimoMotivo !== 'janela') { log(`${etapa.id}: esperando a janela das ${JANELA[0]}h às ${JANELA[1]}h`); ultimoMotivo = 'janela' }
      await dormir(5 * 60_000)
      continue
    }
    let motivo
    try { motivo = await placaLivre() } catch (e) { motivo = `plataforma sem resposta (${e.message})` }
    if (!motivo) return null
    if (motivo !== ultimoMotivo) { log(`${etapa.id}: esperando: ${motivo}`); ultimoMotivo = motivo }
    await dormir(60_000)
  }
}

/**
 * O PC voltou a ser usado depois de `desde`? Pedido do usuário ao modelo (a Central do chat dá a hora do
 * último), trabalho na fila do Estúdio ou jogo aberto. Devolve o motivo, ou null.
 */
export async function usoDoPc(desde, { chat = CHAT, plat = PLAT, pegar = json } = {}) {
  try {
    const c = await pegar(`${chat}/api/central`, { ms: 5000 })
    if (c.filas?.estudio?.ativos) return `trabalho no Estúdio (${c.filas.estudio.atual ?? 'na fila'})`
    const ultimo = c.filas?.chat?.ultimoPedido ? new Date(c.filas.chat.ultimoPedido).getTime() : 0
    if (ultimo > desde) return 'pedido ao modelo pelo chat'
  } catch { /* chat fora do ar (reiniciando, por exemplo): não é uso */ }
  try {
    const e = await pegar(`${plat}/_plataforma/estado`, { ms: 5000 })
    if (e.jogo) return `jogo aberto (${e.jogo.nome ?? e.jogo})`
  } catch { /* idem */ }
  return null
}

function rodarComando(args, cwd, limiteMin, saidaLog, exe = NODE, { vigiar = false } = {}) {
  return new Promise((ok) => {
    const t0 = Date.now()
    const p = spawn(exe, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let cauda = ''
    let interrompida = null
    const guardar = (d) => { const s = String(d); fs.appendFileSync(saidaLog, s); cauda = (cauda + s).slice(-6000) }
    p.stdout.on('data', guardar)
    p.stderr.on('data', guardar)
    const matar = () => spawn('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true })
    const t = setTimeout(() => { fs.appendFileSync(saidaLog, `\n[madrugada] limite de ${limiteMin} min: encerrando\n`); matar() }, limiteMin * 60_000)
    const vigia = vigiar ? setInterval(async () => {
      if (interrompida) return
      const motivo = await usoDoPc(t0)
      if (!motivo) return
      interrompida = motivo
      fs.appendFileSync(saidaLog, `\n[madrugada] o PC voltou a ser usado (${motivo}): encerrando a etapa e devolvendo a placa\n`)
      matar()
    }, 20_000) : null
    const acabar = (r) => { clearTimeout(t); clearInterval(vigia); ok({ ...r, interrompida }) }
    p.on('close', (codigo) => acabar({ codigo, segundos: Math.round((Date.now() - t0) / 1000), cauda, estourou: !interrompida && Date.now() - t0 >= limiteMin * 60_000 }))
    p.on('error', (e) => acabar({ codigo: -1, segundos: 0, cauda: String(e.message) }))
  })
}

/** Depois de encerrar uma etapa à força: devolve a pausa da medição. */
async function devolverPlaca() {
  // O llama-server da etapa saiu junto com ela (taskkill /T). A pausa vencia sozinha em 2 min; aqui sai já.
  try { await json(`${PLAT}/_plataforma/retomar?chave=medicao`, { method: 'POST' }) } catch (e) { log(`devolver a placa: ${e.message}`) }
}

async function rodarRotina(etapa) {
  const t0 = Date.now()
  const pedir = (acao) => json(`${CHAT}/api/central/rotinas/${etapa.rotina}/${acao}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  const r = await pedir('testar')
  const id = r.trabalho?.id ?? r.id
  for (;;) {
    await dormir(20_000)
    const c = await json(`${CHAT}/api/central`)
    const t = (c.trabalhos ?? []).find((x) => (id ? x.id === id : x.rotina === etapa.rotina && x.teste))
    if (t && ['pronto', 'erro', 'cancelado', 'pulado'].includes(t.estado)) {
      let ligada = null
      if (t.estado === 'pronto') { try { await pedir('ligar'); ligada = true } catch (e) { ligada = `não ligou: ${e.message}` } }
      return { codigo: t.estado === 'pronto' ? 0 : 1, segundos: Math.round((Date.now() - t0) / 1000), cauda: `${t.estado}${t.motivo ? ` (${t.motivo})` : ''}\n${t.saida ?? ''}`.slice(-6000), ligada }
    }
    if (Date.now() - t0 > etapa.limiteMin * 60_000) return { codigo: 1, segundos: Math.round((Date.now() - t0) / 1000), cauda: 'a central não terminou dentro do limite', estourou: true }
  }
}

function llamaServersDestePc() {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', CONTAR_LLAMA_SERVER], { encoding: 'utf8', windowsHide: true })
  return Number((r.stdout ?? '0').trim()) || 0
}

async function descarregarPlataforma() {
  try { await json(`${PLAT}/_plataforma/descarregar`, { method: 'POST', ms: 60_000 }) } catch (e) { log(`descarregar: ${e.message}`) }
  for (let i = 0; i < 30 && llamaServersDestePc() > 0; i++) await dormir(2000)
}

async function ollamaCarregado() {
  try { return ((await json('http://127.0.0.1:11434/api/ps', { ms: 4000 })).models ?? []).map((m) => m.name) } catch { return null }
}

function gravar(res, arq) {
  fs.writeFileSync(arq, JSON.stringify(res, null, 2) + '\n')
  const linhas = [`# Rodada de madrugada — ${new Date(res.inicio).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`, '', '| Etapa | Resultado | Tempo | Observação |', '|---|---|---|---|']
  for (const e of res.etapas) linhas.push(`| ${e.titulo} | ${e.estado} | ${e.segundos != null ? `${Math.round(e.segundos / 60)} min` : '—'} | ${(e.obs ?? '').replace(/\|/g, '/').replace(/\n/g, ' ')} |`)
  fs.writeFileSync(arq.replace(/\.json$/, '.md'), linhas.join('\n') + '\n')
}

async function principal() {
  if (a.includes('--listar')) { for (const e of ETAPAS) console.log(`${e.id.padEnd(14)} ${e.titulo}`); return }
  const so = lista('--so'), pular = lista('--pular')
  const continuar = valor('--continuar', null)
  const feitas = new Set()
  if (continuar) for (const e of JSON.parse(fs.readFileSync(continuar, 'utf8')).etapas ?? []) if (e.estado === 'passou') feitas.add(e.id)
  const etapas = ETAPAS.filter((e) => (!so.length || so.includes(e.id)) && !pular.includes(e.id) && !feitas.has(e.id))
  const dir = path.join(AQUI, 'resultados')
  fs.mkdirSync(dir, { recursive: true })
  const inicio = new Date().toISOString()
  const d = new Date(), z = (n) => String(n).padStart(2, '0')
  const base = path.join(dir, `madrugada-${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}-${z(d.getHours())}-${z(d.getMinutes())}`)
  const arq = `${base}.json`
  const res = { inicio, janela: AGORA_JA ? 'agora' : JANELA, ociosoMin: OCIOSO_MIN, continuacaoDe: continuar, etapas: [] }
  log(`${etapas.length} etapa(s): ${etapas.map((e) => e.id).join(', ')}; resultado em ${arq}`)
  let parar = false
  for (const etapa of etapas) {
    const reg = { id: etapa.id, titulo: etapa.titulo, estado: 'esperando' }
    res.etapas.push(reg); gravar(res, arq)
    if (etapa.precisaArquivo && !fs.existsSync(path.isAbsolute(etapa.precisaArquivo) ? etapa.precisaArquivo : path.join(RAIZ, etapa.precisaArquivo))) {
      Object.assign(reg, { estado: 'pulada', obs: `falta ${etapa.precisaArquivo}` }); gravar(res, arq); log(`${etapa.id}: pulada (falta ${etapa.precisaArquivo})`); continue
    }
    const saidaLog = `${base}-${etapa.id}.log`
    const interrupcoes = []
    let r
    for (;;) {
      const barrou = await esperarVez(etapa)
      if (barrou) { Object.assign(reg, { estado: 'para a próxima rodada', obs: [barrou, ...interrupcoes].join(' / ') }); gravar(res, arq); log(`${etapa.id}: ${barrou}; parando`); parar = true; break }
      reg.inicio = new Date().toISOString(); reg.ollamaAntes = await ollamaCarregado()
      reg.estado = 'rodando'; gravar(res, arq)
      log(`${etapa.id}: começando (${etapa.titulo})${interrupcoes.length ? `, tentativa ${interrupcoes.length + 1}` : ''}`)
      if (etapa.tipo === 'rotina') r = await rodarRotina(etapa)
      else {
        // O ajuste recusa começar com qualquer llama-server deste PC no ar, inclusive o da plataforma.
        if (etapa.descarregar) await descarregarPlataforma()
        for (const pre of etapa.antes ?? []) await rodarComando(pre, path.join(RAIZ, etapa.pasta), 15, saidaLog)
        // Reiniciar o chat derruba a Central por uns segundos: essa etapa não é vigiada.
        r = await rodarComando(etapa.args, path.join(RAIZ, etapa.pasta), etapa.limiteMin, saidaLog, etapa.exe ?? NODE, { vigiar: etapa.id !== 'chat-reiniciar' })
      }
      if (!r.interrompida) break
      await devolverPlaca()
      interrupcoes.push(`interrompida às ${hora().slice(0, 5)}: ${r.interrompida}`)
      log(`${etapa.id}: o PC voltou a ser usado (${r.interrompida}); placa devolvida`)
      if (interrupcoes.length >= 3) break
      Object.assign(reg, { estado: 'esperando', obs: interrupcoes.join(' / ') }); gravar(res, arq)
    }
    if (parar) break
    Object.assign(reg, {
      estado: r.interrompida ? 'interrompida' : r.codigo === 0 ? 'passou' : r.estourou ? 'estourou o limite' : 'falhou', codigo: r.codigo, segundos: r.segundos, fim: new Date().toISOString(),
      ollamaDepois: await ollamaCarregado(), log: etapa.tipo === 'rotina' ? undefined : saidaLog, ligada: r.ligada,
      obs: r.cauda.trim().split(/\r?\n/).filter(Boolean).slice(-4).join(' / ').slice(0, 400), cauda: r.cauda.slice(-3000),
    })
    if (interrupcoes.length) reg.obs = `[${interrupcoes.join(' / ')}] ${reg.obs}`
    if (reg.ollamaAntes?.length || reg.ollamaDepois?.length) reg.obs = `[Ollama carregado: ${[...new Set([...(reg.ollamaAntes ?? []), ...(reg.ollamaDepois ?? [])])].join(', ')}] ${reg.obs}`
    gravar(res, arq)
    log(`${etapa.id}: ${reg.estado} em ${Math.round(r.segundos / 60)} min`)
  }
  res.fim = new Date().toISOString(); gravar(res, arq)
  log(`fim; resultado em ${arq}`)
}

if (import.meta.url === `file:///${process.argv[1]?.replaceAll('\\', '/')}`) principal().catch((e) => { log('ERRO:', e.stack ?? e.message); process.exit(1) })
