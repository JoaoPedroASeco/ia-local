// Velocidade do modelo numa prova, pelas chamadas registradas no log do llama-server.
//
// O tempo de uma tarefa varia muito com o caminho que o agente escolhe; a velocidade por chamada
// não. Por isso a comparação entre configurações é feita assim: cada carga do llama-server vira
// um trecho do log, e as chamadas de cada trecho são agrupadas pelo tamanho do contexto (faixas),
// somando tokens e tempo (média ponderada, não média de médias).
//
// Uso:
//   node agentes/velocidade-servidor.mjs <log> [--trechos]                lista os trechos (cargas)
//   node agentes/velocidade-servidor.mjs <log> --trecho N [--json]         velocidade do trecho N
//   node agentes/velocidade-servidor.mjs <logA> --trecho N --contra <logB> --trecho-b M   compara

import fs from 'node:fs'

export const FAIXAS = [[0, 16384, 'até 16k'], [16384, 32768, '16k–32k'], [32768, Infinity, 'acima de 32k']]

export function trechos(texto) {
  const out = []
  let atual = null
  const pendente = new Map() // tarefa -> { leitura, geracao }
  for (const linha of texto.split(/\r?\n/)) {
    if (/server_run_i: model loaded/.test(linha)) { atual = { chamadas: [] }; out.push(atual); pendente.clear(); continue }
    if (!atual) continue
    let m = linha.match(/task (\d+) \| prompt eval time =\s*([\d.]+) ms \/\s*(\d+) tokens/)
    if (m) { pendente.set(m[1], { leituraMs: +m[2], lidos: +m[3] }); continue }
    m = linha.match(/task (\d+) \|\s+eval time =\s*([\d.]+) ms \/\s*(\d+) tokens/)
    if (m) { const p = pendente.get(m[1]) ?? {}; p.geracaoMs = +m[2]; p.gerados = +m[3]; pendente.set(m[1], p); continue }
    m = linha.match(/task (\d+) \| stop processing: n_tokens = (\d+)/)
    if (m) { const p = pendente.get(m[1]); if (p) { atual.chamadas.push({ ...p, contexto: +m[2] }); pendente.delete(m[1]) } }
  }
  return out
}

// A leitura por segundo depende muito de quantos tokens novos a chamada lê (o cache de prompt cobre o
// resto): leituras pequenas rendem pouco por segundo. Para comparar leitura, agrupe pelo tamanho lido.
export const FAIXAS_LEITURA = [[0, 1024, 'lê até 1k'], [1024, 4096, 'lê 1k–4k'], [4096, Infinity, 'lê mais de 4k']]

export function velocidade(chamadas, { faixas = FAIXAS, campo = 'contexto' } = {}) {
  return faixas.map(([de, ate, nome]) => {
    const cs = chamadas.filter((c) => c[campo] >= de && c[campo] < ate)
    const soma = (k) => cs.reduce((s, c) => s + (c[k] ?? 0), 0)
    const lidos = soma('lidos'), gerados = soma('gerados')
    return {
      faixa: nome, chamadas: cs.length, lidos, gerados,
      leitura: lidos ? lidos / (soma('leituraMs') / 1000) : null,
      geracao: gerados ? gerados / (soma('geracaoMs') / 1000) : null,
    }
  })
}

const fmt = (v, d = 1) => (v == null ? '—' : v.toFixed(d))

if (process.argv[1]?.endsWith('velocidade-servidor.mjs')) {
  const args = process.argv.slice(2)
  const op = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined }
  const log = args[0]
  if (!log) { console.error('uso: node agentes/velocidade-servidor.mjs <log> [--trechos | --trecho N]'); process.exit(2) }
  const ts = trechos(fs.readFileSync(log, 'utf8'))
  if (args.includes('--trechos') || op('--trecho') === undefined) {
    ts.forEach((t, i) => {
      const ctx = t.chamadas.map((c) => c.contexto)
      console.log(`${String(i).padStart(2)}: ${String(t.chamadas.length).padStart(4)} chamadas, contexto ${ctx.length ? Math.min(...ctx) : 0}–${ctx.length ? Math.max(...ctx) : 0}, gerados ${t.chamadas.reduce((s, c) => s + (c.gerados ?? 0), 0)}`)
    })
    process.exit(0)
  }
  const ca = ts[+op('--trecho')]?.chamadas ?? []
  const a = velocidade(ca)
  if (op('--contra')) {
    const tb = trechos(fs.readFileSync(op('--contra'), 'utf8'))
    const cb = tb[+op('--trecho-b')]?.chamadas ?? []
    const b = velocidade(cb)
    const pct = (x, y) => (x && y ? ` (${((y / x - 1) * 100).toFixed(1)}%)` : '')
    console.log('geração, por tamanho do contexto | chamadas A/B | A → B (t/s)')
    a.forEach((x, i) => console.log(`  ${x.faixa.padEnd(30)} | ${String(x.chamadas).padStart(4)}/${String(b[i].chamadas).padEnd(4)}  | ${fmt(x.geracao)} → ${fmt(b[i].geracao)}${pct(x.geracao, b[i].geracao)}`))
    const la = velocidade(ca, { faixas: FAIXAS_LEITURA, campo: 'lidos' })
    const lb = velocidade(cb, { faixas: FAIXAS_LEITURA, campo: 'lidos' })
    console.log('leitura, por tokens lidos na chamada | chamadas A/B | A → B (t/s)')
    la.forEach((x, i) => console.log(`  ${x.faixa.padEnd(30)} | ${String(x.chamadas).padStart(4)}/${String(lb[i].chamadas).padEnd(4)}  | ${fmt(x.leitura, 0)} → ${fmt(lb[i].leitura, 0)}${pct(x.leitura, lb[i].leitura)}`))
    // Tempo de modelo que o trabalho de A levaria com as velocidades de B, faixa a faixa.
    const tempo = (cs, ref, refL) => cs.reduce((s, c) => {
      const g = ref.find((f, i) => c.contexto >= FAIXAS[i][0] && c.contexto < FAIXAS[i][1])?.geracao
      const l = refL.find((f, i) => c.lidos >= FAIXAS_LEITURA[i][0] && c.lidos < FAIXAS_LEITURA[i][1])?.leitura
      return s + (g ? (c.gerados ?? 0) / g : 0) + (l ? (c.lidos ?? 0) / l : 0)
    }, 0)
    const tA = tempo(ca, a, la), tB = tempo(ca, b, lb)
    console.log(`tempo de modelo do trabalho de A: ${tA.toFixed(0)} s com as velocidades de A, ${tB.toFixed(0)} s com as de B${pct(tA, tB)}`)
  } else if (args.includes('--json')) console.log(JSON.stringify(a, null, 2))
  else a.forEach((x) => console.log(`${x.faixa.padEnd(14)} ${String(x.chamadas).padStart(4)} chamadas, gera ${fmt(x.geracao)} t/s, lê ${fmt(x.leitura, 0)} t/s (${x.gerados} gerados, ${x.lidos} lidos)`))
}
