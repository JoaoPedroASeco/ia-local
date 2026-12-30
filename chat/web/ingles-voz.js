'use strict'
// Voz e microfone das telas de inglês (por cima de ingles-escuta.js):
//   dizer / calar          a voz deste PC (Kokoro, por /api/ingles/falar) ou, sem ela, a do navegador
//   abrir / fechar         o microfone, com um dono por vez (a conversa, o baralho, o monólogo)
//   gravarUmaFala          grava até a pessoa parar de falar (ou tocar de novo): baralho e "Diga certo"
//   escutarTrechos         monólogo: cada trecho entre pausas vira um pedaço de áudio, na ordem
//   transcrever            /api/ingles/ouvir com PCM de 16 bits (Parakeet; sem ele, Whisper)
//   manterTelaAcesa        navigator.wakeLock enquanto a lição está aberta (iPhone)

const InglesVoz = (() => {
  const tocador = Escuta.criarTocador()
  let config = { falarLocal: false, pronta: false, batePapo: false }
  let vozDoNavegador = ''
  let destravado = false
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

  function configurar(voz, { vozNavegador } = {}) {
    config = { falarLocal: Boolean(voz?.falarLocal), pronta: Boolean(voz?.pronta), batePapo: Boolean(voz?.batePapo) }
    if (vozNavegador !== undefined) vozDoNavegador = vozNavegador
  }
  const podeGravar = () => config.pronta && Escuta.suportado()
  const falaLocal = () => config.falarLocal
  const podeConversar = () => config.batePapo && Escuta.suportado()

  /** O som só abre dentro de um toque (iPhone): chamar no começo do clique. */
  async function destravar() {
    if (!Escuta.suportado() && !('AudioContext' in window || 'webkitAudioContext' in window)) return false
    try { await Escuta.destravar(); destravado = true } catch { destravado = false }
    return destravado
  }

  // ---------- falar ----------

  const temNavegador = () => 'speechSynthesis' in window
  function vozesDoNavegador() {
    if (!temNavegador()) return []
    const ingles = speechSynthesis.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('en'))
    const locais = ingles.filter((v) => v.localService)
    return locais.length ? locais : ingles
  }
  function dizerNoNavegador(texto, { taxa = 1 } = {}) {
    return new Promise((resolve) => {
      if (!temNavegador() || !String(texto).trim()) return resolve()
      const u = new SpeechSynthesisUtterance(texto)
      const v = vozesDoNavegador().find((x) => x.name === vozDoNavegador) ?? vozesDoNavegador()[0]
      if (v) { u.voice = v; u.lang = v.lang } else u.lang = 'en-US'
      u.rate = Math.min(1.5, Math.max(0.5, taxa))
      u.onend = u.onerror = () => resolve()
      speechSynthesis.speak(u)
    })
  }

  // Cada "calar" muda a geração: o que estava na fila para ser dito é descartado.
  let geracao = 0
  let fila = Promise.resolve()
  /**
   * Diz um texto e resolve quando acabou de tocar (ou foi calado).
   * opcoes: { sessao } usa a voz e a velocidade da passada; senão { voz, velocidade, taxa }.
   */
  function dizer(texto, opcoes = {}) {
    texto = String(texto ?? '').trim()
    if (!texto) return Promise.resolve()
    if (!config.falarLocal || opcoes.semLocal) return dizerNoNavegador(texto, opcoes)
    const minha = geracao
    fila = fila.then(async () => {
      if (minha !== geracao) return
      try {
        const corpo = opcoes.sessao ? { texto, sessao: opcoes.sessao } : { texto, voz: opcoes.voz, velocidade: opcoes.velocidade }
        const r = await fetch('/api/ingles/falar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo) })
        if (!r.ok) throw new Error(String(r.status))
        const dados = await r.arrayBuffer()
        if (minha === geracao) await tocador.tocarArquivo(dados)
      } catch { if (minha === geracao) await dizerNoNavegador(texto, opcoes) }
    })
    return fila.then(() => esperarSilencio(minha))
  }
  async function esperarSilencio(minha) {
    while (minha === geracao && falando()) await dormir(120)
  }
  function calar() {
    geracao++
    tocador.parar()
    if (temNavegador()) speechSynthesis.cancel()
  }
  const falando = () => tocador.tocando || (temNavegador() && speechSynthesis.speaking)

  // ---------- microfone ----------

  let mic = null
  let abrindo = null
  let ouvinte = null
  /** Abre o microfone (se preciso) e passa a mandar cada bloco de 20 ms para `fn`. */
  async function abrir(fn) {
    ouvinte = fn
    if (mic) return
    abrindo ??= Escuta.abrirMicrofone((a) => ouvinte?.(a)).finally(() => { abrindo = null })
    const m = await abrindo
    // Fechado enquanto abria (saiu da tela): solta na hora.
    if (!ouvinte) { m.fechar(); return }
    mic = m
  }
  function fechar() {
    ouvinte = null
    mic?.fechar()
    mic = null
  }
  const aberto = () => Boolean(mic)

  const erroDoMicrofone = (err) => {
    if (err?.name === 'NotAllowedError' || err?.name === 'SecurityError') return 'O navegador não liberou o microfone. Libere no cadeado da barra de endereço, ou escreva.'
    if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError') return 'Nenhum microfone encontrado. Conecte um ou escreva.'
    if (err?.name === 'NotReadableError' || err?.name === 'AbortError') return 'Outro programa está usando o microfone. Feche-o ou escreva.'
    return 'Não consegui abrir o microfone. Você pode escrever.'
  }

  /**
   * Uma fala: grava até a pessoa parar de falar. `parar()` (o segundo toque) entrega o que já foi gravado.
   * A promessa resolve com as amostras (16 kHz) ou null (nada dito, ou cancelado).
   */
  function gravarUmaFala({ aoNivel, fimMs = 1300, esperarMs = 10_000 } = {}) {
    const det = Escuta.criarDetector({ fimMs, maxMs: 30_000 })
    const blocos = []
    const inicio = performance.now()
    let falou = false
    let acabou = false
    let resolver
    let rejeitar
    const promessa = new Promise((res, rej) => { resolver = res; rejeitar = rej })
    const terminar = (amostras) => { if (acabou) return; acabou = true; fechar(); resolver(amostras) }
    abrir((a) => {
      if (acabou) return
      blocos.push(a)
      if (blocos.length > 1600) blocos.shift()
      const ev = det.bloco(a)
      aoNivel?.(ev.db ?? Escuta.dbfs(a))
      if (ev.tipo === 'inicio') falou = true
      else if (ev.tipo === 'fim') terminar(ev.amostras)
      else if (!falou && performance.now() - inicio > esperarMs) terminar(null)
    }).catch((err) => { acabou = true; rejeitar(err) })
    return {
      promessa,
      parar: () => terminar(falou || blocos.length > 25 ? Escuta.juntar(blocos) : null),
      cancelar: () => terminar(null),
    }
  }

  /**
   * Monólogo: escuta sem parar; cada trecho entre pausas vai para `aoTrecho(amostras)`. `parar()` entrega
   * também o trecho que estava no meio.
   */
  function escutarTrechos({ aoNivel, aoTrecho, aoFalando, fimMs = 1100 }) {
    const det = Escuta.criarDetector({ fimMs, maxMs: 25_000 })
    let ativo = true
    let atual = []
    const pronto = abrir((a) => {
      if (!ativo) return
      const ev = det.bloco(a)
      aoNivel?.(ev.db ?? Escuta.dbfs(a))
      if (det.falando || ev.tipo === 'inicio') atual.push(a)
      if (ev.tipo === 'inicio') aoFalando?.(true)
      else if (ev.tipo === 'fim') { atual = []; aoFalando?.(false); aoTrecho(ev.amostras) }
      else if (ev.tipo === 'descartado') { atual = []; aoFalando?.(false) }
    })
    return {
      pronto,
      parar() {
        if (!ativo) return
        ativo = false
        if (det.falando && atual.length > 15) aoTrecho(Escuta.juntar(atual))
        atual = []
        det.reiniciar()
        fechar()
      },
    }
  }

  /** O que foi dito, pelo servidor deste PC. Devolve { texto, ms, vozSeg, xp }; erro com a mensagem dele. */
  async function transcrever(amostras, { sessao } = {}) {
    const busca = new URLSearchParams({ formato: 'pcm16' })
    if (sessao) busca.set('sessao', sessao)
    const r = await fetch(`/api/ingles/ouvir?${busca}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Escuta.paraPcm16(amostras) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`)
    return j
  }

  // ---------- tela acesa (iPhone) ----------

  let trava = null
  let querTrava = false
  async function manterTelaAcesa(ligar) {
    querTrava = ligar
    if (!ligar) { const t = trava; trava = null; await t?.release().catch(() => null); return }
    if (trava || !navigator.wakeLock || document.visibilityState !== 'visible') return
    try {
      trava = await navigator.wakeLock.request('screen')
      trava.addEventListener('release', () => { trava = null })
    } catch { trava = null }
  }
  // A trava cai sozinha quando a aba sai da frente: volta quando ela volta.
  document.addEventListener('visibilitychange', () => { if (querTrava && document.visibilityState === 'visible') manterTelaAcesa(true) })

  /** Volume (dBFS) para 0..1, para o círculo que cresce com a voz. */
  const nivel = (db) => Math.max(0, Math.min(1, ((db ?? -100) + 60) / 45))

  return {
    configurar, podeGravar, podeConversar, falaLocal, destravar, get destravado() { return destravado },
    dizer, calar, falando, tocador, vozesDoNavegador, temNavegador,
    abrir, fechar, aberto, erroDoMicrofone, gravarUmaFala, escutarTrechos, transcrever,
    manterTelaAcesa, nivel,
  }
})()
