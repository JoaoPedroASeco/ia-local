// Trilha do curso de inglês v2 (ver INGLES-V2.md): aquecimento opcional e 12 semanas, três níveis por cena.
//
// O estágio 1 de ingles-curso.mjs vira o Aquecimento (todo aberto). As 12 unidades dos estágios 2 a 5 viram
// 12 semanas, intercalando entrevista, trabalho e morar fora. Tudo aqui é função pura, conferida por teste:
// o que está aberto, que nível dá para começar e qual a próxima passada sugerida.

import { CURSO, UNIDADES, missaoPorId } from './ingles-curso.mjs'

/** O estágio 1, opcional e todo aberto. */
export const AQUECIMENTO = (() => {
  const e = CURSO.estagios[0]
  return { id: e.id, titulo: 'Aquecimento', resumo: e.resumo, opcional: true, unidades: e.unidades.map((u) => u.id), missoes: e.unidades.flatMap((u) => u.missoes.map((m) => m.id)) }
})()

// A ordem das semanas é a da tabela do INGLES-V2.md. Os títulos vêm de ingles-curso.mjs.
const ORDEM = [
  ['e3u1', 'entrevista'], ['e2u1', 'trabalho'], ['e4u1', 'morar fora'],
  ['e3u2', 'entrevista'], ['e2u2', 'trabalho'], ['e4u2', 'morar fora'],
  ['e3u3', 'entrevista'], ['e2u3', 'trabalho'], ['e4u3', 'morar fora'],
  ['e5u1', 'trabalho'], ['e5u2', 'entrevista'], ['e5u3', 'tudo junto'],
]

export const SEMANAS = ORDEM.map(([unidade, trilha], i) => {
  const u = UNIDADES.find((x) => x.id === unidade)
  if (!u) throw new Error(`trilha do inglês: a unidade ${unidade} não existe em ingles-curso.mjs`)
  const desafio = u.missoes.at(-1)
  if (!desafio?.desafio) throw new Error(`trilha do inglês: a última missão de ${unidade} não é o desafio`)
  return { numero: i + 1, unidade, titulo: u.titulo, trilha, missoes: u.missoes.map((m) => m.id), desafio: desafio.id }
})

/** As missões da trilha, em ordem (semana 1 a 12). */
export const ORDEM_DA_TRILHA = SEMANAS.flatMap((s) => s.missoes)

/**
 * O que muda em cada nível de uma cena. `velocidade` multiplica a voz do parceiro; `dicas` é o limite por passada;
 * `cartao` diz se a correção aparece durante a cena; `minimoTarefas` é quantas das 3 tarefas é preciso cumprir.
 */
export const NIVEIS_DE_CENA = {
  1: { numero: 1, nome: 'Com apoio', velocidade: 0.85, dicas: 2, expressoes: true, cartao: true, comoDizerContaAjuda: false, minimoTarefas: 2, voz: 'a sua', parceiro: 'Paciente, reformula fácil e pode devolver a forma certa de passagem.' },
  2: { numero: 2, nome: 'Sem apoio', velocidade: 1, dicas: 1, expressoes: false, cartao: true, comoDizerContaAjuda: false, minimoTarefas: 3, voz: 'outra', parceiro: 'Outra pessoa, com perguntas de seguimento novas.' },
  3: { numero: 3, nome: 'Realista', velocidade: 1.12, dicas: 0, expressoes: false, cartao: false, comoDizerContaAjuda: true, minimoTarefas: 3, voz: 'britânica', parceiro: 'Ritmo natural, uma interrupção educada e cobra respostas vagas.' },
}

const nivelDe = (p, id) => p?.missoes?.[id]?.nivel ?? 0

/** A semana N está aberta: a 1 sempre; a N+1 quando o desafio da N tem nível ≥ 2. */
export function semanaAberta(p, numero) {
  if (numero <= 1) return true
  const anterior = SEMANAS[numero - 2]
  return Boolean(anterior) && nivelDe(p, anterior.desafio) >= 2
}

/**
 * Missões abertas (pelo menos o nível 1). Aquecimento: todas. Semanas: dentro de uma semana aberta, a cena
 * k+1 abre com a cena k no nível ≥ 1. Os desafios ficam sempre abertos: quem já sabe pula a semana.
 */
export function abertas(p) {
  const livres = new Set(AQUECIMENTO.missoes)
  SEMANAS.forEach((s) => {
    const aberta = semanaAberta(p, s.numero)
    s.missoes.forEach((id, k) => {
      if (id === s.desafio || (aberta && (k === 0 || nivelDe(p, s.missoes[k - 1]) >= 1))) livres.add(id)
    })
  })
  return livres
}

/**
 * Os níveis que dá para começar numa missão: do 1 até um acima do maior já feito. O desafio deixa começar
 * direto no 2, para pular a semana numa passada só.
 */
export function niveisAbertos(p, id, livres = abertas(p)) {
  const m = missaoPorId(id)
  if (!m || !livres.has(id)) return []
  const ate = Math.min(3, Math.max(nivelDe(p, id) + 1, m.desafio ? 2 : 1))
  return Array.from({ length: ate }, (_, i) => i + 1)
}

/** A semana de uma missão (ou null no aquecimento). */
export function semanaDaMissao(id) {
  return SEMANAS.find((s) => s.missoes.includes(id)) ?? null
}

/** Semanas fechadas: as que já abriram a seguinte (desafio no nível ≥ 2). */
export function semanasFechadas(p) {
  return SEMANAS.filter((s) => nivelDe(p, s.desafio) >= 2).map((s) => s.numero)
}

/** A semana em que ele está: a última aberta. */
export function semanaAtual(p) {
  let atual = SEMANAS[0]
  for (const s of SEMANAS) if (semanaAberta(p, s.numero)) atual = s
  return atual
}

/**
 * O nível sugerido para a próxima passada numa missão (regra do Birdbrain, faixa do meio): o primeiro nível ainda
 * não feito; se ele falhou duas vezes seguidas nesse nível (acima do 1), o de baixo. Passar num nível zera as
 * falhas dele e do de cima, então a sugestão volta a subir.
 */
export function sugerirNivel(p, id) {
  const reg = p?.missoes?.[id]
  const alvo = Math.min(3, (reg?.nivel ?? 0) + 1)
  if (alvo > 1 && (reg?.falhas?.[alvo] ?? 0) >= 2) return alvo - 1
  return alvo
}

/** A cena seguinte na ordem (trilha ou aquecimento), ou null no fim. */
export function proximaCena(id) {
  for (const lista of [ORDEM_DA_TRILHA, AQUECIMENTO.missoes]) {
    const i = lista.indexOf(id)
    if (i >= 0) return lista[i + 1] ?? null
  }
  return null
}

/**
 * A missão da vez: a primeira da semana atual ainda abaixo do nível 3. Com a semana toda no 3 (só na 12),
 * revisão: a missão da trilha com o menor nível e, no empate, a feita há mais tempo.
 */
export function missaoAtual(p) {
  const s = semanaAtual(p)
  const id = s.missoes.find((x) => nivelDe(p, x) < 3)
  if (id) return id
  const livres = abertas(p)
  const candidatas = ORDEM_DA_TRILHA.filter((x) => livres.has(x))
  candidatas.sort((a, b) => nivelDe(p, a) - nivelDe(p, b) || String(p?.missoes?.[a]?.ultima ?? '').localeCompare(String(p?.missoes?.[b]?.ultima ?? '')))
  return candidatas[0] ?? ORDEM_DA_TRILHA[0]
}

const passada = (id, nivel) => {
  const m = missaoPorId(id)
  return { missao: id, nivel, titulo: m.titulo, semana: semanaDaMissao(id)?.numero ?? null, desafio: m.desafio }
}

/**
 * As duas passadas da lição do dia: a missão da vez no nível sugerido e, depois, a mesma um nível acima; se a
 * primeira já é no 3, a cena seguinte no nível sugerido para ela (1 se nunca foi feita). É o plano para quando a
 * primeira passa; se não passar, vale o `proxima` que o /concluir devolve.
 */
export function proximasPassadas(p) {
  const id = missaoAtual(p)
  const n = sugerirNivel(p, id)
  const lista = [passada(id, n)]
  if (n < 3) lista.push(passada(id, n + 1))
  else {
    const seguinte = proximaCena(id)
    if (seguinte) lista.push(passada(seguinte, sugerirNivel(p, seguinte)))
  }
  return lista
}

/**
 * A próxima passada depois de uma que acabou (p já atualizado): a mesma missão no nível que a regra sugere
 * (sobe se passou, repete ou desce se não); se passou no 3, a cena seguinte, ou a missão da vez.
 */
export function proximaDepois(p, id, nivel, passou) {
  if (passou && nivel >= 3) {
    const seguinte = proximaCena(id)
    if (seguinte && abertas(p).has(seguinte) && nivelDe(p, seguinte) < 3) return passada(seguinte, sugerirNivel(p, seguinte))
    return proximasPassadas(p)[0]
  }
  return passada(id, sugerirNivel(p, id))
}
