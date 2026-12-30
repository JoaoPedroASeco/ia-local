// Estúdio local: onde ficam o motor (ComfyUI), os modelos, as entradas e as saídas.
// Tudo fora do repositório, em %LLM_RAIZ%\estudio, para o git não carregar gigabytes.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RAIZ as RAIZ_LLM } from '../raiz.mjs'

export const AQUI = path.dirname(fileURLToPath(import.meta.url))
export const RAIZ = process.env.ESTUDIO_RAIZ ?? path.join(RAIZ_LLM, 'estudio')
export const COMFY = path.join(RAIZ, 'ComfyUI_windows_portable')
export const PYTHON = path.join(COMFY, 'python_embeded', 'python.exe')
export const MODELOS = process.env.ESTUDIO_MODELOS ?? path.join(COMFY, 'ComfyUI', 'models')
export const SAIDAS = path.join(RAIZ, 'saidas')
export const ENTRADAS = path.join(RAIZ, 'entradas')
export const LOGS = path.join(RAIZ, 'logs')
export const BANCO = process.env.ESTUDIO_DB ?? path.join(RAIZ, 'estudio.db')
// As ferramentas (FFmpeg, modelo de transcrição) ficam sempre na instalação de verdade, mesmo nos testes.
export const FERRAMENTAS = process.env.ESTUDIO_FERRAMENTAS ?? path.join(RAIZ_LLM, 'estudio', 'ferramentas')

export const PORTA_MOTOR = Number(process.env.ESTUDIO_PORTA_MOTOR ?? 8188)
export const MOTOR_URL = process.env.ESTUDIO_MOTOR_URL ?? `http://127.0.0.1:${PORTA_MOTOR}`
// A instância de teste aponta para um motor falso e nunca abre o de verdade.
export const PODE_LIGAR_MOTOR = !process.env.ESTUDIO_MOTOR_URL && process.env.ESTUDIO_SEM_LIGAR !== '1'
// Minutos sem trabalho até o motor desligar sozinho e devolver a placa.
export const OCIOSO_MIN = Number(process.env.ESTUDIO_OCIOSO_MIN ?? 10)

function achar(nome) {
  const local = path.join(FERRAMENTAS, 'ffmpeg', 'bin', `${nome}.exe`)
  return fs.existsSync(local) ? local : nome
}
export const FFMPEG = process.env.ESTUDIO_FFMPEG ?? achar('ffmpeg')
export const FFPROBE = process.env.ESTUDIO_FFPROBE ?? achar('ffprobe')

export function garantirPastas() {
  for (const p of [SAIDAS, ENTRADAS, LOGS]) fs.mkdirSync(p, { recursive: true })
}
