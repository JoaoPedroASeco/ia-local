'use strict'
// Ouvido e boca do bate-papo de inglês, do lado da página:
//   criarDetector  acha começo e fim da fala pelo volume, com um piso de ruído que se ajusta sozinho (conta pura)
//   abrirMicrofone abre o microfone e manda blocos de 20 ms a 16 kHz (ingles-captura.js)
//   criarTocador   toca a voz do parceiro aos pedaços, um atrás do outro, e para na hora quando preciso
// A conta do detector é conferida por teste (chat/teste/ingles.test.mjs).

const Escuta = (() => {
  const TAXA = 16000
  const BLOCO_MS = 20

  function dbfs(amostras) {
    if (!amostras.length) return -100
    let soma = 0
    for (let i = 0; i < amostras.length; i++) soma += amostras[i] * amostras[i]
    return Math.max(-100, 20 * Math.log10(Math.sqrt(soma / amostras.length) + 1e-10))
  }

  function juntar(blocos) {
    const total = new Float32Array(blocos.reduce((n, b) => n + b.length, 0))
    let i = 0
    for (const b of blocos) { total.set(b, i); i += b.length }
    return total
  }

  /**
   * Detector de fala por volume. Cada bloco de 20 ms devolve um evento:
   *   { tipo: 'nivel', db }              nada mudou (o db serve para o medidor da tela)
   *   { tipo: 'inicio', db }             começou a falar
   *   { tipo: 'fim', amostras, ms }      parou de falar: a fala inteira, com um pouco antes e depois
   *   { tipo: 'descartado' }             foi só um barulho curto
   * exigente: pede mais volume e mais tempo para começar (enquanto o parceiro fala, contra o eco).
   */
  function criarDetector({ fimMs = 900, minFalaMs = 250, maxMs = 30000, antesMs = 300, depoisMs = 300, margemInicio = 10, margemFim = 6, pisoInicial = -60, janelaPisoMs = 3000 } = {}) {
    let falando = false
    let antes = []
    let blocos = []
    let acima = 0
    let voz = 0
    let silencio = 0
    const antesBlocos = Math.round(antesMs / BLOCO_MS)
    // O piso de ruído é o bloco mais baixo dos últimos 3 s: quem fala sempre tem respiros entre as palavras,
    // e um ruído constante (ventilador, ar-condicionado) vira o próprio piso depois de 3 s.
    const janela = []
    const janelaBlocos = Math.round(janelaPisoMs / BLOCO_MS)
    let piso = pisoInicial

    const reiniciar = () => { falando = false; antes = []; blocos = []; acima = 0; voz = 0; silencio = 0 }

    function bloco(amostras, { exigente = false } = {}) {
      const db = dbfs(amostras)
      janela.push(db)
      if (janela.length > janelaBlocos) janela.shift()
      piso = janela.length >= 10 ? Math.max(-75, Math.min(-20, Math.min(...janela))) : pisoInicial
      const limiarInicio = Math.max(piso + margemInicio + (exigente ? 8 : 0), -50)
      const limiarFim = Math.max(piso + margemFim, -56)
      if (!falando) {
        antes.push(amostras)
        if (antes.length > antesBlocos) antes.shift()
        if (db > limiarInicio) acima++
        else acima = 0
        if (acima >= (exigente ? 10 : 3)) {
          falando = true
          blocos = antes
          antes = []
          voz = acima
          silencio = 0
          return { tipo: 'inicio', db }
        }
        return { tipo: 'nivel', db }
      }
      blocos.push(amostras)
      if (db > limiarFim) { voz++; silencio = 0 } else silencio++
      if (silencio * BLOCO_MS >= fimMs || blocos.length * BLOCO_MS >= maxMs) {
        const ok = voz * BLOCO_MS >= minFalaMs
        // Fica um pouco do silêncio do fim (ajuda o reconhecimento a fechar a última palavra); o resto sai.
        const sobra = Math.max(0, silencio - Math.round(depoisMs / BLOCO_MS))
        const fala = juntar(blocos.slice(0, blocos.length - sobra))
        reiniciar()
        return ok ? { tipo: 'fim', amostras: fala, ms: Math.round((fala.length / TAXA) * 1000) } : { tipo: 'descartado' }
      }
      return { tipo: 'nivel', db }
    }

    return {
      bloco,
      reiniciar,
      ajustar(opcoes) { if (opcoes.fimMs) fimMs = opcoes.fimMs },
      get falando() { return falando },
      get piso() { return piso },
    }
  }

  /** Amostras de -1 a 1 para PCM de 16 bits little-endian (o que o servidor espera). */
  function paraPcm16(amostras) {
    const buf = new ArrayBuffer(amostras.length * 2)
    const vista = new DataView(buf)
    for (let i = 0; i < amostras.length; i++) {
      const v = Math.max(-1, Math.min(1, amostras[i]))
      vista.setInt16(i * 2, v < 0 ? v * 32768 : v * 32767, true)
    }
    return buf
  }
  /** WAV mono de 16 bits a 16 kHz (para o caminho antigo de transcrição, que lê arquivo). */
  function paraWav(amostras) {
    const pcm = new Uint8Array(paraPcm16(amostras))
    const buf = new ArrayBuffer(44 + pcm.length)
    const v = new DataView(buf)
    const txt = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)) }
    txt(0, 'RIFF'); v.setUint32(4, 36 + pcm.length, true); txt(8, 'WAVE'); txt(12, 'fmt ')
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, TAXA, true)
    v.setUint32(28, TAXA * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); txt(36, 'data'); v.setUint32(40, pcm.length, true)
    new Uint8Array(buf, 44).set(pcm)
    return buf
  }

  /** PCM de 16 bits em base64 (como vem do servidor) para amostras de -1 a 1. */
  function dePcm16Base64(texto) {
    const bin = atob(texto)
    const vista = new DataView(new ArrayBuffer(bin.length))
    for (let i = 0; i < bin.length; i++) vista.setUint8(i, bin.charCodeAt(i))
    const saida = new Float32Array(bin.length >> 1)
    for (let i = 0; i < saida.length; i++) saida[i] = vista.getInt16(i * 2, true) / 32768
    return saida
  }

  // ---------- navegador (não roda nos testes) ----------

  let contexto = null
  const modulos = new WeakSet()
  function audio() {
    contexto ??= new (window.AudioContext || window.webkitAudioContext)()
    return contexto
  }
  /** O navegador só libera o som depois de um toque: chamar dentro do clique. */
  async function destravar() {
    const c = audio()
    if (c.state !== 'running') await c.resume()
    return c
  }

  async function abrirMicrofone(aoBloco) {
    const c = await destravar()
    const fluxo = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } })
    try {
      if (!modulos.has(c)) { await c.audioWorklet.addModule('ingles-captura.js'); modulos.add(c) }
    } catch (err) { fluxo.getTracks().forEach((t) => t.stop()); throw err }
    const fonte = c.createMediaStreamSource(fluxo)
    const no = new AudioWorkletNode(c, 'captura-ingles')
    const mudo = c.createGain()
    mudo.gain.value = 0
    no.port.onmessage = (ev) => aoBloco(ev.data)
    // Ligado à saída em volume zero: alguns navegadores só processam o que chega até a saída.
    fonte.connect(no)
    no.connect(mudo)
    mudo.connect(c.destination)
    return {
      fechar() {
        no.port.onmessage = null
        try { fonte.disconnect(); no.disconnect(); mudo.disconnect() } catch { /* já desligado */ }
        fluxo.getTracks().forEach((t) => t.stop())
      },
    }
  }

  /** Toca pedaços de áudio na ordem, sem buracos entre eles. aoAcabar roda quando não sobra nada tocando. */
  function criarTocador() {
    const fontes = new Set()
    let fim = 0
    let aoAcabar = null
    function tocar(amostras, taxa) {
      const c = audio()
      if (!amostras.length) return
      const buf = c.createBuffer(1, amostras.length, taxa)
      buf.copyToChannel(amostras, 0)
      const fonte = c.createBufferSource()
      fonte.buffer = buf
      fonte.connect(c.destination)
      const comeco = Math.max(c.currentTime + 0.03, fim)
      fonte.start(comeco)
      fim = comeco + buf.duration
      fontes.add(fonte)
      fonte.onended = () => { fontes.delete(fonte); if (!fontes.size) { fim = 0; aoAcabar?.() } }
    }
    return {
      tocarPcm: (base64, taxa) => tocar(dePcm16Base64(base64), taxa),
      async tocarArquivo(dados) { const b = await audio().decodeAudioData(dados); tocar(b.getChannelData(0), b.sampleRate) },
      parar() { for (const f of fontes) { f.onended = null; try { f.stop() } catch { /* já parou */ } } fontes.clear(); fim = 0 },
      get tocando() { return fontes.size > 0 },
      set aoAcabar(fn) { aoAcabar = fn },
    }
  }

  const suportado = () => Boolean(navigator.mediaDevices?.getUserMedia && (window.AudioContext || window.webkitAudioContext) && window.AudioWorkletNode)

  return { TAXA, BLOCO_MS, dbfs, juntar, criarDetector, paraPcm16, paraWav, dePcm16Base64, destravar, abrirMicrofone, criarTocador, suportado }
})()
