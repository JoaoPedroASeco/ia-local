// Inglês v2: trilha e níveis, baralho e comparação da fala, migração, meta e sequência com congelamentos,
// pontos, alvos da semana, três erros principais, instruções ao modelo por nível e as rotas (com modelo e voz falsos).
//   node --test teste/ingles-v2.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { MISSOES, UNIDADES, missaoPorId } from '../ingles-curso.mjs'
import { INTERVALOS, adicionarAoBaralho, compararFala, limitarBaralho, normalizarFrase, porCaixa, responderItem, vencidos, somarDias } from '../ingles-baralho.mjs'
import { alvosDaSemana, limparProgresso, marcoDeSequencia, metaDoDia, metricasDaPassada, sequencia, tresErros, xpDaPassada, xpDaVoz } from '../ingles-progresso.mjs'
import { instrucaoDoEntrevistador, instrucaoDoParceiro, instrucaoDoSam, lerCorrecao, pareceperdido, perguntaRepetida, perguntasDe } from '../ingles-modelo.mjs'
import { AQUECIMENTO, SEMANAS, abertas, niveisAbertos, proximaDepois, proximasPassadas, semanaAtual, sugerirNivel } from '../ingles-trilha.mjs'
import { cenaDe, criarIngles, velocidadeDaVoz, vozDoNivel } from '../ingles.mjs'

const HOJE = '2026-12-20' // domingo
const prog = (bruto = {}) => limparProgresso({ versao: 2, ...bruto }, { hoje: HOJE })
const comNiveis = (niveis, extra = {}) => prog({ missoes: Object.fromEntries(Object.entries(niveis).map(([id, nivel]) => [id, { nivel, vezes: 1, ...(extra[id] ?? {}) }])) })

// ---------- trilha ----------

test('trilha: aquecimento com as 12 cenas do estágio 1 e 12 semanas na ordem do desenho, intercalando os objetivos', () => {
  assert.equal(AQUECIMENTO.missoes.length, 12)
  assert.ok(AQUECIMENTO.missoes.every((id) => id.startsWith('e1')))
  assert.deepEqual(SEMANAS.map((s) => s.unidade), ['e3u1', 'e2u1', 'e4u1', 'e3u2', 'e2u2', 'e4u2', 'e3u3', 'e2u3', 'e4u3', 'e5u1', 'e5u2', 'e5u3'])
  assert.deepEqual(SEMANAS.map((s) => s.trilha).slice(0, 3), ['entrevista', 'trabalho', 'morar fora'])
  for (const s of SEMANAS) {
    const u = UNIDADES.find((x) => x.id === s.unidade)
    assert.equal(s.titulo, u.titulo, 'o título vem do curso')
    assert.equal(s.missoes.length, 4)
    assert.ok(missaoPorId(s.desafio).desafio)
  }
  assert.equal(new Set(SEMANAS.flatMap((s) => s.missoes)).size, 48)
})

test('trilha: o que abre — aquecimento todo, semana 1 cena 1, todos os desafios; a cena seguinte com nível ≥ 1; a semana seguinte com o desafio no 2', () => {
  const comeco = abertas(prog())
  for (const id of AQUECIMENTO.missoes) assert.ok(comeco.has(id), id)
  assert.ok(comeco.has('e3u1m1') && !comeco.has('e3u1m2'))
  for (const s of SEMANAS) assert.ok(comeco.has(s.desafio), `desafio ${s.desafio} sempre aberto`)
  assert.ok(!comeco.has('e2u1m1'), 'semana 2 fechada')
  assert.equal(comeco.size, 12 + 1 + 12)
  assert.ok(abertas(comNiveis({ e3u1m1: 1 })).has('e3u1m2'))
  assert.ok(!abertas(comNiveis({ e3u1m4: 1 })).has('e2u1m1'), 'desafio no nível 1 não abre a semana seguinte')
  const pulou = abertas(comNiveis({ e3u1m4: 2 }))
  assert.ok(pulou.has('e2u1m1') && !pulou.has('e2u1m2') && !pulou.has('e3u1m2'))
})

test('trilha: níveis abertos — do 1 até um acima do maior feito; o desafio começa direto no 2; missão fechada não tem nível', () => {
  assert.deepEqual(niveisAbertos(prog(), 'e3u1m1'), [1])
  assert.deepEqual(niveisAbertos(comNiveis({ e3u1m1: 1 }), 'e3u1m1'), [1, 2])
  assert.deepEqual(niveisAbertos(comNiveis({ e3u1m1: 3 }), 'e3u1m1'), [1, 2, 3])
  assert.deepEqual(niveisAbertos(prog(), 'e3u1m4'), [1, 2])
  assert.deepEqual(niveisAbertos(comNiveis({ e3u1m4: 2 }), 'e3u1m4'), [1, 2, 3])
  assert.deepEqual(niveisAbertos(prog(), 'e3u1m2'), [])
  assert.deepEqual(niveisAbertos(prog(), 'e1u3m2'), [1], 'aquecimento aberto, mas no nível 1')
})

test('próxima passada: sobe se passou, repete se não, desce depois de duas falhas seguidas acima do 1', () => {
  assert.equal(sugerirNivel(prog(), 'e3u1m1'), 1)
  assert.equal(sugerirNivel(comNiveis({ e3u1m1: 1 }), 'e3u1m1'), 2)
  assert.equal(sugerirNivel(comNiveis({ e3u1m1: 1 }, { e3u1m1: { falhas: { 2: 1 } } }), 'e3u1m1'), 2, 'uma falha: repete')
  assert.equal(sugerirNivel(comNiveis({ e3u1m1: 1 }, { e3u1m1: { falhas: { 2: 2 } } }), 'e3u1m1'), 1, 'duas falhas no 2: desce')
  assert.equal(sugerirNivel(prog({ missoes: { e3u1m1: { nivel: 0, falhas: { 1: 5 } } } }), 'e3u1m1'), 1, 'no 1 não há para onde descer')
  assert.equal(sugerirNivel(comNiveis({ e3u1m1: 3 }), 'e3u1m1'), 3)
})

test('lição do dia: a missão da vez e a mesma um nível acima; no 3, a cena seguinte; semana fechada passa à seguinte', () => {
  const nomes = (lista) => lista.map((x) => `${x.missao}@${x.nivel}`)
  assert.deepEqual(nomes(proximasPassadas(prog())), ['e3u1m1@1', 'e3u1m1@2'])
  assert.deepEqual(nomes(proximasPassadas(comNiveis({ e3u1m1: 1 }))), ['e3u1m1@2', 'e3u1m1@3'])
  assert.deepEqual(nomes(proximasPassadas(comNiveis({ e3u1m1: 2 }))), ['e3u1m1@3', 'e3u1m2@1'])
  assert.deepEqual(nomes(proximasPassadas(comNiveis({ e3u1m1: 3 }))), ['e3u1m2@1', 'e3u1m2@2'])
  const semana1 = comNiveis({ e3u1m1: 3, e3u1m2: 3, e3u1m3: 3, e3u1m4: 2 })
  assert.equal(semanaAtual(semana1).numero, 2)
  assert.deepEqual(nomes(proximasPassadas(semana1)), ['e2u1m1@1', 'e2u1m1@2'])
  assert.equal(proximasPassadas(prog())[0].semana, 1)
  // Depois de uma passada: passou no 2 → 3; não passou no 2 → repete; passou no 3 → cena seguinte.
  assert.deepEqual(proximaDepois(comNiveis({ e3u1m1: 2 }), 'e3u1m1', 2, true).nivel, 3)
  assert.deepEqual(proximaDepois(comNiveis({ e3u1m1: 1 }, { e3u1m1: { falhas: { 2: 1 } } }), 'e3u1m1', 2, false).nivel, 2)
  assert.deepEqual(proximaDepois(comNiveis({ e3u1m1: 1 }, { e3u1m1: { falhas: { 2: 2 } } }), 'e3u1m1', 2, false).nivel, 1)
  assert.equal(proximaDepois(comNiveis({ e3u1m1: 3 }), 'e3u1m1', 3, true).missao, 'e3u1m2')
})

// ---------- baralho ----------

test('baralho: caixas 0 a 6 com 0, 1, 2, 4, 8, 16 e 32 dias; errou volta para a 1 (amanhã)', () => {
  assert.deepEqual(INTERVALOS, [0, 1, 2, 4, 8, 16, 32])
  let { baralho, item } = adicionarAoBaralho([], { dito: 'I have 30 years', certo: 'I am 30 years old', tipo: 'grammar' }, HOJE)
  assert.equal(item.caixa, 0)
  assert.equal(item.proxima, HOJE, 'item novo vence no mesmo dia')
  const proximas = []
  let dia = HOJE
  for (let i = 0; i < 7; i++) { responderItem(item, true, dia); proximas.push([item.caixa, item.proxima]); dia = item.proxima }
  assert.deepEqual(proximas.map(([c]) => c), [1, 2, 3, 4, 5, 6, 6])
  assert.equal(proximas[0][1], somarDias(HOJE, 1))
  assert.equal(proximas[1][1], somarDias(HOJE, 1 + 2))
  assert.equal(proximas[5][1], somarDias(HOJE, 1 + 2 + 4 + 8 + 16 + 32))
  responderItem(item, false, '2027-03-01')
  assert.deepEqual([item.caixa, item.proxima, item.falhas], [1, '2027-03-02', 1])
  assert.equal(item.acertos, 7)
  assert.equal(baralho.length, 1)
})

test('baralho: a mesma forma certa (normalizada) não entra de novo — soma uma falha e, de caixa alta, volta para a 1', () => {
  let b = adicionarAoBaralho([], { dito: 'I have 30 years', certo: 'I am 30 years old.' }, HOJE).baralho
  b[0].caixa = 4
  b[0].proxima = '2027-01-10'
  const r = adicionarAoBaralho(b, { dito: 'I has 30 years', certo: "i'm thirty years old" }, HOJE)
  assert.equal(r.novo, false)
  assert.equal(r.baralho.length, 1)
  assert.deepEqual([b[0].falhas, b[0].caixa, b[0].proxima], [1, 1, somarDias(HOJE, 1)])
  // Na caixa 0 (aprendendo hoje), repetir não adia.
  const novo = adicionarAoBaralho([], { certo: 'for six years' }, HOJE).baralho
  adicionarAoBaralho(novo, { certo: 'For six years!' }, HOJE)
  assert.deepEqual([novo[0].caixa, novo[0].proxima, novo[0].falhas], [0, HOJE, 1])
})

test('baralho: vencidos na ordem (mais atrasado, caixa mais baixa), teto de 400 tira os de caixa alta e antigos, contagem por caixa', () => {
  const item = (certo, caixa, proxima, criado) => ({ id: certo, certo, dito: '', caixa, proxima, criado, acertos: 0, falhas: 0 })
  const b = [item('a b', 2, '2026-12-19', '1'), item('c d', 1, '2026-12-20', '2'), item('e f', 0, '2026-12-19', '3'), item('g h', 3, '2026-12-25', '4')]
  assert.deepEqual(vencidos(b, HOJE).map((i) => i.certo), ['e f', 'a b', 'c d'])
  assert.deepEqual(vencidos(b, HOJE, 2).map((i) => i.certo), ['e f', 'a b'])
  assert.deepEqual(porCaixa(b), [1, 1, 1, 1, 0, 0, 0])
  const muitos = Array.from({ length: 403 }, (_, i) => item(`frase ${i}`, i < 5 ? 6 : 1, HOJE, String(i).padStart(4, '0')))
  const limitado = limitarBaralho(muitos)
  assert.equal(limitado.length, 400)
  assert.deepEqual(muitos.filter((i) => !limitado.includes(i)).map((i) => i.certo), ['frase 0', 'frase 1', 'frase 2'], 'saem os de caixa 6 mais antigos')
})

test('fala dita certo: palavras na ordem, sem ligar para pontuação, maiúscula, "uh", contração e número por extenso', () => {
  const ok = (fala, certo, dito) => compararFala(fala, certo, dito).acertou
  assert.ok(ok('I am 30 years old', 'I am 30 years old.'))
  assert.ok(ok("i'm thirty years old", 'I am 30 years old'))
  assert.ok(ok('Um, I am, uh, 30 years old', "I'm 30 years old."))
  assert.ok(ok("I've been working here for six years", 'I have been working here for 6 years'))
  assert.ok(ok("It doesn't depend on me", 'It does not depend on me'))
  assert.ok(ok("He's been there", 'He has been there'), "'s antes de been é has")
  assert.equal(compararFala('I am 30 years old', 'I am 30 years old').semelhanca, 1)
  assert.equal(compararFala('', 'x').acertou, false)
})

test('fala dita certo: quase lá não passa quando falta o próprio conserto ou o erro volta; a ordem conta', () => {
  const r = (fala, certo, dito) => compararFala(fala, certo, dito)
  // Sem o "old": 5 de 6 palavras (0,83), mas o conserto era justamente o "am" e o "old".
  assert.equal(r('I am 30 years', 'I am 30 years old', 'I have 30 years').acertou, false)
  assert.equal(r('I am 30 years', 'I am 30 years old').acertou, true, 'sem o dito, vale só a regra dos 80%')
  assert.equal(r('I have 30 years old', 'I am 30 years old', 'I have 30 years').acertou, false, 'o erro de volta')
  assert.equal(r('since six years', 'for six years', 'since 6 years').acertou, false)
  assert.equal(r('for six years', 'for six years', 'since 6 years').acertou, true)
  assert.equal(r('I want to go to home', 'I want to go home', 'I want to go to home').acertou, false, 'a palavra que a correção tirou não pode sobrar')
  assert.equal(r('I want to go home', 'I want to go home', 'I want to go to home').acertou, true)
  assert.equal(r('people are', 'the people are', 'the people is').acertou, false, '2 de 3 palavras')
  assert.equal(r('years old am I 30', 'I am 30 years old').acertou, false, 'fora de ordem')
  assert.ok(r('years old am I 30', 'I am 30 years old').semelhanca < 0.8)
  assert.equal(r('I currently work at a bank', 'I currently work at a bank', 'I actually work at a bank').acertou, true)
})

// ---------- migração e formato ----------

test('migração v1 → v2: estrelas viram nível, a meta antiga conta, os últimos erros únicos entram no baralho vencidos hoje', () => {
  const erros = Array.from({ length: 70 }, (_, i) => ({ dito: `x ${i}`, certo: `frase certa ${i % 65}`, tipo: 'grammar', explicacao: 'e', missao: 'e1u1m1', quando: `2026-12-1${i % 10}T10:00:00.000Z` }))
  const v1 = { versao: 1, xp: 300, missoes: { e1u1m1: { estrelas: 2, vezes: 3, feita: '2026-12-18T10:00:00.000Z' }, e3u1m4: { estrelas: 3, vezes: 1 } }, dias: { '2026-12-18': { xp: 75, falas: 7 }, '2026-12-19': { xp: 20, falas: 2 } }, erros }
  const p = limparProgresso(v1, { hoje: HOJE })
  assert.equal(p.versao, 2)
  assert.equal(p.missoes.e1u1m1.nivel, 2)
  assert.equal(p.missoes.e3u1m4.nivel, 3)
  assert.deepEqual(p.dias['2026-12-18'], { xp: 75, falas: 7, vozSeg: 0, sessaoSeg: 0, baralho: 0, metaV1: true })
  assert.equal(p.dias['2026-12-19'].metaV1, undefined)
  assert.equal(p.baralho.length, 60, 'até 60')
  assert.ok(p.baralho.every((i) => i.proxima === HOJE && i.caixa === 0 && i.origem === 'v1'))
  assert.equal(new Set(p.baralho.map((i) => normalizarFrase(i.certo))).size, 60, 'únicos')
  assert.ok(p.baralho.some((i) => i.certo === 'frase certa 4'), 'entram os mais recentes (o fim da lista)')
  assert.deepEqual(p.ajustes, { correcao: 'padrao', velocidade: 'normal', voz: 'af_heart', maosLivres: true, metaMin: 15 })
  // A v2 lida de novo fica igual (nada é semeado duas vezes).
  assert.deepEqual(limparProgresso(JSON.parse(JSON.stringify(p)), { hoje: '2027-01-05' }), p)
  assert.equal(sequencia(p.dias, HOJE).dias, 1, 'o dia 18 com a meta antiga conta; o 19 é coberto por congelamento')
})

test('formato v2: campos desconhecidos saem, valores fora da faixa são presos, ajustes inválidos voltam ao padrão', () => {
  const p = prog({
    missoes: { e3u1m1: { nivel: 7, vezes: 1, falhas: { 2: 3, 9: 1 } } }, intruso: true,
    ajustes: { correcao: 'brava', velocidade: 'rapido', voz: 'bm_george', maosLivres: 'sim', metaMin: 25 },
    memoria: { fatos: ['He lives in Brazil.', 'he lives in brazil', '', 'He likes hiking.'] },
    historias: [{ id: 'abc', titulo: 'Plataforma', notas: 'x', nivel: 5 }, { id: 'MAL id', titulo: 'x' }],
    baralho: [{ certo: 'for six years', caixa: 9, proxima: 'ontem' }, { certo: 'For six years.' }],
  })
  assert.deepEqual(p.missoes.e3u1m1, { nivel: 3, vezes: 1, feita: null, ultima: null, falhas: { 2: 3 } })
  assert.equal('intruso' in p, false)
  assert.deepEqual(p.ajustes, { correcao: 'padrao', velocidade: 'rapido', voz: 'bm_george', maosLivres: true, metaMin: 15 })
  assert.deepEqual(p.memoria.fatos, ['He lives in Brazil.', 'He likes hiking.'])
  assert.deepEqual(p.historias.map((h) => [h.id, h.nivel]), [['abc', 3]])
  assert.equal(p.baralho.length, 1, 'duplicata pelo id (forma certa normalizada)')
  assert.equal(p.baralho[0].caixa, 6)
})

// ---------- meta, sequência e pontos ----------

test('meta do dia: 15 min de lição ou 5 min de voz; dia leve com 5 respostas de baralho; cada dia guarda a sua meta', () => {
  assert.deepEqual(metaDoDia(undefined), { metaMin: 15, vozSeg: 0, sessaoSeg: 0, metaVozSeg: 300, metaSessaoSeg: 900, cumprida: false, leve: false, baralho: 0 })
  assert.equal(metaDoDia({ vozSeg: 300 }).cumprida, true)
  assert.equal(metaDoDia({ sessaoSeg: 900 }).cumprida, true)
  assert.equal(metaDoDia({ vozSeg: 299, sessaoSeg: 899 }).cumprida, false)
  assert.deepEqual([metaDoDia({ baralho: 5 }).leve, metaDoDia({ baralho: 4 }).leve], [true, false])
  assert.equal(metaDoDia({ sessaoSeg: 1000, baralho: 5 }).leve, false, 'meta cumprida não é dia leve')
  assert.equal(metaDoDia({ sessaoSeg: 900, metaMin: 30 }).cumprida, false, 'o dia que tinha meta de 30 min')
  assert.equal(metaDoDia({ vozSeg: 200 }, 10).cumprida, true, 'meta de 10 min: 200 s de voz')
})

test('sequência: hoje ainda não quebra; até 2 congelamentos por semana cobrem dias perdidos; congelamento solto no começo não conta', () => {
  const ok = { sessaoSeg: 900 }
  assert.equal(sequencia({}, HOJE).dias, 0)
  // seg 14, ter 15 perdido, qua 16, qui 17, sex 18 perdido, sáb 19, dom 20 (hoje) sem nada ainda
  const dias = { '2026-12-14': ok, '2026-12-16': ok, '2026-12-17': ok, '2026-12-19': ok }
  const s = sequencia(dias, HOJE)
  assert.deepEqual([s.dias, s.congelamentosUsados, s.congelamentosNaSemana, s.congelamentosRestantes, s.hojeConta], [4, 2, 2, 0, false])
  assert.equal(sequencia({ ...dias, '2026-12-20': ok }, HOJE).dias, 5)
  // Três dias perdidos na mesma semana: o terceiro quebra.
  assert.equal(sequencia({ '2026-12-14': ok, '2026-12-18': ok }, HOJE).dias, 1, 'ter, qua e qui perdidos na mesma semana: a sequência é só a sexta (o sábado fica coberto)')
  // Os congelamentos são por semana ISO: domingo 13 e segunda 14 ficam em semanas diferentes.
  const virada = { '2026-12-11': ok, '2026-12-15': ok }
  assert.deepEqual([sequencia(virada, '2026-12-15').dias, sequencia(virada, '2026-12-15').congelamentosUsados], [2, 3])
  // Congelamento sem dia cumprido antes dele (no começo da sequência) não é usado.
  assert.deepEqual([sequencia({ '2026-12-19': ok }, HOJE).dias, sequencia({ '2026-12-19': ok }, HOJE).congelamentosUsados], [1, 0])
  // Dia leve e a meta antiga da v1 contam.
  assert.equal(sequencia({ '2026-12-18': { baralho: 5 }, '2026-12-19': { metaV1: true } }, HOJE).dias, 2)
  assert.equal(sequencia({ '2026-12-10': ok }, HOJE).dias, 0, 'longe demais: os congelamentos acabam')
})

test('marcos de sequência: 3, 7, 14 e 30 dias, uma vez cada; quebrou, volta a comemorar', () => {
  assert.deepEqual(marcoDeSequencia(2, 0), { marco: null, celebrado: 0 })
  assert.deepEqual(marcoDeSequencia(3, 0), { marco: 3, celebrado: 3 })
  assert.deepEqual(marcoDeSequencia(4, 3), { marco: null, celebrado: 3 })
  assert.deepEqual(marcoDeSequencia(7, 3), { marco: 7, celebrado: 7 })
  assert.deepEqual(marcoDeSequencia(1, 7), { marco: null, celebrado: 0 })
  assert.deepEqual(marcoDeSequencia(3, 0).marco, 3)
})

test('pontos: 1 a cada 5 s de voz (até 12 por fala), passada 10 × nível (+10 se passou), livre como nível 2, prova 30', () => {
  assert.deepEqual([xpDaVoz(4.9), xpDaVoz(5), xpDaVoz(59), xpDaVoz(60), xpDaVoz(300), xpDaVoz(-1)], [0, 1, 11, 12, 12, 0])
  assert.equal(xpDaPassada({ tipo: 'cena', nivel: 1, passou: true }), 20)
  assert.equal(xpDaPassada({ tipo: 'cena', nivel: 3, passou: false }), 30)
  assert.equal(xpDaPassada({ tipo: 'historia', nivel: 2, passou: true }), 30)
  assert.equal(xpDaPassada({ tipo: 'livre', passou: true }), 30)
  assert.equal(xpDaPassada({ tipo: 'prova' }), 30)
})

// ---------- alvos, três erros e métricas ----------

test('alvos da semana: os 1 ou 2 tipos mais frequentes nos últimos 14 dias, fora "unnatural"', () => {
  const e = (tipo, dia) => ({ dito: 'a', certo: 'b', tipo, quando: `${dia}T10:00:00.000Z` })
  const erros = [e('preposition', '2026-12-19'), e('preposition', '2026-12-18'), e('preposition', '2026-12-01'), e('verb_tense', '2026-12-17'), e('verb_tense', '2026-12-16'), e('grammar', '2026-12-20'), e('unnatural', '2026-12-20'), e('unnatural', '2026-12-19'), e('unnatural', '2026-12-19')]
  assert.deepEqual(alvosDaSemana(erros, HOJE), ['preposition', 'verb_tense'], 'empate em 2: o mais recente primeiro; o de 01/12 ficou fora')
  assert.deepEqual(alvosDaSemana([e('grammar', '2026-12-20')], HOJE), ['grammar'], 'sem nenhum com 2, o mais frequente')
  assert.deepEqual(alvosDaSemana([e('unnatural', '2026-12-20')], HOJE), [])
  assert.deepEqual(alvosDaSemana([], HOJE), [])
})

test('três erros principais: primeiro os de tipo-alvo, depois os recorrentes, depois a ordem; sem repetir a forma certa', () => {
  const erros = [
    { dito: 'a1', certo: 'um certo', tipo: 'grammar' },
    { dito: 'a2', certo: 'dois certo', tipo: 'vocabulary' },
    { dito: 'a3', certo: 'tres certo', tipo: 'preposition' },
    { dito: 'a4', certo: 'Um certo.', tipo: 'grammar' },
    { dito: 'a5', certo: 'cinco certo', tipo: 'word_order' },
  ]
  const r = tresErros(erros, { alvos: ['preposition'], anteriores: [{ certo: 'cinco certo' }] })
  assert.deepEqual(r.map((x) => x.certo), ['tres certo', 'um certo', 'cinco certo'])
  assert.deepEqual(r.map((x) => [x.alvo, x.recorrente]), [[true, false], [false, true], [false, true]])
  assert.deepEqual(tresErros([], {}), [])
})

test('métricas da passada: palavras por minuto de voz (com 10 s ou mais) e erros por 100 palavras', () => {
  assert.deepEqual(metricasDaPassada({ vozSeg: 60, palavras: 110, erros: 3 }), { ppm: 110, errosPor100: 2.7 })
  assert.deepEqual(metricasDaPassada({ vozSeg: 8, palavras: 20, erros: 0 }), { ppm: null, errosPor100: 0 })
  assert.deepEqual(metricasDaPassada({}), { ppm: null, errosPor100: null })
})

// ---------- o que vai para o modelo ----------

test('parceiro por nível: 1 paciente e devolve de passagem; 2 outro interlocutor e perguntas novas; 3 realista, interrompe e cobra', () => {
  const m = missaoPorId('e1u1m1')
  const cena = { segredo: 'There is a team lunch every Friday.', outro: { papel: 'Omar, a backend developer', abertura: 'Hey!' } }
  const n1 = instrucaoDoParceiro(m, { nivel: 1, cena, batePapo: true })
  assert.match(n1, /Your role: Emma, a friendly coworker/)
  assert.match(n1, /patient/i)
  assert.match(n1, /as a statement and never as a question[\s\S]*Oh, so you're 30!/)
  assert.match(n1, /at most 30 words/)
  assert.match(n1, /Never correct his English explicitly/)
  const n2 = instrucaoDoParceiro(m, { nivel: 2, cena })
  assert.match(n2, /Your role: Omar, a backend developer/)
  assert.match(n2, /never talked with him before/)
  assert.match(n2, /fresh follow-up questions/)
  assert.doesNotMatch(n2, /you're 30/)
  const n3 = instrucaoDoParceiro(m, { nivel: 3, cena })
  assert.match(n3, /Your role: Emma/)
  assert.match(n3, /interrupt/)
  assert.match(n3, /push back/)
  for (const t of [n1, n2, n3]) {
    assert.match(t, /Information only you have.*team lunch every Friday.*reveal it only when he asks/)
    assert.match(t, /End every reply with exactly one question/)
  }
  // Sem `outro` no conteúdo, o nível 2 reaproveita o papel da cena.
  assert.match(instrucaoDoParceiro(m, { nivel: 2, cena: {} }), /Your role: Emma/)
})

test('parceiro: perguntas já feitas, tarefas cumpridas, hora de fechar e reformular quando ele se perde', () => {
  const m = missaoPorId('e3u1m1')
  const t = instrucaoDoParceiro(m, { nivel: 1, perguntasFeitas: ['Could you tell me a bit about yourself?', 'Why this company?'], feitos: ['a'] })
  assert.match(t, /already asked these questions[\s\S]*Could you tell me a bit about yourself\?[\s\S]*Why this company\?/)
  assert.match(t, /He has already done \(a\)\. Give him natural chances to do \(b\), \(c\)\./)
  const fim = instrucaoDoParceiro(m, { nivel: 1, encerrar: true, feitos: ['a', 'b', 'c'] })
  assert.match(fim, /ending now/)
  assert.match(fim, /Do NOT ask any question/)
  assert.doesNotMatch(fim, /End every reply with exactly one question/)
  assert.doesNotMatch(fim, /Give him natural chances/)
  assert.match(instrucaoDoParceiro(m, { perdido: true }), /He seems lost[\s\S]*simpler words/)
  assert.doesNotMatch(instrucaoDoParceiro(m, {}), /He seems lost/)
})

test('Sam lembra dele; o entrevistador faz um seguimento e depois fecha', () => {
  const sam = instrucaoDoSam({ sam: { papel: 'Sam, a friend in Toronto' }, fatos: ['He is starting a new course in March.'] })
  assert.match(sam, /You are Sam, a friend in Toronto/)
  assert.match(sam, /Things you remember about him[\s\S]*starting a new course in March/)
  assert.match(sam, /practice SPOKEN English/)
  assert.doesNotMatch(instrucaoDoSam({}), /Things you remember/)
  const e = { papel: 'Mark, an engineering manager', estilo: 'asks for specifics' }
  const seg = instrucaoDoEntrevistador({ entrevistador: e, pergunta: 'Tell me about a conflict.', fase: 'seguimento' })
  assert.match(seg, /You are Mark[\s\S]*asks for specifics[\s\S]*Tell me about a conflict\.[\s\S]*exactly ONE follow-up question/)
  assert.match(instrucaoDoEntrevistador({ entrevistador: e, pergunta: 'x', fase: 'fim' }), /Do NOT ask anything else/)
})

test('sinais de que ele se perdeu, sem chamada ao modelo; perguntas repetidas do parceiro', () => {
  for (const f of ['Sorry?', 'sorry', 'What?', 'Could you repeat that, please?', 'Can you speak more slowly?', 'What do you mean?', "I don't understand", 'Say that again?', 'não entendi', 'Como assim?', 'desculpa, pode falar devagar']) assert.ok(pareceperdido(f), f)
  for (const f of ['What about you?', "I'm sorry to hear that, it must be hard", 'The API got slower after the deploy', 'I repeat the tests every night', 'Nice to meet you', '']) assert.ok(!pareceperdido(f), f)
  assert.deepEqual(perguntasDe('Great. What do you do? I work on payments. Where are you from?'), ['What do you do?', 'Where are you from?'])
  assert.ok(perguntaRepetida('So, where are you from originally?', ['Where are you from originally?']))
  assert.ok(perguntaRepetida('What do you do for work?', ['What do you do for work?']))
  assert.ok(!perguntaRepetida('How long have you been a developer?', ['Where are you from?', 'What brings you here?']))
})

test('a correção traz "perdido"; a voz muda por nível e a velocidade fica entre 0,7 e 1,3', () => {
  assert.equal(lerCorrecao('{"corrigido":"Sorry, can you repeat?","erros":[],"melhor":"","objetivos":[],"nivel":2,"perdido":true}', 'Sorry can you repeat').perdido, true)
  assert.equal(lerCorrecao('{"corrigido":"Hi.","erros":[],"melhor":"","objetivos":[],"nivel":2}', 'Hi').perdido, false)
  assert.equal(vozDoNivel('af_heart', 1), 'af_heart')
  assert.equal(vozDoNivel('af_heart', 2), 'am_michael')
  assert.equal(vozDoNivel('am_adam', 2), 'af_heart')
  assert.equal(vozDoNivel('af_heart', 2, 'f'), 'af_bella', 'o gênero do outro interlocutor, quando o conteúdo diz')
  assert.equal(vozDoNivel('af_heart', 3), 'bf_emma')
  assert.equal(vozDoNivel('am_eric', 3), 'bm_george')
  assert.equal(vozDoNivel('bf_emma', 3), 'bf_isabella', 'britânica diferente da escolhida')
  assert.equal(velocidadeDaVoz(1, 'normal', 'B2'), 0.85)
  assert.equal(velocidadeDaVoz(3, 'normal', 'C1'), 1.21)
  assert.equal(velocidadeDaVoz(1, 'lento', 'A2'), 0.7, 'preso no mínimo')
  assert.equal(velocidadeDaVoz(3, 'rapido', 'C1'), 1.3, 'preso no máximo')
})

test('conteúdo das cenas: expressões do arquivo novo, com reserva nas frases da missão', () => {
  const c = cenaDe(missaoPorId('e1u1m1'))
  assert.ok(c.expressoes.length >= 3 && c.expressoes.length <= 6 && c.expressoes.every((e) => e.en))
  const semConteudo = cenaDe({ id: 'inexistente', frases: ['Nice to meet you.'] })
  assert.deepEqual(semConteudo, { expressoes: [{ en: 'Nice to meet you.', pt: '' }], segredo: null, outro: null })
})

// ---------- rotas, com modelo e voz falsos ----------

const ARQUIVO = path.join(os.tmpdir(), `ingles-v2-teste-${process.pid}.json`)
let relogio = new Date('2026-12-20T15:00:00')
const chamadas = []
const vozFalsa = { proxima: 'My name is Tiago and I have 30 years' }
let base
let servidor

function falaDe(mensagens) {
  const ultima = mensagens.findLast((m) => m.role === 'user')?.content ?? ''
  return /<<<([\s\S]*)>>>/.exec(ultima)?.[1] ?? ultima
}

async function* conversarFalso({ mensagens, extra, maxTokens }) {
  chamadas.push({ mensagens, extra, maxTokens })
  const nome = extra?.response_format?.json_schema?.name
  const fala = falaDe(mensagens)
  let saida
  if (nome === 'correcao') {
    const erros = []
    if (/I have 30 years/i.test(fala)) erros.push({ dito: 'I have 30 years', certo: 'I am 30 years old', tipo: 'grammar', explicacao: 'Idade usa to be.' })
    if (/since 6 years/i.test(fala)) erros.push({ dito: 'since 6 years', certo: 'for six years', tipo: 'preposition', explicacao: 'Duração usa for.' })
    saida = JSON.stringify({ corrigido: fala, erros, melhor: '', objetivos: [/my name/i.test(fala) && 'a', /years/i.test(fala) && 'b', /\?/.test(fala) && 'c'].filter(Boolean), nivel: 3, perdido: /repeat/i.test(fala) })
  } else if (nome === 'dica') saida = '{"dica":"I have been working as a developer for six years."}'
  else if (nome === 'comodizer') saida = '{"ingles":"Could you speak a bit more slowly?","nota":""}'
  else if (nome === 'memoria') saida = '{"fatos":["He is starting a new course in March.","He likes hiking.","He likes hiking."]}'
  else if (nome === 'prova') saida = JSON.stringify({ erros: [{ dito: 'I have 30 years', certo: 'I am 30 years old', tipo: 'grammar' }, { dito: 'invented words', certo: 'x', tipo: 'grammar' }] })
  else if (maxTokens === 1) saida = '.'
  else saida = 'Nice to hear that. What do you do?'
  for (const pedaco of saida.match(/.{1,12}/gs)) yield { tipo: 'texto', delta: pedaco }
}

const voz = {
  disponivel: () => ({ ouvir: true, falar: true, conversa: true }),
  ouvir: async () => ({ ok: true, texto: vozFalsa.proxima, ms: 5 }),
  falar: async (texto, { aoPedaco }) => { aoPedaco(new Float32Array(240), 24000); return { ok: true } },
  aquecer: async () => ({ ok: true }),
}

function json(res, status, dado) { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(dado)) }
async function lerCorpo(req) { let t = ''; for await (const p of req) t += p; if (!t) return {}; try { return JSON.parse(t) } catch { throw Object.assign(new Error('JSON inválido'), { status: 400 }) } }

before(async () => {
  fs.rmSync(ARQUIVO, { force: true })
  const ingles = criarIngles({ arquivo: ARQUIVO, prepararModelo: async () => ({ ok: true, url: 'http://falso', modelo: 'falso' }), conversar: conversarFalso, voz, agora: () => new Date(relogio) })
  servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    try { await ingles.api(req, res, url, url.pathname.split('/').filter(Boolean).slice(2), { json, lerCorpo, seguranca: {} }) } catch (e) { if (!res.headersSent) json(res, e.status ?? 500, { erro: e.message }) }
  })
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${servidor.address().port}/api/ingles`
})
after(async () => { await new Promise((r) => servidor.close(r)); for (const f of [ARQUIVO, `${ARQUIVO}.novo`]) fs.rmSync(f, { force: true }) })

async function api(metodo, caminho, corpo) {
  const r = await fetch(base + caminho, { method: metodo, headers: corpo === undefined ? {} : { 'content-type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) })
  const tipo = r.headers.get('content-type') ?? ''
  return { status: r.status, corpo: tipo.includes('json') ? await r.json() : await r.text() }
}
const eventos = (texto) => texto.split('\n\n').filter(Boolean).map((b) => ({ nome: /event: (\w+)/.exec(b)?.[1], dado: JSON.parse(/data: (.*)/.exec(b)?.[1] ?? 'null') }))
async function falar(sessao, fala) {
  const r = await api('POST', '/responder', { sessao, fala })
  return r.status === 200 ? eventos(r.corpo).find((e) => e.nome === 'fim' || e.nome === 'erro') : r
}
const instrucaoDaUltimaResposta = () => chamadas.findLast((c) => !c.extra?.response_format && c.maxTokens !== 1).mensagens[0].content
const tom = (segundos) => Buffer.alloc(Math.round(16000 * segundos) * 2, 1)
async function papo(sessao, audio) {
  const r = await fetch(`${base}/conversar?sessao=${sessao}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: audio })
  return eventos(await r.text())
}

test('rotas: o painel chega na v2, com a trilha, os níveis e o progresso migrado; /hoje monta a lição', async () => {
  fs.writeFileSync(ARQUIVO, JSON.stringify({ xp: 40, missoes: { e1u1m1: { estrelas: 1, vezes: 1 } }, erros: [{ dito: 'since 6 years', certo: 'for six years', tipo: 'preposition', quando: '2026-12-19T10:00:00.000Z' }] }))
  const r = await api('GET', '')
  assert.equal(r.status, 200)
  assert.equal(r.corpo.progresso.versao, 2)
  assert.equal(r.corpo.trilha.semanas.length, 12)
  assert.equal(r.corpo.trilha.semanas[0].aberta, true)
  assert.equal(r.corpo.trilha.semanas[1].aberta, false)
  assert.equal(r.corpo.niveis[3].nome, 'Realista')
  assert.equal(r.corpo.progresso.missoes.e1u1m1.nivel, 1)
  assert.deepEqual(r.corpo.resumo.niveisAbertos.e1u1m1, [1, 2])
  assert.equal(r.corpo.resumo.baralho.total, 1, 'o erro da v1 entrou no baralho')
  assert.ok(r.corpo.curso.estagios[0].unidades[0].missoes.every((m) => m.cenario === undefined))
  assert.equal(r.corpo.prova.tarefas.length, 3)
  const hoje = await api('GET', '/hoje?aquecer=1')
  assert.equal(hoje.status, 200)
  assert.deepEqual(hoje.corpo.passadas.map((p) => [p.missao, p.nivel]), [['e3u1m1', 1], ['e3u1m1', 2]])
  assert.deepEqual(hoje.corpo.semana, { numero: 1, unidade: 'e3u1', titulo: 'Triagem com o recrutador', trilha: 'entrevista' })
  assert.equal(hoje.corpo.baralho.length, 1)
  assert.equal(hoje.corpo.baralho[0].certo, 'for six years')
  assert.deepEqual([hoje.corpo.meta.metaVozSeg, hoje.corpo.meta.metaSessaoSeg, hoje.corpo.meta.cumprida], [300, 900, false])
  assert.deepEqual(hoje.corpo.sequencia.dias, 0)
  assert.deepEqual(hoje.corpo.alvos, ['preposition'])
  assert.equal(hoje.corpo.provaDevida, true)
  assert.equal(hoje.corpo.aquecendo, true)
  await new Promise((r2) => setTimeout(r2, 20))
  assert.equal(chamadas.at(-1).maxTokens, 1, 'o aquecimento carrega o modelo com um pedido mínimo')
  assert.equal((await api('GET', '/hoje?aquecer=1')).corpo.aquecendo, false, 'uma vez a cada 5 minutos')
})

test('rotas: iniciar uma cena por nível — fechado é 403, inválido é 400, o nível 2 traz o outro interlocutor e outra voz', async () => {
  assert.equal((await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m2' })).status, 403)
  assert.equal((await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m1', nivel: 2 })).status, 403)
  assert.equal((await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m1', nivel: 7 })).status, 400)
  assert.equal((await api('POST', '/iniciar', { tipo: 'cena', missao: 'nada' })).status, 404)
  assert.equal((await api('POST', '/iniciar', { tipo: 'outra' })).status, 400)
  const n1 = await api('POST', '/iniciar', { missao: 'e3u1m1' })
  assert.equal(n1.status, 201)
  assert.deepEqual([n1.corpo.tipo, n1.corpo.nivel, n1.corpo.voz, n1.corpo.velocidade, n1.corpo.dicas, n1.corpo.mostrarExpressoes, n1.corpo.cartao], ['cena', 1, 'af_heart', 0.81, 2, true, true])
  assert.ok(n1.corpo.expressoes.length >= 3 && n1.corpo.expressoes[0].en)
  assert.equal(n1.corpo.tarefas.length, 3)
  assert.equal(n1.corpo.minimoTarefas, 2)
  const desafio = await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m4', nivel: 2 })
  assert.equal(desafio.status, 201, 'o desafio começa direto no 2')
  const c = cenaDe(missaoPorId('e3u1m4'))
  assert.equal(desafio.corpo.papel, c.outro?.papel ?? missaoPorId('e3u1m4').papel)
  assert.equal(desafio.corpo.abertura, c.outro?.abertura ?? missaoPorId('e3u1m4').abertura)
  assert.notEqual(desafio.corpo.voz, 'af_heart')
  assert.deepEqual([desafio.corpo.dicas, desafio.corpo.mostrarExpressoes, desafio.corpo.minimoTarefas], [1, false, 3])
  for (const s of [n1, desafio]) await api('POST', '/sair', { sessao: s.corpo.sessao })
})

test('rotas: uma cena inteira — resposta, correção com cartão e alvo, dica com limite, "como se diz", cortes, concluir e consertar na revisão', async () => {
  const inicio = await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m1', nivel: 1 })
  const sessao = inicio.corpo.sessao
  const r1 = await falar(sessao, 'My name is Tiago and I work since 6 years with software')
  assert.equal(r1.nome, 'fim')
  const instr = instrucaoDaUltimaResposta()
  assert.match(instr, /Your role: Jessica/)
  assert.match(instr, /patient/i)
  assert.match(instr, /already asked these questions[\s\S]*tell me a bit about yourself/i, 'a abertura conta como pergunta já feita')
  const c1 = await api('POST', '/corrigir', { sessao })
  assert.equal(c1.status, 200)
  assert.equal(c1.corpo.mostrar, 'agora')
  assert.deepEqual(c1.corpo.correcao.erros.map((e) => [e.certo, e.alvo, e.digaCerto]), [['for six years', true, true]], 'preposição é o alvo (erro de ontem)')
  assert.deepEqual(c1.corpo.novosObjetivos, ['a', 'b'])
  assert.equal(c1.corpo.perdido, false)
  // Dica: duas no nível 1.
  const d1 = await api('POST', '/dica', { sessao })
  assert.deepEqual([d1.status, d1.corpo.restantes], [200, 1])
  assert.match(d1.corpo.dica, /developer/)
  assert.equal((await api('POST', '/dica', { sessao })).corpo.restantes, 0)
  assert.equal((await api('POST', '/dica', { sessao })).status, 409)
  const comoDiz = await api('POST', '/comodizer', { sessao, texto: 'pode falar mais devagar?' })
  assert.deepEqual([comoDiz.status, comoDiz.corpo.ingles, comoDiz.corpo.nota, comoDiz.corpo.contaAjuda], [200, 'Could you speak a bit more slowly?', undefined, false])
  assert.equal((await api('POST', '/comodizer', { sessao, texto: '' })).status, 400)
  assert.deepEqual((await api('POST', '/corte', { sessao })).corpo, { cortes: 1, sugerirApertar: false })
  assert.deepEqual((await api('POST', '/corte', { sessao })).corpo, { cortes: 2, sugerirApertar: true })
  // Ele se perde: a fala seguinte do parceiro reformula.
  await falar(sessao, 'Sorry? Can you repeat the question?')
  assert.match(instrucaoDaUltimaResposta(), /He seems lost/)
  const c2 = await api('POST', '/corrigir', { sessao })
  assert.equal(c2.corpo.perdido, true)
  await falar(sessao, 'I am looking for a remote job')
  assert.match(instrucaoDaUltimaResposta(), /He seems lost/, 'o "perdido" da correção vale para a próxima resposta')
  await api('POST', '/corrigir', { sessao })
  await falar(sessao, 'What is the next step?')
  assert.doesNotMatch(instrucaoDaUltimaResposta(), /He seems lost/)
  const c4 = await api('POST', '/corrigir', { sessao })
  assert.deepEqual(c4.corpo.estado.objetivos, ['a', 'b', 'c'])
  await falar(sessao, 'Great, thank you')
  assert.match(instrucaoDaUltimaResposta(), /ending now/, 'as três tarefas feitas: o parceiro fecha')
  await api('POST', '/corrigir', { sessao })
  relogio = new Date(relogio.getTime() + 5 * 60_000)
  const fim = await api('POST', '/concluir', { sessao })
  assert.equal(fim.status, 200)
  assert.deepEqual([fim.corpo.passou, fim.corpo.nivel, fim.corpo.melhorNivel, fim.corpo.melhorAntes, fim.corpo.xp], [true, 1, 1, 0, 20])
  assert.deepEqual(fim.corpo.tresErros.map((e) => [e.certo, e.alvo, e.recorrente]), [['for six years', true, true]])
  assert.equal(fim.corpo.novosNoBaralho, 0, 'a forma certa já estava no baralho (veio da v1)')
  assert.deepEqual(fim.corpo.proxima, { missao: 'e3u1m1', nivel: 2, titulo: 'Fale sobre você', semana: 1, desafio: false })
  assert.deepEqual(fim.corpo.abriu, ['e3u1m2'])
  assert.deepEqual(fim.corpo.objetivos, [true, true, true])
  assert.equal(fim.corpo.ajudas, 2)
  assert.ok(fim.corpo.expressoes.length >= 3)
  assert.equal((await api('POST', '/concluir', { sessao })).status, 404, 'a conversa acaba ao concluir')
  // Revisão do fim: dizer certo vale 5 pontos uma vez por erro, e a conta da passada sobe.
  const errado = await api('POST', '/consertar', { sessao, certo: 'for six years', dito: 'since 6 years', fala: 'since six years' })
  assert.deepEqual([errado.corpo.acertou, errado.corpo.xp], [false, 0])
  const certo = await api('POST', '/consertar', { sessao, certo: 'for six years', dito: 'since 6 years', fala: 'For six years.' })
  assert.deepEqual([certo.corpo.acertou, certo.corpo.xp, certo.corpo.consertados], [true, 5, 1])
  assert.equal((await api('POST', '/consertar', { sessao, certo: 'for six years', fala: 'for six years' })).corpo.xp, 0, 'uma vez só')
  assert.equal((await api('POST', '/consertar', { certo: 'for six years' })).status, 400)
  const progresso = await api('GET', '/progresso')
  const passada = progresso.corpo.tendencia.at(-1)
  assert.deepEqual([passada.tipo, passada.missao, passada.nivel, passada.passou], ['cena', 'e3u1m1', 1, true])
  const salvo = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'))
  assert.equal(salvo.passadas.at(-1).consertados, 1)
  assert.equal(salvo.passadas.at(-1).duracaoSeg, 300)
  assert.equal(salvo.passadas.at(-1).cortes, 2)
  assert.deepEqual(salvo.metricas, { cortes: 2, dicas: 2, comoSeDiz: 1, perguntasRepetidas: 4 }, 'o modelo falso repete a mesma pergunta nas cinco respostas')
  assert.equal(salvo.dias['2026-12-20'].sessaoSeg >= 300, true)
})

test('rotas: não passar conta falha; duas seguidas no mesmo nível sugerem o de baixo', async () => {
  for (let i = 0; i < 2; i++) {
    const s = (await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m1', nivel: 2 })).corpo.sessao
    await falar(s, 'ok')
    await api('POST', '/corrigir', { sessao: s })
    const fim = await api('POST', '/concluir', { sessao: s })
    assert.equal(fim.corpo.passou, false)
    assert.equal(fim.corpo.xp, 20)
    assert.equal(fim.corpo.proxima.nivel, i === 0 ? 2 : 1)
  }
  assert.equal(JSON.parse(fs.readFileSync(ARQUIVO, 'utf8')).missoes.e3u1m1.falhas['2'], 2)
  const vazio = (await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m1' })).corpo
  assert.equal(vazio.nivel, 1, 'sem nível no pedido, vale o sugerido')
  assert.equal((await api('POST', '/concluir', { sessao: vazio.sessao })).status, 409, 'sem nenhuma fala não conclui')
  await api('POST', '/sair', { sessao: vazio.sessao })
})

test('rotas: no nível 3 e no modo suave a correção fica para o fim; no rigoroso, todo erro pede "diga certo"', async () => {
  const p = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'))
  p.missoes.e3u1m1 = { nivel: 2, vezes: 3, falhas: {} }
  fs.writeFileSync(ARQUIVO, JSON.stringify(p))
  const n3 = await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m1', nivel: 3 })
  assert.deepEqual([n3.corpo.voz, n3.corpo.cartao, n3.corpo.dicas, n3.corpo.comoDizerContaAjuda], ['bf_emma', false, 0, true])
  await falar(n3.corpo.sessao, 'My name is Tiago and I have 30 years')
  assert.match(instrucaoDaUltimaResposta(), /interrupt/)
  const c = await api('POST', '/corrigir', { sessao: n3.corpo.sessao })
  assert.equal(c.corpo.mostrar, 'fim')
  assert.equal(c.corpo.correcao.erros[0].digaCerto, false)
  assert.equal((await api('POST', '/dica', { sessao: n3.corpo.sessao })).status, 409, 'no nível 3 não há dica')
  assert.equal((await api('POST', '/comodizer', { sessao: n3.corpo.sessao, texto: 'tenho 30 anos' })).corpo.contaAjuda, true)
  await api('POST', '/sair', { sessao: n3.corpo.sessao })
  for (const [modo, mostrar, digaCerto] of [['suave', 'fim', false], ['rigoroso', 'agora', true]]) {
    assert.equal((await api('PUT', '/ajustes', { correcao: modo })).status, 200)
    const s = (await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m1', nivel: 1 })).corpo.sessao
    await falar(s, 'My name is Tiago and I have 30 years')
    const k = await api('POST', '/corrigir', { sessao: s })
    assert.deepEqual([k.corpo.mostrar, k.corpo.correcao.erros[0].tipo, k.corpo.correcao.erros[0].digaCerto], [mostrar, 'grammar', digaCerto], modo)
    await api('POST', '/sair', { sessao: s })
  }
  await api('PUT', '/ajustes', { correcao: 'padrao' })
})

test('rotas: o bate-papo por voz soma os segundos da fala e dá 1 ponto a cada 5 s; a velocidade e a voz são as do nível', async () => {
  const s = (await api('POST', '/iniciar', { tipo: 'cena', missao: 'e3u1m1', nivel: 1 })).corpo.sessao
  const antes = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8')).dias['2026-12-20'].vozSeg
  const ev = await papo(s, tom(12))
  const ouvi = ev.find((e) => e.nome === 'ouvi').dado
  assert.deepEqual([ouvi.vozSeg, ouvi.xp], [12, 2])
  assert.deepEqual([...new Set(ev.map((e) => e.nome))], ['ouvi', 'texto', 'audio', 'resposta', 'fim'])
  assert.equal(ev.find((e) => e.nome === 'resposta').dado.estado.vozSeg, 12)
  const depois = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8')).dias['2026-12-20'].vozSeg
  assert.equal(Math.round((depois - antes) * 10) / 10, 12)
  // /ouvir também conta a voz (e entra na passada quando vem com a sessão).
  const r = await fetch(`${base}/ouvir?formato=pcm16&sessao=${s}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: tom(5) })
  assert.deepEqual(await r.json(), { texto: vozFalsa.proxima, ms: 5, vozSeg: 5, xp: 1 })
  const fim = await api('POST', '/concluir', { sessao: s })
  assert.equal(fim.corpo.vozSeg, 17)
  assert.equal(fim.corpo.palavras, 9)
  assert.equal(fim.corpo.ppm, Math.round(9 / (17 / 60)))
})

test('rotas: baralho — responder falando, corrigir o veredito no mesmo dia sem contar duas vezes, e validação', async () => {
  const b = await api('GET', '/baralho')
  assert.equal(b.status, 200)
  assert.ok(b.corpo.total >= 1 && b.corpo.porCaixa.length === 7)
  const item = b.corpo.vencidos.find((i) => i.certo === 'for six years')
  assert.ok(item && !('resp' in item))
  const xpAntes = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8')).xp
  const r1 = await api('POST', '/baralho/responder', { id: item.id, fala: 'For six years' })
  assert.deepEqual([r1.status, r1.corpo.acertou, r1.corpo.caixa, r1.corpo.proxima, r1.corpo.xp, r1.corpo.refeito], [200, true, 1, '2026-12-21', 3, false])
  const r2 = await api('POST', '/baralho/responder', { id: item.id, veredito: 'errei' })
  assert.deepEqual([r2.corpo.acertou, r2.corpo.caixa, r2.corpo.proxima, r2.corpo.xp, r2.corpo.refeito], [false, 1, '2026-12-21', 0, true])
  const r3 = await api('POST', '/baralho/responder', { id: item.id, veredito: 'acertei' })
  assert.deepEqual([r3.corpo.caixa, r3.corpo.xp], [1, 0], 'os pontos já tinham sido dados')
  const salvo = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'))
  assert.equal(salvo.xp, xpAntes + 3)
  assert.equal(salvo.dias['2026-12-20'].baralho, 1, 'uma resposta de baralho, não três')
  const it = salvo.baralho.find((i) => i.id === item.id)
  assert.deepEqual([it.acertos, it.falhas], [item.acertos + 1, item.falhas], 'o veredito trocado desfaz a resposta anterior')
  assert.equal((await api('POST', '/baralho/responder', { id: item.id })).status, 400)
  assert.equal((await api('POST', '/baralho/responder', { id: item.id, veredito: 'talvez' })).status, 400)
  assert.equal((await api('POST', '/baralho/responder', { id: 'naoexiste', fala: 'x' })).status, 404)
})

test('rotas: ajustes validados; a meta nova vale para hoje', async () => {
  const r = await api('PUT', '/ajustes', { velocidade: 'lento', voz: 'bm_george', maosLivres: false, metaMin: 30 })
  assert.equal(r.status, 200)
  assert.deepEqual(r.corpo.ajustes, { correcao: 'padrao', velocidade: 'lento', voz: 'bm_george', maosLivres: false, metaMin: 30 })
  assert.equal(r.corpo.meta.metaSessaoSeg, 1800)
  for (const ruim of [{ velocidade: 'turbo' }, { voz: 'x' }, { metaMin: 25 }, { maosLivres: 'sim' }, { correcao: 'brava' }, {}]) assert.equal((await api('PUT', '/ajustes', ruim)).status, 400, JSON.stringify(ruim))
  await api('PUT', '/ajustes', { velocidade: 'normal', voz: 'af_heart', maosLivres: true, metaMin: 15 })
})

test('rotas: banco de histórias — cadastrar, mudar, treinar uma rodada no tempo e apagar', async () => {
  assert.equal((await api('POST', '/historias', { titulo: '  ' })).status, 400)
  assert.equal((await api('POST', '/historias', { titulo: 'x'.repeat(121) })).status, 400)
  const nova = await api('POST', '/historias', { titulo: 'Plataforma de IA local', notas: 'medição, 12% mais rápido' })
  assert.equal(nova.status, 201)
  const id = nova.corpo.historia.id
  assert.deepEqual((await api('PUT', `/historias/${id}`, { titulo: 'Plataforma de IA' })).corpo.historia.titulo, 'Plataforma de IA')
  assert.equal((await api('PUT', `/historias/${id}`, {})).status, 400)
  assert.equal((await api('PUT', '/historias/naoexiste', { titulo: 'x' })).status, 404)
  assert.equal((await api('POST', '/iniciar', { tipo: 'historia', historia: id, rodada: 4 })).status, 400)
  assert.equal((await api('POST', '/iniciar', { tipo: 'historia', historia: 'nada', rodada: 1 })).status, 404)
  const rod = await api('POST', '/iniciar', { tipo: 'historia', historia: id, rodada: 3 })
  assert.deepEqual([rod.status, rod.corpo.tempoLimiteSeg, rod.corpo.dicas], [201, 90, 0])
  assert.ok(rod.corpo.pergunta.endsWith('?') || rod.corpo.pergunta.endsWith('.'))
  relogio = new Date(relogio.getTime() + 80_000)
  const monologo = 'The situation was that our local AI platform was slow. '.repeat(20)
  await falar(rod.corpo.sessao, monologo)
  assert.match(instrucaoDaUltimaResposta(), /exactly ONE follow-up question/)
  await falar(rod.corpo.sessao, 'I measured it and it was twelve percent faster')
  assert.match(instrucaoDaUltimaResposta(), /Do NOT ask anything else/)
  const fim = await api('POST', '/concluir', { sessao: rod.corpo.sessao })
  assert.deepEqual([fim.corpo.passou, fim.corpo.dentroDoTempo, fim.corpo.melhorNivel, fim.corpo.xp], [true, true, 3, 40])
  assert.deepEqual(fim.corpo.marcos.map((m) => m.tipo), ['historia'])
  // Fora do tempo: a rodada não sobe o nível.
  const lenta = await api('POST', '/iniciar', { tipo: 'historia', historia: id, rodada: 1 })
  relogio = new Date(relogio.getTime() + 200_000)
  await falar(lenta.corpo.sessao, 'A long story')
  await falar(lenta.corpo.sessao, 'An answer')
  const fora = await api('POST', '/concluir', { sessao: lenta.corpo.sessao })
  assert.deepEqual([fora.corpo.passou, fora.corpo.dentroDoTempo, fora.corpo.melhorNivel], [false, false, 3])
  const lista = await api('GET', '/historias')
  assert.deepEqual([lista.corpo.historias.length, lista.corpo.prontas, lista.corpo.historias[0].vezes], [1, 1, 2])
  assert.equal((await api('DELETE', `/historias/${id}`)).corpo.historias.length, 0)
  assert.equal((await api('DELETE', `/historias/${id}`)).status, 404)
})

test('rotas: conversa livre com o Sam — sem tarefas, fecha depois de 10 min, guarda até 5 fatos sem repetir; a memória pode ser apagada', async () => {
  const ini = await api('POST', '/iniciar', { tipo: 'livre' })
  assert.deepEqual([ini.status, ini.corpo.tipo, ini.corpo.nome, ini.corpo.tarefas.length, ini.corpo.cartao, ini.corpo.tempoSugeridoSeg], [201, 'livre', 'Sam', 0, false, 600])
  const s = ini.corpo.sessao
  await falar(s, "I'm starting a new course in March and I like hiking")
  assert.match(instrucaoDaUltimaResposta(), /You are Sam/)
  const k = await api('POST', '/corrigir', { sessao: s })
  assert.equal(k.corpo.mostrar, 'fim')
  relogio = new Date(relogio.getTime() + 11 * 60_000)
  await falar(s, 'Anyway, I have to go now')
  assert.match(instrucaoDaUltimaResposta(), /ending now/)
  const fim = await api('POST', '/concluir', { sessao: s })
  assert.deepEqual(fim.corpo.fatosNovos, ['He is starting a new course in March.', 'He likes hiking.'])
  assert.equal(fim.corpo.passou, false, 'conversa livre passa com 6 falas')
  assert.equal(fim.corpo.xp, 20)
  const mem = await api('GET', '/memoria')
  assert.deepEqual(mem.corpo.fatos, ['He is starting a new course in March.', 'He likes hiking.'])
  // A próxima conversa leva os fatos na instrução do Sam.
  const outra = (await api('POST', '/iniciar', { tipo: 'livre' })).corpo
  assert.equal(outra.lembra, 2)
  await falar(outra.sessao, 'Hi Sam')
  assert.match(instrucaoDaUltimaResposta(), /Things you remember about him[\s\S]*starting a new course/)
  await api('POST', '/sair', { sessao: outra.sessao })
  assert.deepEqual((await api('DELETE', '/memoria/0')).corpo.fatos, ['He likes hiking.'])
  assert.equal((await api('DELETE', '/memoria/9')).status, 404)
  assert.equal((await api('DELETE', '/memoria/x')).status, 400)
})

test('rotas: prova do mês — métricas por tarefa, com os erros conferidos; tarefa desconhecida é recusada', async () => {
  assert.equal((await api('POST', '/prova', { tarefas: [] })).status, 400)
  assert.equal((await api('POST', '/prova', { tarefas: [{ id: 'inventada', texto: 'x', vozSeg: 10 }] })).status, 400)
  assert.equal((await api('POST', '/prova', { tarefas: [{ id: 'projeto', texto: 'x', vozSeg: 9999 }] })).status, 400)
  const texto = 'I have 30 years and I built a local AI platform that runs on my own computer every day'
  const r = await api('POST', '/prova', { tarefas: [{ id: 'projeto', texto, vozSeg: 6, trechos: [10, 8] }, { id: 'fim-de-semana', texto: '', vozSeg: 0 }] })
  assert.equal(r.status, 200)
  const t = r.corpo.prova.tarefas[0]
  assert.deepEqual([t.palavras, t.ppm, t.trechoMedio, t.errosPor100], [19, null, 9, 5.3], 'só o erro que ele disse conta; com menos de 10 s de voz não há ppm')
  assert.deepEqual(r.corpo.prova.tarefas[1], { id: 'fim-de-semana', vozSeg: 0, palavras: 0, ppm: null, trechoMedio: null, errosPor100: null })
  const prog = await api('GET', '/progresso')
  assert.equal(prog.corpo.provas.length, 1)
  assert.equal(prog.corpo.semanas.length, 8)
  assert.ok(prog.corpo.semanas.at(-1).vozMin > 0)
  assert.equal(prog.corpo.prontidao.semanasEntrevista.length, 4)
  assert.equal((await api('GET', '/hoje')).corpo.provaDevida, false)
})

test('rotas: sequência pela API — meta de voz batida hoje conta, e o marco de 3 dias é comemorado uma vez', async () => {
  const p = JSON.parse(fs.readFileSync(ARQUIVO, 'utf8'))
  p.dias['2026-12-18'] = { xp: 0, falas: 0, vozSeg: 400, sessaoSeg: 0, baralho: 0 }
  p.dias['2026-12-19'] = { xp: 0, falas: 0, vozSeg: 0, sessaoSeg: 950, baralho: 0 }
  p.celebrados = { sequencia: 0 }
  fs.writeFileSync(ARQUIVO, JSON.stringify(p))
  const hoje = await api('GET', '/hoje')
  assert.equal(hoje.corpo.meta.cumprida, true, 'já passou de 15 min de lição hoje')
  assert.equal(hoje.corpo.sequencia.dias, 3)
  const s = (await api('POST', '/iniciar', { tipo: 'cena', missao: 'e1u1m1', nivel: 1 })).corpo.sessao
  await falar(s, 'Hi, nice to meet you')
  const fim = await api('POST', '/concluir', { sessao: s })
  assert.deepEqual(fim.corpo.marcos.filter((m) => m.tipo === 'sequencia').map((m) => m.dias), [3])
  const s2 = (await api('POST', '/iniciar', { tipo: 'cena', missao: 'e1u1m1', nivel: 1 })).corpo.sessao
  await falar(s2, 'Hi again')
  assert.deepEqual((await api('POST', '/concluir', { sessao: s2 })).corpo.marcos, [], 'uma vez só')
})

test('rotas: escrita com corpo inválido ou em rota de leitura é recusada', async () => {
  assert.equal((await api('POST', '/hoje', {})).status, 404)
  assert.equal((await api('POST', '/responder', { sessao: 'nada', fala: 'x' })).status, 404)
  const r = await fetch(`${base}/iniciar`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '[1,2]' })
  assert.equal(r.status, 400)
  const s = (await api('POST', '/iniciar', { tipo: 'cena', missao: 'e1u1m1', nivel: 1 })).corpo.sessao
  assert.equal((await api('POST', '/responder', { sessao: s, fala: '   ' })).status, 400)
  await api('POST', '/sair', { sessao: s })
})
