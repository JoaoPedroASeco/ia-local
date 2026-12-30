// node --test testes/teste/   (sem placa, sem serviço: as respostas da Central e da plataforma são de mentira)
import assert from 'node:assert/strict'
import test from 'node:test'
import { usoDoPc, ETAPAS } from '../madrugada.mjs'

const resposta = (central, plataforma) => async (url) => {
  if (url.includes('/api/central')) { if (central instanceof Error) throw central; return central }
  if (plataforma instanceof Error) throw plataforma
  return plataforma
}
const desde = Date.parse('2026-12-19T15:00:00Z')

test('a etapa cede a placa quando o PC volta a ser usado', async () => {
  const livre = { filas: { estudio: { ativos: 0 }, chat: { gerando: 0, ultimoPedido: '2026-12-19T14:59:00Z' } } }
  assert.equal(await usoDoPc(desde, { pegar: resposta(livre, {}) }), null, 'pedido antes da etapa não conta')
  assert.match(await usoDoPc(desde, { pegar: resposta({ filas: { estudio: { ativos: 1, atual: 'qwen21-editar' }, chat: {} } }, {}) }), /Estúdio \(qwen21-editar\)/)
  assert.match(await usoDoPc(desde, { pegar: resposta({ filas: { estudio: { ativos: 0 }, chat: { ultimoPedido: '2026-12-19T15:03:00Z' } } }, {}) }), /chat/)
  assert.match(await usoDoPc(desde, { pegar: resposta(livre, { jogo: { nome: 'League of Legends' } }) }), /jogo aberto \(League of Legends\)/)
})

test('chat fora do ar ou chat antigo (sem a hora do último pedido) não interrompe a etapa', async () => {
  assert.equal(await usoDoPc(desde, { pegar: resposta(new Error('fora do ar'), {}) }), null)
  assert.equal(await usoDoPc(desde, { pegar: resposta({ filas: { estudio: { ativos: 0 }, chat: { gerando: 0 } } }, new Error('fora')) }), null)
})

test('as etapas têm id único e limite de tempo', () => {
  assert.equal(new Set(ETAPAS.map((e) => e.id)).size, ETAPAS.length)
  for (const e of ETAPAS) assert.ok(e.limiteMin > 0, e.id)
})
