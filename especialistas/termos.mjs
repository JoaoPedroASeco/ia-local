// Da consulta escrita pelo modelo à expressão de busca do FTS5.
// A consulta vira palavras soltas (sem palavras vazias do português e do inglês), cada uma buscada
// pelo começo ("orcament"* acha "orçamento" e "orçamentos") e ligadas por OU. Nada do que foi
// escrito vira operador: só letras e números passam, sempre entre aspas.

const VAZIAS_PT = `a à ao aos as às ate com como da das de dela delas dele deles demais depois do dos e é ela elas ele eles em entre era eram
essa essas esse esses esta está estao estas estava este estes eu foi foram ha havia isso isto ja la lhe lhes mais mas me mesmo meu meus minha
minhas muito na nao nas nem no nos nós nosso nossa num numa o os ou para pela pelas pelo pelos por porque pra qual quais quando quanto que
quem se sem ser sera seu seus sao so sua suas tambem te tem tinha tu um uma umas uns vai vao voce voces sobre onde cada todo toda todos
todas ter tenho temos fazer faz faco preciso quero posso pode devo algum alguma alguns algumas aqui ali
deste desta destes destas desse dessa desses dessas neste nesta nestes nestas nesse nessa nesses nessas aquele aquela aqueles aquelas aquilo
daquele daquela naquele naquela disso disto nisso nisto dum duma fica ficam ficou ficar`
const VAZIAS_EN = `a an and are as at be been but by can do does for from had has have how i if in into is it its of on or that the their
them then there these they this to was were what when where which who why will with would you your about not no so than too very`

export const semAcento = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const VAZIAS = new Set(`${VAZIAS_PT} ${VAZIAS_EN}`.split(/\s+/).filter(Boolean).map(semAcento))

export const MAX_TERMOS = 16

/** Palavras da consulta, sem acento e em minúsculas, na ordem em que aparecem e sem repetição. */
export function palavrasDe(consulta) {
  const vistas = new Set()
  for (const p of String(consulta ?? '').normalize('NFKC').match(/[\p{L}\p{N}]+/gu) ?? []) {
    const limpa = semAcento(p)
    if (limpa) vistas.add(limpa)
  }
  return [...vistas]
}

// Plural e singular que o "começo de palavra" não cobre sozinho: "medições" não começa com "medição",
// "locais" não começa com "local", "imagens" não começa com "imagem". Cada forma é buscada pelo começo,
// então tirar o "s" final já cobre o plural comum ("especialista" acha "especialistas").
export function variantes(t) {
  if (t.length < 4 || /\d/.test(t)) return [t]
  if (t.endsWith('oes') || t.endsWith('aes')) return [t.slice(0, -3) + 'ao', t]
  if (t.endsWith('ao')) return [t, t.slice(0, -2) + 'oes']
  if (/[aeo]is$/.test(t)) return [t.slice(0, -2) + 'l', t]
  if (/[aeo]l$/.test(t)) return [t, t.slice(0, -1) + 'is']
  if (t.endsWith('ns')) return [t.slice(0, -2) + 'm', t.slice(0, -1)]
  if (/[aeio]m$/.test(t)) return [t, t.slice(0, -1) + 'ns']
  if (t.endsWith('ies')) return [t.slice(0, -3) + 'y', t.slice(0, -1)]
  if (/(res|zes)$/.test(t)) return [t.slice(0, -2)]
  if (t.endsWith('ses')) return t.length >= 6 ? [t.slice(0, -2), t.slice(0, -1)] : [t.slice(0, -1)]
  if (t.endsWith('s') && !t.endsWith('ss')) return [t.slice(0, -1)]
  return [t]
}

/**
 * Termos de busca: [{ termo, prefixo }]. Número puro e palavra de uma ou duas letras são buscados
 * inteiros (senão "8" acharia "8080"); o resto, pelo começo.
 * Com `plural: false` fica só o começo de palavra, sem as formas de plural e singular.
 */
export function extrairTermos(consulta, { plural = true } = {}) {
  const palavras = palavrasDe(consulta)
  let uteis = palavras.filter((p) => !VAZIAS.has(p) && (p.length > 1 || /\d/.test(p)))
  // Consulta só de palavras vazias ("what is it"): melhor buscar por elas do que não buscar.
  if (!uteis.length) uteis = palavras.filter((p) => p.length > 1)
  const termos = new Map()
  for (const p of uteis.slice(0, MAX_TERMOS)) {
    const inteiro = p.length < 3 || /^\d+$/.test(p)
    for (const v of inteiro || !plural ? [p] : variantes(p)) if (!termos.has(v)) termos.set(v, { termo: v, prefixo: !inteiro && v.length >= 3 })
  }
  return [...termos.values()]
}

/** Expressão MATCH: cada termo entre aspas (aspas dobradas por garantia), com * quando é busca pelo começo. */
export function expressaoFts(termos) {
  return termos.map(({ termo, prefixo }) => `"${termo.replaceAll('"', '""')}"${prefixo ? '*' : ''}`).join(' OR ')
}
