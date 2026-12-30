// Copia a biblioteca visual (ia-local/ui) para um app e grava a impressão de cada arquivo.
//
//   node ui/sincronizar.mjs --para <pasta web do app> [...]      copia para <pasta>/ui/
//   node ui/sincronizar.mjs --conferir <pasta web do app> [...]  sai com 1 se a cópia não for igual à fonte
//
// Atalhos de pasta: copia (chat/web-copia, onde a interface é desenvolvida), chat (chat/web, servida
// ao vivo pelo chat de verdade) e assistente-dev (o worktree do assistente). O assistente de
// verdade (ia-local-assistente/web) recebe a biblioteca pelo git, nunca por cópia direta.

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
export const ARQUIVOS = ['tokens.css', 'componentes.css', 'ui.js', 'marca.svg']
const ATALHOS = {
  copia: path.join(AQUI, '..', 'chat', 'web-copia'),
  chat: path.join(AQUI, '..', 'chat', 'web'),
  'assistente-dev': path.join(AQUI, '..', '..', 'ia-local-assistente', 'web'),
}

const hash = (arquivo) => crypto.createHash('sha256').update(fs.readFileSync(arquivo)).digest('hex').slice(0, 16)

export function impressoes(pasta = AQUI) {
  return Object.fromEntries(ARQUIVOS.map((a) => [a, hash(path.join(pasta, a))]))
}

export function copiar(pastaWeb) {
  const destino = path.join(pastaWeb, 'ui')
  fs.mkdirSync(destino, { recursive: true })
  for (const a of ARQUIVOS) fs.copyFileSync(path.join(AQUI, a), path.join(destino, a))
  const versao = { fonte: 'ia-local/ui (não edite esta cópia; rode node ui/sincronizar.mjs no ia-local)', arquivos: impressoes() }
  fs.writeFileSync(path.join(destino, 'VERSAO.json'), JSON.stringify(versao, null, 2) + '\n')
  return destino
}

export function conferir(pastaWeb) {
  const destino = path.join(pastaWeb, 'ui')
  const fonte = impressoes()
  const diferentes = ARQUIVOS.filter((a) => !fs.existsSync(path.join(destino, a)) || hash(path.join(destino, a)) !== fonte[a])
  return { destino, diferentes }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  const modo = args[0]
  const pastas = args.slice(1).map((p) => ATALHOS[p] ?? path.resolve(p))
  if (!['--para', '--conferir'].includes(modo) || !pastas.length) {
    console.error('uso: node ui/sincronizar.mjs --para|--conferir <pasta web | copia | chat | assistente-dev> [...]')
    process.exit(2)
  }
  let falhou = false
  for (const p of pastas) {
    if (modo === '--para') console.log(`copiado para ${copiar(p)}`)
    else {
      const { destino, diferentes } = conferir(p)
      if (diferentes.length) { falhou = true; console.log(`${destino}: diferente da fonte em ${diferentes.join(', ')}`) }
      else console.log(`${destino}: igual à fonte`)
    }
  }
  process.exit(falhou ? 1 : 0)
}
