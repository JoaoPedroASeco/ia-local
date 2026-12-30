// Edição de vídeo por comando: cada operação monta uma chamada do FFmpeg, roda e acompanha o progresso.
// Entradas vêm da pasta de entradas do Estúdio; a saída vai para a pasta do trabalho.

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ENTRADAS, FFMPEG, FFPROBE } from './config.mjs'
import { legendar, cortesAutomaticos } from './fala.mjs'

const erro400 = (msg) => Object.assign(new Error(msg), { status: 400 })
const numero = (v, padrao, min, max) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao }
export const entrada = (nome) => path.join(ENTRADAS, path.basename(String(nome)))

export function ffmpegDisponivel() {
  const r = spawnSync(FFMPEG, ['-version'], { encoding: 'utf8', windowsHide: true })
  return r.status === 0 ? (r.stdout.split('\n')[0] ?? '').trim() : null
}

/** Duração, tamanho, quadros por segundo e se tem áudio. */
export function informacao(arquivo) {
  const r = spawnSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', arquivo], { encoding: 'utf8', windowsHide: true })
  if (r.status !== 0) throw new Error(`não consegui ler ${path.basename(arquivo)}: ${(r.stderr ?? '').trim().slice(0, 200)}`)
  const j = JSON.parse(r.stdout)
  const v = j.streams.find((s) => s.codec_type === 'video')
  const a = j.streams.find((s) => s.codec_type === 'audio')
  const [n, d] = (v?.avg_frame_rate && v.avg_frame_rate !== '0/0' ? v.avg_frame_rate : v?.r_frame_rate ?? '0/1').split('/').map(Number)
  const girado = Math.abs(Number(v?.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0)) % 180 === 90
  return {
    duracao: Number(j.format?.duration ?? v?.duration ?? 0),
    largura: v ? (girado ? v.height : v.width) : null, altura: v ? (girado ? v.width : v.height) : null,
    fps: d ? n / d : 0, temVideo: Boolean(v), temAudio: Boolean(a), codec: v?.codec_name ?? null,
    bytes: Number(j.format?.size ?? 0),
  }
}

// Qualidade primeiro: x264 lento com CRF baixo. "rapido" troca pelo codificador da placa (NVENC).
function codificacao(p) {
  const video = p.rapido
    ? ['-c:v', 'h264_nvenc', '-preset', 'p7', '-tune', 'hq', '-rc', 'vbr', '-cq', '19', '-b:v', '0']
    : ['-c:v', 'libx264', '-preset', 'slow', '-crf', '17']
  return [...video, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart']
}

/** Roda o FFmpeg e chama aoProgresso(0..1). Cancelável. */
export function rodarFfmpeg(args, { duracao = 0, aoProgresso = () => {}, cancelado = () => false, etapa = '' } = {}) {
  return new Promise((ok) => {
    const p = spawn(FFMPEG, ['-hide_banner', '-nostats', '-y', '-progress', 'pipe:1', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let err = ''
    let resto = ''
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000) })
    p.stdout.on('data', (d) => {
      resto += d
      const linhas = resto.split('\n')
      resto = linhas.pop() ?? ''
      for (const l of linhas) {
        const m = /^out_time_(?:us|ms)=(\d+)/.exec(l)
        if (m && duracao > 0) aoProgresso(Math.min(0.99, Number(m[1]) / 1e6 / duracao), etapa)
      }
    })
    const vigia = setInterval(() => { if (cancelado()) p.kill() }, 500)
    p.on('error', (e) => { clearInterval(vigia); ok({ ok: false, erro: `não consegui abrir o FFmpeg (${e.message})` }) })
    p.on('close', (codigo) => {
      clearInterval(vigia)
      ok(codigo === 0 ? { ok: true } : { ok: false, erro: `FFmpeg saiu com ${codigo}: ${err.trim().split('\n').slice(-3).join(' | ').slice(0, 500)}` })
    })
  })
}

/** atempo aceita de 0,5 a 2 por estágio: fatores maiores viram uma cadeia. */
function cadeiaAtempo(fator) {
  const partes = []
  let f = fator
  while (f > 2) { partes.push('atempo=2'); f /= 2 }
  while (f < 0.5) { partes.push('atempo=0.5'); f /= 0.5 }
  partes.push(`atempo=${f.toFixed(4)}`)
  return partes.join(',')
}

function exigirVideo(p) {
  if (!p.video) throw erro400('Falta o vídeo.')
  if (!fs.existsSync(entrada(p.video))) throw erro400(`O vídeo ${p.video} não existe.`)
}

export const OPERACOES = {
  cortar: {
    nome: 'Cortar um trecho', resumo: 'Guarda só o intervalo escolhido, com corte exato no quadro.', campos: ['video', 'inicio', 'fim'],
    conferir(p) { exigirVideo(p); if (!(Number(p.fim) > Number(p.inicio ?? 0))) throw erro400('O fim precisa ser maior que o início.') },
    async rodar(p, ctx) {
      const ini = numero(p.inicio, 0, 0, 1e6); const fim = numero(p.fim, ini + 1, 0, 1e6)
      const saida = path.join(ctx.pasta, 'corte.mp4')
      const r = await rodarFfmpeg(['-ss', String(ini), '-to', String(fim), '-i', entrada(p.video), ...codificacao(p), saida], { ...ctx, duracao: fim - ini })
      return { ...r, saidas: [saida] }
    },
  },
  juntar: {
    nome: 'Juntar vídeos', resumo: 'Emenda vários vídeos num só, com corte seco ou transição suave.', campos: ['videos', 'transicao'],
    conferir(p) {
      if (!Array.isArray(p.videos) || p.videos.length < 2) throw erro400('Escolha pelo menos dois vídeos.')
      for (const v of p.videos) if (!fs.existsSync(entrada(v))) throw erro400(`O vídeo ${v} não existe.`)
    },
    async rodar(p, ctx) {
      const infos = p.videos.map((v) => informacao(entrada(v)))
      const { largura: W, altura: H } = infos[0]
      const fps = Math.round(infos[0].fps) || 30
      const T = p.transicao === 'suave' ? Math.min(0.5, ...infos.map((i) => i.duracao / 3)) : 0
      const args = []
      const filtros = []
      infos.forEach((info, i) => {
        args.push('-i', entrada(p.videos[i]))
        filtros.push(`[${i}:v]scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p,settb=AVTB[v${i}]`)
        filtros.push(info.temAudio
          ? `[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`
          : `anullsrc=r=48000:cl=stereo,atrim=duration=${info.duracao.toFixed(3)}[a${i}]`)
      })
      let total = infos.reduce((s, i) => s + i.duracao, 0)
      if (T > 0) {
        let v = 'v0'; let a = 'a0'; let acumulado = infos[0].duracao
        for (let i = 1; i < infos.length; i++) {
          filtros.push(`[${v}][v${i}]xfade=transition=fade:duration=${T.toFixed(3)}:offset=${(acumulado - T).toFixed(3)}[x${i}]`)
          filtros.push(`[${a}][a${i}]acrossfade=d=${T.toFixed(3)}[y${i}]`)
          v = `x${i}`; a = `y${i}`; acumulado += infos[i].duracao - T
        }
        total = acumulado
        args.push('-filter_complex', filtros.join(';'), '-map', `[${v}]`, '-map', `[${a}]`)
      } else {
        filtros.push(`${infos.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${infos.length}:v=1:a=1[v][a]`)
        args.push('-filter_complex', filtros.join(';'), '-map', '[v]', '-map', '[a]')
      }
      const saida = path.join(ctx.pasta, 'junto.mp4')
      const r = await rodarFfmpeg([...args, ...codificacao(p), saida], { ...ctx, duracao: total })
      return { ...r, saidas: [saida] }
    },
  },
  vertical: {
    nome: 'Formato vertical (9:16)', resumo: 'Para Reels, Shorts e TikTok: fundo desfocado ou corte centrado.', campos: ['video', 'modo', 'foco'],
    conferir: exigirVideo,
    async rodar(p, ctx) {
      const info = informacao(entrada(p.video))
      const foco = numero(p.foco, 0.5, 0, 1)
      const filtro = p.modo === 'corte'
        ? `scale=-2:1920,crop=1080:1920:(iw-1080)*${foco}:0,setsar=1`
        : 'split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:4[fundo];[b]scale=1080:1920:force_original_aspect_ratio=decrease[frente];[fundo][frente]overlay=(W-w)/2:(H-h)/2,setsar=1'
      const saida = path.join(ctx.pasta, 'vertical.mp4')
      const r = await rodarFfmpeg(['-i', entrada(p.video), '-vf', filtro, ...codificacao(p), saida], { ...ctx, duracao: info.duracao })
      return { ...r, saidas: [saida] }
    },
  },
  velocidade: {
    nome: 'Mudar a velocidade', resumo: 'Acelera ou desacelera vídeo e áudio juntos, sem mudar o tom.', campos: ['video', 'fator'],
    conferir(p) { exigirVideo(p); if (!(Number(p.fator) > 0)) throw erro400('Informe a velocidade (por exemplo 0,5 ou 2).') },
    async rodar(p, ctx) {
      const info = informacao(entrada(p.video))
      const f = numero(p.fator, 1, 0.1, 10)
      const args = ['-i', entrada(p.video), '-filter:v', `setpts=PTS/${f}`]
      if (info.temAudio) args.push('-filter:a', cadeiaAtempo(f))
      const saida = path.join(ctx.pasta, 'velocidade.mp4')
      const r = await rodarFfmpeg([...args, ...codificacao(p), saida], { ...ctx, duracao: info.duracao / f })
      return { ...r, saidas: [saida] }
    },
  },
  comprimir: {
    nome: 'Converter e reduzir', resumo: 'MP4 (H.264) compatível com tudo, na altura escolhida.', campos: ['video', 'altura'],
    conferir: exigirVideo,
    async rodar(p, ctx) {
      const info = informacao(entrada(p.video))
      const alt = Math.min(info.altura ?? 1080, numero(p.altura, 1080, 240, 2160))
      const saida = path.join(ctx.pasta, 'convertido.mp4')
      const r = await rodarFfmpeg(['-i', entrada(p.video), '-vf', `scale=-2:${alt - (alt % 2)}`, ...codificacao(p), saida], { ...ctx, duracao: info.duracao })
      return { ...r, saidas: [saida] }
    },
  },
  estabilizar: {
    nome: 'Estabilizar', resumo: 'Tira o tremor de câmera na mão (duas passadas).', campos: ['video'],
    conferir: exigirVideo,
    async rodar(p, ctx) {
      const info = informacao(entrada(p.video))
      const trf = path.join(ctx.pasta, 'tremor.trf').replaceAll('\\', '/').replace(':', '\\:')
      const r1 = await rodarFfmpeg(['-i', entrada(p.video), '-vf', `vidstabdetect=shakiness=6:accuracy=15:result='${trf}'`, '-f', 'null', '-'], { ...ctx, duracao: info.duracao, etapa: 'analisando o tremor', aoProgresso: (x, e) => ctx.aoProgresso(x / 2, e) })
      if (!r1.ok) return { ...r1, saidas: [] }
      const saida = path.join(ctx.pasta, 'estavel.mp4')
      const r = await rodarFfmpeg(['-i', entrada(p.video), '-vf', `vidstabtransform=input='${trf}':smoothing=20:zoom=0:optzoom=1,unsharp=5:5:0.6:3:3:0.3`, ...codificacao(p), saida], { ...ctx, duracao: info.duracao, etapa: 'estabilizando', aoProgresso: (x, e) => ctx.aoProgresso(0.5 + x / 2, e) })
      fs.rmSync(path.join(ctx.pasta, 'tremor.trf'), { force: true })
      return { ...r, saidas: [saida] }
    },
  },
  trilha: {
    nome: 'Trocar ou misturar o áudio', resumo: 'Põe uma música ou narração no vídeo, no lugar do som original ou por cima dele.', campos: ['video', 'audio', 'modo', 'volume'],
    conferir(p) { exigirVideo(p); if (!p.audio || !fs.existsSync(entrada(p.audio))) throw erro400('Falta o áudio.') },
    async rodar(p, ctx) {
      const info = informacao(entrada(p.video))
      const vol = numero(p.volume, 1, 0, 4)
      const args = ['-i', entrada(p.video), '-stream_loop', '-1', '-i', entrada(p.audio)]
      if (p.modo === 'misturar' && info.temAudio) args.push('-filter_complex', `[1:a]volume=${vol}[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[a]`, '-map', '0:v', '-map', '[a]')
      else args.push('-filter_complex', `[1:a]volume=${vol}[a]`, '-map', '0:v', '-map', '[a]')
      const saida = path.join(ctx.pasta, 'com-audio.mp4')
      const r = await rodarFfmpeg([...args, '-t', info.duracao.toFixed(3), ...codificacao(p), saida], { ...ctx, duracao: info.duracao })
      return { ...r, saidas: [saida] }
    },
  },
  titulo: {
    nome: 'Texto na tela', resumo: 'Escreve um título em cima do vídeo, com sombra, no topo, no meio ou embaixo.', campos: ['video', 'texto', 'posicao', 'inicio', 'fim'],
    conferir(p) { exigirVideo(p); if (!String(p.texto ?? '').trim()) throw erro400('Escreva o texto.') },
    async rodar(p, ctx) {
      const info = informacao(entrada(p.video))
      const arq = path.join(ctx.pasta, 'texto.txt')
      fs.writeFileSync(arq, String(p.texto).trim().slice(0, 300))
      const esc = (s) => s.replaceAll('\\', '/').replace(':', '\\:')
      const y = p.posicao === 'topo' ? 'h*0.08' : p.posicao === 'meio' ? '(h-text_h)/2' : 'h*0.86-text_h'
      const ini = numero(p.inicio, 0, 0, 1e6); const fim = numero(p.fim, info.duracao, 0, 1e6)
      const H = info.altura ?? 720 // tamanho da letra e do contorno proporcionais à altura do vídeo
      const filtro = `drawtext=fontfile='${esc('C:/Windows/Fonts/arialbd.ttf')}':textfile='${esc(arq)}':expansion=none:fontsize=${Math.round(H / 16)}:fontcolor=white:borderw=${Math.max(2, Math.round(H / 360))}:bordercolor=black@0.85:shadowx=2:shadowy=2:shadowcolor=black@0.6:line_spacing=8:x=(w-text_w)/2:y=${y}:enable='between(t,${ini},${fim})'`
      const saida = path.join(ctx.pasta, 'com-texto.mp4')
      const r = await rodarFfmpeg(['-i', entrada(p.video), '-vf', filtro, ...codificacao(p), saida], { ...ctx, duracao: info.duracao })
      fs.rmSync(arq, { force: true })
      return { ...r, saidas: [saida] }
    },
  },
  quadro: {
    nome: 'Tirar um quadro', resumo: 'Salva um instante do vídeo como imagem (para editar ou animar).', campos: ['video', 'instante'],
    conferir: exigirVideo,
    async rodar(p, ctx) {
      const saida = path.join(ctx.pasta, 'quadro.png')
      const r = await rodarFfmpeg(['-ss', String(numero(p.instante, 0, 0, 1e6)), '-i', entrada(p.video), '-frames:v', '1', saida], ctx)
      return { ...r, saidas: [saida] }
    },
  },
  legendar: {
    nome: 'Legendas automáticas', resumo: 'Transcreve a fala neste PC e queima a legenda no vídeo, palavra por palavra ou por frase.', campos: ['video', 'estilo', 'idioma'],
    conferir: exigirVideo, usaPlaca: true, // o Whisper roda na placa (8x o tempo real; na CPU fica mais lento que o áudio)
    rodar: legendar,
  },
  clipes: {
    nome: 'Cortes automáticos', resumo: 'Transcreve um vídeo longo, o modelo de texto escolhe os melhores trechos e cada um sai cortado, vertical e legendado.', campos: ['video', 'quantos', 'duracao', 'idioma'],
    conferir: exigirVideo, usaPlaca: true, usaModeloDeTexto: true,
    rodar: cortesAutomaticos,
  },
}

/** Executa uma operação e devolve os arquivos, relativos à pasta de saídas. */
export async function executarOperacao(id, p, ctx) {
  const op = OPERACOES[id]
  fs.mkdirSync(ctx.pasta, { recursive: true })
  const r = await op.rodar(p, { ...ctx, informacao, entrada, rodarFfmpeg, codificacao })
  const arquivos = (r.saidas ?? []).filter((s) => fs.existsSync(s)).map((s) => `${ctx.prefixo}/${path.relative(ctx.pasta, s).replaceAll('\\', '/')}`)
  if (r.ok && !arquivos.length) return { ok: false, erro: 'a operação terminou sem gerar arquivo', arquivos }
  return { ok: r.ok, erro: r.erro, arquivos, extra: r.extra }
}

export function listarOperacoes() {
  return Object.entries(OPERACOES).map(([id, o]) => ({ id, nome: o.nome, resumo: o.resumo, campos: o.campos }))
}
