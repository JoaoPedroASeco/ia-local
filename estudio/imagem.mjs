// Largura e altura de uma imagem lendo só o cabeçalho (PNG, JPEG, WebP), sem abrir a imagem inteira.
// Devolve { largura, altura } ou null se não reconhecer o formato.

import fs from 'node:fs'

export function tamanhoDoCabecalho(b) {
  if (!b || b.length < 24) return null
  // PNG: assinatura de 8 bytes, depois o bloco IHDR com largura e altura.
  if (b.readUInt32BE(0) === 0x89504e47 && b.toString('ascii', 12, 16) === 'IHDR') return { largura: b.readUInt32BE(16), altura: b.readUInt32BE(20) }
  // WebP: RIFF....WEBP e um bloco VP8 (com perdas), VP8L (sem perdas) ou VP8X (estendido).
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' && b.length >= 30) {
    const tipo = b.toString('ascii', 12, 16)
    if (tipo === 'VP8 ') return { largura: b.readUInt16LE(26) & 0x3fff, altura: b.readUInt16LE(28) & 0x3fff }
    if (tipo === 'VP8L') { const v = b.readUInt32LE(21); return { largura: (v & 0x3fff) + 1, altura: ((v >> 14) & 0x3fff) + 1 } }
    if (tipo === 'VP8X') return { largura: b.readUIntLE(24, 3) + 1, altura: b.readUIntLE(27, 3) + 1 }
    return null
  }
  // JPEG: percorre os marcadores até um SOF (início de quadro), que traz altura e largura.
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue }
      const m = b[i + 1]
      if (m === 0xff) { i++; continue }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue }
      const tam = b.readUInt16BE(i + 2)
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { largura: b.readUInt16BE(i + 7), altura: b.readUInt16BE(i + 5) }
      i += 2 + tam
    }
  }
  return null
}

/** Lê o começo do arquivo (o EXIF de foto de celular pode ocupar dezenas de KB antes do SOF). */
export function tamanhoDaImagem(arquivo, limite = 512 * 1024) {
  let fd
  try {
    fd = fs.openSync(arquivo, 'r')
    const b = Buffer.alloc(limite)
    const lidos = fs.readSync(fd, b, 0, limite, 0)
    return tamanhoDoCabecalho(b.subarray(0, lidos))
  } catch { return null } finally { if (fd !== undefined) fs.closeSync(fd) }
}
