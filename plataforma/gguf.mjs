// Lê só o cabeçalho de um arquivo GGUF (metadados e lista de tensores), sem carregar os pesos.
// Serve para o planejador saber, de qualquer modelo baixado, quanto pesa cada parte
// (especialistas, atenção, embeddings), quantas camadas guardam KV cache e se o arquivo traz
// cabeças MTP para decodificação especulativa.
//
// Formato: https://github.com/ggml-org/ggml/blob/master/docs/gguf.md (versões 2 e 3).

import fs from 'node:fs'

const TIPOS = { UINT8: 0, INT8: 1, UINT16: 2, INT16: 3, UINT32: 4, INT32: 5, FLOAT32: 6, BOOL: 7, STRING: 8, ARRAY: 9, UINT64: 10, INT64: 11, FLOAT64: 12 }
const TAMANHO = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 }

class Leitor {
  constructor(arquivo) {
    this.fd = fs.openSync(arquivo, 'r')
    this.tamanhoArquivo = fs.fstatSync(this.fd).size
    this.buf = Buffer.alloc(0)
    this.ini = 0 // posição no arquivo do primeiro byte de buf
    this.pos = 0 // posição atual no arquivo
  }
  garantir(n) {
    const fim = this.pos + n
    if (this.pos >= this.ini && fim <= this.ini + this.buf.length) return
    const tam = Math.max(n, 4 << 20)
    const novo = Buffer.alloc(Math.min(tam, this.tamanhoArquivo - this.pos))
    const lidos = fs.readSync(this.fd, novo, 0, novo.length, this.pos)
    if (lidos < n) throw new Error(`GGUF truncado na posição ${this.pos}`)
    this.buf = novo
    this.ini = this.pos
  }
  bytes(n) { this.garantir(n); const o = this.pos - this.ini; this.pos += n; return this.buf.subarray(o, o + n) }
  u8() { return this.bytes(1).readUInt8(0) }
  i8() { return this.bytes(1).readInt8(0) }
  u16() { return this.bytes(2).readUInt16LE(0) }
  i16() { return this.bytes(2).readInt16LE(0) }
  u32() { return this.bytes(4).readUInt32LE(0) }
  i32() { return this.bytes(4).readInt32LE(0) }
  f32() { return this.bytes(4).readFloatLE(0) }
  f64() { return this.bytes(8).readDoubleLE(0) }
  u64() { return Number(this.bytes(8).readBigUInt64LE(0)) }
  i64() { return Number(this.bytes(8).readBigInt64LE(0)) }
  texto() { const n = this.u64(); return this.bytes(n).toString('utf8') }
  pular(n) { this.pos += n }
  fechar() { fs.closeSync(this.fd) }
}

function lerValor(l, tipo, guardarListas) {
  switch (tipo) {
    case TIPOS.UINT8: return l.u8()
    case TIPOS.INT8: return l.i8()
    case TIPOS.UINT16: return l.u16()
    case TIPOS.INT16: return l.i16()
    case TIPOS.UINT32: return l.u32()
    case TIPOS.INT32: return l.i32()
    case TIPOS.FLOAT32: return l.f32()
    case TIPOS.BOOL: return l.u8() !== 0
    case TIPOS.STRING: return l.texto()
    case TIPOS.UINT64: return l.u64()
    case TIPOS.INT64: return l.i64()
    case TIPOS.FLOAT64: return l.f64()
    case TIPOS.ARRAY: {
      const tipoItem = l.u32()
      const n = l.u64()
      // Listas grandes (vocabulário do tokenizador) só são contadas, para o cabeçalho caber na memória.
      if (!guardarListas && n > 1024) {
        if (tipoItem === TIPOS.STRING) for (let i = 0; i < n; i++) { const k = l.u64(); l.pular(k) }
        else if (TAMANHO[tipoItem]) l.pular(TAMANHO[tipoItem] * n)
        else for (let i = 0; i < n; i++) lerValor(l, tipoItem, false)
        return { lista: true, tamanho: n }
      }
      const itens = []
      for (let i = 0; i < n; i++) itens.push(lerValor(l, tipoItem, guardarListas))
      return itens
    }
    default: throw new Error(`tipo GGUF desconhecido: ${tipo}`)
  }
}

export function lerGguf(arquivo, { guardarListas = false } = {}) {
  const l = new Leitor(arquivo)
  try {
    const magia = l.bytes(4).toString('latin1')
    if (magia !== 'GGUF') throw new Error(`${arquivo} não é GGUF (começa com ${JSON.stringify(magia)})`)
    const versao = l.u32()
    if (versao < 2) throw new Error(`GGUF versão ${versao} não suportada`)
    const nTensores = l.u64()
    const nChaves = l.u64()
    const kv = {}
    for (let i = 0; i < nChaves; i++) {
      const chave = l.texto()
      const tipo = l.u32()
      kv[chave] = lerValor(l, tipo, guardarListas)
    }
    const tensores = []
    for (let i = 0; i < nTensores; i++) {
      const nome = l.texto()
      const nDims = l.u32()
      const dims = []
      for (let d = 0; d < nDims; d++) dims.push(l.u64())
      const tipo = l.u32()
      const offset = l.u64()
      tensores.push({ nome, dims, tipo, offset })
    }
    const alinhamento = kv['general.alignment'] ?? 32
    const inicioDados = Math.ceil(l.pos / alinhamento) * alinhamento
    // O tamanho de cada tensor sai da distância até o próximo: não depende da tabela de tipos do ggml.
    const ordem = [...tensores].sort((a, b) => a.offset - b.offset)
    for (let i = 0; i < ordem.length; i++) {
      const fim = i + 1 < ordem.length ? ordem[i + 1].offset : l.tamanhoArquivo - inicioDados
      ordem[i].bytes = fim - ordem[i].offset
    }
    return { arquivo, versao, kv, tensores, inicioDados, tamanhoArquivo: l.tamanhoArquivo }
  } finally {
    l.fechar()
  }
}

// Classifica os tensores em grupos que importam para o planejamento de memória.
function grupo(nome) {
  if (/(^|\.)(nextn|mtp)(\.|_)/.test(nome) || /\.nextn\./.test(nome)) return 'mtp'
  if (/_exps(\.|$)/.test(nome)) return 'especialistas'
  if (/_shexp(\.|$)/.test(nome)) return 'compartilhado'
  if (/^token_embd/.test(nome)) return 'embeddings'
  if (/^output(\.|_)/.test(nome)) return 'saida'
  if (/attn|ssm|time_mix|linear/.test(nome)) return 'atencao'
  if (/ffn/.test(nome)) return 'ffn_denso'
  return 'outros'
}

// Resumo do modelo para o planejador. Os números de KV são por token, para o cache em f16;
// o planejador converte para q8_0/q4_0.
export function resumoModelo(g) {
  const arq = g.kv['general.architecture']
  const k = (nome) => g.kv[`${arq}.${nome}`]
  const camadas = k('block_count')
  const bytes = {}
  const especialistasPorCamada = new Array(camadas ?? 0).fill(0)
  const mtpCamadas = new Set()
  for (const t of g.tensores) {
    const gr = grupo(t.nome)
    bytes[gr] = (bytes[gr] ?? 0) + t.bytes
    const m = /^blk\.(\d+)\./.exec(t.nome)
    if (m && gr === 'especialistas') especialistasPorCamada[Number(m[1])] = (especialistasPorCamada[Number(m[1])] ?? 0) + t.bytes
    if (m && gr === 'mtp') mtpCamadas.add(Number(m[1]))
  }
  // Camadas com KV cache: as de atenção completa. Modelos híbridos (Qwen3.5/3.6, Qwen3-Next) alternam
  // atenção linear (sem KV que cresce com o contexto) e atenção completa a cada N camadas.
  const intervalo = k('full_attention_interval')
  const camadasComAtencao = new Set()
  // Só as camadas com K e V separados guardam KV cache; as de atenção linear trazem attn_qkv + ssm_*.
  for (const t of g.tensores) {
    const m = /^blk\.(\d+)\.attn_(k|v)\.weight$/.exec(t.nome)
    if (m) camadasComAtencao.add(Number(m[1]))
  }
  const cabecasKv = k('attention.head_count_kv')
  const cabecasKvPorCamada = Array.isArray(cabecasKv) ? cabecasKv : null
  const cabecas = k('attention.head_count')
  const embd = k('embedding_length')
  const dimK = k('attention.key_length') ?? (embd && cabecas ? embd / cabecas : undefined)
  const dimV = k('attention.value_length') ?? dimK
  let elementosKvPorToken = 0
  for (const c of camadasComAtencao) {
    const h = cabecasKvPorCamada ? cabecasKvPorCamada[c] : cabecasKv
    if (h) elementosKvPorToken += h * ((dimK ?? 0) + (dimV ?? 0))
  }
  const nEsp = k('expert_count') ?? 0
  const nEspUsados = k('expert_used_count') ?? 0
  const total = g.tamanhoArquivo - g.inicioDados
  const esp = bytes.especialistas ?? 0
  return {
    arquitetura: arq,
    nome: g.kv['general.name'] ?? null,
    tipoArquivo: g.kv['general.file_type'] ?? null,
    camadas,
    contextoMaximo: k('context_length') ?? null,
    embd,
    cabecas,
    cabecasKv: cabecasKvPorCamada ? `por camada (${Math.max(...cabecasKvPorCamada)} no máximo)` : cabecasKv,
    camadasComKv: camadasComAtencao.size,
    intervaloAtencaoCompleta: intervalo ?? null,
    elementosKvPorToken,
    especialistas: nEsp,
    especialistasUsados: nEspUsados,
    bytesTotal: total,
    bytesPorGrupo: bytes,
    bytesEspecialistasPorCamada: especialistasPorCamada,
    // Bytes lidos por token gerado (aproximação): tudo que não é especialista + a fração ativa dos especialistas.
    // Embeddings de entrada são consultados por linha, então ficam de fora.
    bytesAtivosPorToken: total - esp - (bytes.embeddings ?? 0) - (bytes.mtp ?? 0) + (nEsp ? esp * (nEspUsados / nEsp) : 0),
    mtp: mtpCamadas.size > 0 || (bytes.mtp ?? 0) > 0,
    mtpCamadas: [...mtpCamadas].sort((a, b) => a - b),
    chavesMtp: Object.keys(g.kv).filter((c) => /nextn|mtp/i.test(c)),
  }
}

// Uso direto: node gguf.mjs <arquivo.gguf> [--tensores]
if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('gguf.mjs')) {
  const arquivo = process.argv[2]
  if (!arquivo) { console.error('uso: node gguf.mjs <arquivo.gguf> [--tensores] [--chaves]'); process.exit(2) }
  const g = lerGguf(arquivo)
  const r = resumoModelo(g)
  const gib = (b) => (b / 2 ** 30).toFixed(2) + ' GiB'
  console.log(JSON.stringify({ ...r, bytesEspecialistasPorCamada: undefined, bytesPorGrupo: Object.fromEntries(Object.entries(r.bytesPorGrupo).map(([a, b]) => [a, gib(b)])), bytesTotal: gib(r.bytesTotal), bytesAtivosPorToken: gib(r.bytesAtivosPorToken) }, null, 2))
  if (process.argv.includes('--chaves')) for (const [c, v] of Object.entries(g.kv)) console.log(c, '=', typeof v === 'object' ? JSON.stringify(v).slice(0, 120) : v)
  if (process.argv.includes('--tensores')) for (const t of g.tensores.slice(0, 80)) console.log(t.nome, t.dims.join('x'), t.tipo, t.bytes)
}
