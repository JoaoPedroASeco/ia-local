// Mede as receitas do Estúdio de ponta a ponta, pelo servidor do chat (o mesmo caminho da tela):
// tempo com o modelo frio e quente, pico de memória da placa e os arquivos gerados.
//
//   node medir.mjs z-turbo qwen21-turbo          roda o conjunto de pedidos de imagem nessas receitas
//   node medir.mjs --pedidos video wan22-5b      conjunto de vídeo
//   node medir.mjs --um "texto do pedido" z-turbo
//
// Precisa do chat no ar (http://127.0.0.1:4400) e da placa livre. Resultado em medicoes/<data>.json.

import fs from 'node:fs'
import path from 'node:path'
import { AQUI } from './config.mjs'

const BASE = process.env.CHAT_URL ?? 'http://127.0.0.1:4400'
const args = process.argv.slice(2)
const opcao = (nome, padrao) => { const i = args.indexOf(nome); if (i < 0) return padrao; const v = args[i + 1]; args.splice(i, 2); return v }
const conjunto = opcao('--pedidos', 'imagem')
const um = opcao('--um', null)
const extra = JSON.parse(opcao('--parametros', '{}'))
const rotulo = opcao('--rotulo', '')
const repeticoes = Number(opcao('--repeticoes', '1'))
const receitas = args

export const PEDIDOS = {
  imagem: [
    { id: 'retrato', prompt: 'Close-up portrait photograph of a 70-year-old Brazilian woman at an open-air street market, natural morning light, real skin texture with wrinkles and pores, gentle smile, gray hair tied back, shot on 85mm f/1.8, shallow depth of field, blurred fruit stalls in the background, documentary photography', proporcao: '3:4' },
    { id: 'maos', prompt: 'A barista pouring latte art into a ceramic cup, both hands clearly visible and in sharp focus, cozy coffee shop, soft window light, steam rising, wooden counter, candid documentary photo, 35mm', proporcao: '3:2' },
    { id: 'texto', prompt: 'Minimalist music festival poster. Large bold white title text that reads "NOITE LOCAL" at the top, smaller text below that reads "17 DEZ · 22H". Dark blue background with glowing sound waves, clean modern typography', proporcao: '3:4' },
    { id: 'portugues', prompt: 'Foto realista de um cachorro caramelo deitado na calçada de uma rua de paralelepípedos em Ouro Preto, fim de tarde, luz dourada, casas coloniais ao fundo', proporcao: '16:9' },
  ],
  video: [
    { id: 'rua', prompt: 'The camera slowly pushes forward along a rain-soaked city street at night, neon signs reflecting on the wet asphalt, light rain falling, a person with an umbrella walks away from the camera, cinematic, shallow depth of field', proporcao: '16:9' },
  ],
  musica: [
    { id: 'lofi', prompt: 'Calm lo-fi hip hop instrumental, 80 BPM, warm electric piano chords, vinyl crackle, round sub bass, soft boom-bap drums, nostalgic late-night mood', duracao: 30 },
  ],
}

async function api(metodo, caminho, corpo) {
  const r = await fetch(BASE + caminho, { method: metodo, headers: metodo === 'GET' ? {} : { 'content-type': 'application/json' }, body: metodo === 'GET' ? undefined : JSON.stringify(corpo ?? {}) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.erro || `HTTP ${r.status}`)
  return j
}

async function rodar(receita, parametros) {
  const t = await api('POST', '/api/estudio/trabalhos', { receita, parametros })
  let ultimaEtapa = ''
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000))
    const x = await api('GET', `/api/estudio/trabalhos/${t.id}`)
    if (x.estado === 'esperando' && x.etapa !== ultimaEtapa) { ultimaEtapa = x.etapa; console.log(`      (${x.etapa})`) }
    if (!['fila', 'esperando', 'rodando'].includes(x.estado)) return x
  }
}

const agora = () => new Date().toLocaleTimeString('pt-BR')
const pedidos = um ? [{ id: 'avulso', prompt: um }] : PEDIDOS[conjunto]
if (!receitas.length || !pedidos) { console.log('uso: node medir.mjs [--pedidos imagem|video|musica] [--um "pedido"] [--parametros JSON] <receita...>'); process.exit(1) }

const pasta = path.join(AQUI, 'medicoes')
fs.mkdirSync(pasta, { recursive: true })
const arquivo = path.join(pasta, `${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}${rotulo ? `-${rotulo}` : ''}.json`)
const resultados = []
const estado = await api('GET', '/api/estudio/estado')
for (const receita of receitas) {
  let ordem = 0
  for (let rep = 0; rep < repeticoes; rep++) {
    for (const pedido of pedidos) {
      const { id, ...parametros } = pedido
      const t = await rodar(receita, { semente: 20261217 + rep, ...parametros, ...extra })
      const linha = {
        quando: new Date().toISOString(), receita, pedido: id, ordem: ordem++, estado: t.estado, segundos: t.segundos, esperaSegundos: t.segundos_espera,
        vramPicoMiB: t.vram_pico, arquivos: t.arquivos.map((a) => a.caminho), parametros: t.parametros, erro: t.erro ?? undefined,
      }
      resultados.push(linha)
      fs.writeFileSync(arquivo, JSON.stringify({ motor: estado.motor, conjunto, resultados }, null, 2))
      console.log(`[${agora()}] ${receita.padEnd(20)} ${id.padEnd(10)} ${t.estado === 'pronto' ? `${t.segundos.toFixed(1).padStart(7)} s${ordem === 1 ? ' (frio)' : ''}, pico ${t.vram_pico ?? '?'} MiB  ${t.arquivos[0]?.caminho ?? ''}` : `${t.estado}: ${t.erro ?? ''}`}`)
    }
  }
}
console.log(`resultado em ${arquivo}`)
