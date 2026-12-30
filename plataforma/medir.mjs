// Medição pelo próprio llama-server (o caminho que os agentes usam), não pelo llama-bench.
// Sobe o servidor com uma configuração, roda cenários parecidos com um agente de código e anota
// velocidade (timings do servidor), reaproveitamento de cache, memória da placa e RAM.
//
// Cenários:
//   agente      — lê um prompt de D tokens de código, depois mais 3k tokens e gera 256 (cache, leitura, geração)
//   alternancia — conversa A (20k), conversa B (4k), volta para A com +1k: A reaproveitou o cache?
//   reescrever  — reescreve um arquivo com uma mudança pequena (onde a especulação por n-grama poderia ajudar)
//
// Uso: node medir.mjs --suite noite      (a lista de configurações está no fim do arquivo)
//      node medir.mjs --suite noite --so moe-cache,np2

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { AQUI, carregarConfig } from './planejar.mjs'
import { jogoAberto } from './jogos.mjs'
import { reservarPlaca } from './reserva.mjs'
import { RAIZ } from '../raiz.mjs'

const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const agora = () => new Date().toTimeString().slice(0, 8)
export const PORTA = 8099
const BASE_CODIGO = path.join(RAIZ, 'bancada', 'base', 'gerenciador')

function vramUsada() {
  const r = spawnSync('nvidia-smi', ['--query-gpu=memory.used', '--format=csv,noheader,nounits'], { encoding: 'utf8', windowsHide: true })
  return Number((r.stdout ?? '').trim().split(/\r?\n/)[0]) || null
}
function ramDoProcesso(pid) {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { '{0} {1}' -f [math]::Round($p.PrivateMemorySize64/1MB), [math]::Round($p.WorkingSet64/1MB) }; (Get-Counter '\\Memory\\Available MBytes').CounterSamples[0].CookedValue`], { encoding: 'utf8', windowsHide: true })
  const [linha1, linha2] = (r.stdout ?? '').trim().split(/\r?\n/)
  const [privada, ws] = (linha1 ?? '').split(' ').map(Number)
  return { privadaMiB: privada || null, wsMiB: ws || null, ramLivreMiB: Math.round(Number(linha2)) || null }
}
async function ollamaCarregado() {
  try { const j = await (await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(3000) })).json(); return j.models?.[0]?.name ?? null } catch { return null }
}

// Texto de código real (o repositório base da bancada), para os prompts.
export function textoDeCodigo() {
  const arquivos = []
  const andar = (d) => { for (const n of fs.readdirSync(d, { withFileTypes: true })) { if (n.name === 'node_modules' || n.name.startsWith('.')) continue; const p = path.join(d, n.name); if (n.isDirectory()) andar(p); else if (/\.(ts|js|mjs|md|json|css|html)$/.test(n.name)) arquivos.push(p) } }
  andar(BASE_CODIGO)
  arquivos.sort()
  return arquivos.map((a) => `// ===== ${path.relative(BASE_CODIGO, a)} =====\n${fs.readFileSync(a, 'utf8')}`).join('\n\n')
}

async function post(caminho, corpo) {
  const r = await fetch(`http://127.0.0.1:${PORTA}${caminho}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(30 * 60_000) })
  if (!r.ok) throw new Error(`${caminho}: ${r.status} ${await r.text()}`)
  return r.json()
}

// Corta o texto para ter ~n tokens (pelo tokenizador do próprio servidor).
async function cortarTokens(texto, n) {
  const toks = (await post('/tokenize', { content: texto })).tokens
  if (toks.length <= n) throw new Error(`texto curto: ${toks.length} tokens, pedi ${n}`)
  return (await post('/detokenize', { tokens: toks.slice(0, n) })).content
}

async function completar(prompt, n, extra = {}) {
  const j = await post('/completion', { prompt, n_predict: n, temperature: 0, cache_prompt: true, ...extra })
  const t = j.timings ?? {}
  return { lidos: t.prompt_n, cache: t.cache_n, ppTs: t.prompt_per_second, gerados: t.predicted_n, tgTs: t.predicted_per_second, rascunho: t.draft_n, aceitos: t.draft_n_accepted, texto: j.content }
}

// Pedidos de agente com fim natural (sem ignore_eos): texto, código, JSON e chamada de ferramenta.
// Criado em 16/12 depois de ver que a geração forçada do cenário "agente" favorecia o cache de
// especialistas, e o ganho não apareceu na prova com agentes de verdade.
const FERRAMENTAS = [
  { type: 'function', function: { name: 'editar_arquivo', description: 'Troca um trecho de um arquivo.', parameters: { type: 'object', properties: { caminho: { type: 'string' }, trecho_antigo: { type: 'string' }, trecho_novo: { type: 'string' } }, required: ['caminho', 'trecho_antigo', 'trecho_novo'] } } },
  { type: 'function', function: { name: 'rodar_comando', description: 'Roda um comando no terminal do projeto.', parameters: { type: 'object', properties: { comando: { type: 'string' } }, required: ['comando'] } } },
]
const PEDIDOS_NATURAIS = [
  ['explicar', 'Explique em português, em poucos parágrafos, como este projeto calcula a urgência de uma tarefa.', false],
  ['teste', 'Escreva um teste com node:test para a função que calcula a diferença de dias entre duas datas. Só o código.', false],
  ['json', 'Liste em JSON (campos arquivo, funcao, motivo) as funções que lidam com datas. Só o JSON.', false],
  ['ferramenta', 'O teste de diffDays falha: o sinal está invertido. Corrija usando as ferramentas e depois rode os testes.', true],
]

const CENARIOS = {
  async geracaoNatural(texto) {
    const pedidos = []
    for (const prof of [8192, 24576]) {
      const codigo = await cortarTokens(texto, prof)
      for (const [nome, pedido, comFerramentas] of PEDIDOS_NATURAIS) {
        const corpo = { messages: [{ role: 'system', content: 'Você é um agente de código. Código do projeto:\n```\n' + codigo + '\n```' }, { role: 'user', content: pedido }], max_tokens: 400, temperature: 0, cache_prompt: true }
        if (comFerramentas) corpo.tools = FERRAMENTAS
        const j = await post('/v1/chat/completions', corpo)
        const t = j.timings ?? {}
        const msg = j.choices?.[0]?.message ?? {}
        pedidos.push({ prof, nome, gerados: t.predicted_n, ms: t.predicted_ms, tgTs: t.predicted_per_second, lidos: t.prompt_n, ppTs: t.prompt_per_second, fim: j.choices?.[0]?.finish_reason, ferramenta: msg.tool_calls?.[0]?.function?.name ?? null })
      }
    }
    const taxa = (l) => l.reduce((a, p) => a + p.gerados, 0) / l.reduce((a, p) => a + p.ms, 0) * 1000
    const ok = pedidos.filter((p) => p.gerados)
    return { geracao: taxa(ok), geracao8k: taxa(ok.filter((p) => p.prof === 8192)), geracao24k: taxa(ok.filter((p) => p.prof === 24576)), gerados: ok.reduce((a, p) => a + p.gerados, 0), pedidos }
  },
  async agente(texto, { profundidade = 32768 } = {}) {
    const p1 = await cortarTokens(texto, profundidade)
    const resto = texto.slice(p1.length)
    const delta = await cortarTokens(resto, 3000)
    const r1 = await completar(p1, 1)
    const r2 = await completar(p1 + delta + '\n\n// Resumo do que este código faz, em português:\n//', 256, { ignore_eos: true })
    return { leituraFria: r1.ppTs, lidosFrio: r1.lidos, leituraIncremental: r2.ppTs, lidosIncremental: r2.lidos, cacheIncremental: r2.cache, geracao: r2.tgTs, gerados: r2.gerados }
  },
  async alternancia(texto) {
    const a = await cortarTokens(texto, 20000)
    const b = await cortarTokens(texto.slice(Math.floor(texto.length / 2)), 4000)
    const maisA = await cortarTokens(texto.slice(a.length), 1000)
    const r1 = await completar(a, 1)
    const r2 = await completar('Outra conversa.\n' + b, 1)
    const r3 = await completar(a + maisA, 1)
    return { a: { lidos: r1.lidos }, b: { lidos: r2.lidos, cache: r2.cache }, voltaA: { lidos: r3.lidos, cache: r3.cache, ppTs: r3.ppTs }, aproveitou: r3.cache != null ? +(r3.cache / (r3.cache + r3.lidos)).toFixed(3) : null }
  },
  // Sessão de agente: conversa principal que cresce, conversas paralelas (subagente, título,
  // compactação) com o mesmo começo, e uma mudança no meio da conversa principal (como quando o
  // agente corta uma saída antiga de ferramenta). Os prompts vão como listas de tokens, para o
  // prefixo bater exatamente. Mede quantos tokens o servidor teve de reler.
  async sessaoMeio(texto) { return CENARIOS.sessao(texto, { meio: true }) },
  async sessao(texto, { meio = false } = {}) {
    const toks = (await post('/tokenize', { content: texto })).tokens
    const S = toks.slice(0, 4712)
    const pedaco = (i, n = 3500) => toks.slice(5000 + i * n, 5000 + (i + 1) * n)
    const lateral = (k) => toks.slice(80000, 80000 + 6000 + k * 3000)
    const trocado = toks.slice(120000, 123500)
    if (toks.length < 123500) throw new Error(`texto curto para a sessão: ${toks.length} tokens`)
    let principal = []
    let lidos = 0, cache = 0, ms = 0, pedidos = 0, piorReleitura = 0
    const pedir = async (prompt) => {
      const t = Date.now()
      const j = await post('/completion', { prompt, n_predict: 16, ignore_eos: true, temperature: 0, cache_prompt: true })
      ms += Date.now() - t
      lidos += j.timings.prompt_n
      cache += j.timings.cache_n ?? 0
      pedidos++
      return j.timings.prompt_n
    }
    for (let turno = 1; turno <= 12; turno++) {
      // meio: a troca começa no meio de uma mensagem antiga (como quando o agente corta parte de uma saída de ferramenta)
      if (turno === 9) principal = meio ? [...principal.slice(0, 6), [...principal[6].slice(0, 1750), ...trocado.slice(0, 1750)], principal[7]] : [...principal.slice(0, 6), trocado, principal[7]]
      principal.push(pedaco(turno - 1))
      const prompt = [...S, ...principal.flat()]
      const lidosAgora = await pedir(prompt)
      if (turno > 1) piorReleitura = Math.max(piorReleitura, lidosAgora)
      if (turno % 3 === 0) await pedir([...S, ...lateral(turno / 3)])
    }
    return { pedidos, lidos, cache, segundos: Math.round(ms / 1000), piorReleitura, tamanhoFinal: S.length + principal.flat().length }
  },
  async reescrever() {
    const arq = fs.readFileSync(path.join(BASE_CODIGO, 'src', 'calc', 'finance.ts'), 'utf8').slice(0, 6000)
    const prompt = `Arquivo original:\n\`\`\`ts\n${arq}\n\`\`\`\n\nO mesmo arquivo inteiro, sem mudar nada além de trocar o nome da função financeSnapshot por resumoFinanceiro:\n\`\`\`ts\n`
    const r = await completar(prompt, 700)
    return { geracao: r.tgTs, gerados: r.gerados, rascunho: r.rascunho ?? null, aceitos: r.aceitos ?? null, taxaAceite: r.rascunho ? +(r.aceitos / r.rascunho).toFixed(3) : null }
  },
}

export async function medirConfig({ cfg, nome, modelo, args, cenarios, texto, exe, log = console.log }) {
  exe ??= path.join(cfg.llamaDir, 'llama-server.exe')
  const jogo = await jogoAberto(cfg.jogos)
  if (jogo) return { nome, interrompido: `jogo aberto (${jogo})` }
  // O serviço do dia a dia (porta 8080) sai da placa enquanto a medição roda.
  const soltar = await reservarPlaca({ cfg, chave: 'medicao', motivo: 'medição da plataforma (ajuste ou portão de atualização)' })
  // Espera o Ollama do gerenciador soltar a memória (até 10 min), para não medir disputando RAM.
  let ollama = await ollamaCarregado()
  for (let i = 0; i < 30 && ollama; i++) { if (i === 0) log(`[${agora()}]   esperando o Ollama soltar o ${ollama}...`); await dormir(20_000); ollama = await ollamaCarregado() }
  const vramAntes = vramUsada()
  const todos = ['-m', modelo, '--host', '127.0.0.1', '--port', String(PORTA), '-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0', '--jinja', '--reasoning', 'off', '--fit', 'off', '--no-webui', '--log-colors', 'off', ...args]
  const logArq = path.join(cfg.estado, 'medicoes', `${nome}.log`)
  fs.mkdirSync(path.dirname(logArq), { recursive: true })
  const fd = fs.openSync(logArq, 'w')
  const t0 = Date.now()
  const proc = spawn(exe, todos, { stdio: ['ignore', fd, fd], windowsHide: true })
  fs.closeSync(fd)
  let saiu = null
  proc.on('exit', (c) => { saiu = c })
  const res = { nome, args, vramAntesMiB: vramAntes, ollamaDurante: ollama }
  try {
    let ok = false
    for (let i = 0; i < 600 && saiu === null; i++) {
      try { ok = (await fetch(`http://127.0.0.1:${PORTA}/health`, { signal: AbortSignal.timeout(2000) })).ok } catch {}
      if (ok) break
      await dormir(500)
    }
    if (!ok) { res.erro = `não subiu (saiu com ${saiu}); veja ${logArq}`; return res }
    res.cargaSegundos = Math.round((Date.now() - t0) / 1000)
    res.vramCarregadoMiB = vramUsada()
    Object.assign(res, { memoria: ramDoProcesso(proc.pid) })
    let pico = res.vramCarregadoMiB
    const vigia = setInterval(() => { const v = vramUsada(); if (v > pico) pico = v }, 500)
    try {
      for (const c of cenarios) {
        const t = Date.now()
        res[c] = await CENARIOS[c](texto)
        res[c].segundos = Math.round((Date.now() - t) / 1000)
        if (await jogoAberto(cfg.jogos)) { res.interrompido = 'jogo abriu durante a medição'; break }
      }
    } finally { clearInterval(vigia) }
    res.vramPicoMiB = pico
    res.usoPlacaMiB = pico - vramAntes
    res.memoriaDepois = ramDoProcesso(proc.pid)
  } catch (e) {
    res.erro = e.message
  } finally {
    spawnSync('taskkill', ['/T', '/F', '/PID', String(proc.pid)], { windowsHide: true })
    for (let i = 0; i < 20 && saiu === null; i++) await dormir(250)
    soltar()
  }
  return res
}

const M35 = path.join(RAIZ, 'models', 'qwen3.6-35b-a3b', 'Qwen3.6-35B-A3B-UD-Q3_K_M.gguf')
const exeDaBuild = (b) => path.join(RAIZ, 'llama.cpp', b, 'llama-server.exe')
const base = (ctx, ub, ncmoe, extra = []) => ['-c', String(ctx), '-ngl', '99', '--n-cpu-moe', String(ncmoe), '-ub', String(ub), '-b', String(Math.max(ub, 2048)), '-np', '1', ...extra]

// Ordem pensada para responder primeiro o que mais muda a configuração.
export const SUITES = {
  // --moe-cache-cpu-share (20/12/2026): com o cache de especialistas cheio, parte das faltas é calculada pelo
  // processador em vez de subir pela PCIe. Relato de terceiros numa 3060 de 12 GB: geração de 37,5 para 55,7 t/s.
  // Ajuste atual (ub 4096, cache 1.024 MiB) com 0 / 0,33 / 0,66 / 1, em ida e volta (ABCD DCBA).
  cpushare: [['0', 'a'], ['0.33', 'a'], ['0.66', 'a'], ['1', 'a'], ['1', 'b'], ['0.66', 'b'], ['0.33', 'b'], ['0', 'b']].map(([v, r]) => (
    { nome: `cpushare-${v}-${r}`, modelo: M35, args: base(65536, 4096, 40, ['--moe-cache-mib', '1024', '--moe-cache-cpu-share', v]), cenarios: ['agente', 'geracaoNatural'] })),
  // Refino (20/12): a primeira varredura deu +5% com 0,66 e −9% com 1. Vizinhos de 0,66 e o cache
  // de 1.536 MiB com 0,66, em ida e volta.
  cpushare2: [['0.5', 'a', 1024], ['0.66', 'a', 1024], ['0.8', 'a', 1024], ['0.66', 'a', 1536], ['0.66', 'b', 1536], ['0.8', 'b', 1024], ['0.66', 'b', 1024], ['0.5', 'b', 1024]].map(([v, r, mib]) => (
    { nome: `cpushare2-${v}-cache${mib}-${r}`, modelo: M35, args: base(65536, 4096, 40, ['--moe-cache-mib', String(mib), '--moe-cache-cpu-share', v]), cenarios: ['agente', 'geracaoNatural'] })),
  // Build nova (b13361, com a memória fixada do PR #33612) contra a atual, com o ajuste deste hardware
  // (cache de especialistas de 1.536 MiB), em ida e volta (A B B A).
  build13361: [['b12977', 'a'], ['b13361', 'a'], ['b13361', 'b'], ['b12977', 'b']].map(([b, r]) => (
    { nome: `build-${b}-${r}`, modelo: M35, exe: exeDaBuild(b), args: base(65536, 2048, 40, ['--moe-cache-mib', '1536']), cenarios: ['agente', 'geracaoNatural'] })),
  // Confirmação do ajuste da b13361 (ub 4096 + cache 1.024 MiB) contra o escolhido para a b12977
  // (ub 2048 + cache 1.536 MiB), as duas na b13361, em ida e volta (A B B A).
  ajuste13361: [['ub2048-cache1536', 'a', 2048, 1536], ['ub4096-cache1024', 'a', 4096, 1024], ['ub4096-cache1024', 'b', 4096, 1024], ['ub2048-cache1536', 'b', 2048, 1536]].map(([n, r, ub, mib]) => (
    { nome: `a13361-${n}-${r}`, modelo: M35, exe: exeDaBuild('b13361'), args: base(65536, ub, 40, ['--moe-cache-mib', String(mib)]), cenarios: ['agente', 'geracaoNatural'] })),
  // Confirmação do ajuste das 09:43 (cache de 1.536 MiB) contra a referência e o 2º colocado, em ida e volta (ABC CBA).
  geracao2: ['a', 'b'].flatMap((r) => {
    const l = [
      { nome: `g2-ub2048-${r}`, modelo: M35, args: base(65536, 2048, 40), cenarios: ['geracaoNatural'] },
      { nome: `g2-ub2048-cache1536-${r}`, modelo: M35, args: base(65536, 2048, 40, ['--moe-cache-mib', '1536']), cenarios: ['geracaoNatural'] },
      { nome: `g2-ub4096-ncmoe38-${r}`, modelo: M35, args: base(65536, 4096, 38), cenarios: ['geracaoNatural'] },
    ]
    return r === 'a' ? l : l.reverse()
  }),
  // A/B da geração natural nas quatro combinações de lote e cache, em ida e volta (ABCD DCBA).
  geracao: ['a', 'b'].flatMap((r) => {
    const l = [
      { nome: `g-ub2048-${r}`, modelo: M35, args: base(65536, 2048, 40), cenarios: ['geracaoNatural'] },
      { nome: `g-ub2048-cache768-${r}`, modelo: M35, args: base(65536, 2048, 40, ['--moe-cache-mib', '768']), cenarios: ['geracaoNatural'] },
      { nome: `g-ub4096-${r}`, modelo: M35, args: base(65536, 4096, 40), cenarios: ['geracaoNatural'] },
      { nome: `g-ub4096-cache768-${r}`, modelo: M35, args: base(65536, 4096, 40, ['--moe-cache-mib', '768']), cenarios: ['geracaoNatural'] },
    ]
    return r === 'a' ? l : l.reverse()
  }),
  noite: [
    { nome: 'atual', modelo: M35, args: base(65536, 2048, 40), cenarios: ['agente', 'alternancia', 'reescrever'] },
    { nome: 'plano-ub2048-ncmoe38', modelo: M35, args: base(65536, 2048, 38), cenarios: ['agente'] },
    { nome: 'plano-ub1024-ncmoe35', modelo: M35, args: base(65536, 1024, 35), cenarios: ['agente'] },
    { nome: 'plano-ub512-ncmoe34', modelo: M35, args: base(65536, 512, 34), cenarios: ['agente'] },
    { nome: 'moe-cache-ub2048-768', modelo: M35, args: base(65536, 2048, 40, ['--moe-cache-mib', '768']), cenarios: ['agente'] },
    { nome: 'moe-cache-ub1024-1792', modelo: M35, args: base(65536, 1024, 40, ['--moe-cache-mib', '1792']), cenarios: ['agente'] },
    { nome: 'ctx128k-ub2048', modelo: M35, args: base(131072, 2048, 40), cenarios: ['agente'] },
    { nome: 'np2-unificado-128k', modelo: M35, args: [...base(131072, 2048, 40).filter((x, i, a) => !(x === '-np' || a[i - 1] === '-np')), '-np', '2', '--kv-unified'], cenarios: ['agente', 'alternancia'] },
    { nome: 'load-mode-none', modelo: M35, args: base(65536, 2048, 40, ['--load-mode', 'none']), cenarios: ['agente'] },
    { nome: 'ngram-mod', modelo: M35, args: base(65536, 2048, 40, ['--spec-type', 'ngram-mod']), cenarios: ['reescrever', 'agente'] },
  ],
  // Segunda rodada, depois de ver que o llama-fit-params superestima a placa em ~1,1 GB
  // e que o cache de especialistas ajuda a geração.
  sessao: [
    { nome: 's-np1-64k', modelo: M35, args: base(65536, 2048, 40), cenarios: ['sessao'] },
    { nome: 's-np2-128k', modelo: M35, args: [...base(131072, 2048, 40).slice(0, -2), '-np', '2', '--kv-unified'], cenarios: ['sessao'] },
    { nome: 's-np1-64k-cms2048', modelo: M35, args: base(65536, 2048, 40, ['--checkpoint-min-step', '2048']), cenarios: ['sessao'] },
    { nome: 's-np2-128k-cms2048', modelo: M35, args: [...base(131072, 2048, 40).slice(0, -2), '-np', '2', '--kv-unified', '--checkpoint-min-step', '2048'], cenarios: ['sessao'] },
  ],
  sessaoMeio: [
    { nome: 'sm-np1-64k', modelo: M35, args: base(65536, 2048, 40), cenarios: ['sessaoMeio'] },
    { nome: 'sm-np1-64k-cms2048', modelo: M35, args: base(65536, 2048, 40, ['--checkpoint-min-step', '2048']), cenarios: ['sessaoMeio'] },
    { nome: 'sm-np1-64k-cms512', modelo: M35, args: base(65536, 2048, 40, ['--checkpoint-min-step', '512']), cenarios: ['sessaoMeio'] },
  ],
  noite2: [
    { nome: 'n2-moe-cache-ub2048-1536', modelo: M35, args: base(65536, 2048, 40, ['--moe-cache-mib', '1536']), cenarios: ['agente'] },
    { nome: 'n2-moe-cache-ub2048-2304', modelo: M35, args: base(65536, 2048, 40, ['--moe-cache-mib', '2304']), cenarios: ['agente'] },
    { nome: 'n2-ncmoe36-ub2048', modelo: M35, args: base(65536, 2048, 36), cenarios: ['agente'] },
    { nome: 'n2-ncmoe38-moe-cache-768', modelo: M35, args: base(65536, 2048, 38, ['--moe-cache-mib', '768']), cenarios: ['agente'] },
    { nome: 'n2-ub4096-ncmoe40', modelo: M35, args: base(65536, 4096, 40), cenarios: ['agente'] },
    { nome: 'n2-repeticao-atual', modelo: M35, args: base(65536, 2048, 40), cenarios: ['agente'] },
  ],
}

function argumentos(argv) {
  const a = {}
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) a[argv[i].slice(2)] = true; else { a[argv[i].slice(2)] = v; i++ } }
  return a
}

if (process.argv[1]?.endsWith('medir.mjs')) {
  const a = argumentos(process.argv.slice(2))
  const cfg = carregarConfig()
  const lista = (SUITES[a.suite ?? 'noite'] ?? []).filter((e) => !a.so || a.so.split(',').some((s) => e.nome.includes(s)))
  const texto = textoDeCodigo()
  const saida = path.join(AQUI, 'medicoes', `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}-${a.suite ?? 'noite'}.json`)
  fs.mkdirSync(path.dirname(saida), { recursive: true })
  const resultados = []
  console.log(`[${agora()}] ${lista.length} configurações; resultado em ${saida}`)
  for (const e of lista) {
    console.log(`[${agora()}] ${e.nome}: ${e.args.join(' ')}`)
    const r = await medirConfig({ cfg, ...e, texto })
    resultados.push({ quando: new Date().toISOString(), ...r })
    fs.writeFileSync(saida, JSON.stringify({ build: cfg.llama.build, resultados }, null, 2))
    const ag = r.agente
    console.log(`[${agora()}]   ${r.erro ?? r.interrompido ?? ''}${ag ? `lê ${ag.leituraFria?.toFixed(0)} frio / ${ag.leituraIncremental?.toFixed(0)} incremental, gera ${ag.geracao?.toFixed(1)} t/s` : ''}${r.alternancia ? `; volta para A aproveitou ${r.alternancia.aproveitou}` : ''}${r.geracaoNatural ? `geração natural ${r.geracaoNatural.geracao?.toFixed(2)} t/s (8k ${r.geracaoNatural.geracao8k?.toFixed(2)}, 24k ${r.geracaoNatural.geracao24k?.toFixed(2)}, ${r.geracaoNatural.gerados} tokens)` : ''}${r.reescrever ? `; reescrever ${r.reescrever.geracao?.toFixed(1)} t/s (aceite ${r.reescrever.taxaAceite})` : ''}; placa +${r.usoPlacaMiB} MiB, RAM privada ${r.memoria?.privadaMiB} MiB`)
    if (r.interrompido) { console.log(`[${agora()}] parado: ${r.interrompido}`); break }
  }
}
