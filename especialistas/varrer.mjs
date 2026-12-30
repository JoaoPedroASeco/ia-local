// Quais arquivos entram no índice de um perfil: tudo o que o dono soltou em docs\<perfil>\ e o que casa
// com os padrões das pastas do perfil. Não entra em node_modules nem em .git, e não segue atalhos nem junções.

import fs from 'node:fs'
import path from 'node:path'
import { tipoDe, limiteDe, motivoDoTamanho } from './extrair.mjs'

const PASTAS_FORA = new Set(['node_modules', '.git'])
// Lixo que o sistema põe nas pastas: não é documento de ninguém, não vale nem avisar.
const DO_SISTEMA = /^(desktop\.ini|thumbs\.db|\.ds_store|\._.*|~\$.*)$/i

export const chaveDe = (caminho) => (process.platform === 'win32' ? caminho.toLowerCase() : caminho)

/** Padrão no estilo glob para expressão regular: `**` atravessa pastas, `*` e `?` ficam dentro de um nome. */
export function padraoParaRegex(padrao) {
  let re = ''
  const p = padrao.normalize('NFC').replaceAll('\\', '/')
  for (let i = 0; i < p.length; i++) {
    if (p.startsWith('**/', i)) { re += '(?:.*/)?'; i += 2 } else if (p.startsWith('**', i)) { re += '.*'; i += 1 } else if (p[i] === '*') re += '[^/]*'
    else if (p[i] === '?') re += '[^/]'
    else re += p[i].replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${re}$`, 'iu')
}

function* andar(raiz, relativo = '') {
  let entradas
  try { entradas = fs.readdirSync(path.join(raiz, relativo), { withFileTypes: true }) } catch { return }
  entradas.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const e of entradas) {
    const rel = relativo ? `${relativo}/${e.name}` : e.name
    if (e.isDirectory()) { if (!PASTAS_FORA.has(e.name.toLowerCase())) yield* andar(raiz, rel) } else if (e.isFile() && !DO_SISTEMA.test(e.name)) yield rel
  }
}

/** Um arquivo como candidato ao índice, ou o motivo de ficar de fora. */
export function candidatoDe(caminho, nome, origem) {
  const tipo = tipoDe(caminho)
  if (!tipo) return { ignorado: 'tipo de arquivo não suportado' }
  let st
  try { st = fs.statSync(caminho) } catch (e) { return { ignorado: `não foi possível ler (${e.code ?? 'erro'})` } }
  if (st.size > limiteDe(tipo)) return { ignorado: motivoDoTamanho(tipo) }
  return { caminho, nome, origem, tipo, tamanho: st.size, modificado: Math.floor(st.mtimeMs) }
}

/**
 * Devolve { candidatos: [{ caminho, nome, origem, tipo, tamanho, modificado }], ignorados: [{ arquivo, motivo }] }.
 * `nome` é como o arquivo aparece para o modelo e para o dono: o caminho dentro de docs\<perfil>\, ou
 * "<pasta>/<caminho dentro dela>" nas pastas do perfil (há seis README.md no ia-local; só o nome não basta).
 */
export function listarCandidatos(perfil, pastaDeDocs) {
  const candidatos = new Map()
  const ignorados = []
  const juntar = (caminho, nome, origem, avisarTipo) => {
    const chave = chaveDe(caminho)
    if (candidatos.has(chave)) return
    const c = candidatoDe(caminho, nome, origem)
    if (!c.ignorado) candidatos.set(chave, c)
    else if (avisarTipo || tipoDe(caminho)) ignorados.push({ arquivo: nome, motivo: c.ignorado })
  }
  if (pastaDeDocs && fs.existsSync(pastaDeDocs)) {
    for (const rel of andar(pastaDeDocs)) juntar(path.join(pastaDeDocs, rel), rel.normalize('NFC'), 'docs', true)
  }
  for (const { pasta, padroes } of perfil.pastas ?? []) {
    if (!fs.existsSync(pasta)) { ignorados.push({ arquivo: pasta, motivo: 'pasta não encontrada' }); continue }
    const regras = padroes.map(padraoParaRegex)
    const rotulo = path.basename(pasta)
    for (const rel of andar(pasta)) {
      const normal = rel.normalize('NFC')
      // Nas pastas do perfil, arquivo de tipo não suportado é só mais um que o padrão não quis: fica de fora sem aviso.
      if (regras.some((r) => r.test(normal))) juntar(path.join(pasta, rel), `${rotulo}/${normal}`, 'pasta', false)
    }
  }
  return { candidatos: [...candidatos.values()], ignorados }
}
