// Instala o motor de voz do curso de inglês em %LLM_RAIZ%\voz (fora do repositório):
//   lib/      sherpa-onnx-node (npm, Apache-2.0), com o módulo pronto para Windows x64
//   modelos/  os modelos oficiais dos lançamentos do sherpa-onnx no GitHub, conferidos pelo sha256 publicado
//
//   node instalar-voz.mjs              instala o que falta (biblioteca e modelos principais)
//   node instalar-voz.mjs --todos      também os modelos de comparação (Parakeet 110M, Moonshine, Kokoro int8)
//   node instalar-voz.mjs --listar     mostra o que está instalado

import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { RAIZ_VOZ } from './voz.mjs'

const VERSAO_LIB = '2.0.4'
const BASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download'
// sha256 de cada arquivo, como o GitHub publica nos lançamentos (conferido em 19/12/2026).
const ARQUIVOS = [
  { nome: 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2', grupo: 'asr-models', sha256: '6fc4426b54aa549a0019b8a75b8dea59164e71790a37ac56a045ad57f915f714', principal: true, licenca: 'CC-BY-4.0 (NVIDIA)' },
  { nome: 'kokoro-multi-lang-v1_0.tar.bz2', grupo: 'tts-models', sha256: '60703707bc05ccd48d60e1eb723f38b07d6e474795a0b6a588d7220400e0f7a4', principal: true, licenca: 'Apache-2.0' },
  { nome: 'silero_vad.onnx', grupo: 'asr-models', sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6', principal: true, licenca: 'MIT' },
  { nome: 'sherpa-onnx-nemo-parakeet_tdt_transducer_110m-en-36000-int8.tar.bz2', grupo: 'asr-models', sha256: 'f628312e9fdf8686374cb01a69425c41732529d540860311f16f37cbc32cfe9b', licenca: 'CC-BY-4.0 (NVIDIA)' },
  { nome: 'sherpa-onnx-moonshine-base-en-quantized-2026-02-27.tar.bz2', grupo: 'asr-models', sha256: '43232c1d13013d37317163baec3135bd771a186a4356f28c889bab453bb0e891', licenca: 'MIT' },
  { nome: 'kokoro-int8-multi-lang-v1_0.tar.bz2', grupo: 'tts-models', sha256: '72c347230107ef8a31098ec4d468a605244beef5f1ed00db97efa13518800653', licenca: 'Apache-2.0' },
]

const LIB = path.join(RAIZ_VOZ, 'lib')
const MODELOS = path.join(RAIZ_VOZ, 'modelos')
const BAIXADOS = path.join(RAIZ_VOZ, 'baixados')
const args = process.argv.slice(2)
const pasta = (a) => path.join(MODELOS, a.nome.replace(/\.tar\.bz2$/, ''))
const instalado = (a) => (a.nome.endsWith('.tar.bz2') ? fs.existsSync(pasta(a)) : fs.existsSync(path.join(MODELOS, a.nome)))

function sha256(arquivo) {
  const h = crypto.createHash('sha256')
  const fd = fs.openSync(arquivo, 'r')
  const buf = Buffer.alloc(8 * 1024 * 1024)
  let n
  while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) h.update(buf.subarray(0, n))
  fs.closeSync(fd)
  return h.digest('hex')
}

function rodar(cmd, argumentos, opcoes = {}) {
  const r = spawnSync(cmd, argumentos, { stdio: 'inherit', windowsHide: true, ...opcoes })
  if (r.status !== 0) throw new Error(`${cmd} ${argumentos.join(' ')} terminou com ${r.status ?? r.error?.message}`)
}

if (args.includes('--listar')) {
  console.log(`Biblioteca: ${fs.existsSync(path.join(LIB, 'node_modules', 'sherpa-onnx-node')) ? 'instalada' : 'falta'} (${LIB})`)
  for (const a of ARQUIVOS) console.log(`${instalado(a) ? 'instalado' : 'falta    '}  ${a.principal ? 'principal ' : 'comparação'}  ${a.nome}  (${a.licenca})`)
  process.exit(0)
}

fs.mkdirSync(LIB, { recursive: true })
fs.mkdirSync(MODELOS, { recursive: true })
fs.mkdirSync(BAIXADOS, { recursive: true })

if (!fs.existsSync(path.join(LIB, 'node_modules', 'sherpa-onnx-node'))) {
  if (!fs.existsSync(path.join(LIB, 'package.json'))) fs.writeFileSync(path.join(LIB, 'package.json'), '{ "name": "voz-lib", "private": true }\n')
  console.log(`Instalando sherpa-onnx-node ${VERSAO_LIB}...`)
  // Sem scripts de instalação: o pacote traz o módulo já compilado.
  rodar('npm.cmd', ['install', `sherpa-onnx-node@${VERSAO_LIB}`, '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: LIB, shell: true })
}

for (const a of ARQUIVOS.filter((x) => x.principal || args.includes('--todos'))) {
  if (instalado(a)) { console.log(`já instalado: ${a.nome}`); continue }
  const destino = path.join(BAIXADOS, a.nome)
  if (!fs.existsSync(destino) || sha256(destino) !== a.sha256) {
    console.log(`baixando ${a.nome}...`)
    rodar('curl.exe', ['-L', '--fail', '--retry', '3', '-o', `${destino}.parcial`, `${BASE}/${a.grupo}/${a.nome}`])
    const conta = sha256(`${destino}.parcial`)
    if (conta !== a.sha256) { fs.rmSync(`${destino}.parcial`, { force: true }); throw new Error(`sha256 não bate em ${a.nome}: ${conta}`) }
    fs.renameSync(`${destino}.parcial`, destino)
  }
  console.log(`conferido (sha256): ${a.nome}`)
  if (a.nome.endsWith('.tar.bz2')) {
    // Cada pacote vem com uma pasta de mesmo nome dentro: descompacta numa pasta nova e só depois põe no lugar.
    const temp = fs.mkdtempSync(path.join(BAIXADOS, 'extrair-'))
    // O tar do Windows (bsdtar) abre .bz2 sozinho; o GNU tar do Git, se vier antes no PATH, lê C:\ como endereço remoto.
    rodar(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xjf', destino, '-C', temp])
    const dentro = fs.readdirSync(temp)
    if (dentro.length !== 1 || dentro[0] !== path.basename(pasta(a))) throw new Error(`conteúdo inesperado em ${a.nome}: ${dentro.join(', ')}`)
    fs.renameSync(path.join(temp, dentro[0]), pasta(a))
    fs.rmSync(temp, { recursive: true, force: true })
    fs.rmSync(destino, { force: true }) // o pacote já conferido e aberto não precisa ficar
  } else {
    fs.renameSync(destino, path.join(MODELOS, a.nome))
  }
  console.log(`instalado: ${a.nome}`)
}
console.log('Pronto.')
