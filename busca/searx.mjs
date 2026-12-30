// Cliente do SearXNG local (contêiner searxng-local, http://127.0.0.1:8888).
//
//   const lista = await buscar('node.js fetch timeout', { n: 8, periodo: 'ano' })
//   -> [{ titulo, url, trecho, motor }]
//
// Parâmetros da API conferidos na documentação do SearXNG (dev/search_api) e no código da versão
// instalada: q, format=json, language, categories, time_range (day, week, month, year).

import net from 'node:net'
import { limparInvisiveis, umaLinha } from './html.mjs'
import { motivoDaRecusaNome } from './enderecos.mjs'

export const SEARX_URL = process.env.SEARX_URL || 'http://127.0.0.1:8888'

export class ErroBusca extends Error {
  constructor(mensagem, codigo) {
    super(mensagem)
    this.name = 'ErroBusca'
    this.codigo = codigo
  }
}

const PERIODOS = new Map([['dia', 'day'], ['semana', 'week'], ['mes', 'month'], ['mês', 'month'], ['ano', 'year'],
  ['day', 'day'], ['week', 'week'], ['month', 'month'], ['year', 'year']])
const CATEGORIAS = new Map([['geral', 'general'], ['noticias', 'news'], ['notícias', 'news'], ['ti', 'it'], ['ciencia', 'science'],
  ['ciência', 'science'], ['imagens', 'images'], ['videos', 'videos'], ['vídeos', 'videos'], ['mapas', 'map'], ['musica', 'music'],
  ['música', 'music'], ['arquivos', 'files'], ['redes sociais', 'social media'],
  ['general', 'general'], ['news', 'news'], ['it', 'it'], ['science', 'science'], ['images', 'images'], ['map', 'map'],
  ['music', 'music'], ['files', 'files'], ['social media', 'social media']])

function montarUrl(consulta, { idioma, categoria, periodo, searxUrl }) {
  const q = String(consulta ?? '').replace(/\s+/g, ' ').trim()
  if (!q) throw new ErroBusca('Falta a consulta da busca.', 'argumento')
  if (q.length > 400) throw new ErroBusca('Consulta longa demais (mais de 400 caracteres).', 'argumento')
  const url = new URL('/search', searxUrl)
  url.searchParams.set('q', q)
  url.searchParams.set('format', 'json')
  if (idioma !== undefined && idioma !== null && idioma !== '') {
    if (!/^(?:all|auto|[a-z]{2,3}(?:-[A-Za-z]{2,4})?)$/.test(String(idioma))) throw new ErroBusca(`Idioma inválido: "${idioma}". Use, por exemplo, pt-BR ou en.`, 'argumento')
    url.searchParams.set('language', String(idioma))
  }
  if (categoria !== undefined && categoria !== null && categoria !== '') {
    const c = CATEGORIAS.get(String(categoria).trim().toLowerCase())
    if (!c) throw new ErroBusca(`Categoria desconhecida: "${categoria}". Use geral, noticias, ti, ciencia, imagens, videos, mapas, musica, arquivos ou redes sociais.`, 'argumento')
    url.searchParams.set('categories', c)
  }
  if (periodo !== undefined && periodo !== null && periodo !== '') {
    const p = PERIODOS.get(String(periodo).trim().toLowerCase())
    if (!p) throw new ErroBusca(`Período desconhecido: "${periodo}". Use dia, semana, mes ou ano.`, 'argumento')
    url.searchParams.set('time_range', p)
  }
  return { q, url }
}

async function pedir(url, { tempoLimiteMs, searxUrl }) {
  let resposta
  try {
    resposta = await fetch(url, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(tempoLimiteMs) })
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new ErroBusca(`O SearXNG (${searxUrl}) não respondeu em ${Math.round(tempoLimiteMs / 1000)} s.`, 'tempo')
    throw new ErroBusca(`O SearXNG não está respondendo em ${searxUrl}. Suba com busca\\subir.ps1 (precisa do Docker Desktop aberto).`, 'searxng_fora')
  }
  return resposta
}

/**
 * Busca detalhada: { consulta, resultados: [{ titulo, url, trecho, motor }], semResposta: [motores],
 * sugestoes: [texto] }. `semResposta` são os motores que falharam nesta busca (captcha, bloqueio).
 */
export async function buscarDetalhado(consulta, { n = 8, idioma, categoria, periodo, searxUrl = SEARX_URL, tempoLimiteMs = 20_000 } = {}) {
  const limite = Math.min(30, Math.max(1, Math.trunc(Number(n)) || 8))
  const { q, url } = montarUrl(consulta, { idioma, categoria, periodo, searxUrl })
  const resposta = await pedir(url, { tempoLimiteMs, searxUrl })
  if (resposta.status === 403) throw new ErroBusca('O SearXNG recusou o formato JSON (403). Falta "json" em search.formats no settings.yml: rode o busca\\subir.ps1 de novo.', 'searxng_config')
  if (resposta.status === 429) throw new ErroBusca('O SearXNG recusou por excesso de pedidos (429). O limitador deveria estar desligado: confira o settings.yml.', 'searxng_config')
  if (!resposta.ok) throw new ErroBusca(`O SearXNG respondeu ${resposta.status}.`, 'searxng_erro')
  let dados
  try { dados = await resposta.json() } catch { throw new ErroBusca('O SearXNG respondeu algo que não é JSON.', 'searxng_erro') }

  const vistos = new Set()
  const resultados = []
  for (const r of Array.isArray(dados?.results) ? dados.results : []) {
    let u
    try { u = new URL(String(r?.url ?? '')) } catch { continue }
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) continue
    // Resultado com nome que o leitor nunca abriria (localhost, nome sem domínio) não vai ao modelo.
    if (!u.hostname.startsWith('[') && !net.isIPv4(u.hostname) && motivoDaRecusaNome(u.hostname)) continue
    if (vistos.has(u.href)) continue
    vistos.add(u.href)
    const motores = Array.isArray(r.engines) && r.engines.length ? r.engines : [r.engine]
    resultados.push({
      titulo: umaLinha(r.title).slice(0, 200) || u.hostname,
      url: u.href,
      trecho: umaLinha(r.content).slice(0, 400),
      motor: motores.filter(Boolean).map((m) => umaLinha(m)).join(', '),
    })
    if (resultados.length >= limite) break
  }
  const semResposta = (Array.isArray(dados?.unresponsive_engines) ? dados.unresponsive_engines : [])
    .map((m) => (Array.isArray(m) ? `${m[0]} (${m[1]})` : String(m))).map((m) => umaLinha(m).slice(0, 80))
  const sugestoes = (Array.isArray(dados?.suggestions) ? dados.suggestions : []).map((s) => umaLinha(s).slice(0, 120)).filter(Boolean).slice(0, 8)
  return { consulta: limparInvisiveis(q), resultados, semResposta, sugestoes }
}

/** Busca na web pelo SearXNG local. Devolve [{ titulo, url, trecho, motor }]. */
export async function buscar(consulta, opcoes = {}) {
  return (await buscarDetalhado(consulta, opcoes)).resultados
}

/** O SearXNG responde? Não faz busca nenhuma. Devolve { ok, ms, url, erro? }. */
export async function saude({ searxUrl = SEARX_URL, tempoLimiteMs = 3000 } = {}) {
  const inicio = Date.now()
  try {
    const r = await fetch(new URL('/healthz', searxUrl), { redirect: 'error', signal: AbortSignal.timeout(tempoLimiteMs) })
    if (!r.ok) return { ok: false, ms: Date.now() - inicio, url: searxUrl, erro: `o SearXNG respondeu ${r.status}` }
    return { ok: true, ms: Date.now() - inicio, url: searxUrl }
  } catch {
    return { ok: false, ms: Date.now() - inicio, url: searxUrl, erro: 'sem resposta (o contêiner searxng-local está no ar?)' }
  }
}
