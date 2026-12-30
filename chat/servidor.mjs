// Chat local: interface no navegador, histórico em SQLite, respostas do modelo deste PC.
// O modelo é servido pela plataforma (../plataforma, porta 8080): ela carrega no primeiro pedido, troca de
// modelo, cede a placa a um jogo e ao assistente pessoal. O chat só conversa com ela.
//
//   node servidor.mjs            (porta 4400, só em 127.0.0.1)
//
// Variáveis: CHAT_PORTA (4400), CHAT_DB (%LLM_RAIZ%\chat\chat.db), LLAMA_URL (http://127.0.0.1:8080).

import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { abrirBanco, paraMarkdown, textoComAnexos } from './db.mjs'
import { acaoDaPlataforma, caberNoContexto, conversarLocal, infoServidor } from './provedores.mjs'
import { criarCaixa } from './ferramentas.mjs'
import * as andamento from './andamento.mjs'
import { criarEstudio } from '../estudio/rotas.mjs'
import { criarEstudos } from './estudos.mjs'
import { criarIngles } from './ingles.mjs'
import { criarVoz } from './voz.mjs'
import { criarCentral, executorDeVerdade, pecasPadrao, recursosDoPc, rotinasPadrao } from '../central/central.mjs'
import { criarRemoto } from './remoto.mjs'
import { criarPonteAssistente } from './assistente.mjs'
import { RAIZ } from '../raiz.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const RAIZ_LLM = path.join(AQUI, '..')
const WEB = path.join(AQUI, 'web')
const PORTA = Number(process.env.CHAT_PORTA ?? 4400)
const DADOS = path.join(RAIZ, 'chat')
const DB_ARQUIVO = process.env.CHAT_DB ?? path.join(DADOS, 'chat.db')
const LLAMA = process.env.LLAMA_URL ?? 'http://127.0.0.1:8080'
const RESERVA_RESPOSTA = 8192
const MAX_VOLTAS = 5 // quantas vezes o modelo pode chamar ferramentas numa resposta (busca, página, documentos)
const MAX_ANEXOS = 8
const MAX_CARACTERES_ANEXOS = 150_000 // ~50 mil tokens: sobra contexto para a conversa
const HOSTS = new Set([`127.0.0.1:${PORTA}`, `localhost:${PORTA}`])
// Acesso de fora só pelo Tailscale deste PC e só para a conta do arquivo remoto.json (ver remoto.mjs).
const remoto = criarRemoto({ arquivo: process.env.CHAT_REMOTO ?? path.join(DADOS, 'remoto.json'), hostsLocais: HOSTS })
// O assistente pessoal (4300) pelo mesmo endereço e pela mesma trava do chat (ver assistente.mjs).
const assistente = criarPonteAssistente({ alvo: process.env.CHAT_ASSISTENTE ?? 'http://127.0.0.1:4300', hostsLocais: HOSTS })

// A instância de teste nunca mexe na placa.
const PODE_LIGAR = process.env.CHAT_SEM_LIGAR !== '1'
// Trocar a build do motor só pelo chat de verdade, o que fala com a plataforma de verdade (a de teste e a
// demonstração usam uma plataforma de mentira em outra porta e não podem mexer na configuração real).
const MOTOR_DE_VERDADE = PODE_LIGAR && LLAMA === 'http://127.0.0.1:8080'
// Busca na web (SearXNG deste PC) e documentos dos especialistas: o que o modelo pode consultar numa resposta.
const caixa = await criarCaixa({
  searxUrl: process.env.CHAT_SEARX_URL ?? 'http://127.0.0.1:8888',
  indiceArquivo: process.env.CHAT_ESPECIALISTAS_DB ?? path.join(RAIZ, 'especialistas', 'indice.db'),
  pastaDocs: process.env.CHAT_ESPECIALISTAS_DOCS ?? undefined,
  teste: process.env.CHAT_FERRAMENTAS_TESTE ?? undefined,
})

const db = abrirBanco(DB_ARQUIVO)
// Progresso do plano de estudos: um JSON ao lado do banco, com o nome dele (chat.db -> chat-estudos.json),
// para o chat de verdade, o de teste e a prova automática não dividirem o mesmo arquivo.
const estudos = criarEstudos(DB_ARQUIVO.replace(/\.db$/i, '') + '-estudos.json')

// Ver jogo aberto e prova rodando custa ~1 s de PowerShell: guarda por 15 s.
let processosCache = { em: 0, valor: { jogo: null, provaRodando: false } }
function processos(fresco = false) {
  if (fresco || Date.now() - processosCache.em > 15_000) processosCache = { em: Date.now(), valor: andamento.processos() }
  return processosCache.valor
}
const geracoes = new Map() // conversaId -> AbortController (uma resposta por vez em cada conversa)

// ---------- respostas HTTP ----------

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8' }
const SEGURANCA = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
}

function json(res, status, dado) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SEGURANCA })
  res.end(JSON.stringify(dado))
}

async function lerCorpo(req) {
  let tamanho = 0
  const partes = []
  for await (const p of req) {
    tamanho += p.length
    if (tamanho > 4 * 1024 * 1024) throw Object.assign(new Error('corpo grande demais'), { status: 413 })
    partes.push(p)
  }
  if (!partes.length) return {}
  try { return JSON.parse(Buffer.concat(partes).toString('utf8')) } catch { throw Object.assign(new Error('JSON inválido'), { status: 400 }) }
}

function arquivoEstatico(res, caminhoUrl) {
  const relativo = caminhoUrl === '/' ? 'index.html' : decodeURIComponent(caminhoUrl.slice(1))
  const alvo = path.normalize(path.join(WEB, relativo))
  if (!alvo.startsWith(WEB + path.sep) || !fs.existsSync(alvo) || !fs.statSync(alvo).isFile()) {
    // Rotas da tela (#/...) caem sempre no index.
    return arquivoEstatico(res, '/')
  }
  res.writeHead(200, { 'content-type': TIPOS[path.extname(alvo)] ?? 'application/octet-stream', 'cache-control': 'no-cache', ...SEGURANCA })
  fs.createReadStream(alvo).pipe(res)
}

// ---------- modelo de texto (pela plataforma) ----------

const APELIDO = { '35b': 'qwen-local-35b', '9b': 'qwen-local-9b' }

// O Estúdio e o modelo de texto dividem a placa. Enquanto o Estúdio a usa, a plataforma fica pausada com a
// chave "estudio", com prazo: o chat renova o pedido a cada 20 s, e se o chat cair a pausa vence sozinha.
let estudioComAPlaca = false
let textoParaOEstudio = false // um trabalho do Estúdio pediu o modelo de texto (cortes automáticos)
async function reservarPlacaParaOEstudio() {
  estudioComAPlaca = true
  textoParaOEstudio = false
  return acaoDaPlataforma(LLAMA, 'pausar', { chave: 'estudio', motivo: 'o Estúdio está usando a placa (imagem, vídeo ou música)', validade: 90 }, 5000)
}
async function devolverPlacaDoEstudio() {
  estudioComAPlaca = false
  return acaoDaPlataforma(LLAMA, 'retomar', { chave: 'estudio' }, 5000)
}
async function vigiarEstudio() {
  if (!PODE_LIGAR || process.env.CHAT_SEM_VIGIA_DO_ESTUDIO === '1') return
  try {
    const usando = (estudio.ocupado() && !textoParaOEstudio) || await estudio.motorLigado()
    if (usando) await reservarPlacaParaOEstudio()
    else if (estudioComAPlaca) await devolverPlacaDoEstudio()
  } catch { /* a plataforma pode estar fora: tenta de novo na próxima volta */ }
}

// Hora do último pedido do usuário ao modelo de texto (conversa, Inglês, Estudos): a rodada da madrugada
// lê pela Central e cede a placa no meio de uma etapa quando o PC volta a ser usado.
let ultimoPedidoDoChat = 0

/**
 * Uma prova da madrugada (pausa "medicao") vê o pedido pela Central e devolve a placa em até ~40 s: o pedido
 * espera, em vez de receber "modelo pausado". Outra pausa (jogo, prova dos agentes) continua recusando na hora.
 */
async function esperarMedicao(info) {
  const fim = Date.now() + 90_000
  while (!info.ligado && info.plataforma && info.pausaChave === 'medicao' && Date.now() < fim) {
    await new Promise((r) => setTimeout(r, 2000))
    info = await infoServidor(LLAMA)
  }
  return info
}

/** Antes de usar o modelo de texto: o motor de imagem sai da placa, se não estiver trabalhando. */
async function tirarEstudioDaPlaca(info) {
  ultimoPedidoDoChat = Date.now()
  const cedeu = await estudio.cederPlaca()
  if (!cedeu.ok) return cedeu
  // A pausa pode ter ficado de antes de o chat reiniciar: se a plataforma diz que é do Estúdio, devolve.
  if (estudioComAPlaca || info?.pausaChave === 'estudio') await devolverPlacaDoEstudio()
  return { ok: true }
}

async function ligarServidor(modelo, { peloEstudio = false } = {}) {
  if (!PODE_LIGAR) return { ok: false, erro: 'Esta instância do chat não liga o modelo (é a de teste).' }
  const info = await infoServidor(LLAMA)
  if (!info.plataforma) return { ok: false, erro: 'A plataforma do modelo não responde na porta 8080. Veja: powershell -File ia-local\\servicos\\servico.ps1' }
  if (peloEstudio) { textoParaOEstudio = true; await devolverPlacaDoEstudio() }
  else {
    const cedeu = await tirarEstudioDaPlaca(info)
    if (!cedeu.ok) return cedeu
  }
  const r = await acaoDaPlataforma(LLAMA, 'carregar', { modelo: APELIDO[modelo] ?? modelo })
  return r.ok ? { ok: true, modelo: r.modelo, segundos: r.segundos } : { ok: false, erro: r.erro }
}

async function desligarServidor() {
  if (!PODE_LIGAR) return { ok: false, erro: 'Esta instância do chat não mexe no modelo (é a de teste).' }
  const r = await acaoDaPlataforma(LLAMA, 'descarregar', {}, 11 * 60_000)
  return r.ok ? { ok: true } : { ok: false, erro: r.erro }
}

// ---------- estúdio (imagem, vídeo e edição) ----------

/** Uma resposta inteira do modelo de texto, para o Estúdio (escolha de cortes, por exemplo). */
async function perguntarAoModelo(mensagens, { maxTokens = 2048 } = {}) {
  const info = await infoServidor(LLAMA)
  if (!info.ligado) throw new Error(info.pausa ? `o modelo de texto está pausado: ${info.pausa}` : 'o modelo de texto está desligado')
  let texto = ''
  for await (const pedaco of conversarLocal({ url: LLAMA, modelo: info.modelo, mensagens, pensar: false, maxTokens })) if (pedaco.tipo === 'texto') texto += pedaco.delta
  return texto
}

/** O modelo de texto pronto para um pedido que não é de conversa do chat (o curso de inglês). Tira o Estúdio da placa, como o chat faz. */
async function prepararModeloDeTexto() {
  let info = await infoServidor(LLAMA)
  if (info.plataforma && PODE_LIGAR) {
    const cedeu = await tirarEstudioDaPlaca(info)
    if (!cedeu.ok) return { ok: false, status: 409, erro: cedeu.erro }
    if (!info.ligado) info = await esperarMedicao(await infoServidor(LLAMA))
  }
  if (!info.ligado) {
    return { ok: false, status: 503, erro: info.plataforma
      ? `O modelo está pausado: ${info.pausa ?? 'a plataforma está parando'}. Ele volta sozinho.`
      : 'O modelo de texto não está no ar. Veja a situação em Andamento.' }
  }
  const padrao = info.plataforma ? (info.catalogo.find((m) => m.padrao) ?? info.catalogo[0]) : null
  return { ok: true, url: LLAMA, modelo: padrao?.id ?? info.modelo }
}

// Curso de inglês: progresso num JSON ao lado do banco (chat.db -> chat-ingles.json).
// O motor de voz (ouvir e falar no processador) liga no primeiro uso e desliga sozinho depois de 10 min parado.
const voz = criarVoz()
const ingles = criarIngles({ arquivo: DB_ARQUIVO.replace(/\.db$/i, '') + '-ingles.json', prepararModelo: prepararModeloDeTexto, conversar: conversarLocal, voz })

const estudio = criarEstudio({
  processos,
  // Na plataforma, "ligado" é haver modelo de texto na placa; quem o tira de lá é a pausa do Estúdio.
  llama: async () => {
    const i = await infoServidor(LLAMA)
    // Uma medição (ajuste ou portão) sobe o llama-server dela fora da plataforma: o Estúdio espera, senão os
    // dois dividem a placa e os dois saem errados. A rodada da madrugada cede a vez em até um minuto.
    const pausas = i.plataforma ? ((await pegarJson(`${LLAMA}/_plataforma/estado`, 2500))?.pausas ?? []) : []
    if (pausas.some((p) => p.chave === 'medicao')) return { ligado: true, doChat: false, motivo: 'esperando a medição da plataforma devolver a placa' }
    return i.plataforma ? { ligado: i.carregados.length > 0, doChat: true } : { ligado: i.ligado, doChat: false }
  },
  ligarLlama: (modelo = '35b') => ligarServidor(modelo, { peloEstudio: true }),
  desligarLlama: reservarPlacaParaOEstudio,
  reservarPlaca: async () => { if (PODE_LIGAR && (await infoServidor(LLAMA)).plataforma) await reservarPlacaParaOEstudio() },
  ollama: andamento.ollama,
  perguntar: perguntarAoModelo,
})

// ---------- central: saúde, filas, gasto, operações e rotinas de tudo que roda neste PC ----------

// A instância de teste e a demonstração nunca operam serviço de verdade: as operações só ficam registradas.
const CENTRAL_SEM_OPERAR = process.env.CENTRAL_SEM_OPERAR === '1'
const pecasDaCentral = process.env.CENTRAL_PECAS ? JSON.parse(fs.readFileSync(process.env.CENTRAL_PECAS, 'utf8')) : pecasPadrao({ raizLlm: RAIZ_LLM, portaChat: PORTA, llamaUrl: LLAMA })
const GERENCIADOR_URL = process.env.CENTRAL_GERENCIADOR_URL ?? 'http://127.0.0.1:4300'
const pegarJson = async (endereco, ms = 3000) => { try { const r = await fetch(endereco, { signal: AbortSignal.timeout(ms) }); return r.ok ? await r.json() : null } catch { return null } }
// Uma leitura do estado da plataforma serve à fila e ao uso: guarda por 1,5 s para não perguntar duas vezes.
let estadoDaPlataformaCache = { em: 0, valor: null }
const estadoDaPlataforma = async () => {
  if (Date.now() - estadoDaPlataformaCache.em > 1500) estadoDaPlataformaCache = { em: Date.now(), valor: await pegarJson(`${LLAMA}/_plataforma/estado`, 2500) }
  return estadoDaPlataformaCache.valor
}
const mandarJson = async (metodo, endereco, corpo) => { try { return (await fetch(endereco, { method: metodo, headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo), signal: AbortSignal.timeout(5000) })).ok } catch { return false } }
const filaDaPlataforma = async () => {
  const e = await estadoDaPlataforma()
  if (!e?.pedidos) return null
  return { emAndamento: e.pedidos.emAndamento ?? 0, esperando: e.pedidos.esperando ?? 0, total: e.pedidos.total ?? 0, recusados: e.pedidos.recusados ?? 0, pausa: e.pausa?.motivo ?? null, espera: e.espera?.motivo ?? null, carregados: (e.modelos ?? []).map((m) => ({ id: m.id, fase: m.fase })) }
}
const central = criarCentral({
  dir: process.env.CENTRAL_DIR ?? path.join(RAIZ, 'central'),
  pecas: pecasDaCentral,
  rotinas: rotinasPadrao({ raizLlm: RAIZ_LLM }),
  executor: CENTRAL_SEM_OPERAR
    ? Object.fromEntries(pecasDaCentral.flatMap((p) => p.operacoes.map((a) => [`${p.id}:${a}`, async () => ({ ok: true, detalhe: 'operação de teste: nada foi feito' })])))
    : executorDeVerdade({
      raizLlm: RAIZ_LLM, pastaDoChat: path.dirname(DB_ARQUIVO), llamaUrl: LLAMA,
      desligarMotor: () => estudio.cederPlaca(),
    }),
  abrirProcesso: CENTRAL_SEM_OPERAR ? () => spawn(process.execPath, ['-e', "console.log('rotina de teste: nada foi rodado')"], { windowsHide: true }) : undefined,
  recursos: () => ({ placa: andamento.placa(), ...recursosDoPc() }),
  filaDaPlataforma,
  usoDaPlataforma: async () => { const e = await estadoDaPlataforma(); return e?.uso && e?.limites ? { dia: e.uso.dia, clientes: e.uso.clientes, tokensDosAgentes: e.uso.tokensDosAgentes ?? 0, limites: e.limites } : null },
  gravarLimitesDaPlataforma: async (limites) => { estadoDaPlataformaCache.em = 0; return mandarJson('POST', `${LLAMA}/_plataforma/limites`, limites) },
  // O teto pago mora no assistente. A instância de teste nunca escreve nele.
  gravarTetoPago: CENTRAL_SEM_OPERAR ? undefined : (teto) => mandarJson('PUT', `${GERENCIADOR_URL}/api/system/spending-cap`, teto),
  filaDoEstudio: () => { const ativos = estudio.fila.listar({ limite: 40 }).filter((t) => ['fila', 'esperando', 'rodando'].includes(t.estado)); return { ativos: ativos.length, atual: ativos.find((t) => t.estado === 'rodando')?.receita ?? null } },
  filaDoChat: () => ({ gerando: geracoes.size, ultimoPedido: ultimoPedidoDoChat ? new Date(ultimoPedidoDoChat).toISOString() : null }),
  // Gasto pago: só o assistente pessoal usa API paga. A central lê o resumo de uso que ele mesmo oferece.
  lerGastoPago: async () => {
    const j = await pegarJson(`${GERENCIADOR_URL}/api/system`)
    if (!Array.isArray(j?.usage)) return null
    const porProvedor = new Map([['claude', { provedor: 'claude', usdMes: 0, chamadas: 0 }]])
    for (const u of j.usage) {
      if (!(u.cost_usd > 0) && u.provider !== 'claude') continue
      const p = porProvedor.get(u.provider) ?? { provedor: u.provider, usdMes: 0, chamadas: 0 }
      p.usdMes += Number(u.cost_usd) || 0
      p.chamadas += Number(u.calls) || 0
      porProvedor.set(u.provider, p)
    }
    // `spending` só existe na versão do assistente que trava sozinha as chamadas pagas.
    return { provedores: [...porProvedor.values()], teto: j.spending ?? null }
  },
  placaLivre: async () => {
    const p = processos(true)
    if (p.jogo) return { livre: false, motivo: `jogo aberto (${p.jogo})` }
    if (p.provaRodando) return { livre: false, motivo: 'a prova dos agentes está rodando' }
    if (estudio.ocupado()) return { livre: false, motivo: 'o Estúdio está gerando' }
    if (geracoes.size) return { livre: false, motivo: 'o chat está respondendo' }
    const f = await filaDaPlataforma()
    if (f && (f.emAndamento || f.esperando)) return { livre: false, motivo: 'o modelo de texto está atendendo um pedido' }
    // Placa cedida (medição da madrugada, Estúdio, jogo): uma rotina que usa o modelo só levaria 503.
    if (f?.pausa) return { livre: false, motivo: `a plataforma cedeu a placa: ${f.pausa}` }
    return { livre: true }
  },
})
central.iniciar()

// ---------- geração de resposta (SSE) ----------

function tituloDe(texto) {
  const linha = texto.replace(/\s+/g, ' ').trim()
  return linha.length > 60 ? `${linha.slice(0, 57).trimEnd()}…` : linha || 'Nova conversa'
}

/** Confere e arruma os anexos de uma mensagem: só texto, com limite de quantidade e de tamanho. */
function lerAnexos(lista) {
  if (lista === undefined || lista === null) return []
  if (!Array.isArray(lista) || lista.length > MAX_ANEXOS) throw Object.assign(new Error(`No máximo ${MAX_ANEXOS} arquivos por mensagem.`), { status: 400 })
  const anexos = lista.map((a) => ({ nome: String(a?.nome ?? 'arquivo').replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 120) || 'arquivo', texto: String(a?.texto ?? '') }))
  if (anexos.some((a) => !a.texto.trim())) throw Object.assign(new Error('Há um arquivo vazio ou que não é de texto.'), { status: 400 })
  const total = anexos.reduce((n, a) => n + a.texto.length, 0)
  if (total > MAX_CARACTERES_ANEXOS) throw Object.assign(new Error(`Os arquivos somam ${Math.round(total / 1000)} mil caracteres; o limite é ${MAX_CARACTERES_ANEXOS / 1000} mil (o modelo não leria o resto).`), { status: 413 })
  return anexos
}

function rotuloDoPasso(nome, argumentos) {
  let a = {}
  try { a = JSON.parse(argumentos || '{}') } catch {}
  if (nome === 'buscar_na_web') return { tipo: 'busca', texto: String(a.consulta ?? a.query ?? '').slice(0, 200) }
  if (nome === 'ler_pagina') return { tipo: 'pagina', texto: String(a.url ?? '').slice(0, 300) }
  if (nome === 'consultar_documentos') return { tipo: 'documentos', texto: String(a.consulta ?? a.query ?? '').slice(0, 200) }
  return { tipo: 'outro', texto: nome }
}

async function responder(req, res, conversaId, { texto, pensar, regenerar, web, anexos: anexosBrutos }) {
  const conversa = db.obter(conversaId)
  if (!conversa) return json(res, 404, { erro: 'Conversa não encontrada.' })
  if (geracoes.has(conversaId)) return json(res, 409, { erro: 'Esta conversa já está gerando uma resposta.' })
  const anexos = regenerar ? [] : lerAnexos(anexosBrutos)
  let info = await infoServidor(LLAMA)
  if (info.plataforma && PODE_LIGAR) {
    // A placa é uma só: o motor de imagem sai antes de o modelo de texto entrar (se não estiver gerando).
    const cedeu = await tirarEstudioDaPlaca(info)
    if (!cedeu.ok) return json(res, 409, { erro: cedeu.erro })
    if (!info.ligado) info = await esperarMedicao(await infoServidor(LLAMA))
  }
  if (!info.ligado) {
    return json(res, 503, { erro: info.plataforma
      ? `O modelo está pausado: ${info.pausa ?? 'a plataforma está parando'}. Ele volta sozinho.`
      : 'O servidor do modelo não responde. Veja a situação em Andamento.' })
  }
  // Modelo da conversa (na plataforma); sem escolha, ou com um modelo que saiu do catálogo, vale o padrão.
  const escolhido = info.plataforma ? (info.catalogo.find((m) => m.id === conversa.modelo) ?? info.catalogo.find((m) => m.padrao) ?? info.catalogo[0]) : null
  const modelo = escolhido?.id ?? info.modelo
  const contexto = escolhido?.ctx ?? info.contexto

  let mensagemUsuario = null
  if (regenerar) {
    const ultima = db.ultimaMensagem(conversaId)
    if (ultima?.papel === 'assistant') db.apagarMensagem(ultima.id)
  } else {
    const t = String(texto ?? '').trim()
    if (!t && !anexos.length) return json(res, 400, { erro: 'Mensagem vazia.' })
    mensagemUsuario = db.adicionarMensagem(conversaId, { papel: 'user', texto: t || 'Veja o arquivo anexado.', anexos })
    if (conversa.mensagens.length === 0 && conversa.titulo === 'Nova conversa') db.atualizar(conversaId, { titulo: tituloDe(t || anexos[0].nome) })
  }

  const gravadas = db.obter(conversaId).mensagens
  const historico = gravadas.map((m) => ({ role: m.papel, content: m.papel === 'user' ? textoComAnexos(m) : m.texto }))
  if (!historico.length || historico.at(-1).role !== 'user') return json(res, 400, { erro: 'Não há pergunta para responder.' })
  // Ferramentas desta resposta: busca na web (se pedida e no ar) e documentos do especialista da conversa.
  const turno = await caixa.paraTurno({
    web: Boolean(web), perfilId: conversa.especialista, conversaId,
    textosDoUsuario: gravadas.filter((m) => m.papel === 'user').map((m) => m.texto),
  })
  const sistema = [turno.instrucao, conversa.sistema].filter(Boolean).join('\n\n')
  const { mensagens, cortadas } = caberNoContexto(historico, sistema, contexto, RESERVA_RESPOSTA)
  const envio = sistema ? [{ role: 'system', content: sistema }, ...mensagens] : mensagens

  res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', ...SEGURANCA })
  const evento = (nome, dado) => { if (!res.writableEnded) res.write(`event: ${nome}\ndata: ${JSON.stringify(dado)}\n\n`) }
  evento('inicio', { mensagemUsuario, titulo: db.obter(conversaId).titulo, modelo, cortadas, ferramentas: turno.definicoes.map((f) => f.function.name) })
  if (info.plataforma) {
    if (info.espera) evento('estado', { texto: `Esperando a placa: ${info.espera}.` })
    else if (!info.carregados.some((m) => m.id === modelo && m.fase === 'pronto')) evento('estado', { texto: 'Carregando o modelo na placa (20 a 40 segundos)…' })
  }

  const controle = new AbortController()
  geracoes.set(conversaId, controle)
  // 'close' da resposta: o navegador parou ou fechou a página.
  res.on('close', () => { if (!res.writableFinished) controle.abort() })

  let resposta = ''
  let raciocinio = ''
  let fim = null
  let erro = null
  const fontes = [] // páginas lidas e documentos consultados
  const achados = [] // resultados de busca: só viram fonte se a resposta citar, ou se nada foi lido
  const passos = []
  const soma = { lidos: 0, gerados: 0, msLeitura: 0, msGeracao: 0, mediu: false }
  const t0 = Date.now()
  try {
    for (let volta = 0; ; volta++) {
      // Na última volta o modelo responde com o que já juntou, sem poder pedir mais nada.
      const comFerramentas = turno.definicoes.length > 0 && volta < MAX_VOLTAS
      let textoDaVolta = ''
      for await (const pedaco of conversarLocal({ url: LLAMA, modelo, mensagens: envio, pensar, maxTokens: RESERVA_RESPOSTA, signal: controle.signal, ferramentas: comFerramentas ? turno.definicoes : undefined })) {
        if (pedaco.tipo === 'texto') { resposta += pedaco.delta; textoDaVolta += pedaco.delta; evento('delta', { t: 'texto', d: pedaco.delta }) }
        else if (pedaco.tipo === 'raciocinio') { raciocinio += pedaco.delta; evento('delta', { t: 'raciocinio', d: pedaco.delta }) }
        else if (pedaco.tipo === 'fim') fim = pedaco
      }
      if (fim?.timings) {
        soma.mediu = true
        soma.lidos += fim.timings.prompt_n ?? 0; soma.gerados += fim.timings.predicted_n ?? 0
        soma.msLeitura += fim.timings.prompt_ms ?? 0; soma.msGeracao += fim.timings.predicted_ms ?? 0
      }
      const chamadas = comFerramentas ? (fim?.chamadas ?? []).filter((c) => c.nome) : []
      if (!chamadas.length) break
      envio.push({ role: 'assistant', content: textoDaVolta || null, tool_calls: chamadas.map((c) => ({ id: c.id, type: 'function', function: { name: c.nome, arguments: c.argumentos || '{}' } })) })
      for (const c of chamadas) {
        const passo = rotuloDoPasso(c.nome, c.argumentos)
        evento('passo', { ...passo, estado: 'rodando' })
        const r = controle.signal.aborted ? { ok: false, texto: 'Interrompido.', fontes: [] } : await turno.executar(c.nome, c.argumentos)
        const destino = c.nome === 'buscar_na_web' ? achados : fontes
        for (const f of r.fontes ?? []) if (!destino.some((x) => (x.url ?? x.arquivo) === (f.url ?? f.arquivo) && x.titulo === f.titulo)) destino.push(f)
        passos.push({ ...passo, ok: r.ok !== false })
        evento('passo', { ...passo, estado: r.ok === false ? 'erro' : 'pronto' })
        envio.push({ role: 'tool', tool_call_id: c.id, content: String(r.texto ?? '').slice(0, 24_000) })
      }
      if (controle.signal.aborted) break
      // O que o modelo disse antes de consultar fica na resposta, separado do que vem depois.
      if (textoDaVolta.trim() && !resposta.endsWith('\n\n')) { resposta += '\n\n'; evento('delta', { t: 'texto', d: '\n\n' }) }
    }
  } catch (e) {
    if (!controle.signal.aborted) erro = e.message
  } finally {
    geracoes.delete(conversaId)
  }
  for (const f of achados) if (f.url && resposta.includes(f.url) && !fontes.some((x) => x.url === f.url)) fontes.push(f)
  if (!fontes.length) fontes.push(...achados.slice(0, 5))
  const interrompida = controle.signal.aborted
  const estado = erro ? 'erro' : interrompida ? 'interrompida' : fim?.motivo === 'length' ? 'cortada' : 'ok'
  let salva = null
  if (resposta || raciocinio || erro) {
    salva = db.adicionarMensagem(conversaId, {
      papel: 'assistant',
      texto: resposta || (erro ? `Erro: ${erro}` : ''),
      raciocinio,
      modelo,
      pensou: pensar,
      estado,
      tokens_lidos: soma.mediu ? soma.lidos : null,
      tokens_gerados: soma.mediu ? soma.gerados : null,
      ms_leitura: soma.mediu ? soma.msLeitura : null,
      ms_geracao: soma.mediu ? soma.msGeracao : (Date.now() - t0),
      fontes,
      passos,
    })
  }
  if (!res.writableEnded) {
    if (erro) evento('erro', { erro, mensagem: salva })
    else evento('fim', { mensagem: salva })
    res.end()
  }
}

// ---------- rotas ----------

async function api(req, res, url) {
  const partes = url.pathname.split('/').filter(Boolean) // ['api', ...]
  const metodo = req.method
  const id = partes[2] ? Number(partes[2]) : null

  if (partes[1] === 'estado' && metodo === 'GET') {
    const [servidor, oll, web] = await Promise.all([infoServidor(LLAMA), andamento.ollama(), caixa.webDisponivel()])
    return json(res, 200, {
      servidor: { ...servidor, url: LLAMA, doChat: Boolean(servidor.plataforma && PODE_LIGAR) }, ollama: oll, processos: processos(), gerando: [...geracoes.keys()], estudioOcupado: estudio.ocupado(),
      ferramentas: { web, especialistas: caixa.perfis() },
    })
  }
  if (partes[1] === 'andamento' && metodo === 'GET') {
    const [servidor, oll] = await Promise.all([infoServidor(LLAMA), andamento.ollama()])
    return json(res, 200, {
      servidor: { ...servidor, url: LLAMA, doChat: Boolean(servidor.plataforma && PODE_LIGAR) },
      ferramentas: { web: await caixa.webDisponivel(), especialistas: caixa.perfis() },
      placa: andamento.placa(),
      ollama: oll,
      processos: processos(true),
      etapas: andamento.etapas(RAIZ_LLM),
      provasDeAgente: andamento.provasDeAgente(RAIZ_LLM),
      provaRapida: andamento.provaRapida(RAIZ_LLM),
      ciclo: (() => { const c = andamento.ciclo(RAIZ_LLM); return c ? { ...c, podeTrocar: MOTOR_DE_VERDADE } : null })(),
      banco: DB_ARQUIVO,
    })
  }
  if (partes[1] === 'servidor' && metodo === 'POST') {
    const corpo = await lerCorpo(req)
    if (partes[2] === 'ligar') return json(res, 200, await ligarServidor(typeof corpo.modelo === 'string' && /^[\w.-]{1,40}$/.test(corpo.modelo) ? corpo.modelo : '35b'))
    if (partes[2] === 'desligar') return json(res, 200, await desligarServidor())
  }
  if (partes[1] === 'motor' && metodo === 'POST' && ['promover', 'desfazer'].includes(partes[2])) {
    // Troca da build do llama.cpp: só a que passou no portão (o atualizar.mjs confere) e, depois, a plataforma recarrega.
    if (!MOTOR_DE_VERDADE) return json(res, 200, { ok: false, erro: 'Esta instância do chat não mexe no motor (é a de teste).' })
    const corpo = await lerCorpo(req)
    const args = partes[2] === 'promover' ? ['promover', '--build', String(corpo.build ?? '')] : ['desfazer']
    if (partes[2] === 'promover' && !/^b\d{4,6}$/.test(args[2])) return json(res, 400, { erro: 'Build inválida.' })
    const r = spawnSync(process.execPath, [path.join(RAIZ_LLM, 'plataforma', 'atualizar.mjs'), ...args], { encoding: 'utf8', windowsHide: true, timeout: 60_000 })
    if (r.status !== 0) return json(res, 200, { ok: false, erro: (r.stderr || r.stdout || 'não consegui trocar a build').trim().slice(0, 400) })
    const recarga = await acaoDaPlataforma(LLAMA, 'recarregar', {}, 11 * 60_000)
    return json(res, 200, { ok: true, mensagem: (r.stdout ?? '').trim().split('\n')[0], recarregou: recarga.ok })
  }
  if (partes[1] === 'lixeira' && metodo === 'GET') return json(res, 200, db.lixeira())
  if (partes[1] === 'estudos' && !partes[2]) {
    if (metodo === 'GET') return json(res, 200, estudos.ler())
    if (metodo === 'PUT') return json(res, 200, estudos.gravar(await lerCorpo(req)))
  }
  if (partes[1] === 'central') return central.api(req, res, url, partes.slice(2), { json, lerCorpo, quem: req.quemOpera ?? 'este PC' })
  if (partes[1] === 'ingles') return ingles.api(req, res, url, partes.slice(2), { json, lerCorpo, seguranca: SEGURANCA })
  if (partes[1] === 'estudio') return estudio.api(req, res, url, partes.slice(2), { json, lerCorpo, seguranca: SEGURANCA })
  if (partes[1] === 'especialistas') {
    const perfil = partes[2] ? decodeURIComponent(partes[2]) : null
    if (!perfil && metodo === 'GET') return json(res, 200, caixa.perfis({ comArquivos: true }))
    if (perfil && !caixa.perfis().some((p) => p.id === perfil)) return json(res, 404, { erro: 'Especialista não encontrado.' })
    if (partes[3] === 'indexar' && metodo === 'POST') return json(res, 200, await caixa.indexar(perfil))
    if (partes[3] === 'documentos' && metodo === 'POST') {
      const partesCorpo = []
      let tamanho = 0
      for await (const p of req) { tamanho += p.length; if (tamanho > 20 * 1024 * 1024) return json(res, 413, { erro: 'Arquivo acima de 20 MB.' }); partesCorpo.push(p) }
      return json(res, 200, await caixa.adicionarDocumento(perfil, url.searchParams.get('nome') ?? '', Buffer.concat(partesCorpo)))
    }
    if (partes[3] === 'documentos' && partes[4] && metodo === 'DELETE') return json(res, 200, await caixa.removerDocumento(perfil, decodeURIComponent(partes[4])))
  }

  if (partes[1] === 'conversas') {
    if (!id && metodo === 'GET') return json(res, 200, db.listar(url.searchParams.get('q')))
    if (!id && metodo === 'POST') {
      const corpo = await lerCorpo(req)
      return json(res, 201, db.obter(db.criar({ sistema: String(corpo.sistema ?? ''), modelo: String(corpo.modelo ?? '').slice(0, 40), especialista: caixa.perfilValido(corpo.especialista) })))
    }
    if (id && !db.obter(id)) return json(res, 404, { erro: 'Conversa não encontrada.' })
    const acao = partes[3]
    if (!acao && metodo === 'GET') return json(res, 200, db.obter(id))
    if (!acao && metodo === 'PATCH') {
      const corpo = await lerCorpo(req)
      if ('especialista' in corpo) corpo.especialista = caixa.perfilValido(corpo.especialista)
      if ('modelo' in corpo) corpo.modelo = String(corpo.modelo ?? '').slice(0, 40)
      db.atualizar(id, corpo)
      return json(res, 200, db.obter(id))
    }
    if (!acao && metodo === 'DELETE') { db.paraLixeira(id); return json(res, 200, { ok: true }) }
    if (acao === 'restaurar' && metodo === 'POST') { db.restaurar(id); return json(res, 200, { ok: true }) }
    if (acao === 'apagar-de-vez' && metodo === 'POST') return json(res, 200, { ok: db.apagarDeVez(id) })
    if (acao === 'mensagens' && metodo === 'POST') return responder(req, res, id, await lerCorpo(req))
    if (acao === 'regenerar' && metodo === 'POST') { const c = await lerCorpo(req); return responder(req, res, id, { regenerar: true, pensar: c.pensar, web: c.web }) }
    if (acao === 'parar' && metodo === 'POST') { geracoes.get(id)?.abort(); return json(res, 200, { ok: true }) }
    if (acao === 'exportar' && metodo === 'GET') {
      const c = db.obter(id)
      const nome = c.titulo.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) || 'conversa'
      res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(nome)}.md`, ...SEGURANCA })
      return res.end(paraMarkdown(c))
    }
  }
  return json(res, 404, { erro: 'Rota não encontrada.' })
}

const servidor = http.createServer(async (req, res) => {
  try {
    // Só atende quem chama por 127.0.0.1/localhost (protege contra DNS rebinding) ou, com o acesso
    // remoto ligado, quem chega pelo Tailscale deste PC com a conta do dono.
    const url = new URL(req.url ?? '/', 'http://chat.local')
    const acesso = remoto.avaliar(req, { api: url.pathname.startsWith('/api/') || assistente.eApi(url.pathname) })
    if (acesso.tipo === 'recusado') return json(res, 403, { erro: acesso.erro })
    if (acesso.tipo === 'remoto') remoto.acompanhar(req, res, url.pathname)
    if (assistente.eDele(url.pathname)) return assistente.encaminhar(req, res, url, acesso)
    if (url.pathname.startsWith('/api/')) {
      // Escrita só da própria página: outro site aberto no navegador não consegue mandar pedidos para cá.
      if (req.method !== 'GET') {
        const origem = req.headers.origin
        const tipo = req.headers['content-type'] ?? ''
        // Envio de arquivo para o Estúdio: corpo binário, e aí a origem é obrigatória (um formulário de outro site não consegue mandar).
        const envio = (url.pathname === '/api/estudio/enviar' || url.pathname === '/api/ingles/ouvir' || url.pathname === '/api/ingles/conversar' || /^\/api\/especialistas\/[^/]+\/documentos$/.test(url.pathname)) && tipo.startsWith('application/octet-stream') && Boolean(origem)
        // De fora, a origem é obrigatória e tem de ser a do endereço remoto; daqui, vale a regra de sempre.
        const origemOk = acesso.tipo === 'remoto' ? origem === acesso.origem : (!origem || HOSTS.has(origem.replace(/^https?:\/\//, '')))
        const semCorpo = req.method === 'DELETE' && Boolean(origem)
        if (!origemOk || !(tipo.startsWith('application/json') || envio || semCorpo)) {
          return json(res, 403, { erro: 'Pedido recusado.' })
        }
      }
      req.quemOpera = acesso.tipo === 'remoto' ? 'celular' : 'este PC'
      return await api(req, res, url)
    }
    if (req.method !== 'GET') return json(res, 405, { erro: 'Método não permitido.' })
    return arquivoEstatico(res, url.pathname)
  } catch (e) {
    if (!res.headersSent) json(res, e.status ?? 500, { erro: e.message })
    else res.end()
  }
})

servidor.listen(PORTA, '127.0.0.1', () => {
  console.log(`Chat local em http://127.0.0.1:${PORTA}  (histórico em ${DB_ARQUIVO}, modelo em ${LLAMA})`)
  console.log(`Acesso remoto pelo Tailscale: ${remoto.ligado() ? 'ligado' : 'desligado'} (registro em ${remoto.registro})`)
})

// A pausa do Estúdio na plataforma é renovada daqui (ver vigiarEstudio).
const vigia = setInterval(vigiarEstudio, 20_000)
vigia.unref?.()

const sair = () => { servidor.close(); central.fechar(); db.fechar(); estudio.fechar(); caixa.fechar(); voz.desligar(); process.exit(0) }
process.on('SIGINT', sair)
process.on('SIGTERM', sair)
