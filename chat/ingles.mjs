// Inglês conversacional v2 (ver INGLES-V2.md): cenas repetidas em três níveis, baralho dos próprios erros,
// conversa livre com memória (Sam), banco de histórias STAR, meta e sequência, medição e prova do mês.
//
// Uma fala do aluno passa por três passos, todos neste PC:
//   1. ouvir      o áudio vira texto (Parakeet pelo motor de voz; sem ele, Whisper pelo FFmpeg)
//   2. responder  o modelo de texto, no papel da cena, responde (em tempo real, frase por frase na voz)
//   3. corrigir   o mesmo modelo, agora como professor, devolve a correção em JSON; o código confere
// A resposta vem antes da correção de propósito: a conversa segue enquanto a correção é calculada.
//
// As regras puras estão em ingles-trilha.mjs (o que abre, a próxima passada), ingles-baralho.mjs (repetição
// espaçada e comparação da fala), ingles-progresso.mjs (formato, meta, sequência, pontos) e ingles-modelo.mjs
// (o que vai para o modelo). Este arquivo junta tudo: transcrição, sessões em memória e as rotas.
//
// O progresso fica num JSON ao lado do banco do chat (é do dono: conferir só por contagens). A conversa de
// uma passada fica só na memória, até concluir ou sair.

import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FERRAMENTAS, FFMPEG } from '../estudio/config.mjs'
import { compararFala, normalizarFrase, porCaixa, responderItem, somarDias, vencidos, adicionarAoBaralho } from './ingles-baralho.mjs'
import { CURSO, NIVEIS, missaoPorId } from './ingles-curso.mjs'
import {
  ESQUEMA_DA_CORRECAO, ESQUEMA_DA_DICA, ESQUEMA_DA_MEMORIA, ESQUEMA_DA_PROVA, ESQUEMA_DO_COMO_DIZER, RITMO,
  conferirErros, instrucaoDoEntrevistador, instrucaoDoParceiro, instrucaoDoSam, lerCorrecao, lerFatos, lerJson,
  pareceperdido, pedidoComoDizer, pedidoDeCorrecao, pedidoDeDica, pedidoDeMemoria, pedidoDeProva, perguntaRepetida, perguntasDe,
} from './ingles-modelo.mjs'
import {
  AJUSTES_PADRAO, LIMITES, METAS_MIN, MODOS_DE_CORRECAO, SEG_POR_RESPOSTA_DE_BARALHO, TETO_PASSADA_SEG, TIPOS, VELOCIDADES, XP_BARALHO, XP_CONSERTO,
  alvosDaSemana, contarPalavras, diaLocal, limparProgresso, marcoDeSequencia, metaDoDia, metricasDaPassada, patente, segundaDe, sequencia, tresErros, xpDaPassada, xpDaVoz,
} from './ingles-progresso.mjs'
import { AQUECIMENTO, NIVEIS_DE_CENA, SEMANAS, abertas, niveisAbertos, proximaDepois, proximasPassadas, semanaAberta, semanaAtual, semanaDaMissao, semanasFechadas, sugerirNivel } from './ingles-trilha.mjs'
import { TAXA_ENTRADA, VOZES, VOZ_PADRAO, dividirFrases, floatParaPcm16, paraFala, pcm16ParaFloat, soPreenchimento, vozPorId, wav } from './voz.mjs'

// O que os testes e o resto do chat importam daqui.
export { abertas, niveisAbertos, proximasPassadas, sugerirNivel, SEMANAS, AQUECIMENTO, NIVEIS_DE_CENA } from './ingles-trilha.mjs'
export { compararFala, adicionarAoBaralho, responderItem, vencidos, INTERVALOS } from './ingles-baralho.mjs'
export { limparProgresso, patente, sequencia, metaDoDia, alvosDaSemana, tresErros, metricasDaPassada, xpDaVoz, xpDaPassada, diaLocal, TIPOS, PATENTES } from './ingles-progresso.mjs'
export { instrucaoDoParceiro, instrucaoDoSam, instrucaoDoEntrevistador, pedidoDeCorrecao, lerCorrecao, ESQUEMA_DA_CORRECAO, RITMO, pareceperdido, perguntaRepetida, perguntasDe } from './ingles-modelo.mjs'

// ---------- conteúdo das cenas (ingles-cenas.mjs), com reserva para o que faltar ----------

const conteudo = await import('./ingles-cenas.mjs').catch(() => ({}))
const objeto = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
const textoCheio = (v) => typeof v === 'string' && v.trim() !== ''

export const SAM = {
  nome: 'Sam',
  papel: 'Sam, a friend of his who works in tech in Toronto. You are curious and easygoing, and you talk with him as an equal',
  abertura: "Hey, good to see you! How's your week been so far?",
  ...Object.fromEntries(Object.entries(objeto(conteudo.SAM)).filter(([k, v]) => ['nome', 'papel', 'abertura'].includes(k) && textoCheio(v))),
}

const ENTREVISTADORES_DE_RESERVA = [
  { papel: 'Andrea, a friendly engineering manager', estilo: 'warm and encouraging; asks open questions and lets him talk' },
  { papel: 'David, a director of engineering', estilo: 'direct and businesslike; cares about impact, numbers and ownership' },
  { papel: 'Priya, a senior staff engineer on the hiring panel', estilo: 'skeptical and fast; challenges vague claims and asks about trade-offs' },
]
export const ENTREVISTADORES = [0, 1, 2].map((i) => {
  const e = (Array.isArray(conteudo.ENTREVISTADORES) ? conteudo.ENTREVISTADORES : [])[i]
  return textoCheio(e?.papel) ? { papel: e.papel, estilo: textoCheio(e.estilo) ? e.estilo : ENTREVISTADORES_DE_RESERVA[i].estilo } : ENTREVISTADORES_DE_RESERVA[i]
})

const PERGUNTAS_DE_RESERVA = [
  "Tell me about a project you're really proud of.",
  'Tell me about a time you disagreed with a teammate. How did you handle it?',
  'Tell me about a mistake you made at work and what you learned from it.',
  'Tell me about a time you had to deliver under a tight deadline.',
  'Tell me about a time you improved something without being asked.',
  'Tell me about the most difficult technical problem you have solved.',
]
export const PERGUNTAS_COMPORTAMENTAIS = (() => {
  const lista = (Array.isArray(conteudo.PERGUNTAS_COMPORTAMENTAIS) ? conteudo.PERGUNTAS_COMPORTAMENTAIS : []).map((q) => (typeof q === 'string' ? q : q?.en ?? q?.pergunta)).filter(textoCheio)
  return lista.length ? lista : PERGUNTAS_DE_RESERVA
})()

const PROVA_DE_RESERVA = [
  { id: 'projeto', titulo: 'Um projeto seu', instrucao: 'Fale por 2 minutos sobre um projeto em que você trabalhou: o problema, o que você fez e o resultado.', tipo: 'monologo', segundos: 120 },
  { id: 'fim-de-semana', titulo: 'O último fim de semana', instrucao: 'Conte por 1 minuto e meio como foi o seu último fim de semana.', tipo: 'monologo', segundos: 90 },
  { id: 'recrutador', titulo: 'Três perguntas de recrutador', instrucao: 'Responda às três perguntas, uma de cada vez.', tipo: 'perguntas', segundos: 180, perguntas: ['Could you tell me a little about yourself?', 'Why are you looking for a new opportunity?', 'What are you looking for in your next role?'] },
]
export const PROVA = (() => {
  const tarefas = (Array.isArray(conteudo.PROVA?.tarefas) ? conteudo.PROVA.tarefas : [])
    .filter((t) => textoCheio(t?.id) && /^[\w-]{1,40}$/.test(t.id) && textoCheio(t.instrucao))
    .map((t) => ({ id: t.id, titulo: textoCheio(t.titulo) ? t.titulo : t.id, instrucao: t.instrucao, tipo: textoCheio(t.tipo) ? t.tipo : 'monologo', segundos: Number(t.segundos) > 0 ? Number(t.segundos) : 120, ...(Array.isArray(t.perguntas) ? { perguntas: t.perguntas.filter(textoCheio) } : {}) }))
  return { tarefas: tarefas.length ? tarefas : PROVA_DE_RESERVA }
})()

/** O conteúdo extra de uma cena: expressões, segredo (lacuna de informação) e o outro interlocutor do nível 2. */
export function cenaDe(m) {
  const c = objeto(objeto(conteudo.CENAS)[m.id])
  const expressoes = (Array.isArray(c.expressoes) ? c.expressoes : []).filter((e) => textoCheio(e?.en)).map((e) => ({ en: e.en.trim(), pt: textoCheio(e.pt) ? e.pt.trim() : '' }))
  return {
    // Sem expressões no conteúdo, valem as frases da missão (os desafios não têm).
    expressoes: (expressoes.length ? expressoes : m.frases.map((en) => ({ en, pt: '' }))).slice(0, 6),
    segredo: textoCheio(c.segredo) ? c.segredo.trim() : null,
    outro: textoCheio(c.outro?.papel) && textoCheio(c.outro?.abertura) ? { papel: c.outro.papel.trim(), abertura: c.outro.abertura.trim(), genero: ['f', 'm'].includes(c.outro.genero) ? c.outro.genero : null } : null,
  }
}

// ---------- voz do parceiro ----------

/** A voz por nível: 1 a escolhida por ele; 2 outra (americana, do outro gênero, se o conteúdo não disser); 3 britânica, do mesmo gênero. */
export function vozDoNivel(escolhida, nivel, genero = null) {
  const base = vozPorId(escolhida)
  if (nivel === 2) {
    const g = genero ?? (base.genero === 'f' ? 'm' : 'f')
    return (VOZES.find((v) => v.id !== base.id && v.sotaque === 'americano' && v.genero === g) ?? VOZES.find((v) => v.id !== base.id)).id
  }
  if (nivel === 3) {
    const britanicas = VOZES.filter((v) => v.sotaque === 'britânico')
    return (britanicas.find((v) => v.genero === base.genero && v.id !== base.id) ?? britanicas.find((v) => v.genero === base.genero) ?? britanicas[0]).id
  }
  return base.id
}

/** Velocidade da voz = fator do nível × ajuste do aluno (lento, normal, rápido) × ritmo do nível CEFR da cena, entre 0,7 e 1,3. */
export function velocidadeDaVoz(nivel, ajuste = 'normal', cefr = 'B2') {
  const v = (NIVEIS_DE_CENA[nivel]?.velocidade ?? 1) * (VELOCIDADES[ajuste] ?? 1) * (RITMO[cefr] ?? 1)
  return Math.round(Math.min(1.3, Math.max(0.7, v)) * 100) / 100
}

// ---------- ouvir (fala para texto, caminho de reserva pelo Whisper) ----------

const PASTA_DE_VOZ = path.join(FERRAMENTAS, 'whisper')
// Modelos só de inglês: pequenos o bastante para o processador, sem disputar a placa com o modelo de texto.
// Medido em 18/12/2026 neste PC, frase de 6 a 8 s: small.en 2,1–2,5 s; base.en 0,9–1,0 s; o turbo levava 7–9 s.
const MODELOS_DE_VOZ = { preciso: 'ggml-small.en.bin', rapido: 'ggml-base.en.bin' }
const noFiltro = (p) => p.replaceAll('\\', '/').replace(':', '\\:')

export function modeloDeVoz(modo = 'preciso') {
  const ordem = modo === 'rapido' ? ['rapido', 'preciso'] : ['preciso', 'rapido']
  for (const m of ordem) { const p = path.join(PASTA_DE_VOZ, MODELOS_DE_VOZ[m]); if (fs.existsSync(p)) return p }
  return null
}

/** Transcreve um arquivo de áudio em inglês. Devolve { ok, texto, ms } ou { ok: false, erro }. */
export function ouvir(arquivo, { modo = 'preciso', limiteMs = 60_000 } = {}) {
  return new Promise((resolve) => {
    const modelo = modeloDeVoz(modo)
    if (!FFMPEG || !fs.existsSync(FFMPEG)) return resolve({ ok: false, erro: 'O FFmpeg não está instalado neste PC.' })
    if (!modelo) return resolve({ ok: false, erro: `O modelo de voz em inglês não está em ${PASTA_DE_VOZ}.` })
    const destino = `${arquivo}.txt`
    fs.rmSync(destino, { force: true })
    const filtro = `whisper=model='${noFiltro(modelo)}':language=en:queue=30:format=text:destination='${noFiltro(destino)}':use_gpu=false`
    const t0 = Date.now()
    const p = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', arquivo, '-vn', '-af', filtro, '-f', 'null', '-'], { windowsHide: true })
    let erro = ''
    p.stderr.on('data', (d) => { erro += d })
    const relogio = setTimeout(() => p.kill(), limiteMs)
    const fim = (r) => { clearTimeout(relogio); fs.rmSync(destino, { force: true }); resolve(r) }
    p.on('error', (e) => fim({ ok: false, erro: `Não consegui rodar o FFmpeg: ${e.message}` }))
    p.on('close', (codigo) => {
      const texto = fs.existsSync(destino) ? fs.readFileSync(destino, 'utf8').replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim() : ''
      if (codigo !== 0) return fim({ ok: false, erro: `Não consegui ler o áudio. ${erro.trim().split('\n').at(-1) ?? ''}`.trim() })
      if (!texto) return fim({ ok: false, erro: 'Não ouvi nada. Fale mais perto do microfone e tente de novo.' })
      fim({ ok: true, texto, ms: Date.now() - t0 })
    })
  })
}

// ---------- serviço ----------

const TEMPO_LIVRE_SEG = 10 * 60
const LIMITE_DA_RODADA = { 1: 180, 2: 120, 3: 90 }
const FOLGA_DA_RODADA_SEG = 15
const umDecimo = (v) => Math.round(v * 10) / 10

export function criarIngles({ arquivo, prepararModelo, conversar, voz = null, agora = () => new Date(), pastaTemp = os.tmpdir() }) {
  const sessoes = new Map() // id -> passada em andamento
  const concluidas = new Map() // id -> { quando, consertados, expira }: para os consertos da revisão do fim
  const consertadosDoDia = { dia: '', chaves: new Set() }
  let ultimoAquecimento = 0

  const hoje = () => diaLocal(agora())
  const ler = () => { try { return limparProgresso(JSON.parse(fs.readFileSync(arquivo, 'utf8')), { hoje: hoje() }) } catch { return limparProgresso(null, { hoje: hoje() }) } }
  const gravar = (p) => { const limpo = limparProgresso(p, { hoje: hoje() }); fs.writeFileSync(`${arquivo}.novo`, JSON.stringify(limpo, null, 1)); fs.renameSync(`${arquivo}.novo`, arquivo); return limpo }

  /** O registro de hoje, criado com a meta que vale agora. */
  function diaDe(p, dia = hoje()) {
    p.dias[dia] ??= { xp: 0, falas: 0, vozSeg: 0, sessaoSeg: 0, baralho: 0, metaMin: p.ajustes.metaMin }
    return p.dias[dia]
  }

  function pontuar(p, xp, { falas = 0, vozSeg = 0, sessaoSeg = 0, baralho = 0 } = {}) {
    const d = diaDe(p)
    p.inicio ??= agora().toISOString()
    p.xp += xp
    d.xp += xp
    d.falas += falas
    d.vozSeg = umDecimo(d.vozSeg + vozSeg)
    d.sessaoSeg += Math.round(sessaoSeg)
    d.baralho += baralho
  }

  const metaHoje = (p) => metaDoDia(p.dias[hoje()], p.ajustes.metaMin)
  const sequenciaDe = (p) => sequencia(p.dias, hoje(), { metaMin: p.ajustes.metaMin })

  /** Comemoração de sequência ainda não feita (3, 7, 14, 30 dias). Atualiza `celebrados` em p. */
  function marcosDeSequencia(p) {
    const seq = sequenciaDe(p)
    const { marco, celebrado } = marcoDeSequencia(seq.dias, p.celebrados.sequencia)
    p.celebrados.sequencia = celebrado
    return marco && seq.hojeConta ? [{ tipo: 'sequencia', dias: marco, texto: `${marco} dias seguidos!` }] : []
  }

  function resumo(p) {
    const livres = abertas(p)
    const d = p.dias[hoje()]
    return {
      xp: p.xp, patente: patente(p.xp), sequencia: sequenciaDe(p),
      hoje: { xp: d?.xp ?? 0, falas: d?.falas ?? 0, vozSeg: d?.vozSeg ?? 0, sessaoSeg: d?.sessaoSeg ?? 0, baralho: d?.baralho ?? 0, meta: metaHoje(p) },
      abertas: [...livres],
      niveisAbertos: Object.fromEntries([...livres].map((id) => [id, niveisAbertos(p, id, livres)])),
      niveis: Object.values(p.missoes).reduce((s, m) => s + m.nivel, 0),
      feitas: Object.values(p.missoes).filter((m) => m.nivel > 0).length,
      semanaAtual: semanaAtual(p).numero,
      semanasFechadas: semanasFechadas(p),
      alvos: alvosDaSemana(p.erros, hoje()),
      baralho: { total: p.baralho.length, vencidos: vencidos(p.baralho, hoje()).length },
    }
  }

  // ---------- modelo ----------

  /** Uma resposta inteira do modelo. Devolve { ok, texto } ou { ok: false, status, erro }. */
  async function completar(mensagens, { maxTokens, extra, signal }) {
    const modelo = await prepararModelo()
    if (!modelo.ok) return modelo
    let texto = ''
    try {
      for await (const pedaco of conversar({ url: modelo.url, modelo: modelo.modelo, mensagens, pensar: false, maxTokens, extra, signal })) if (pedaco.tipo === 'texto') texto += pedaco.delta
    } catch (e) { return { ok: false, status: e.status === 503 ? 503 : 502, erro: e.message } }
    return { ok: true, texto }
  }

  /** Uma resposta em JSON, presa a um esquema. Devolve { ok, json } ou { ok: false, status, erro }. */
  async function completarJson(mensagens, esquema, nome, { maxTokens = 400, temperature = 0.2, signal } = {}) {
    const r = await completar(mensagens, { maxTokens, signal, extra: { temperature, response_format: { type: 'json_schema', json_schema: { name: nome, strict: true, schema: esquema } } } })
    if (!r.ok) return r
    const j = lerJson(r.texto)
    return j ? { ok: true, json: j } : { ok: false, status: 502, erro: 'o modelo não devolveu uma resposta legível' }
  }

  /** Carrega o modelo e a voz antes da primeira fala (a lição começa pelo baralho, enquanto isso). */
  function aquecer() {
    if (voz?.disponivel().conversa) voz.aquecer().catch(() => null)
    if (Date.now() - ultimoAquecimento < 5 * 60_000) return false
    ultimoAquecimento = Date.now()
    ;(async () => {
      const m = await prepararModelo()
      if (!m.ok) return
      try { for await (const pedaco of conversar({ url: m.url, modelo: m.modelo, mensagens: [{ role: 'user', content: 'Hi' }], pensar: false, maxTokens: 1 })) void pedaco } catch { /* só aquecer */ }
    })().catch(() => null)
    return true
  }

  // ---------- sessões ----------

  const minimoDaSessao = (s) => (s.tipo === 'cena' ? s.missao.turnos : s.tipo === 'livre' ? 6 : 2)

  /** A conversa deve fechar agora? Cena: tarefas feitas ou turnos+2 falas. Livre: 10 min. História: depois do seguimento. */
  function deveEncerrar(s) {
    if (s.tipo === 'cena') return s.objetivos.size >= 3 || s.falas + 1 >= s.missao.turnos + 2
    if (s.tipo === 'livre') return (agora().getTime() - s.inicio) / 1000 >= TEMPO_LIVRE_SEG
    return s.falas >= 1
  }

  function instrucaoDaSessao(s, { batePapo, perdido }) {
    const perguntasFeitas = s.perguntas.slice(-10)
    const encerrar = deveEncerrar(s)
    if (s.tipo === 'livre') return { texto: instrucaoDoSam({ sam: SAM, fatos: s.fatos, perguntasFeitas, encerrar, perdido, batePapo }), encerrar }
    if (s.tipo === 'historia') return { texto: instrucaoDoEntrevistador({ entrevistador: s.entrevistador, pergunta: s.pergunta, fase: s.falas === 0 ? 'seguimento' : 'fim', batePapo }), encerrar }
    return { texto: instrucaoDoParceiro(s.missao, { batePapo, nivel: s.nivel, cena: s.cena, perguntasFeitas, feitos: [...s.objetivos].sort(), encerrar, perdido }), encerrar }
  }

  const estadoDaSessao = (s) => ({
    falas: s.falas, minimo: minimoDaSessao(s), objetivos: [...s.objetivos].sort(), tarefas: s.tipo === 'cena' ? 3 : 0, minimoTarefas: s.minimoTarefas,
    podeConcluir: s.falas >= 1, passaria: passouNaSessao(s), aCorrigir: s.pendentes.length, dicasRestantes: Math.max(0, s.dicasMax - s.dicas),
    cortes: s.cortes, vozSeg: umDecimo(s.vozSeg), palavras: s.palavras, encerrando: s.encerrou,
  })

  function passouNaSessao(s) {
    if (s.tipo === 'cena') return s.objetivos.size >= s.minimoTarefas
    if (s.tipo === 'livre') return s.falas >= 6
    return s.falas >= 2 && dentroDoTempo(s)
  }
  const dentroDoTempo = (s) => Boolean(s.monologoEm) && (s.monologoEm - s.inicio) / 1000 <= s.tempoLimiteSeg + FOLGA_DA_RODADA_SEG

  function novaSessao(p, dados) {
    limparSessoes()
    const id = crypto.randomBytes(9).toString('hex')
    const s = {
      id, missao: null, nivel: null, cena: null, historia: null, rodada: null, fatos: [], entrevistador: null, pergunta: null,
      falas: 0, objetivos: new Set(), minimoTarefas: 0, niveis: [], erros: [], pendentes: [], ultimaFala: 0, corrigindo: null, turno: null, gerando: false,
      tocada: Date.now(), inicio: agora().getTime(), vozSeg: 0, palavras: 0, dicas: 0, dicasMax: 0, comoSeDiz: 0, ajudas: 0, cortes: 0,
      consertados: new Set(), perguntasRepetidas: 0, perdido: false, encerrou: false, alvos: alvosDaSemana(p.erros, hoje()), modo: p.ajustes.correcao,
      tempoLimiteSeg: null, monologoEm: null, registrado: false, concluindo: false,
      ...dados,
    }
    s.historico = [{ papel: 'assistant', texto: s.abertura }]
    s.perguntas = perguntasDe(s.abertura)
    sessoes.set(id, s)
    // A voz e o reconhecimento levam ~2 s para carregar: começam agora, enquanto ele lê a cena.
    if (voz?.disponivel().conversa) voz.aquecer().catch(() => null)
    return s
  }

  /** Fecha a passada no progresso (uma vez só): tempo de lição (teto de 20 min) e as contagens de qualidade do tutor. */
  function registrarFim(s, p) {
    if (s.registrado) return 0
    s.registrado = true
    const duracao = Math.min(TETO_PASSADA_SEG, Math.max(0, Math.round((agora().getTime() - s.inicio) / 1000)))
    pontuar(p, 0, { sessaoSeg: duracao })
    p.metricas.cortes += s.cortes
    p.metricas.dicas += s.dicas
    p.metricas.comoSeDiz += s.comoSeDiz
    p.metricas.perguntasRepetidas += s.perguntasRepetidas
    return duracao
  }

  function encerrar(id) {
    const s = sessoes.get(id)
    if (!s) return
    s.turno?.controle.abort()
    s.corrigindo?.abort()
    sessoes.delete(id)
    // Passada abandonada (saiu, fechou a página, ficou parada): o tempo de lição conta do mesmo jeito.
    if (!s.registrado) { try { const p = ler(); registrarFim(s, p); gravar(p) } catch { /* o arquivo voltou a ser lido na próxima */ } }
  }
  function limparSessoes() {
    const limite = Date.now() - 3 * 3600_000
    for (const [id, s] of sessoes) if (s.tocada < limite) encerrar(id)
    while (sessoes.size > 30) encerrar(sessoes.keys().next().value)
    for (const [id, c] of concluidas) if (c.expira < Date.now()) concluidas.delete(id)
  }

  /** A própria voz que chegou ao servidor: soma no dia (meta e pontos) e na passada. */
  function registrarVoz(s, segundos) {
    if (!(segundos > 0)) return 0
    const xp = xpDaVoz(segundos)
    const p = ler()
    pontuar(p, xp, { vozSeg: segundos })
    gravar(p)
    if (s) s.vozSeg += segundos
    return xp
  }

  /**
   * A resposta do parceiro a uma fala, aos pedaços (aoTexto). Só depois que a resposta veio inteira a fala
   * conta e entra na fila de correção; se falhar, a fala sai do histórico e o aluno pode tentar de novo.
   */
  async function gerarResposta(s, fala, { url, modelo, signal, batePapo = false, aoTexto, perdido }) {
    s.gerando = true
    if (s.tipo === 'historia' && s.falas === 0 && !s.monologoEm) s.monologoEm = agora().getTime()
    s.historico.push({ papel: 'user', texto: fala })
    const perdidoAgora = perdido ?? (s.perdido || pareceperdido(fala))
    const { texto: sistema, encerrar: encerrando } = instrucaoDaSessao(s, { batePapo, perdido: perdidoAgora })
    const mensagens = [{ role: 'system', content: sistema }, ...s.historico.slice(-24).map((h) => ({ role: h.papel, content: h.texto }))]
    let resposta = ''
    try {
      for await (const pedaco of conversar({ url, modelo, mensagens, pensar: false, maxTokens: 200, signal })) {
        if (pedaco.tipo === 'texto') { resposta += pedaco.delta; aoTexto?.(pedaco.delta) }
      }
      resposta = resposta.trim()
      if (!resposta) throw new Error('o modelo não respondeu')
    } catch (e) {
      s.historico.pop()
      throw e
    } finally {
      s.gerando = false
    }
    s.historico.push({ papel: 'assistant', texto: resposta })
    s.falas++
    s.palavras += contarPalavras(fala)
    s.perdido = false
    if (encerrando) s.encerrou = true
    for (const q of perguntasDe(resposta)) {
      if (perguntaRepetida(q, s.perguntas)) s.perguntasRepetidas++
      s.perguntas.push(q)
    }
    s.pendentes.push({ id: ++s.ultimaFala, fala, antes: s.historico.slice(0, -2) })
    return resposta
  }

  /**
   * Junta o texto que chega aos pedaços e manda cada frase pronta para a voz, uma de cada vez, na ordem.
   * Devolve o erro da voz (se houve) ao terminar: aí a página lê o texto com a voz do navegador.
   */
  function criarFalador({ vozId, velocidade, signal, aoAudio }) {
    let texto = ''
    let usado = 0
    let fila = Promise.resolve()
    let falhou = null
    const falarTrecho = (trecho) => {
      const limpo = paraFala(trecho)
      if (!limpo) return
      fila = fila.then(async () => {
        if (signal.aborted || falhou) return
        const r = await voz.falar(limpo, { voz: vozId, velocidade, signal, aoPedaco: aoAudio })
        if (!r.ok && !r.cancelado) falhou = r.erro ?? 'a voz falhou'
      })
    }
    return {
      adicionar(delta) {
        texto += delta
        const { prontas, resto } = dividirFrases(texto.slice(usado))
        for (const f of prontas) falarTrecho(f)
        usado = texto.length - resto.length
      },
      async terminar() {
        for (const f of dividirFrases(texto.slice(usado), { fim: true }).prontas) falarTrecho(f)
        usado = texto.length
        await fila
        return falhou
      },
    }
  }

  const escolherVoz = (id) => (VOZES.some((v) => v.id === id) ? id : VOZ_PADRAO)
  const escolherVelocidade = (v) => VELOCIDADES[v] ?? Math.min(1.3, Math.max(0.7, Number(v) || 1))
  const juntar = (pedacos) => { const total = new Float32Array(pedacos.reduce((n, p) => n + p.length, 0)); let i = 0; for (const p of pedacos) { total.set(p, i); i += p.length } return total }

  /** O que a página precisa saber da voz: o que está instalado e quais vozes existem. */
  function vozDaPagina() {
    const motor = voz?.disponivel() ?? { ouvir: false, falar: false, conversa: false }
    const whisper = Boolean(FFMPEG && fs.existsSync(FFMPEG) && modeloDeVoz())
    return {
      pronta: whisper || Boolean(motor.ouvir),
      rapido: fs.existsSync(path.join(PASTA_DE_VOZ, MODELOS_DE_VOZ.rapido)),
      preciso: fs.existsSync(path.join(PASTA_DE_VOZ, MODELOS_DE_VOZ.preciso)),
      // Bate-papo: precisa ao menos de quem ouça. Sem a voz deste PC, a página lê com a do navegador.
      batePapo: whisper || Boolean(motor.ouvir),
      ouvirLocal: Boolean(motor.ouvir),
      falarLocal: Boolean(motor.falar),
      vozes: motor.falar ? VOZES.map(({ id, nome, sotaque, genero }) => ({ id, nome, sotaque, genero })) : [],
    }
  }

  /** Transcreve amostras a 16 kHz: pelo motor de voz se houver, senão pelo Whisper (via arquivo WAV). */
  async function transcrever(amostras) {
    if (voz?.disponivel().ouvir) {
      const r = await voz.ouvir(amostras, { vad: true })
      if (!r.ok) return { ok: false, erro: r.erro }
      return { ok: true, texto: r.semFala || soPreenchimento(r.texto) ? '' : r.texto, ms: r.ms }
    }
    const arq = path.join(pastaTemp, `ingles-fala-${crypto.randomBytes(6).toString('hex')}.wav`)
    fs.writeFileSync(arq, wav(amostras, TAXA_ENTRADA))
    try {
      const r = await ouvir(arq, { modo: 'rapido' })
      if (!r.ok) return r.erro?.startsWith('Não ouvi nada') ? { ok: true, texto: '', ms: 0 } : r
      return { ok: true, texto: soPreenchimento(r.texto) ? '' : r.texto, ms: r.ms }
    } finally { fs.rmSync(arq, { force: true }) }
  }

  /**
   * Bate-papo por voz: um áudio entra (PCM 16 bits, 16 kHz, mono), e sai um fluxo de eventos:
   *   ouvi {texto, ms, vozSeg, xp}   o que foi entendido, a duração da fala e os pontos da voz
   *   nada {motivo}                  não havia fala (ruído, tosse): a página volta a ouvir
   *   texto {delta}                  a resposta do parceiro, aos pedaços
   *   audio {taxa, pcm}              a voz do parceiro, aos pedaços (PCM 16 bits em base64), na ordem
   *   resposta {texto, estado, falaId, perdido}   a resposta inteira (a correção desta fala já pode ser pedida)
   *   fim {vozFalhou?}               acabou; com vozFalhou, a página lê o texto com a voz do navegador
   *   erro {erro}
   * Uma fala nova corta a resposta anterior que ainda estiver sendo gerada. A voz e a velocidade são as da
   * passada (por nível); quando ele parece perdido, o parceiro fala um pouco mais devagar.
   */
  async function conversarPorVoz(req, res, url, { json, seguranca }) {
    const s = sessoes.get(String(url.searchParams.get('sessao') ?? ''))
    if (!s) return json(res, 404, { erro: 'Esta conversa não existe mais. Comece a passada de novo.' })
    s.tocada = Date.now()
    const audio = await lerAudio(req, 2 * 1024 * 1024)
    if (audio.length < TAXA_ENTRADA * 2 * 0.2) return json(res, 422, { erro: 'Fala curta demais.' })
    const segundos = audio.length / (TAXA_ENTRADA * 2)

    // A fala nova manda: corta a resposta anterior e a correção em andamento.
    if (s.turno) { s.turno.controle.abort(); await s.turno.promessa.catch(() => null) }
    s.corrigindo?.abort()
    const controle = new AbortController()
    let terminou
    s.turno = { controle, promessa: new Promise((r) => { terminou = r }) }

    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no', ...seguranca })
    const evento = (nome, dado) => { if (!res.writableEnded) res.write(`event: ${nome}\ndata: ${JSON.stringify(dado)}\n\n`) }
    res.on('close', () => { if (!res.writableFinished) controle.abort() })
    try {
      const ouvido = await transcrever(pcm16ParaFloat(audio))
      if (controle.signal.aborted) return
      if (!ouvido.ok) return evento('erro', { erro: ouvido.erro })
      const fala = ouvido.texto.replace(/\s+/g, ' ').trim().slice(0, 1200)
      if (!fala) return evento('nada', { motivo: 'Não ouvi fala nesse trecho.' })
      const xp = registrarVoz(s, segundos)
      evento('ouvi', { texto: fala, ms: ouvido.ms, vozSeg: umDecimo(segundos), xp })

      const modelo = await prepararModelo()
      if (!modelo.ok) return evento('erro', { erro: modelo.erro })
      const perdido = s.perdido || pareceperdido(fala)
      const comVoz = Boolean(voz?.disponivel().falar)
      const velocidade = Math.max(0.7, s.velocidade * (perdido ? 0.9 : 1))
      const falador = comVoz
        ? criarFalador({ vozId: s.voz, velocidade, signal: controle.signal, aoAudio: (amostras, taxa) => evento('audio', { taxa, pcm: floatParaPcm16(amostras).toString('base64') }) })
        : null
      let resposta
      try {
        resposta = await gerarResposta(s, fala, { url: modelo.url, modelo: modelo.modelo, signal: controle.signal, batePapo: true, perdido, aoTexto: (d) => { evento('texto', { delta: d }); falador?.adicionar(d) } })
      } catch (e) {
        return evento('erro', { erro: controle.signal.aborted ? 'Resposta interrompida.' : `O modelo falhou: ${e.message}` })
      }
      evento('resposta', { texto: resposta, estado: estadoDaSessao(s), falaId: s.pendentes.at(-1)?.id, perdido })
      const vozFalhou = falador ? await falador.terminar() : 'sem voz neste PC'
      evento('fim', vozFalhou ? { vozFalhou } : {})
    } finally {
      if (s.turno?.controle === controle) s.turno = null
      terminou()
      res.end()
    }
  }

  async function lerAudio(req, maximo = 6 * 1024 * 1024) {
    const partes = []
    let tamanho = 0
    for await (const p of req) {
      tamanho += p.length
      if (tamanho > maximo) throw Object.assign(new Error('Gravação grande demais.'), { status: 413 })
      partes.push(p)
    }
    return Buffer.concat(partes)
  }

  // ---------- o que as telas recebem ----------

  const missaoPublica = ({ cenario, ...m }) => m // o cenário é instrução para o modelo
  const itemPublico = ({ resp, ...i }) => i
  const semanaPublica = (s, p) => ({ numero: s.numero, unidade: s.unidade, titulo: s.titulo, trilha: s.trilha, missoes: s.missoes, desafio: s.desafio, aberta: semanaAberta(p, s.numero), fechada: (p.missoes[s.desafio]?.nivel ?? 0) >= 2 })

  function painel(p) {
    const estagios = CURSO.estagios.map((e) => ({ ...e, unidades: e.unidades.map((u) => ({ ...u, missoes: u.missoes.map(missaoPublica) })) }))
    return {
      curso: { titulo: CURSO.titulo, meta: CURSO.meta, estagios },
      trilha: { aquecimento: AQUECIMENTO, semanas: SEMANAS.map((s) => semanaPublica(s, p)) },
      niveis: NIVEIS_DE_CENA,
      progresso: {
        versao: 2, missoes: p.missoes, erros: p.erros.slice(-40).reverse(), inicio: p.inicio, ajustes: p.ajustes,
        historias: p.historias, memoria: { total: p.memoria.fatos.length }, provas: p.provas.length,
      },
      resumo: resumo(p),
      voz: vozDaPagina(),
      prova: PROVA,
    }
  }

  function hojeDe(p) {
    const s = semanaAtual(p)
    const ultimaProva = p.provas.at(-1)?.quando ?? null
    return {
      baralho: vencidos(p.baralho, hoje(), 6).map(itemPublico),
      passadas: proximasPassadas(p),
      semana: { numero: s.numero, unidade: s.unidade, titulo: s.titulo, trilha: s.trilha },
      meta: metaHoje(p),
      sequencia: sequenciaDe(p),
      alvos: alvosDaSemana(p.erros, hoje()),
      ajustes: p.ajustes,
      provaDevida: !ultimaProva || ultimaProva.slice(0, 10) <= somarDias(hoje(), -28),
    }
  }

  function progressoDe(p) {
    // Minutos de voz e de lição por semana (últimas 8), pelos dias; ppm e erros por 100 palavras, pelas passadas.
    const semanas = []
    let inicio = segundaDe(somarDias(hoje(), -7 * 7))
    for (let i = 0; i < 8; i++, inicio = somarDias(inicio, 7)) {
      const fim = somarDias(inicio, 6)
      const dias = Object.entries(p.dias).filter(([d]) => d >= inicio && d <= fim).map(([, v]) => v)
      const passadas = p.passadas.filter((x) => x.tipo !== 'prova' && x.quando.slice(0, 10) >= inicio && x.quando.slice(0, 10) <= fim)
      const voz = passadas.reduce((a, x) => a + x.vozSeg, 0)
      const palavras = passadas.reduce((a, x) => a + x.palavras, 0)
      semanas.push({
        inicio, vozMin: umDecimo(dias.reduce((a, d) => a + d.vozSeg, 0) / 60), sessaoMin: umDecimo(dias.reduce((a, d) => a + d.sessaoSeg, 0) / 60),
        passadas: passadas.length, ...metricasDaPassada({ vozSeg: voz, palavras, erros: passadas.reduce((a, x) => a + x.erros, 0) }),
      })
    }
    const entrevista = SEMANAS.filter((s) => s.trilha === 'entrevista').map((s) => ({ numero: s.numero, titulo: s.titulo, niveis: s.missoes.map((id) => p.missoes[id]?.nivel ?? 0) }))
    return {
      semanas,
      tendencia: p.passadas.filter((x) => x.tipo !== 'prova').slice(-30).map((x) => ({ quando: x.quando, tipo: x.tipo, missao: x.missao, nivel: x.nivel, passou: x.passou, ...metricasDaPassada(x) })),
      provas: p.provas,
      prontidao: {
        historias: p.historias.length, historiasProntas: p.historias.filter((h) => h.nivel >= 3).length,
        semanasEntrevista: entrevista.map((s) => ({ ...s, pronta: s.niveis.every((n) => n >= 3) })),
        semanasProntas: entrevista.filter((s) => s.niveis.every((n) => n >= 3)).length,
      },
      metricas: p.metricas,
      totais: { passadas: p.passadas.length, vozMin: umDecimo(Object.values(p.dias).reduce((a, d) => a + d.vozSeg, 0) / 60), palavras: p.passadas.reduce((a, x) => a + x.palavras, 0) },
      prova: PROVA,
    }
  }

  // ---------- rotas ----------

  async function api(req, res, url, partes, { json, lerCorpo, seguranca }) {
    const [acao, sub] = partes
    const metodo = req.method
    const erro400 = (mensagem) => json(res, 400, { erro: mensagem })

    if (!acao && metodo === 'GET') return json(res, 200, painel(ler()))

    if (acao === 'hoje' && metodo === 'GET') {
      const aqueceu = url.searchParams.get('aquecer') === '1' ? aquecer() : false
      return json(res, 200, { ...hojeDe(ler()), aquecendo: aqueceu })
    }

    if (acao === 'progresso' && metodo === 'GET') return json(res, 200, progressoDe(ler()))

    if (acao === 'baralho' && !sub && metodo === 'GET') {
      const p = ler()
      const todos = vencidos(p.baralho, hoje())
      return json(res, 200, { vencidos: todos.slice(0, 50).map(itemPublico), totalVencidos: todos.length, total: p.baralho.length, porCaixa: porCaixa(p.baralho) })
    }

    if (acao === 'memoria' && metodo === 'GET' && !sub) return json(res, 200, { fatos: ler().memoria.fatos })
    if (acao === 'memoria' && metodo === 'DELETE' && sub != null) {
      if (!/^\d+$/.test(sub)) return erro400('Índice inválido.')
      const p = ler()
      const i = Number(sub)
      if (i >= p.memoria.fatos.length) return json(res, 404, { erro: 'Este fato não existe mais.' })
      p.memoria.fatos.splice(i, 1)
      return json(res, 200, { fatos: gravar(p).memoria.fatos })
    }

    if (acao === 'historias') {
      if (metodo === 'GET' && !sub) {
        const p = ler()
        return json(res, 200, { historias: p.historias, prontas: p.historias.filter((h) => h.nivel >= 3).length, limite: LIMITES.historias, rodadas: LIMITE_DA_RODADA, entrevistadores: ENTREVISTADORES.map((e) => e.papel) })
      }
      if (metodo === 'DELETE' && sub) {
        const p = ler()
        const i = p.historias.findIndex((h) => h.id === sub)
        if (i < 0) return json(res, 404, { erro: 'História não encontrada.' })
        p.historias.splice(i, 1)
        return json(res, 200, { ok: true, historias: gravar(p).historias })
      }
      if ((metodo === 'POST' && !sub) || (metodo === 'PUT' && sub)) {
        const corpo = await lerCorpo(req)
        const titulo = corpo.titulo === undefined && metodo === 'PUT' ? undefined : typeof corpo.titulo === 'string' ? corpo.titulo.replace(/\s+/g, ' ').trim() : null
        const notas = corpo.notas === undefined ? undefined : typeof corpo.notas === 'string' ? corpo.notas.trim() : null
        if (titulo === null || titulo === '' ) return erro400('Dê um título à história.')
        if (titulo && titulo.length > 120) return erro400('O título tem no máximo 120 caracteres.')
        if (notas === null) return erro400('As notas precisam ser texto.')
        if (notas && notas.length > 2000) return erro400('As notas têm no máximo 2.000 caracteres.')
        const p = ler()
        if (metodo === 'POST') {
          if (p.historias.length >= LIMITES.historias) return json(res, 409, { erro: `O banco já tem ${LIMITES.historias} histórias. Apague uma para cadastrar outra.` })
          const historia = { id: crypto.randomBytes(6).toString('hex'), titulo, notas: notas ?? '', nivel: 0, vezes: 0, ultima: null }
          p.historias.push(historia)
          return json(res, 201, { historia, historias: gravar(p).historias })
        }
        const historia = p.historias.find((h) => h.id === sub)
        if (!historia) return json(res, 404, { erro: 'História não encontrada.' })
        if (titulo === undefined && notas === undefined) return erro400('Nada para mudar: mande o título ou as notas.')
        if (titulo !== undefined) historia.titulo = titulo
        if (notas !== undefined) historia.notas = notas
        gravar(p)
        return json(res, 200, { historia })
      }
    }

    if (acao === 'ajustes' && metodo === 'PUT') {
      const corpo = await lerCorpo(req)
      const p = ler()
      const mudou = {}
      if ('correcao' in corpo) { if (!MODOS_DE_CORRECAO.includes(corpo.correcao)) return erro400('Correção: use suave, padrao ou rigoroso.'); mudou.correcao = corpo.correcao }
      if ('velocidade' in corpo) { if (!(corpo.velocidade in VELOCIDADES)) return erro400('Velocidade: use lento, normal ou rapido.'); mudou.velocidade = corpo.velocidade }
      if ('voz' in corpo) { if (!VOZES.some((v) => v.id === corpo.voz)) return erro400('Esta voz não existe.'); mudou.voz = corpo.voz }
      if ('maosLivres' in corpo) { if (typeof corpo.maosLivres !== 'boolean') return erro400('Mãos livres: verdadeiro ou falso.'); mudou.maosLivres = corpo.maosLivres }
      if ('metaMin' in corpo) { if (!METAS_MIN.includes(corpo.metaMin)) return erro400(`Meta: ${METAS_MIN.join(', ')} minutos.`); mudou.metaMin = corpo.metaMin }
      if (!Object.keys(mudou).length) return erro400('Nada para ajustar.')
      Object.assign(p.ajustes, mudou)
      // A meta nova já vale para hoje; os dias passados ficam com a meta que tinham.
      if (mudou.metaMin && p.dias[hoje()]) p.dias[hoje()].metaMin = mudou.metaMin
      const salvo = gravar(p)
      return json(res, 200, { ajustes: salvo.ajustes, meta: metaHoje(salvo) })
    }

    if (acao === 'ouvir' && metodo === 'POST') {
      const audio = await lerAudio(req)
      if (audio.length < 2000) return json(res, 422, { erro: 'Gravação curta demais. Segure o botão enquanto fala.' })
      const s = sessoes.get(String(url.searchParams.get('sessao') ?? '')) ?? null
      if (s) s.tocada = Date.now()
      // A página nova manda PCM de 16 bits a 16 kHz; a antiga, o que o gravador do navegador fizer (webm, ogg).
      const pcm = url.searchParams.get('formato') === 'pcm16'
      const segundos = pcm ? audio.length / (TAXA_ENTRADA * 2) : 0
      const responder = (r) => {
        if (!r.ok) return json(res, 422, { erro: r.erro })
        return json(res, 200, { texto: r.texto, ms: r.ms, vozSeg: umDecimo(segundos), xp: registrarVoz(s, segundos) })
      }
      if (pcm && voz?.disponivel().ouvir) {
        const r = await voz.ouvir(pcm16ParaFloat(audio))
        if (!r.ok) return json(res, 502, { erro: r.erro })
        return r.texto && !soPreenchimento(r.texto) ? responder(r) : json(res, 422, { erro: 'Não ouvi nada. Fale mais perto do microfone e tente de novo.' })
      }
      const arq = path.join(pastaTemp, `ingles-fala-${crypto.randomBytes(6).toString('hex')}.${pcm ? 'wav' : 'audio'}`)
      fs.writeFileSync(arq, pcm ? wav(pcm16ParaFloat(audio), TAXA_ENTRADA) : audio)
      try {
        return responder(await ouvir(arq, { modo: url.searchParams.get('modo') === 'rapido' ? 'rapido' : 'preciso' }))
      } finally { fs.rmSync(arq, { force: true }) }
    }

    if (acao === 'conversar' && metodo === 'POST') return conversarPorVoz(req, res, url, { json, seguranca })

    const soLeitura = ['hoje', 'progresso', 'memoria', 'historias', 'ajustes'].includes(acao) || (acao === 'baralho' && sub !== 'responder')
    if (metodo !== 'POST' || soLeitura) return json(res, 404, { erro: 'Rota não encontrada.' })
    const corpo = await lerCorpo(req)
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return erro400('Pedido inválido.')

    // A voz deste PC para os botões "Ouvir" (frases, correções, erros). Sem o motor, a página usa a do navegador.
    if (acao === 'falar') {
      if (!voz?.disponivel().falar) return json(res, 503, { erro: 'A voz deste PC não está instalada.' })
      const texto = paraFala(String(corpo.texto ?? '')).slice(0, 400)
      if (!texto) return erro400('Texto vazio.')
      const s = sessoes.get(String(corpo.sessao ?? ''))
      const pedacos = []
      let taxa = 24000
      const velocidade = s ? s.velocidade : Math.min(1.3, Math.max(0.7, (RITMO[corpo.nivel] ?? 1) * escolherVelocidade(corpo.velocidade)))
      const r = await voz.falar(texto, { voz: s ? s.voz : escolherVoz(corpo.voz), velocidade, aoPedaco: (a, t) => { pedacos.push(a); taxa = t } })
      if (!r.ok) return json(res, 502, { erro: r.erro ?? 'A voz falhou.' })
      res.writeHead(200, { 'content-type': 'audio/wav', 'cache-control': 'no-store', ...seguranca })
      return res.end(wav(juntar(pedacos), taxa))
    }

    if (acao === 'iniciar') return iniciar(res, corpo, { json, erro400 })

    if (acao === 'baralho' && sub === 'responder') {
      const id = String(corpo.id ?? '')
      const fala = typeof corpo.fala === 'string' ? corpo.fala.replace(/\s+/g, ' ').trim().slice(0, 600) : ''
      const veredito = corpo.veredito
      if (veredito != null && !['acertei', 'errei'].includes(veredito)) return erro400('Veredito: acertei ou errei.')
      if (!fala && !veredito) return erro400('Mande o que você disse (ou o veredito).')
      const p = ler()
      const item = p.baralho.find((i) => i.id === id)
      if (!item) return json(res, 404, { erro: 'Este item não está mais no baralho.' })
      const comparacao = fala ? compararFala(fala, item.certo, item.dito) : null
      const acertou = veredito ? veredito === 'acertei' : comparacao.acertou
      const dia = hoje()
      // Responder de novo no mesmo dia (ou corrigir o veredito) troca a resposta anterior: não conta duas vezes.
      const refazendo = item.resp?.dia === dia
      if (refazendo) {
        item.caixa = item.resp.caixa
        item.proxima = item.resp.proxima
        if (item.resp.acertou) item.acertos = Math.max(0, item.acertos - 1); else item.falhas = Math.max(0, item.falhas - 1)
      }
      const antes = { caixa: item.caixa, proxima: item.proxima }
      const jaPontuou = refazendo && item.resp.xp
      responderItem(item, acertou, dia)
      const xp = acertou && !jaPontuou ? XP_BARALHO : 0
      item.resp = { dia, acertou, caixa: antes.caixa, proxima: antes.proxima, xp: Boolean(jaPontuou || xp) }
      pontuar(p, xp, refazendo ? {} : { baralho: 1, sessaoSeg: SEG_POR_RESPOSTA_DE_BARALHO })
      const marcos = marcosDeSequencia(p)
      const salvo = gravar(p)
      return json(res, 200, { acertou, esperado: item.certo, dito: item.dito, semelhanca: comparacao?.semelhanca ?? null, caixa: item.caixa, proxima: item.proxima, xp, refeito: refazendo, meta: metaHoje(salvo), sequencia: sequenciaDe(salvo), marcos })
    }

    if (acao === 'comodizer') {
      const texto = typeof corpo.texto === 'string' ? corpo.texto.replace(/\s+/g, ' ').trim() : ''
      if (!texto) return erro400('Escreva em português o que você quer dizer.')
      if (texto.length > 300) return erro400('Escreva no máximo 300 caracteres.')
      const s = sessoes.get(String(corpo.sessao ?? '')) ?? null
      const r = await completarJson(pedidoComoDizer(texto, s?.historico ?? []), ESQUEMA_DO_COMO_DIZER, 'comodizer', { maxTokens: 200, temperature: 0.3 })
      const ingles = r.ok ? String(r.json.ingles ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) : ''
      if (!r.ok || !ingles) return json(res, r.status ?? 502, { erro: `Não consegui traduzir agora${r.erro ? `: ${r.erro}` : '.'}` })
      if (s) { s.comoSeDiz++; if (s.nivel === 3) s.ajudas++ } else { const p = ler(); p.metricas.comoSeDiz++; gravar(p) }
      const nota = String(r.json.nota ?? '').trim().slice(0, 200)
      return json(res, 200, { ingles, ...(nota ? { nota } : {}), contaAjuda: s?.nivel === 3 })
    }

    if (acao === 'consertar') {
      const certo = typeof corpo.certo === 'string' ? corpo.certo.trim().slice(0, 200) : ''
      const fala = typeof corpo.fala === 'string' ? corpo.fala.replace(/\s+/g, ' ').trim().slice(0, 600) : ''
      if (!certo || !fala) return erro400('Mande a forma certa e o que você disse.')
      const r = compararFala(fala, certo, typeof corpo.dito === 'string' ? corpo.dito : '')
      const id = String(corpo.sessao ?? '')
      const ativa = sessoes.get(id) ?? null
      const fechada = ativa ? null : concluidas.get(id) ?? null
      let xp = 0
      if (r.acertou) {
        const chave = normalizarFrase(certo)
        if (consertadosDoDia.dia !== hoje()) { consertadosDoDia.dia = hoje(); consertadosDoDia.chaves = new Set() }
        const guarda = ativa?.consertados ?? fechada?.consertados ?? consertadosDoDia.chaves
        if (!guarda.has(chave)) {
          guarda.add(chave)
          xp = XP_CONSERTO
          const p = ler()
          pontuar(p, xp)
          // Conserto da revisão do fim: a passada já foi gravada, então a conta dela sobe aqui.
          if (fechada) { const passada = p.passadas.findLast((x) => x.quando === fechada.quando); if (passada) passada.consertados++ }
          gravar(p)
        }
      }
      return json(res, 200, { acertou: r.acertou, semelhanca: r.semelhanca, xp, consertados: (ativa ?? fechada)?.consertados.size ?? null })
    }

    if (acao === 'prova') return prova(res, corpo, { json, erro400 })

    const s = sessoes.get(String(corpo.sessao ?? ''))
    if (!s) return json(res, 404, { erro: 'Esta conversa não existe mais. Comece a passada de novo.' })
    s.tocada = Date.now()

    if (acao === 'responder') {
      const fala = String(corpo.fala ?? '').replace(/\s+/g, ' ').trim().slice(0, s.tipo === 'historia' ? 8000 : 1200)
      if (!fala) return erro400('Fala vazia.')
      if (s.gerando || s.turno) return json(res, 409, { erro: 'Espere a resposta em andamento terminar.' })
      const modelo = await prepararModelo()
      if (!modelo.ok) return json(res, modelo.status ?? 503, { erro: modelo.erro })
      s.corrigindo?.abort() // a conversa passa na frente da correção
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', ...seguranca })
      const evento = (nome, dado) => { if (!res.writableEnded) res.write(`event: ${nome}\ndata: ${JSON.stringify(dado)}\n\n`) }
      const controle = new AbortController()
      res.on('close', () => { if (!res.writableFinished) controle.abort() })
      try {
        const resposta = await gerarResposta(s, fala, { url: modelo.url, modelo: modelo.modelo, signal: controle.signal, aoTexto: (d) => evento('texto', { delta: d }) })
        evento('fim', { texto: resposta, estado: estadoDaSessao(s), falaId: s.pendentes.at(-1)?.id })
      } catch (e) {
        evento('erro', { erro: controle.signal.aborted ? 'Resposta interrompida.' : `O modelo falhou: ${e.message}` })
      } finally {
        res.end()
      }
      return
    }

    if (acao === 'corrigir') return corrigir(res, s, { json })

    if (acao === 'dica') {
      if (s.dicas >= s.dicasMax) return json(res, 409, { erro: s.dicasMax ? 'As dicas desta passada acabaram.' : 'Nesta passada não há dicas.', restantes: 0 })
      const faltam = s.tipo === 'cena' ? ['a', 'b', 'c'].filter((o) => !s.objetivos.has(o)).map((o) => s.missao.objetivos['abc'.indexOf(o)]) : []
      const r = await completarJson(pedidoDeDica({ historico: s.historico, tarefasQueFaltam: faltam, cefr: s.missao?.nivel ?? 'B1' }), ESQUEMA_DA_DICA, 'dica', { maxTokens: 120, temperature: 0.5 })
      const dica = r.ok ? String(r.json.dica ?? '').replace(/\s+/g, ' ').trim().slice(0, 300) : ''
      if (!dica) return json(res, r.status ?? 502, { erro: `Não consegui uma dica agora${r.erro ? `: ${r.erro}` : '.'}` })
      s.dicas++
      s.ajudas++
      return json(res, 200, { dica, restantes: s.dicasMax - s.dicas })
    }

    if (acao === 'corte') {
      s.cortes++
      return json(res, 200, { cortes: s.cortes, sugerirApertar: s.cortes >= 2 })
    }

    // Saiu da passada: a conversa acaba aqui (corta resposta e correção em andamento); o tempo de lição conta.
    if (acao === 'sair') { encerrar(s.id); return json(res, 200, { ok: true }) }

    if (acao === 'concluir') return concluir(res, s, { json })

    return json(res, 404, { erro: 'Rota não encontrada.' })
  }

  // ---------- iniciar ----------

  function iniciar(res, corpo, { json, erro400 }) {
    const p = ler()
    const tipo = corpo.tipo ?? (corpo.missao ? 'cena' : null)
    const base = { voz: p.ajustes.voz }
    if (tipo === 'cena') {
      const m = missaoPorId(String(corpo.missao ?? ''))
      if (!m) return json(res, 404, { erro: 'Missão não encontrada.' })
      const niveis = niveisAbertos(p, m.id)
      if (!niveis.length) return json(res, 403, { erro: 'Esta missão ainda está fechada.' })
      if (corpo.nivel != null && ![1, 2, 3].includes(corpo.nivel)) return erro400('Nível: 1, 2 ou 3.')
      const sugerido = sugerirNivel(p, m.id)
      const nivel = corpo.nivel ?? (niveis.includes(sugerido) ? sugerido : niveis.at(-1))
      if (!niveis.includes(nivel)) return json(res, 403, { erro: `O nível ${nivel} desta missão ainda está fechado: passe no nível ${nivel - 1} antes.` })
      const cena = cenaDe(m)
      const cfg = NIVEIS_DE_CENA[nivel]
      const outro = nivel === 2 ? cena.outro : null
      const s = novaSessao(p, {
        tipo: 'cena', missao: m, nivel, cena, papel: outro?.papel ?? m.papel, abertura: outro?.abertura ?? m.abertura,
        voz: vozDoNivel(p.ajustes.voz, nivel, outro?.genero), velocidade: velocidadeDaVoz(nivel, p.ajustes.velocidade, m.nivel),
        dicasMax: cfg.dicas, minimoTarefas: cfg.minimoTarefas,
      })
      return json(res, 201, {
        sessao: s.id, tipo: 'cena', missao: m.id, titulo: m.titulo, nivel, nomeNivel: cfg.nome, cefr: m.nivel, desafio: m.desafio,
        papel: s.papel, abertura: s.abertura, voz: s.voz, velocidade: s.velocidade, dicas: cfg.dicas,
        expressoes: cena.expressoes, mostrarExpressoes: cfg.expressoes, tarefas: m.objetivos, minimoTarefas: cfg.minimoTarefas,
        cartao: cfg.cartao && s.modo !== 'suave', comoDizerContaAjuda: cfg.comoDizerContaAjuda, alvos: s.alvos, correcao: s.modo,
        semana: semanaDaMissao(m.id)?.numero ?? null, estado: estadoDaSessao(s),
      })
    }
    if (tipo === 'livre') {
      const s = novaSessao(p, {
        tipo: 'livre', papel: SAM.papel, abertura: SAM.abertura, fatos: p.memoria.fatos.slice(-20),
        voz: vozDoNivel(p.ajustes.voz, 1), velocidade: velocidadeDaVoz(2, p.ajustes.velocidade, 'B2'), dicasMax: 2, minimoTarefas: 0,
      })
      return json(res, 201, {
        sessao: s.id, tipo: 'livre', nome: SAM.nome, papel: s.papel, abertura: s.abertura, voz: s.voz, velocidade: s.velocidade, dicas: 2,
        expressoes: [], tarefas: [], tempoSugeridoSeg: TEMPO_LIVRE_SEG, cartao: false, lembra: s.fatos.length, estado: estadoDaSessao(s),
      })
    }
    if (tipo === 'historia') {
      const historia = p.historias.find((h) => h.id === String(corpo.historia ?? ''))
      if (!historia) return json(res, 404, { erro: 'História não encontrada.' })
      if (![1, 2, 3].includes(corpo.rodada)) return erro400('Rodada: 1, 2 ou 3.')
      const rodada = corpo.rodada
      const entrevistador = ENTREVISTADORES[rodada - 1]
      // A pergunta gira entre as comportamentais: a mesma história treina responder a perguntas diferentes.
      const semente = [...historia.id].reduce((a, c) => a + c.charCodeAt(0), 0)
      const pergunta = PERGUNTAS_COMPORTAMENTAIS[(semente + historia.vezes * 3 + rodada - 1) % PERGUNTAS_COMPORTAMENTAIS.length]
      const s = novaSessao(p, {
        tipo: 'historia', historia, rodada, entrevistador, pergunta, papel: entrevistador.papel, abertura: pergunta,
        voz: vozDoNivel(p.ajustes.voz, rodada), velocidade: velocidadeDaVoz(rodada, p.ajustes.velocidade, 'B2'),
        dicasMax: 0, minimoTarefas: 0, tempoLimiteSeg: LIMITE_DA_RODADA[rodada],
      })
      return json(res, 201, {
        sessao: s.id, tipo: 'historia', historia: historia.id, titulo: historia.titulo, rodada, papel: s.papel, abertura: pergunta, pergunta,
        voz: s.voz, velocidade: s.velocidade, dicas: 0, expressoes: [], tarefas: [], tempoLimiteSeg: s.tempoLimiteSeg, cartao: false, estado: estadoDaSessao(s),
      })
    }
    return erro400('Tipo de passada: cena, livre ou historia.')
  }

  // ---------- corrigir ----------

  /** Como a correção aparece: no nível 3, na conversa livre e na história, só no fim; nas cenas, conforme o modo. */
  const mostrarDe = (s) => (s.tipo !== 'cena' || s.nivel === 3 || s.modo === 'suave' ? 'fim' : 'agora')

  async function corrigir(res, s, { json }) {
    // As falas esperam numa fila, a mais antiga primeiro. A correção cede a vez à conversa: se uma resposta
    // está sendo gerada (ou começa no meio), ela volta para a fila e a página pede de novo depois.
    if (!s.pendentes.length) return json(res, 400, { erro: 'Não há fala para corrigir.' })
    if (s.gerando || s.turno || s.corrigindo) return json(res, 202, { adiado: true, estado: estadoDaSessao(s) })
    const pendente = s.pendentes.shift()
    const controle = new AbortController()
    s.corrigindo = controle
    let r
    try {
      r = await completar(pedidoDeCorrecao(s.tipo === 'cena' ? s.missao : null, pendente.antes, pendente.fala), {
        maxTokens: s.tipo === 'historia' ? 900 : 500, signal: controle.signal,
        extra: { temperature: 0.2, response_format: { type: 'json_schema', json_schema: { name: 'correcao', strict: true, schema: ESQUEMA_DA_CORRECAO } } },
      })
    } finally { if (s.corrigindo === controle) s.corrigindo = null }
    if (controle.signal.aborted) {
      if (sessoes.has(s.id)) s.pendentes.unshift(pendente)
      return json(res, 202, { adiado: true, estado: estadoDaSessao(s) })
    }
    const correcao = r.ok ? lerCorrecao(r.texto, pendente.fala) : { corrigido: pendente.fala, erros: [], melhor: '', objetivos: [], nivel: 3, perdido: false, limpo: true, semCorrecao: true }
    const novos = s.tipo === 'cena' ? correcao.objetivos.filter((o) => !s.objetivos.has(o)) : []
    for (const o of novos) s.objetivos.add(o)
    s.niveis.push(correcao.nivel)
    if (correcao.perdido) s.perdido = true
    const mostrar = mostrarDe(s)
    const erros = correcao.erros.map((e) => {
      const alvo = s.alvos.includes(e.tipo)
      return { ...e, alvo, digaCerto: mostrar === 'agora' && (s.modo === 'rigoroso' || alvo) }
    })
    const p = ler()
    pontuar(p, 0, { falas: 1 })
    for (const e of correcao.erros) { const item = { ...e, missao: s.missao?.id ?? s.tipo, quando: agora().toISOString() }; s.erros.push(item); p.erros.push(item) }
    const salvo = gravar(p)
    return json(res, 200, {
      falaId: pendente.id, fala: pendente.fala, correcao: { ...correcao, erros }, mostrar, perdido: correcao.perdido,
      novosObjetivos: novos, estado: estadoDaSessao(s), resumo: resumo(salvo), aviso: r.ok ? null : `Sem correção desta vez: ${r.erro}`,
    })
  }

  // ---------- concluir ----------

  async function concluir(res, s, { json }) {
    if (s.falas < 1) return json(res, 409, { erro: 'Fale pelo menos uma vez antes de concluir (ou saia da passada).', estado: estadoDaSessao(s) })
    if (s.concluindo) return json(res, 409, { erro: 'Esta passada já está sendo concluída.' })
    s.concluindo = true
    try {
      // Conversa livre: o que lembrar dele vem antes de ler o progresso, para a espera do modelo não segurar o arquivo.
      let fatosNovos = []
      let avisoMemoria = null
      if (s.tipo === 'livre' && s.falas >= 2) {
        const sabidos = ler().memoria.fatos
        const r = await completarJson(pedidoDeMemoria(s.historico, sabidos), ESQUEMA_DA_MEMORIA, 'memoria', { maxTokens: 300, temperature: 0.2 })
        if (r.ok) fatosNovos = lerFatos(r.json, sabidos)
        else avisoMemoria = `Não consegui guardar o que lembrar desta conversa: ${r.erro}`
      }
      if (!sessoes.has(s.id)) return json(res, 404, { erro: 'Esta conversa não existe mais.' })

      const p = ler()
      const quando = agora().toISOString()
      const antesAbertas = abertas(p)
      const antesFechadas = semanasFechadas(p)
      const passou = passouNaSessao(s)
      const marcos = []
      let nivel = s.nivel ?? 0
      let melhorAntes = null
      let melhorNivel = null
      if (s.tipo === 'cena') {
        const reg = p.missoes[s.missao.id] ?? { nivel: 0, vezes: 0, feita: null, ultima: null, falhas: {} }
        melhorAntes = reg.nivel
        if (passou) {
          reg.nivel = Math.max(reg.nivel, s.nivel)
          delete reg.falhas[s.nivel]
          delete reg.falhas[s.nivel + 1]
          reg.feita ??= quando
        } else reg.falhas[s.nivel] = (reg.falhas[s.nivel] ?? 0) + 1
        reg.vezes++
        reg.ultima = quando
        p.missoes[s.missao.id] = reg
        melhorNivel = reg.nivel
      } else if (s.tipo === 'historia') {
        nivel = s.rodada
        const h = p.historias.find((x) => x.id === s.historia.id)
        if (h) {
          melhorAntes = h.nivel
          if (passou) h.nivel = Math.max(h.nivel, s.rodada)
          h.vezes++
          h.ultima = quando
          melhorNivel = h.nivel
          if (melhorAntes < 3 && h.nivel >= 3) marcos.push({ tipo: 'historia', id: h.id, texto: 'História pronta para entrevista!' })
        }
      } else {
        nivel = 0
        p.memoria.fatos = [...p.memoria.fatos, ...fatosNovos].slice(-LIMITES.fatos)
      }

      // Os 3 erros principais vão para a revisão do fim e para o baralho.
      const anteriores = p.erros.filter((e) => e.quando < new Date(s.inicio).toISOString())
      const principais = tresErros(s.erros, { alvos: s.alvos, anteriores })
      let novosNoBaralho = 0
      for (const e of principais) {
        const r = adicionarAoBaralho(p.baralho, { ...e, origem: 'correcao', missao: s.missao?.id ?? s.tipo }, hoje(), quando)
        p.baralho = r.baralho
        if (r.novo) novosNoBaralho++
      }

      const xp = xpDaPassada({ tipo: s.tipo, nivel: s.tipo === 'historia' ? s.rodada : s.nivel, passou })
      pontuar(p, xp)
      const duracao = registrarFim(s, p)
      const metricas = metricasDaPassada({ vozSeg: s.vozSeg, palavras: s.palavras, erros: s.erros.length })
      p.passadas.push({
        quando, tipo: s.tipo, missao: s.missao?.id ?? null, nivel: s.tipo === 'historia' ? s.rodada : s.nivel ?? 0, historia: s.historia?.id ?? null,
        vozSeg: umDecimo(s.vozSeg), palavras: s.palavras, falas: s.falas, erros: s.erros.length, consertados: s.consertados.size,
        objetivos: s.objetivos.size, passou, ajudas: s.ajudas, cortes: s.cortes, duracaoSeg: duracao,
      })
      const fechadas = semanasFechadas(p)
      for (const n of fechadas.filter((x) => !antesFechadas.includes(x))) marcos.push({ tipo: 'semana', numero: n, texto: n < SEMANAS.length ? `Semana ${n} fechada: a semana ${n + 1} abriu.` : 'Você fechou as 12 semanas!' })
      marcos.push(...marcosDeSequencia(p))
      const salvo = gravar(p)

      sessoes.delete(s.id)
      concluidas.set(s.id, { quando, consertados: s.consertados, expira: Date.now() + 30 * 60_000 })
      const depois = abertas(salvo)
      const corpo = {
        tipo: s.tipo, passou, nivel, melhorNivel, melhorAntes, tresErros: principais, novosNoBaralho,
        vozSeg: umDecimo(s.vozSeg), palavras: s.palavras, falas: s.falas, ...metricas, consertados: s.consertados.size, ajudas: s.ajudas,
        objetivos: s.tipo === 'cena' ? ['a', 'b', 'c'].map((o) => s.objetivos.has(o)) : [], xp,
        meta: metaHoje(salvo), sequencia: sequenciaDe(salvo), marcos,
        abriu: [...depois].filter((id) => !antesAbertas.has(id)),
        proxima: s.tipo === 'cena' ? proximaDepois(salvo, s.missao.id, s.nivel, passou) : proximasPassadas(salvo)[0],
        resumo: resumo(salvo),
      }
      if (s.tipo === 'cena') Object.assign(corpo, { missao: s.missao.id, expressoes: s.cena.expressoes })
      if (s.tipo === 'historia') Object.assign(corpo, { historia: s.historia.id, rodada: s.rodada, dentroDoTempo: dentroDoTempo(s), segundosAteContar: s.monologoEm ? Math.round((s.monologoEm - s.inicio) / 1000) : null, tempoLimiteSeg: s.tempoLimiteSeg })
      if (s.tipo === 'livre') Object.assign(corpo, { fatosNovos, ...(avisoMemoria ? { aviso: avisoMemoria } : {}) })
      return json(res, 200, corpo)
    } finally {
      s.concluindo = false
      s.turno?.controle.abort()
      s.corrigindo?.abort()
    }
  }

  // ---------- prova do mês ----------

  async function prova(res, corpo, { json, erro400 }) {
    const tarefas = corpo.tarefas
    if (!Array.isArray(tarefas) || !tarefas.length || tarefas.length > 5) return erro400('Mande as tarefas da prova (de 1 a 5).')
    const conhecidas = new Set(PROVA.tarefas.map((t) => t.id))
    const limpas = []
    for (const t of tarefas) {
      if (!t || typeof t !== 'object' || !conhecidas.has(t.id)) return erro400('Tarefa da prova desconhecida.')
      if (typeof t.texto !== 'string' || t.texto.length > 12_000) return erro400('O texto de cada tarefa precisa ser texto, com até 12.000 caracteres.')
      const vozSeg = Number(t.vozSeg)
      if (!Number.isFinite(vozSeg) || vozSeg < 0 || vozSeg > 900) return erro400('vozSeg: de 0 a 900 segundos.')
      if (t.trechos != null && (!Array.isArray(t.trechos) || t.trechos.length > 500 || t.trechos.some((n) => !Number.isInteger(n) || n < 0 || n > 2000))) return erro400('Trechos: lista de palavras por trecho.')
      limpas.push({ id: t.id, texto: t.texto.replace(/\s+/g, ' ').trim(), vozSeg, trechos: t.trechos ?? [] })
    }
    const resultado = []
    let aviso = null
    for (const t of limpas) {
      const palavras = contarPalavras(t.texto)
      let errosPor100 = null
      if (palavras > 0) {
        const r = await completarJson(pedidoDeProva(t.texto), ESQUEMA_DA_PROVA, 'prova', { maxTokens: 1500, temperature: 0.1 })
        if (r.ok) errosPor100 = metricasDaPassada({ palavras, erros: conferirErros(r.json.erros, t.texto, 40).length }).errosPor100
        else aviso = `Sem a contagem de erros desta vez: ${r.erro}`
      }
      resultado.push({
        id: t.id, vozSeg: umDecimo(t.vozSeg), palavras, ppm: metricasDaPassada({ vozSeg: t.vozSeg, palavras }).ppm,
        trechoMedio: t.trechos.length ? umDecimo(t.trechos.reduce((a, b) => a + b, 0) / t.trechos.length) : null, errosPor100,
      })
    }
    const p = ler()
    const quando = agora().toISOString()
    const entrada = { quando, tarefas: resultado }
    p.provas.push(entrada)
    const vozSeg = limpas.reduce((a, t) => a + t.vozSeg, 0)
    const palavras = resultado.reduce((a, t) => a + t.palavras, 0)
    const xp = xpDaPassada({ tipo: 'prova' })
    pontuar(p, xp)
    p.passadas.push({ quando, tipo: 'prova', missao: null, nivel: 0, vozSeg: umDecimo(vozSeg), palavras, falas: limpas.length, erros: 0, consertados: 0, objetivos: 0, passou: true, ajudas: 0, cortes: 0, duracaoSeg: 0 })
    const salvo = gravar(p)
    return json(res, 200, { prova: entrada, provas: salvo.provas.slice(-12), xp, ...(aviso ? { aviso } : {}) })
  }

  return { api, ler, resumo: () => resumo(ler()), sessoes }
}
