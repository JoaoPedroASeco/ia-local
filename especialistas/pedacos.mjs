// Corta o texto de um documento em pedaços de ~1.200 caracteres com ~150 de sobreposição.
// O corte procura, nesta ordem: um título, o fim de um parágrafo, o fim de uma linha (tabelas e código),
// o fim de uma frase e, por último, um espaço. Cada pedaço é um trecho exato do texto
// (texto.slice(inicio, fim)), para dois vizinhos poderem ser colados depois sem repetir a sobreposição.

export const TAMANHO = 1200
export const SOBREPOSICAO = 150

const BRANCO = /\s/
const SEPARADORES = [/\n[ \t]*\n\s*/g, /\n[ \t]*/g, /[.!?;:]["')\]]?\s+/g, /\s+/g]

function pularBrancos(texto, i) {
  while (i < texto.length && BRANCO.test(texto[i])) i++
  return i
}

// Não corta no meio de um par substituto (emoji e letras fora do plano básico).
const foraDePar = (texto, i) => (i > 0 && i < texto.length && texto.charCodeAt(i - 1) >= 0xd800 && texto.charCodeAt(i - 1) <= 0xdbff ? i - 1 : i)

/** Posição logo depois do separador mais próximo do alvo, dentro da janela; null se não houver. */
function maisPerto(janela, re, alvo) {
  let melhor = null
  for (const m of janela.matchAll(re)) {
    const p = m.index + m[0].length
    if (melhor === null || Math.abs(p - alvo) < Math.abs(melhor - alvo)) melhor = p
    if (p > alvo) break
  }
  return melhor
}

function corteNatural(texto, ini, tamanho) {
  const min = ini + Math.round(tamanho * 0.5)
  const max = Math.min(texto.length, ini + Math.round(tamanho * 1.15))
  const janela = texto.slice(min, max)
  for (const re of SEPARADORES) {
    const p = maisPerto(janela, re, ini + tamanho - min)
    if (p !== null) return min + p
  }
  return foraDePar(texto, ini + tamanho)
}

/** Onde o pedaço seguinte começa: uns `sobreposicao` caracteres antes do fim, no começo de uma linha, frase ou palavra. */
function recuar(texto, ini, fim, sobreposicao) {
  if (sobreposicao <= 0) return fim
  const de = Math.max(ini + 1, fim - Math.round(sobreposicao * 1.7))
  const ate = fim - Math.round(sobreposicao * 0.5)
  if (ate <= de) return fim
  const janela = texto.slice(de, ate)
  for (const re of SEPARADORES.slice(1)) {
    const p = maisPerto(janela, re, fim - sobreposicao - de)
    if (p !== null) return de + p
  }
  return foraDePar(texto, Math.max(de, fim - sobreposicao))
}

// "Título › Seção › Subseção" de cada título, pelos níveis (no máximo os três últimos).
function caminhos(titulos) {
  const pilha = []
  return titulos.map((t) => {
    while (pilha.length && pilha.at(-1).nivel >= t.nivel) pilha.pop()
    pilha.push(t)
    return pilha.slice(-3).map((x) => x.titulo).join(' › ')
  })
}

/**
 * Devolve [{ posicao, inicio, fim, secao, texto }].
 * `titulos`: [{ inicio, nivel, titulo, corta }] na ordem do texto. Com `corta: true` (Markdown, HTML) o pedaço
 * termina onde o título começa; com `corta: false` (página de PDF) o título só dá nome à seção.
 */
export function dividirEmPedacos(texto, { titulos = [], tamanho = TAMANHO, sobreposicao = SOBREPOSICAO } = {}) {
  const n = texto.length
  const nomes = caminhos(titulos)
  const cortes = titulos.filter((t) => t.corta).map((t) => t.inicio)
  // Um título nos primeiros caracteres do pedaço não corta: seção minúscula fica junto com a seguinte.
  const folga = Math.round(tamanho / 6)
  const secaoEm = (ini, fim) => {
    let nome = ''
    for (let i = 0; i < titulos.length && titulos[i].inicio <= ini + folga && titulos[i].inicio < fim; i++) nome = nomes[i]
    return nome
  }

  const pedacos = []
  let ini = pularBrancos(texto, 0)
  let c = 0
  while (ini < n) {
    const max = ini + Math.round(tamanho * 1.15)
    while (c < cortes.length && cortes[c] <= ini + folga) c++
    const noTitulo = c < cortes.length && cortes[c] <= max
    const corte = noTitulo ? cortes[c] : n <= max ? n : corteNatural(texto, ini, tamanho)
    let fim = corte
    while (fim > ini && BRANCO.test(texto[fim - 1])) fim--
    if (fim > ini) pedacos.push({ posicao: pedacos.length, inicio: ini, fim, secao: secaoEm(ini, fim), texto: texto.slice(ini, fim) })
    if (corte >= n) break
    const proximo = noTitulo ? corte : recuar(texto, ini, fim, sobreposicao)
    ini = pularBrancos(texto, proximo > ini ? proximo : corte)
  }
  return pedacos
}

/** Cola pedaços vizinhos do mesmo arquivo (em ordem de posição) sem repetir a sobreposição. */
export function colar(vizinhos) {
  let texto = ''
  let fim = -1
  for (const p of vizinhos) {
    if (fim < 0) texto = p.texto
    else if (p.inicio <= fim) texto += p.texto.slice(fim - p.inicio)
    else texto += `\n\n${p.texto}`
    fim = Math.max(fim, p.fim)
  }
  return texto
}
