// Tela "Andamento": o que já foi medido e provado, o que roda agora e o estado da máquina.
// Só lê arquivos e consulta processos; não muda nada.

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { expandir } from '../raiz.mjs'
import { TAREFAS } from '../agentes/tarefas.mjs'

const lerJson = (arquivo) => { try { return JSON.parse(fs.readFileSync(arquivo, 'utf8')) } catch { return null } }

function rodar(cmd, args, timeout = 15_000) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout })
  return r.status === 0 ? (r.stdout ?? '').trim() : ''
}

export function placa() {
  const s = rodar('nvidia-smi', ['--query-gpu=name,memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'])
  if (!s) return null
  const [nome, usada, total, uso] = s.split(',').map((x) => x.trim())
  return { nome, usadaMiB: Number(usada), totalMiB: Number(total), usoPct: Number(uso) }
}

const JOGOS = ['League of Legends', 'VALORANT-Win64-Shipping', 'cs2', 'dota2', 'RocketLeague', 'FortniteClient-Win64-Shipping']

/** Jogo aberto e prova de agentes rodando, numa consulta só. */
export function processos() {
  const script = [
    `$n = @(${JOGOS.map((j) => `'${j}'`).join(',')})`,
    "$jogo = Get-Process | Where-Object { $n -contains $_.ProcessName -or ($_.Path -and $_.Path -match 'steamapps\\\\common') } | Select-Object -First 1 -ExpandProperty ProcessName",
    "$prova = @(Get-CimInstance Win32_Process -Filter \"Name = 'node.exe'\" | Where-Object { $_.CommandLine -match 'bancada\\.mjs' -and $_.CommandLine -notmatch '--validar' }).Count",
    "@{ jogo = \"$jogo\"; prova = $prova } | ConvertTo-Json -Compress",
  ].join('; ')
  const s = rodar('powershell', ['-NoProfile', '-Command', script], 30_000)
  try { const j = JSON.parse(s); return { jogo: j.jogo || null, provaRodando: j.prova > 0 } } catch { return { jogo: null, provaRodando: false } }
}

export async function ollama() {
  try {
    const r = await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(2000) })
    const j = await r.json()
    return { ligado: true, modelos: (j.models ?? []).map((m) => ({ nome: m.name, vramMiB: Math.round((m.size_vram ?? 0) / 1048576) })) }
  } catch { return { ligado: false, modelos: [] } }
}

const NOME_TAREFA = Object.fromEntries(TAREFAS.map((t) => [t.id, t.nome]))
const mediana = (xs) => {
  const v = xs.filter(Number.isFinite).sort((a, b) => a - b)
  if (!v.length) return null
  const m = Math.floor(v.length / 2)
  return v.length % 2 ? v[m] : Math.round((v[m - 1] + v[m]) / 2)
}

/** Provas de agente (ia-local/agentes/resultados/<data>/resultados.json), da mais nova para a mais antiga. */
export function provasDeAgente(raizLlm) {
  const dir = path.join(raizLlm, 'agentes', 'resultados')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).sort().reverse().slice(0, 10).map((nome) => {
    const j = lerJson(path.join(dir, nome, 'resultados.json'))
    if (!j) return { nome, resultados: [], resumo: [], tarefas: [], agentes: [] }
    const ids = (j.agentes ?? []).map((a) => a.id)
    const rs = j.resultados
    const resumo = ids.filter((a) => rs.some((r) => r.agente === a)).map((agente) => {
      const doAgente = rs.filter((r) => r.agente === agente)
      return {
        agente, total: doAgente.length, passou: doAgente.filter((r) => r.ok).length, estrito: doAgente.filter((r) => r.okEstrito).length,
        medianaSegundos: mediana(doAgente.map((r) => r.segundos)), medianaGerados: mediana(doAgente.map((r) => r.tokensGerados)),
        medianaLidos: mediana(doAgente.map((r) => r.tokensLidos)),
      }
    })
    const ordem = j.config?.tarefas ?? [...new Set(rs.map((r) => r.tarefa))]
    const tarefas = ordem.map((id) => ({
      id, nome: NOME_TAREFA[id] ?? id,
      porAgente: Object.fromEntries(ids.map((a) => {
        const x = rs.filter((r) => r.agente === a && r.tarefa === id)
        return [a, { rodadas: x.length, passou: x.filter((r) => r.ok).length, medianaSegundos: mediana(x.map((r) => r.segundos)) }]
      })),
    }))
    return {
      nome,
      modelo: j.modelo,
      raciocinio: j.raciocinio ?? 'off',
      conjunto: j.conjunto ?? 'etapa1',
      repeticoes: j.repeticoes ?? 1,
      // As primeiras provas não gravavam o total: uma rodada de cada tarefa da etapa 1 por agente.
      total: j.total ?? ((ids.length * TAREFAS.filter((t) => t.conjunto === 'etapa1').length) || null),
      agentes: (j.agentes ?? []).map((a) => `${a.nome} ${a.versao}`),
      ids,
      resumo,
      tarefas,
      resultados: rs.map((r) => ({
        agente: r.agente, tarefa: r.tarefa, nomeTarefa: NOME_TAREFA[r.tarefa] ?? r.tarefa, tipo: r.tipo, rep: r.rep ?? 1,
        ok: r.ok, okEstrito: r.okEstrito, segundos: r.segundos,
        tokensLidos: r.tokensLidos, tokensGerados: r.tokensGerados, estourouTempo: r.estourouTempo, suspeito: r.suspeito ?? [],
        reavaliacao: r.reavaliacao ?? null,
      })),
    }
  })
}

/** Prova rápida da etapa 0 (ia-local/testes/resultados/*.json). */
export function provaRapida(raizLlm) {
  const dir = path.join(raizLlm, 'testes', 'resultados')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort().map((nome) => {
    const j = lerJson(path.join(dir, nome))
    if (!j) return null
    const ferr = j.ferramentas ?? []
    const cod = j.codigo ?? []
    return {
      arquivo: nome,
      rotulo: j.rotulo,
      pensar: Boolean(j.pensar),
      inicio: j.inicio,
      ferramentas: ferr.length ? { ok: ferr.filter((f) => f.ok).length, total: ferr.length } : null,
      codigo: cod.length ? { ok: cod.filter((c) => c.passou).length, total: cod.length, segundos: Math.round(cod.reduce((s, c) => s + (c.ms ?? 0), 0) / 1000) } : null,
    }
  }).filter(Boolean)
}

export function etapas(raizLlm) {
  return lerJson(path.join(raizLlm, 'etapas.json')) ?? []
}

/** Ciclo de melhoria do motor (../plataforma/ciclo.mjs): a build em uso e o que o último ciclo concluiu. */
export function ciclo(raizLlm) {
  const cfg = expandir(lerJson(path.join(raizLlm, 'plataforma', 'config.json')))
  if (!cfg) return null
  const ultimo = lerJson(path.join(cfg.estado, 'ciclo.json'))
  const historico = (() => { try { return fs.readFileSync(path.join(raizLlm, 'plataforma', 'historico.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) } catch { return [] } })()
  const promocao = historico.filter((e) => e.acao === 'promocao' && e.tipo === 'build').pop() ?? null
  return {
    emUso: cfg.llama?.build ?? null,
    automatico: Boolean(cfg.ciclo?.automatico),
    hora: cfg.ciclo?.hora ?? 3,
    ultimo: ultimo ? { quando: ultimo.quando, situacao: ultimo.situacao, detalhe: ultimo.detalhe, build: ultimo.build ?? null, versao: ultimo.versao ?? null } : null,
    // Só dá para desfazer se a build em uso é a da última troca.
    desfazer: promocao && promocao.para === cfg.llama?.build && !promocao.desfazer ? { de: promocao.para, para: promocao.de } : null,
  }
}
