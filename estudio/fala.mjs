// Fala: transcrição local (Whisper embutido no FFmpeg) e o que depende dela: legendas queimadas no
// vídeo e cortes automáticos escolhidos pelo modelo de texto.

import fs from 'node:fs'
import path from 'node:path'
import { FERRAMENTAS } from './config.mjs'

// O maior modelo que estiver na pasta vence: large-v3 erra menos em português que o turbo.
const PASTA_WHISPER = path.join(FERRAMENTAS, 'whisper')
export function modeloDeFala() {
  if (process.env.ESTUDIO_WHISPER) return process.env.ESTUDIO_WHISPER
  for (const nome of ['ggml-large-v3.bin', 'ggml-large-v3-turbo.bin']) {
    const alvo = path.join(PASTA_WHISPER, nome)
    if (fs.existsSync(alvo)) return alvo
  }
  return null
}

/** Caminho do Windows dentro de um argumento de filtro do FFmpeg. */
const noFiltro = (p) => p.replaceAll('\\', '/').replace(':', '\\:')
const tempoAss = (s) => { const c = Math.max(0, Math.round(s * 100)); return `${Math.floor(c / 360000)}:${String(Math.floor(c / 6000) % 60).padStart(2, '0')}:${String(Math.floor(c / 100) % 60).padStart(2, '0')}.${String(c % 100).padStart(2, '0')}` }
const tempoSrt = (s) => { const ms = Math.max(0, Math.round(s * 1000)); return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}` }

/**
 * Transcreve o áudio de um arquivo e devolve as palavras com tempo: [{ inicio, fim, texto }] em segundos.
 * O Whisper trabalha em janelas de `fila` segundos; `max_len=1` faz cada palavra sair com o seu tempo.
 */
export async function transcrever(arquivo, ctx, { idioma = 'pt', fila = 28 } = {}) {
  const modelo = modeloDeFala()
  if (!modelo) return { ok: false, erro: `O modelo de transcrição não está em ${PASTA_WHISPER}.` }
  const info = ctx.informacao(arquivo)
  if (!info.temAudio) return { ok: false, erro: 'Este vídeo não tem áudio para transcrever.' }
  const destino = path.join(ctx.pasta, 'transcricao.jsonl')
  fs.rmSync(destino, { force: true })
  const lingua = ['pt', 'en', 'es', 'fr', 'de', 'it', 'ja', 'zh'].includes(idioma) ? idioma : 'auto'
  const filtro = `whisper=model='${noFiltro(modelo)}':language=${lingua}:queue=${fila}:max_len=1:format=json:destination='${noFiltro(destino)}':use_gpu=${process.env.ESTUDIO_WHISPER_CPU === '1' ? 'false' : 'true'}`
  const r = await ctx.rodarFfmpeg(['-i', arquivo, '-vn', '-af', filtro, '-f', 'null', '-'], { ...ctx, duracao: info.duracao, etapa: 'transcrevendo a fala' })
  if (!r.ok) return r
  const palavras = []
  for (const linha of fs.existsSync(destino) ? fs.readFileSync(destino, 'utf8').split(/\r?\n/) : []) {
    const limpa = linha.trim().replace(/,$/, '')
    if (!limpa.startsWith('{')) continue
    try {
      const j = JSON.parse(limpa)
      const txt = String(j.text ?? '').trim()
      if (txt && !/^\[.*\]$/.test(txt)) palavras.push({ inicio: Number(j.start) / 1000, fim: Number(j.end) / 1000, texto: txt })
    } catch { /* linha incompleta */ }
  }
  if (!palavras.length) return { ok: false, erro: 'Não achei fala neste áudio.' }
  return { ok: true, palavras: juntarPedacos(palavras), duracao: info.duracao }
}

/** A pontuação às vezes sai como um pedaço à parte: cola na palavra anterior. */
export function juntarPedacos(pedacos) {
  const palavras = []
  for (const p of pedacos) {
    const ult = palavras.at(-1)
    const soPontuacao = /^[.,!?;:…)\]"'»-]+$/.test(p.texto)
    if (ult && soPontuacao) {
      ult.texto += p.texto
      ult.fim = Math.max(ult.fim, p.fim)
    } else palavras.push({ ...p })
  }
  return palavras
}

/** Agrupa palavras em frases curtas (para legenda) ou em blocos de poucas palavras (para o destaque). */
export function agrupar(palavras, { maxCaracteres = 42, maxPalavras = 99, pausa = 0.7 } = {}) {
  const grupos = []
  let atual = []
  const fechar = () => { if (atual.length) grupos.push({ inicio: atual[0].inicio, fim: atual.at(-1).fim, texto: atual.map((p) => p.texto).join(' '), palavras: atual }); atual = [] }
  for (const p of palavras) {
    const tamanho = atual.reduce((s, x) => s + x.texto.length + 1, 0) + p.texto.length
    if (atual.length && (tamanho > maxCaracteres || atual.length >= maxPalavras || p.inicio - atual.at(-1).fim > pausa)) fechar()
    atual.push(p)
    if (/[.!?…]$/.test(p.texto)) fechar()
  }
  fechar()
  return grupos
}

export function paraSrt(grupos) {
  return grupos.map((g, i) => `${i + 1}\n${tempoSrt(g.inicio)} --> ${tempoSrt(g.fim)}\n${g.texto}\n`).join('\n')
}

const escAss = (t) => t.replaceAll('\\', '').replaceAll('{', '(').replaceAll('}', ')').replace(/\r?\n/g, ' ')

/**
 * Legenda no formato ASS para um vídeo de `largura`×`altura`.
 * estilo "frase": uma ou duas linhas embaixo. estilo "palavra": blocos de até quatro palavras, com a
 * palavra falada em amarelo (o estilo comum dos vídeos curtos).
 */
export function paraAss(palavras, { largura, altura, estilo = 'frase', deslocamento = 0 }) {
  const vertical = altura > largura
  const fonte = Math.round(altura * (estilo === 'palavra' ? (vertical ? 0.042 : 0.07) : (vertical ? 0.03 : 0.052)))
  const margem = Math.round(altura * (vertical ? 0.2 : 0.07))
  const cabeca = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${largura}\nPlayResY: ${altura}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: L,Arial,${fonte},&H00FFFFFF,&H00FFFFFF,&H00000000,&H96000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(fonte / 11))},${Math.max(1, Math.round(fonte / 30))},2,${Math.round(largura * 0.06)},${Math.round(largura * 0.06)},${margem},1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`
  const linhas = []
  const t = (s) => tempoAss(s - deslocamento)
  if (estilo === 'palavra') {
    for (const g of agrupar(palavras, { maxCaracteres: vertical ? 18 : 26, maxPalavras: 4, pausa: 0.45 })) {
      g.palavras.forEach((p, i) => {
        const fim = g.palavras[i + 1]?.inicio ?? Math.max(p.fim, p.inicio + 0.12)
        const texto = g.palavras.map((x, k) => (k === i ? `{\\c&H00E5FF&}${escAss(x.texto).toUpperCase()}{\\c&HFFFFFF&}` : escAss(x.texto).toUpperCase())).join(' ')
        linhas.push(`Dialogue: 0,${t(p.inicio)},${t(fim)},L,,0,0,0,,${texto}`)
      })
    }
  } else {
    for (const g of agrupar(palavras, { maxCaracteres: vertical ? 30 : 46 })) linhas.push(`Dialogue: 0,${t(g.inicio)},${t(Math.max(g.fim, g.inicio + 0.6))},L,,0,0,0,,${escAss(g.texto)}`)
  }
  return cabeca + linhas.join('\n') + '\n'
}

export async function legendar(p, ctx) {
  const video = ctx.entrada(p.video)
  const info = ctx.informacao(video)
  const tr = await transcrever(video, { ...ctx, aoProgresso: (x, e) => ctx.aoProgresso(x * 0.45, e) }, { idioma: p.idioma })
  if (!tr.ok) return { ...tr, saidas: [] }
  const ass = path.join(ctx.pasta, 'legenda.ass')
  const srt = path.join(ctx.pasta, 'legenda.srt')
  fs.writeFileSync(ass, paraAss(tr.palavras, { largura: info.largura, altura: info.altura, estilo: p.estilo === 'palavra' ? 'palavra' : 'frase' }))
  fs.writeFileSync(srt, paraSrt(agrupar(tr.palavras)))
  const saida = path.join(ctx.pasta, 'legendado.mp4')
  const r = await ctx.rodarFfmpeg(['-i', video, '-vf', `ass='${noFiltro(ass)}'`, ...ctx.codificacao(p), saida], { ...ctx, duracao: info.duracao, etapa: 'gravando a legenda no vídeo', aoProgresso: (x, e) => ctx.aoProgresso(0.45 + x * 0.55, e) })
  return { ...r, saidas: [saida, srt] }
}

// ---------- cortes automáticos ----------

const relogio = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export function pedidoDeCortes(frases, { quantos, duracao }) {
  const roteiro = frases.map((f, i) => `${i} [${relogio(f.inicio)}] ${f.texto}`).join('\n')
  return [
    { role: 'system', content: 'Você é editor de vídeos curtos. Escolhe trechos que funcionam sozinhos, fora do contexto do vídeo inteiro. Responde só com JSON válido, sem comentários.' },
    { role: 'user', content: `Abaixo está a transcrição de um vídeo, uma frase por linha, no formato "número [minuto:segundo] texto".\n\nEscolha os ${quantos} melhores trechos para vídeos curtos de cerca de ${duracao} segundos (entre ${Math.round(duracao * 0.6)} e ${Math.round(duracao * 1.4)}).\n\nRegras:\n- Cada trecho começa numa frase que prende a atenção (uma pergunta, uma afirmação forte, um número) e termina numa frase que fecha a ideia.\n- O trecho precisa fazer sentido para quem não viu o resto.\n- Os trechos não se sobrepõem.\n- Use os números das frases, não os horários.\n\nResponda com uma lista JSON neste formato exato:\n[{"primeira": 12, "ultima": 19, "titulo": "título curto de até 8 palavras", "motivo": "uma frase dizendo por que este trecho é bom"}]\n\nTranscrição:\n${roteiro}` },
  ]
}

/** Lê a resposta do modelo e devolve só os trechos válidos, ajustados à duração pedida. */
export function lerCortes(resposta, frases, { quantos, duracao }) {
  const ini = resposta.indexOf('[')
  const fim = resposta.lastIndexOf(']')
  if (ini < 0 || fim <= ini) return []
  let lista
  try { lista = JSON.parse(resposta.slice(ini, fim + 1)) } catch { return [] }
  const cortes = []
  for (const c of Array.isArray(lista) ? lista : []) {
    const a = Math.trunc(Number(c?.primeira))
    let b = Math.trunc(Number(c?.ultima))
    if (!(a >= 0 && b >= a && b < frases.length)) continue
    // Estica ou encolhe pelo fim, frase a frase, até caber na faixa de duração.
    while (b + 1 < frases.length && frases[b].fim - frases[a].inicio < duracao * 0.6) b++
    while (b > a && frases[b].fim - frases[a].inicio > duracao * 1.5) b--
    const corte = { inicio: Math.max(0, frases[a].inicio - 0.15), fim: frases[b].fim + 0.25, titulo: String(c.titulo ?? '').trim().slice(0, 90), motivo: String(c.motivo ?? '').trim().slice(0, 240) }
    if (cortes.some((x) => corte.inicio < x.fim && x.inicio < corte.fim)) continue
    cortes.push(corte)
    if (cortes.length >= quantos) break
  }
  return cortes
}

export async function cortesAutomaticos(p, ctx) {
  const video = ctx.entrada(p.video)
  const info = ctx.informacao(video)
  const quantos = Math.min(10, Math.max(1, Math.round(Number(p.quantos) || 3)))
  const duracao = Math.min(120, Math.max(15, Number(p.duracao) || 45))
  const tr = await transcrever(video, { ...ctx, aoProgresso: (x, e) => ctx.aoProgresso(x * 0.3, e) }, { idioma: p.idioma })
  if (!tr.ok) return { ...tr, saidas: [] }
  const frases = agrupar(tr.palavras, { maxCaracteres: 160, pausa: 0.9 })
  fs.writeFileSync(path.join(ctx.pasta, 'transcricao.srt'), paraSrt(agrupar(tr.palavras)))

  ctx.aoProgresso(0.3, 'ligando o modelo de texto')
  const llama = await ctx.ambiente.llama()
  if (!llama.ligado) {
    await ctx.desligarMotor?.() // o motor de imagem sai da placa antes de o modelo de texto entrar
    const ligou = await ctx.ambiente.ligarLlama('35b')
    if (!ligou.ok) return { ok: false, erro: `Transcrevi, mas não consegui ligar o modelo de texto para escolher os trechos: ${ligou.erro}`, saidas: [path.join(ctx.pasta, 'transcricao.srt')] }
  }
  ctx.aoProgresso(0.35, 'o modelo de texto está escolhendo os trechos')
  // Uma hora de fala dá ~60 mil caracteres: cabe no contexto. Acima disso, fica o começo.
  const visiveis = []
  let total = 0
  for (const f of frases) { total += f.texto.length + 14; if (total > 110_000) break; visiveis.push(f) }
  let cortes = []
  let resposta = ''
  for (let tentativa = 0; tentativa < 2 && !cortes.length; tentativa++) {
    resposta = await ctx.ambiente.perguntar(pedidoDeCortes(visiveis, { quantos, duracao }), { maxTokens: 1500 })
    cortes = lerCortes(resposta, visiveis, { quantos, duracao })
  }
  if (!cortes.length) return { ok: false, erro: `O modelo de texto não devolveu trechos utilizáveis. Resposta: ${resposta.slice(0, 300)}`, saidas: [path.join(ctx.pasta, 'transcricao.srt')] }

  const saidas = []
  const vertical = 'split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:4[fundo];[b]scale=1080:1920:force_original_aspect_ratio=decrease[frente];[fundo][frente]overlay=(W-w)/2:(H-h)/2,setsar=1'
  for (const [i, c] of cortes.entries()) {
    if (ctx.cancelado()) break
    const palavras = tr.palavras.filter((w) => w.inicio >= c.inicio - 0.05 && w.fim <= c.fim + 0.3)
    const ass = path.join(ctx.pasta, `corte-${i + 1}.ass`)
    const jaVertical = info.altura > info.largura
    fs.writeFileSync(ass, paraAss(palavras, { largura: jaVertical ? info.largura : 1080, altura: jaVertical ? info.altura : 1920, estilo: 'palavra', deslocamento: c.inicio }))
    const saida = path.join(ctx.pasta, `corte-${i + 1}.mp4`)
    const filtro = `${jaVertical ? '' : `${vertical},`}ass='${noFiltro(ass)}'`
    const r = await ctx.rodarFfmpeg(['-ss', c.inicio.toFixed(3), '-to', c.fim.toFixed(3), '-i', video, '-vf', filtro, ...ctx.codificacao(p), saida], {
      ...ctx, duracao: c.fim - c.inicio, etapa: `montando o corte ${i + 1} de ${cortes.length}`,
      aoProgresso: (x, e) => ctx.aoProgresso(0.4 + ((i + x) / cortes.length) * 0.6, e),
    })
    fs.rmSync(ass, { force: true })
    if (!r.ok) return { ...r, saidas }
    saidas.push(saida)
  }
  const resumo = path.join(ctx.pasta, 'cortes.json')
  fs.writeFileSync(resumo, JSON.stringify(cortes.map((c, i) => ({ arquivo: `corte-${i + 1}.mp4`, inicio: Number(c.inicio.toFixed(2)), fim: Number(c.fim.toFixed(2)), titulo: c.titulo, motivo: c.motivo })), null, 2))
  return { ok: true, saidas: [...saidas, resumo] }
}
