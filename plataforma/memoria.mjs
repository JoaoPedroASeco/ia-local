// Quanto de memória (placa e RAM) uma configuração do llama-server vai pedir, sem carregar o modelo.
// Usa o llama-fit-params do próprio llama.cpp (--fit-print on), que conhece cada arquitetura.
// Cada consulta leva ~3–4 s; o resultado fica guardado em disco por build, arquivo e argumentos.

import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export function criarEstimador({ llamaDir, cacheArquivo }) {
  const exe = path.join(llamaDir, 'llama-fit-params.exe')
  if (!fs.existsSync(exe)) throw new Error(`llama-fit-params não encontrado em ${llamaDir}`)
  let cache = {}
  try { cache = JSON.parse(fs.readFileSync(cacheArquivo, 'utf8')) } catch {}
  const salvar = () => { fs.mkdirSync(path.dirname(cacheArquivo), { recursive: true }); fs.writeFileSync(cacheArquivo, JSON.stringify(cache)) }

  // args: { modelo, ctx, ub, b, ncmoe, ngl, ctk, ctv, fa }
  function estimar(a) {
    const st = fs.statSync(a.modelo)
    const chave = crypto.createHash('sha256').update(JSON.stringify([llamaDir, a.modelo, st.size, st.mtimeMs, a])).digest('hex').slice(0, 20)
    if (cache[chave]) return cache[chave]
    const args = ['-m', a.modelo, '-c', String(a.ctx), '-fa', a.fa ?? 'on', '-ctk', a.ctk ?? 'q8_0', '-ctv', a.ctv ?? 'q8_0', '-ub', String(a.ub), '-b', String(a.b ?? Math.max(a.ub, 2048)), '-fitp', 'on']
    if (a.ngl !== undefined) args.push('-ngl', String(a.ngl))
    if (a.ncmoe !== undefined) args.push('--n-cpu-moe', String(a.ncmoe))
    if (a.extra?.length) args.push(...a.extra) // opções do modelo no catálogo (planejar.mjs, extraArgs)
    const r = spawnSync(exe, args, { encoding: 'utf8', windowsHide: true, timeout: 120_000 })
    const linhas = (r.stdout ?? '').trim().split(/\r?\n/)
    const dispositivos = {}
    for (const l of linhas) {
      const m = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(l.trim())
      if (m) dispositivos[m[1]] = { modelo: Number(m[2]), contexto: Number(m[3]), compute: Number(m[4]), total: Number(m[2]) + Number(m[3]) + Number(m[4]) }
    }
    if (!Object.keys(dispositivos).length) throw new Error(`llama-fit-params não devolveu estimativa (${r.status}): ${(r.stderr ?? '').split(/\r?\n/).slice(-5).join(' | ')}`)
    const placa = Object.entries(dispositivos).filter(([k]) => k !== 'Host')
    const res = {
      placaMiB: placa.reduce((s, [, v]) => s + v.total, 0),
      hostMiB: dispositivos.Host?.total ?? 0,
      dispositivos,
    }
    cache[chave] = res
    salvar()
    return res
  }
  return { estimar }
}
