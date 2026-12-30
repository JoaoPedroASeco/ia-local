// Serviço da plataforma: um endereço fixo (porta 8080) na frente dos modelos locais.
//
// O serviço é dono dos processos llama-server (um por modelo, no padrão do llama-swap). O modo
// roteador do próprio llama.cpp ficou de fora: em dezembro de 2026 ele ainda tem defeitos abertos no
// Windows, não conta a RAM que um MoE ocupa e o "sono" dele deixa memória presa na placa.
//
// O que ele faz:
//   - sobe o modelo pedido na primeira chamada, numa porta interna, com uma chave sorteada a cada início
//     e os argumentos do plano/ajuste deste hardware; com o máximo de modelos atingido, espera os
//     pedidos do modelo atual terminarem e troca;
//   - confere a saúde a cada 5 s; processo que cai ou trava é derrubado e volta no próximo pedido,
//     com espera crescente se cair sem parar (1 s até 5 min);
//   - descarrega o modelo depois de um tempo sem uso (libera placa e RAM de verdade);
//   - modo jogo: com um jogo aberto, derruba os modelos e responde 503 com o motivo; quando o jogo
//     fecha, volta a atender;
//   - pausas com dono e prazo: o Estúdio e a prova dos agentes pedem a placa com uma chave e renovam o
//     pedido; se quem pediu cair, a pausa vence sozinha;
//   - cede a placa ao modelo do assistente pessoal (Ollama): quando ele entra na placa, a plataforma
//     termina os pedidos em andamento, tira o modelo dela e segura os pedidos novos até ele sair;
//   - ao iniciar, encerra os llama-server que uma execução anterior deixou para trás;
//   - segurança: só conexões deste PC, Host conhecido (barra DNS rebinding), nenhuma página de outro
//     site (cabeçalho Origin); com chaveArquivo no config, exige a chave;
//   - troca nome de modelo desconhecido pelo modelo padrão, para qualquer cliente funcionar;
//   - percebe hardware novo (impressão digital diferente) e refaz o plano.
//
// Rotas próprias (só deste PC):
//   GET  /vivo                    200 enquanto o serviço está de pé (para o servico.ps1)
//   GET  /_plataforma/estado      situação em JSON
//   POST /_plataforma/pausar      derruba os modelos até /retomar; ?motivo=&chave=&validade=<segundos>
//   POST /_plataforma/retomar     ?chave= (sem chave: a pausa feita à mão)
//   POST /_plataforma/carregar    ?modelo=<id>: carrega o modelo e só responde quando ele está pronto
//   POST /_plataforma/recarregar  refaz os argumentos (plano/ajuste) e derruba os modelos sem pedido em andamento
//   POST /_plataforma/descarregar
//
// Uso: node servico.mjs

import http from 'node:http'
import { spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { carregarConfig, carregarCatalogo, planejar } from './planejar.mjs'
import { configuracoes } from './presets.mjs'
import { detectar, impressaoDigital } from './hardware.mjs'
import { jogoAberto as jogoAbertoPadrao } from './jogos.mjs'

const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const ESPERAS = [1, 2, 5, 10, 30, 60, 120, 300]

// Argumentos do llama-server para um modelo, a partir da configuração escolhida (ajuste ou plano).
export function argumentosModelo({ modelo, config, moe, porta, chave, chaveArquivo, cfg }) {
  const a = ['-m', modelo.arquivo, '--host', '127.0.0.1', '--port', String(porta),
    '-c', String(config.ctx), '-ngl', String(config.ngl ?? 99), '-ub', String(config.ub), '-b', String(config.b ?? Math.max(config.ub, 2048)),
    '-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0', '--jinja', '--reasoning', modelo.raciocinio ?? 'off',
    '-np', String(config.np ?? cfg?.paralelo ?? 1), '--metrics', '--alias', modelo.id,
    ...(chaveArquivo ? ['--api-key-file', chaveArquivo] : ['--api-key', chave]), '--cors-origins', 'localhost', '--no-webui', '--fit', 'off', '--log-colors', 'off']
  if (moe && config.ncmoe !== undefined) a.push('--n-cpu-moe', String(config.ncmoe))
  if (config.moeCacheMib) a.push('--moe-cache-mib', String(config.moeCacheMib))
  // Fração das faltas do cache de especialistas calculada no processador (só vale com o cache ligado).
  if (config.moeCacheMib && config.moeCpuShare !== undefined) a.push('--moe-cache-cpu-share', String(config.moeCpuShare))
  for (const [k, v] of Object.entries(modelo.extra ?? {})) a.push(`--${k}`, String(v))
  for (const [k, v] of Object.entries(config.extra ?? {})) a.push(`--${k}`, String(v))
  return a
}

export function criarServico(op = {}) {
  const cfg = op.cfg ?? carregarConfig()
  const estadoDir = op.estadoDir ?? cfg.estado
  const porta = op.porta ?? cfg.porta
  const portaBase = op.portaInterna ?? cfg.portaRoteador
  const catalogo = op.catalogo ?? carregarCatalogo()
  const maxModelos = op.maxModelos ?? cfg.maxModelos ?? 1
  const dormirMs = (op.dormirSegundos ?? cfg.ocioso?.dormirSegundos ?? 1800) * 1000
  // Cliente de fundo (o assistente pessoal: rajadas curtas em horários agendados): se só
  // ele usou o modelo na última meia hora, o modelo sai mais cedo. O 35B carregado segura ~16 GB de RAM.
  const dormirLeveMs = (op.dormirLeveSegundos ?? cfg.ocioso?.dormirLeveSegundos ?? 300) * 1000
  const clientesLeves = new Set(op.clientesLeves ?? cfg.ocioso?.clientesLeves ?? ['assistente'])
  // Fora da cota diária: o chat (é você usando) e o assistente (uso pequeno; sem isto, uma rodada longa
  // de provas dos agentes poderia deixá-lo sem modelo).
  const clientesSemCota = new Set(op.clientesSemCota ?? cfg.limites?.clientesSemCota ?? ['chat', 'assistente'])
  const jogoAberto = op.jogoAberto ?? (() => jogoAbertoPadrao(cfg.jogos))
  const intervaloJogo = (op.intervaloJogoSegundos ?? cfg.jogos.intervaloSegundos) * 1000
  const esperaDepoisDoJogo = (op.esperaDepoisDoJogoSegundos ?? cfg.jogos.esperaDepoisSegundos ?? 60) * 1000
  const intervaloSaude = op.intervaloSaudeMs ?? 5000
  const esperaCarga = op.esperaCargaMs ?? 5 * 60_000
  // Ollama do assistente pessoal: quem divide a placa com a plataforma.
  const oll = { ...(cfg.ollama ?? {}), ...(op.ollama ?? {}) }
  const ollUrl = oll.politica === 'ceder' ? (oll.url ?? 'http://127.0.0.1:11434') : null
  const ollIntervalo = (oll.intervaloSegundos ?? 5) * 1000
  const ollQuieto = (oll.quietoSegundos ?? 45) * 1000
  const esperaMax = (op.esperaMaxSegundos ?? cfg.esperaMaxSegundos ?? 600) * 1000
  const guardarLogsDias = cfg.guardarLogsDias ?? 30
  const logsDir = path.join(estadoDir, 'logs')
  fs.mkdirSync(logsDir, { recursive: true })

  const chaveInterna = crypto.randomBytes(24).toString('hex')
  // Um arquivo de chave por porta: uma segunda instância (teste, medição) não confunde os processos da outra.
  const chaveInternaArquivo = path.join(estadoDir, `chave-interna-${porta}.txt`)
  const chavesClientes = lerChaves(cfg.seguranca?.chaveArquivo)
  const hostsAceitos = new Set([`127.0.0.1:${porta}`, `localhost:${porta}`, `[::1]:${porta}`])
  const origensAceitas = new Set([`http://127.0.0.1:${porta}`, `http://localhost:${porta}`])
  const nomes = new Map()
  for (const m of catalogo) { nomes.set(m.id, m.id); for (const a of m.apelidos ?? []) nomes.set(a, m.id) }

  const st = {
    fase: 'iniciando', // iniciando | pronto | pausado | parado
    desde: new Date().toISOString(),
    porta,
    pausa: null, // a pausa que derruba os modelos (jogo, Estúdio, prova, à mão)
    espera: null, // a pausa suave: termina o que está em andamento e segura os pedidos novos (Ollama)
    jogo: null,
    ollama: { modelos: [], assinatura: '', quietoDesde: 0, pediuSaida: false },
    pedidos: { total: 0, emAndamento: 0, esperando: 0, ultimo: null, recusados: 0 },
    hardware: null,
    configs: {}, // id -> { config, origem, moe }
    eventos: [],
  }
  const modelos = new Map() // id -> { proc, porta, fase: 'carregando'|'pronto', inicio, ultimoUso, emAndamento, falhasSaude, quedas: [], esperaAte }
  const historicoQuedas = new Map() // id -> [timestamps]
  const pausas = new Map() // chave -> { chave, motivo, desde, ate, suave }
  let fila = Promise.resolve() // troca de modelo, uma de cada vez
  let pararDeVez = false
  const timers = {} // um temporizador por ciclo (trocado a cada volta, para não acumular)
  let servidor = null

  // ---------- limites e uso ----------
  // Dois freios contra uso sem controle: nenhum pedido de geração passa de `pedidoMinutos`, e o que não é
  // o chat (agentes, provas, scripts) tem uma cota diária de tokens. O chat se identifica com o cabeçalho
  // x-cliente; sem ele o pedido conta como "agentes". É freio contra descuido, não barreira de segurança.
  // Zero desliga o limite. Os valores ficam em limites.json e o uso do dia em uso.json, na pasta de estado.
  const limitesArquivo = path.join(estadoDir, 'limites.json')
  const usoArquivo = path.join(estadoDir, 'uso.json')
  const minutoMs = op.minutoMs ?? 60_000 // os testes encurtam o minuto
  const lerJson = (arq) => { try { return JSON.parse(fs.readFileSync(arq, 'utf8')) } catch { return null } }
  const limitar = (v, min, max, padrao) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : padrao }
  const limitesDe = (o, base) => ({ pedidoMinutos: limitar(o?.pedidoMinutos, 0, 600, base.pedidoMinutos), tokensDiaAgentes: limitar(o?.tokensDiaAgentes, 0, 1e9, base.tokensDiaAgentes) })
  let limites = limitesDe(lerJson(limitesArquivo), limitesDe(cfg.limites, { pedidoMinutos: 30, tokensDiaAgentes: 10_000_000 }))
  const diaLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
  let uso = lerJson(usoArquivo)
  function usoDeHoje() { const d = diaLocal(); if (uso?.dia !== d || typeof uso.clientes !== 'object') uso = { dia: d, clientes: {} }; return uso }
  const contaDe = (cliente) => (usoDeHoje().clientes[cliente] ??= { pedidos: 0, lidos: 0, gerados: 0, segundos: 0, cortados: 0, recusados: 0 })
  const tokensDosAgentes = () => Object.entries(usoDeHoje().clientes).filter(([c]) => !clientesSemCota.has(c)).reduce((s, [, u]) => s + u.lidos + u.gerados, 0)
  let gravarUsoEm = null
  function gravarUso(ja = false) {
    const gravar = () => { gravarUsoEm = null; try { fs.writeFileSync(usoArquivo, JSON.stringify(uso)) } catch {} }
    if (ja) { clearTimeout(gravarUsoEm); if (uso) gravar(); return }
    if (!gravarUsoEm) { gravarUsoEm = setTimeout(gravar, 2000); gravarUsoEm.unref?.() }
  }
  /** Tokens que o llama-server informa no fim da resposta (timings do llama.cpp; usage no formato da OpenAI e da Anthropic). */
  function tokensDaCauda(s) {
    const ultimo = (re) => { let m; let v = null; while ((m = re.exec(s))) v = Number(m[1]); return v }
    return {
      lidos: ultimo(/"prompt_n":\s*(\d+)/g) ?? ultimo(/"prompt_tokens":\s*(\d+)/g) ?? ultimo(/"input_tokens":\s*(\d+)/g) ?? 0,
      gerados: ultimo(/"predicted_n":\s*(\d+)/g) ?? ultimo(/"completion_tokens":\s*(\d+)/g) ?? ultimo(/"output_tokens":\s*(\d+)/g) ?? 0,
    }
  }

  function evento(tipo, detalhe = {}) {
    const e = { quando: new Date().toISOString(), tipo, ...detalhe }
    st.eventos.push(e)
    if (st.eventos.length > 200) st.eventos.shift()
    try { fs.appendFileSync(path.join(logsDir, `plataforma-${e.quando.slice(0, 10)}.jsonl`), JSON.stringify(e) + '\n') } catch {}
    op.aoEvento?.(e)
  }

  // ---------- configuração por modelo ----------

  function prepararConfigs() {
    if (op.prepararConfigs) { st.configs = op.prepararConfigs(); return }
    const perfil = detectar({ llamaDir: cfg.llamaDir })
    const impressao = impressaoDigital(perfil)
    const anterior = lerArquivo(path.join(estadoDir, 'ultima-impressao.txt'))
    st.hardware = { impressao, cpu: perfil.cpu.nome, ram: `${Math.round(perfil.ram.totalMiB / 1024)} GiB`, placas: perfil.placas.map((g) => `${g.nome} ${g.vramMiB} MiB`) }
    if (anterior && anterior !== impressao) evento('hardware-mudou', { de: anterior, para: impressao })
    const planoArquivo = path.join(estadoDir, 'planos', `${impressao}.json`)
    let plano
    try { plano = JSON.parse(fs.readFileSync(planoArquivo, 'utf8')) } catch {
      evento('planejando', { impressao })
      plano = planejar({ cfg, perfil })
      fs.mkdirSync(path.dirname(planoArquivo), { recursive: true })
      fs.writeFileSync(planoArquivo, JSON.stringify(plano, null, 2))
    }
    fs.writeFileSync(path.join(estadoDir, 'ultima-impressao.txt'), impressao)
    st.configs = Object.fromEntries(configuracoes({ plano, catalogo }).map((e) => [e.modelo.id, { config: e.config, origem: e.origem, moe: e.plano.moe }]))
  }

  // ---------- processos ----------

  function comando(modelo, portaInterna) {
    if (op.comandoModelo) return op.comandoModelo({ modelo, porta: portaInterna, chave: chaveInterna })
    const c = st.configs[modelo.id]
    // A chave interna vai num arquivo do usuário, e não na linha de comando (que outros programas leem).
    const chaveArquivo = chaveInternaArquivo
    fs.writeFileSync(chaveArquivo, chaveInterna + '\n', { mode: 0o600 })
    return [path.join(cfg.llamaDir, 'llama-server.exe'), argumentosModelo({ modelo, config: c.config, moe: c.moe, porta: portaInterna, chaveArquivo, cfg })]
  }

  function portaLivreInterna() {
    const usadas = new Set([...modelos.values()].map((m) => m.porta))
    for (let p = portaBase; p < portaBase + 50; p++) if (!usadas.has(p)) return p
    throw new Error('sem porta interna livre')
  }

  function iniciarProcesso(id) {
    const modelo = catalogo.find((m) => m.id === id)
    const p = portaLivreInterna()
    const [exe, args] = comando(modelo, p)
    const log = fs.openSync(path.join(logsDir, `${id}-${new Date().toISOString().slice(0, 10)}.log`), 'a')
    const proc = spawn(exe, args, { stdio: ['ignore', log, log], windowsHide: true })
    fs.closeSync(log)
    const m = { id, proc, porta: p, fase: 'carregando', inicio: Date.now(), ultimoUso: Date.now(), ultimoUsoForte: 0, emAndamento: 0, falhasSaude: 0 }
    modelos.set(id, m)
    evento('modelo-subindo', { id, pid: proc.pid, porta: p })
    proc.on('exit', (codigo, sinal) => {
      if (modelos.get(id) === m) modelos.delete(id)
      if (m.derrubado || pararDeVez) return
      const lista = (historicoQuedas.get(id) ?? []).filter((t) => Date.now() - t < 10 * 60_000)
      lista.push(Date.now())
      historicoQuedas.set(id, lista)
      evento('modelo-caiu', { id, codigo, sinal, fase: m.fase, quedasEm10min: lista.length })
    })
    proc.on('error', (e) => evento('modelo-erro', { id, erro: e.message }))
    return m
  }

  function derrubar(id, motivo) {
    const m = modelos.get(id)
    if (!m) return
    m.derrubado = true
    modelos.delete(id)
    matarArvore(m.proc.pid)
    evento('modelo-descarregado', { id, motivo })
  }
  function derrubarTodos(motivo) { for (const id of [...modelos.keys()]) derrubar(id, motivo) }

  async function saudavel(m) {
    try { return (await fetch(`http://127.0.0.1:${m.porta}/health`, { signal: AbortSignal.timeout(3000) })).ok } catch { return false }
  }

  // Espera crescente para quem caiu várias vezes em 10 min (protege contra laço de quedas).
  function esperaPorQuedas(id) {
    const lista = (historicoQuedas.get(id) ?? []).filter((t) => Date.now() - t < 10 * 60_000)
    if (!lista.length) return 0
    const espera = ESPERAS[Math.min(lista.length - 1, ESPERAS.length - 1)] * 1000
    return Math.max(0, lista[lista.length - 1] + espera - Date.now())
  }

  // Garante o modelo pronto. Trocas são feitas uma de cada vez (fila).
  function garantir(id) {
    const atual = modelos.get(id)
    if (atual?.fase === 'pronto') return Promise.resolve(atual)
    const tarefa = fila.then(() => carregar(id))
    fila = tarefa.catch(() => {})
    return tarefa
  }
  async function carregar(id) {
    // Até três voltas: se o modelo do assistente entrar na placa no meio da carga, a plataforma cede,
    // espera ele sair e carrega de novo, em vez de devolver erro a quem pediu.
    for (let volta = 0; volta < 3; volta++) {
      if (st.pausa) throw new ErroServico(503, `Modelo pausado: ${st.pausa.motivo}.`)
      let m = modelos.get(id)
      if (!m) {
        const espera = esperaPorQuedas(id)
        if (espera > 0) {
          evento('esperando-depois-de-quedas', { id, segundos: Math.round(espera / 1000) })
          await dormir(espera)
        }
        // Abre espaço: espera os pedidos dos outros modelos terminarem e derruba o mais antigo.
        while (modelos.size >= maxModelos) {
          const outro = [...modelos.values()].sort((a, b) => a.ultimoUso - b.ultimoUso)[0]
          for (let i = 0; i < 1200 && outro.emAndamento > 0 && !st.pausa; i++) await dormir(500)
          derrubar(outro.id, `troca para ${id}`)
        }
        if (st.pausa) throw new ErroServico(503, `Modelo pausado: ${st.pausa.motivo}.`)
        // Antes de ocupar a placa, olha de novo se o modelo do assistente entrou nela.
        await olharOllama(true)
        await passarPelaEspera()
        if (st.pausa) throw new ErroServico(503, `Modelo pausado: ${st.pausa.motivo}.`)
        m = modelos.get(id) ?? iniciarProcesso(id)
      }
      const fim = Date.now() + esperaCarga
      let cedeu = false
      while (Date.now() < fim) {
        if (modelos.get(id) !== m) {
          if (st.pausa) throw new ErroServico(503, `Modelo pausado: ${st.pausa.motivo}.`)
          if (st.espera) { cedeu = true; break }
          throw new ErroServico(503, `O modelo ${id} caiu ao carregar (veja logs/${id}-*.log).`)
        }
        if (await saudavel(m)) {
          m.fase = 'pronto'
          evento('modelo-pronto', { id, segundos: Math.round((Date.now() - m.inicio) / 1000) })
          return m
        }
        await dormir(300)
      }
      if (cedeu) { await passarPelaEspera(); continue }
      derrubar(id, 'não carregou a tempo')
      throw new ErroServico(503, `O modelo ${id} não carregou em ${Math.round(esperaCarga / 1000)} s.`)
    }
    throw new ErroServico(503, `Não consegui carregar o modelo ${id}: a placa foi cedida três vezes seguidas.`)
  }

  async function cicloSaude() {
    if (pararDeVez) return
    gravarSituacao()
    for (const m of [...modelos.values()]) {
      if (m.fase !== 'pronto') continue
      if (await saudavel(m)) { m.falhasSaude = 0; continue }
      m.falhasSaude += 1
      if (m.falhasSaude >= 3) {
        evento('modelo-sem-resposta', { id: m.id })
        const lista = (historicoQuedas.get(m.id) ?? []); lista.push(Date.now()); historicoQuedas.set(m.id, lista)
        derrubar(m.id, 'sem resposta')
      }
    }
    // Descarrega o que ficou ocioso.
    for (const m of [...modelos.values()]) {
      if (m.fase !== 'pronto' || m.emAndamento > 0) continue
      const parado = Date.now() - m.ultimoUso
      const soLeves = Date.now() - m.ultimoUsoForte > dormirMs
      if (parado > dormirMs) derrubar(m.id, `ocioso por ${Math.round(dormirMs / 60_000)} min`)
      else if (soLeves && parado > dormirLeveMs) derrubar(m.id, `ocioso por ${Math.round(dormirLeveMs / 60_000)} min, usado só por ${[...clientesLeves].join(', ')}`)
    }
    // Pausa com prazo que ninguém renovou: quem pediu caiu.
    for (const p of [...pausas.values()]) {
      if (p.ate && Date.now() > p.ate) { evento('pausa-venceu', { chave: p.chave, motivo: p.motivo }); retomar('o prazo venceu', p.chave) }
    }
    // Pausa suave: os pedidos em andamento terminaram, o modelo sai da placa.
    if (st.espera && st.pedidos.emAndamento === 0 && modelos.size) derrubarTodos(`cedendo a placa: ${st.espera.motivo}`)
    if (!pararDeVez) timers.saude = setTimeout(cicloSaude, intervaloSaude)
  }

  // Situação em disco, para o instalar-servico.ps1 (-Situacao, -Remover) e para quem quiser olhar.
  function gravarSituacao() {
    try {
      fs.writeFileSync(path.join(estadoDir, 'servico.json'), JSON.stringify({
        pid: process.pid, atualizadoEm: new Date().toISOString(), porta, fase: st.fase, pausa: st.pausa?.motivo ?? null,
        modelos: [...modelos.values()].map((m) => ({ id: m.id, fase: m.fase, pid: m.proc.pid })), pedidos: st.pedidos,
      }))
    } catch {}
  }

  // ---------- pausa e modo jogo ----------

  // Cada pausa tem uma chave (quem pediu). O serviço volta quando todas saem.
  //   dura (padrão): derruba os modelos na hora e responde 503 com o motivo;
  //   suave: deixa terminar o que está em andamento, tira o modelo e segura os pedidos novos.
  // validadeSegundos: a pausa vence se quem pediu não renovar (chamando pausar de novo com a mesma chave).
  function pausar(motivo, { chave = 'manual', validadeSegundos = null, suave = false } = {}) {
    const ate = validadeSegundos ? Date.now() + validadeSegundos * 1000 : null
    const atual = pausas.get(chave)
    if (atual) {
      atual.ate = ate
      if (atual.motivo !== motivo) { atual.motivo = motivo; refletirPausas() }
      return
    }
    pausas.set(chave, { chave, motivo, desde: new Date().toISOString(), ate, suave })
    refletirPausas()
    evento('pausado', { chave, motivo, ...(suave ? { suave: true } : {}) })
    if (!suave) derrubarTodos(motivo)
  }
  function retomar(origem, chave = 'manual') {
    const p = pausas.get(chave)
    if (!p) return false
    pausas.delete(chave)
    evento('retomado', { chave, de: p.motivo, origem })
    refletirPausas()
    if (!pausas.size && (op.aquecer ?? cfg.aquecer)) garantir(cfg.modeloPadrao).catch(() => {})
    return true
  }
  function refletirPausas() {
    const todas = [...pausas.values()]
    const dura = todas.find((p) => !p.suave) ?? null
    const suave = todas.find((p) => p.suave) ?? null
    st.pausa = dura ? { motivo: dura.motivo, desde: dura.desde, chave: dura.chave } : null
    st.espera = suave ? { motivo: suave.motivo, desde: suave.desde, chave: suave.chave } : null
    if (st.fase !== 'parado' && st.fase !== 'iniciando') st.fase = dura ? 'pausado' : 'pronto'
  }

  // Pedido novo com pausa suave: espera ela sair (ou vira 503 se demorar demais ou entrar uma pausa dura).
  async function passarPelaEspera() {
    if (!st.espera) return
    st.pedidos.esperando += 1
    try {
      const fim = Date.now() + esperaMax
      while (st.espera) {
        if (st.pausa) throw new ErroServico(503, `Modelo pausado: ${st.pausa.motivo}.`)
        if (pararDeVez) throw new ErroServico(503, 'O serviço está parando.')
        if (Date.now() > fim) throw new ErroServico(503, `Esperei ${Math.round(esperaMax / 60_000)} min: ${st.espera.motivo}.`)
        await dormir(Math.min(500, intervaloSaude))
      }
    } finally { st.pedidos.esperando -= 1 }
  }

  // ---------- Ollama do assistente pessoal ----------

  // Duas cargas na placa ao mesmo tempo é o pior caso medido aqui (leitura 72% mais lenta, Windows
  // paginando). A plataforma cede: termina o que está fazendo, sai da placa e espera o Ollama sair.
  // Com pedido nosso esperando e o Ollama quieto há um tempo, pede a ele que solte o modelo quando
  // terminar (keep_alive 0), em vez de esperar os minutos que ele ficaria carregado à toa.
  async function olharOllama(queroAPlaca = false) {
    if (!ollUrl) return
    let lista = []
    try {
      const r = await fetch(`${ollUrl}/api/ps`, { signal: AbortSignal.timeout(1500) })
      if (r.ok) lista = ((await r.json()).models ?? []).filter((m) => (m.size_vram ?? 0) > 0)
    } catch {} // Ollama fechado: ninguém na placa
    if (!lista.length) {
      if (st.ollama.assinatura || pausas.has('ollama')) {
        st.ollama = { modelos: [], assinatura: '', quietoDesde: 0, pediuSaida: false }
        retomar('o modelo do assistente saiu da placa', 'ollama')
      }
      return
    }
    const nomesOll = lista.map((m) => m.name).join(', ')
    const assinatura = lista.map((m) => `${m.name}|${m.expires_at ?? ''}`).sort().join(';')
    if (assinatura !== st.ollama.assinatura) st.ollama = { ...st.ollama, assinatura, quietoDesde: Date.now(), pediuSaida: false }
    st.ollama.modelos = lista.map((m) => ({ nome: m.name, vramMiB: Math.round((m.size_vram ?? 0) / 1048576) }))
    // Sem nada nosso na placa e sem pedido esperando, não há disputa: nada a fazer.
    if (queroAPlaca || modelos.size || st.pedidos.esperando || st.pedidos.emAndamento || pausas.has('ollama')) {
      pausar(`o modelo do assistente pessoal está na placa (${nomesOll})`, { chave: 'ollama', suave: true })
    }
    if (st.pedidos.esperando > 0 && !st.ollama.pediuSaida && Date.now() - st.ollama.quietoDesde >= ollQuieto) {
      st.ollama.pediuSaida = true
      evento('ollama-pedido-de-saida', { modelos: nomesOll })
      for (const m of lista) {
        fetch(`${ollUrl}/api/generate`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: m.name, keep_alive: 0 }), signal: AbortSignal.timeout(10_000) }).catch(() => {})
      }
    }
  }
  async function cicloOllama() {
    if (pararDeVez || !ollUrl) return
    try { await olharOllama() } catch (e) { evento('erro-ollama', { erro: e.message }) }
    if (!pararDeVez) timers.ollama = setTimeout(cicloOllama, ollIntervalo)
  }

  async function cicloJogo() {
    if (pararDeVez) return
    try {
      const jogo = await jogoAberto()
      if (jogo) { st.semJogoDesde = null; if (!st.jogo) { st.jogo = jogo; pausar(`jogo aberto (${jogo})`, { chave: 'jogo' }) } }
      else if (st.jogo) {
        st.semJogoDesde ??= Date.now()
        if (Date.now() - st.semJogoDesde >= esperaDepoisDoJogo) {
          st.jogo = null
          st.semJogoDesde = null
          retomar('o jogo fechou', 'jogo')
        }
      }
    } catch (e) { evento('erro-jogo', { erro: e.message }) }
    if (!pararDeVez) timers.jogo = setTimeout(cicloJogo, intervaloJogo)
  }

  // ---------- portaria ----------

  function responder(res, status, corpo, extra = {}) {
    const txt = JSON.stringify(corpo)
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(txt), ...extra })
    res.end(txt)
  }
  function erroApi(res, status, mensagem, extra) {
    st.pedidos.recusados += 1
    responder(res, status, { error: { message: mensagem, type: status === 503 ? 'unavailable' : status === 429 ? 'rate_limit_error' : 'invalid_request_error', code: status } }, status === 503 ? { 'retry-after': '60', ...extra } : extra)
  }

  function autorizado(req) {
    if (!chavesClientes.length) return true
    const h = (req.headers.authorization?.replace(/^Bearer\s+/i, '') ?? req.headers['x-api-key'] ?? '').trim()
    return chavesClientes.some((k) => k.length === h.length && crypto.timingSafeEqual(Buffer.from(k), Buffer.from(h)))
  }

  async function lerCorpo(req, limite = 64 << 20) {
    const partes = []
    let n = 0
    for await (const c of req) { n += c.length; if (n > limite) throw new ErroServico(413, 'corpo grande demais'); partes.push(c) }
    return Buffer.concat(partes)
  }

  function listaModelos() {
    return { object: 'list', data: catalogo.map((m) => ({ id: m.id, object: 'model', owned_by: 'local', estado: modelos.get(m.id)?.fase ?? 'descarregado', apelidos: m.apelidos ?? [] })) }
  }

  async function encaminhar(req, res, url) {
    let corpo = null
    let id = null
    if (req.method === 'POST' && /json/i.test(req.headers['content-type'] ?? '')) {
      const bruto = await lerCorpo(req)
      try {
        const j = JSON.parse(bruto.toString('utf8'))
        id = nomes.get(j.model) ?? cfg.modeloPadrao
        if (j.model !== undefined || /\/(chat\/)?completions|\/messages|\/responses/.test(url.pathname)) j.model = id
        corpo = Buffer.from(JSON.stringify(j))
      } catch { corpo = bruto }
    } else if (req.method === 'POST' || req.method === 'PUT') {
      corpo = await lerCorpo(req)
    }
    // Rotas sem modelo no corpo (/metrics, /props, /slots, tokenize...) vão para o modelo carregado, ou o padrão.
    id ??= [...modelos.values()].sort((a, b) => b.ultimoUso - a.ultimoUso)[0]?.id ?? cfg.modeloPadrao
    // Só pedido de geração conta no uso e nos limites; /props, /tokenize, /metrics e afins passam direto.
    const gera = req.method === 'POST' && /\/(chat\/)?completions?$|\/messages$|\/responses$|\/infill$/.test(url.pathname)
    const cliente = /^[a-z0-9-]{1,24}$/.test(req.headers['x-cliente'] ?? '') ? req.headers['x-cliente'] : 'agentes'
    if (gera && !clientesSemCota.has(cliente) && limites.tokensDiaAgentes > 0 && tokensDosAgentes() >= limites.tokensDiaAgentes) {
      contaDe(cliente).recusados += 1
      gravarUso()
      return erroApi(res, 429, `A cota de hoje dos agentes acabou (${tokensDosAgentes().toLocaleString('pt-BR')} de ${limites.tokensDiaAgentes.toLocaleString('pt-BR')} tokens). Ela volta à meia-noite; o limite se muda na Central do chat.`)
    }
    await passarPelaEspera()
    const m = await garantir(id)
    const cabecalhos = { ...req.headers, host: `127.0.0.1:${m.porta}`, authorization: `Bearer ${chaveInterna}` }
    delete cabecalhos['x-api-key']; delete cabecalhos.origin; delete cabecalhos.referer
    if (corpo) cabecalhos['content-length'] = String(corpo.length)
    else delete cabecalhos['content-length']
    st.pedidos.total += 1
    st.pedidos.emAndamento += 1
    st.pedidos.ultimo = new Date().toISOString()
    m.emAndamento += 1
    m.ultimoUso = Date.now()
    const forte = !clientesLeves.has(cliente)
    if (forte) m.ultimoUsoForte = Date.now()
    let terminou = false
    const t0 = Date.now()
    const conta = gera ? contaDe(cliente) : null
    if (conta) conta.pedidos += 1
    let cauda = ''
    let relogio = null
    const fim = () => {
      if (terminou) return
      terminou = true
      clearTimeout(relogio)
      st.pedidos.emAndamento -= 1; m.emAndamento -= 1; m.ultimoUso = Date.now()
      if (forte) m.ultimoUsoForte = Date.now()
      if (conta) {
        // Pedido cortado ou abandonado não traz o fim da resposta: conta o tempo, não os tokens.
        const t = tokensDaCauda(cauda)
        conta.lidos += t.lidos; conta.gerados += t.gerados; conta.segundos = Math.round((conta.segundos + (Date.now() - t0) / 1000) * 10) / 10
        gravarUso()
      }
    }
    await new Promise((resolve) => {
      const up = http.request({ host: '127.0.0.1', port: m.porta, method: req.method, path: req.url, headers: cabecalhos }, (r) => {
        res.writeHead(r.statusCode, r.headers)
        if (conta) r.on('data', (c) => { cauda = (cauda + c.toString('latin1')).slice(-4096) })
        r.pipe(res)
        r.on('end', () => { fim(); resolve() })
        r.on('error', () => { fim(); resolve() })
      })
      up.on('error', (e) => {
        fim()
        if (!res.headersSent) erroApi(res, 502, `Falha ao falar com o modelo ${id}: ${e.message}`)
        else res.destroy()
        resolve()
      })
      // Cliente desistiu: corta o pedido no llama-server, para ele parar de gerar.
      res.on('close', () => { if (!res.writableFinished) up.destroy(); fim(); resolve() })
      // Pedido que passa do tempo máximo é encerrado aqui e no llama-server, que para de gerar.
      if (gera && limites.pedidoMinutos > 0) {
        relogio = setTimeout(() => {
          conta.cortados += 1
          evento('pedido-cortado', { cliente, modelo: id, minutos: limites.pedidoMinutos })
          if (!res.headersSent) erroApi(res, 504, `O pedido passou de ${limites.pedidoMinutos} min e foi encerrado pela plataforma. O limite se muda na Central do chat.`)
          else res.end()
          up.destroy()
        }, limites.pedidoMinutos * minutoMs)
      }
      up.end(corpo ?? undefined)
    })
  }

  async function rotaPropria(req, res, url) {
    const acao = url.pathname.replace('/_plataforma/', '')
    if (acao === 'estado' && req.method === 'GET') {
      return responder(res, 200, {
        ...st,
        pausas: [...pausas.values()].map((p) => ({ chave: p.chave, motivo: p.motivo, desde: p.desde, suave: p.suave, venceEm: p.ate ? Math.max(0, Math.round((p.ate - Date.now()) / 1000)) : null })),
        catalogo: catalogo.map((m) => ({ id: m.id, nome: m.nome ?? m.id, papeis: m.papeis ?? [], apelidos: m.apelidos ?? [], ctx: st.configs[m.id]?.config?.ctx ?? null, padrao: m.id === cfg.modeloPadrao })),
        modelos: [...modelos.values()].map((m) => ({ id: m.id, fase: m.fase, pid: m.proc.pid, porta: m.porta, desde: new Date(m.inicio).toISOString(), emAndamento: m.emAndamento, ociosoSegundos: Math.round((Date.now() - m.ultimoUso) / 1000) })),
        eventos: st.eventos.slice(-30),
        limites,
        uso: { ...usoDeHoje(), tokensDosAgentes: tokensDosAgentes() },
      })
    }
    if (req.method !== 'POST') return erroApi(res, 405, 'use POST')
    if (acao === 'limites') {
      let pedido
      try { pedido = JSON.parse((await lerCorpo(req, 4096)).toString('utf8') || '{}') } catch { return erroApi(res, 400, 'corpo inválido') }
      for (const [campo, max] of [['pedidoMinutos', 600], ['tokensDiaAgentes', 1e9]]) {
        if (campo in pedido && !(typeof pedido[campo] === 'number' && Number.isFinite(pedido[campo]) && pedido[campo] >= 0 && pedido[campo] <= max)) return erroApi(res, 400, `${campo} precisa ser um número entre 0 e ${max}`)
      }
      limites = limitesDe(pedido, limites)
      try { fs.writeFileSync(limitesArquivo, JSON.stringify(limites, null, 2)) } catch (e) { return erroApi(res, 500, `Não consegui gravar os limites: ${e.message}`) }
      evento('limites', limites)
      return responder(res, 200, { ok: true, limites })
    }
    if (acao === 'pausar') {
      const chave = (url.searchParams.get('chave') || 'manual').slice(0, 40)
      if (chave === 'jogo' || chave === 'ollama') return erroApi(res, 400, 'essa chave é do próprio serviço')
      const validade = Number(url.searchParams.get('validade')) || null
      pausar(url.searchParams.get('motivo') || 'pausado à mão', { chave, validadeSegundos: validade ? Math.min(Math.max(validade, 5), 6 * 3600) : null })
      return responder(res, 200, { ok: true, fase: st.fase })
    }
    if (acao === 'retomar') {
      const chave = (url.searchParams.get('chave') || 'manual').slice(0, 40)
      if (chave === 'jogo' || chave === 'ollama') return erroApi(res, 400, 'essa chave é do próprio serviço')
      // À mão, com jogo aberto, não adianta: avisa em vez de dizer que voltou.
      if (chave === 'manual' && st.jogo) return erroApi(res, 409, `Há um jogo aberto (${st.jogo}).`)
      retomar('pedido', chave); return responder(res, 200, { ok: true, fase: st.fase, pausa: st.pausa?.motivo ?? null })
    }
    if (acao === 'carregar') {
      const pedido = url.searchParams.get('modelo')
      const id = pedido ? nomes.get(pedido) : cfg.modeloPadrao
      if (!id) return erroApi(res, 404, `Não conheço o modelo ${pedido}.`)
      const t0 = Date.now()
      await passarPelaEspera()
      const carregado = await garantir(id)
      // Quem pede a carga antes (chat, bancada) vai usar o modelo: conta como uso, não só a rajada do assistente.
      carregado.ultimoUsoForte = Date.now()
      return responder(res, 200, { ok: true, modelo: id, segundos: Math.round((Date.now() - t0) / 100) / 10 })
    }
    if (acao === 'descarregar') { await esperarOcioso(); derrubarTodos('pedido'); return responder(res, 200, { ok: true }) }
    if (acao === 'recarregar') {
      try { prepararConfigs() } catch (e) { return erroApi(res, 500, `Não consegui refazer a configuração: ${e.message}`) }
      await esperarOcioso()
      derrubarTodos('recarregar')
      return responder(res, 200, { ok: true, configs: st.configs })
    }
    return erroApi(res, 404, 'rota desconhecida')
  }
  async function esperarOcioso() { for (let i = 0; i < 1200 && st.pedidos.emAndamento > 0; i++) await dormir(500) }

  async function atender(req, res) {
    try {
      const remoto = req.socket.remoteAddress
      if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoto)) return erroApi(res, 403, 'só aceito conexões deste PC')
      if (!hostsAceitos.has(req.headers.host ?? '')) return erroApi(res, 403, 'host não aceito')
      const origem = req.headers.origin
      if (origem && !origensAceitas.has(origem)) return erroApi(res, 403, 'pedido de página da web recusado')
      const url = new URL(req.url, `http://127.0.0.1:${porta}`)
      if (url.pathname === '/vivo') return responder(res, 200, { ok: true, fase: st.fase })
      if (url.pathname === '/health' || url.pathname === '/healthz') {
        const ok = !st.pausa && st.fase !== 'parado'
        return responder(res, ok ? 200 : 503, { status: ok ? 'ok' : st.fase, pausa: st.pausa?.motivo ?? null, espera: st.espera?.motivo ?? null, modelos: [...modelos.values()].map((m) => `${m.id}:${m.fase}`) })
      }
      if (!autorizado(req)) return erroApi(res, 401, 'chave inválida')
      if (url.pathname.startsWith('/_plataforma/')) return await rotaPropria(req, res, url)
      // /slots mostra e apaga o que outras conversas deixaram no servidor: não passa pela portaria.
      if (url.pathname === '/slots' || url.pathname.startsWith('/slots/')) return erroApi(res, 403, 'rota desligada na plataforma')
      if (req.method === 'GET' && (url.pathname === '/v1/models' || url.pathname === '/models')) return responder(res, 200, listaModelos())
      if (st.pausa) return erroApi(res, 503, `Modelo pausado: ${st.pausa.motivo}.`)
      await encaminhar(req, res, url)
    } catch (e) {
      if (!(e instanceof ErroServico)) evento('erro-portaria', { erro: e.message })
      if (!res.headersSent) erroApi(res, e.status ?? 500, e.message)
      else res.destroy()
    }
  }

  // ---------- ciclo de vida ----------

  async function iniciar() {
    evento('iniciando', { porta })
    servidor = http.createServer(atender)
    servidor.requestTimeout = 0
    servidor.headersTimeout = 60_000
    await new Promise((resolve, reject) => { servidor.once('error', reject); servidor.listen(porta, '127.0.0.1', resolve) })
    prepararConfigs()
    const orfaos = (op.limparOrfaos ?? limparOrfaos)(chaveInternaArquivo)
    if (orfaos.length) evento('orfaos-encerrados', { pids: orfaos })
    apagarLogsAntigos()
    st.fase = 'pronto'
    const jogo = await jogoAberto()
    if (jogo) { st.jogo = jogo; pausar(`jogo aberto (${jogo})`, { chave: 'jogo' }) }
    else {
      evento('pronto', { configs: Object.fromEntries(Object.entries(st.configs).map(([k, v]) => [k, v.origem])) })
      if (op.aquecer ?? cfg.aquecer) garantir(cfg.modeloPadrao).catch(() => {})
    }
    timers.saude = setTimeout(cicloSaude, intervaloSaude)
    timers.jogo = setTimeout(cicloJogo, intervaloJogo)
    if (ollUrl) timers.ollama = setTimeout(cicloOllama, 0)
    timers.logs = setInterval(apagarLogsAntigos, 24 * 3600_000)
    timers.logs.unref?.()
    // Ciclo de melhoria diário (config.json, ciclo.automatico): um processo à parte, que pede a placa ao serviço.
    timers.ciclo = setInterval(() => {
      const hoje = new Date().toISOString().slice(0, 10)
      if (!deveRodarCiclo(cfg.ciclo, new Date(), st.cicloEm)) return
      st.cicloEm = hoje
      const log = fs.openSync(path.join(logsDir, `ciclo-${hoje}.log`), 'a')
      const p = spawn(process.execPath, [fileURLToPath(new URL('./ciclo.mjs', import.meta.url))], { stdio: ['ignore', log, log], windowsHide: true, detached: true })
      fs.closeSync(log)
      p.unref()
      evento('ciclo-iniciado', { pid: p.pid })
    }, 10 * 60_000)
    timers.ciclo.unref?.()
    return st
  }

  // Registros de mais de um mês saem (um arquivo por dia e por modelo, para sempre, enche o disco).
  function apagarLogsAntigos() {
    try {
      const corte = Date.now() - guardarLogsDias * 24 * 3600_000
      for (const nome of fs.readdirSync(logsDir)) {
        const arq = path.join(logsDir, nome)
        if (/\.(log|jsonl)$/.test(nome) && fs.statSync(arq).mtimeMs < corte) fs.rmSync(arq, { force: true })
      }
    } catch {}
  }

  async function parar() {
    pararDeVez = true
    for (const t of Object.values(timers)) { clearTimeout(t); clearInterval(t) }
    derrubarTodos('serviço parando')
    gravarUso(true)
    st.fase = 'parado'
    try { fs.unlinkSync(chaveInternaArquivo) } catch {}
    evento('parado')
    gravarSituacao()
    if (servidor) await new Promise((r) => { servidor.close(() => r()); servidor.closeAllConnections?.() })
  }

  return { iniciar, parar, estado: () => st, modelos: () => modelos, pausar, retomar, pausas: () => pausas, limites: () => limites, uso: () => usoDeHoje() }
}

/** O ciclo diário roda uma vez por dia, na hora do config, e só se estiver ligado. */
export function deveRodarCiclo(ciclo, agora, ultimoDia) {
  if (!ciclo?.automatico) return false
  if (agora.getHours() !== (ciclo.hora ?? 3)) return false
  return ultimoDia !== agora.toISOString().slice(0, 10)
}

class ErroServico extends Error { constructor(status, msg) { super(msg); this.status = status } }

function matarArvore(pid) {
  if (!pid) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { windowsHide: true })
  else try { process.kill(pid, 'SIGKILL') } catch {}
}
// llama-server que uma execução anterior deste serviço deixou para trás (o serviço caiu sem levar os
// filhos). Só os que foram abertos com o arquivo de chave deste serviço: nenhum outro llama-server é tocado.
function limparOrfaos(chaveArquivo) {
  if (process.platform !== 'win32') return []
  const script = "Get-CimInstance Win32_Process -Filter \"Name = 'llama-server.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:PLATAFORMA_CHAVE) } | ForEach-Object { $_.ProcessId }"
  const r = spawnSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true, timeout: 30_000, env: { ...process.env, PLATAFORMA_CHAVE: chaveArquivo } })
  const pids = (r.stdout ?? '').split(/\r?\n/).map((l) => Number(l.trim())).filter((n) => n > 0)
  for (const pid of pids) matarArvore(pid)
  return pids
}
function lerChaves(arquivo) {
  if (!arquivo) return []
  try { return fs.readFileSync(arquivo, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')) } catch { return [] }
}
function lerArquivo(a) { try { return fs.readFileSync(a, 'utf8').trim() } catch { return null } }

if (process.argv[1]?.endsWith('servico.mjs')) {
  // --porta e --porta-interna servem para testar ao lado de um serviço que já está no ar.
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? Number(process.argv[i + 1]) : undefined }
  const s = criarServico({ porta: arg('--porta'), portaInterna: arg('--porta-interna'), dormirSegundos: arg('--dormir'), aoEvento: (e) => console.log(`[${e.quando.slice(11, 19)}] ${e.tipo}${Object.keys(e).length > 2 ? ' ' + JSON.stringify({ ...e, quando: undefined, tipo: undefined }) : ''}`) })
  const sair = async () => { await s.parar(); process.exit(0) }
  process.on('SIGINT', sair)
  process.on('SIGTERM', sair)
  // Erro que ninguém pegou: registra, leva os modelos junto e sai; o Agendador reabre em até 1 min.
  process.on('uncaughtException', async (e) => { console.error(`[erro fatal] ${e.stack ?? e.message}`); try { await s.parar() } catch {} process.exit(1) })
  try {
    await s.iniciar()
    console.log(`Plataforma em http://127.0.0.1:${s.estado().porta}`)
  } catch (e) {
    console.error(`Não consegui iniciar: ${e.message}`)
    process.exit(1)
  }
}
