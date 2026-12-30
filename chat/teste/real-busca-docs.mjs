// Prova de ponta a ponta do chat: busca na web e documentos de um especialista, com o modelo de verdade.
//
//   node teste/real-busca-docs.mjs             modelo de verdade (a plataforma em http://127.0.0.1:8080)
//   node teste/real-busca-docs.mjs --falso     modelo falso dos testes e busca de mentira (sem placa e sem internet)
//
// Opções:
//   --modelo <id>       modelo das duas conversas (padrão qwen-35b; no falso não faz diferença)
//   --raciocinio        liga o raciocínio do modelo (bem mais lento)
//   --limite-min <n>    limite de cada caso, em minutos (padrão 10)
//   --llama <url>       outro servidor do modelo (padrão http://127.0.0.1:8080)
//   --porta <n>         porta do chat de teste (padrão: uma livre, escolhida pelo sistema; a 4400 é recusada)
//
// Com o modelo de verdade precisa da plataforma no ar e sem pausa, da placa livre (com jogo aberto ou a prova dos
// agentes rodando, o script recusa começar) e do SearXNG em 127.0.0.1:8888 para o caso da busca. O primeiro pedido
// carrega o modelo na placa (20 a 40 s): esse tempo entra no caso da busca, e o resultado anota "carregou o modelo".
//
// Como roda:
// 1. Sobe uma instância própria do chat (servidor.mjs num processo filho) numa porta livre, com banco, índice dos
//    especialistas, documentos, Estúdio, central e acesso remoto numa pasta temporária. Ela não liga, não pausa e não
//    descarrega modelo (CHAT_SEM_LIGAR=1), não opera nada pela central (CENTRAL_SEM_OPERAR=1, sem peças para conferir),
//    usa um motor do Estúdio inexistente e nunca lê o histórico, os Estudos, o Inglês nem o remoto.json do dono. Ela
//    morre junto com este processo, mesmo que ele seja morto à força (sai quando a entrada dela fecha).
// 2. Caso "busca": conversa nova com o modelo pedido; a pergunta vai com a chave Web ligada (a chave é por mensagem,
//    campo `web` do POST, e não da conversa). Passa se: a busca estava no ar e foi oferecida ao modelo; ele chamou
//    buscar_na_web e a busca deu certo; a resposta chegou inteira e não está vazia; há ao menos uma fonte com URL
//    guardada na mensagem. Com a busca fora do ar, o modelo nem é chamado.
// 3. Caso "documentos": o chat não tem rota para criar especialista (os perfis vêm de especialistas/perfis.json). A
//    prova usa o perfil "pessoal", que na pasta temporária começa vazio, e manda pela rota da tela
//    (POST /api/especialistas/pessoal/documentos) um documento escrito aqui, com os códigos de três armários sorteados
//    a cada rodada (o modelo não tem como saber de antemão). Reindexa, confere que o arquivo está no índice e pergunta
//    pelo código do armário 17 numa conversa com esse especialista, sem a chave Web. Passa se: o modelo chamou
//    consultar_documentos e a consulta deu certo; o documento aparece nas fontes da mensagem; a resposta traz o código
//    certo (hífen tipográfico e espaço entre as partes são aceitos).
// 4. "Citar" é a fonte guardada na mensagem (a que a tela mostra embaixo da resposta). Se o link (busca) ou o nome do
//    arquivo (documentos) aparece também no texto, o resultado anota, mas não reprova.
// 5. Grava teste/resultados/real-busca-docs-<data>.json (no falso, -falso.json) com os casos, as conferências, os
//    tempos (primeiro pedaço, cada passo e o total), o modelo usado e até 300 caracteres de cada resposta. Imprime uma
//    tabela e sai com 0 só se os dois casos passarem. O chat de teste e a pasta temporária somem no fim, com erro ou sem.
//
// Com --falso: o modelo falso (teste/modelo-falso.mjs) roda dentro deste processo e a busca é a de mentira
// (teste/ferramentas-falsas.mjs). O falso chama as ferramentas por palavra ("Pesquise" e "documentos", que as duas
// perguntas têm) e não escreve o código na resposta: no lugar dessa conferência, o script olha o pedido que o falso
// recebeu e confere que o trecho com o código chegou a ele. Só o modelo de verdade prova que ele decide sozinho chamar
// as ferramentas, escreve uma consulta que acha o documento, tira dele o código certo e cita a fonte, e que o SearXNG e
// o leitor de páginas de verdade trazem resultado.

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const SERVIDOR = path.join(AQUI, '..', 'servidor.mjs')
const RESULTADOS = path.join(AQUI, 'resultados')
const PORTA_DO_DONO = 4400 // o chat de verdade, em uso: nada sobe nela e nada é pedido a ela
const PREFIXO = 'chat-real-busca-docs-'
const PERFIL = 'pessoal'
const NOME_DO_DOCUMENTO = 'armarios-deposito-alfa.md'

// ---------- opções ----------

const USO = 'Uso: node teste/real-busca-docs.mjs [--falso] [--modelo qwen-35b] [--raciocinio] [--limite-min 10] [--llama http://127.0.0.1:8080] [--porta N]'
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i++) {
  if (['--modelo', '--limite-min', '--llama', '--porta'].includes(argv[i]) && argv[i + 1] !== undefined) { i++; continue }
  if (['--falso', '--raciocinio'].includes(argv[i])) continue
  console.error(`Opção desconhecida ou sem valor: ${argv[i]}\n${USO}`)
  process.exit(2)
}
const opcao = (nome, padrao) => { const i = argv.indexOf(nome); return i >= 0 ? argv[i + 1] : padrao }
const FALSO = argv.includes('--falso')
const PENSAR = argv.includes('--raciocinio')
const MODELO = opcao('--modelo', 'qwen-35b')
const LIMITE_MIN = Number(opcao('--limite-min', '10'))
const LLAMA_DE_VERDADE = opcao('--llama', 'http://127.0.0.1:8080')
const PORTA_PEDIDA = opcao('--porta', null)
if (!(LIMITE_MIN > 0)) { console.error(`--limite-min precisa ser um número maior que zero.\n${USO}`); process.exit(2) }
if (PORTA_PEDIDA !== null && (!/^\d{2,5}$/.test(PORTA_PEDIDA) || Number(PORTA_PEDIDA) === PORTA_DO_DONO)) {
  console.error(`--porta precisa ser um número, e não a ${PORTA_DO_DONO} (é o chat de verdade).`)
  process.exit(2)
}
try { if (Number(new URL(LLAMA_DE_VERDADE).port) === PORTA_DO_DONO) throw new Error() } catch { console.error(`--llama inválido: ${LLAMA_DE_VERDADE}`); process.exit(2) }

// ---------- utilidades ----------

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
const segundos = (ms) => (ms === null || ms === undefined || Number.isNaN(ms) ? '—' : `${(ms / 1000).toFixed(1).replace('.', ',')} s`)
const sorteio = () => String(1000 + Math.floor(Math.random() * 9000))
const umaLinha = (t, n) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, n)

function portaLivre() {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.on('error', reject)
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)) })
  })
}

function carimbo(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}-${p(d.getMinutes())}`
}

// ---------- pasta temporária, chat de teste e limpeza ----------

// Rodadas mortas à força deixam a pasta para trás: apaga as de mais de 6 horas (as recentes podem ser de outra rodada).
for (const nome of fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith(PREFIXO))) {
  const alvo = path.join(os.tmpdir(), nome)
  try { if (Date.now() - fs.statSync(alvo).mtimeMs > 6 * 3600_000) fs.rmSync(alvo, { recursive: true, force: true }) } catch { /* ainda em uso */ }
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), PREFIXO))
let PORTA = 0
let BASE = ''
let filho = null
let falso = null
const saidaDoChat = [] // últimas linhas do chat de teste, para mostrar se ele cair
let limpo = false

async function limpar() {
  if (limpo) return
  limpo = true
  if (filho && filho.exitCode === null && filho.signalCode === null) {
    const saiu = new Promise((r) => filho.once('exit', r))
    const saiuEm = (ms) => Promise.race([saiu.then(() => true), esperar(ms).then(() => false)])
    try { filho.stdin.end() } catch { /* já fechada */ }
    if (!(await saiuEm(3000))) {
      filho.kill()
      if (!(await saiuEm(3000)) && process.platform === 'win32') {
        spawnSync('taskkill', ['/pid', String(filho.pid), '/T', '/F'], { windowsHide: true })
        await saiuEm(3000)
      }
    }
  }
  if (falso) await falso.fechar().catch(() => {})
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }) } catch (e) { console.log(`Não consegui apagar a pasta temporária ${TMP}: ${e.message}`) }
}
process.on('SIGINT', async () => { console.log('\nInterrompido: encerrando o chat de teste e apagando os temporários.'); await limpar(); process.exit(130) })

async function subirChat(llamaUrl) {
  const pecas = path.join(TMP, 'pecas-da-central.json')
  fs.writeFileSync(pecas, '[]') // a central do chat de teste não confere nem opera serviço nenhum
  // Nada herdado do ambiente pode apontar o chat de teste para os dados ou serviços de verdade.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CHAT_|CENTRAL_|ESTUDIO_|LLAMA_URL$)/i.test(k)))
  Object.assign(env, {
    CHAT_PORTA: String(PORTA),
    CHAT_DB: path.join(TMP, 'chat.db'), // os Estudos e o Inglês vão ao lado, com o mesmo nome
    LLAMA_URL: llamaUrl,
    CHAT_SEM_LIGAR: '1',
    CHAT_SEM_VIGIA_DO_ESTUDIO: '1',
    CHAT_REMOTO: path.join(TMP, 'remoto.json'), // não existe: acesso remoto desligado, registro aqui
    CHAT_ESPECIALISTAS_DB: path.join(TMP, 'indice.db'),
    CHAT_ESPECIALISTAS_DOCS: path.join(TMP, 'docs'),
    ESTUDIO_RAIZ: path.join(TMP, 'estudio'),
    ESTUDIO_MOTOR_URL: 'http://127.0.0.1:1',
    ESTUDIO_IGNORAR_PLACA: '1',
    CENTRAL_SEM_OPERAR: '1',
    CHAT_ASSISTENTE: 'off',
    CENTRAL_DIR: path.join(TMP, 'central'),
    CENTRAL_PECAS: pecas,
    CENTRAL_GERENCIADOR_URL: 'http://127.0.0.1:1',
  })
  if (FALSO) Object.assign(env, { CHAT_FERRAMENTAS_TESTE: pathToFileURL(path.join(AQUI, 'ferramentas-falsas.mjs')).href, CHAT_SEARX_URL: 'http://127.0.0.1:1' })

  const subir = path.join(TMP, 'subir-chat.mjs')
  fs.writeFileSync(subir, [
    '// Sobe o chat de teste e o encerra quando a prova (o processo pai) fecha a entrada dele, mesmo morta à força.',
    "process.stdin.on('end', () => process.exit(0))",
    "process.stdin.on('error', () => process.exit(0))",
    'process.stdin.resume()',
    `await import(${JSON.stringify(pathToFileURL(SERVIDOR).href)})`,
    '',
  ].join('\n'))
  const t0 = performance.now()
  filho = spawn(process.execPath, [subir], { cwd: path.dirname(SERVIDOR), env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  for (const fluxo of [filho.stdout, filho.stderr]) {
    fluxo.setEncoding('utf8')
    fluxo.on('data', (t) => { for (const l of t.split(/\r?\n/).filter(Boolean)) { saidaDoChat.push(l); if (saidaDoChat.length > 40) saidaDoChat.shift() } })
  }
  for (;;) {
    if (filho.exitCode !== null) throw new Error(`o chat de teste saiu ao subir (código ${filho.exitCode}). Últimas linhas:\n${saidaDoChat.join('\n')}`)
    try { if ((await fetch(`${BASE}/api/lixeira`, { signal: AbortSignal.timeout(2000) })).ok) break } catch { /* ainda subindo */ }
    if (performance.now() - t0 > 60_000) throw new Error(`o chat de teste não respondeu em 60 s. Últimas linhas:\n${saidaDoChat.join('\n')}`)
    await esperar(200)
  }
  return Math.round(performance.now() - t0)
}

// ---------- conversa com o chat de teste ----------

async function api(metodo, caminho, corpo) {
  const r = await fetch(BASE + caminho, {
    method: metodo,
    headers: metodo === 'GET' ? {} : { 'content-type': 'application/json' },
    body: metodo === 'GET' ? undefined : JSON.stringify(corpo ?? {}),
    signal: AbortSignal.timeout(60_000),
  })
  const tipo = r.headers.get('content-type') ?? ''
  return { status: r.status, corpo: tipo.includes('json') ? await r.json() : await r.text() }
}

/**
 * Manda uma mensagem e lê a resposta em tempo real (SSE) até o fim, anotando a hora de cada evento.
 * Usa node:http, e não fetch, porque o fetch do Node corta o corpo depois de 5 minutos sem dados.
 */
async function conversar(conversaId, corpo) {
  const r = { status: 0, eventos: [], erro: null, estouro: false, msPrimeiroPedaco: null, msTotal: null, fim: null }
  const t0 = performance.now()
  const ms = () => Math.round(performance.now() - t0)
  const controle = new AbortController()
  const relogio = setTimeout(() => controle.abort(), LIMITE_MIN * 60_000)
  try {
    const dados = JSON.stringify(corpo)
    const resp = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: PORTA, path: `/api/conversas/${conversaId}/mensagens`, method: 'POST', signal: controle.signal, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(dados) } }, resolve)
      req.on('error', reject)
      req.end(dados)
    })
    r.status = resp.statusCode
    resp.setEncoding('utf8')
    if (resp.statusCode !== 200) {
      let t = ''
      for await (const p of resp) t += p
      try { r.erro = JSON.parse(t).erro } catch { r.erro = t.slice(0, 300) }
      r.erro = r.erro || `o chat respondeu ${resp.statusCode}`
    } else {
      let resto = ''
      for await (const pedaco of resp) {
        resto += pedaco
        const blocos = resto.split('\n\n')
        resto = blocos.pop()
        for (const b of blocos) {
          const nome = /event: (\w+)/.exec(b)?.[1]
          let dado = null
          try { dado = JSON.parse(/data: (.*)/.exec(b)?.[1] ?? 'null') } catch { /* evento sem JSON */ }
          r.eventos.push({ nome, dado, ms: ms() })
          if (nome === 'delta' && r.msPrimeiroPedaco === null) r.msPrimeiroPedaco = ms()
        }
      }
    }
  } catch (e) {
    if (controle.signal.aborted) { r.estouro = true; r.erro = `passou do limite de ${LIMITE_MIN} min` } else r.erro = e.message
  } finally {
    clearTimeout(relogio)
  }
  r.fim = r.eventos.find((e) => e.nome === 'fim' || e.nome === 'erro') ?? null
  r.msTotal = r.fim?.ms ?? ms()
  if (r.fim?.nome === 'erro' && !r.erro) r.erro = r.fim.dado?.erro ?? 'erro do modelo'
  return r
}

/** Os passos de ferramenta, com a hora em que cada um começou e terminou. */
function passosComTempo(eventos) {
  const lista = []
  for (const e of eventos.filter((x) => x.nome === 'passo')) {
    if (e.dado?.estado === 'rodando') lista.push({ tipo: e.dado.tipo, consulta: umaLinha(e.dado.texto, 200), ok: null, msInicio: e.ms, msFim: null })
    else {
      const p = lista.find((x) => x.tipo === e.dado?.tipo && x.msFim === null)
      if (p) { p.msFim = e.ms; p.ok = e.dado.estado === 'pronto' }
    }
  }
  return lista
}

// ---------- casos ----------

function novoCaso(nome, pergunta) {
  return {
    caso: nome, ok: false, pergunta, modeloPedido: MODELO, modeloUsado: null, raciocinio: PENSAR,
    ferramentasOferecidas: [], carregouModelo: false, avisosDoChat: [], status: null, estado: null, erro: null,
    msPrimeiroPedaco: null, msTotal: null, passos: [], fontes: [], resposta: '', caracteresDaResposta: 0, tokens: null,
    conferencias: [],
  }
}
const confere = (caso, oQue, ok, detalhe) => caso.conferencias.push({ oQue, ok: Boolean(ok), ...(detalhe ? { detalhe: umaLinha(detalhe, 300) } : {}) })
const fechar = (caso) => { caso.ok = caso.conferencias.length > 0 && caso.conferencias.every((x) => x.ok); return caso }

/** Preenche o caso com o que voltou da conversa e devolve o texto inteiro da resposta (que não vai para o JSON). */
function preencher(caso, r) {
  const inicio = r.eventos.find((e) => e.nome === 'inicio')?.dado
  const m = r.fim?.dado?.mensagem ?? null
  Object.assign(caso, {
    modeloUsado: inicio?.modelo ?? null,
    ferramentasOferecidas: inicio?.ferramentas ?? [],
    carregouModelo: r.eventos.some((e) => e.nome === 'estado' && /Carregando/i.test(e.dado?.texto ?? '')),
    avisosDoChat: r.eventos.filter((e) => e.nome === 'estado').map((e) => umaLinha(e.dado?.texto, 200)),
    status: r.status,
    estado: m?.estado ?? null,
    erro: r.erro,
    msPrimeiroPedaco: r.msPrimeiroPedaco,
    msTotal: r.msTotal,
    passos: passosComTempo(r.eventos),
    fontes: (m?.fontes ?? []).map((f) => ({ titulo: umaLinha(f.titulo, 200), ...(f.url ? { url: String(f.url).slice(0, 500) } : {}), ...(f.arquivo ? { arquivo: path.basename(String(f.arquivo)) } : {}) })),
    resposta: String(m?.texto ?? '').slice(0, 300),
    caracteresDaResposta: String(m?.texto ?? '').length,
    tokens: m ? { lidos: m.tokens_lidos, gerados: m.tokens_gerados, msLeitura: m.ms_leitura, msGeracao: m.ms_geracao } : null,
  })
  confere(caso, 'o chat respondeu até o fim, sem erro nem corte', r.fim?.nome === 'fim' && caso.estado === 'ok', r.erro ?? (caso.estado && caso.estado !== 'ok' ? `estado ${caso.estado}` : null))
  return String(m?.texto ?? '')
}

async function casoBusca(estado) {
  const caso = novoCaso('busca', 'Qual é a versão LTS mais recente do Node.js? Pesquise e cite a fonte.')
  confere(caso, 'a busca na web está no ar para o chat', estado.ferramentas?.web === true, FALSO ? 'busca de mentira (teste/ferramentas-falsas.mjs)' : 'SearXNG em 127.0.0.1:8888')
  if (!estado.ferramentas?.web) { caso.erro = 'a busca na web não está no ar: o modelo não foi chamado'; return fechar(caso) }
  const c = await api('POST', '/api/conversas', { modelo: MODELO })
  confere(caso, 'a conversa foi criada com o modelo pedido', c.status === 201 && c.corpo.modelo === MODELO, `status ${c.status}, modelo ${c.corpo?.modelo}`)
  if (c.status !== 201) return fechar(caso)
  const texto = preencher(caso, await conversar(c.corpo.id, { texto: caso.pergunta, web: true, pensar: PENSAR }))
  confere(caso, 'o modelo recebeu a ferramenta buscar_na_web', caso.ferramentasOferecidas.includes('buscar_na_web'), caso.ferramentasOferecidas.join(', ') || 'nenhuma')
  const buscas = caso.passos.filter((p) => p.tipo === 'busca')
  // "Sem erro" inclui "nenhum resultado": quem reprova busca vazia é a conferência das fontes, logo abaixo.
  confere(caso, 'o modelo chamou buscar_na_web e a ferramenta respondeu sem erro', buscas.some((p) => p.ok), `${buscas.length} busca(s), ${buscas.filter((p) => p.ok).length} sem erro: ${buscas.map((p) => `"${p.consulta}"`).join(', ')}`)
  confere(caso, 'a resposta não está vazia', texto.trim().length > 0, `${texto.trim().length} caracteres`)
  confere(caso, 'há ao menos uma fonte com URL guardada na mensagem', caso.fontes.some((f) => /^https?:\/\//.test(f.url ?? '')), `${caso.fontes.length} fonte(s)`)
  caso.leuPagina = caso.passos.some((p) => p.tipo === 'pagina' && p.ok)
  caso.linkNoTexto = /https?:\/\/\S+/.test(texto)
  return fechar(caso)
}

async function casoDocumentos() {
  const caso = novoCaso('documentos', 'Consulte os documentos: qual é o código do armário 17? Diga de qual arquivo tirou a resposta.')
  // O documento, escrito numa pasta temporária, com os códigos sorteados a cada rodada.
  const codigos = { 12: `LONTRA-${sorteio()}`, 17: `ZEBRA-${sorteio()}`, 23: `CORUJA-${sorteio()}` }
  const local = path.join(TMP, 'entrada', NOME_DO_DOCUMENTO)
  fs.mkdirSync(path.dirname(local), { recursive: true })
  fs.writeFileSync(local, [
    '# Armários do depósito da rua Alfa',
    '',
    'Lista dos códigos dos cadeados, mantida pela portaria. Cada armário tem um código próprio; não troque os cadeados entre armários.',
    '',
    '## Armário 12', '', `O código do armário 12 é ${codigos[12]}. Fica no corredor da esquerda.`, '',
    '## Armário 17', '', `O código do armário 17 é ${codigos[17]}. Fica ao lado do extintor.`, '',
    '## Armário 23', '', `O código do armário 23 é ${codigos[23]}. Fica no fundo, perto da janela.`, '',
  ].join('\n'))
  caso.documento = { arquivo: NOME_DO_DOCUMENTO, perfil: PERFIL, codigoPedido: codigos[17] }

  // Enviar pela rota da tela (corpo binário, com a origem do próprio chat), reindexar e conferir o índice.
  const t0 = performance.now()
  const envio = await fetch(`${BASE}/api/especialistas/${PERFIL}/documentos?nome=${encodeURIComponent(NOME_DO_DOCUMENTO)}`, {
    method: 'POST', headers: { 'content-type': 'application/octet-stream', origin: BASE }, body: fs.readFileSync(local), signal: AbortSignal.timeout(60_000),
  })
  const corpoDoEnvio = await envio.json().catch(() => ({}))
  confere(caso, 'o documento foi aceito pela rota de envio', envio.status === 200 && corpoDoEnvio.ok === true, corpoDoEnvio.erro ?? `status ${envio.status}`)
  const indexacao = await api('POST', `/api/especialistas/${PERFIL}/indexar`, {})
  confere(caso, 'a reindexação do perfil deu certo', indexacao.corpo?.ok === true, indexacao.corpo?.erro)
  const perfil = (await api('GET', '/api/especialistas')).corpo.find?.((p) => p.id === PERFIL)
  const noIndice = perfil?.lista?.find((a) => a.nome === NOME_DO_DOCUMENTO)
  confere(caso, 'o documento está no índice do especialista', noIndice?.pedacos > 0, noIndice ? `${noIndice.pedacos} pedaço(s)` : 'fora da lista do perfil')
  caso.indice = { msEnviarEIndexar: Math.round(performance.now() - t0), arquivosNoPerfil: perfil?.arquivos ?? 0, pedacosDoDocumento: noIndice?.pedacos ?? 0 }
  if (caso.conferencias.some((x) => !x.ok)) { caso.erro = 'o documento não entrou no índice: o modelo não foi chamado'; return fechar(caso) }

  const c = await api('POST', '/api/conversas', { modelo: MODELO, especialista: PERFIL })
  confere(caso, 'a conversa foi criada com o especialista e o modelo pedidos', c.status === 201 && c.corpo.especialista === PERFIL && c.corpo.modelo === MODELO, `status ${c.status}, especialista ${c.corpo?.especialista}, modelo ${c.corpo?.modelo}`)
  if (c.status !== 201) return fechar(caso)
  const pedidosAntes = falso?.estado.pedidos.length ?? 0
  const texto = preencher(caso, await conversar(c.corpo.id, { texto: caso.pergunta, pensar: PENSAR }))
  confere(caso, 'o modelo recebeu a ferramenta consultar_documentos', caso.ferramentasOferecidas.includes('consultar_documentos'), caso.ferramentasOferecidas.join(', ') || 'nenhuma')
  const consultas = caso.passos.filter((p) => p.tipo === 'documentos')
  // Como na busca: "nada encontrado" também volta sem erro, e quem reprova é a conferência das fontes.
  confere(caso, 'o modelo chamou consultar_documentos e a ferramenta respondeu sem erro', consultas.some((p) => p.ok), `${consultas.length} consulta(s): ${consultas.map((p) => `"${p.consulta}"`).join(', ')}`)
  confere(caso, 'o documento aparece nas fontes da mensagem', caso.fontes.some((f) => `${f.titulo} ${f.arquivo ?? ''}`.includes(NOME_DO_DOCUMENTO)), caso.fontes.map((f) => f.titulo).join('; ') || 'sem fontes')
  // O código pode vir com hífen tipográfico ou com espaço entre as partes, mas não colado a outra letra ou número.
  const achaCodigo = (cod, t) => { const [a, n] = cod.split('-'); return new RegExp(`\\b${a}\\s*[-\\u2010-\\u2015\\u2212]?\\s*${n}\\b`, 'i').test(t) }
  if (FALSO) {
    const chegou = falso.estado.pedidos.slice(pedidosAntes).some((p) => p.messages.some((m) => m.role === 'tool' && String(m.content).includes(codigos[17])))
    confere(caso, 'o trecho com o código chegou ao modelo (só no falso, que não escreve o código na resposta)', chegou)
  } else {
    confere(caso, 'a resposta traz o código do armário 17', achaCodigo(codigos[17], texto), `esperado ${codigos[17]}`)
  }
  caso.arquivoNoTexto = texto.includes(NOME_DO_DOCUMENTO) || texto.includes(NOME_DO_DOCUMENTO.replace(/\.md$/, ''))
  caso.citouCodigoDeOutroArmario = [codigos[12], codigos[23]].some((cod) => achaCodigo(cod, texto))
  return fechar(caso)
}

// ---------- a prova ----------

function tabela(casos) {
  const linhas = [
    ['caso', 'resultado', '1º pedaço', 'total', 'passos', 'fontes'],
    ...casos.map((c) => [
      c.caso, c.ok ? 'passou' : 'FALHOU', segundos(c.msPrimeiroPedaco), segundos(c.msTotal),
      c.passos.map((p) => `${p.tipo} ${p.ok ? 'ok' : 'erro'} ${segundos(p.msFim === null ? null : p.msFim - p.msInicio)}`).join(', ') || '—',
      String(c.fontes.length),
    ]),
  ]
  const larguras = linhas[0].map((_, i) => Math.max(...linhas.map((l) => l[i].length)))
  return linhas.map((l) => l.map((x, i) => x.padEnd(larguras[i])).join('  ').trimEnd()).join('\n')
}

let codigoDeSaida = 1
try {
  PORTA = PORTA_PEDIDA ? Number(PORTA_PEDIDA) : await portaLivre()
  if (PORTA === PORTA_DO_DONO) throw new Error(`a porta ${PORTA_DO_DONO} é a do chat de verdade`)
  BASE = `http://127.0.0.1:${PORTA}`
  let llama = LLAMA_DE_VERDADE
  if (FALSO) {
    const { iniciarModeloFalso } = await import('./modelo-falso.mjs')
    const portaDoFalso = await portaLivre()
    falso = await iniciarModeloFalso(portaDoFalso)
    llama = `http://127.0.0.1:${portaDoFalso}`
  }
  console.log(`Prova de ponta a ponta do chat: busca na web e documentos (${FALSO ? 'modelo falso e busca de mentira' : `modelo de verdade: ${MODELO} em ${llama}`}${PENSAR ? ', com raciocínio' : ''})`)

  const t0 = performance.now()
  const msParaSubir = await subirChat(llama)
  console.log(`Chat de teste no ar em ${BASE} em ${segundos(msParaSubir)} (dados em ${TMP}, apagados no fim).`)

  const estado = (await api('GET', '/api/estado')).corpo
  const s = estado.servidor ?? {}
  const avisos = []
  let naoRoda = null
  if (!s.ligado) naoRoda = s.pausa ? `a plataforma está pausada: ${s.pausa}` : `o modelo não responde em ${llama}`
  else if (!FALSO && estado.processos?.jogo) naoRoda = `há um jogo aberto (${estado.processos.jogo}): a placa é dele`
  else if (!FALSO && estado.processos?.provaRodando) naoRoda = 'a prova dos agentes está rodando: rode esta depois dela'
  if (s.plataforma && !(s.catalogo ?? []).some((m) => m.id === MODELO)) avisos.push(`o modelo ${MODELO} não está no catálogo da plataforma (${(s.catalogo ?? []).map((m) => m.id).join(', ')}): o chat usa o padrão`)
  if (s.plataforma && s.espera) avisos.push(`a plataforma está esperando a placa: ${s.espera}`)
  for (const a of avisos) console.log(`Aviso: ${a}.`)
  if (naoRoda) throw new Error(`não comecei: ${naoRoda}.`)

  const casos = []
  console.log('Caso busca: pergunta com a chave Web…')
  casos.push(await casoBusca(estado))
  console.log(`  ${casos.at(-1).ok ? 'passou' : 'falhou'} em ${segundos(casos.at(-1).msTotal)}`)
  console.log(`Caso documentos: envia o documento ao perfil "${PERFIL}" e pergunta ao especialista…`)
  casos.push(await casoDocumentos())
  console.log(`  ${casos.at(-1).ok ? 'passou' : 'falhou'} em ${segundos(casos.at(-1).msTotal)}`)

  const ok = casos.every((c) => c.ok)
  const resultado = {
    prova: 'real-busca-docs',
    quando: new Date().toISOString(),
    modo: FALSO ? 'falso' : 'verdade',
    servidorDoModelo: FALSO ? 'modelo falso dos testes (teste/modelo-falso.mjs), busca de mentira' : llama,
    plataforma: Boolean(s.plataforma),
    modeloPedido: MODELO,
    modeloNoServidor: s.modelo ?? null,
    catalogo: (s.catalogo ?? []).map((m) => m.id),
    carregadosNoInicio: (s.carregados ?? []).map((m) => `${m.id}:${m.fase}`),
    raciocinio: PENSAR,
    limitePorCasoMin: LIMITE_MIN,
    processos: estado.processos ?? null,
    chat: { porta: PORTA, msParaSubir },
    avisos,
    ok,
    msTotal: Math.round(performance.now() - t0),
    casos,
  }
  fs.mkdirSync(RESULTADOS, { recursive: true })
  let arquivo = path.join(RESULTADOS, `real-busca-docs-${carimbo()}${FALSO ? '-falso' : ''}.json`)
  if (fs.existsSync(arquivo)) arquivo = arquivo.replace(/\.json$/, `-${String(new Date().getSeconds()).padStart(2, '0')}.json`)
  fs.writeFileSync(arquivo, JSON.stringify(resultado, null, 2) + '\n')

  console.log(`\n${tabela(casos)}\n`)
  for (const c of casos) {
    console.log(`${c.caso}: modelo ${c.modeloUsado ?? '—'}${c.carregouModelo ? ' (carregou o modelo)' : ''}; ${c.conferencias.filter((x) => x.ok).length} de ${c.conferencias.length} conferências`)
    for (const x of c.conferencias.filter((y) => !y.ok)) console.log(`  FALHOU  ${x.oQue}${x.detalhe ? ` (${x.detalhe})` : ''}`)
    if (c.caso === 'busca' && c.estado) console.log(`  leu página: ${c.leuPagina ? 'sim' : 'não'}; link no texto: ${c.linkNoTexto ? 'sim' : 'não'}`)
    if (c.caso === 'documentos' && c.estado) console.log(`  nome do arquivo no texto: ${c.arquivoNoTexto ? 'sim' : 'não'}; citou o código de outro armário: ${c.citouCodigoDeOutroArmario ? 'sim' : 'não'}`)
  }
  console.log(`\n${ok ? 'Os dois casos passaram.' : 'Algum caso falhou.'} Resultado em ${path.relative(process.cwd(), arquivo)}`)
  codigoDeSaida = ok ? 0 : 1
} catch (e) {
  console.error(`\nA prova parou: ${e.message}`)
  codigoDeSaida = 1
} finally {
  await limpar()
}
process.exit(codigoDeSaida)
