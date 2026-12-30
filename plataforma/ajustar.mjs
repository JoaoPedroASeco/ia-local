// Ajuste medido: sobe o llama-server em cada configuração que o plano diz que cabe, mede como um
// agente de código usa (lê um prompt de 32k, depois mais 3k, e gera) e escolhe a mais rápida.
// Grava em ajustes/<impressão do hardware>/<modelo>.json, que o presets.mjs usa no lugar da estimativa.
//
// Duas passadas:
//   1. as configurações do plano (estimadas pelo llama-fit-params);
//   2. para MoE, medição direta do que a estimativa errou: lotes que ela recusou (ub 4096 pedia 6.962 MiB
//      pela estimativa e usou 4.454 em 16/12) e, nos dois maiores lotes que cabem, a folga medida da
//      placa usada de dois jeitos: cache de especialistas (--moe-cache-mib) ou camadas inteiras na placa.
//      Nada que passe do orçamento entra na escolha.
//
// Mede pelo servidor (o caminho que os agentes usam), não pelo llama-bench, que não tem as opções
// do servidor (cache de especialistas, slots, checkpoints).
//
// Precisa da placa livre: recusa começar com jogo aberto ou com outro llama-server deste PC no ar,
// e para (código 3) se um jogo abrir no meio. Espera o Ollama do gerenciador soltar a memória.
//
// Uso:
//   node ajustar.mjs [--modelo qwen-35b] [--forcar] [--sem-refino]

import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { AQUI, UBS, carregarConfig, carregarCatalogo, planejar, orcamento, extraArgs } from './planejar.mjs'
import { detectar, impressaoDigital } from './hardware.mjs'
import { lerAjuste } from './presets.mjs'
import { lerGguf, resumoModelo } from './gguf.mjs'
import { jogoAberto } from './jogos.mjs'
import { CONTAR_LLAMA_SERVER } from '../raiz.mjs'

const agora = () => new Date().toTimeString().slice(0, 8)

function outrosLlamaServer() {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', CONTAR_LLAMA_SERVER], { encoding: 'utf8', windowsHide: true })
  return Number((r.stdout ?? '0').trim()) || 0
}

// Segundos por token gerado num agente, contando a leitura: lidosPorGerado/pp + 1/tg. Menor é melhor.
// lidosPorGerado vem da prova difícil de 16/12: 8,5 a 8,9 tokens lidos por gerado no Pi e 11,6 na média dos
// três agentes (o 20 das quatro primeiras execuções superestimava a leitura).
// A geração é medida com pedidos que terminam sozinhos (cenário geracaoNatural): a geração forçada do cenário
// "agente" (256 tokens com ignore_eos) deu +7% ao cache de especialistas, que não apareceu com texto natural.
export const custo = (m, lidosPorGerado) => (m.pp && m.tg ? lidosPorGerado / m.pp + 1 / m.tg : Infinity)

export function argsDe(c) {
  const a = ['-c', String(c.ctx), '-ngl', String(c.ngl ?? 99), '-ub', String(c.ub), '-b', String(c.b ?? Math.max(c.ub, 2048)), '-np', String(c.np ?? 1)]
  if (c.ncmoe !== undefined) a.push('--n-cpu-moe', String(c.ncmoe))
  if (c.moeCacheMib) a.push('--moe-cache-mib', String(c.moeCacheMib))
  if (c.moeCacheMib && c.moeCpuShare !== undefined) a.push('--moe-cache-cpu-share', String(c.moeCpuShare))
  return a
}

// Candidatos da segunda passada, a partir de uma medição e da folga real que ela deixou.
// Segunda passada para MoE, a partir de uma medição (um lote, um contexto): o que fazer com a folga
// MEDIDA da placa. Duas opções, porque nenhuma ganha sempre: (a) todos os especialistas na RAM e a
// folga como cache de especialistas; (b) a folga como camadas inteiras na placa.
export function refinos(base, { orcamentoPlacaMiB, camadaMiB, camadas }) {
  if (base.ncmoe === undefined || base.moeCacheMib) return []
  const usoTudoNaRam = base.usoPlacaMiB - (camadas - base.ncmoe) * camadaMiB
  const folga = orcamentoPlacaMiB - usoTudoNaRam
  const comum = { ctx: base.ctx, ub: base.ub, b: base.b, ngl: base.ngl ?? 99 }
  const out = []
  const cache = Math.floor((folga - 256) / 256) * 256
  if (cache >= 512) out.push({ ...comum, ncmoe: camadas, moeCacheMib: cache, refino: `tudo na RAM + cache de especialistas ${cache} MiB` })
  const n = Math.min(camadas, Math.floor((folga - 128) / camadaMiB))
  if (n >= 1 && camadas - n !== base.ncmoe) out.push({ ...comum, ncmoe: camadas - n, refino: `${n} camadas de especialistas na placa` })
  return out
}

// Tamanho de uma camada de especialistas na placa: pela diferença entre duas medições do mesmo lote e
// contexto, ou pelo arquivo do modelo (+5%).
export function tamanhoCamada(medicoes, doArquivoMiB) {
  for (const a of medicoes) for (const b of medicoes) {
    if (a !== b && a.ctx === b.ctx && a.ub === b.ub && !a.moeCacheMib && !b.moeCacheMib && a.ncmoe > b.ncmoe && a.usoPlacaMiB && b.usoPlacaMiB) {
      const v = (b.usoPlacaMiB - a.usoPlacaMiB) / (a.ncmoe - b.ncmoe)
      if (v > doArquivoMiB * 0.7 && v < doArquivoMiB * 1.3) return Math.ceil(v)
    }
  }
  return Math.ceil(doArquivoMiB * 1.05)
}

export async function ajustar({ cfg, soModelo, forcar = false, refinar = true, log = console.log }) {
  cfg ??= carregarConfig()
  const { medirConfig, textoDeCodigo } = await import('./medir.mjs')
  const perfil = detectar({ llamaDir: cfg.llamaDir })
  const impressao = impressaoDigital(perfil)
  const orc = orcamento(cfg, perfil)
  const jogo = await jogoAberto(cfg.jogos)
  if (jogo) return { codigo: 3, motivo: `jogo aberto (${jogo})` }
  if (outrosLlamaServer() > 0) return { codigo: 2, motivo: 'há um llama-server deste PC no ar; o ajuste mediria errado' }
  const planoArquivo = path.join(cfg.estado, 'planos', `${impressao}.json`)
  let plano
  try { plano = JSON.parse(fs.readFileSync(planoArquivo, 'utf8')) } catch {
    log(`[${agora()}] sem plano para o hardware ${impressao}; calculando...`)
    plano = planejar({ cfg, perfil })
    fs.mkdirSync(path.dirname(planoArquivo), { recursive: true })
    fs.writeFileSync(planoArquivo, JSON.stringify(plano, null, 2))
  }
  const texto = textoDeCodigo()
  const catalogo = carregarCatalogo().filter((m) => !soModelo || m.id === soModelo)
  const feitos = []
  const falhas = []
  for (const m of catalogo) {
    const pm = plano.modelos.find((x) => x.id === m.id)
    if (!pm) continue
    if (!forcar && lerAjuste(impressao, m.id)?.build === cfg.llama.build) { log(`[${agora()}] ${m.id}: já ajustado para este hardware e build`); continue }
    const resumo = resumoModelo(lerGguf(m.arquivo))
    const medicoes = []
    const medir = async (c) => {
      const r = await medirConfig({ cfg, nome: `ajuste-${m.id}-${c.ctx}-${c.ub}-${c.ncmoe ?? c.ngl}${c.moeCacheMib ? `-cache${c.moeCacheMib}` : ''}`, modelo: m.arquivo, args: [...argsDe(c), ...extraArgs(m)], cenarios: ['agente', 'geracaoNatural'], texto, log })
      if (r.interrompido) return { parar: r.interrompido }
      const med = { ...c, pp: r.agente?.leituraIncremental, ppFrio: r.agente?.leituraFria, tg: r.geracaoNatural?.geracao ?? r.agente?.geracao, usoPlacaMiB: r.usoPlacaMiB, ramPrivadaMiB: r.memoria?.privadaMiB, erro: r.erro }
      med.custo = r.erro ? Infinity : custo(med, cfg.objetivo.lidosPorGerado)
      med.cabe = !r.erro && r.usoPlacaMiB <= orc.orcamentoPlacaMiB
      medicoes.push(med)
      const desc = pm.moe ? `ncmoe ${c.ncmoe}${c.moeCacheMib ? ` cache ${c.moeCacheMib}` : ''}` : `ngl ${c.ngl}`
      log(`[${agora()}]   ctx ${c.ctx / 1024}k ub ${c.ub} ${desc}: ${r.erro ?? `lê ${med.pp?.toFixed(0)} t/s, gera ${med.tg?.toFixed(1)} t/s, placa +${r.usoPlacaMiB} MiB${c.placaMiB ? ` (estimado ${c.placaMiB})` : ''}${med.cabe ? '' : ' — passa do orçamento'}`}`)
      return med
    }
    const candidatos = pm.candidatos.filter((c) => c.cabe && (c.ncmoe !== undefined || c.ngl !== undefined))
    log(`[${agora()}] ${m.id}: ${candidatos.length} configurações do plano; orçamento da placa ${orc.orcamentoPlacaMiB} MiB`)
    for (const c of candidatos) { const r = await medir(c); if (r.parar) return { codigo: 3, motivo: r.parar } }
    if (refinar && pm.moe) {
      const mede = async (c, motivo) => {
        if (medicoes.some((x) => x.ctx === c.ctx && x.ub === c.ub && x.ncmoe === c.ncmoe && (x.moeCacheMib ?? 0) === (c.moeCacheMib ?? 0))) return {}
        log(`[${agora()}]   ${motivo}`)
        return medir(c)
      }
      for (const ctx of m.contextos) {
        // 1. Lotes que o plano recusou pela estimativa: medir de verdade, com todos os especialistas na RAM.
        for (const ub of UBS) {
          if (medicoes.some((x) => x.ctx === ctx && x.ub === ub)) continue
          const r = await mede({ ctx, ub, b: Math.max(ub, 2048), ngl: 99, ncmoe: resumo.camadas }, `ctx ${ctx / 1024}k ub ${ub}: a estimativa disse que não cabe; medindo`)
          if (r.parar) return { codigo: 3, motivo: r.parar }
        }
        // 2. Nos dois maiores lotes que cabem: cache de especialistas ou camadas na placa, com a folga medida.
        const camadaMiB = tamanhoCamada(medicoes, (resumo.bytesPorGrupo.especialistas ?? 0) / Math.max(1, resumo.camadas) / 2 ** 20)
        const lotes = [...new Set(medicoes.filter((x) => x.ctx === ctx && x.cabe && !x.moeCacheMib).map((x) => x.ub))].sort((a, b) => b - a).slice(0, 2)
        for (const ub of lotes) {
          const base = medicoes.filter((x) => x.ctx === ctx && x.ub === ub && x.cabe && !x.moeCacheMib).sort((a, b) => b.ncmoe - a.ncmoe)[0]
          for (const c of refinos(base, { orcamentoPlacaMiB: orc.orcamentoPlacaMiB, camadaMiB, camadas: resumo.camadas })) {
            const r = await mede(c, `refino de ctx ${ctx / 1024}k ub ${ub}: ${c.refino} (camada = ${camadaMiB} MiB)`)
            if (r.parar) return { codigo: 3, motivo: r.parar }
          }
        }
      }
    }
    const validas = medicoes.filter((x) => x.cabe && Number.isFinite(x.custo))
    if (!validas.length) { log(`[${agora()}] ${m.id}: nenhuma medição válida`); falhas.push(m.id); continue }
    const porCtx = {}
    for (const x of validas) if (!porCtx[x.ctx] || x.custo < porCtx[x.ctx].custo) porCtx[x.ctx] = x
    const escolhido = porCtx[m.contextos[0]] ?? validas.sort((a, b) => a.custo - b.custo)[0]
    // O --moe-cache-cpu-share não é varrido aqui: é medido à parte (suítes cpushare do medir.mjs) e
    // escolhido por quem decide. Um ajuste novo herda o valor do anterior quando o escolhido usa o cache.
    const anterior = lerAjuste(impressao, m.id)?.escolhido
    const cpuShare = (v) => (v.moeCacheMib && anterior?.moeCpuShare !== undefined ? anterior.moeCpuShare : undefined)
    const campos = (v) => ({ ctx: v.ctx, ub: v.ub, b: v.b, ncmoe: v.ncmoe, ngl: v.ngl, moeCacheMib: v.moeCacheMib, moeCpuShare: cpuShare(v), pp: v.pp, tg: v.tg, custo: v.custo, usoPlacaMiB: v.usoPlacaMiB })
    if (cpuShare(escolhido) !== undefined) log(`[${agora()}] ${m.id}: mantém --moe-cache-cpu-share ${cpuShare(escolhido)} do ajuste anterior (medido à parte; as medições acima foram sem ele)`)
    const resultado = {
      quando: new Date().toISOString(), build: cfg.llama.build, impressao, hardware: plano.hardware,
      orcamentoPlacaMiB: orc.orcamentoPlacaMiB, lidosPorGerado: cfg.objetivo.lidosPorGerado, metodo: 'llama-server: leitura no cenário agente (32k + 3k), geração natural (8 pedidos de agente a 8k e 24k)',
      escolhido: campos(escolhido),
      melhorPorContexto: Object.fromEntries(Object.entries(porCtx).map(([k, v]) => [k, campos(v)])),
      medicoes,
    }
    const dir = path.join(AQUI, 'ajustes', impressao)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, `${m.id}.json`), JSON.stringify(resultado, null, 2))
    log(`[${agora()}] ${m.id}: escolhido ctx ${escolhido.ctx / 1024}k ub ${escolhido.ub} ${pm.moe ? `ncmoe ${escolhido.ncmoe}${escolhido.moeCacheMib ? ` cache ${escolhido.moeCacheMib}` : ''}` : `ngl ${escolhido.ngl}`} (lê ${escolhido.pp.toFixed(0)}, gera ${escolhido.tg.toFixed(1)} t/s, placa +${escolhido.usoPlacaMiB} MiB)`)
    feitos.push(m.id)
  }
  // Sem nenhuma medição válida o ajuste falhou (antes saía com 0 e a rodada da madrugada marcava "passou").
  return { codigo: falhas.length ? 1 : 0, feitos, falhas, impressao, motivo: falhas.length ? `nenhuma medição válida para ${falhas.join(', ')}` : undefined }
}

function argumentos(argv) {
  const a = {}
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) { const v = argv[i + 1]; if (v === undefined || v.startsWith('--')) a[argv[i].slice(2)] = true; else { a[argv[i].slice(2)] = v; i++ } }
  return a
}

if (process.argv[1]?.endsWith('ajustar.mjs')) {
  const a = argumentos(process.argv.slice(2))
  const r = await ajustar({ soModelo: a.modelo, forcar: Boolean(a.forcar), refinar: !a['sem-refino'] })
  if (r.motivo) console.log(`ajuste não feito: ${r.motivo}`)
  process.exit(r.codigo)
}
