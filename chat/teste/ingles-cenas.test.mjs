// Conteúdo extra das cenas do inglês v2: uma entrada por missão, expressões, segredo, outro interlocutor,
// Sam, entrevistadores, perguntas comportamentais e a prova do mês.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MISSOES } from '../ingles-curso.mjs'
import { CENAS, ENTREVISTADORES, PERGUNTAS_COMPORTAMENTAIS, PROVA, SAM } from '../ingles-cenas.mjs'

const DIACRITICOS = /[áàâãäéèêëíìîïóòôõöúùûüçñ]/i
const ASPAS_CURVAS = /[\u2018\u2019\u201C\u201D]/
const nomeDe = (papel) => papel.split(',')[0].trim().toLowerCase()
const cheio = (s) => typeof s === 'string' && s.trim().length > 0

/** Texto que vai para o modelo ou para o aluno dizer: inglês, sem acento do português e com apóstrofo simples. */
function inglesLimpo(texto, onde) {
  assert.ok(cheio(texto), `${onde}: vazio`)
  assert.doesNotMatch(texto, DIACRITICOS, `${onde}: tem acento do português`)
  assert.doesNotMatch(texto, ASPAS_CURVAS, `${onde}: aspas curvas`)
}

test('toda missão do curso tem cena, e nenhuma cena sobra', () => {
  const ids = MISSOES.map((m) => m.id).sort()
  assert.equal(ids.length, 60)
  assert.deepEqual(Object.keys(CENAS).sort(), ids)
})

test('expressões: 4 a 6 por cena, em inglês, com a dica em português', () => {
  for (const m of MISSOES) {
    const { expressoes } = CENAS[m.id]
    assert.ok(Array.isArray(expressoes), `${m.id}: lista`)
    assert.ok(expressoes.length >= 4 && expressoes.length <= 6, `${m.id}: ${expressoes.length} expressões`)
    for (const [i, e] of expressoes.entries()) {
      inglesLimpo(e.en, `${m.id} expressão ${i + 1}`)
      assert.ok(cheio(e.pt), `${m.id} expressão ${i + 1}: pt vazio`)
      assert.notEqual(e.pt.trim(), e.en.trim(), `${m.id} expressão ${i + 1}: pt igual ao en`)
    }
    assert.equal(new Set(expressoes.map((e) => e.en.toLowerCase())).size, expressoes.length, `${m.id}: expressão repetida`)
  }
})

test('segredo e outro interlocutor do nível 2', () => {
  for (const m of MISSOES) {
    const { segredo, outro } = CENAS[m.id]
    inglesLimpo(segredo, `${m.id} segredo`)
    assert.ok(outro && typeof outro === 'object', `${m.id}: outro`)
    inglesLimpo(outro.papel, `${m.id} outro.papel`)
    inglesLimpo(outro.abertura, `${m.id} outro.abertura`)
    assert.notEqual(nomeDe(outro.papel), nomeDe(m.papel), `${m.id}: o outro interlocutor tem o mesmo nome`)
    assert.notEqual(outro.abertura.trim(), m.abertura.trim(), `${m.id}: mesma abertura`)
    assert.match(outro.abertura, /\?/, `${m.id}: a abertura do outro puxa a conversa com uma pergunta`)
    assert.notEqual(nomeDe(outro.papel), 'sam', `${m.id}: Sam é o parceiro da conversa livre`)
  }
})

test('Sam, o parceiro da conversa livre', () => {
  assert.equal(SAM.nome, 'Sam')
  inglesLimpo(SAM.papel, 'SAM.papel')
  inglesLimpo(SAM.abertura, 'SAM.abertura')
  assert.equal(nomeDe(SAM.papel), 'sam')
  assert.match(SAM.abertura, /\?/)
})

test('três entrevistadores para as rodadas STAR, com nomes diferentes', () => {
  assert.equal(ENTREVISTADORES.length, 3)
  for (const [i, e] of ENTREVISTADORES.entries()) {
    inglesLimpo(e.papel, `entrevistador ${i + 1} papel`)
    inglesLimpo(e.estilo, `entrevistador ${i + 1} estilo`)
  }
  assert.equal(new Set(ENTREVISTADORES.map((e) => nomeDe(e.papel))).size, 3)
})

test('12 perguntas comportamentais diferentes, em inglês', () => {
  assert.equal(PERGUNTAS_COMPORTAMENTAIS.length, 12)
  assert.equal(new Set(PERGUNTAS_COMPORTAMENTAIS.map((p) => p.toLowerCase())).size, 12)
  for (const [i, p] of PERGUNTAS_COMPORTAMENTAIS.entries()) inglesLimpo(p, `pergunta ${i + 1}`)
})

test('prova do mês: projeto, fim de semana e recrutador com três perguntas', () => {
  assert.deepEqual(PROVA.tarefas.map((t) => t.id), ['projeto', 'fim-de-semana', 'recrutador'])
  const porId = Object.fromEntries(PROVA.tarefas.map((t) => [t.id, t]))
  assert.equal(porId.projeto.tipo, 'monologo')
  assert.equal(porId.projeto.segundos, 120)
  assert.equal(porId['fim-de-semana'].tipo, 'monologo')
  assert.equal(porId['fim-de-semana'].segundos, 90)
  assert.equal(porId.recrutador.tipo, 'perguntas')
  assert.equal(porId.recrutador.segundos, 60)
  assert.equal(porId.recrutador.perguntas.length, 3)
  for (const [i, p] of porId.recrutador.perguntas.entries()) {
    inglesLimpo(p, `recrutador pergunta ${i + 1}`)
    assert.match(p, /\?$/)
  }
  for (const t of PROVA.tarefas) {
    assert.ok(cheio(t.titulo) && cheio(t.instrucao), `${t.id}: textos`)
    assert.ok(t.segundos > 0, `${t.id}: segundos`)
  }
})
