// Progresso do curso de inglês v2 (ver INGLES-V2.md): formato do arquivo, migração da v1, meta do dia,
// sequência com congelamentos, pontos, alvos da semana, os três erros principais e as métricas de uma passada.
// Tudo aqui é função pura, conferida por teste. Quem pontua é o servidor; a página só mostra.

import { missaoPorId } from './ingles-curso.mjs'
import { adicionarAoBaralho, idDoItem, INTERVALOS, limitarBaralho, normalizarFrase, somarDias, TETO_BARALHO } from './ingles-baralho.mjs'
import { VOZES, VOZ_PADRAO } from './voz.mjs'

export const TIPOS = ['grammar', 'vocabulary', 'verb_tense', 'preposition', 'word_order', 'false_friend', 'unnatural']
export const PATENTES = [[0, 'Iniciante'], [300, 'Viajante'], [900, 'Colega de time'], [2000, 'Candidato'], [3500, 'Profissional'], [5500, 'Fluente']]
export const MODOS_DE_CORRECAO = ['suave', 'padrao', 'rigoroso']
export const VELOCIDADES = { lento: 0.85, normal: 1, rapido: 1.15 }
export const METAS_MIN = [10, 15, 20, 30]
export const AJUSTES_PADRAO = { correcao: 'padrao', velocidade: 'normal', voz: VOZ_PADRAO, maosLivres: true, metaMin: 15 }
export const LIMITES = { erros: 300, passadas: 300, provas: 60, fatos: 40, historias: 20, baralho: TETO_BARALHO, errosDaV1: 60 }
export const MARCOS_DE_SEQUENCIA = [3, 7, 14, 30]
export const DIA_LEVE_BARALHO = 5
export const TETO_PASSADA_SEG = 20 * 60
export const SEG_POR_RESPOSTA_DE_BARALHO = 20

export const diaLocal = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const inteiro = (v, min, max) => Math.min(max, Math.max(min, Math.round(Number(v)) || 0))
const decimal = (v, min, max) => Math.min(max, Math.max(min, Math.round((Number(v) || 0) * 10) / 10))
const texto = (v, max) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, max)
const textoOuNulo = (v) => (typeof v === 'string' && v ? v.slice(0, 40) : null)
const ehDia = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
const objeto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const lista = (v) => (Array.isArray(v) ? v : [])

function limparErro(e) {
  if (!e?.dito || !e?.certo) return null
  return { dito: texto(e.dito, 200), certo: texto(e.certo, 200), tipo: TIPOS.includes(e.tipo) ? e.tipo : 'grammar', explicacao: texto(e.explicacao ?? '', 300), missao: texto(e.missao ?? '', 40), quando: texto(e.quando ?? '', 40) }
}

function limparItem(i) {
  if (!i?.certo || !normalizarFrase(i.certo)) return null
  const item = {
    id: idDoItem(i.certo), dito: texto(i.dito ?? '', 200), certo: texto(i.certo, 200), explicacao: texto(i.explicacao ?? '', 300),
    tipo: TIPOS.includes(i.tipo) ? i.tipo : 'grammar', origem: ['correcao', 'expressao', 'v1', 'prova'].includes(i.origem) ? i.origem : 'correcao',
    missao: texto(i.missao ?? '', 40), caixa: inteiro(i.caixa, 0, INTERVALOS.length - 1), proxima: ehDia(i.proxima) ? i.proxima : diaLocal(),
    acertos: inteiro(i.acertos, 0, 100_000), falhas: inteiro(i.falhas, 0, 100_000), criado: texto(i.criado ?? '', 40),
  }
  // A última resposta do dia, para ele poder corrigir o veredito ("Acertei"/"Errei") sem contar duas vezes.
  if (i.resp && ehDia(i.resp.dia)) item.resp = { dia: i.resp.dia, acertou: Boolean(i.resp.acertou), caixa: inteiro(i.resp.caixa, 0, INTERVALOS.length - 1), proxima: ehDia(i.resp.proxima) ? i.resp.proxima : item.proxima, xp: Boolean(i.resp.xp) }
  return item
}

function limparPassada(x) {
  if (!x || !['cena', 'livre', 'historia', 'prova'].includes(x.tipo)) return null
  return {
    quando: texto(x.quando ?? '', 40), tipo: x.tipo, missao: x.missao ? texto(x.missao, 40) : null, nivel: inteiro(x.nivel, 0, 3),
    historia: x.historia ? texto(x.historia, 40) : null,
    vozSeg: decimal(x.vozSeg, 0, 36_000), palavras: inteiro(x.palavras, 0, 1_000_000), falas: inteiro(x.falas, 0, 10_000),
    erros: inteiro(x.erros, 0, 10_000), consertados: inteiro(x.consertados, 0, 10_000), objetivos: inteiro(x.objetivos, 0, 3),
    passou: Boolean(x.passou), ajudas: inteiro(x.ajudas, 0, 10_000), cortes: inteiro(x.cortes, 0, 10_000), duracaoSeg: inteiro(x.duracaoSeg, 0, 36_000),
  }
}

const numeroOuNulo = (v, max) => (v == null || !Number.isFinite(Number(v)) ? null : decimal(v, 0, max))

/**
 * Guarda só o que o formato conhece e devolve sempre a versão 2. Da v1: estrelas viram nível, os dias ganham os
 * campos novos (o dia que bateu a meta antiga de 60 pontos continua contando na sequência) e os últimos erros
 * únicos (até 60) entram no baralho, vencidos hoje.
 */
export function limparProgresso(bruto, { hoje = diaLocal() } = {}) {
  const b = objeto(bruto)
  const v1 = b.versao !== 2
  const ajustesBrutos = objeto(b.ajustes)
  const ajustes = {
    correcao: MODOS_DE_CORRECAO.includes(ajustesBrutos.correcao) ? ajustesBrutos.correcao : AJUSTES_PADRAO.correcao,
    velocidade: ajustesBrutos.velocidade in VELOCIDADES ? ajustesBrutos.velocidade : AJUSTES_PADRAO.velocidade,
    voz: VOZES.some((v) => v.id === ajustesBrutos.voz) ? ajustesBrutos.voz : AJUSTES_PADRAO.voz,
    maosLivres: typeof ajustesBrutos.maosLivres === 'boolean' ? ajustesBrutos.maosLivres : AJUSTES_PADRAO.maosLivres,
    metaMin: METAS_MIN.includes(Number(ajustesBrutos.metaMin)) ? Number(ajustesBrutos.metaMin) : AJUSTES_PADRAO.metaMin,
  }
  const p = {
    versao: 2, inicio: typeof b.inicio === 'string' ? b.inicio : null, xp: inteiro(b.xp, 0, 10_000_000),
    missoes: {}, dias: {}, erros: [], baralho: [], ajustes, memoria: { fatos: [] }, historias: [], passadas: [], provas: [],
    metricas: { cortes: 0, dicas: 0, comoSeDiz: 0, perguntasRepetidas: 0 }, celebrados: { sequencia: 0 },
  }
  for (const [id, m] of Object.entries(objeto(b.missoes))) {
    if (!missaoPorId(id) || !m || typeof m !== 'object') continue
    const falhas = {}
    for (const n of [1, 2, 3]) { const f = inteiro(objeto(m.falhas)[n], 0, 1000); if (f) falhas[n] = f }
    p.missoes[id] = { nivel: inteiro(v1 ? m.estrelas : m.nivel, 0, 3), vezes: inteiro(m.vezes, 0, 100_000), feita: textoOuNulo(m.feita), ultima: textoOuNulo(m.ultima ?? (v1 ? m.feita : null)), falhas }
  }
  for (const [dia, d] of Object.entries(objeto(b.dias))) {
    if (!ehDia(dia) || !d || typeof d !== 'object') continue
    const reg = { xp: inteiro(d.xp, 0, 1_000_000), falas: inteiro(d.falas, 0, 100_000), vozSeg: decimal(d.vozSeg, 0, 86_400), sessaoSeg: inteiro(d.sessaoSeg, 0, 86_400), baralho: inteiro(d.baralho, 0, 100_000) }
    if (METAS_MIN.includes(Number(d.metaMin))) reg.metaMin = Number(d.metaMin)
    if (v1 ? reg.xp >= 60 : d.metaV1 === true) reg.metaV1 = true
    p.dias[dia] = reg
  }
  for (const e of lista(b.erros).slice(-LIMITES.erros)) { const l = limparErro(e); if (l) p.erros.push(l) }
  if (v1) {
    // Os últimos erros únicos (pela forma certa), até 60, entram no baralho vencidos hoje, do mais antigo para o mais novo.
    const vistos = new Set()
    const escolhidos = []
    for (let i = p.erros.length - 1; i >= 0 && escolhidos.length < LIMITES.errosDaV1; i--) {
      const k = normalizarFrase(p.erros[i].certo)
      if (!k || vistos.has(k)) continue
      vistos.add(k)
      escolhidos.unshift(p.erros[i])
    }
    for (const e of escolhidos) p.baralho = adicionarAoBaralho(p.baralho, { ...e, origem: 'v1' }, hoje, e.quando || new Date().toISOString()).baralho
  } else {
    const ids = new Set()
    for (const i of lista(b.baralho)) { const l = limparItem(i); if (l && !ids.has(l.id)) { ids.add(l.id); p.baralho.push(l) } }
    p.baralho = limitarBaralho(p.baralho)
  }
  const fatos = new Set()
  for (const f of lista(objeto(b.memoria).fatos)) {
    const t = texto(f, 200).trim()
    if (t && !fatos.has(normalizarFrase(t))) { fatos.add(normalizarFrase(t)); p.memoria.fatos.push(t) }
  }
  p.memoria.fatos = p.memoria.fatos.slice(-LIMITES.fatos)
  for (const h of lista(b.historias).slice(0, LIMITES.historias)) {
    if (!h || typeof h.id !== 'string' || !/^[a-z0-9]{1,24}$/.test(h.id) || !String(h.titulo ?? '').trim()) continue
    p.historias.push({ id: h.id, titulo: texto(h.titulo, 120).trim(), notas: texto(h.notas ?? '', 2000), nivel: inteiro(h.nivel, 0, 3), vezes: inteiro(h.vezes, 0, 100_000), ultima: textoOuNulo(h.ultima) })
  }
  for (const x of lista(b.passadas).slice(-LIMITES.passadas)) { const l = limparPassada(x); if (l) p.passadas.push(l) }
  for (const x of lista(b.provas).slice(-LIMITES.provas)) {
    if (!x || !Array.isArray(x.tarefas)) continue
    p.provas.push({ quando: texto(x.quando ?? '', 40), tarefas: x.tarefas.slice(0, 10).filter((t) => t?.id).map((t) => ({ id: texto(t.id, 40), vozSeg: decimal(t.vozSeg, 0, 3600), palavras: inteiro(t.palavras, 0, 100_000), ppm: numeroOuNulo(t.ppm, 1000), trechoMedio: numeroOuNulo(t.trechoMedio, 10_000), errosPor100: numeroOuNulo(t.errosPor100, 1000) })) })
  }
  const met = objeto(b.metricas)
  for (const k of Object.keys(p.metricas)) p.metricas[k] = inteiro(met[k], 0, 10_000_000)
  p.celebrados.sequencia = inteiro(objeto(b.celebrados).sequencia, 0, 100_000)
  return p
}

/** A patente pelo total de pontos, com onde começa e onde acaba. */
export function patente(xp) {
  let i = 0
  while (i + 1 < PATENTES.length && xp >= PATENTES[i + 1][0]) i++
  return { numero: i + 1, nome: PATENTES[i][1], de: PATENTES[i][0], ate: PATENTES[i + 1]?.[0] ?? null }
}

// ---------- meta do dia e sequência ----------

/** A segunda-feira da semana (ISO) de um dia: é a chave da semana. */
export function segundaDe(dia) {
  const d = new Date(`${dia}T12:00:00`)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))
  return diaLocal(d)
}

/**
 * A meta de um dia: X minutos de lição ou X/3 minutos da própria voz, o que vier primeiro. Cada dia guarda a meta
 * que valia nele (`metaMin`), então trocar a meta não reescreve o passado. Dia leve: 5 respostas de baralho.
 */
export function metaDoDia(d, metaMinAtual = AJUSTES_PADRAO.metaMin) {
  const metaMin = d?.metaMin ?? metaMinAtual
  const vozSeg = d?.vozSeg ?? 0
  const sessaoSeg = d?.sessaoSeg ?? 0
  const metaSessaoSeg = metaMin * 60
  const metaVozSeg = metaMin * 20
  const cumprida = sessaoSeg >= metaSessaoSeg || vozSeg >= metaVozSeg
  const leve = !cumprida && (d?.baralho ?? 0) >= DIA_LEVE_BARALHO
  return { metaMin, vozSeg: Math.round(vozSeg * 10) / 10, sessaoSeg, metaVozSeg, metaSessaoSeg, cumprida, leve, baralho: d?.baralho ?? 0 }
}

/** O dia conta na sequência: meta cumprida, dia leve, ou a meta antiga da v1. */
export function diaConta(d, metaMinAtual) {
  if (!d) return false
  if (d.metaV1) return true
  const m = metaDoDia(d, metaMinAtual)
  return m.cumprida || m.leve
}

/**
 * Dias seguidos com a meta (ou dia leve). Até 2 congelamentos automáticos por semana (ISO) cobrem dias perdidos;
 * o dia congelado não soma, só não quebra. O dia de hoje ainda não quebra a sequência. Calculada, nunca gravada.
 */
export function sequencia(dias, hoje = diaLocal(), { metaMin, maxCongelamentos = 2 } = {}) {
  const conta = (dia) => diaConta(dias[dia], metaMin)
  const hojeConta = conta(hoje)
  const primeiro = Object.keys(dias).filter(conta).sort()[0]
  const vazio = { dias: 0, congelamentosUsados: 0, congelamentosNaSemana: 0, congelamentosRestantes: maxCongelamentos, hojeConta }
  if (!primeiro) return vazio
  let d = hojeConta ? hoje : somarDias(hoje, -1)
  let n = 0
  const tentados = {}
  const confirmados = {}
  let pendentes = []
  while (d >= primeiro) {
    if (conta(d)) {
      n++
      for (const s of pendentes) confirmados[s] = (confirmados[s] ?? 0) + 1
      pendentes = []
    } else {
      const s = segundaDe(d)
      if ((tentados[s] ?? 0) >= maxCongelamentos) break
      tentados[s] = (tentados[s] ?? 0) + 1
      pendentes.push(s)
    }
    d = somarDias(d, -1)
  }
  const usados = Object.values(confirmados).reduce((a, b) => a + b, 0)
  const naSemana = confirmados[segundaDe(hoje)] ?? 0
  return { dias: n, congelamentosUsados: n ? usados : 0, congelamentosNaSemana: n ? naSemana : 0, congelamentosRestantes: maxCongelamentos - (n ? naSemana : 0), hojeConta }
}

/**
 * Comemoração de sequência (3, 7, 14 e 30 dias): devolve o marco a comemorar agora, ou null. `celebrado` é o
 * último marco já comemorado; se a sequência caiu abaixo dele, ele volta junto (para comemorar de novo).
 */
export function marcoDeSequencia(diasSeguidos, celebrado) {
  const base = diasSeguidos < celebrado ? 0 : celebrado
  const atingido = MARCOS_DE_SEQUENCIA.filter((m) => diasSeguidos >= m && m > base).at(-1) ?? null
  return { marco: atingido, celebrado: atingido ?? Math.min(base, diasSeguidos) }
}

// ---------- pontos ----------

/** Pontos da própria voz: 1 a cada 5 segundos, até 12 por fala. */
export const xpDaVoz = (segundos) => Math.min(12, Math.max(0, Math.floor((Number(segundos) || 0) / 5)))

/** Pontos de uma passada concluída: 10 × nível (+10 se passou). Conversa livre conta como nível 2; prova vale 30. */
export function xpDaPassada({ tipo = 'cena', nivel = 1, passou = false }) {
  if (tipo === 'prova') return 30
  const n = tipo === 'livre' ? 2 : Math.min(3, Math.max(1, nivel))
  return 10 * n + (passou ? 10 : 0)
}
export const XP_CONSERTO = 5
export const XP_BARALHO = 3

// ---------- alvos, três erros principais e métricas ----------

/**
 * Alvos da semana: os 1 ou 2 tipos de erro mais frequentes nos últimos 14 dias (fora `unnatural`). Entram os que
 * aparecem 2 vezes ou mais; sem nenhum assim, o mais frequente. Empate: o mais recente primeiro.
 */
export function alvosDaSemana(erros, hoje = diaLocal()) {
  const desde = somarDias(hoje, -13)
  const porTipo = new Map()
  for (const e of erros) {
    if (!e || e.tipo === 'unnatural' || !TIPOS.includes(e.tipo)) continue
    const dia = String(e.quando ?? '').slice(0, 10)
    if (!ehDia(dia) || dia < desde) continue
    const c = porTipo.get(e.tipo) ?? { tipo: e.tipo, n: 0, ultimo: '' }
    c.n++
    if (String(e.quando) > c.ultimo) c.ultimo = String(e.quando)
    porTipo.set(e.tipo, c)
  }
  const ordem = [...porTipo.values()].sort((a, b) => b.n - a.n || b.ultimo.localeCompare(a.ultimo) || TIPOS.indexOf(a.tipo) - TIPOS.indexOf(b.tipo))
  const fortes = ordem.filter((c) => c.n >= 2).slice(0, 2)
  return (fortes.length ? fortes : ordem.slice(0, 1)).map((c) => c.tipo)
}

/**
 * Os 3 erros principais de uma passada, sem repetir a mesma forma certa: primeiro os de tipo-alvo, depois os
 * recorrentes (já vistos antes desta passada, ou repetidos nela), depois o resto na ordem em que apareceram.
 */
export function tresErros(errosDaPassada, { alvos = [], anteriores = [] } = {}) {
  const antes = new Set(anteriores.map((e) => normalizarFrase(e.certo)))
  const vezes = new Map()
  for (const e of errosDaPassada) { const k = normalizarFrase(e.certo); vezes.set(k, (vezes.get(k) ?? 0) + 1) }
  const vistos = new Set()
  const unicos = []
  errosDaPassada.forEach((e, ordem) => {
    const k = normalizarFrase(e.certo)
    if (!k || vistos.has(k)) return
    vistos.add(k)
    unicos.push({ dito: e.dito, certo: e.certo, tipo: e.tipo, explicacao: e.explicacao ?? '', alvo: alvos.includes(e.tipo), recorrente: antes.has(k) || vezes.get(k) > 1, ordem })
  })
  unicos.sort((a, b) => Number(b.alvo) - Number(a.alvo) || Number(b.recorrente) - Number(a.recorrente) || a.ordem - b.ordem)
  return unicos.slice(0, 3).map(({ ordem, ...e }) => e)
}

/** Palavras por minuto de voz (só com 10 s de voz ou mais) e erros por 100 palavras. */
export function metricasDaPassada({ vozSeg = 0, palavras = 0, erros = 0 }) {
  return {
    ppm: vozSeg >= 10 && palavras > 0 ? Math.round(palavras / (vozSeg / 60)) : null,
    errosPor100: palavras > 0 ? Math.round((erros * 1000) / palavras) / 10 : null,
  }
}

export const contarPalavras = (frase) => String(frase ?? '').trim().split(/\s+/).filter((p) => /[\p{L}\p{N}]/u.test(p)).length
