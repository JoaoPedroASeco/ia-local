// Planejador: para cada modelo do catálogo, calcula as configurações que cabem neste hardware
// (ou num hardware imaginado, para simular um upgrade). Não carrega modelo nenhum.
//
// Para cada contexto e cada tamanho de lote físico (ub), acha o menor número de camadas de
// especialistas na RAM (modelos MoE) ou o maior número de camadas na placa (modelos densos)
// que cabe no orçamento da placa, usando a estimativa do llama-fit-params.
//
// Uso:
//   node planejar.mjs                      (este PC, salva o plano)
//   node planejar.mjs --vram 24576 --reserva 300 --ram 65536   (simula uma 3090 só para IA e 64 GB)
//   node planejar.mjs --modelo qwen-35b --json

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { expandir } from '../raiz.mjs'
import { detectar, impressaoDigital } from './hardware.mjs'
import { lerGguf, resumoModelo } from './gguf.mjs'
import { criarEstimador } from './memoria.mjs'

export const AQUI = path.dirname(fileURLToPath(import.meta.url))
export const UBS = [512, 1024, 2048, 4096]

export function carregarConfig() {
  const cfg = expandir(JSON.parse(fs.readFileSync(path.join(AQUI, 'config.json'), 'utf8')))
  cfg.llamaDir = path.join(cfg.llama.pasta, cfg.llama.build)
  return cfg
}
export function carregarCatalogo() {
  return expandir(JSON.parse(fs.readFileSync(path.join(AQUI, 'catalogo.json'), 'utf8')).modelos)
}

/**
 * Opções do llama-server que são do modelo (campo "extra" do catálogo), por exemplo a tabela Engram do
 * Qwen4 na RAM: { "override-tensor": "per_layer_token_embd=CPU" }. Entram em tudo que sobe o modelo:
 * serviço, estimativa de memória, ajuste, portão e prova rápida.
 */
export function extraArgs(modelo, { soMemoria = false } = {}) {
  // O llama-fit-params só aceita as opções que mudam onde os pesos ficam (recusa --spec-type, por exemplo).
  const MEMORIA = new Set(['override-tensor', 'lazy-mode', 'ple'])
  return Object.entries(modelo?.extra ?? {}).filter(([k]) => !soMemoria || MEMORIA.has(k)).flatMap(([k, v]) => [`--${k}`, String(v)])
}

function buscaBinaria(lo, hi, cabe) {
  // menor x em [lo, hi] com cabe(x) verdadeiro, sabendo que cabe é monótona crescente; null se nenhum
  if (!cabe(hi)) return null
  while (lo < hi) {
    const m = Math.floor((lo + hi) / 2)
    if (cabe(m)) hi = m
    else lo = m + 1
  }
  return lo
}

export function planejarModelo({ modelo, estimador, orcamentoPlacaMiB, ramMiB, reservaRamMiB, ubs = UBS }) {
  const resumo = resumoModelo(lerGguf(modelo.arquivo))
  const moe = resumo.especialistas > 0
  const candidatos = []
  for (const ctx of modelo.contextos) {
    for (const ub of ubs) {
      const base = { modelo: modelo.arquivo, ctx, ub, b: Math.max(ub, 2048), ctk: 'q8_0', ctv: 'q8_0', fa: 'on', ...(modelo.extra ? { extra: extraArgs(modelo, { soMemoria: true }) } : {}) }
      let escolha = null
      if (moe) {
        // Menos camadas de especialistas na RAM = mais rápido; a função "cabe" cresce com ncmoe.
        const est = (n) => estimador.estimar({ ...base, ngl: 99, ncmoe: n })
        const n = buscaBinaria(0, resumo.camadas, (x) => est(x).placaMiB <= orcamentoPlacaMiB)
        if (n !== null) escolha = { ncmoe: n, ngl: 99, ...est(n) }
      } else {
        // Denso: mais camadas na placa = mais rápido; procura o maior ngl que cabe.
        const est = (n) => estimador.estimar({ ...base, ngl: n })
        const total = resumo.camadas + 1
        const k = buscaBinaria(0, total, (x) => est(total - x).placaMiB <= orcamentoPlacaMiB)
        if (k !== null) escolha = { ngl: total - k, ...est(total - k) }
      }
      if (!escolha) { candidatos.push({ ctx, ub, cabe: false, motivo: 'não cabe na placa nem com tudo na RAM' }); continue }
      // Tensores lidos do disco sob demanda (--lazy-mode, padrão "auto": os maiores que 4 GiB, como a tabela
      // Engram do Qwen4) não ficam na RAM, mas o llama-fit-params os conta. O catálogo diz quanto descontar.
      const sobDemanda = modelo.ramSobDemandaMiB ?? 0
      const cabeRam = escolha.hostMiB - sobDemanda + reservaRamMiB <= ramMiB
      candidatos.push({
        ctx, ub, b: base.b,
        ncmoe: escolha.ncmoe, ngl: escolha.ngl,
        placaMiB: escolha.placaMiB, hostMiB: escolha.hostMiB, ...(sobDemanda ? { sobDemandaMiB: sobDemanda } : {}),
        cabe: cabeRam,
        motivo: cabeRam ? null : `pede ${escolha.hostMiB - sobDemanda} MiB de RAM${sobDemanda ? ` (fora ${sobDemanda} lidos do disco)` : ''}; com a reserva de ${reservaRamMiB} passa de ${ramMiB}`,
      })
    }
  }
  return {
    id: modelo.id, nome: modelo.nome, arquivo: modelo.arquivo, moe,
    camadas: resumo.camadas, especialistas: resumo.especialistas, especialistasUsados: resumo.especialistasUsados,
    gib: +(resumo.bytesTotal / 2 ** 30).toFixed(2), mtp: resumo.mtp,
    candidatos,
  }
}

// Orçamento da placa: total da(s) placa(s) menos o que o desktop ocupa e uma folga.
// O número vem do nvidia-smi (memória total), nunca da "memória livre" do CUDA: no Windows (WDDM)
// ela aparece quase toda livre mesmo com outro programa usando a placa.
export function orcamento(cfg, perfil, sim = {}) {
  const vram = sim.vram ?? perfil.placas.reduce((s, g) => s + g.vramMiB, 0)
  const reserva = sim.reserva ?? cfg.memoria.reservaDesktopMiB
  const ram = sim.ram ?? perfil.ram.totalMiB
  return { vramMiB: vram, reservaDesktopMiB: reserva, margemMiB: cfg.memoria.margemMiB, orcamentoPlacaMiB: vram - reserva - cfg.memoria.margemMiB, ramMiB: ram, reservaRamMiB: cfg.memoria.reservaRamMiB }
}

export function planejar({ cfg, perfil, sim = {}, soModelo } = {}) {
  cfg ??= carregarConfig()
  perfil ??= detectar({ llamaDir: cfg.llamaDir })
  const orc = orcamento(cfg, perfil, sim)
  const estimador = criarEstimador({ llamaDir: cfg.llamaDir, cacheArquivo: path.join(cfg.estado, 'cache', `fit-${cfg.llama.build}.json`) })
  const modelos = carregarCatalogo().filter((m) => !soModelo || m.id === soModelo).filter((m) => fs.existsSync(m.arquivo))
  return {
    quando: new Date().toISOString(),
    build: cfg.llama.build,
    impressao: Object.keys(sim).length ? `simulado-${sim.vram ?? 'x'}-${sim.ram ?? 'x'}` : impressaoDigital(perfil),
    hardware: { cpu: perfil.cpu.nome, ram: `${Math.round(orc.ramMiB / 1024)} GiB`, placas: perfil.placas.map((g) => `${g.nome} ${g.vramMiB} MiB`) },
    ...orc,
    modelos: modelos.map((m) => planejarModelo({ modelo: m, estimador, orcamentoPlacaMiB: orc.orcamentoPlacaMiB, ramMiB: orc.ramMiB, reservaRamMiB: orc.reservaRamMiB })),
  }
}

function argumentos(argv) {
  const a = {}
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) a[argv[i].slice(2)] = true; else { a[argv[i].slice(2)] = v; i++ } }
  return a
}

if (process.argv[1]?.endsWith('planejar.mjs')) {
  const a = argumentos(process.argv.slice(2))
  const sim = {}
  if (a.vram) sim.vram = Number(a.vram)
  if (a.ram) sim.ram = Number(a.ram)
  if (a.reserva) sim.reserva = Number(a.reserva)
  const cfg = carregarConfig()
  const plano = planejar({ cfg, sim, soModelo: a.modelo })
  // Só grava o plano do hardware com todos os modelos: com --modelo, gravar deixaria o serviço sem a
  // configuração dos outros (aconteceu em 19/12/2026). Simulação também não grava.
  if (!Object.keys(sim).length && !a.modelo) {
    const dir = path.join(cfg.estado, 'planos')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `${plano.impressao}.json`), JSON.stringify(plano, null, 2))
  }
  if (a.json) { console.log(JSON.stringify(plano, null, 2)); process.exit(0) }
  console.log(`Hardware: ${plano.hardware.cpu}, ${plano.hardware.ram} de RAM, ${plano.hardware.placas.join(' + ') || 'sem placa NVIDIA'}${Object.keys(sim).length ? ' (simulado)' : ''}`)
  console.log(`Orçamento da placa: ${plano.orcamentoPlacaMiB} MiB (${plano.vramMiB} menos ${plano.reservaDesktopMiB} do desktop e ${plano.margemMiB} de folga)\n`)
  for (const m of plano.modelos) {
    console.log(`${m.id} — ${m.nome} (${m.gib} GiB, ${m.moe ? `MoE ${m.especialistasUsados}/${m.especialistas}` : 'denso'}, ${m.camadas} camadas${m.mtp ? ', com MTP' : ''})`)
    for (const c of m.candidatos) {
      if (c.ncmoe === undefined && c.ngl === undefined) { console.log(`  ctx ${c.ctx / 1024}k ub ${c.ub}: ${c.motivo}`); continue }
      const onde = m.moe ? `${m.camadas - c.ncmoe} de ${m.camadas} camadas de especialistas na placa` : `${c.ngl} de ${m.camadas + 1} camadas na placa`
      console.log(`  ctx ${String(c.ctx / 1024).padStart(3)}k ub ${String(c.ub).padStart(4)}: ${onde}; placa ${c.placaMiB} MiB, RAM ${c.hostMiB - (c.sobDemandaMiB ?? 0)} MiB${c.sobDemandaMiB ? ` (+${c.sobDemandaMiB} lidos do disco sob demanda)` : ''}${c.cabe ? '' : ` — ${c.motivo}`}`)
    }
  }
}
