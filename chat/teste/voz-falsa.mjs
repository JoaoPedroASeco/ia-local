// Motor de voz de mentira para os testes: conversa pela IPC como o voz-processo.mjs, sem modelo nenhum.
// Ouvir: o volume do áudio escolhe a frase (um tom de amplitude 0,1 é a frase 0, de 0,2 a frase 1, ...);
// silêncio não tem fala. Demora 150 ms, para dar tempo de uma fala nova cortar a anterior.
// Falar: três pedaços de 0,1 s a 24 kHz; texto com FALHA devolve erro.

export const FRASES = [
  'I have been working as a developer for six years, what about you?',
  'um',
  'My name is Tiago and I have 30 years',
  'Please check this correcao lenta sentence about my years',
]

const cancelados = new Set()
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

process.on('message', async (m) => {
  if (m.tipo === 'cancelar') return cancelados.add(m.alvo)
  if (m.tipo === 'aquecer') return process.send({ id: m.id, ok: true, ms: 1 })
  if (m.tipo === 'ouvir') {
    await esperar(150)
    let soma = 0
    for (const v of m.amostras) soma += v * v
    const rms = Math.sqrt(soma / Math.max(1, m.amostras.length))
    if (rms < 0.02) return process.send({ id: m.id, ok: true, texto: '', semFala: true, ms: 150 })
    const frase = FRASES[Math.round((rms * Math.SQRT2) / 0.1) - 1] ?? FRASES[0]
    return process.send({ id: m.id, ok: true, texto: frase, ms: 150 })
  }
  if (m.tipo === 'falar') {
    if (m.texto.includes('FALHA')) return process.send({ id: m.id, ok: false, erro: 'voz de mentira falhou' })
    for (let i = 0; i < 3; i++) {
      if (cancelados.has(m.id)) break
      const pedaco = new Float32Array(2400)
      for (let j = 0; j < pedaco.length; j++) pedaco[j] = 0.3 * Math.sin((2 * Math.PI * 220 * j) / 24000)
      process.send({ id: m.id, pedaco, taxa: 24000 })
      await esperar(20)
    }
    const cancelado = cancelados.delete(m.id)
    return process.send({ id: m.id, ok: !cancelado, cancelado, ms: 60, taxa: 24000, segundos: 0.3 })
  }
  if (m.tipo === 'vad') return process.send({ id: m.id, ok: true, segundos: 1, ms: 1 })
  process.send({ id: m.id, ok: false, erro: `pedido desconhecido: ${m.tipo}` })
})
process.on('disconnect', () => process.exit(0))
process.send({ tipo: 'pronto' })
