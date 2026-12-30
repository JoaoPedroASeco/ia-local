// Procura um jogo aberto sem travar o processo (chamada assíncrona ao PowerShell, ~0,5–1 s).
// Vale um processo da lista ou qualquer executável dentro de uma pasta da lista (steamapps\common).

import { spawn } from 'node:child_process'

export function jogoAberto({ processos = [], pastas = [] } = {}) {
  const nomes = processos.map((p) => `'${p.replace(/'/g, "''")}'`).join(',')
  const padroes = pastas.map((p) => p.replace(/\\/g, '\\\\').replace(/'/g, "''")).join('|')
  const filtro = padroes
    ? `$n -contains $_.ProcessName -or ($_.Path -and $_.Path -match '${padroes}')`
    : '$n -contains $_.ProcessName'
  const script = `$n = @(${nomes}); Get-Process | Where-Object { ${filtro} } | Select-Object -First 1 -ExpandProperty ProcessName`
  return new Promise((resolve) => {
    const p = spawn('powershell', ['-NoProfile', '-Command', script], { windowsHide: true })
    let out = ''
    p.stdout.on('data', (d) => { out += d })
    const t = setTimeout(() => { p.kill(); resolve(null) }, 30_000)
    p.on('exit', () => { clearTimeout(t); resolve(out.trim() || null) })
    p.on('error', () => { clearTimeout(t); resolve(null) })
  })
}
