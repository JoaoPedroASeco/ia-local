// Portão de atualização: quando um build ou modelo candidato pode virar o padrão.
import test from 'node:test'
import assert from 'node:assert/strict'
import { argsDaConfiguracao, decidir, PORTAO } from '../atualizar.mjs'

const atual = { ferramentas: 24, codigo: 10, custo: 0.06 }

test('candidato igual ou melhor passa e informa o ganho', () => {
  const v = decidir(atual, { ferramentas: 24, codigo: 11, custo: 0.054 })
  assert.equal(v.passou, true)
  assert.equal(v.ganhoVelocidade, 10)
})

test('perdas dentro do ruído passam', () => {
  assert.equal(decidir(atual, { ferramentas: 24 - PORTAO.ferramentasPerda, codigo: 10 - PORTAO.codigoPerda, custo: 0.06 * 1.02 }).passou, true)
})

test('perda de qualidade além do ruído reprova, mesmo mais rápido', () => {
  const v = decidir(atual, { ferramentas: 24, codigo: 7, custo: 0.03 })
  assert.equal(v.passou, false)
  assert.match(v.motivos.join(), /código 7 contra 10/)
  assert.equal(decidir(atual, { ferramentas: 21, codigo: 10, custo: 0.06 }).passou, false)
})

test('mais lento que o limite reprova', () => {
  const v = decidir(atual, { ferramentas: 24, codigo: 10, custo: 0.065 })
  assert.equal(v.passou, false)
  assert.match(v.motivos.join(), /mais lento/)
})

test('candidato com erro reprova', () => {
  assert.equal(decidir(atual, { erro: 'servidor não subiu' }).passou, false)
})

test('o portão mede com a configuração inteira do ajuste, cache de especialistas incluído', () => {
  const a = argsDaConfiguracao({ config: { ctx: 65536, ub: 2048, b: 2048, ncmoe: 40, ngl: 99, moeCacheMib: 1536 }, plano: { moe: true } })
  const v = (o) => a[a.indexOf(o) + 1]
  assert.equal(v('--moe-cache-mib'), '1536')
  assert.equal(v('--n-cpu-moe'), '40')
  assert.equal(v('-ub'), '2048')
  assert.equal(v('-np'), '1')
  const denso = argsDaConfiguracao({ config: { ctx: 16384, ub: 2048, ngl: 26 }, plano: { moe: false } })
  assert.equal(denso.includes('--n-cpu-moe'), false)
  assert.equal(denso.includes('--moe-cache-mib'), false)
  assert.equal(denso[denso.indexOf('-ngl') + 1], '26')
})
