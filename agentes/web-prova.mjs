// Prova da busca na web nos três agentes, com o modelo de verdade pela plataforma (porta 8080).
// Cada agente recebe um pedido que só se resolve buscando, numa pasta descartável, com a configuração
// de abrir.ps1 -Web (MCP da busca local). Confere:
//   - o agente terminou dentro do limite e respondeu;
//   - o serviço de busca (4410) recebeu pedidos dele (sessões novas no /saude);
//   - a resposta tem um número de versão e uma URL.
// No fim, sempre, a configuração volta para sem internet (a prova dos agentes é offline).
//
//   node web-prova.mjs [--agentes pi,qwen,opencode] [--modelo 35b] [--limite-min 8]
//
// Resultado em agentes/resultados/web-<data>.json (até 400 caracteres de cada resposta).

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { AGENTES, comando, instalarConfig } from './agentes.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const a = process.argv.slice(2)
const valor = (n, p) => { const i = a.indexOf(n); return i >= 0 ? a[i + 1] : p }
const agentes = valor('--agentes', 'pi,qwen,opencode').split(',')
const modelo = `qwen-local-${valor('--modelo', '35b')}`
const limiteMin = Number(valor('--limite-min', '8'))
const URL_BASE = 'http://127.0.0.1:8080'
const BUSCA = 'http://127.0.0.1:4410'
const PEDIDO = 'Use a ferramenta buscar_na_web (e, se precisar, ler_pagina) para descobrir qual é a versão LTS ativa mais recente do Node.js. ' +
  'Não crie nem edite arquivos. Responda numa linha só, com o número da versão e a URL da página onde você confirmou.'
const agora = () => new Date().toTimeString().slice(0, 8)

async function saudeBusca() {
  const r = await fetch(`${BUSCA}/saude`, { signal: AbortSignal.timeout(5000) })
  return r.json()
}

function rodar({ cmd, args, env }, cwd, limiteMs) {
  return new Promise((ok) => {
    const t0 = Date.now()
    const p = spawn(cmd, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    p.stdout.on('data', (d) => { out += d })
    p.stderr.on('data', (d) => { err += d })
    const t = setTimeout(() => { spawn('taskkill', ['/T', '/F', '/PID', String(p.pid)], { windowsHide: true }) }, limiteMs)
    p.on('close', (codigo) => { clearTimeout(t); ok({ codigo, out, err, segundos: +((Date.now() - t0) / 1000).toFixed(1), estourou: Date.now() - t0 >= limiteMs }) })
    p.on('error', (e) => { clearTimeout(t); ok({ codigo: -1, out, err: String(e.message), segundos: 0, estourou: false }) })
  })
}

// O texto final de cada agente, pela saída em JSON de cada um (cai no texto cru se o formato mudar).
function textoFinal(agente, out) {
  const linhas = out.split(/\r?\n/).filter(Boolean)
  const objs = linhas.map((l) => { try { return JSON.parse(l) } catch { return null } }).filter(Boolean)
  const textos = []
  const coletar = (v) => {
    if (!v || typeof v !== 'object') return
    if (typeof v.text === 'string') textos.push(v.text)
    if (typeof v.result === 'string') textos.push(v.result)
    for (const x of Object.values(v)) if (x && typeof x === 'object') coletar(x)
  }
  for (const o of objs.slice(-30)) coletar(o)
  return (textos.length ? textos.slice(-3).join('\n') : out).slice(-2000)
}

const resultado = { inicio: new Date().toISOString(), modelo, pedido: PEDIDO, agentes: [] }
try {
  const s0 = await saudeBusca()
  if (!s0.ok) throw new Error('o serviço de busca não respondeu')
  if (!s0.searxng?.ok) throw new Error('o SearXNG não respondeu')
  instalarConfig({ url: URL_BASE, modelo, web: true })
  for (const agente of agentes) {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), `web-prova-${agente}-`))
    const antes = (await saudeBusca()).sessoes
    console.log(`[${agora()}] ${AGENTES[agente].nome}: perguntando...`)
    const r = await rodar(comando(agente, { url: URL_BASE, modelo, pedido: PEDIDO, web: true }), pasta, limiteMin * 60_000)
    const depois = (await saudeBusca()).sessoes
    const texto = textoFinal(agente, r.out)
    const usouBusca = depois > antes || /buscar_na_web/.test(r.out)
    const temVersao = /\bv?2\d(\.\d+){0,2}\b/.test(texto)
    const temUrl = /https?:\/\/\S+/.test(texto)
    const ok = r.codigo === 0 && !r.estourou && usouBusca && temVersao && temUrl
    resultado.agentes.push({ agente, ok, segundos: r.segundos, codigo: r.codigo, estourou: r.estourou, sessoesNovas: depois - antes, chamouBuscaNaSaida: /buscar_na_web/.test(r.out), temVersao, temUrl, resposta: texto.trim().slice(-400), erro: r.codigo !== 0 ? r.err.slice(-400) : undefined })
    console.log(`[${agora()}] ${AGENTES[agente].nome}: ${ok ? 'ok' : 'FALHOU'} em ${r.segundos} s (sessões novas na busca: ${depois - antes}; versão: ${temVersao}; URL: ${temUrl})`)
    fs.rmSync(pasta, { recursive: true, force: true })
  }
} catch (e) {
  resultado.erro = e.message
  console.error(`[${agora()}] erro: ${e.message}`)
} finally {
  instalarConfig({ url: URL_BASE, modelo })
  resultado.fim = new Date().toISOString()
  const dir = path.join(AQUI, 'resultados')
  fs.mkdirSync(dir, { recursive: true })
  const arq = path.join(dir, `web-${resultado.inicio.slice(0, 16).replace(/[:T]/g, '-')}.json`)
  fs.writeFileSync(arq, JSON.stringify(resultado, null, 2) + '\n')
  console.log(`Resultado em ${arq}`)
}
const todos = !resultado.erro && resultado.agentes.length === agentes.length && resultado.agentes.every((x) => x.ok)
process.exit(todos ? 0 : 1)
