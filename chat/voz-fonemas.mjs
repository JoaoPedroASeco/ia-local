// Pronúncia para a voz do curso (Kokoro): texto em inglês para fonemas, na notação dos dicionários do
// sherpa-onnx (a do misaki, a mesma em que o Kokoro foi treinado). Funções puras: voz-processo.mjs lê os
// dicionários do disco e entrega os fonemas prontos ao modelo (generationConfig.phonemeCodepoints).
//
// Por que não deixar o sherpa-onnx ler o texto: a partir da 2.0 ele não usa mais o espeak e só fala o que
// está no dicionário. Palavra que falta (that's, weekends, payments, refactoring, números, siglas) é pulada
// em silêncio. E, com mais de um dicionário, o último vence: com o britânico depois do americano, a voz
// americana falava "the", "you" e "weekend" do jeito britânico.
//
// Ordem de busca de cada palavra: dicionário extra (voz-lexico.txt: nomes brasileiros e termos de dev),
// americano, forma derivada de uma palavra do americano (plural, passado, gerúndio, comparativo, -ly),
// britânico, palavra composta (fullstack = full + stack), sigla soletrada. O que sobra é pulado e contado.

/** Lê um dicionário no formato do sherpa-onnx ("palavra f o n e m a s") para um Map palavra → fonemas. */
export function lerDicionario(texto, mapa = new Map(), { sobrescrever = true } = {}) {
  for (const linha of String(texto).split(/\r?\n/)) {
    const i = linha.indexOf(' ')
    if (i <= 0) continue
    const palavra = linha.slice(0, i)
    if (!sobrescrever && mapa.has(palavra)) continue
    mapa.set(palavra, linha.slice(i + 1).replace(/\s+/g, ''))
  }
  return mapa
}

const SIBILANTES = new Set(['s', 'z', 'ʃ', 'ʒ', 'ʧ', 'ʤ'])
const SURDAS = new Set(['p', 't', 'k', 'f', 'θ'])
// Vogais e ditongos da notação (A = eɪ, I = aɪ, O = oʊ, W = aʊ, Y = ɔɪ).
const VOGAIS = new Set([...'aeiouɑɐɒæɔəɛɜɪʊʌᵊᵻAIOWYQɚ'])

const ultimoSom = (f) => { const c = Array.from(f.replace(/[ˈˌː]+$/u, '')); return c[c.length - 1] }
const primeiroSom = (f) => Array.from(f.replace(/^[ˈˌ]+/u, ''))[0]

/** Os sufixos regulares, aplicados ao som da palavra base. */
export const SUFIXOS = {
  S: (f) => f + (SIBILANTES.has(ultimoSom(f)) ? 'ᵻz' : SURDAS.has(ultimoSom(f)) ? 's' : 'z'),
  ED: (f) => { const u = ultimoSom(f); return f + (u === 't' || u === 'd' ? 'ᵻd' : SURDAS.has(u) || ['s', 'ʃ', 'ʧ'].includes(u) ? 't' : 'd') },
  ING: (f) => `${f}ɪŋ`,
  ER: (f) => `${f.replace(/ɚ$/u, '')}ɚ`,
  ERS: (f) => `${f.replace(/ɚ$/u, '')}ɚz`,
  EST: (f) => `${f}ᵻst`,
  LY: (f) => `${f}li`,
}

// Como chegar à palavra base pela grafia, na ordem em que vale tentar. A primeira base que existe ganha.
const REGRAS = [
  [/'s$/, '', 'S'], [/s'$/, 's', ''],
  [/s$/, '', 'S'], [/ies$/, 'y', 'S'], [/(s|x|z|ch|sh)es$/, '$1', 'S'], [/oes$/, 'o', 'S'],
  [/ied$/, 'y', 'ED'], [/ed$/, 'e', 'ED'], [/ed$/, '', 'ED'], [/(.)\1ed$/, '$1', 'ED'],
  [/ying$/, 'ie', 'ING'], [/ing$/, 'e', 'ING'], [/ing$/, '', 'ING'], [/(.)\1ing$/, '$1', 'ING'],
  [/iers$/, 'y', 'ERS'], [/ers$/, 'e', 'ERS'], [/ers$/, '', 'ERS'],
  [/ier$/, 'y', 'ER'], [/er$/, 'e', 'ER'], [/er$/, '', 'ER'], [/(.)\1er$/, '$1', 'ER'],
  [/iest$/, 'y', 'EST'], [/est$/, 'e', 'EST'], [/est$/, '', 'EST'],
  [/ily$/, 'y', 'LY'], [/ly$/, '', 'LY'],
]

// Palavras curtas que o dicionário traz na forma tônica ("a" = "ei", "the" = "dhi"). Na fala corrida
// elas são fracas; o Kokoro foi treinado assim (é o que o misaki faz).
const FRACAS = { a: 'ɐ', an: 'ən' }

// Siglas que se leem como palavra e por isso não são soletradas.
const SIGLAS_PALAVRA = new Set(['OK', 'NASA', 'RAM', 'SCRUM', 'GIF', 'PIN', 'LAN', 'CRUD', 'REST', 'SOLID', 'AJAX', 'JSON', 'YAML', 'SAAS', 'FAQ', 'ASAP', 'COVID', 'NATO', 'SIM', 'WAN', 'DRY', 'KISS', 'YAGNI', 'I', 'A'])
const PONTUACAO = new Set([',', '.', '!', '?', ';', ':', '—', '…'])

/**
 * Cria o conversor. `americano` e `britanico` são Maps palavra → fonemas (lerDicionario); `extra` vale por
 * cima do americano. Devolve fonetizar(texto) → { frases: [fonemas da frase, ...], desconhecidas: [...] }.
 */
export function criarFonetizador({ americano, britanico = new Map(), extra = new Map() }) {
  const exato = (w) => extra.get(w) ?? americano.get(w)
  const letra = (c) => (c === 'a' ? 'ˈA' : exato(c))

  function derivada(w, fundo = 0) {
    for (const [re, troca, sufixo] of REGRAS) {
      if (!re.test(w)) continue
      const base = w.replace(re, troca)
      if (base.length < 2 || base === w) continue
      const som = exato(base) ?? (fundo < 1 ? derivada(base, fundo + 1) : undefined)
      if (som) return sufixo ? SUFIXOS[sufixo](som) : som
    }
    return undefined
  }

  /** Divide em até três palavras conhecidas (fullstack = full stack, microservices = micro services). */
  function composta(w) {
    const melhor = new Array(w.length + 1).fill(null)
    melhor[0] = []
    for (let i = 0; i < w.length; i++) {
      if (!melhor[i] || melhor[i].length >= 3) continue
      for (let j = w.length; j >= i + 2; j--) {
        const som = exato(w.slice(i, j)) ?? (j === w.length ? derivada(w.slice(i, j)) : undefined)
        if (som && (!melhor[j] || melhor[j].length > melhor[i].length + 1)) melhor[j] = [...melhor[i], som]
      }
    }
    return melhor[w.length]?.join('')
  }

  const soletrar = (sigla) => {
    const letras = sigla.replace(/(?<=[A-Z]{2})s$/, '').toLowerCase().split('')
    const sons = letras.map(letra)
    if (sons.some((s) => !s)) return undefined
    const plural = /[A-Z]s$/.test(sigla) && sigla.length > 2
    return sons.join('') + (plural ? 'z' : '')
  }

  /** O som de uma palavra (já sem acento), ou undefined. */
  function palavra(original) {
    const w = original.toLowerCase().replace(/’/g, "'")
    if (/^[A-Z][A-Z0-9]{1,5}s?$/.test(original) && !SIGLAS_PALAVRA.has(original)) return soletrar(original) ?? exato(w)
    const direto = exato(w) ?? derivada(w) ?? britanico.get(w)
    if (direto) return direto
    // CamelCase: cada pedaço por si (GitHub = Git Hub, NestJS = Nest JS).
    const pedacos = original.split(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/)
    if (pedacos.length > 1) {
      const sons = pedacos.map(palavra)
      if (sons.every(Boolean)) return sons.join(' ')
    }
    return composta(w)
  }

  return function fonetizar(texto) {
    const desconhecidas = []
    const frases = []
    let atual = []
    const fechar = () => { const f = atual.join(' ').replace(/ ([,.!?;:…])/g, '$1').trim(); if (f && /[^\s,.!?;:—…]/u.test(f)) frases.push(f); atual = [] }
    const fichas = String(texto)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/(?<=[A-Za-z])[-/](?=[A-Za-z])/g, ' ')
      .match(/[A-Za-z][A-Za-z'’]*|[,.!?;:—…]+/g) ?? []
    for (let i = 0; i < fichas.length; i++) {
      const ficha = fichas[i]
      if (PONTUACAO.has(ficha[0])) {
        const p = ficha.includes('?') ? '?' : ficha.includes('!') ? '!' : ficha[0] === '…' ? '…' : ficha[0]
        if (atual.length) atual.push(p === '—' ? '—' : p)
        if (/[.!?…]/.test(p)) fechar()
        continue
      }
      const limpa = ficha.replace(/['’]+$/, (m) => (/s['’]$/.test(ficha) ? m : ''))
      const baixa = limpa.toLowerCase()
      let som
      if (baixa === 'the') {
        const prox = fichas[i + 1] && /^[A-Za-z]/.test(fichas[i + 1]) ? palavra(fichas[i + 1]) : undefined
        som = prox && VOGAIS.has(primeiroSom(prox)) ? 'ði' : 'ðə'
      } else if (FRACAS[baixa] && !(limpa === 'A' && atual.length && !/^[A-Za-z]/.test(fichas[i + 1] ?? ''))) {
        // "A" maiúsculo é artigo, menos no fim de um trecho depois de outra palavra ("plan A", "grade A.").
        som = FRACAS[baixa]
      } else if (limpa === 'A') som = 'ˈA'
      else som = palavra(limpa)
      if (som) atual.push(som)
      else desconhecidas.push(limpa)
    }
    fechar()
    return { frases, desconhecidas }
  }
}

/** Os fonemas de cada frase como códigos Unicode, no formato que o sherpa-onnx pede. */
export const paraCodigos = (frases) => frases.map((f) => Array.from(f).map((c) => c.codePointAt(0)))
