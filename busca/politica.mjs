// Política de leitura: o leitor só abre URL que já apareceu, igual, na sessão.
//
// Uma URL pode ser lida se apareceu:
//   - num resultado de busca da sessão;
//   - num texto escrito pelo usuário;
//   - na lista de links de uma página já lida na sessão.
//
// Motivo: uma página maliciosa pode tentar convencer o modelo a "abrir" um endereço montado com
// dados da conversa (https://site-do-atacante/?segredo=...). Como o modelo não consegue ler uma
// URL que ele mesmo montou, esse caminho de vazamento fica fechado. A comparação é com a URL
// normalizada (como o analisador de URL a escreve) e sem o fragmento (#...).
//
// O que a política não fecha: uma página pode oferecer vários links prontos e o modelo "escolher"
// um deles (vaza poucos bits por leitura), e o texto da busca vai para os buscadores.

import { urlsDoTexto } from './html.mjs'

/** URL http(s) na forma de comparação (sem fragmento), ou null se não serve. */
export function normalizarUrl(texto) {
  let u
  try { u = new URL(String(texto ?? '').trim()) } catch { return null }
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return null
  u.hash = ''
  if (u.hostname.endsWith('.')) u.hostname = u.hostname.replace(/\.+$/, '')
  return u.href
}

// Endereço escrito sem o "https://" ("leia nodejs.org/api/http.html"). Só vale em texto do usuário.
const RE_SEM_ESQUEMA = /(?<![\w@./:-])((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24})(:\d{2,5})?(\/[^\s<>"'`]*)?/gi

/** URLs citadas num texto do usuário, com ou sem "https://". */
export function urlsDoUsuario(texto) {
  const t = String(texto ?? '')
  const lista = new Set(urlsDoTexto(t))
  for (const m of t.matchAll(RE_SEM_ESQUEMA)) {
    const limpo = m[0].replace(/[.,;:!?…'"”’»>)\]]+$/u, '')
    for (const esquema of ['https://', 'http://']) {
      const n = normalizarUrl(esquema + limpo)
      if (n) lista.add(n)
    }
    if (lista.size > 1000) break
  }
  return [...lista]
}

const LIMITES = { usuario: 1000, busca: 3000, pagina: 6000 }

/**
 * Cria a memória de uma sessão (uma conversa). Devolve:
 *   textoDoUsuario(texto)  registra as URLs que o usuário escreveu; devolve quantas eram novas
 *   resultados(lista)      registra as URLs de um resultado de busca ([{ url }] ou [url])
 *   links(lista)           registra os links de uma página lida
 *   podeLer(url)           true se a URL apareceu igual em um dos três
 *   origem(url)            'usuario', 'busca', 'pagina' ou null
 */
export function criarSessao() {
  // Um conjunto por origem, cada um com o seu teto: uma página com milhares de links não empurra
  // para fora o que o usuário escreveu nem o que a busca devolveu.
  const conjuntos = { usuario: new Set(), busca: new Set(), pagina: new Set() }

  function registrar(url, origem) {
    const n = normalizarUrl(typeof url === 'string' ? url : url?.url)
    if (!n) return false
    const c = conjuntos[origem]
    if (c.has(n)) return false
    if (c.size >= LIMITES[origem]) c.delete(c.values().next().value)
    c.add(n)
    return true
  }
  const registrarLista = (lista, origem) => {
    let novas = 0
    for (const item of Array.isArray(lista) ? lista : []) if (registrar(item, origem)) novas++
    return novas
  }
  function origem(url) {
    const n = normalizarUrl(url)
    if (!n) return null
    for (const nome of ['usuario', 'busca', 'pagina']) if (conjuntos[nome].has(n)) return nome
    return null
  }

  return {
    textoDoUsuario: (texto) => registrarLista(urlsDoUsuario(texto), 'usuario'),
    resultados: (lista) => registrarLista(lista, 'busca'),
    links: (lista) => registrarLista(lista, 'pagina'),
    podeLer: (url) => origem(url) !== null,
    origem,
    get tamanho() { return conjuntos.usuario.size + conjuntos.busca.size + conjuntos.pagina.size },
  }
}
