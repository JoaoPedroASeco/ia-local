// Testes do ciclo de melhoria sem rede de fora e sem placa: a escolha dos arquivos, o download conferido
// pelo sha256 (contra um servidor local) e as condições para medir. node --test teste/
import test from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { baixar, escolherArquivos, impedimento } from '../ciclo.mjs'
import { deveRodarCiclo } from '../servico.mjs'

test('escolhe o zip do Windows com CUDA 13 e o das bibliotecas, e ignora os outros', () => {
  const nomes = ['llama-b13368-bin-win-cuda-12.4-x64.zip', 'llama-b13368-bin-win-cuda-13.5-x64.zip', 'llama-b13368-bin-win-cpu-x64.zip', 'llama-b13368-bin-ubuntu-x64.zip',
    'cudart-llama-bin-win-cuda-13.5-x64.zip', 'cudart-llama-bin-win-cuda-12.4-x64.zip', 'llama-b13368-bin-win-vulkan-x64.zip']
  const { programa, cuda } = escolherArquivos(nomes.map((name) => ({ name })))
  assert.equal(programa.name, 'llama-b13368-bin-win-cuda-13.5-x64.zip')
  assert.equal(cuda.name, 'cudart-llama-bin-win-cuda-13.5-x64.zip')
  assert.equal(escolherArquivos([{ name: 'llama-b1-bin-win-cpu-x64.zip' }]).programa, null)
})

test('download: só do endereço oficial, só com sha256, e o arquivo errado é apagado', async () => {
  const dados = crypto.randomBytes(300_000)
  const certo = crypto.createHash('sha256').update(dados).digest('hex')
  let pedidos = 0
  const srv = http.createServer((req, res) => { pedidos += 1; res.writeHead(200, { 'content-length': dados.length }); res.end(dados) })
  await new Promise((r) => srv.listen(0, '127.0.0.1', r))
  const origem = `http://127.0.0.1:${srv.address().port}/`
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-teste-'))
  const asset = (extra) => ({ name: 'arquivo.zip', size: dados.length, browser_download_url: `${origem}arquivo.zip`, digest: `sha256:${certo}`, ...extra })
  const quieto = { log: () => {}, origem }
  try {
    await assert.rejects(baixar(asset({ digest: null }), pasta, quieto), /sha256/)
    await assert.rejects(baixar(asset({ browser_download_url: 'http://outro.example/arquivo.zip' }), pasta, quieto), /fora do repositório oficial/)
    await assert.rejects(baixar(asset(), pasta, { log: () => {} }), /fora do repositório oficial/, 'sem a origem de teste, só vale o GitHub')
    assert.equal(pedidos, 0, 'nada pode ser baixado antes das conferências')
    await assert.rejects(baixar(asset({ digest: `sha256:${'0'.repeat(64)}` }), pasta, quieto), /sha256 diferente/)
    assert.deepEqual(fs.readdirSync(pasta), [], 'o arquivo com sha256 errado não pode ficar no disco')
    const arq = await baixar(asset(), pasta, quieto)
    assert.ok(fs.readFileSync(arq).equals(dados))
    const antes = pedidos
    assert.equal(await baixar(asset(), pasta, quieto), arq)
    assert.equal(pedidos, antes, 'arquivo igual já no disco não é baixado de novo')
    const outra = fs.mkdtempSync(path.join(os.tmpdir(), 'ciclo-teste-'))
    assert.equal(await baixar(asset(), outra, { ...quieto, outrasPastas: [pasta] }), arq, 'reaproveita o zip igual de outra pasta')
    assert.equal(pedidos, antes)
  } finally { srv.closeAllConnections?.(); srv.close() }
})

test('condições para medir: fora do horário espera; --agora só respeita o jogo', async () => {
  const h = new Date().getHours()
  const cfg = { jogos: { processos: [], pastas: [] }, porta: 9, ollama: { url: 'http://127.0.0.1:9' }, ciclo: { janela: [(h + 2) % 24, (h + 3) % 24] } }
  assert.match(await impedimento(cfg), /fora do horário/)
  assert.equal(await impedimento(cfg, { agoraMesmo: true }), null)
  assert.equal(await impedimento({ ...cfg, ciclo: { janela: [h, (h + 1) % 24] } }), null, 'na janela, com o serviço e o Ollama fora do ar, pode medir')
})

test('ciclo diário do serviço: só ligado, na hora certa e uma vez por dia', () => {
  const as3 = new Date(2026, 11, 18, 3, 10)
  const dia = as3.toISOString().slice(0, 10)
  assert.equal(deveRodarCiclo({ automatico: false, hora: 3 }, as3, null), false)
  assert.equal(deveRodarCiclo(undefined, as3, null), false)
  assert.equal(deveRodarCiclo({ automatico: true, hora: 3 }, as3, null), true)
  assert.equal(deveRodarCiclo({ automatico: true, hora: 3 }, as3, dia), false)
  assert.equal(deveRodarCiclo({ automatico: true, hora: 4 }, as3, null), false)
})
