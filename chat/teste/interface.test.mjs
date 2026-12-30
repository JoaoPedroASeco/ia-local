// Conferências da tela do chat, sem navegador: os elementos que o código procura existem no HTML,
// a biblioteca visual compartilhada está carregada e a cópia dela é igual à fonte (ia-local/ui/).
// Rodar: node --test teste/interface.test.mjs   (CHAT_WEB_DIR=../web-copia para conferir a cópia de teste)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const WEB = process.env.CHAT_WEB_DIR ? path.resolve(AQUI, process.env.CHAT_WEB_DIR) : path.join(AQUI, '..', 'web')
const FONTE_UI = path.join(AQUI, '..', '..', 'ui')
const ler = (arquivo) => fs.readFileSync(path.join(WEB, arquivo), 'utf8')
const html = ler('index.html')
const idsDoHtml = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]))

test('todo elemento que app.js e hubs.js procuram por id existe no index.html', () => {
  const faltam = []
  // Ids que o próprio código cria (id="..." dentro de um modelo de HTML no JS) não precisam estar no index.html.
  const criadosNoJs = new Set(['app.js', 'hubs.js'].flatMap((a) => [...ler(a).matchAll(/\sid="([\w-]+)"/g)].map((m) => m[1])))
  for (const arquivo of ['app.js', 'hubs.js']) {
    const codigo = ler(arquivo)
    const ids = [
      ...[...codigo.matchAll(/\$\('#([\w-]+)'\)/g)].map((m) => m[1]),
      ...[...codigo.matchAll(/getElementById\('([\w-]+)'\)/g)].map((m) => m[1]),
    ]
    for (const id of new Set(ids)) if (!idsDoHtml.has(id) && !criadosNoJs.has(id)) faltam.push(`${arquivo}: #${id}`)
  }
  assert.deepEqual(faltam, [])
})

test('cada vista da lista VISTAS tem a sua seção', () => {
  const lista = /const VISTAS = \[([^\]]+)\]/.exec(ler('app.js'))
  assert.ok(lista, 'VISTAS não encontrada no app.js')
  const vistas = [...lista[1].matchAll(/'([\w-]+)'/g)].map((m) => m[1])
  assert.ok(vistas.length >= 9)
  for (const v of vistas) assert.ok(idsDoHtml.has(`vista-${v}`), `falta #vista-${v}`)
})

test('a biblioteca compartilhada é carregada antes dos scripts do app', () => {
  const pos = (trecho) => html.indexOf(trecho)
  for (const trecho of ['ui/tokens.css', 'ui/componentes.css', 'ui/ui.js', 'hubs.js', 'app.js']) assert.ok(pos(trecho) > 0, `falta ${trecho}`)
  assert.ok(pos('ui/tokens.css') < pos('ui/componentes.css'), 'tokens antes dos componentes')
  assert.ok(pos('ui/componentes.css') < pos('estilo.css'), 'componentes antes do estilo do app')
  assert.ok(pos('ui/ui.js') < pos('hubs.js') && pos('hubs.js') < pos('app.js'), 'ui.js, hubs.js e app.js nesta ordem')
})

test('a cópia da biblioteca em web/ui é igual à fonte em ia-local/ui', () => {
  const hash = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
  for (const arquivo of ['tokens.css', 'componentes.css', 'ui.js', 'marca.svg']) {
    assert.equal(hash(path.join(WEB, 'ui', arquivo)), hash(path.join(FONTE_UI, arquivo)), `ui/${arquivo} diferente da fonte: rode node ui/sincronizar.mjs --para chat`)
  }
})

test('as abas da navegação global levam a rotas que o chat conhece', () => {
  const ui = fs.readFileSync(path.join(FONTE_UI, 'ui.js'), 'utf8')
  const rotas = [...ui.matchAll(/href: `\$\{chat\}\/#\/([\w-]+)`/g)].map((m) => m[1])
  assert.deepEqual(rotas.sort(), ['aprender', 'conversas', 'estudio', 'mais'])
  const codigo = ler('app.js')
  for (const r of rotas) assert.ok(codigo.includes(`'#/${r}'`), `o app.js não trata #/${r}`)
})
