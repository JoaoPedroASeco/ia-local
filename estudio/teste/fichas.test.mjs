// As fichas dos modelos (chat/web/estudio-fichas.js) são dados usados pela tela: este teste garante que
// toda receita e toda operação tem ficha, que os campos fazem sentido e que as contas de tempo batem.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

process.env.ESTUDIO_SEM_CONFERIR_MODELOS = '1'
const AQUI = path.dirname(fileURLToPath(import.meta.url))
const fonte = fs.readFileSync(path.join(AQUI, '..', '..', 'chat', 'web', 'estudio-fichas.js'), 'utf8')
const Fichas = new Function(`${fonte}; return Fichas`)()
const { FICHAS } = Fichas
const { listar, montar } = await import('../receitas.mjs')
const { listarOperacoes } = await import('../edicao.mjs')
const receitas = listar()
const operacoes = listarOperacoes()

test('toda receita e toda operação tem ficha, e não sobra ficha sem dono', () => {
  const ids = [...receitas, ...operacoes].map((x) => x.id)
  for (const id of ids) assert.ok(FICHAS[id], `falta a ficha de ${id}`)
  for (const id of Object.keys(FICHAS)) assert.ok(ids.includes(id), `ficha sem receita: ${id}`)
})

test('campos das fichas', () => {
  for (const [id, f] of Object.entries(FICHAS)) {
    assert.ok(f.tipo && f.metodo, `${id}: tipo e método`)
    if (f.qualidade != null) {
      assert.ok(Number.isInteger(f.qualidade) && f.qualidade >= 1 && f.qualidade <= 5, `${id}: nota de 1 a 5`)
      assert.ok(f.porque, `${id}: nota sem a base dela`)
    }
    if (f.tempo) {
      assert.ok(['megapixel', 'video480', 'entrada', 'fixo'].includes(f.tempo.por), `${id}: unidade do tempo`)
      if (f.tempo.seg != null) assert.ok(f.tempo.seg > 0 && f.tempo.medido, `${id}: tempo medido diz com o quê`)
    }
  }
})

test('nas abas de imagem, edição e vídeo todo modelo tem nota e há um só recomendado', () => {
  for (const tipo of ['imagem', 'edicao', 'video']) {
    const daAba = receitas.filter((r) => r.tipo === tipo)
    for (const r of daAba) assert.ok(FICHAS[r.id].qualidade, `${r.id}: sem nota`)
    assert.equal(daAba.filter((r) => FICHAS[r.id].recomendado).length, 1, `${tipo}: um recomendado`)
  }
})

test('estimativa pela medição: megapixels, vídeo e arquivo de entrada', () => {
  assert.equal(Fichas.estimar('z-turbo', { qualidade: 'normal' }).seg, 15)
  assert.equal(Fichas.estimar('z-turbo', { qualidade: 'maxima' }, { frio: true }).seg, 15 * 2.1 + 55)
  // 5 s em 480p é a medição; 10 s dobra e 720p pesa pelos pixels.
  assert.equal(Fichas.estimar('wan22-14b-t2v', { duracao: 5, resolucao: '480p' }).seg, 360)
  assert.equal(Fichas.estimar('wan22-14b-t2v', { duracao: 8 }).seg, 576)
  assert.ok(Fichas.estimar('wan22-14b-t2v', { duracao: 5, resolucao: '720p' }).seg > 800)
  assert.equal(Fichas.foraDaMedicao('wan22-14b-t2v', { duracao: 5, resolucao: '480p' }), false)
  assert.equal(Fichas.foraDaMedicao('wan22-14b-t2v', { duracao: 8 }), true)
  assert.equal(Fichas.foraDaMedicao('musica', { duracao: 60 }), true)
  // Depende do arquivo: sem duração não há conta; com ela, é ritmo vezes segundos.
  assert.deepEqual(Fichas.estimar('ampliar-video', {}), { falta: 'arquivo' })
  assert.ok(Math.abs(Fichas.estimar('ampliar-video', {}, { duracaoEntrada: 10 }).seg - 48) < 1e-9)
})

test('o teto de duração da ficha é o mesmo que a receita aplica', () => {
  // Em 17/12 a tela aceitava 10 s e estimava por 10 s, mas a receita do Wan 14B corta em 8 s: o vídeo saía menor que o pedido, sem aviso.
  const duracaoMontada = { 'wan22-14b-t2v': '128:126', 'wan22-14b-i2v': '129:161' }
  for (const [id, no] of Object.entries(duracaoMontada)) {
    const { grafo } = montar(id, { prompt: 'x', imagem: 'x.png', duracao: 99 }, 't0')
    assert.equal(grafo[no].inputs.value, FICHAS[id].tempo.tetoDuracao, `${id}: teto da receita e da ficha`)
    assert.equal(Fichas.estimar(id, { duracao: 99 }).seg, Fichas.estimar(id, { duracao: FICHAS[id].tempo.tetoDuracao }).seg, `${id}: a estimativa não passa do teto`)
  }
})

test('o que ninguém mediu não ganha número inventado', () => {
  assert.deepEqual(Fichas.estimar('wan22-14b-t2v', { rapido: false }), { falta: 'medida' })
  assert.deepEqual(Fichas.estimar('cortar', {}, { duracaoEntrada: 30 }), { falta: 'medida' })
  assert.deepEqual(Fichas.estimar('quadro', {}), { falta: 'medida' })
})

test('com trabalhos anteriores, vale a mediana do ritmo deles', () => {
  const feito = (segundos, parametros = {}, extra = {}) => ({ receita: 'z-turbo', estado: 'pronto', segundos, parametros, ...extra })
  const trabalhos = [feito(20, { qualidade: 'alta' }), feito(14), feito(300), feito(50, {}, { estado: 'erro' }), feito(9, {}, { receita: 'moss' })]
  const unidadesDe = (t) => Fichas.unidades(t.receita, t.parametros)
  const est = Fichas.estimar('z-turbo', { qualidade: 'maxima' }, { trabalhos, unidadesDe })
  // ritmos: 20/1,6 = 12,5; 14; 300. Mediana 14, vezes 2,1 megapixels.
  assert.equal(est.base, 'historico')
  assert.equal(est.n, 3)
  assert.ok(Math.abs(est.seg - 14 * 2.1) < 1e-9)
  // O modo completo do Wan só usa histórico do modo completo.
  const wan = [{ receita: 'wan22-14b-t2v', estado: 'pronto', segundos: 360, parametros: { duracao: 5 } }]
  assert.deepEqual(Fichas.estimar('wan22-14b-t2v', { rapido: false }, { trabalhos: wan, unidadesDe }), { falta: 'medida' })
  // Operação sem medição passa a ter estimativa depois do primeiro trabalho com duração conhecida.
  const cortes = [{ id: 7, receita: 'cortar', estado: 'pronto', segundos: 6, parametros: {} }]
  const est2 = Fichas.estimar('cortar', {}, { duracaoEntrada: 60, trabalhos: cortes, unidadesDe: (t) => Fichas.unidades(t.receita, t.parametros, 30) })
  assert.equal(est2.seg, 12)
})

test('tempo aproximado em palavras', () => {
  const casos = { 3: '~3 s', 12: '~10 s', 42: '~40 s', 62: '~1 min', 77: '~1 min 20 s', 150: '~2 min e meio', 359: '~6 min', 386: '~6 min e meio', 760: '~13 min', 4300: '~1 h 12 min' }
  for (const [seg, texto] of Object.entries(casos)) assert.equal(Fichas.aprox(Number(seg)), texto)
  assert.equal(Fichas.ritmoEmPalavras('legendar'), '~10 s por minuto de vídeo')
  assert.equal(Fichas.ritmoEmPalavras('cortar'), '')
})
