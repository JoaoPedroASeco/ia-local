// Perfis dos especialistas (perfis.json) e onde fica o estado, fora do repositório.
// Um especialista é um perfil sobre o mesmo modelo local: uma instrução de sistema e uma coleção de documentos.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RAIZ } from '../raiz.mjs'

export const AQUI = path.dirname(fileURLToPath(import.meta.url))
export const ESTADO = process.env.ESPECIALISTAS_ESTADO ?? path.join(RAIZ, 'especialistas')
export const BANCO = process.env.ESPECIALISTAS_DB ?? path.join(ESTADO, 'indice.db')
// O leitor de PDF fica sempre na instalação de verdade, mesmo nos testes (como as ferramentas do Estúdio).
export const LIB = process.env.ESPECIALISTAS_LIB ?? path.join(RAIZ, 'especialistas', 'lib')
export const ARQUIVO_DE_PERFIS = path.join(AQUI, 'perfis.json')

export const ID_DE_PERFIL = /^[a-z][a-z0-9_]{0,31}$/

/**
 * Lê e confere o perfis.json. Devolve [{ id, nome, descricao, instrucao, documentos, pastas: [{ pasta, padroes }] }],
 * com cada pasta já em caminho absoluto (as relativas contam a partir da pasta do perfis.json).
 */
export function carregarPerfis(arquivo = ARQUIVO_DE_PERFIS) {
  const base = path.dirname(arquivo)
  const bruto = JSON.parse(fs.readFileSync(arquivo, 'utf8'))
  if (!Array.isArray(bruto?.perfis)) throw new Error(`${arquivo}: falta a lista "perfis"`)
  const vistos = new Set()
  return bruto.perfis.map((p) => {
    if (!ID_DE_PERFIL.test(p?.id ?? '')) throw new Error(`${arquivo}: id de perfil inválido (${JSON.stringify(p?.id)}); use letras minúsculas, números e _`)
    if (vistos.has(p.id)) throw new Error(`${arquivo}: perfil repetido (${p.id})`)
    vistos.add(p.id)
    for (const campo of ['nome', 'descricao', 'instrucao']) {
      if (typeof p[campo] !== 'string') throw new Error(`${arquivo}: o perfil ${p.id} precisa de "${campo}" (texto)`)
    }
    if (!p.nome.trim()) throw new Error(`${arquivo}: o perfil ${p.id} está sem nome`)
    const pastas = (Array.isArray(p.pastas) ? p.pastas : []).map((entrada) => {
      const e = typeof entrada === 'string' ? { pasta: entrada } : entrada
      if (typeof e?.pasta !== 'string' || !e.pasta.trim()) throw new Error(`${arquivo}: pasta inválida no perfil ${p.id}`)
      const padroes = Array.isArray(e.padroes) && e.padroes.length ? e.padroes.map(String) : ['**/*']
      return { pasta: path.resolve(base, e.pasta), padroes }
    })
    return { id: p.id, nome: p.nome, descricao: p.descricao, instrucao: p.instrucao, documentos: p.documentos !== false, pastas }
  })
}

export const perfilPorId = (perfis, id) => perfis.find((p) => p.id === id) ?? null
