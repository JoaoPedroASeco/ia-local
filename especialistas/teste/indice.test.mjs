// Índice de ponta a ponta, sempre em pastas e banco temporários: nunca o índice de verdade.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { abrirIndice, Recusa, sanearNome, LIMITE_DE_ENVIO } from '../indice.mjs'
import { LIMITE_TEXTO, SEM_LEITOR_DE_PDF } from '../extrair.mjs'

const criados = []
test.after(() => { for (const { raiz, indice } of criados) { try { indice.fechar() } catch { /* já fechado */ } fs.rmSync(raiz, { recursive: true, force: true }) } })

/** Um ambiente descartável: pasta de fontes, estado (banco e docs) e nenhum leitor de PDF. */
function ambiente(id = 'teste') {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'especialistas-teste-'))
  const fonte = path.join(raiz, 'fonte')
  fs.mkdirSync(fonte)
  const indice = abrirIndice(path.join(raiz, 'estado', 'indice.db'), { pastaLib: path.join(raiz, 'sem-leitor') })
  const perfil = { id, nome: 'Teste', descricao: '', instrucao: '', documentos: true, pastas: [{ pasta: fonte, padroes: ['**/*'] }] }
  const a = { raiz, fonte, indice, perfil, docs: indice.pastaDeDocumentos(id) }
  criados.push(a)
  return a
}
const escrever = (pasta, nome, conteudo) => {
  const arquivo = path.join(pasta, nome)
  fs.mkdirSync(path.dirname(arquivo), { recursive: true })
  fs.writeFileSync(arquivo, conteudo)
  return arquivo
}
const frase = (i) => `Frase de enchimento número ${i}, que não diz nada de especial sobre assunto nenhum.`
const enchimento = (n, de = 0) => Array.from({ length: n }, (_, i) => frase(de + i)).join(' ')
const nomes = (trechos) => trechos.map((t) => t.nome)

test('indexação incremental: só o que mudou é refeito, e o que sumiu do disco sai do índice', async () => {
  const { fonte, indice, perfil } = ambiente()
  const a = escrever(fonte, 'a.md', '# Alfa\n\nO tucano mora aqui.')
  escrever(fonte, 'sub/b.txt', 'A capivara mora aqui.')

  let r = await indice.indexar(perfil)
  assert.deepEqual([r.novos, r.alterados, r.removidos, r.inalterados, r.arquivos, r.pedacos], [2, 0, 0, 0, 2, 2])
  assert.deepEqual(nomes(indice.consultar('teste', 'tucano')), ['fonte/a.md'])
  assert.deepEqual(nomes(indice.consultar('teste', 'capivara')), ['fonte/sub/b.txt'])

  r = await indice.indexar(perfil)
  assert.deepEqual([r.novos, r.alterados, r.removidos, r.inalterados], [0, 0, 0, 2], 'segunda vez: nada muda')

  // Mesmo conteúdo com outra data: o hash diz que não mudou.
  const depois = new Date(Date.now() + 60_000)
  fs.utimesSync(a, depois, depois)
  r = await indice.indexar(perfil)
  assert.deepEqual([r.alterados, r.inalterados], [0, 2], 'data nova com o mesmo conteúdo não reindexa')

  fs.writeFileSync(a, '# Alfa\n\nO tucano foi embora; agora mora aqui a jaguatirica.')
  r = await indice.indexar(perfil)
  assert.deepEqual([r.novos, r.alterados, r.removidos, r.inalterados], [0, 1, 0, 1])
  assert.deepEqual(nomes(indice.consultar('teste', 'jaguatirica')), ['fonte/a.md'])
  assert.equal(indice.consultar('teste', 'jaguatirica')[0].texto.includes('foi embora'), true)

  fs.rmSync(a)
  r = await indice.indexar(perfil)
  assert.deepEqual([r.novos, r.alterados, r.removidos, r.inalterados, r.arquivos], [0, 0, 1, 1, 1])
  assert.deepEqual(indice.consultar('teste', 'tucano jaguatirica'), [], 'o que saiu do disco não é mais achado')
  assert.deepEqual(nomes(indice.consultar('teste', 'capivara')), ['fonte/sub/b.txt'])
})

test('cada tipo de arquivo entra no índice com o seu texto', async () => {
  const { fonte, indice, perfil } = ambiente()
  const codigo = ['js', 'mjs', 'ts', 'tsx', 'json', 'ps1', 'sh', 'py', 'yml', 'yaml', 'toml', 'ini', 'css', 'sql']
  escrever(fonte, 'nota.md', '# Nota\n\nmarcadorMd no corpo.')
  escrever(fonte, 'nota.txt', 'marcadorTxt num texto puro.')
  escrever(fonte, 'pagina.html', '<html><head><title>Página</title><script>var marcadorScript = 1</script></head><body><h1>Título da página</h1><p>marcadorHtml com or&ccedil;amento.</p></body></html>')
  escrever(fonte, 'antiga.htm', '<p>marcadorPaginaAntiga aqui</p>')
  for (const ext of codigo) escrever(fonte, `fonte.${ext}`, `linha de codigo com marcador${ext}unico\n`)
  // PowerShell 5.1 grava em UTF-16; arquivo antigo do Windows vem em ANSI.
  escrever(fonte, 'utf16.ps1', Buffer.from('\ufeff# função marcadorDezesseis', 'utf16le'))
  escrever(fonte, 'ansi.txt', Buffer.from([...Buffer.from('marcadorAnsi '), 0x61, 0xe7, 0xe3, 0x6f]))

  const r = await indice.indexar(perfil)
  assert.equal(r.novos, 4 + codigo.length + 2)
  assert.deepEqual(r.ignorados, [])
  for (const [palavra, arquivo] of [['marcadorMd', 'nota.md'], ['marcadorTxt', 'nota.txt'], ['marcadorHtml', 'pagina.html'], ['marcadorPaginaAntiga', 'antiga.htm'],
    ['marcadorDezesseis', 'utf16.ps1'], ['marcadorAnsi', 'ansi.txt'], ...codigo.map((e) => [`marcador${e}unico`, `fonte.${e}`])]) {
    assert.deepEqual(nomes(indice.consultar('teste', palavra)), [`fonte/${arquivo}`], palavra)
  }
  assert.deepEqual(indice.consultar('teste', 'marcadorScript'), [], 'script de página não é documento')
  const html = indice.consultar('teste', 'orcamento')[0]
  assert.equal(html.nome, 'fonte/pagina.html')
  assert.equal(html.secao, 'Título da página')
  assert.ok(!/[<>]/.test(html.texto) && html.texto.includes('orçamento'))
  assert.ok(indice.consultar('teste', 'função')[0].texto.includes('função'), 'UTF-16 lido certo')
  assert.ok(indice.consultar('teste', 'marcadorAnsi')[0].texto.includes('ação'), 'ANSI lido certo')
})

test('o que fica de fora: node_modules, .git, binário, tipo não suportado, arquivo grande e PDF sem leitor', async () => {
  const { fonte, docs, indice, perfil } = ambiente()
  escrever(fonte, 'bom.md', 'marcadorBom')
  escrever(fonte, 'node_modules/pacote/README.md', 'marcadorNodeModules')
  escrever(fonte, '.git/descricao.md', 'marcadorGit')
  escrever(fonte, 'sub/node_modules/x.md', 'marcadorNodeModules')
  escrever(fonte, 'binario.md', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00, 0x00, 0x0d]))
  escrever(fonte, 'vazio.txt', '  \n ')
  escrever(fonte, 'grande.txt', Buffer.alloc(LIMITE_TEXTO + 1, 'a'))
  escrever(fonte, 'foto.png', 'marcadorPng')
  escrever(fonte, 'manual.pdf', '%PDF-1.4 marcadorPdf')
  escrever(docs, 'planilha.xlsx', 'marcadorXlsx')
  escrever(docs, 'desktop.ini', '[.ShellClassInfo]')

  const r = await indice.indexar(perfil)
  assert.equal(r.arquivos, 1)
  assert.deepEqual(nomes(indice.consultar('teste', 'marcadorBom')), ['fonte/bom.md'])
  for (const p of ['marcadorNodeModules', 'marcadorGit', 'marcadorPng', 'marcadorPdf', 'marcadorXlsx']) assert.deepEqual(indice.consultar('teste', p), [], p)
  const motivos = Object.fromEntries(r.ignorados.map((i) => [i.arquivo, i.motivo]))
  assert.deepEqual(motivos, {
    'planilha.xlsx': 'tipo de arquivo não suportado',
    'fonte/binario.md': 'arquivo binário',
    'fonte/grande.txt': 'acima de 5 MB',
    'fonte/manual.pdf': SEM_LEITOR_DE_PDF,
    'fonte/vazio.txt': 'arquivo vazio',
  })
  assert.deepEqual(indice.situacao('teste').ignorados, r.ignorados, 'a situação lembra o que ficou de fora')
  assert.equal(indice.situacao('teste').leitorDePdf, false)
})

test('junção e atalho de pasta não são seguidos, nem para indexar nem para apagar', async () => {
  const { raiz, fonte, docs, indice, perfil } = ambiente()
  const fora = path.join(raiz, 'fora')
  escrever(fora, 'segredo.md', 'marcadorDeFora não devia entrar no índice')
  escrever(fonte, 'dentro.md', 'marcadorDeDentro')
  fs.mkdirSync(docs, { recursive: true })
  // Junção do Windows (não pede administrador); em outros sistemas, link simbólico de pasta.
  fs.symlinkSync(fora, path.join(fonte, 'atalho'), 'junction')
  fs.symlinkSync(fora, path.join(docs, 'atalho'), 'junction')
  const r = await indice.indexar(perfil)
  assert.equal(r.arquivos, 1)
  assert.deepEqual(indice.consultar('teste', 'marcadorDeFora'), [])
  assert.deepEqual(nomes(indice.consultar('teste', 'marcadorDeDentro')), ['fonte/dentro.md'])
  // Pedir para apagar pelo caminho da junção não alcança o arquivo de fora.
  const tentativa = await indice.removerArquivo('teste', 'atalho/segredo.md').catch((e) => e)
  assert.ok(tentativa === false || tentativa instanceof Recusa, String(tentativa))
  assert.ok(fs.existsSync(path.join(fora, 'segredo.md')), 'o arquivo de fora continua lá')
})

test('acentos e começo de palavra: "orcamento" acha "orçamento", e o contrário', async () => {
  const { fonte, indice, perfil } = ambiente()
  escrever(fonte, 'com.md', 'O orçamento do mês e as medições da placa.')
  escrever(fonte, 'sem.md', 'Planilha de orcamento antiga, sem acento. Tambem tem uma medicao.')
  await indice.indexar(perfil)
  for (const consulta of ['orcamento', 'orçamento', 'ORÇAMENTO', 'orcam', 'Orçam', 'orçamentos']) {
    assert.deepEqual(nomes(indice.consultar('teste', consulta)).sort(), ['fonte/com.md', 'fonte/sem.md'], consulta)
  }
  assert.deepEqual(nomes(indice.consultar('teste', 'medição')).sort(), ['fonte/com.md', 'fonte/sem.md'], 'singular acha o plural em -ões')
  assert.deepEqual(nomes(indice.consultar('teste', 'medições')).sort(), ['fonte/com.md', 'fonte/sem.md'], 'plural em -ões acha o singular')
  assert.deepEqual(nomes(indice.consultar('teste', 'medições', { plural: false })), ['fonte/com.md'], 'sem o ajuste de plural, só o começo de palavra')
  assert.deepEqual(indice.consultar('teste', 'cament'), [], 'meio de palavra não casa')
})

test('consulta com caracteres especiais do FTS não dá erro', async () => {
  const { fonte, indice, perfil } = ambiente()
  escrever(fonte, 'a.md', 'O servidor usa a porta 8080 e a opção --n-cpu-moe. C:\\pasta\\arquivo.txt e "aspas".')
  await indice.indexar(perfil)
  const estranhas = ['"', '""', '"porta', 'porta"', '*', 'porta*', '*porta', 'porta:8080', 'texto:porta', 'secao : x', '(porta', 'porta)', '((', '^porta', 'porta AND', 'AND',
    'OR', 'NOT porta', 'NEAR(porta servidor, 5)', 'porta + servidor', 'porta - servidor', '-porta', '{porta}', '[porta]', "it's", 'a\\b', 'C:\\pasta\\arquivo.txt',
    '--n-cpu-moe', '%', '%%', ';--', "'; DROP TABLE pedacos; --", '\u0000porta', 'porta\nservidor', '   ', '', '😀', 'ção', 'x'.repeat(5000), '" OR "', '"porta" OR *']
  for (const consulta of estranhas) {
    const r = indice.consultar('teste', consulta)
    assert.ok(Array.isArray(r), JSON.stringify(consulta))
  }
  for (const consulta of ['"porta', 'porta:8080', 'NEAR(porta servidor, 5)', '--n-cpu-moe', 'C:\\pasta\\arquivo.txt', "'; DROP TABLE porta; --", 'porta\nservidor']) {
    assert.equal(indice.consultar('teste', consulta).length, 1, `devia achar o documento: ${JSON.stringify(consulta)}`)
  }
  assert.deepEqual(indice.consultar('teste', 'porta', { k: 'abc' }).length, 1)
  assert.deepEqual(indice.consultar('teste', undefined), [])
  assert.deepEqual(indice.consultar('perfil invalido!', 'porta'), [])
  assert.deepEqual(indice.consultar('inexistente', 'porta'), [])
  assert.equal(indice.situacao('teste').pedacos, 1, 'a tabela continua lá')
})

test('ordenação: a palavra no título da seção pesa mais que no corpo', async () => {
  const { fonte, indice, perfil } = ambiente()
  // "corpo" cita a palavra duas vezes no texto; "titulo" só a tem no título da seção.
  escrever(fonte, 'corpo.md', `# Assuntos gerais\n\n${enchimento(3)} A calibragem importa. ${enchimento(3, 10)} Outra calibragem aqui.`)
  escrever(fonte, 'titulo.md', `# Calibragem\n\n${enchimento(7, 20)}`)
  // O BM25 só dá ponto a palavra que está em menos da metade dos pedaços: mais três documentos sem ela.
  for (let i = 0; i < 3; i++) escrever(fonte, `resto${i}.md`, `# Outro assunto ${i}\n\n${enchimento(7, 40 + i * 10)}`)
  await indice.indexar(perfil)
  assert.deepEqual(nomes(indice.consultar('teste', 'calibragem')), ['fonte/titulo.md', 'fonte/corpo.md'])
  assert.deepEqual(nomes(indice.consultar('teste', 'calibragem', { pesos: { secao: 0, texto: 1, nome: 0 } })), ['fonte/corpo.md', 'fonte/titulo.md'],
    'sem o peso do título, ganha quem repete a palavra no corpo')
  const [primeiro, segundo] = indice.consultar('teste', 'calibragem')
  assert.ok(primeiro.pontos > segundo.pontos && segundo.pontos > 0)
})

test('ordenação: quem casa mais palavras da consulta vem antes', async () => {
  const { fonte, indice, perfil } = ambiente()
  escrever(fonte, 'um.md', `${enchimento(4)} Aqui só aparece reiniciar.`)
  escrever(fonte, 'tres.md', `${enchimento(4, 10)} Para reiniciar o serviço do chat use o comando.`)
  escrever(fonte, 'nenhum.md', enchimento(5, 20))
  await indice.indexar(perfil)
  assert.deepEqual(nomes(indice.consultar('teste', 'reiniciar serviço chat')), ['fonte/tres.md', 'fonte/um.md'])
})

test('pedaços vizinhos do mesmo arquivo voltam colados num trecho só, sem repetir a sobreposição', async () => {
  const { fonte, indice, perfil } = ambiente()
  // Um parágrafo comprido sobre "ornitorrinco" que ocupa dois pedaços, no meio de enchimento.
  const meio = Array.from({ length: 22 }, (_, i) => `O ornitorrinco ${i} nada no rio e bota ovos, coisa rara entre os mamíferos.`).join(' ')
  escrever(fonte, 'longo.md', `# Bichos\n\n${enchimento(20)}\n\n${meio}\n\n${enchimento(20, 100)}`)
  escrever(fonte, 'outro.md', 'Um ornitorrinco de passagem.')
  const r = await indice.indexar(perfil)
  assert.ok(r.pedacos >= 6)

  const trechos = indice.consultar('teste', 'ornitorrinco')
  const doLongo = trechos.filter((t) => t.nome === 'fonte/longo.md')
  assert.equal(doLongo.length, 1, 'os pedaços vizinhos viraram um trecho')
  assert.equal(trechos.length, 2)
  const colado = doLongo[0].texto
  assert.ok(colado.length > 1400, `trecho colado com ${colado.length} caracteres`)
  for (let i = 0; i < 22; i++) assert.equal(colado.split(`O ornitorrinco ${i} nada`).length - 1, 1, `a frase ${i} aparece uma vez só`)
  assert.ok(fs.readFileSync(path.join(fonte, 'longo.md'), 'utf8').includes(colado), 'o trecho colado é um pedaço contínuo do arquivo')
  assert.ok(path.isAbsolute(doLongo[0].arquivo) && fs.existsSync(doLongo[0].arquivo))
})

test('k limita a quantidade de trechos', async () => {
  const { fonte, indice, perfil } = ambiente()
  for (let i = 0; i < 12; i++) escrever(fonte, `doc${i}.md`, `Documento ${i} sobre papagaio. ${enchimento(2, i)}`)
  await indice.indexar(perfil)
  assert.equal(indice.consultar('teste', 'papagaio').length, 6, 'padrão: 6')
  assert.equal(indice.consultar('teste', 'papagaio', { k: 3 }).length, 3)
  assert.equal(indice.consultar('teste', 'papagaio', { k: 10 }).length, 10)
  const pontos = indice.consultar('teste', 'papagaio', { k: 10 }).map((t) => t.pontos)
  assert.deepEqual(pontos, [...pontos].sort((a, b) => b - a), 'do melhor para o pior')
})

test('situação: contagens, data e lista de arquivos', async () => {
  const { fonte, docs, indice, perfil } = ambiente()
  let s = indice.situacao('teste')
  assert.deepEqual([s.arquivos, s.pedacos, s.indexado, s.lista.length], [0, 0, null, 0])
  escrever(fonte, 'a.md', `# A\n\n${enchimento(30)}`)
  escrever(docs, 'meu.txt', 'documento solto pelo dono')
  const antes = Date.now()
  await indice.indexar(perfil)
  s = indice.situacao('teste')
  assert.equal(s.arquivos, 2)
  assert.equal(s.pedacos, s.lista.reduce((n, a) => n + a.pedacos, 0))
  assert.ok(Date.parse(s.indexado) >= antes - 1000)
  assert.equal(s.pastaDeDocumentos, docs)
  assert.deepEqual(s.lista.map((a) => [a.nome, a.origem, a.pedacos > 0, a.tamanho > 0]), [['meu.txt', 'docs', true, true], ['fonte/a.md', 'pasta', true, true]])
  assert.throws(() => indice.situacao('../x'), Recusa)
})

test('perfis não se misturam, e perfil sem documentos fica vazio', async () => {
  const { raiz, fonte, indice, perfil } = ambiente('codigo')
  const outra = path.join(raiz, 'outra')
  escrever(fonte, 'a.md', 'A palavra compressor no perfil de código.')
  escrever(outra, 'b.md', 'A palavra compressor no perfil de música.')
  const musica = { id: 'musica', documentos: true, pastas: [{ pasta: outra, padroes: ['*.md'] }] }
  await indice.indexar(perfil)
  await indice.indexar(musica)
  assert.deepEqual(nomes(indice.consultar('codigo', 'compressor')), ['fonte/a.md'])
  assert.deepEqual(nomes(indice.consultar('musica', 'compressor')), ['outra/b.md'])

  const geral = await indice.indexar({ id: 'geral', documentos: false, pastas: [{ pasta: fonte, padroes: ['**/*'] }] })
  assert.deepEqual([geral.arquivos, geral.pedacos, geral.novos], [0, 0, 0])
  assert.ok(!fs.existsSync(indice.pastaDeDocumentos('geral')), 'perfil sem documentos não ganha pasta')

  const sumiu = await indice.indexar({ id: 'musica', documentos: true, pastas: [{ pasta: path.join(raiz, 'nao-existe'), padroes: ['*.md'] }] })
  assert.equal(sumiu.removidos, 1)
  assert.deepEqual(sumiu.ignorados.map((i) => i.motivo), ['pasta não encontrada'])
  await assert.rejects(indice.indexar({ id: 'Inválido!', pastas: [] }), Recusa)
})

test('duas indexações pedidas juntas não brigam', async () => {
  const { fonte, indice, perfil } = ambiente()
  for (let i = 0; i < 30; i++) escrever(fonte, `d${i}.md`, `Documento ${i}. ${enchimento(10, i)}`)
  const progresso = []
  const [a, b] = await Promise.all([indice.indexar(perfil, { aoProgresso: (p) => progresso.push(p) }), indice.indexar(perfil)])
  assert.deepEqual([a.novos, b.novos, b.inalterados], [30, 0, 30])
  assert.equal(progresso.length, 30)
  assert.deepEqual(progresso.at(-1), { feito: 30, total: 30, arquivo: 'fonte/d9.md' })
  const quebrado = await indice.indexar({ ...perfil }, { aoProgresso: () => { throw new Error('tela caiu') } })
  assert.equal(quebrado.inalterados, 30, 'erro de quem escuta o progresso não derruba a indexação')
})

test('adicionarArquivo grava em docs\\<perfil>, indexa na hora e substitui; removerArquivo apaga e tira do índice', async () => {
  const { docs, indice, perfil } = ambiente()
  let r = await indice.adicionarArquivo('teste', 'Anotações de mixagem.md', Buffer.from('# Mixagem\n\nO sidechain abre espaço para o bumbo.'))
  assert.deepEqual(r, { nome: 'Anotações de mixagem.md', tamanho: 49, pedacos: 1, substituiu: false })
  assert.ok(fs.existsSync(path.join(docs, 'Anotações de mixagem.md')))
  assert.deepEqual(nomes(indice.consultar('teste', 'sidechain')), ['Anotações de mixagem.md'])

  r = await indice.adicionarArquivo('teste', 'Anotações de mixagem.md', new TextEncoder().encode('# Mixagem\n\nAgora fala de paralela.'))
  assert.equal(r.substituiu, true)
  assert.deepEqual(indice.consultar('teste', 'sidechain'), [])
  assert.deepEqual(nomes(indice.consultar('teste', 'paralela')), ['Anotações de mixagem.md'])
  assert.deepEqual(fs.readdirSync(docs), ['Anotações de mixagem.md'], 'não sobra arquivo temporário')

  const semLeitor = await indice.adicionarArquivo('teste', 'manual.pdf', Buffer.from('%PDF-1.4'))
  assert.deepEqual([semLeitor.pedacos, semLeitor.ignorado], [0, SEM_LEITOR_DE_PDF], 'o PDF fica guardado, à espera do leitor')

  // Uma indexação completa depois não muda nada no que foi adicionado.
  const depois = await indice.indexar(perfil)
  assert.deepEqual([depois.novos, depois.alterados, depois.removidos, depois.inalterados], [0, 0, 0, 1])

  assert.equal(await indice.removerArquivo('teste', 'Anotações de mixagem.md'), true)
  assert.ok(!fs.existsSync(path.join(docs, 'Anotações de mixagem.md')))
  assert.deepEqual(indice.consultar('teste', 'paralela'), [])
  assert.equal(await indice.removerArquivo('teste', 'Anotações de mixagem.md'), false, 'não havia mais o que apagar')
  assert.equal(indice.situacao('teste').arquivos, 0)
})

test('adicionarArquivo: nome malicioso não sai da pasta; extensão, tamanho e perfil são conferidos', async () => {
  const { raiz, docs, indice } = ambiente()
  const conteudo = Buffer.from('conteúdo inofensivo marcadorMalicioso')
  const fora = ['..\\..\\x.md', '../../x.md', '..\\..\\..\\..\\Windows\\x.md', 'C:\\Windows\\x.md', '/etc/x.md', '\\\\servidor\\c$\\x.md', 'sub/pasta/x.md', 'x.md']
  for (const nome of fora) {
    const r = await indice.adicionarArquivo('teste', nome, conteudo)
    assert.equal(r.nome, 'x.md', nome)
  }
  assert.deepEqual(fs.readdirSync(docs), ['x.md'], 'tudo caiu dentro de docs\\teste, com o nome saneado')
  assert.deepEqual(fs.readdirSync(raiz).sort(), ['estado', 'fonte'], 'nada foi criado fora')
  assert.ok(!fs.existsSync(path.join(raiz, 'x.md')) && !fs.existsSync(path.join(raiz, 'estado', 'x.md')) && !fs.existsSync(path.join(path.dirname(raiz), 'x.md')))

  const recusados = [
    ['..\\..\\x', /extensão não suportada/], ['..', /nome de arquivo inválido/], ['.', /inválido/], ['', /inválido/], [null, /inválido/], ['...', /inválido/],
    ['.md', /inválido/], ['pasta\\', /inválido/], ['CON.md', /inválido/], ['nul.txt', /inválido/], ['virus.exe', /extensão não suportada/],
    ['nota.md.exe', /extensão não suportada/], ['nota.md:fluxo', /extensão não suportada/], ['sem extensao', /extensão não suportada/],
  ]
  for (const [nome, motivo] of recusados) {
    await assert.rejects(indice.adicionarArquivo('teste', nome, conteudo), (e) => e instanceof Recusa && motivo.test(e.message), JSON.stringify(nome))
  }
  await assert.rejects(indice.adicionarArquivo('teste', 'vazio.md', Buffer.alloc(0)), /arquivo vazio/)
  await assert.rejects(indice.adicionarArquivo('teste', 'texto.txt', Buffer.alloc(LIMITE_TEXTO + 1, 'a')), /acima de 5 MB/)
  await assert.rejects(indice.adicionarArquivo('teste', 'manual.pdf', Buffer.alloc(LIMITE_DE_ENVIO + 1, 'a')), /acima de 20 MB/)
  for (const perfil of ['..', '../x', 'A', 'com espaço', '', null, 'x'.repeat(40)]) {
    await assert.rejects(indice.adicionarArquivo(perfil, 'a.md', conteudo), Recusa, JSON.stringify(perfil))
  }
  assert.deepEqual(fs.readdirSync(docs), ['x.md'], 'nenhum recusado deixou arquivo')
  assert.deepEqual(fs.readdirSync(path.dirname(docs)), ['teste'], 'nenhum perfil inválido ganhou pasta')
  assert.equal(indice.situacao('teste').arquivos, 1)
})

test('removerArquivo só apaga dentro de docs\\<perfil>', async () => {
  const { raiz, fonte, docs, indice, perfil } = ambiente()
  const deFora = escrever(fonte, 'da-pasta.md', 'marcadorDaPasta: arquivo de uma pasta do perfil, não é do dono soltar nem apagar por aqui')
  escrever(raiz, 'vizinho.md', 'arquivo fora de tudo')
  escrever(docs, 'sub/dentro.md', 'marcadorDentro numa subpasta de docs')
  await indice.indexar(perfil)
  for (const nome of ['..\\..\\indice.db', '../../indice.db', '..\\..\\..\\vizinho.md', '../../../fonte/da-pasta.md', deFora, 'C:\\Windows\\win.ini', '..', '.', '', null, 'a:b.md']) {
    await assert.rejects(indice.removerArquivo('teste', nome), Recusa, JSON.stringify(nome))
  }
  assert.equal(await indice.removerArquivo('teste', 'nao-existe.md'), false)
  assert.equal(await indice.removerArquivo('teste', '/etc/passwd'), false, 'caminho absoluto sem unidade vira caminho dentro da pasta, e lá não existe')
  assert.equal(await indice.removerArquivo('teste', 'sub'), false, 'pasta não é apagada')
  for (const f of [deFora, path.join(raiz, 'vizinho.md'), path.join(raiz, 'estado', 'indice.db'), path.join(docs, 'sub', 'dentro.md')]) assert.ok(fs.existsSync(f), f)
  assert.deepEqual(nomes(indice.consultar('teste', 'marcadorDaPasta')), ['fonte/da-pasta.md'])

  assert.equal(await indice.removerArquivo('teste', 'sub/dentro.md'), true, 'o nome como aparece na situação, com a subpasta')
  assert.deepEqual(indice.consultar('teste', 'marcadorDentro'), [])
  await assert.rejects(indice.removerArquivo('..', 'x.md'), Recusa)
})

test('reindexar e remover arquivos de muitos pedaços, várias vezes, não derruba o banco', async () => {
  // Defeito visto no índice de verdade em 17/12/2026: com a tabela de busca sem texto (contentless_delete),
  // o segundo pedaço apagado numa mesma conexão fazia o node:sqlite lançar RangeError dali em diante.
  const { fonte, docs, indice, perfil } = ambiente()
  const versao = (n) => `# Documento grande, versão ${n}\n\n${Array.from({ length: 30 }, (_, i) => `marcadorV${n} ${enchimento(3, i)}`).join('\n\n')}`
  for (const nome of ['a.md', 'b.md', 'c.md']) escrever(fonte, nome, versao(0))
  let r = await indice.indexar(perfil)
  assert.ok(r.pedacos >= 20, `${r.pedacos} pedaços`)
  for (let n = 1; n <= 6; n++) {
    // O relógio de arquivos do Windows anda de ~16 em ~16 ms: duas gravações seguidas do mesmo tamanho
    // podiam sair com a mesma hora e passar por inalteradas. Cada rodada ganha uma hora própria.
    const hora = new Date(Date.now() + n * 60_000)
    for (const nome of ['a.md', 'b.md', 'c.md']) { escrever(fonte, nome, versao(n)); fs.utimesSync(path.join(fonte, nome), hora, hora) }
    r = await indice.indexar(perfil)
    assert.deepEqual([r.novos, r.alterados, r.removidos, r.inalterados], [0, 3, 0, 0], `rodada ${n}`)
    assert.deepEqual(indice.consultar('teste', `marcadorV${n - 1}`, { plural: false }).filter((t) => t.texto.includes(`marcadorV${n - 1} `)), [], 'a versão anterior saiu')
    assert.ok(indice.consultar('teste', `marcadorV${n}`).length >= 3, 'a versão nova entrou')
  }
  fs.rmSync(path.join(fonte, 'a.md'))
  fs.rmSync(path.join(fonte, 'b.md'))
  r = await indice.indexar(perfil)
  assert.deepEqual([r.removidos, r.inalterados, r.arquivos], [2, 1, 1])
  // Depois de apagar muitos pedaços, o resto continua funcionando na mesma conexão.
  const grande = Buffer.from(versao(99))
  assert.ok((await indice.adicionarArquivo('teste', 'grande.md', grande)).pedacos >= 5)
  assert.equal((await indice.adicionarArquivo('teste', 'grande.md', Buffer.from(versao(100)))).substituiu, true)
  assert.equal(await indice.removerArquivo('teste', 'grande.md'), true)
  assert.deepEqual(fs.readdirSync(docs), [])
  r = await indice.indexar(perfil)
  assert.deepEqual([r.novos, r.alterados, r.removidos, r.inalterados, r.arquivos], [0, 0, 0, 1, 1])
  assert.equal(indice.situacao('teste').pedacos, r.pedacos)
})

test('índice de um formato antigo é apagado e refeito ao abrir', async () => {
  const { raiz, fonte, perfil } = ambiente()
  const arquivo = path.join(raiz, 'antigo', 'indice.db')
  fs.mkdirSync(path.dirname(arquivo))
  const { DatabaseSync } = await import('node:sqlite')
  const velho = new DatabaseSync(arquivo)
  velho.exec(`CREATE TABLE arquivos (id INTEGER PRIMARY KEY, coisa TEXT); CREATE TABLE pedacos (id INTEGER PRIMARY KEY, texto TEXT);
    CREATE TABLE perfis (id TEXT PRIMARY KEY); CREATE VIRTUAL TABLE busca_teste USING fts5(texto, content='', contentless_delete=1);
    INSERT INTO busca_teste (rowid, texto) VALUES (1, 'palavraantiga'); PRAGMA user_version = 1;`)
  velho.close()
  escrever(fonte, 'a.md', 'A palavranova está no disco.')
  const indice = abrirIndice(arquivo, { pastaLib: path.join(raiz, 'sem-leitor') })
  try {
    assert.deepEqual(indice.consultar('teste', 'palavraantiga'), [])
    assert.equal(indice.situacao('teste').arquivos, 0)
    const r = await indice.indexar(perfil)
    assert.equal(r.novos, 1)
    assert.deepEqual(nomes(indice.consultar('teste', 'palavranova')), ['fonte/a.md'])
  } finally {
    indice.fechar()
  }
})

test('sanearNome', () => {
  assert.equal(sanearNome('Relatório final (v2).md'), 'Relatório final (v2).md')
  assert.equal(sanearNome('  a  b .txt  '), 'a b .txt')
  assert.equal(sanearNome('a<b>c|d?e*f".md'), 'abcdef.md')
  assert.equal(sanearNome('linha\nnova\t.md'), 'linha nova .md')
  assert.equal(sanearNome('nome.md. . .'), 'nome.md')
  assert.equal(sanearNome(`${'a'.repeat(300)}.md`).length, 120)
  assert.ok(sanearNome(`${'a'.repeat(300)}.md`).endsWith('.md'))
  for (const ruim of ['', '.', '..', '.oculto', 'con', 'COM1.txt', 'lpt9.md', '\\', '/', 'pasta/']) assert.equal(sanearNome(ruim), null, ruim)
})

test('o índice sobrevive a fechar e abrir de novo', async () => {
  const { raiz, fonte, indice, perfil } = ambiente()
  escrever(fonte, 'a.md', 'A palavra persistente fica guardada.')
  await indice.indexar(perfil)
  indice.fechar()
  const reaberto = abrirIndice(path.join(raiz, 'estado', 'indice.db'), { pastaLib: path.join(raiz, 'sem-leitor') })
  try {
    assert.deepEqual(nomes(reaberto.consultar('teste', 'persistente')), ['fonte/a.md'])
    const r = await reaberto.indexar(perfil)
    assert.deepEqual([r.novos, r.inalterados], [0, 1])
  } finally {
    reaberto.fechar()
  }
})
