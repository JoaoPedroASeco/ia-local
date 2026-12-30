// O cliente do SearXNG contra um SearXNG de mentira (sem Docker). node --test teste/
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { buscar, buscarDetalhado, saude, ErroBusca } from '../searx.mjs'
import { searxFalso, subir } from './falsos.mjs'

let searx
before(async () => { searx = await searxFalso() })
after(async () => { await searx.fechar() })

const falha = async (promessa) => {
  try { await promessa } catch (e) { assert.ok(e instanceof ErroBusca, `erro inesperado: ${e?.stack ?? e}`); return e }
  assert.fail('deveria ter falhado')
}
const consultaDoUltimoPedido = () => new URL(searx.pedidos.at(-1).url, 'http://x').searchParams

test('devolve [{ titulo, url, trecho, motor }], sem repetidos, sem URL que não é http e sem nome interno', async () => {
  const lista = await buscar('node.js fetch timeout', { searxUrl: searx.url })
  assert.deepEqual(lista, [
    { titulo: 'Resultado um para node.js fetch timeout', url: 'https://um.exemplo/a', trecho: 'Trecho do primeiro resultado.', motor: 'falso, outro' },
    { titulo: 'Resultado dois', url: 'https://dois.exemplo/b?x=1', trecho: 'Trecho do segundo.', motor: 'falso' },
    { titulo: 'Resultado três', url: 'https://tres.exemplo/c', trecho: '', motor: 'falso' },
  ])
  const q = consultaDoUltimoPedido()
  assert.equal(q.get('q'), 'node.js fetch timeout')
  assert.equal(q.get('format'), 'json')
  assert.equal(q.get('language'), null)
  assert.equal(q.get('categories'), null)
  assert.equal(q.get('time_range'), null)
})

test('n limita a quantidade; idioma, categoria e período viram os parâmetros do SearXNG', async () => {
  const lista = await buscar('  previsão   do tempo São Paulo ', { n: 2, idioma: 'pt-BR', categoria: 'notícias', periodo: 'semana', searxUrl: searx.url })
  assert.equal(lista.length, 2)
  const q = consultaDoUltimoPedido()
  assert.equal(q.get('q'), 'previsão do tempo São Paulo')
  assert.equal(q.get('language'), 'pt-BR')
  assert.equal(q.get('categories'), 'news')
  assert.equal(q.get('time_range'), 'week')
  await buscar('x', { periodo: 'mes', categoria: 'ti', idioma: 'en', searxUrl: searx.url })
  assert.equal(consultaDoUltimoPedido().get('time_range'), 'month')
  assert.equal(consultaDoUltimoPedido().get('categories'), 'it')
  assert.equal((await buscar('x', { n: 0, searxUrl: searx.url })).length, 3)
  assert.equal((await buscar('x', { n: 1, searxUrl: searx.url })).length, 1)
})

test('argumento ruim é recusado antes de chamar o SearXNG', async () => {
  const antes = searx.pedidos.length
  for (const [consulta, op] of [['', {}], ['   ', {}], [null, {}], ['a'.repeat(401), {}], ['x', { periodo: 'século' }], ['x', { categoria: 'nada' }], ['x', { idioma: 'português do brasil' }]]) {
    const e = await falha(buscar(consulta, { ...op, searxUrl: searx.url }))
    assert.equal(e.codigo, 'argumento')
  }
  assert.equal(searx.pedidos.length, antes)
})

test('busca detalhada traz os motores que não responderam e as sugestões', async () => {
  const r = await buscarDetalhado('termo vazio', { searxUrl: searx.url })
  assert.deepEqual(r.resultados, [])
  assert.deepEqual(r.semResposta, ['duckduckgo (CAPTCHA)'])
  assert.deepEqual(r.sugestoes, ['sugestão um'])
})

test('SearXNG fora do ar: erro claro, em português, dizendo como subir', async () => {
  const fechado = await subir(() => {})
  const url = fechado.url
  await fechado.fechar()
  const e = await falha(buscar('teste', { searxUrl: url }))
  assert.equal(e.codigo, 'searxng_fora')
  assert.match(e.message, /SearXNG não está respondendo/)
  assert.match(e.message, /subir\.ps1/)
  assert.deepEqual({ ...(await saude({ searxUrl: url })), ms: 0 }, { ok: false, ms: 0, url, erro: 'sem resposta (o contêiner searxng-local está no ar?)' })
})

test('formato JSON desligado (403), erro 500, resposta que não é JSON e demora', async () => {
  assert.equal((await falha(buscar('proibido', { searxUrl: searx.url }))).codigo, 'searxng_config')
  assert.match((await falha(buscar('proibido', { searxUrl: searx.url }))).message, /formato JSON/)
  assert.equal((await falha(buscar('quebrado', { searxUrl: searx.url }))).codigo, 'searxng_erro')
  assert.equal((await falha(buscar('lixo', { searxUrl: searx.url }))).codigo, 'searxng_erro')
  const inicio = Date.now()
  const e = await falha(buscar('lento', { searxUrl: searx.url, tempoLimiteMs: 300 }))
  assert.equal(e.codigo, 'tempo')
  assert.ok(Date.now() - inicio < 2500)
})

test('saúde: responde ok sem fazer busca', async () => {
  const antes = searx.pedidos.filter((p) => p.url.startsWith('/search')).length
  const s = await saude({ searxUrl: searx.url })
  assert.equal(s.ok, true)
  assert.equal(s.url, searx.url)
  assert.equal(searx.pedidos.filter((p) => p.url.startsWith('/search')).length, antes)
})
