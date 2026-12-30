// Central: um lugar só para ver e operar tudo que roda neste PC (IA local e assistente pessoal).
//
// A central não é dona de nenhum serviço. Ela pergunta a cada peça como está (saúde, filas, gasto) e manda
// operações de uma lista fechada, sempre com registro. O assistente pessoal continua um programa à parte:
// daqui só se usa o que ele mesmo oferece (saúde, uso de IA, cópia e reinício documentados).
//
// Quatro partes, na ordem em que foram ligadas:
//   1. painel     conferência de saúde a cada minuto, com registro das mudanças de estado
//   2. operações  ligar, parar, reiniciar, tirar modelo da placa e copiar, cada uma registrada
//   3. tetos      gasto pago por dia e por mês (quem trava é o assistente, que é quem gasta), tempo máximo de um pedido
//                 ao modelo e cota diária de tokens dos agentes (quem trava é a plataforma) e tempo máximo de um trabalho
//                 da fila (quem encerra é a central). A central guarda os valores, entrega a quem aplica e avisa
//   4. fila       um trabalho por vez, e rotinas com hora marcada que só ligam depois de um teste que passou
//
// Estado em %LLM_RAIZ%\central\ (central.db). Nos testes tudo vem por injeção: nada toca serviço de verdade.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const ORCAMENTO_PADRAO = { pagoDiaUsd: 1, pagoMesUsd: 10, trabalhoMinutos: 45, pedidoMinutos: 30, tokensDiaAgentes: 10_000_000 }
const agoraIso = () => new Date().toISOString()
const diaLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const numero = (v, min, max, padrao) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao }

// ---------- conferências de saúde ----------

export async function conferirHttp(url, { aceita = [200], ms = 2500 } = {}) {
  const t0 = Date.now()
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(ms) })
    return { ok: aceita.includes(r.status), ms: Date.now() - t0, detalhe: aceita.includes(r.status) ? `respondeu em ${Date.now() - t0} ms` : `respondeu ${r.status}` }
  } catch (e) { return { ok: false, ms: Date.now() - t0, detalhe: e.name === 'TimeoutError' ? 'não respondeu a tempo' : 'porta fechada' } }
}

export function rodarComando(exe, args, { cwd, ms = 8000 } = {}) {
  return new Promise((resolve) => {
    let saida = ''
    let p
    try { p = spawn(exe, args, { cwd, windowsHide: true }) } catch (e) { return resolve({ ok: false, saida: e.message, codigo: null }) }
    let esgotou = false
    const relogio = setTimeout(() => { esgotou = true; p.kill() }, ms)
    p.stdout.on('data', (d) => { saida += d })
    p.stderr.on('data', (d) => { saida += d })
    p.on('error', (e) => { clearTimeout(relogio); resolve({ ok: false, saida: e.message, codigo: null, naoAchou: e.code === 'ENOENT' }) })
    p.on('close', (codigo) => { clearTimeout(relogio); resolve({ ok: codigo === 0 && !esgotou, saida: saida.trim(), codigo, esgotou }) })
  })
}

/**
 * As peças que a central conhece. `saude` é como conferir; `sobDemanda` quer dizer que parado é normal;
 * `operacoes` é a lista fechada do que a central pode mandar fazer com a peça.
 */
export function pecasPadrao({ raizLlm, portaChat = 4400, llamaUrl = 'http://127.0.0.1:8080' }) {
  return [
    { id: 'plataforma', grupo: 'IA local', nome: 'Modelo de texto', oQueE: 'Carrega o modelo quando alguém pede e cede a placa a jogo e ao assistente.', cuidador: 'Agendador do Windows: volta sozinho se cair', saude: { url: `${llamaUrl}/vivo` }, operacoes: ['tirar-modelo', 'reiniciar', 'parar', 'iniciar'], servico: 'plataforma' },
    { id: 'chat', grupo: 'IA local', nome: 'Chat, Estúdio, Estudos e Inglês', oQueE: 'A tela que você usa e esta central.', cuidador: 'Agendador do Windows: volta sozinho se cair', saude: { url: `http://127.0.0.1:${portaChat}/api/estado` }, operacoes: ['copia', 'reiniciar'], servico: 'chat-local' },
    { id: 'estudio-motor', grupo: 'IA local', nome: 'Motor de imagem e vídeo', oQueE: 'Liga no primeiro pedido do Estúdio e desliga depois de 10 minutos parado.', cuidador: 'liga sob demanda', sobDemanda: true, saude: { url: 'http://127.0.0.1:8188/system_stats' }, operacoes: ['desligar'] },
    { id: 'busca', grupo: 'IA local', nome: 'Busca na web', oQueE: 'O buscador local que o chat usa quando a chave Web está ligada.', cuidador: 'Docker', saude: { url: 'http://127.0.0.1:8888/' }, operacoes: [] },
    { id: 'busca-agentes', grupo: 'IA local', nome: 'Busca para os agentes', oQueE: 'Busca e leitura de páginas para Pi, Qwen Code e OpenCode, com a política de só ler o que apareceu na busca.', cuidador: 'Agendador do Windows: volta sozinho se cair', saude: { url: 'http://127.0.0.1:4410/saude' }, operacoes: ['reiniciar'], servico: 'busca' },
    { id: 'gerenciador', grupo: 'Assistente pessoal', nome: 'Assistente pessoal', oQueE: 'Lê o grupo, resume, sugere tarefas e monta o panorama do dia.', cuidador: 'vigia próprio: volta sozinho se cair', saude: { url: 'http://127.0.0.1:4300/api/health' }, operacoes: ['copia', 'reiniciar'] },
    { id: 'ollama', grupo: 'Assistente pessoal', nome: 'Reserva do assistente (Ollama)', oQueE: 'Modelo menor (qwen3.5:9b) que o assistente só usa se a plataforma sair do ar. Desde 20/12 o assistente usa o modelo da plataforma, o mesmo do chat.', cuidador: 'abre com o Windows', saude: { url: 'http://127.0.0.1:11434/api/version' }, operacoes: ['tirar-modelo'] },
    { id: 'whatsapp', grupo: 'Assistente pessoal', nome: 'Leitura do WhatsApp', oQueE: 'A ponte que entrega as mensagens do grupo ao assistente.', cuidador: 'Docker, religado pelo vigia do assistente', saude: { url: 'http://127.0.0.1:3000/', aceita: [200, 401, 403] }, operacoes: [] },
    { id: 'remoto', grupo: 'Acesso', nome: 'Acesso pelo celular', oQueE: 'Publica o chat só na sua rede privada do Tailscale.', cuidador: 'serviço do Tailscale', saude: { comando: ['C:\\Program Files\\Tailscale\\tailscale.exe', ['serve', 'status']], contem: `127.0.0.1:${portaChat}` }, operacoes: [] },
  ].map((p) => ({ ...p, raizLlm }))
}

async function conferirPeca(p) {
  if (p.saude.url) return conferirHttp(p.saude.url, p.saude)
  if (p.saude.comando) {
    // 15 s: com o PC ocupado (modelo carregando, contêiner subindo) o "tailscale serve status" passou de 5 s
    // em 19/12, e o tempo esgotado aparecia como "programa não encontrado".
    const r = await rodarComando(p.saude.comando[0], p.saude.comando[1], { ms: 15_000 })
    const ok = r.ok && (!p.saude.contem || r.saida.includes(p.saude.contem))
    const detalhe = ok ? 'publicado' : r.esgotou ? 'não respondeu em 15 s' : r.naoAchou ? 'programa não encontrado' : r.codigo === null ? `não rodou (${r.saida.slice(0, 80)})` : 'não está publicado'
    return { ok, ms: 0, detalhe }
  }
  return { ok: false, ms: 0, detalhe: 'sem conferência definida' }
}

// ---------- quem executa as operações (o de verdade; nos testes entra um de mentira) ----------

const POWERSHELL = 'powershell.exe'
function soltar(exe, args, cwd) { spawn(exe, args, { cwd, detached: true, stdio: 'ignore', windowsHide: true }).unref() }

export function executorDeVerdade({ raizLlm, pastaDoChat, llamaUrl, desligarMotor }) {
  const servico = path.join(raizLlm, 'servicos', 'servico.ps1')
  const pastaGerenciador = path.join(raizLlm, '..', 'ia-local-assistente')
  const rodarServico = async (acao, nome) => {
    const r = await rodarComando(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', servico, acao, nome], { ms: 90_000 })
    return { ok: r.ok, detalhe: r.saida.split('\n').at(-1)?.trim() || (r.ok ? 'feito' : 'falhou') }
  }
  const postar = async (url, corpo, ms = 120_000) => {
    try { const r = await fetch(url, { method: 'POST', headers: corpo ? { 'content-type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(ms) }); return { ok: r.ok, detalhe: r.ok ? 'feito' : `respondeu ${r.status}` } } catch (e) { return { ok: false, detalhe: e.message } }
  }
  return {
    'plataforma:tirar-modelo': () => postar(`${llamaUrl}/_plataforma/descarregar`),
    'plataforma:reiniciar': () => rodarServico('reiniciar', 'plataforma'),
    'plataforma:parar': () => rodarServico('parar', 'plataforma'),
    'plataforma:iniciar': () => rodarServico('iniciar', 'plataforma'),
    'busca-agentes:reiniciar': () => rodarServico('reiniciar', 'busca'),
    // O chat não consegue esperar o próprio reinício: solta o comando e responde antes de cair.
    'chat:reiniciar': async () => { setTimeout(() => soltar(POWERSHELL, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', servico, 'reiniciar', 'chat-local']), 600); return { ok: true, detalhe: 'reiniciando em instantes; a página volta sozinha' } },
    'chat:copia': async () => copiarArquivos(pastaDoChat, ['chat.db', 'chat-estudos.json', 'chat-ingles.json']),
    'estudio-motor:desligar': async () => { const r = await desligarMotor?.(); return r?.ok === false ? { ok: false, detalhe: r.erro ?? 'não desligou' } : { ok: true, detalhe: 'motor desligado' } },
    'gerenciador:copia': () => postar('http://127.0.0.1:4300/api/system/backup', {}),
    'gerenciador:reiniciar': async () => { const r = await rodarComando('cmd.exe', ['/c', 'npm', 'run', 'reiniciar'], { cwd: pastaGerenciador, ms: 60_000 }); return { ok: r.ok, detalhe: r.ok ? 'o vigia reabre em instantes' : r.saida.split('\n').at(-1) } },
    'ollama:tirar-modelo': async () => {
      try {
        const carregados = (await (await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(4000) })).json()).models ?? []
        for (const m of carregados) await postar('http://127.0.0.1:11434/api/generate', { model: m.name, keep_alive: 0 }, 30_000)
        return { ok: true, detalhe: carregados.length ? `${carregados.length} modelo(s) saíram da placa` : 'não havia modelo carregado' }
      } catch (e) { return { ok: false, detalhe: e.message } }
    },
  }
}

/**
 * Copia os arquivos de dados para copias/central-<data>/ e guarda as 14 mais novas.
 * Banco SQLite é copiado pelo próprio SQLite (VACUUM INTO), que dá uma cópia inteira mesmo com o chat
 * gravando, e a cópia é conferida (integrity_check). Copiar o .db, o -wal e o -shm um por um pode sair torto.
 */
export function copiarArquivos(pasta, nomes, manter = 14) {
  const destino = path.join(pasta, 'copias', `central-${agoraIso().replace(/[:.]/g, '-')}`)
  fs.mkdirSync(destino, { recursive: true })
  let copiados = 0
  for (const n of nomes) {
    const origem = path.join(pasta, n)
    if (!fs.existsSync(origem)) continue
    const alvo = path.join(destino, n)
    if (/\.db$/i.test(n)) {
      const banco = new DatabaseSync(origem, { readOnly: true })
      try { banco.exec(`VACUUM INTO '${alvo.replace(/'/g, "''")}'`) } finally { banco.close() }
      const copia = new DatabaseSync(alvo, { readOnly: true })
      let resultado
      try { resultado = copia.prepare('PRAGMA integrity_check').get() } finally { copia.close() }
      if (Object.values(resultado ?? {})[0] !== 'ok') { fs.rmSync(destino, { recursive: true, force: true }); return { ok: false, detalhe: `a cópia de ${n} não passou na conferência` } }
    } else fs.copyFileSync(origem, alvo)
    copiados++
  }
  const antigas = fs.readdirSync(path.join(pasta, 'copias')).filter((n) => n.startsWith('central-')).sort().slice(0, -manter)
  for (const a of antigas) fs.rmSync(path.join(pasta, 'copias', a), { recursive: true, force: true })
  if (!copiados) { fs.rmSync(destino, { recursive: true, force: true }); return { ok: false, detalhe: 'não achei arquivos para copiar' } }
  return { ok: true, detalhe: `${copiados} arquivo(s) conferido(s) em ${destino}` }
}

// ---------- rotinas disponíveis ----------

/**
 * Rotina = trabalho com hora marcada. Nasce desligada e só liga depois de um teste que passou.
 * `comando` roda um programa com tempo limite; `operacao` chama uma operação da lista da central.
 */
export function rotinasPadrao({ raizLlm }) {
  const node = process.execPath
  return [
    { id: 'copia-chat', titulo: 'Cópia diária do chat', oQueFaz: 'Guarda o histórico de conversas e o progresso dos Estudos e do Inglês. Ficam as 14 cópias mais novas.', hora: '03:10', operacao: ['chat', 'copia'], limiteMin: 2 },
    { id: 'testes', titulo: 'Testes automáticos de madrugada', oQueFaz: 'Roda os testes do chat, do Estúdio, da plataforma e da central, sem usar a placa. Se algo quebrou durante o dia, aparece aqui de manhã.', hora: '03:30', comando: [node, [path.join(raizLlm, 'central', 'rodar-testes.mjs')]], pasta: raizLlm, limiteMin: 15 },
    { id: 'prova-rapida', titulo: 'Prova rápida do modelo (semanal)', oQueFaz: 'Mede de novo o acerto do modelo de texto em código e ferramentas. Usa a placa: só roda sem jogo e com a placa livre.', hora: '04:00', diaDaSemana: 0, comando: [node, [path.join(raizLlm, 'testes', 'prova-rapida.mjs')]], pasta: raizLlm, precisaDaPlaca: true, limiteMin: 45 },
  ]
}

// ---------- a central ----------

export function criarCentral(amb) {
  const dir = amb.dir
  fs.mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(path.join(dir, 'central.db'))
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS eventos (id INTEGER PRIMARY KEY, quando TEXT NOT NULL, peca TEXT NOT NULL, de TEXT, para TEXT NOT NULL, detalhe TEXT);
    CREATE TABLE IF NOT EXISTS operacoes (id INTEGER PRIMARY KEY, quando TEXT NOT NULL, quem TEXT NOT NULL, peca TEXT NOT NULL, acao TEXT NOT NULL, ok INTEGER NOT NULL, detalhe TEXT, ms INTEGER);
    CREATE TABLE IF NOT EXISTS trabalhos (id INTEGER PRIMARY KEY, criado TEXT NOT NULL, rotina TEXT, titulo TEXT NOT NULL, quem TEXT NOT NULL, estado TEXT NOT NULL, motivo TEXT, inicio TEXT, fim TEXT, saida TEXT, teste INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS rotinas (id TEXT PRIMARY KEY, ligada INTEGER NOT NULL DEFAULT 0, testada_em TEXT, ultimo_dia TEXT, ultimo_estado TEXT);
    CREATE TABLE IF NOT EXISTS gasto_dia (dia TEXT NOT NULL, provedor TEXT NOT NULL, usd_mes_inicio REAL NOT NULL, usd_mes_fim REAL NOT NULL, PRIMARY KEY (dia, provedor));
    CREATE TABLE IF NOT EXISTS ajustes (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);
  `)
  // Trabalho que estava rodando quando o chat caiu não terminou: fica marcado, não some.
  db.prepare("UPDATE trabalhos SET estado = 'erro', motivo = 'o chat reiniciou no meio do trabalho', fim = ? WHERE estado = 'rodando'").run(agoraIso())

  const pecas = amb.pecas
  const rotinas = amb.rotinas ?? []
  const executor = amb.executor ?? {}
  const agora = amb.agora ?? (() => new Date())
  const MINUTO = amb.minutoMs ?? 60_000 // os testes encurtam o minuto
  const situacao = new Map() // id -> { estado, detalhe, ms, desde, conferidoEm }
  let ultimaConferencia = null
  let gastoAtual = { disponivel: false, provedores: [], hojeUsd: 0, mesUsd: 0, paraSozinho: false, travado: false, motivo: '', teto: null }
  let usoAtual = null // uso do modelo de texto hoje, por cliente, e os limites que a plataforma aplica

  const ajuste = (chave, padrao) => { const r = db.prepare('SELECT valor FROM ajustes WHERE chave = ?').get(chave); try { return r ? JSON.parse(r.valor) : padrao } catch { return padrao } }
  const gravarAjuste = (chave, valor) => db.prepare('INSERT INTO ajustes (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor').run(chave, JSON.stringify(valor))
  // O que vale é o que está aplicado: o teto que o assistente informa e os limites que a plataforma informa
  // entram por cima do que a central guardou. Sem resposta deles, fica o guardado.
  const orcamento = () => ({ ...ORCAMENTO_PADRAO, ...ajuste('orcamento', {}), ...(gastoAtual.teto ?? {}), ...(usoAtual?.limites ?? {}) })

  // ----- 1. saúde -----

  async function conferir() {
    if (fechada) return painelDasPecas()
    const resultados = await Promise.all(pecas.map(async (p) => ({ p, r: await (amb.conferirPeca ?? conferirPeca)(p) })))
    const quando = agora().toISOString()
    for (const { p, r } of resultados) {
      const estado = r.ok ? 'ok' : p.sobDemanda ? 'parado' : 'falha'
      let antes = situacao.get(p.id)
      if (!antes) {
        // Primeira conferência depois de ligar: compara com o último estado registrado, para não repetir
        // "saiu do ar" a cada reinício do chat nem perder uma volta que aconteceu com ele desligado.
        const ultimo = db.prepare('SELECT para, quando FROM eventos WHERE peca = ? ORDER BY id DESC LIMIT 1').get(p.id)
        antes = ultimo ? { estado: ultimo.para, desde: ultimo.quando } : { estado: p.sobDemanda ? 'parado' : 'ok', desde: quando, semRegistro: true }
      }
      if (antes.estado !== estado) {
        db.prepare('INSERT INTO eventos (quando, peca, de, para, detalhe) VALUES (?, ?, ?, ?, ?)').run(quando, p.id, antes.semRegistro ? null : antes.estado, estado, r.detalhe)
        situacao.set(p.id, { estado, detalhe: r.detalhe, ms: r.ms, desde: quando, conferidoEm: quando })
      } else situacao.set(p.id, { estado, desde: antes.desde, detalhe: r.detalhe, ms: r.ms, conferidoEm: quando })
    }
    ultimaConferencia = quando
    await Promise.all([lerGasto(), lerUso()])
    return painelDasPecas()
  }

  const painelDasPecas = () => pecas.map((p) => ({ id: p.id, grupo: p.grupo, nome: p.nome, oQueE: p.oQueE, cuidador: p.cuidador, sobDemanda: Boolean(p.sobDemanda), operacoes: p.operacoes.filter((a) => executor[`${p.id}:${a}`]), ...(situacao.get(p.id) ?? { estado: 'desconhecido', detalhe: 'ainda não conferido' }) }))

  // ----- 3. gasto e tetos -----

  /** Lê o gasto pago do mês de quem gasta (o assistente) e guarda o começo e o fim de cada dia, para saber o de hoje. */
  async function lerGasto() {
    const resposta = await amb.lerGastoPago?.().catch(() => null)
    const lido = Array.isArray(resposta) ? resposta : resposta?.provedores
    // `teto` só vem quando o assistente já trava sozinho as chamadas pagas (a versão dele com o teto).
    const teto = Array.isArray(resposta) ? null : resposta?.teto ?? null
    if (!lido) { gastoAtual = { ...gastoAtual, disponivel: false }; return }
    const hoje = diaLocal(agora())
    let hojeUsd = 0
    let mesUsd = 0
    for (const g of lido) {
      const linha = db.prepare('SELECT usd_mes_inicio FROM gasto_dia WHERE dia = ? AND provedor = ?').get(hoje, g.provedor)
      let inicio
      if (linha) inicio = g.usdMes >= linha.usd_mes_inicio ? linha.usd_mes_inicio : 0
      else {
        // Primeira leitura do dia. Com leitura anterior no mesmo mês, o dia começa onde a última parou.
        // Sem leitura neste mês mas com histórico, o mês virou: tudo que já saiu neste mês conta para hoje
        // (pode contar a mais se a central ficou desligada, o que erra para o lado seguro). Sem histórico
        // nenhum, é a primeira leitura da vida: o dia começa do total atual.
        const anterior = db.prepare('SELECT usd_mes_fim FROM gasto_dia WHERE provedor = ? AND dia < ? AND substr(dia, 1, 7) = ? ORDER BY dia DESC LIMIT 1').get(g.provedor, hoje, hoje.slice(0, 7))
        const temHistorico = db.prepare('SELECT 1 FROM gasto_dia WHERE provedor = ? LIMIT 1').get(g.provedor)
        inicio = anterior ? anterior.usd_mes_fim : temHistorico ? 0 : g.usdMes
      }
      db.prepare('INSERT INTO gasto_dia (dia, provedor, usd_mes_inicio, usd_mes_fim) VALUES (?, ?, ?, ?) ON CONFLICT(dia, provedor) DO UPDATE SET usd_mes_inicio = excluded.usd_mes_inicio, usd_mes_fim = excluded.usd_mes_fim').run(hoje, g.provedor, inicio, g.usdMes)
      g.usdHoje = Math.max(0, g.usdMes - inicio)
      hojeUsd += g.usdHoje
      mesUsd += g.usdMes
    }
    if (teto) { hojeUsd = Number(teto.todayUsd) || 0; mesUsd = Number(teto.monthUsd) || 0 }
    gastoAtual = { disponivel: true, provedores: lido, hojeUsd, mesUsd, paraSozinho: Boolean(teto), travado: Boolean(teto?.blocked), motivo: teto?.reason ?? '', teto: teto ? { pagoDiaUsd: Number(teto.dayCapUsd), pagoMesUsd: Number(teto.monthCapUsd) } : null }
  }

  async function lerUso() { usoAtual = (await amb.usoDaPlataforma?.().catch(() => null)) ?? null }

  function alarmes(recursos = amb.recursos?.()) {
    const lista = []
    for (const p of painelDasPecas()) if (p.estado === 'falha') lista.push({ tipo: 'saude', peca: p.id, texto: `${p.nome} não responde: ${p.detalhe}.` })
    const o = orcamento()
    if (gastoAtual.disponivel) {
      const efeito = gastoAtual.paraSozinho ? ' As chamadas pagas estão travadas.' : ' Hoje a central só avisa: o assistente no ar ainda não trava sozinho.'
      if (gastoAtual.travado && gastoAtual.motivo) lista.push({ tipo: 'gasto', texto: `${gastoAtual.motivo} As chamadas pagas estão travadas.` })
      else if (gastoAtual.hojeUsd >= o.pagoDiaUsd) lista.push({ tipo: 'gasto', texto: `O gasto pago de hoje (US$ ${gastoAtual.hojeUsd.toFixed(2)}) passou do teto do dia (US$ ${o.pagoDiaUsd.toFixed(2)}).${efeito}` })
      else if (gastoAtual.hojeUsd >= o.pagoDiaUsd * 0.8) lista.push({ tipo: 'gasto', texto: `O gasto pago de hoje chegou a 80% do teto do dia.` })
      if (!gastoAtual.travado && gastoAtual.mesUsd >= o.pagoMesUsd) lista.push({ tipo: 'gasto', texto: `O gasto pago do mês (US$ ${gastoAtual.mesUsd.toFixed(2)}) passou do teto do mês (US$ ${o.pagoMesUsd.toFixed(2)}).${efeito}` })
    }
    if (usoAtual && o.tokensDiaAgentes > 0) {
      const usados = usoAtual.tokensDosAgentes ?? 0
      if (usados >= o.tokensDiaAgentes) lista.push({ tipo: 'uso', texto: 'A cota de hoje dos agentes acabou: a plataforma recusa pedidos de agentes até a meia-noite. O chat continua.' })
      else if (usados >= o.tokensDiaAgentes * 0.8) lista.push({ tipo: 'uso', texto: 'Os agentes já usaram 80% da cota de tokens de hoje.' })
    }
    const disco = recursos?.disco
    if (disco && disco.livreGb < 40) lista.push({ tipo: 'recurso', texto: `Só ${Math.round(disco.livreGb)} GB livres no disco.` })
    return lista
  }

  // ----- 2. operações -----

  async function operar(pecaId, acao, quem = 'local') {
    const p = pecas.find((x) => x.id === pecaId)
    const fn = executor[`${pecaId}:${acao}`]
    if (!p || !p.operacoes.includes(acao) || !fn) throw Object.assign(new Error('Operação não permitida.'), { status: 400 })
    const t0 = Date.now()
    let r
    try { r = await fn() } catch (e) { r = { ok: false, detalhe: e.message } }
    const registro = { quando: agora().toISOString(), quem, peca: pecaId, acao, ok: Boolean(r?.ok), detalhe: String(r?.detalhe ?? '').slice(0, 400), ms: Date.now() - t0 }
    db.prepare('INSERT INTO operacoes (quando, quem, peca, acao, ok, detalhe, ms) VALUES (?, ?, ?, ?, ?, ?, ?)').run(registro.quando, registro.quem, registro.peca, registro.acao, registro.ok ? 1 : 0, registro.detalhe, registro.ms)
    return registro
  }

  // ----- 4. fila e rotinas -----

  let rodando = null // { id, processo }
  let fechada = false // depois de fechar, nenhum retorno atrasado (processo, relógio) mexe no banco
  const estadoDaRotina = (id) => db.prepare('SELECT * FROM rotinas WHERE id = ?').get(id) ?? { id, ligada: 0, testada_em: null, ultimo_dia: null, ultimo_estado: null }
  const gravarRotina = (id, campos) => { const e = { ...estadoDaRotina(id), ...campos }; db.prepare('INSERT INTO rotinas (id, ligada, testada_em, ultimo_dia, ultimo_estado) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ligada = excluded.ligada, testada_em = excluded.testada_em, ultimo_dia = excluded.ultimo_dia, ultimo_estado = excluded.ultimo_estado').run(id, e.ligada ? 1 : 0, e.testada_em, e.ultimo_dia, e.ultimo_estado) }
  const painelDasRotinas = () => rotinas.map((r) => { const e = estadoDaRotina(r.id); return { id: r.id, titulo: r.titulo, oQueFaz: r.oQueFaz, hora: r.hora, diaDaSemana: r.diaDaSemana ?? null, precisaDaPlaca: Boolean(r.precisaDaPlaca), limiteMin: r.limiteMin, ligada: Boolean(e.ligada), testadaEm: e.testada_em, ultimoDia: e.ultimo_dia, ultimoEstado: e.ultimo_estado } })

  function enfileirar(rotinaId, quem, { teste = false } = {}) {
    const r = rotinas.find((x) => x.id === rotinaId)
    if (!r) throw Object.assign(new Error('Rotina não encontrada.'), { status: 404 })
    if (db.prepare("SELECT 1 FROM trabalhos WHERE rotina = ? AND estado IN ('fila', 'rodando')").get(rotinaId)) throw Object.assign(new Error('Esta rotina já está na fila.'), { status: 409 })
    const id = Number(db.prepare("INSERT INTO trabalhos (criado, rotina, titulo, quem, estado, teste) VALUES (?, ?, ?, ?, 'fila', ?)").run(agora().toISOString(), r.id, teste ? `Teste: ${r.titulo}` : r.titulo, quem, teste ? 1 : 0).lastInsertRowid)
    setImmediate(() => andarFila().catch(() => {}))
    return id
  }

  function ligarRotina(id, ligar) {
    const r = rotinas.find((x) => x.id === id)
    if (!r) throw Object.assign(new Error('Rotina não encontrada.'), { status: 404 })
    if (ligar && !estadoDaRotina(id).testada_em) throw Object.assign(new Error('Rode o teste desta rotina antes de ligar. Ela só liga depois de um teste que passou.'), { status: 409 })
    gravarRotina(id, { ligada: ligar ? 1 : 0 })
  }

  /** Dá para usar a placa agora? Devolve o motivo quando não dá. */
  async function placaOcupada() {
    const s = await amb.placaLivre?.()
    return s && !s.livre ? s.motivo : null
  }

  function terminar(id, estado, saida, motivo = null) {
    if (fechada) return
    const t = db.prepare('SELECT * FROM trabalhos WHERE id = ?').get(id)
    db.prepare('UPDATE trabalhos SET estado = ?, fim = ?, saida = ?, motivo = ? WHERE id = ?').run(estado, agora().toISOString(), String(saida ?? '').slice(-4000), motivo, id)
    if (t?.rotina) {
      // O teste que passa libera a rotina; a rodada do dia marca o dia como feito, passe ou não, para não repetir em laço.
      if (t.teste) { if (estado === 'pronto') gravarRotina(t.rotina, { testada_em: agora().toISOString() }) } else gravarRotina(t.rotina, { ultimo_dia: diaLocal(agora()), ultimo_estado: estado })
    }
    rodando = null
    setImmediate(() => andarFila().catch(() => {}))
  }

  async function andarFila() {
    if (rodando || fechada) return
    const t = db.prepare("SELECT * FROM trabalhos WHERE estado = 'fila' ORDER BY id LIMIT 1").get()
    if (!t) return
    const r = rotinas.find((x) => x.id === t.rotina)
    if (!r) return terminar(t.id, 'erro', '', 'a rotina não existe mais')
    if (r.precisaDaPlaca) {
      const motivo = await placaOcupada()
      if (motivo) {
        // Espera a placa por até 2 horas; depois disso a rodada de hoje é pulada.
        if (agora().getTime() - Date.parse(t.criado) > 120 * MINUTO) return terminar(t.id, 'pulado', '', `a placa não ficou livre: ${motivo}`)
        db.prepare('UPDATE trabalhos SET motivo = ? WHERE id = ?').run(`esperando a placa: ${motivo}`, t.id)
        return
      }
    }
    rodando = { id: t.id, processo: null }
    db.prepare("UPDATE trabalhos SET estado = 'rodando', inicio = ?, motivo = NULL WHERE id = ?").run(agora().toISOString(), t.id)
    const limiteMs = Math.min(r.limiteMin, orcamento().trabalhoMinutos) * MINUTO
    if (r.operacao) {
      const reg = await operar(r.operacao[0], r.operacao[1], `rotina:${r.id}`).catch((e) => ({ ok: false, detalhe: e.message }))
      return terminar(t.id, reg.ok ? 'pronto' : 'erro', reg.detalhe)
    }
    const [exe, args] = r.comando
    let saida = ''
    let estourou = false
    let p
    try { p = (amb.abrirProcesso ?? spawn)(exe, args, { cwd: r.pasta, windowsHide: true }) } catch (e) { return terminar(t.id, 'erro', e.message) }
    rodando.processo = p
    const relogio = setTimeout(() => { estourou = true; matarArvore(p) }, limiteMs)
    p.stdout?.on('data', (d) => { saida = (saida + d).slice(-8000) })
    p.stderr?.on('data', (d) => { saida = (saida + d).slice(-8000) })
    p.on('error', (e) => { clearTimeout(relogio); terminar(t.id, 'erro', e.message) })
    p.on('close', (codigo) => {
      clearTimeout(relogio)
      if (fechada || db.prepare('SELECT estado FROM trabalhos WHERE id = ?').get(t.id)?.estado !== 'rodando') return // fechada ou cancelado
      if (estourou) return terminar(t.id, 'erro', saida, `passou do tempo limite de ${Math.round(limiteMs / MINUTO)} min e foi encerrado`)
      terminar(t.id, codigo === 0 ? 'pronto' : 'erro', saida, codigo === 0 ? null : `terminou com código ${codigo}`)
    })
  }

  function matarArvore(p) {
    if (!p?.pid) return
    if (amb.matar) return amb.matar(p)
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(p.pid), '/T', '/F'], { windowsHide: true })
    else p.kill('SIGKILL')
  }

  function cancelar(id) {
    const t = db.prepare('SELECT * FROM trabalhos WHERE id = ?').get(id)
    if (!t || !['fila', 'rodando'].includes(t.estado)) throw Object.assign(new Error('Este trabalho não está na fila.'), { status: 409 })
    db.prepare("UPDATE trabalhos SET estado = 'cancelado', fim = ? WHERE id = ?").run(agora().toISOString(), id)
    if (rodando?.id === id) { matarArvore(rodando.processo); rodando = null; setImmediate(() => andarFila().catch(() => {})) }
  }

  /** A cada minuto: rotina ligada, na hora dela e ainda não rodada hoje, entra na fila. */
  function marcarRotinasDoDia() {
    const d = agora()
    const hoje = diaLocal(d)
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    for (const r of rotinas) {
      const e = estadoDaRotina(r.id)
      if (!e.ligada || e.ultimo_dia === hoje || hhmm < r.hora) continue
      if (r.diaDaSemana != null && d.getDay() !== r.diaDaSemana) continue
      try { enfileirar(r.id, `rotina:${r.id}`) } catch { /* já está na fila */ }
    }
  }

  // ----- painel inteiro -----

  async function painel() {
    // A fila e o uso do modelo são lidos na hora; saúde e gasto vêm da conferência de cada minuto.
    const [plataforma, estudio] = await Promise.all([amb.filaDaPlataforma?.().catch(() => null) ?? null, amb.filaDoEstudio?.() ?? null, lerUso()])
    const lista = painelDasPecas()
    const recursos = amb.recursos?.() ?? null
    return {
      conferidoEm: ultimaConferencia,
      resumo: { total: lista.length, ok: lista.filter((p) => p.estado === 'ok').length, falhas: lista.filter((p) => p.estado === 'falha').length, parados: lista.filter((p) => p.estado === 'parado').length },
      alarmes: alarmes(recursos),
      pecas: lista,
      recursos,
      filas: { plataforma, estudio, chat: amb.filaDoChat?.() ?? null, central: { rodando: db.prepare("SELECT COUNT(*) AS n FROM trabalhos WHERE estado = 'rodando'").get().n, esperando: db.prepare("SELECT COUNT(*) AS n FROM trabalhos WHERE estado = 'fila'").get().n } },
      gasto: { ...gastoAtual, orcamento: orcamento() },
      uso: usoAtual,
      rotinas: painelDasRotinas(),
      trabalhos: db.prepare('SELECT id, criado, rotina, titulo, quem, estado, motivo, inicio, fim, teste, saida FROM trabalhos ORDER BY id DESC LIMIT 15').all().map((t) => ({ ...t, teste: Boolean(t.teste), saida: (t.saida ?? '').split('\n').slice(-6).join('\n') })),
      operacoes: db.prepare('SELECT quando, quem, peca, acao, ok, detalhe, ms FROM operacoes ORDER BY id DESC LIMIT 15').all().map((o) => ({ ...o, ok: Boolean(o.ok) })),
      eventos: db.prepare('SELECT quando, peca, de, para, detalhe FROM eventos ORDER BY id DESC LIMIT 15').all(),
    }
  }

  // ----- rotas -----

  async function api(req, res, url, partes, { json, lerCorpo, quem = 'local' }) {
    const [a, b, c] = partes
    const metodo = req.method
    if (!a && metodo === 'GET') return json(res, 200, await painel())
    if (a === 'conferir' && metodo === 'POST') { await conferir(); return json(res, 200, await painel()) }
    if (a === 'operar' && metodo === 'POST') { const corpo = await lerCorpo(req); return json(res, 200, await operar(String(corpo.peca ?? ''), String(corpo.acao ?? ''), quem)) }
    if (a === 'orcamento' && metodo === 'PUT') {
      const corpo = await lerCorpo(req)
      const atual = orcamento()
      const novo = {
        pagoDiaUsd: numero(corpo.pagoDiaUsd, 0, 1000, atual.pagoDiaUsd), pagoMesUsd: numero(corpo.pagoMesUsd, 0, 10000, atual.pagoMesUsd),
        trabalhoMinutos: Math.round(numero(corpo.trabalhoMinutos, 1, 600, atual.trabalhoMinutos)),
        pedidoMinutos: Math.round(numero(corpo.pedidoMinutos, 0, 600, atual.pedidoMinutos)), tokensDiaAgentes: Math.round(numero(corpo.tokensDiaAgentes, 0, 1e9, atual.tokensDiaAgentes)),
      }
      gravarAjuste('orcamento', novo)
      // Entrega a quem aplica: o assistente (teto pago) e a plataforma (pedido e cota). A resposta diz quem aceitou.
      const entregar = async (fn, valor) => (fn ? await fn(valor).then((ok) => (ok ? 'aplicado' : 'sem-suporte')).catch(() => 'falhou') : 'sem-suporte')
      const aplicado = {
        assistente: await entregar(amb.gravarTetoPago, { dayUsd: novo.pagoDiaUsd, monthUsd: novo.pagoMesUsd }),
        plataforma: await entregar(amb.gravarLimitesDaPlataforma, { pedidoMinutos: novo.pedidoMinutos, tokensDiaAgentes: novo.tokensDiaAgentes }),
      }
      await Promise.all([lerGasto(), lerUso()])
      return json(res, 200, { orcamento: orcamento(), aplicado })
    }
    if (a === 'rotinas' && b && metodo === 'POST') {
      if (c === 'testar') return json(res, 201, { trabalho: enfileirar(b, quem, { teste: true }) })
      if (c === 'rodar') return json(res, 201, { trabalho: enfileirar(b, quem) })
      if (c === 'ligar' || c === 'desligar') { ligarRotina(b, c === 'ligar'); return json(res, 200, { rotinas: painelDasRotinas() }) }
    }
    if (a === 'trabalhos' && b && c === 'cancelar' && metodo === 'POST') { cancelar(Number(b)); return json(res, 200, { ok: true }) }
    return json(res, 404, { erro: 'Rota não encontrada.' })
  }

  let relogio = null
  function iniciar({ intervaloMs = 60_000, primeiraEmMs = 3000 } = {}) {
    // A primeira conferência espera o próprio chat abrir a porta, senão ele mesmo apareceria fora do ar.
    setTimeout(() => { if (!fechada) conferir().catch(() => {}) }, primeiraEmMs).unref?.()
    relogio = setInterval(() => { conferir().catch(() => {}); marcarRotinasDoDia(); andarFila().catch(() => {}) }, intervaloMs)
    relogio.unref?.()
  }
  const fechar = () => { if (fechada) return; fechada = true; clearInterval(relogio); if (rodando?.processo) matarArvore(rodando.processo); db.close() }

  return { api, painel, conferir, operar, enfileirar, ligarRotina, cancelar, marcarRotinasDoDia, andarFila, orcamento, iniciar, fechar, db }
}

/** Memória e disco deste PC; a placa vem de quem chama (o chat já sabe ler). */
export function recursosDoPc(disco = 'C:\\') {
  let d = null
  try { const s = fs.statfsSync(disco); d = { livreGb: (s.bavail * s.bsize) / 2 ** 30, totalGb: (s.blocks * s.bsize) / 2 ** 30 } } catch { d = null }
  return { memoria: { livreGb: os.freemem() / 2 ** 30, totalGb: os.totalmem() / 2 ** 30 }, disco: d }
}
