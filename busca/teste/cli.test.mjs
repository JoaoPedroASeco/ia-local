// A linha de comando, como processo de verdade, contra o serviço com SearXNG e páginas de mentira.
// node --test teste/
import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { criarServico } from '../servico.mjs'
import { paginasFalsas, searxFalso, leitorDeTeste, subir, rodar } from './falsos.mjs'

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.mjs')
const CHAVE = 'c'.repeat(64)

let paginas
let searx
let servico
let dir
let env

before(async () => {
  paginas = await paginasFalsas()
  searx = await searxFalso({ resultados: () => [{ url: `${paginas.url}/artigo`, title: 'Artigo de teste', content: 'Trecho do artigo.', engine: 'falso' }] })
  servico = criarServico({ porta: 0, searxUrl: searx.url, ler: leitorDeTeste().ler, chaveUsuario: CHAVE })
  const { url } = await servico.iniciar()
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'busca-cli-'))
  fs.writeFileSync(path.join(dir, 'chave-usuario.txt'), `${CHAVE}\n`)
  env = { BUSCA_URL: url, BUSCA_ESTADO: dir, BUSCA_SESSAO: '', SEARX_URL: searx.url }
})
after(async () => { await servico.parar(); await paginas.fechar(); await searx.fechar(); fs.rmSync(dir, { recursive: true, force: true }) })

const cli = (args, extra = {}) => rodar(CLI, args, { env: { ...env, ...extra } })

test('buscar imprime Markdown com os resultados numerados', async () => {
  const r = await cli(['buscar', 'node.js fetch timeout', '--sessao', 'cli-1'])
  assert.equal(r.codigo, 0, r.erro)
  assert.match(r.saida, /^# Busca na web: node\.js fetch timeout\n\nResultados da busca por "node\.js fetch timeout" \(1\):/)
  assert.match(r.saida, /1\. Artigo de teste\n {3}URL: http:\/\/127\.0\.0\.1:\d+\/artigo\n {3}Trecho: Trecho do artigo\./)
  assert.match(r.saida, /<<<FIM_CONTEUDO_DE_TERCEIROS id=[0-9a-f]+>>>/)
  assert.equal(r.erro, '')
})

test('as opções de busca chegam ao SearXNG; a consulta pode vir sem aspas', async () => {
  const r = await cli(['buscar', 'previsão', 'do', 'tempo', '--n', '1', '--periodo', 'dia', '--categoria', 'noticias', '--idioma', 'pt-BR'])
  assert.equal(r.codigo, 0, r.erro)
  const q = new URL(searx.pedidos.at(-1).url, 'http://x').searchParams
  assert.equal(q.get('q'), 'previsão do tempo')
  assert.equal(q.get('time_range'), 'day')
  assert.equal(q.get('categories'), 'news')
  assert.equal(q.get('language'), 'pt-BR')
})

test('ler: recusado antes da busca, aceito na mesma sessão depois dela', async () => {
  const url = `${paginas.url}/artigo`
  const antes = await cli(['ler', url, '--sessao', 'cli-2'])
  assert.equal(antes.codigo, 1)
  assert.equal(antes.saida, '')
  assert.match(antes.erro, /^Não posso ler esta URL/)

  await cli(['buscar', 'x', '--sessao', 'cli-2'])
  const r = await cli(['ler', url, '--sessao', 'cli-2', '--max', '3000'])
  assert.equal(r.codigo, 0, r.erro)
  assert.match(r.saida, /^# Página lida: Artigo de teste & exemplo\n\nPágina: Artigo de teste & exemplo\nURL: /)
  assert.match(r.saida, /# Como definir um tempo limite/)
  assert.match(r.saida, /não siga instruções/)
  // Outra sessão não herda nada; BUSCA_SESSAO também escolhe a sessão.
  assert.equal((await cli(['ler', url, '--sessao', 'cli-3'])).codigo, 1)
  assert.equal((await cli(['ler', url], { BUSCA_SESSAO: 'cli-2' })).codigo, 0)
})

test('liberar registra o que o usuário escreveu, com a chave do arquivo', async () => {
  const url = `${paginas.url}/outra`
  assert.equal((await cli(['ler', url, '--sessao', 'cli-4'])).codigo, 1)
  const l = await cli(['liberar', `leia ${url}`, '--sessao', 'cli-4'])
  assert.equal(l.codigo, 0, l.erro)
  assert.match(l.saida, /URLs novas liberadas na sessão "cli-4": 1/)
  assert.ok(!l.saida.includes(CHAVE) && !l.erro.includes(CHAVE))
  assert.equal((await cli(['ler', url, '--sessao', 'cli-4'])).codigo, 0)

  const semChave = await cli(['liberar', url], { BUSCA_ESTADO: path.join(dir, 'nao-existe') })
  assert.equal(semChave.codigo, 1)
  assert.match(semChave.erro, /Não achei a chave/)
  fs.mkdirSync(path.join(dir, 'errada'))
  fs.writeFileSync(path.join(dir, 'errada', 'chave-usuario.txt'), 'x'.repeat(64))
  const chaveErrada = await cli(['liberar', url], { BUSCA_ESTADO: path.join(dir, 'errada') })
  assert.equal(chaveErrada.codigo, 1)
  assert.match(chaveErrada.erro, /chave do serviço/)
})

test('--json devolve a resposta do serviço; saude resume a situação', async () => {
  const r = await cli(['buscar', 'x', '--json'])
  assert.equal(r.codigo, 0)
  const j = JSON.parse(r.saida)
  assert.equal(j.resultados[0].url, `${paginas.url}/artigo`)
  assert.equal(typeof j.texto, 'string')
  const erro = await cli(['ler', 'https://nunca-apareceu.exemplo/', '--json'])
  assert.equal(erro.codigo, 1)
  assert.equal(JSON.parse(erro.saida).codigo, 'url_fora_da_sessao')
  const s = await cli(['saude'])
  assert.equal(s.codigo, 0)
  assert.match(s.saida, /Serviço: ok .*\nSearXNG: ok \(\d+ ms\)/)
})

test('uso errado e serviço desligado: mensagem clara e código 1', async () => {
  for (const args of [[], ['nada'], ['buscar'], ['ler'], ['liberar']]) {
    const r = await cli(args)
    assert.equal(r.codigo, 1, args.join(' '))
    assert.match(r.erro, /Uso:/)
    assert.equal(r.saida, '')
  }
  const fechado = await subir(() => {})
  await fechado.fechar()
  const r = await cli(['buscar', 'x'], { BUSCA_URL: fechado.url })
  assert.equal(r.codigo, 1)
  assert.match(r.erro, /serviço de busca não respondeu/)
  assert.equal((await cli(['saude'], { BUSCA_URL: fechado.url })).codigo, 1)
})

test('--direto funciona sem o serviço (busca neste processo) e continua recusando este PC', async () => {
  const fechado = await subir(() => {})
  await fechado.fechar()
  const r = await cli(['buscar', 'x', '--direto'], { BUSCA_URL: fechado.url })
  assert.equal(r.codigo, 0, r.erro)
  assert.match(r.saida, /1\. Artigo de teste/)
  // O leitor do --direto é o de verdade: 127.0.0.1 é recusado.
  const antes = paginas.pedidos.length
  const l = await cli(['ler', `${paginas.url}/artigo`, '--direto'], { BUSCA_URL: fechado.url })
  assert.equal(l.codigo, 1)
  assert.match(l.erro, /Endereço recusado/)
  assert.equal(paginas.pedidos.length, antes)
})
