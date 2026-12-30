// Receitas: cada uma monta um grafo sem pontas soltas, com os valores pedidos e só com modelos do catálogo.
//   node --test teste/
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { AQUI } from '../config.mjs'
import { CATALOGO, RECEITAS, dimensoes, montar } from '../receitas.mjs'

const EXEMPLO = { prompt: 'um gato laranja numa janela, luz da manhã', negativo: 'borrado', imagem: 'entrada.png', video: 'entrada.mp4', letra: '[Instrumental]', proporcao: '16:9', qualidade: 'normal', resolucao: '480p', duracao: 3, semente: 1234 }
const ehLigacao = (v) => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && Number.isInteger(v[1])

/** Nomes de arquivo de modelo que aparecem no grafo (qualquer valor terminado em .safetensors). */
function modelosNoGrafo(g) {
  const nomes = []
  for (const n of Object.values(g)) for (const v of Object.values(n.inputs)) if (typeof v === 'string' && v.endsWith('.safetensors')) nomes.push(v)
  return nomes
}

for (const r of RECEITAS) {
  test(`receita ${r.id}: grafo consistente`, () => {
    const { grafo, parametros } = montar(r.id, EXEMPLO, 't1')
    assert.equal(parametros.semente, 1234)
    for (const [id, n] of Object.entries(grafo)) {
      assert.ok(n.class_type, `nó ${id} sem classe`)
      for (const [campo, v] of Object.entries(n.inputs)) {
        if (ehLigacao(v)) assert.ok(grafo[v[0]], `nó ${id}.${campo} aponta para ${v[0]}, que não existe`)
      }
    }
    for (const no of r.salvar) assert.equal(grafo[no].inputs.filename_prefix, `t1/${r.id}`)
    // Todo modelo que o grafo carrega está declarado na receita (é o que o baixar.mjs baixa).
    const declarados = new Set(r.modelos.map((m) => m.split('/').pop()))
    for (const nome of modelosNoGrafo(grafo)) assert.ok(declarados.has(nome), `o grafo usa ${nome}, que a receita não declara`)
    for (const m of r.modelos) {
      assert.ok(CATALOGO.arquivos[m], `modelos.json não tem ${m}`)
      assert.match(CATALOGO.arquivos[m].sha256, /^[0-9a-f]{64}$/)
      assert.match(CATALOGO.arquivos[m].url, /^https:\/\/huggingface\.co\//)
    }
    // O pedido chegou ao grafo.
    const tudo = JSON.stringify(grafo)
    if (r.campos.includes('prompt')) assert.ok(tudo.includes('gato laranja'), 'o prompt não entrou no grafo')
    if (r.campos.some((c) => c.startsWith('imagem')) && r.id !== 'wan22-5b') assert.ok(tudo.includes('entrada.png'))
    if (r.campos.includes('video')) assert.ok(tudo.includes('entrada.mp4'))
    assert.ok(fs.existsSync(path.join(AQUI, 'fluxos', `${r.fluxo}.json`)))
  })
}

test('semente sorteada quando não vem', () => {
  const a = montar('z-turbo', { prompt: 'x' }, 't').parametros.semente
  const b = montar('z-turbo', { prompt: 'x', semente: '' }, 't').parametros.semente
  assert.ok(Number.isInteger(a) && Number.isInteger(b) && a !== b)
})

test('falta de campo obrigatório dá erro 400', () => {
  assert.throws(() => montar('z-turbo', {}, 't'), (e) => e.status === 400)
  assert.throws(() => montar('qwen21-editar', { prompt: 'x' }, 't'), (e) => e.status === 400)
  assert.throws(() => montar('nao-existe', { prompt: 'x' }, 't'), (e) => e.status === 400)
})

test('dimensões: múltiplos certos e proporção respeitada', () => {
  assert.deepEqual(dimensoes('1:1', 1), { largura: 1024, altura: 1024 })
  const w = dimensoes('16:9', 1)
  assert.equal(w.largura % 16, 0); assert.equal(w.altura % 16, 0)
  assert.ok(Math.abs(w.largura / w.altura - 16 / 9) < 0.05)
  const v = dimensoes('9:16', 0.38)
  assert.ok(v.altura > v.largura)
})

test('wan 5B com imagem inicial liga o nó de entrada; vídeo tem 4n+1 quadros', () => {
  const { grafo } = montar('wan22-5b', { ...EXEMPLO, duracao: 5 }, 't')
  assert.deepEqual(grafo['55'].inputs.start_image, ['entrada', 0])
  assert.equal((grafo['55'].inputs.length - 1) % 4, 0)
  assert.equal(grafo['55'].inputs.length, 121)
  const semImagem = montar('wan22-5b', { ...EXEMPLO, imagem: undefined }, 't').grafo
  assert.equal(semImagem.entrada, undefined)
})

test('edição do Qwen sem segunda imagem não deixa a entrada 2', () => {
  const { grafo } = montar('qwen21-editar', EXEMPLO, 't')
  assert.equal(grafo['475'], undefined)
  assert.equal(grafo['459:474'].inputs['images.image_2'], undefined)
  const com2 = montar('qwen21-editar', { ...EXEMPLO, imagem2: 'ref.png' }, 't').grafo
  assert.equal(com2['475'].inputs.image, 'ref.png')
})

test('tamanho da imagem pelo cabeçalho (PNG, JPEG com EXIF na frente, WebP)', async () => {
  const { tamanhoDoCabecalho } = await import('../imagem.mjs')
  const png = Buffer.alloc(33); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(0x0d0a1a0a, 4); png.write('IHDR', 12, 'ascii'); png.writeUInt32BE(3213, 16); png.writeUInt32BE(5712, 20)
  assert.deepEqual(tamanhoDoCabecalho(png), { largura: 3213, altura: 5712 })
  // JPEG: SOI, um APP1 (EXIF) de 2000 bytes, uma tabela DHT (C4, que não é SOF) e o SOF2 progressivo.
  const app1 = Buffer.alloc(2002); app1[0] = 0xff; app1[1] = 0xe1; app1.writeUInt16BE(2000, 2)
  const dht = Buffer.from([0xff, 0xc4, 0x00, 0x04, 0x00, 0x00])
  const sof = Buffer.from([0xff, 0xc2, 0x00, 0x11, 0x08, 0x03, 0x00, 0x04, 0x00, 0x03, 0x01, 0x22, 0x00])
  assert.deepEqual(tamanhoDoCabecalho(Buffer.concat([Buffer.from([0xff, 0xd8]), app1, dht, sof, Buffer.alloc(16)])), { largura: 1024, altura: 768 })
  const webp = Buffer.alloc(30); webp.write('RIFF', 0, 'ascii'); webp.write('WEBP', 8, 'ascii'); webp.write('VP8X', 12, 'ascii'); webp.writeUIntLE(1919, 24, 3); webp.writeUIntLE(1079, 27, 3)
  assert.deepEqual(tamanhoDoCabecalho(webp), { largura: 1920, altura: 1080 })
  assert.equal(tamanhoDoCabecalho(Buffer.from('não é imagem, só um texto qualquer aqui')), null)
})

test('edição do Qwen Image 2.1: foto acima de ~2 MP é reduzida; menor fica no seu tamanho', () => {
  const dir = fs.mkdtempSync(path.join(AQUI, 'teste', 'tmp-imagem-'))
  try {
    const png = (l, a) => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.write('IHDR', 12, 'ascii'); b.writeUInt32BE(l, 16); b.writeUInt32BE(a, 20); return b }
    const grande = path.join(dir, 'celular.png'); fs.writeFileSync(grande, png(3213, 5712))
    const pequena = path.join(dir, 'pequena.png'); fs.writeFileSync(pequena, png(1024, 1536))
    const res = (id, p) => montar(id, { prompt: 'trocar o fundo', semente: 1, ...p }, 't').grafo['459:474'].inputs.resolution
    assert.equal(res('qwen21-editar', { imagem: grande }), 1440, '18 MP vira ~2 MP')
    assert.equal(res('qwen21-editar', { imagem: pequena }), 0, '1,5 MP fica como está')
    assert.equal(res('qwen21-editar', { imagem: pequena, imagem2: grande }), 1440, 'a referência grande também conta')
    assert.equal(res('qwen21-turbo-editar', { imagem: grande }), 1440)
    assert.equal(res('qwen21-editar', { imagem: path.join(dir, 'nao-existe.png') }), 1440, 'sem ler o arquivo, fica no limite')
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
