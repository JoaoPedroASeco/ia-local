// Baralho do curso de inglês v2: os erros dele, revistos com repetição espaçada (caixas de Leitner).
//
// Caixas 0 a 6, com intervalos de 0, 1, 2, 4, 8, 16 e 32 dias. Acertou: sobe uma caixa. Errou: volta para a
// caixa 1 (amanhã). Na revisão ele FALA a forma certa; o servidor compara a transcrição com o `certo`.
// Tudo aqui é função pura, conferida por teste.

import crypto from 'node:crypto'
import { numerosPorExtenso } from './voz.mjs'

export const INTERVALOS = [0, 1, 2, 4, 8, 16, 32]
export const TETO_BARALHO = 400
export const ACERTO_MINIMO = 0.8

// ---------- datas (AAAA-MM-DD, hora local) ----------

const diaLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export function somarDias(dia, n) {
  const d = new Date(`${dia}T12:00:00`)
  d.setDate(d.getDate() + n)
  return diaLocal(d)
}

// ---------- normalização das frases ----------

// Contrações viram a forma longa dos dois lados, então "I'm" e "I am" empatam.
const CONTRACOES = {
  "i'm": 'i am', "you're": 'you are', "we're": 'we are', "they're": 'they are',
  "can't": 'can not', cannot: 'can not', "won't": 'will not', "shan't": 'shall not', "ain't": 'is not',
  "let's": 'let us', "y'all": 'you all', "gonna": 'going to', "wanna": 'want to', "gotta": 'got to',
}
const PRONOMES_S = new Set(['he', 'she', 'it', 'that', 'there', 'here', 'what', 'who', 'where', 'how', 'when', 'why', 'this', 'everything', 'nothing', 'someone', 'somebody', 'everyone', 'everybody'])
const PARTICIPIOS = new Set(['been', 'got', 'gotten', 'had', 'done', 'gone', 'seen', 'made', 'taken', 'told', 'heard', 'known', 'left', 'worked', 'finished', 'started', 'tried', 'lived', 'used', 'never', 'already', 'just', 'better'])
const PREENCHIMENTO = /^(uh+|um+|hmm+|hm+|mm+|ah+|eh+|er+|erm)$/

/** Palavras de uma frase falada, normalizadas: minúsculas, sem acento, sem pontuação, números por extenso, contrações abertas e sem "uh"/"um". */
export function palavrasDe(frase) {
  const texto = numerosPorExtenso(String(frase ?? ''))
    .toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[‘’`´]/g, "'")
    .replace(/[^a-z0-9' ]+/g, ' ')
  const cruas = texto.split(/\s+/).map((p) => p.replace(/^'+|'+$/g, '')).filter(Boolean)
  const saida = []
  cruas.forEach((p, i) => {
    if (PREENCHIMENTO.test(p)) return
    const seguinte = cruas[i + 1] ?? ''
    if (CONTRACOES[p]) return saida.push(...CONTRACOES[p].split(' '))
    let m
    if ((m = /^(.+)n't$/.exec(p))) return saida.push(m[1], 'not')
    if ((m = /^(.+)'ve$/.exec(p))) return saida.push(m[1], 'have')
    if ((m = /^(.+)'ll$/.exec(p))) return saida.push(m[1], 'will')
    if ((m = /^(.+)'re$/.exec(p))) return saida.push(m[1], 'are')
    if ((m = /^(.+)'d$/.exec(p))) return saida.push(m[1], PARTICIPIOS.has(seguinte) ? 'had' : 'would')
    if ((m = /^(.+)'s$/.exec(p))) {
      if (PRONOMES_S.has(m[1])) return saida.push(m[1], PARTICIPIOS.has(seguinte) ? 'has' : 'is')
      return saida.push(`${m[1]}s`) // posse: "John's" fica "johns" dos dois lados
    }
    saida.push(p.replace(/'/g, ''))
  })
  return saida
}

/** A forma normalizada de uma frase (chave de duplicata). */
export const normalizarFrase = (frase) => palavrasDe(frase).join(' ')

/** O id de um item: tirado do `certo` normalizado, então a mesma forma certa dá o mesmo id. */
export const idDoItem = (certo) => crypto.createHash('sha1').update(normalizarFrase(certo)).digest('hex').slice(0, 12)

function lcs(a, b) {
  const linha = new Array(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = 0
    for (let j = 1; j <= b.length; j++) {
      const guardado = linha[j]
      linha[j] = a[i - 1] === b[j - 1] ? diagonal + 1 : Math.max(linha[j], linha[j - 1])
      diagonal = guardado
    }
  }
  return linha[b.length]
}

const contagem = (lista) => { const c = new Map(); for (const p of lista) c.set(p, (c.get(p) ?? 0) + 1); return c }

/**
 * A fala dele bate com a forma certa? Acerto quando ≥ 0,8 das palavras de `certo` aparecem na fala, na ordem.
 * Com o `dito` (o erro original), confere também o conserto em si: as palavras que a correção acrescentou
 * precisam estar na fala, e as que ela tirou não podem sobrar (dizer o erro de novo não passa).
 */
export function compararFala(fala, certo, dito = '') {
  const f = palavrasDe(fala)
  const c = palavrasDe(certo)
  if (!c.length || !f.length) return { acertou: false, semelhanca: 0 }
  const semelhanca = Math.round((lcs(c, f) / c.length) * 100) / 100
  let consertou = true
  if (dito) {
    const cf = contagem(f)
    const cc = contagem(c)
    const cd = contagem(palavrasDe(dito))
    for (const [p, n] of cc) if (n > (cd.get(p) ?? 0) && (cf.get(p) ?? 0) < n) consertou = false
    for (const [p, n] of cd) if (n > (cc.get(p) ?? 0) && (cf.get(p) ?? 0) > (cc.get(p) ?? 0)) consertou = false
  }
  return { acertou: semelhanca >= ACERTO_MINIMO && consertou, semelhanca }
}

// ---------- o baralho ----------

/**
 * Põe um item no baralho. Duplicata (mesmo `certo` normalizado) não entra de novo: soma uma falha no que já existe e,
 * se ele estava numa caixa alta, volta para a 1 (o erro voltou, então ainda não foi aprendido).
 * Devolve { baralho, item, novo }.
 */
export function adicionarAoBaralho(baralho, { dito = '', certo, explicacao = '', tipo = 'grammar', origem = 'correcao', missao = '' }, hoje, quando = new Date().toISOString()) {
  const chave = normalizarFrase(certo)
  if (!chave) return { baralho, item: null, novo: false }
  const existente = baralho.find((i) => normalizarFrase(i.certo) === chave)
  if (existente) {
    existente.falhas++
    if (existente.caixa > 1) { existente.caixa = 1; existente.proxima = somarDias(hoje, INTERVALOS[1]) }
    return { baralho, item: existente, novo: false }
  }
  const item = {
    id: idDoItem(certo), dito: String(dito).slice(0, 200), certo: String(certo).slice(0, 200), explicacao: String(explicacao).slice(0, 300),
    tipo, origem, missao: String(missao ?? ''), caixa: 0, proxima: hoje, acertos: 0, falhas: 0, criado: quando,
  }
  baralho.push(item)
  return { baralho: limitarBaralho(baralho), item, novo: true }
}

/** A resposta a um item: acertou sobe uma caixa (até a 6); errou volta para a 1, amanhã. Muda o item e o devolve. */
export function responderItem(item, acertou, hoje) {
  if (acertou) { item.caixa = Math.min(INTERVALOS.length - 1, item.caixa + 1); item.acertos++ } else { item.caixa = 1; item.falhas++ }
  item.proxima = somarDias(hoje, INTERVALOS[item.caixa])
  return item
}

/** Os itens vencidos (próxima revisão hoje ou antes), os mais atrasados primeiro, depois os de caixa mais baixa. */
export function vencidos(baralho, hoje, limite = Infinity) {
  return baralho
    .filter((i) => i.proxima <= hoje)
    .sort((a, b) => a.proxima.localeCompare(b.proxima) || a.caixa - b.caixa || String(a.criado).localeCompare(String(b.criado)))
    .slice(0, limite)
}

/** Teto do baralho: acima dele saem os de caixa mais alta e, entre eles, os mais antigos. */
export function limitarBaralho(baralho, teto = TETO_BARALHO) {
  if (baralho.length <= teto) return baralho
  const sair = new Set([...baralho].sort((a, b) => b.caixa - a.caixa || String(a.criado).localeCompare(String(b.criado))).slice(0, baralho.length - teto))
  return baralho.filter((i) => !sair.has(i))
}

/** Quantos itens em cada caixa (0 a 6). */
export function porCaixa(baralho) {
  const n = INTERVALOS.map(() => 0)
  for (const i of baralho) n[i.caixa]++
  return n
}
