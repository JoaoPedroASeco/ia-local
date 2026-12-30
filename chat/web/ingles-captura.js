// Captura do microfone para o bate-papo de inglês (AudioWorklet): junta o áudio em mono, passa para 16 kHz
// e manda à página blocos de 20 ms (320 amostras). A média dentro de cada passo serve de filtro simples
// contra serrilhado; para voz, que quase não tem energia acima de 8 kHz, é o bastante.
class CapturaIngles extends AudioWorkletProcessor {
  constructor() {
    super()
    this.passo = sampleRate / 16000
    this.pos = 0
    this.soma = 0
    this.conta = 0
    this.bloco = new Float32Array(320)
    this.n = 0
  }

  process(entradas) {
    const canais = entradas[0]
    if (!canais || !canais.length) return true
    const tamanho = canais[0].length
    for (let i = 0; i < tamanho; i++) {
      let v = 0
      for (let c = 0; c < canais.length; c++) v += canais[c][i]
      this.soma += v / canais.length
      this.conta++
      this.pos += 1
      if (this.pos >= this.passo) {
        this.pos -= this.passo
        this.bloco[this.n++] = this.soma / this.conta
        this.soma = 0
        this.conta = 0
        if (this.n === this.bloco.length) {
          this.port.postMessage(this.bloco, [this.bloco.buffer])
          this.bloco = new Float32Array(320)
          this.n = 0
        }
      }
    }
    return true
  }
}

registerProcessor('captura-ingles', CapturaIngles)
