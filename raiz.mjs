// A pasta de trabalho: tudo o que é pesado ou pessoal fica nela, fora do repositório
// (motores, modelos, índices, históricos, registros). Padrão: a pasta "llm" dentro da pasta do
// usuário. Para usar outra, defina a variável de ambiente LLM_RAIZ antes de abrir os programas.

import os from 'node:os'
import path from 'node:path'

export const RAIZ = process.env.LLM_RAIZ || path.join(os.homedir(), 'llm')

/** Troca %LLM_RAIZ% e %USERPROFILE% nos caminhos escritos em arquivo JSON (texto, lista ou objeto). */
export function expandir(v) {
  if (typeof v === 'string') return v.replaceAll('%LLM_RAIZ%', RAIZ).replaceAll('%USERPROFILE%', os.homedir())
  if (Array.isArray(v)) return v.map(expandir)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, expandir(x)]))
  return v
}

/** Comando do PowerShell que conta os llama-server abertos a partir da pasta de trabalho. */
export const CONTAR_LLAMA_SERVER =
  `@(Get-Process llama-server -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '${RAIZ.replaceAll("'", "''")}\\*' }).Count`
