// Receitas do Estúdio: cada uma pega um fluxo oficial do ComfyUI (pasta fluxos/, já no formato da API)
// e encaixa nele o que o usuário pediu. Os fluxos saíram dos modelos de exemplo do ComfyUI 0.49.0,
// convertidos pela própria interface dele; aqui só mudamos valores e podamos ramos opcionais.

import fs from 'node:fs'
import path from 'node:path'
import { AQUI, ENTRADAS, MODELOS } from './config.mjs'
import { tamanhoDaImagem } from './imagem.mjs'

const lerJson = (arq) => JSON.parse(fs.readFileSync(arq, 'utf8'))
export const CATALOGO = lerJson(path.join(AQUI, 'modelos.json'))

const PROPORCOES = { '1:1': [1, 1], '16:9': [16, 9], '9:16': [9, 16], '4:3': [4, 3], '3:4': [3, 4], '3:2': [3, 2], '2:3': [2, 3], '21:9': [21, 9] }

/** Largura e altura para uma proporção e um total de megapixels, em múltiplos de `multiplo`. */
export function dimensoes(proporcao = '1:1', megapixels = 1, multiplo = 16) {
  const [a, b] = PROPORCOES[proporcao] ?? PROPORCOES['1:1']
  const alvo = megapixels * 1024 * 1024
  const altura = Math.sqrt((alvo * b) / a)
  const arred = (v) => Math.max(multiplo * 4, Math.round(v / multiplo) * multiplo)
  return { largura: arred((altura * a) / b), altura: arred(altura) }
}

export const novaSemente = () => Math.floor(Math.random() * 2 ** 48)

// ---------- ajudantes para mexer no grafo ----------

function por(g, no, campos) {
  if (!g[no]) throw new Error(`o fluxo não tem o nó ${no}`)
  Object.assign(g[no].inputs, campos)
}
function tirar(g, ...nos) { for (const n of nos) delete g[n] }
const texto = (v, limite = 6000) => String(v ?? '').trim().slice(0, limite)
const inteiro = (v, padrao, min, max) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao }
const numero = (v, padrao, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao }
function exigir(p, ...campos) { for (const c of campos) if (!p[c]) throw Object.assign(new Error(`Falta ${c}.`), { status: 400 }) }
/** Duração em quadros no formato que os modelos de vídeo pedem (4n + 1). */
// O Qwen Image 2.1 edita no tamanho da foto enviada ("resolution": 0 no fluxo oficial). Foto grande passa de
// 12 megapixels e transborda a placa: uma de 18 MP levou 20 min por passo (25 passos). Acima de ~2 MP
// (lado 1440, onde uma de 2,2 MP levou ~190 s), o nó reduz todas as referências para ~2 MP; abaixo,
// cada uma fica no seu tamanho. Arquivo que não dá para ler fica no limite, por segurança.
export const LADO_EDICAO_QWEN = 1440
export function resolucaoDaEdicao(...arquivos) {
  for (const a of arquivos.filter(Boolean)) {
    const t = tamanhoDaImagem(path.isAbsolute(a) ? a : path.join(ENTRADAS, a))
    if (!t || t.largura * t.altura > LADO_EDICAO_QWEN * LADO_EDICAO_QWEN) return LADO_EDICAO_QWEN
  }
  return 0
}

const quadros = (segundos, fps) => Math.round((segundos * fps) / 4) * 4 + 1

const MP_IMAGEM = { rascunho: 0.6, normal: 1, alta: 1.6, maxima: 2.1 }
const tamanhoImagem = (p, multiplo = 16) => dimensoes(p.proporcao, MP_IMAGEM[p.qualidade] ?? 1, multiplo)

// Vídeo: megapixels por faixa de resolução (480p ≈ 832×480; 720p ≈ 1280×720).
const MP_VIDEO = { '360p': 0.22, '480p': 0.38, '576p': 0.56, '720p': 0.88 }
const tamanhoVideo = (p, multiplo = 16) => dimensoes(p.proporcao ?? '16:9', MP_VIDEO[p.resolucao] ?? MP_VIDEO['480p'], multiplo)

const NEGATIVO_WAN = '色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走'

// ---------- receitas ----------

const Z = ['text_encoders/qwen_3_4b_fp8_mixed.safetensors', 'vae/ae.safetensors']
const QWEN21 = ['text_encoders/qwen3vl_8b_int8_convrot.safetensors', 'vae/qwen_image_2.1_vae_bf16.safetensors']
const WAN14 = ['text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors', 'vae/wan_2.1_vae.safetensors']

export const RECEITAS = [
  // ----- texto para imagem -----
  {
    id: 'z-turbo', tipo: 'imagem', nome: 'Z-Image Turbo', fluxo: 'image_z_image_turbo_int8',
    resumo: 'O mais usado para foto realista. 8 passos, rápido.',
    modelos: ['diffusion_models/z_image_turbo_int8_convrot.safetensors', ...Z], salvar: ['9'],
    campos: ['prompt', 'proporcao', 'qualidade', 'semente'],
    montar(g, p) {
      exigir(p, 'prompt')
      const { largura, altura } = tamanhoImagem(p)
      por(g, '57:27', { text: texto(p.prompt) })
      por(g, '57:13', { width: largura, height: altura })
      por(g, '57:3', { seed: p.semente, steps: inteiro(p.passos, 8, 4, 12) })
    },
  },
  {
    id: 'z-base', tipo: 'imagem', nome: 'Z-Image (completo)', fluxo: 'image_z_image_int8',
    resumo: 'A versão sem destilação: 25 passos, mais variedade e aceita prompt negativo. Mais lento.',
    modelos: ['diffusion_models/z_image_int8_convrot.safetensors', 'text_encoders/qwen_3_4b.safetensors', 'vae/ae.safetensors'], salvar: ['95'],
    campos: ['prompt', 'negativo', 'proporcao', 'qualidade', 'semente'],
    montar(g, p) {
      exigir(p, 'prompt')
      const { largura, altura } = tamanhoImagem(p)
      por(g, '76:67', { text: texto(p.prompt) })
      por(g, '76:71', { text: texto(p.negativo) })
      por(g, '76:68', { width: largura, height: altura })
      por(g, '76:69', { seed: p.semente, steps: inteiro(p.passos, 25, 10, 50) })
      tirar(g, '94')
    },
  },
  {
    id: 'qwen21-turbo', tipo: 'imagem', nome: 'Qwen Image 2.1 Turbo', fluxo: 'image_qwen_image_2_1_turbo_t2i',
    resumo: 'O melhor para texto dentro da imagem (cartazes, capas) e cenas complexas. 8 passos.',
    modelos: ['diffusion_models/qwen_image_2.1_turbo_int8_convrot.safetensors', ...QWEN21], salvar: ['461'],
    campos: ['prompt', 'negativo', 'proporcao', 'qualidade', 'semente'],
    montar(g, p) {
      exigir(p, 'prompt')
      const { largura, altura } = tamanhoImagem(p)
      // Sem o reescritor de prompt (um modelo de 9,5 GB a mais): o texto vai direto.
      por(g, '459:452', { prompt: texto(p.prompt), negative_prompt: texto(p.negativo) })
      por(g, '459:456', { width: largura, height: altura })
      por(g, '459:488', { noise_seed: p.semente })
      tirar(g, '13', '459:471', '459:472', '459:473', '459:474', '459:475')
    },
  },
  {
    id: 'krea2-turbo', tipo: 'imagem', nome: 'Krea 2 Turbo', fluxo: 'image_krea2_turbo_t2i_int8',
    resumo: 'Estética de fotografia e ilustração. O próprio modelo reescreve o pedido antes de gerar.',
    modelos: ['diffusion_models/krea2_turbo_int8_convrot.safetensors', 'text_encoders/qwen3vl_4b_fp8_scaled.safetensors', 'vae/qwen_image_vae.safetensors'], salvar: ['29'],
    campos: ['prompt', 'proporcao', 'qualidade', 'semente', 'melhorar'],
    montar(g, p) {
      exigir(p, 'prompt')
      const { largura, altura } = tamanhoImagem(p, 8)
      por(g, '30:19', { value: texto(p.prompt) })
      por(g, '30:24', { value: p.melhorar !== false })
      por(g, '30:5', { width: largura, height: altura })
      por(g, '30:3', { seed: p.semente, model: ['30:10', 0] })
      por(g, '30:6', { text: ['30:20', 0] })
      por(g, '30:16', { 'sampling_mode.seed': p.semente % 2 ** 31 })
      tirar(g, '49', '30:15', '30:22', '30:23', '30:27', '30:28') // sem o LoRA de estilo do exemplo
    },
  },
  {
    id: 'moss', tipo: 'imagem', nome: 'MOSS-Image', fluxo: 'image_moss_image_t2i',
    resumo: '25 passos com um codificador de texto grande (Qwen 3.5 9B), que também reescreve o pedido.',
    modelos: ['diffusion_models/moss_image_sft_int8_convrot.safetensors', 'text_encoders/qwen3.5_9b_w4a8_gptq.safetensors', 'vae/flux2-vae_small.safetensors'], salvar: ['9'],
    campos: ['prompt', 'negativo', 'proporcao', 'qualidade', 'semente', 'melhorar'],
    montar(g, p) {
      exigir(p, 'prompt')
      const { largura, altura } = tamanhoImagem(p)
      por(g, '18:17', { value: texto(p.prompt) })
      por(g, '18:16', { switch: p.melhorar !== false })
      if (p.negativo) por(g, '18:5', { text: texto(p.negativo) })
      por(g, '18:6', { width: largura, height: altura })
      por(g, '18:7', { seed: p.semente, steps: inteiro(p.passos, 25, 10, 50) })
      por(g, '18:27', { 'sampling_mode.seed': p.semente % 2 ** 31 })
      tirar(g, '19')
    },
  },

  // ----- editar imagem por instrução -----
  {
    id: 'qwen21-editar', tipo: 'edicao', nome: 'Qwen Image 2.1 (edição)', fluxo: 'image_qwen_image_2_1_image_edit',
    resumo: 'Edição por instrução com 25 passos: trocar roupa, fundo, objetos, iluminação. Aceita uma segunda imagem de referência.',
    modelos: ['diffusion_models/qwen_image_2.1_int8_convrot.safetensors', ...QWEN21], salvar: ['461'],
    campos: ['imagem', 'imagem2', 'prompt', 'semente'],
    montar(g, p) {
      exigir(p, 'imagem', 'prompt')
      por(g, '470', { image: p.imagem })
      por(g, '459:474', { prompt: texto(p.prompt), negative_prompt: texto(p.negativo), resolution: resolucaoDaEdicao(p.imagem, p.imagem2) })
      if (p.imagem2) por(g, '475', { image: p.imagem2 })
      else { tirar(g, '475'); delete g['459:474'].inputs['images.image_2'] }
      por(g, '459:458', { seed: p.semente, steps: inteiro(p.passos, 25, 8, 50) })
      tirar(g, '472', '459:477', '459:479', '459:480', '459:484', '459:485', '459:500')
    },
  },
  {
    id: 'qwen21-turbo-editar', tipo: 'edicao', nome: 'Qwen Image 2.1 Turbo (edição)', fluxo: 'image_qwen_image_2_1_turbo_image_edit',
    resumo: 'A mesma edição em 8 passos. Bom para testar a instrução antes de gastar os 25 passos.',
    modelos: ['diffusion_models/qwen_image_2.1_turbo_int8_convrot.safetensors', ...QWEN21], salvar: ['461'],
    campos: ['imagem', 'prompt', 'semente'],
    montar(g, p) {
      exigir(p, 'imagem', 'prompt')
      por(g, '470', { image: p.imagem })
      por(g, '459:474', { prompt: texto(p.prompt), negative_prompt: texto(p.negativo), resolution: resolucaoDaEdicao(p.imagem) })
      por(g, '459:504', { noise_seed: p.semente })
      tirar(g, '472', '459:477', '459:479', '459:480', '459:484', '459:485', '459:500')
    },
  },
  {
    id: 'moss-editar', tipo: 'edicao', nome: 'MOSS-Image (edição)', fluxo: 'image_moss_image_edit',
    resumo: 'Edição por instrução, 30 passos. No teste deste PC trocou o rosto da pessoa: para retrato, use o Qwen.',
    modelos: ['diffusion_models/moss_image_sft_int8_convrot.safetensors', 'loras/moss_image_edit_lora_rank_64_bf16.safetensors', 'text_encoders/qwen3.5_9b_w4a8_gptq.safetensors', 'vae/flux2-vae_small.safetensors'], salvar: ['9'],
    campos: ['imagem', 'prompt', 'semente'],
    montar(g, p) {
      exigir(p, 'imagem', 'prompt')
      por(g, '8', { image: p.imagem })
      por(g, '39', { prompt: texto(p.prompt) })
      por(g, '37', { seed: p.semente, steps: inteiro(p.passos, 30, 10, 50) })
      tirar(g, '20')
    },
  },

  // ----- vídeo -----
  {
    id: 'wan22-14b-t2v', tipo: 'video', nome: 'Wan 2.2 14B (texto para vídeo)', fluxo: 'video_wan2_2_14B_t2v',
    resumo: 'O melhor vídeo que esta placa faz a partir de texto. Uns 6 minutos para 5 segundos em 480p.',
    modelos: ['diffusion_models/wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors', 'diffusion_models/wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors',
      'loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_high_noise.safetensors', 'loras/wan2.2_t2v_lightx2v_4steps_lora_v1.1_low_noise.safetensors', ...WAN14],
    salvar: ['80'], campos: ['prompt', 'proporcao', 'resolucao', 'duracao', 'semente', 'rapido'],
    montar(g, p) {
      exigir(p, 'prompt')
      const { largura, altura } = tamanhoVideo(p)
      por(g, '128:89', { text: texto(p.prompt) })
      por(g, '128:74', { width: largura, height: altura })
      por(g, '128:126', { value: numero(p.duracao, 5, 1, 8) })
      por(g, '128:129', { value: p.rapido !== false })
      por(g, '128:81', { noise_seed: p.semente })
    },
  },
  {
    id: 'wan22-14b-i2v', tipo: 'video', nome: 'Wan 2.2 14B (anima uma imagem)', fluxo: 'video_wan2_2_14B_i2v',
    resumo: 'Dá movimento a uma imagem e segue bem o pedido. Uns 6 minutos e meio para 5 segundos em 480p.',
    modelos: ['diffusion_models/wan2.2_i2v_high_noise_14B_fp8_scaled.safetensors', 'diffusion_models/wan2.2_i2v_low_noise_14B_fp8_scaled.safetensors',
      'loras/wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors', 'loras/wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors', ...WAN14],
    salvar: ['108'], campos: ['imagem', 'prompt', 'proporcao', 'resolucao', 'duracao', 'semente', 'rapido'],
    montar(g, p) {
      exigir(p, 'imagem', 'prompt')
      const { largura, altura } = tamanhoVideo(p)
      por(g, '97', { image: p.imagem })
      por(g, '129:93', { text: texto(p.prompt) })
      por(g, '129:98', { width: largura, height: altura })
      por(g, '129:161', { value: numero(p.duracao, 5, 1, 8) })
      por(g, '129:131', { value: p.rapido !== false })
      por(g, '129:86', { noise_seed: p.semente })
    },
  },
  {
    id: 'wan22-5b', tipo: 'video', nome: 'Wan 2.2 5B (texto ou imagem)', fluxo: 'video_wan2_2_5B_ti2v',
    resumo: 'Modelo menor, a 24 quadros por segundo, com ou sem imagem inicial. Demora o mesmo que o 14B e erra mais detalhes do pedido.',
    modelos: ['diffusion_models/wan2.2_ti2v_5B_fp16.safetensors', 'text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors', 'vae/wan2.2_vae.safetensors'], salvar: ['58'],
    campos: ['prompt', 'imagem?', 'proporcao', 'resolucao', 'duracao', 'semente'],
    montar(g, p) {
      exigir(p, 'prompt')
      const { largura, altura } = tamanhoVideo(p, 32)
      por(g, '6', { text: texto(p.prompt) })
      por(g, '7', { text: texto(p.negativo) || NEGATIVO_WAN })
      por(g, '55', { width: largura, height: altura, length: quadros(numero(p.duracao, 5, 1, 10), 24) })
      por(g, '3', { seed: p.semente, steps: inteiro(p.passos, 20, 8, 50) })
      if (p.imagem) {
        g.entrada = { class_type: 'LoadImage', inputs: { image: p.imagem } }
        por(g, '55', { start_image: ['entrada', 0] })
      }
    },
  },

  // ----- ferramentas -----
  {
    id: 'remover-fundo', tipo: 'ferramenta', entrada: 'imagem', nome: 'Remover o fundo', fluxo: 'utility_birefnet_v2_remove_background',
    resumo: 'Recorta o assunto e salva um PNG com transparência (BiRefNet v2).',
    modelos: ['background_removal/birefnet_v2_dis5k_bf16.safetensors'], salvar: ['22'], campos: ['imagem'],
    montar(g, p) {
      exigir(p, 'imagem')
      por(g, '17', { image: p.imagem })
      tirar(g, '20', '26')
    },
  },
  {
    id: 'ampliar-imagem', tipo: 'ferramenta', entrada: 'imagem', nome: 'Ampliar e restaurar imagem', fluxo: 'utility_seedvr2_7b_int8_upscale_image',
    resumo: 'Aumenta a resolução recriando detalhe (SeedVR2 7B), em um passo.',
    modelos: ['diffusion_models/seedvr2_7b_int8_convrot.safetensors', 'vae/seedvr2_ema_vae_fp16.safetensors'], salvar: ['9'], campos: ['imagem', 'fator'],
    montar(g, p) {
      exigir(p, 'imagem')
      por(g, '1', { image: p.imagem })
      por(g, '66:57', { 'resize_type.multiplier': numero(p.fator, 2, 1, 4) })
      por(g, '66:54', { seed: p.semente })
      por(g, '66:59', { color_correction_method: 'lab' }) // mantém as cores da imagem original (o exemplo vinha sem correção e esquentava a cor)
      tirar(g, '65')
    },
  },
  {
    id: 'interpolar', tipo: 'ferramenta', entrada: 'video', nome: 'Mais quadros (câmera lenta ou fluidez)', fluxo: 'utility_video_frame_interpolation',
    resumo: 'Cria quadros intermediários (FILM). Dobra ou quadruplica os quadros por segundo.',
    modelos: ['frame_interpolation/film_net_fp16.safetensors'], salvar: ['7'], campos: ['video', 'multiplicador', 'cameraLenta'],
    montar(g, p) {
      exigir(p, 'video')
      por(g, '4', { file: p.video })
      delete g['4'].inputs['video-preview']
      por(g, '16:9', { value: inteiro(p.multiplicador, 2, 2, 8) })
      // Câmera lenta: mantém os quadros por segundo de origem, e o vídeo dura mais.
      por(g, '16:13', { value: !p.cameraLenta })
    },
  },
  {
    id: 'ampliar-video', tipo: 'ferramenta', entrada: 'video', nome: 'Ampliar vídeo 2× (RelayVSR)', fluxo: 'utility_relayvsr_video_x2_upscale',
    resumo: 'Dobra a resolução do vídeo em um passo, mantendo o áudio.',
    modelos: ['diffusion_models/relayvsr_x2_lightx2v_int8_convrot.safetensors', 'vae/relayvsr_flash_vae_x2_fp32.safetensors'], salvar: ['106'], campos: ['video'],
    montar(g, p) {
      exigir(p, 'video')
      por(g, '1', { file: p.video })
      delete g['1'].inputs['video-preview']
      por(g, '108:6', { seed: p.semente })
      tirar(g, '202')
    },
  },
  {
    id: 'restaurar-video', tipo: 'ferramenta', entrada: 'video', nome: 'Restaurar e ampliar vídeo (SeedVR2)', fluxo: 'utility_seedvr2_3b_int8_upscale_video',
    resumo: 'Limpa compressão e ruído e aumenta a resolução (SeedVR2 3B). Mais lento que o RelayVSR.',
    modelos: ['diffusion_models/seedvr2_3b_int8_convrot.safetensors', 'vae/seedvr2_ema_vae_fp16.safetensors'], salvar: ['76'], campos: ['video', 'fator'],
    montar(g, p) {
      exigir(p, 'video')
      por(g, '73', { file: p.video })
      delete g['73'].inputs['video-preview']
      por(g, '66:57', { 'resize_type.multiplier': numero(p.fator, 2, 1, 4) })
      por(g, '66:54', { seed: p.semente })
      por(g, '66:59', { color_correction_method: 'lab' })
      por(g, '66:105', { value: true }) // divide o vídeo em blocos no tempo para caber na placa
    },
  },

  // ----- música -----
  {
    id: 'musica', tipo: 'audio', nome: 'ACE Music Flash', fluxo: 'audio_ace_music_flash',
    resumo: 'Música com ou sem letra a partir de uma descrição de estilo.',
    modelos: ['checkpoints/ace_music_v1_flash_int8_convrot.safetensors'], salvar: ['13'], campos: ['prompt', 'letra', 'duracao', 'semente'],
    montar(g, p) {
      exigir(p, 'prompt')
      por(g, '2', { value: texto(p.prompt, 2000) })
      por(g, '3', { value: texto(p.letra, 6000) || '[Instrumental]' })
      por(g, '4', { value: numero(p.duracao, 60, 10, 240) })
      por(g, '5', { seed: p.semente })
    },
  },
]

export const receita = (id) => RECEITAS.find((r) => r.id === id)

/** Arquivos de modelo de uma receita, com tamanho e se já estão no disco. */
export function modelosDe(r) {
  return r.modelos.map((chave) => {
    const m = CATALOGO.arquivos[chave]
    if (!m) throw new Error(`modelos.json não tem ${chave}`)
    const destino = path.join(MODELOS, ...chave.split('/'))
    let presente = process.env.ESTUDIO_SEM_CONFERIR_MODELOS === '1' // só nos testes, com o motor falso
    try { presente ||= fs.statSync(destino).size === m.bytes } catch { /* falta */ }
    return { chave, ...m, destino, presente }
  })
}

/** Monta o grafo pronto para o POST /prompt do ComfyUI. `prefixo` é a subpasta de saída do trabalho. */
export function montar(id, parametros, prefixo) {
  const r = receita(id)
  if (!r) throw Object.assign(new Error(`Receita desconhecida: ${id}`), { status: 400 })
  const g = lerJson(path.join(AQUI, 'fluxos', `${r.fluxo}.json`))
  const p = { ...parametros, semente: Number.isFinite(Number(parametros.semente)) && parametros.semente !== '' && parametros.semente !== null ? Math.abs(Math.trunc(Number(parametros.semente))) : novaSemente() }
  r.montar(g, p)
  for (const no of r.salvar) por(g, no, { filename_prefix: `${prefixo}/${r.id}` })
  for (const n of Object.values(g)) delete n._meta
  return { grafo: g, parametros: p }
}

/** Lista para a interface: sem funções, com o estado dos arquivos. */
export function listar() {
  return RECEITAS.map((r) => {
    const ms = modelosDe(r)
    return {
      id: r.id, tipo: r.tipo, entrada: r.entrada ?? null, nome: r.nome, resumo: r.resumo, campos: r.campos,
      pronta: ms.every((m) => m.presente),
      bytes: ms.reduce((s, m) => s + m.bytes, 0),
      faltam: ms.filter((m) => !m.presente).map((m) => ({ chave: m.chave, bytes: m.bytes })),
    }
  })
}
