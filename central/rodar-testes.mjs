// Roda as baterias de teste que não usam a placa, uma depois da outra, e sai com erro se alguma falhar.
// É a rotina "Testes automáticos de madrugada" da central; também serve à mão: node central/rodar-testes.mjs
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const BATERIAS = [
  ['central', 'central', ['--test', 'teste/']],
  ['chat', 'chat', ['teste/testar.mjs']],
  ['inglês (regras)', 'chat', ['--test', 'teste/ingles.test.mjs']],
  ['Estúdio', 'estudio', ['--test', 'teste/']],
  ['plataforma', 'plataforma', ['--test', 'teste/']],
]
let falhas = 0
for (const [nome, pasta, args] of BATERIAS) {
  const t0 = Date.now()
  const r = spawnSync(process.execPath, args, { cwd: path.join(RAIZ, pasta), encoding: 'utf8', windowsHide: true, timeout: 10 * 60_000 })
  const ok = r.status === 0
  if (!ok) falhas++
  const resumo = (r.stdout ?? '').split('\n').filter((l) => /passaram|^ℹ (pass|fail) |FALHOU|^✖/.test(l)).slice(-4).join(' | ')
  console.log(`${ok ? 'ok    ' : 'FALHOU'} ${nome} (${Math.round((Date.now() - t0) / 1000)} s) ${resumo}`)
}
console.log(falhas ? `${falhas} bateria(s) falharam.` : 'Todas as baterias passaram.')
process.exit(falhas ? 1 : 0)
