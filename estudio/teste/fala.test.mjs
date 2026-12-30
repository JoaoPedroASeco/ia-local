// Legendas e cortes: as partes que não precisam de modelo nenhum.
import assert from 'node:assert/strict'
import test from 'node:test'
import { agrupar, juntarPedacos, lerCortes, paraAss, paraSrt, pedidoDeCortes } from '../fala.mjs'

const fala = (texto, inicio = 0, passo = 0.4) => texto.split(' ').map((t, i) => ({ texto: t, inicio: inicio + i * passo, fim: inicio + i * passo + 0.3 }))

test('pontuação solta cola na palavra anterior', () => {
  const p = juntarPedacos([{ texto: 'Olá', inicio: 0, fim: 0.3 }, { texto: ',', inicio: 0.3, fim: 0.32 }, { texto: 'mundo', inicio: 0.4, fim: 0.8 }, { texto: '.', inicio: 0.8, fim: 0.82 }])
  assert.deepEqual(p.map((x) => x.texto), ['Olá,', 'mundo.'])
  assert.equal(p[1].fim, 0.82)
})

test('agrupar: fecha no ponto final, no limite de caracteres e na pausa', () => {
  const g = agrupar(fala('Isso aqui é um teste. Agora vem outra frase bem mais comprida para estourar o limite de caracteres'), { maxCaracteres: 30 })
  assert.equal(g[0].texto, 'Isso aqui é um teste.')
  assert.ok(g.every((x) => x.texto.length <= 30), g.map((x) => x.texto).join(' | '))
  assert.ok(g.every((x) => x.fim > x.inicio))
  const comPausa = agrupar([...fala('antes da pausa'), ...fala('depois da pausa', 10)])
  assert.deepEqual(comPausa.map((x) => x.texto), ['antes da pausa', 'depois da pausa'])
})

test('SRT: numeração e tempo no formato certo', () => {
  const srt = paraSrt(agrupar(fala('Bom dia a todos.', 3661.5)))
  assert.match(srt, /^1\n01:01:01,500 --> 01:01:0\d,\d{3}\nBom dia a todos\.\n/)
})

test('ASS por frase: estilo, tempo e texto sem chaves', () => {
  const ass = paraAss(fala('Olá {mundo} tudo bem.'), { largura: 1920, altura: 1080, estilo: 'frase' })
  assert.match(ass, /PlayResX: 1920\nPlayResY: 1080/)
  assert.match(ass, /Dialogue: 0,0:00:00\.00,0:00:0\d\.\d\d,L,,0,0,0,,Olá \(mundo\) tudo bem\./)
})

test('ASS palavra por palavra: um evento por palavra, com a palavra falada destacada', () => {
  const palavras = fala('um dois três quatro cinco')
  const ass = paraAss(palavras, { largura: 1080, altura: 1920, estilo: 'palavra' })
  const eventos = ass.split('\n').filter((l) => l.startsWith('Dialogue'))
  assert.equal(eventos.length, 5)
  assert.match(eventos[0], /\{\\c&H00E5FF&\}UM\{\\c&HFFFFFF&\} DOIS/)
  assert.match(eventos[1], /UM \{\\c&H00E5FF&\}DOIS/)
  // O evento de uma palavra termina onde a próxima começa: a legenda não pisca.
  assert.match(eventos[0], /^Dialogue: 0,0:00:00\.00,0:00:00\.40,/)
})

test('ASS com deslocamento: o corte começa do zero', () => {
  const ass = paraAss(fala('começa aqui.', 100), { largura: 1080, altura: 1920, estilo: 'frase', deslocamento: 100 })
  assert.match(ass, /Dialogue: 0,0:00:00\.00,/)
})

const frases = Array.from({ length: 30 }, (_, i) => ({ inicio: i * 10, fim: i * 10 + 9, texto: `frase ${i}` }))

test('cortes: lê o JSON no meio de texto, ajusta a duração e descarta o que não serve', () => {
  const resposta = 'Claro! Aqui estão:\n```json\n[{"primeira": 2, "ultima": 2, "titulo": "Curto demais", "motivo": "x"}, {"primeira": 10, "ultima": 25, "titulo": "Longo demais", "motivo": "y"}, {"primeira": 3, "ultima": 5, "titulo": "Sobrepõe", "motivo": "z"}, {"primeira": 99, "ultima": 100, "titulo": "Fora"}]\n```'
  const cortes = lerCortes(resposta, frases, { quantos: 5, duracao: 45 })
  assert.equal(cortes.length, 2)
  const [a, b] = cortes
  assert.ok(a.fim - a.inicio >= 45 * 0.6 && a.fim - a.inicio <= 45 * 1.5 + 1, `duração ${a.fim - a.inicio}`)
  assert.ok(b.fim - b.inicio <= 45 * 1.5 + 1, `duração ${b.fim - b.inicio}`)
  assert.equal(a.titulo, 'Curto demais')
  assert.ok(a.fim <= b.inicio || b.fim <= a.inicio)
})

test('cortes: resposta sem JSON ou quebrada dá lista vazia; respeita o máximo pedido', () => {
  assert.deepEqual(lerCortes('não sei', frases, { quantos: 3, duracao: 45 }), [])
  assert.deepEqual(lerCortes('[{"primeira": 1, ', frases, { quantos: 3, duracao: 45 }), [])
  const muitos = JSON.stringify([0, 6, 12, 18, 24].map((n) => ({ primeira: n, ultima: n + 3, titulo: 't' })))
  assert.equal(lerCortes(muitos, frases, { quantos: 2, duracao: 40 }).length, 2)
})

test('o pedido ao modelo leva as frases numeradas e as regras', () => {
  const [sistema, usuario] = pedidoDeCortes(frases.slice(0, 3), { quantos: 2, duracao: 30 })
  assert.equal(sistema.role, 'system')
  assert.match(usuario.content, /0 \[00:00\] frase 0\n1 \[00:10\] frase 1/)
  assert.match(usuario.content, /2 melhores trechos/)
  assert.match(usuario.content, /"primeira"/)
})
