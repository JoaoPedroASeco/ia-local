// Busca na web pela linha de comando, com saída em Markdown. Para agentes que rodam comandos
// (o Pi, por exemplo) e para conferir à mão.
//
//   node cli.mjs buscar "node.js fetch timeout" [--n 8] [--periodo dia|semana|mes|ano] [--categoria noticias] [--idioma pt-BR]
//   node cli.mjs ler https://example.com [--max 20000]
//   node cli.mjs liberar "texto ou URL que o usuário escreveu"
//   node cli.mjs saude
//
// Opções: --sessao <nome> (ou BUSCA_SESSAO; padrão "cli"), --json (a resposta crua do serviço),
//         --direto (sem o serviço: busca e lê neste processo, sem memória de sessão).
//
// Por padrão fala com o serviço (BUSCA_URL ou CAIXA_BUSCA_URL; padrão http://127.0.0.1:4410), que aplica a política:
// `ler` só abre URL que já apareceu numa busca ou numa página lida da mesma sessão. `liberar`
// registra as URLs de um texto do usuário; usa a chave de C:\Users\<você>\llm\busca\chave-usuario.txt,
// então só funciona neste PC, fora de contêiner.
// Sai com código 0 quando deu certo e 1 quando não.

import fs from 'node:fs'
import path from 'node:path'

// CAIXA_BUSCA_URL é o nome que a caixa de areia (../caixa) dá ao endereço do porteiro dentro do contêiner.
const BASE = process.env.BUSCA_URL || process.env.CAIXA_BUSCA_URL || 'http://127.0.0.1:4410'

const AJUDA = `Uso:
  node cli.mjs buscar "termos" [--n 8] [--periodo dia|semana|mes|ano] [--categoria noticias] [--idioma pt-BR]
  node cli.mjs ler <url> [--max 20000]
  node cli.mjs liberar "texto ou URL escrito pelo usuário"
  node cli.mjs saude
Opções: --sessao <nome>  --json  --direto`

function lerArgumentos(lista) {
  const soltos = []
  const op = {}
  for (let i = 0; i < lista.length; i++) {
    const a = lista[i]
    if (a === '--json' || a === '--direto') op[a.slice(2)] = true
    else if (a.startsWith('--')) { op[a.slice(2)] = lista[i + 1]; i++ } else soltos.push(a)
  }
  return { soltos, op }
}

async function pedir(metodo, rota, corpo, cabecalhos = {}) {
  let r
  try {
    r = await fetch(new URL(rota, BASE), {
      method: metodo,
      headers: corpo ? { 'content-type': 'application/json', ...cabecalhos } : cabecalhos,
      body: corpo ? JSON.stringify(corpo) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(60_000),
    })
  } catch {
    throw new Error(`O serviço de busca não respondeu em ${BASE}. Ele roda pelo Agendador: veja com "ia-local\\servicos\\servico.ps1" e ligue com "servico.ps1 iniciar busca", ou use --direto.`)
  }
  let json = null
  try { json = await r.json() } catch {}
  return { status: r.status, json }
}

async function principal() {
  const { soltos, op } = lerArgumentos(process.argv.slice(2))
  const [acao, ...resto] = soltos
  const alvo = resto.join(' ').trim()
  const sessao = String(op.sessao || process.env.BUSCA_SESSAO || 'cli').slice(0, 64)

  if (acao === 'saude') {
    const r = await pedir('GET', '/saude')
    if (op.json) console.log(JSON.stringify(r.json, null, 2))
    else console.log(`Serviço: ok (${BASE})\nSearXNG: ${r.json?.searxng?.ok ? `ok (${r.json.searxng.ms} ms)` : `sem resposta (${r.json?.searxng?.erro ?? '?'})`}\nSessões na memória: ${r.json?.sessoes ?? '?'}`)
    return r.json?.searxng?.ok ? 0 : 1
  }
  if (acao !== 'buscar' && acao !== 'ler' && acao !== 'liberar') { console.error(AJUDA); return 1 }
  if (!alvo) { console.error(`Falta ${acao === 'buscar' ? 'a consulta' : acao === 'ler' ? 'a URL' : 'o texto'}.\n\n${AJUDA}`); return 1 }

  if (acao === 'liberar') {
    const { ESTADO } = await import('./servico.mjs')
    let chave
    try { chave = fs.readFileSync(path.join(ESTADO, 'chave-usuario.txt'), 'utf8').trim() } catch { console.error('Não achei a chave do serviço. O serviço precisa ter sido ligado ao menos uma vez neste PC.'); return 1 }
    const r = await pedir('POST', '/usuario', { texto: alvo, sessao }, { authorization: `Bearer ${chave}` })
    if (r.status !== 200) { console.error(r.json?.erro ?? `O serviço respondeu ${r.status}.`); return 1 }
    console.log(`URLs novas liberadas na sessão "${sessao}": ${r.json.novas}`)
    return 0
  }

  let saida
  if (op.direto) {
    // Sem o serviço e sem memória de sessão. A URL do `ler` foi digitada por quem chamou: vale
    // como texto do usuário.
    const { criarExecutor } = await import('./ferramentas.mjs')
    const web = criarExecutor()
    if (acao === 'ler') web.sessao.textoDoUsuario(alvo)
    const r = acao === 'buscar'
      ? await web.executar('buscar_na_web', { consulta: alvo, n: op.n, periodo: op.periodo, categoria: op.categoria, idioma: op.idioma })
      : await web.executar('ler_pagina', { url: alvo, maxCaracteres: op.max })
    saida = { ok: !r.erro, json: r.erro ? { erro: r.texto, codigo: r.codigo } : { texto: r.texto, fontes: r.fontes, ...r.dados } }
  } else {
    const r = acao === 'buscar'
      ? await pedir('POST', '/buscar', { consulta: alvo, sessao, n: op.n === undefined ? undefined : Number(op.n), periodo: op.periodo, categoria: op.categoria, idioma: op.idioma })
      : await pedir('POST', '/ler', { url: alvo, sessao, maxCaracteres: op.max === undefined ? undefined : Number(op.max) })
    saida = { ok: r.status === 200, json: r.json ?? { erro: `O serviço respondeu ${r.status}.` } }
  }

  if (op.json) { console.log(JSON.stringify(saida.json, null, 2)); return saida.ok ? 0 : 1 }
  if (!saida.ok) { console.error(saida.json.erro ?? 'Falhou sem explicação.'); return 1 }
  console.log(`# ${acao === 'buscar' ? `Busca na web: ${alvo}` : `Página lida: ${saida.json.pagina?.titulo ?? saida.json.titulo ?? alvo}`}\n\n${saida.json.texto}`)
  return 0
}

if (import.meta.main) {
  try {
    process.exitCode = await principal()
  } catch (e) {
    console.error(e.message)
    process.exitCode = 1
  }
}
