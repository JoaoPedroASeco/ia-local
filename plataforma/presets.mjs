// Gera o presets.ini do roteador do llama-server a partir do catálogo e da melhor configuração
// conhecida para este hardware: a medida pelo ajuste (ajustes/<impressão>/<modelo>.json) ou,
// sem medição, a escolha inicial do plano.

import fs from 'node:fs'
import path from 'node:path'
import { AQUI } from './planejar.mjs'

// Escolha sem medição: o maior lote físico até 2048 que cabe (a leitura do prompt pesa mais num
// agente), no primeiro contexto do catálogo. O ajuste medido substitui esta escolha.
export function escolhaInicial(planoModelo, ctxPreferido) {
  const ok = planoModelo.candidatos.filter((c) => c.cabe && (c.ncmoe !== undefined || c.ngl !== undefined))
  const doCtx = ok.filter((c) => c.ctx === (ctxPreferido ?? planoModelo.candidatos[0]?.ctx))
  const lista = doCtx.length ? doCtx : ok
  return lista.filter((c) => c.ub <= 2048).sort((a, b) => b.ub - a.ub)[0] ?? lista[0] ?? null
}

export function lerAjuste(impressao, id) {
  try { return JSON.parse(fs.readFileSync(path.join(AQUI, 'ajustes', impressao, `${id}.json`), 'utf8')) } catch { return null }
}

// Configuração final de cada modelo e de onde ela veio.
export function configuracoes({ plano, catalogo }) {
  const res = []
  for (const m of catalogo) {
    const pm = plano.modelos.find((x) => x.id === m.id)
    if (!pm) continue
    const ajuste = lerAjuste(plano.impressao, m.id)
    const c = ajuste?.escolhido ?? escolhaInicial(pm)
    if (!c) continue
    res.push({ modelo: m, plano: pm, config: c, origem: ajuste ? `ajuste medido em ${ajuste.quando}` : 'estimativa do plano (sem medição ainda)' })
  }
  return res
}

export function gerarIni({ plano, catalogo, cfg }) {
  const linhas = [
    '; Gerado por plataforma/presets.mjs. Não edite à mão: mude config.json, catalogo.json ou rode o ajuste.',
    `; Hardware ${plano.impressao} (${plano.hardware.placas.join(' + ') || 'sem placa'}, ${plano.hardware.ram}), build ${plano.build}, ${new Date().toISOString()}`,
    '',
    '[*]',
    'flash-attn = on',
    'cache-type-k = q8_0',
    'cache-type-v = q8_0',
    'jinja = true',
    'parallel = 1',
    'metrics = true',
    // O ajuste é explícito: o --fit automático confia na memória livre que o CUDA informa,
    // que no Windows (WDDM) ignora o que outros programas ocupam na placa.
    'fit = off',
    `sleep-idle-seconds = ${cfg.ocioso.dormirSegundos}`,
    '',
  ]
  const escolhas = configuracoes({ plano, catalogo })
  for (const { modelo, plano: pm, config: c, origem } of escolhas) {
    linhas.push(`; ${modelo.nome} — ${origem}`)
    linhas.push(`[${modelo.id}]`)
    linhas.push(`model = ${modelo.arquivo}`)
    linhas.push(`ctx-size = ${c.ctx}`)
    linhas.push(`n-gpu-layers = ${c.ngl ?? 99}`)
    if (pm.moe) linhas.push(`n-cpu-moe = ${c.ncmoe}`)
    linhas.push(`ubatch-size = ${c.ub}`)
    linhas.push(`batch-size = ${c.b ?? Math.max(c.ub, 2048)}`)
    linhas.push(`reasoning = ${modelo.raciocinio ?? 'off'}`)
    if (modelo.alias) linhas.push(`alias = ${modelo.alias}`)
    if (modelo.extra) for (const [k, v] of Object.entries(modelo.extra)) linhas.push(`${k} = ${v}`)
    linhas.push('')
  }
  return { ini: linhas.join('\n'), escolhas }
}
