// Testes do planejador, do leitor de GGUF e da escolha de configuração, sem placa.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { RAIZ } from '../../raiz.mjs'
import { planejarModelo } from '../planejar.mjs'
import { escolhaInicial } from '../presets.mjs'
import { lerGguf, resumoModelo } from '../gguf.mjs'
import { custo } from '../ajustar.mjs'

const ARQ_35B = path.join(RAIZ, 'models', 'qwen3.6-35b-a3b', 'Qwen3.6-35B-A3B-UD-Q3_K_M.gguf')
const temModelo = fs.existsSync(ARQ_35B)

// Estimador falso com os números que o llama-fit-params deu para o 35B neste PC.
function estimadorFalso() {
  const chamadas = []
  return {
    chamadas,
    estimar(a) {
      chamadas.push(a)
      const compute = { 512: 537, 1024: 1074, 2048: 2148, 4096: 4296 }[a.ub]
      const contexto = a.ctx === 65536 ? 745 : 1425
      const especialistasNaPlaca = 40 - (a.ncmoe ?? 0)
      return { placaMiB: 1921 + contexto + compute + especialistasNaPlaca * 354, hostMiB: 13899 - especialistasNaPlaca * 354 + 320 }
    },
  }
}

test('GGUF do 35B: MoE 8 de 256, 10 camadas com KV, sem MTP', { skip: !temModelo && 'modelo não está neste PC' }, () => {
  const r = resumoModelo(lerGguf(ARQ_35B))
  assert.equal(r.arquitetura, 'qwen35moe')
  assert.equal(r.camadas, 40)
  assert.equal(r.especialistas, 256)
  assert.equal(r.especialistasUsados, 8)
  assert.equal(r.camadasComKv, 10)
  assert.equal(r.elementosKvPorToken, 10 * 2 * (256 + 256))
  assert.equal(r.mtp, false)
  assert.ok(r.bytesPorGrupo.especialistas / r.bytesTotal > 0.8, 'especialistas deveriam ser mais de 80% do arquivo')
})

test('planejador acha o menor número de camadas na RAM que cabe no orçamento', { skip: !temModelo && 'modelo não está neste PC' }, () => {
  const est = estimadorFalso()
  const p = planejarModelo({ modelo: { id: 'qwen-35b', arquivo: ARQ_35B, contextos: [65536] }, estimador: est, orcamentoPlacaMiB: 5632, ramMiB: 32768, reservaRamMiB: 8192, ubs: [512, 1024, 2048, 4096] })
  const por = Object.fromEntries(p.candidatos.map((c) => [c.ub, c]))
  // 5632 - 1921 - 745 - 2148 = 818 → 2 camadas (708); com ub 1024: 1892 → 5; ub 512: 2429 → 6
  assert.equal(por[2048].ncmoe, 38)
  assert.equal(por[1024].ncmoe, 35)
  assert.equal(por[512].ncmoe, 34)
  assert.equal(por[4096].cabe, false)
  for (const c of p.candidatos.filter((x) => x.cabe)) assert.ok(c.placaMiB <= 5632)
  // a busca binária não pode testar todos os valores
  assert.ok(est.chamadas.length < 4 * 12, `chamadas demais ao estimador: ${est.chamadas.length}`)
})

test('planejador marca quando falta RAM', { skip: !temModelo && 'modelo não está neste PC' }, () => {
  const p = planejarModelo({ modelo: { id: 'qwen-35b', arquivo: ARQ_35B, contextos: [65536] }, estimador: estimadorFalso(), orcamentoPlacaMiB: 5632, ramMiB: 16384, reservaRamMiB: 8192, ubs: [2048] })
  assert.equal(p.candidatos[0].cabe, false)
  assert.match(p.candidatos[0].motivo, /RAM/)
})

test('placa maior: o plano põe mais especialistas na placa (simulação de upgrade)', { skip: !temModelo && 'modelo não está neste PC' }, () => {
  const p = planejarModelo({ modelo: { id: 'qwen-35b', arquivo: ARQ_35B, contextos: [65536] }, estimador: estimadorFalso(), orcamentoPlacaMiB: 24576 - 300 - 512, ramMiB: 32768, reservaRamMiB: 8192, ubs: [2048] })
  assert.equal(p.candidatos[0].ncmoe, 0, 'numa placa de 24 GB o modelo inteiro deveria caber')
})

test('escolha sem medição: maior lote até 2048 que cabe, no primeiro contexto', () => {
  const plano = { candidatos: [
    { ctx: 65536, ub: 512, ncmoe: 34, cabe: true }, { ctx: 65536, ub: 1024, ncmoe: 35, cabe: true },
    { ctx: 65536, ub: 2048, ncmoe: 38, cabe: true }, { ctx: 65536, ub: 4096, cabe: false },
    { ctx: 131072, ub: 2048, ncmoe: 40, cabe: true },
  ] }
  assert.equal(escolhaInicial(plano).ub, 2048)
  assert.equal(escolhaInicial(plano).ctx, 65536)
  assert.equal(escolhaInicial(plano, 131072).ncmoe, 40)
})

test('custo de agente: leitura pesa pelo número de tokens lidos por gerado', () => {
  const rapidoLendo = { pp: 1500, tg: 22 }
  const rapidoGerando = { pp: 900, tg: 26 }
  // 20/1500 + 1/22 = 0,0588 s contra 20/900 + 1/26 = 0,0607 s: com 20 lidos por gerado, ler rápido ganha
  assert.ok(custo(rapidoLendo, 20) < custo(rapidoGerando, 20))
  // com 5 lidos por gerado, gerar rápido ganha
  assert.ok(custo(rapidoGerando, 5) < custo(rapidoLendo, 5))
  assert.equal(custo({ pp: 1000, tg: 20 }, 20), 20 / 1000 + 1 / 20)
  assert.equal(custo({ pp: null, tg: 20 }, 20), Infinity)
})

test('refino usa a folga medida: cache de especialistas ou camadas na placa', async () => {
  const { refinos, tamanhoCamada } = await import('../ajustar.mjs')
  // medido em 16/12: ub 2048 com todos os especialistas na RAM (ncmoe 40) usou 3.678 MiB; orçamento 5.632
  const r = refinos({ ctx: 65536, ub: 2048, b: 2048, ngl: 99, ncmoe: 40, usoPlacaMiB: 3678 }, { orcamentoPlacaMiB: 5632, camadaMiB: 372, camadas: 40 })
  assert.deepEqual(r.map((x) => [x.ncmoe, x.moeCacheMib ?? 0]), [[40, 1536], [36, 0]])
  // partindo de uma medição com 2 camadas na placa, a conta volta a todos na RAM antes de dividir a folga
  const r2 = refinos({ ctx: 65536, ub: 2048, ncmoe: 38, usoPlacaMiB: 4424 }, { orcamentoPlacaMiB: 5632, camadaMiB: 333, camadas: 40 })
  assert.deepEqual(r2.map((x) => [x.ncmoe, x.moeCacheMib ?? 0]), [[40, 1536], [35, 0]])
  // sem folga, nada
  assert.equal(refinos({ ctx: 65536, ub: 2048, ncmoe: 40, usoPlacaMiB: 5500 }, { orcamentoPlacaMiB: 5632, camadaMiB: 372, camadas: 40 }).length, 0)
  // modelo denso (sem ncmoe) não ganha refino de especialistas
  assert.equal(refinos({ ctx: 65536, ub: 2048, ngl: 20, usoPlacaMiB: 3000 }, { orcamentoPlacaMiB: 5632, camadaMiB: 372, camadas: 32 }).length, 0)
  // camada medida pela diferença entre duas medições (ncmoe 38: 4.424, ncmoe 36: 5.089)
  assert.equal(tamanhoCamada([{ ctx: 65536, ub: 2048, ncmoe: 38, usoPlacaMiB: 4424 }, { ctx: 65536, ub: 2048, ncmoe: 36, usoPlacaMiB: 5089 }], 337.7), 333)
  assert.equal(tamanhoCamada([], 337.7), 355)
})
