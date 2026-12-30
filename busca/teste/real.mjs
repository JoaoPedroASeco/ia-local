// Prova com a internet de verdade: 5 buscas no SearXNG local e 3 páginas públicas lidas.
// Precisa do contêiner no ar (..\subir.ps1). Não entra no "node --test": usa a rede.
//
//   node teste/real.mjs            imprime a tabela
//   node teste/real.mjs --json     imprime os números em JSON
//
// As consultas e as páginas são genéricas, de propósito: nada daqui diz quem está usando.

import { buscarDetalhado, saude, SEARX_URL } from '../searx.mjs'
import { ler } from '../leitor.mjs'
import { criarExecutor } from '../ferramentas.mjs'

const BUSCAS = [
  ['node.js fetch timeout', {}],
  ['previsão do tempo São Paulo', {}],
  ['python list comprehension', { idioma: 'en' }],
  ['o que é DNS rebinding', {}],
  ['inteligência artificial', { categoria: 'noticias', periodo: 'semana' }],
]
const PAGINAS = ['https://example.com', 'https://www.iana.org/help/example-domains', 'https://nodejs.org/api/http.html']
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

const s = await saude()
if (!s.ok) {
  console.error(`O SearXNG não respondeu em ${SEARX_URL} (${s.erro}). Suba com subir.ps1.`)
  process.exit(1)
}

const buscas = []
for (const [consulta, opcoes] of BUSCAS) {
  const inicio = Date.now()
  try {
    const r = await buscarDetalhado(consulta, { n: 8, ...opcoes })
    buscas.push({ consulta, opcoes, ms: Date.now() - inicio, resultados: r.resultados.length, semResposta: r.semResposta, motores: [...new Set(r.resultados.flatMap((x) => x.motor.split(', ')))] })
  } catch (e) {
    buscas.push({ consulta, opcoes, ms: Date.now() - inicio, erro: e.message })
  }
  await dormir(1000) // sem pressa: os buscadores bloqueiam quem pede rápido demais
}

const paginas = []
for (const url of PAGINAS) {
  const inicio = Date.now()
  try {
    const p = await ler(url)
    paginas.push({ url, ms: Date.now() - inicio, titulo: p.titulo, caracteres: p.texto.length, caracteresTotais: p.caracteresTotais, bytes: p.bytes, links: p.links.length, cortado: p.cortado, urlFinal: p.urlFinal })
  } catch (e) {
    paginas.push({ url, ms: Date.now() - inicio, erro: e.message })
  }
}

// O caminho que um modelo faz: busca, depois lê o primeiro resultado que der para ler.
const web = criarExecutor()
const fluxo = { consulta: 'node.js http module documentation' }
let inicio = Date.now()
const b = await web.executar('buscar_na_web', { consulta: fluxo.consulta })
fluxo.buscaMs = Date.now() - inicio
fluxo.fontes = b.fontes.length
if (b.erro) fluxo.erro = b.texto
for (const fonte of b.fontes.slice(0, 4)) {
  inicio = Date.now()
  const l = await web.executar('ler_pagina', { url: fonte.url })
  if (l.erro) { (fluxo.tentativas ??= []).push({ site: new URL(fonte.url).hostname, erro: l.texto }); continue }
  Object.assign(fluxo, { leituraMs: Date.now() - inicio, site: new URL(fonte.url).hostname, caracteresDoTexto: l.texto.length })
  break
}
inicio = Date.now()
const recusa = await web.executar('ler_pagina', { url: 'https://example.org/nunca-apareceu' })
fluxo.urlForaDaSessaoRecusada = recusa.codigo === 'url_fora_da_sessao'

const relatorio = { quando: new Date().toISOString(), searxng: SEARX_URL, buscas, paginas, fluxo }
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(relatorio, null, 2))
} else {
  console.log(`SearXNG: ${SEARX_URL} (saúde em ${s.ms} ms)\n`)
  console.log('Buscas (pedindo 8 resultados):')
  for (const x of buscas) {
    const extra = Object.entries(x.opcoes).map(([k, v]) => `${k}=${v}`).join(' ')
    console.log(x.erro ? `  ERRO  ${x.ms} ms  "${x.consulta}": ${x.erro}` : `  ${String(x.ms).padStart(5)} ms  ${x.resultados} resultados  "${x.consulta}"${extra ? ` [${extra}]` : ''}  motores: ${x.motores.join(', ')}${x.semResposta.length ? `  sem resposta: ${x.semResposta.join(', ')}` : ''}`)
  }
  console.log('\nPáginas:')
  for (const x of paginas) {
    console.log(x.erro ? `  ERRO  ${x.ms} ms  ${x.url}: ${x.erro}` : `  ${String(x.ms).padStart(5)} ms  ${x.caracteres} caracteres${x.cortado ? ` (cortado; a página tem ${x.caracteresTotais})` : ''}  ${x.bytes} bytes  ${x.links} links  ${x.url}  "${x.titulo}"`)
  }
  console.log('\nBusca e leitura pelo executor (o caminho do modelo):')
  console.log(`  busca "${fluxo.consulta}": ${fluxo.buscaMs} ms, ${fluxo.fontes} fontes${fluxo.erro ? ` (${fluxo.erro})` : ''}`)
  for (const t of fluxo.tentativas ?? []) console.log(`  não leu ${t.site}: ${t.erro}`)
  if (fluxo.site) console.log(`  leitura de ${fluxo.site}: ${fluxo.leituraMs} ms, ${fluxo.caracteresDoTexto} caracteres devolvidos ao modelo`)
  console.log(`  URL que não apareceu na sessão: ${fluxo.urlForaDaSessaoRecusada ? 'recusada' : 'NÃO FOI RECUSADA'}`)
}
const falhou = buscas.some((x) => x.erro || !x.resultados) || paginas.some((x) => x.erro) || !fluxo.urlForaDaSessaoRecusada
process.exitCode = falhou ? 1 : 0
