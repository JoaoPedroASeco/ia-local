// Perfil do hardware deste PC: placas de vídeo, RAM, CPU e disco.
// O planejador usa o perfil para dividir o modelo entre placa e RAM; a impressão digital
// (hash das peças) muda quando uma peça muda, e aí a plataforma refaz o ajuste sozinha.
//
// Uso direto: node hardware.mjs   (imprime o perfil em JSON)

import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import os from 'node:os'

function rodar(cmd, args, timeout = 20_000) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout })
  return { ok: r.status === 0, out: r.stdout ?? '', err: r.stderr ?? '' }
}

// Placas NVIDIA: o nvidia-smi dá memória, PCIe e banda (pelo clock da memória).
function placasNvidia() {
  const campos = ['index', 'name', 'uuid', 'memory.total', 'memory.used', 'memory.free', 'pcie.link.gen.max', 'pcie.link.width.max', 'pcie.link.gen.current', 'pcie.link.width.current', 'power.limit', 'driver_version', 'compute_cap']
  const r = rodar('nvidia-smi', [`--query-gpu=${campos.join(',')}`, '--format=csv,noheader,nounits'])
  if (!r.ok) return []
  return r.out.trim().split(/\r?\n/).filter(Boolean).map((linha) => {
    const v = linha.split(',').map((s) => s.trim())
    const num = (i) => (Number.isFinite(Number(v[i])) ? Number(v[i]) : null)
    return {
      fabricante: 'NVIDIA', indice: num(0), nome: v[1], uuid: v[2],
      vramMiB: num(3), vramUsadaMiB: num(4), vramLivreMiB: num(5),
      pcie: { geracaoMax: num(6), larguraMax: num(7), geracaoAtual: num(8), larguraAtual: num(9) },
      potenciaW: num(10), driver: v[11], computeCap: v[12],
      bandaGBs: bandaConhecida(v[1], num(3)),
    }
  })
}

// Banda de memória das placas mais comuns (GB/s, ficha do fabricante). Serve só para a estimativa
// de velocidade; a decisão de onde pôr cada peso vem do llama-fit-params, que mede de verdade.
const BANDAS = [
  [/RTX 5090/i, 1792], [/RTX 5080/i, 960], [/RTX 5070 Ti/i, 896], [/RTX 5070\b/i, 672], [/RTX 5060 Ti/i, 448], [/RTX 5060\b/i, 448],
  [/RTX 4090/i, 1008], [/RTX 4080/i, 717], [/RTX 4070 Ti Super/i, 672], [/RTX 4070 Ti/i, 504], [/RTX 4070/i, 504], [/RTX 4060 Ti/i, 288], [/RTX 4060\b/i, 272],
  [/RTX 3090/i, 936], [/RTX 3080 Ti/i, 912], [/RTX 3080/i, 760], [/RTX 3070/i, 448], [/RTX 3060 Ti/i, 448], [/RTX 3060\b/i, 360],
]
function bandaConhecida(nome, vramMiB) {
  // A RTX 3060 de 8 GB tem barramento de 128 bits (240 GB/s); a de 12 GB, 192 bits (360 GB/s). Mesmo nome.
  if (/RTX 3060\b/i.test(nome) && !/Ti/i.test(nome) && vramMiB && vramMiB <= 8192) return 240
  for (const [re, gbs] of BANDAS) if (re.test(nome)) return gbs
  return null
}

// Resto do sistema pelo WMI, numa chamada só do PowerShell (≈1 s).
function sistemaWindows() {
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1 Name,NumberOfCores,NumberOfLogicalProcessors,MaxClockSpeed',
    '$ram = @(Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,ConfiguredClockSpeed,Speed,PartNumber,DeviceLocator)',
    '$vid = @(Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion,VideoProcessor)',
    '$os = Get-CimInstance Win32_OperatingSystem | Select-Object TotalVisibleMemorySize,FreePhysicalMemory,Caption,BuildNumber',
    '$disco = @(Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID,Size,FreeSpace)',
    '[pscustomobject]@{ cpu = $cpu; ram = $ram; video = $vid; os = $os; discos = $disco } | ConvertTo-Json -Depth 4 -Compress',
  ].join('; ')
  const r = rodar('powershell', ['-NoProfile', '-Command', script], 40_000)
  try { return JSON.parse(r.out) } catch { return null }
}

// Canais de memória da plataforma: desktop comum é dual channel, mesmo com 4 pentes.
function canaisDaPlataforma(nomeCpu) {
  if (/Threadripper PRO/i.test(nomeCpu)) return 8
  if (/Threadripper/i.test(nomeCpu)) return 4
  if (/EPYC 9|EPYC 8/i.test(nomeCpu)) return 12
  if (/EPYC/i.test(nomeCpu)) return 8
  if (/Xeon/i.test(nomeCpu)) return 6
  if (/Ryzen AI Max/i.test(nomeCpu)) return 4 // LPDDR5X de 256 bits
  return 2
}

export function detectar({ llamaDir } = {}) {
  const nvidia = placasNvidia()
  const sis = os.platform() === 'win32' ? sistemaWindows() : null
  const pentes = sis?.ram ?? []
  const mts = Math.max(0, ...pentes.map((p) => p.ConfiguredClockSpeed || p.Speed || 0))
  const nomeCpu = sis?.cpu?.Name?.trim() ?? os.cpus()[0]?.model ?? 'desconhecida'
  const canais = Math.min(canaisDaPlataforma(nomeCpu), Math.max(1, pentes.length))
  const outrasPlacas = (sis?.video ?? [])
    .filter((v) => !/NVIDIA/i.test(v.Name ?? ''))
    .map((v) => ({ fabricante: /AMD|Radeon/i.test(v.Name) ? 'AMD' : /Intel/i.test(v.Name) ? 'Intel' : 'outro', nome: v.Name, driver: v.DriverVersion, integrada: /Radeon\(TM\) Graphics|UHD|Iris|Radeon Graphics/i.test(v.Name ?? '') }))
  // O que o próprio llama.cpp enxerga (memória livre de verdade, na visão do backend).
  let dispositivosLlama = []
  if (llamaDir) {
    const r = rodar(`${llamaDir}\\llama-server.exe`, ['--list-devices'])
    dispositivosLlama = (r.out + r.err).split(/\r?\n/).map((l) => /^\s+(\S+): (.+) \((\d+) MiB, (\d+) MiB free\)/.exec(l)).filter(Boolean)
      .map((m) => ({ id: m[1], nome: m[2], totalMiB: Number(m[3]), livreMiB: Number(m[4]) }))
  }
  const totalRamMiB = sis?.os?.TotalVisibleMemorySize ? Math.round(sis.os.TotalVisibleMemorySize / 1024) : Math.round(os.totalmem() / 2 ** 20)
  const livreRamMiB = sis?.os?.FreePhysicalMemory ? Math.round(sis.os.FreePhysicalMemory / 1024) : Math.round(os.freemem() / 2 ** 20)
  return {
    quando: new Date().toISOString(),
    sistema: sis?.os ? `${sis.os.Caption} (build ${sis.os.BuildNumber})` : `${os.type()} ${os.release()}`,
    cpu: {
      nome: nomeCpu,
      nucleos: sis?.cpu?.NumberOfCores ?? os.cpus().length,
      threads: sis?.cpu?.NumberOfLogicalProcessors ?? os.cpus().length,
      // Zen 4 e posteriores, e Intel de servidor, têm AVX-512 (o llama.cpp escolhe a biblioteca sozinho).
      avx512: /Ryzen \d 7\d{3}|Ryzen \d 9\d{3}|Ryzen AI|EPYC 9|Xeon/i.test(nomeCpu),
    },
    ram: {
      totalMiB: totalRamMiB,
      livreMiB: livreRamMiB,
      pentes: pentes.map((p) => ({ gib: Math.round(Number(p.Capacity) / 2 ** 30), mts: p.ConfiguredClockSpeed || p.Speed, peca: p.PartNumber?.trim(), slot: p.DeviceLocator })),
      mts,
      canais,
      // Banda teórica: MT/s × 8 bytes × canais. Na prática o llama.cpp aproveita 60–80% disso.
      bandaTeoricaGBs: mts ? Math.round((mts * 8 * canais) / 1000) : null,
    },
    placas: nvidia,
    outrasPlacas,
    dispositivosLlama,
    discos: (sis?.discos ?? []).map((d) => ({ unidade: d.DeviceID, totalGiB: Math.round(d.Size / 2 ** 30), livreGiB: Math.round(d.FreeSpace / 2 ** 30) })),
  }
}

// Impressão digital: só o que muda quando uma peça muda (não a memória livre do momento).
export function impressaoDigital(p) {
  const pecas = {
    cpu: p.cpu.nome,
    ramMiB: Math.round(p.ram.totalMiB / 1024) * 1024,
    mts: p.ram.mts,
    placas: p.placas.map((g) => `${g.nome}|${g.vramMiB}`),
  }
  return crypto.createHash('sha256').update(JSON.stringify(pecas)).digest('hex').slice(0, 12)
}

if (process.argv[1]?.endsWith('hardware.mjs')) {
  const perfil = detectar({ llamaDir: process.argv[2] })
  console.log(JSON.stringify({ ...perfil, impressao: impressaoDigital(perfil) }, null, 2))
}
