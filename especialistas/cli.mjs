// Linha de comando dos especialistas.
//
//   node cli.mjs indexar [perfil]              indexa o que mudou (todos os perfis com documentos, ou só um)
//   node cli.mjs consultar <perfil> "pergunta" mostra os trechos que a busca devolve (--k 6)
//   node cli.mjs situacao [perfil]             o que há no índice de cada perfil

import { abrirIndice } from './indice.mjs'
import { carregarPerfis, perfilPorId, BANCO } from './perfis.mjs'

const USO = `Uso:
  node cli.mjs indexar [perfil]
  node cli.mjs consultar <perfil> "palavras-chave" [--k 6]
  node cli.mjs situacao [perfil]`

const tamanho = (bytes) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)
const quando = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR') : 'nunca')

async function principal() {
  const args = process.argv.slice(2)
  const iK = args.indexOf('--k')
  const k = iK >= 0 ? Number(args.splice(iK, 2)[1]) : 6
  const [acao, ...resto] = args
  if (!['indexar', 'consultar', 'situacao'].includes(acao)) { console.log(USO); return acao ? 2 : 0 }

  const perfis = carregarPerfis()
  const escolher = (id) => {
    const p = perfilPorId(perfis, id)
    if (!p) throw new Error(`Perfil desconhecido: ${id}. Existem: ${perfis.map((x) => x.id).join(', ')}.`)
    return p
  }
  const indice = abrirIndice(BANCO)
  try {
    if (acao === 'indexar') {
      const alvos = resto[0] ? [escolher(resto[0])] : perfis.filter((p) => p.documentos)
      for (const perfil of alvos) {
        const r = await indice.indexar(perfil)
        console.log(`${perfil.id}: ${r.arquivos} arquivos, ${r.pedacos} pedaços em ${r.ms} ms `
          + `(${r.novos} novos, ${r.alterados} alterados, ${r.removidos} removidos, ${r.inalterados} sem mudança)`)
        for (const i of r.ignorados) console.log(`  ignorado: ${i.arquivo} (${i.motivo})`)
        if (!r.arquivos) console.log(`  sem documentos; solte arquivos em ${indice.pastaDeDocumentos(perfil.id)}`)
      }
    } else if (acao === 'consultar') {
      if (resto.length < 2) { console.log(USO); return 2 }
      const perfil = escolher(resto[0])
      const consulta = resto.slice(1).join(' ')
      const inicio = performance.now()
      const trechos = indice.consultar(perfil.id, consulta, { k })
      const ms = (performance.now() - inicio).toFixed(1)
      if (!trechos.length) console.log(`Nada encontrado em "${perfil.id}" para: ${consulta} (${ms} ms)`)
      trechos.forEach((t, i) => {
        console.log(`\n[${i + 1}] ${t.nome}${t.secao ? ` — ${t.secao}` : ''}  (pontos ${t.pontos}, ${t.texto.length} caracteres)`)
        console.log(t.texto.replace(/\s+/g, ' ').slice(0, 320) + (t.texto.length > 320 ? ' […]' : ''))
      })
      if (trechos.length) console.log(`\n${trechos.length} trechos em ${ms} ms`)
    } else {
      for (const perfil of resto[0] ? [escolher(resto[0])] : perfis) {
        const s = indice.situacao(perfil.id)
        console.log(`\n${perfil.id} (${perfil.nome}): ${s.arquivos} arquivos, ${s.pedacos} pedaços; última indexação: ${quando(s.indexado)}`)
        if (!perfil.documentos) { console.log('  perfil sem documentos'); continue }
        console.log(`  pasta para soltar documentos: ${s.pastaDeDocumentos}`)
        for (const a of s.lista) console.log(`  ${String(a.pedacos).padStart(4)} pedaços  ${tamanho(a.tamanho).padStart(8)}  ${a.nome}`)
        for (const i of s.ignorados) console.log(`  ignorado: ${i.arquivo} (${i.motivo})`)
      }
      console.log(`\nÍndice: ${BANCO}`)
    }
    return 0
  } finally {
    indice.fechar()
  }
}

principal().then((codigo) => { process.exitCode = codigo }, (e) => { console.error(e.message); process.exitCode = 1 })
