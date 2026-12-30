// A central com tudo de mentira: peças, quem executa, gasto e processos. Nada aqui toca serviço de verdade.
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { ORCAMENTO_PADRAO, copiarArquivos, criarCentral, pecasPadrao, rotinasPadrao } from '../central.mjs'

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
const PECAS = [
  { id: 'a', grupo: 'G', nome: 'Peça A', oQueE: '', cuidador: '', saude: {}, operacoes: ['reiniciar', 'copia'] },
  { id: 'b', grupo: 'G', nome: 'Peça B', oQueE: '', cuidador: '', saude: {}, operacoes: [] },
  { id: 'motor', grupo: 'G', nome: 'Motor', oQueE: '', cuidador: '', sobDemanda: true, saude: {}, operacoes: ['desligar'] },
]

/** Processo de mentira: o teste decide quando ele termina e com que código. */
function processoFalso() {
  const p = new EventEmitter()
  p.pid = 4242
  p.stdout = new EventEmitter()
  p.stderr = new EventEmitter()
  p.terminar = (codigo, saida = '') => { if (saida) p.stdout.emit('data', saida); p.emit('close', codigo) }
  return p
}

function montar(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'central-teste-'))
  const mundo = { no_ar: { a: true, b: true, motor: false }, feitas: [], relogio: new Date(2026, 11, 18, 10, 0, 0), gasto: null, placa: { livre: true }, processos: [], mortos: [], entregas: [], assistenteAceita: false }
  const central = criarCentral({
    dir, pecas: PECAS, agora: () => new Date(mundo.relogio), minutoMs: 20,
    conferirPeca: async (p) => ({ ok: mundo.no_ar[p.id], ms: 3, detalhe: mundo.no_ar[p.id] ? 'respondeu' : 'porta fechada' }),
    executor: {
      'a:reiniciar': async () => { mundo.feitas.push('a:reiniciar'); return { ok: true, detalhe: 'reiniciado' } },
      'a:copia': async () => { mundo.feitas.push('a:copia'); if (mundo.copiaFalha) throw new Error('disco cheio'); return { ok: true, detalhe: 'copiado' } },
      'b:apagar-tudo': async () => { mundo.feitas.push('b:apagar-tudo'); return { ok: true } },
    },
    lerGastoPago: async () => mundo.gasto,
    usoDaPlataforma: async () => mundo.uso ?? null,
    gravarTetoPago: async (t) => { mundo.entregas.push(['assistente', t]); if (mundo.assistenteCaiu) throw new Error('fora do ar'); return mundo.assistenteAceita },
    gravarLimitesDaPlataforma: async (l) => { mundo.entregas.push(['plataforma', l]); return true },
    placaLivre: async () => mundo.placa,
    abrirProcesso: () => { const p = processoFalso(); mundo.processos.push(p); return p },
    matar: (p) => { mundo.mortos.push(p); p.emit('close', null) },
    rotinas: [
      { id: 'copia', titulo: 'Cópia', oQueFaz: '', hora: '03:10', operacao: ['a', 'copia'], limiteMin: 2 },
      { id: 'longa', titulo: 'Longa', oQueFaz: '', hora: '04:00', comando: ['node', ['x.mjs']], pasta: dir, limiteMin: 3 },
      { id: 'placa', titulo: 'Com a placa', oQueFaz: '', hora: '04:30', diaDaSemana: 0, comando: ['node', ['y.mjs']], pasta: dir, precisaDaPlaca: true, limiteMin: 3 },
    ],
    ...extra,
  })
  return { central, mundo, dir }
}
const trabalho = (central, id) => central.db.prepare('SELECT * FROM trabalhos WHERE id = ?').get(id)

test('saúde: parado sob demanda é normal, falha vira alarme e toda mudança fica registrada', async () => {
  const { central, mundo } = montar()
  let p = await central.conferir()
  assert.deepEqual(p.map((x) => x.estado), ['ok', 'ok', 'parado'])
  let painel = await central.painel()
  assert.deepEqual(painel.resumo, { total: 3, ok: 2, falhas: 0, parados: 1 })
  assert.deepEqual(painel.alarmes, [])
  assert.equal(painel.eventos.length, 0, 'tudo bem na primeira conferência não gera registro')
  assert.equal(painel.pecas[2].estado, 'parado')
  const desde = p[1].desde

  mundo.no_ar.b = false
  mundo.relogio = new Date(2026, 11, 18, 10, 1, 0)
  p = await central.conferir()
  assert.equal(p[1].estado, 'falha')
  assert.notEqual(p[1].desde, desde)
  painel = await central.painel()
  assert.equal(painel.alarmes.length, 1)
  assert.match(painel.alarmes[0].texto, /Peça B não responde/)
  assert.deepEqual(painel.eventos.map((e) => [e.peca, e.de, e.para]), [['b', 'ok', 'falha']])

  // Continua caída: não repete o registro. Voltou: registra a volta e o alarme some.
  await central.conferir()
  assert.equal((await central.painel()).eventos.length, 1)
  mundo.no_ar.b = true
  mundo.no_ar.motor = true
  await central.conferir()
  painel = await central.painel()
  assert.deepEqual(painel.eventos.map((e) => [e.peca, e.de, e.para]).sort(), [['b', 'falha', 'ok'], ['b', 'ok', 'falha'], ['motor', 'parado', 'ok']])
  assert.deepEqual(painel.alarmes, [])
  central.fechar()
})

test('saúde: reiniciar o chat não repete a queda já registrada e registra a volta que aconteceu com ele desligado', async () => {
  const { central, mundo, dir } = montar()
  mundo.no_ar.b = false
  await central.conferir()
  assert.deepEqual((await central.painel()).eventos.map((e) => [e.peca, e.de, e.para]), [['b', null, 'falha']], 'peça que já começa caída fica registrada')
  const desde = (await central.painel()).pecas[1].desde
  central.fechar()

  const outro = { ...mundo.no_ar }
  const abrir = () => criarCentral({ dir, pecas: PECAS, rotinas: [], agora: () => new Date(2026, 11, 18, 12, 0, 0), conferirPeca: async (p) => ({ ok: outro[p.id], ms: 1, detalhe: outro[p.id] ? 'respondeu' : 'porta fechada' }) })
  let segunda = abrir()
  await segunda.conferir()
  let painel = await segunda.painel()
  assert.equal(painel.eventos.length, 1, 'continua caída: nenhum registro novo')
  assert.equal(painel.pecas[1].desde, desde, 'e a tela mostra desde quando caiu de verdade')
  segunda.fechar()

  outro.b = true
  segunda = abrir()
  await segunda.conferir()
  painel = await segunda.painel()
  assert.deepEqual(painel.eventos.map((e) => [e.peca, e.de, e.para]), [['b', 'falha', 'ok'], ['b', null, 'falha']])
  segunda.fechar()
})

test('operações: só as da lista da peça, com registro de quem, o quê e o resultado', async () => {
  const { central, mundo } = montar()
  const r = await central.operar('a', 'reiniciar', 'remoto:eu')
  assert.equal(r.ok, true)
  assert.equal(r.quem, 'remoto:eu')
  await assert.rejects(central.operar('a', 'formatar'), /não permitida/)
  await assert.rejects(central.operar('nada', 'reiniciar'), /não permitida/)
  // Mesmo havendo quem execute, operação fora da lista da peça é recusada.
  await assert.rejects(central.operar('b', 'apagar-tudo'), /não permitida/)
  await assert.rejects(central.operar('motor', 'desligar'), /não permitida/, 'na lista, mas sem quem execute')
  mundo.copiaFalha = true
  const falhou = await central.operar('a', 'copia')
  assert.equal(falhou.ok, false)
  assert.match(falhou.detalhe, /disco cheio/)
  assert.deepEqual(mundo.feitas, ['a:reiniciar', 'a:copia'])
  const painel = await central.painel()
  assert.deepEqual(painel.operacoes.map((o) => [o.peca, o.acao, o.ok, o.quem]), [['a', 'copia', false, 'local'], ['a', 'reiniciar', true, 'remoto:eu']])
  assert.deepEqual(painel.pecas.find((x) => x.id === 'motor').operacoes, [], 'a tela só mostra o que dá para executar')
  central.fechar()
})

test('gasto: o de hoje sai da diferença do mês, e passar do teto vira alarme', async () => {
  const { central, mundo } = montar()
  mundo.gasto = [{ provedor: 'claude', usdMes: 0.5 }]
  await central.conferir()
  assert.equal((await central.painel()).gasto.hojeUsd, 0, 'na primeira leitura da vida não dá para saber o de hoje')
  mundo.gasto = [{ provedor: 'claude', usdMes: 0.9 }]
  await central.conferir()
  let g = (await central.painel()).gasto
  assert.ok(Math.abs(g.hojeUsd - 0.4) < 1e-9)
  assert.equal(g.mesUsd, 0.9)
  assert.deepEqual(g.orcamento, ORCAMENTO_PADRAO)
  assert.equal((await central.painel()).alarmes.length, 0)

  // Teto do dia em 0,45: com 0,40 gastos, avisa aos 80%; em 0,30, estourou.
  const rotas = { json: (res, status, dado) => Object.assign(res, { status, dado }), lerCorpo: async (req) => req.corpo }
  await central.api({ method: 'PUT', corpo: { pagoDiaUsd: 0.45, pagoMesUsd: -5, trabalhoMinutos: 99999 } }, {}, null, ['orcamento'], rotas)
  assert.deepEqual(central.orcamento(), { pagoDiaUsd: 0.45, pagoMesUsd: 0, trabalhoMinutos: 600, pedidoMinutos: 30, tokensDiaAgentes: 10_000_000 }, 'valores fora da faixa são ajustados')
  await central.api({ method: 'PUT', corpo: { pagoDiaUsd: 0.45, pagoMesUsd: 10, trabalhoMinutos: 45 } }, {}, null, ['orcamento'], rotas)
  assert.match((await central.painel()).alarmes[0].texto, /80% do teto do dia/)
  await central.api({ method: 'PUT', corpo: { pagoDiaUsd: 0.3 } }, {}, null, ['orcamento'], rotas)
  assert.match((await central.painel()).alarmes[0].texto, /passou do teto do dia/)

  // Dia seguinte: começa de onde ontem parou. Mês seguinte: o total recomeça e conta inteiro para o dia.
  mundo.relogio = new Date(2026, 11, 19, 9, 0, 0)
  mundo.gasto = [{ provedor: 'claude', usdMes: 1.0 }]
  await central.conferir()
  g = (await central.painel()).gasto
  assert.ok(Math.abs(g.hojeUsd - 0.1) < 1e-9)
  mundo.relogio = new Date(2027, 0, 2, 9, 0, 0)
  mundo.gasto = [{ provedor: 'claude', usdMes: 0.2 }]
  await central.conferir()
  assert.ok(Math.abs((await central.painel()).gasto.hojeUsd - 0.2) < 1e-9)
  // Sem resposta de quem gasta, a central diz que não sabe, em vez de mostrar zero.
  mundo.gasto = null
  await central.conferir()
  assert.equal((await central.painel()).gasto.disponivel, false)
  central.fechar()
})

test('limites: a central entrega a quem aplica, diz quem aceitou e passa a mostrar o que está aplicado de verdade', async () => {
  const { central, mundo } = montar()
  const rotas = { json: (res, status, dado) => Object.assign(res, { status, dado }), lerCorpo: async (req) => req.corpo }
  const salvar = async (corpo) => { const res = {}; await central.api({ method: 'PUT', corpo }, res, null, ['orcamento'], rotas); return res.dado }

  // Assistente antigo (não aceita o teto): a central guarda, avisa que não foi aplicado lá e a plataforma aplica o resto.
  let r = await salvar({ pagoDiaUsd: 2, pagoMesUsd: 20, trabalhoMinutos: 30, pedidoMinutos: 20, tokensDiaAgentes: 5_000_000 })
  assert.deepEqual(r.aplicado, { assistente: 'sem-suporte', plataforma: 'aplicado' })
  assert.deepEqual(mundo.entregas, [['assistente', { dayUsd: 2, monthUsd: 20 }], ['plataforma', { pedidoMinutos: 20, tokensDiaAgentes: 5_000_000 }]])
  assert.deepEqual(r.orcamento, { pagoDiaUsd: 2, pagoMesUsd: 20, trabalhoMinutos: 30, pedidoMinutos: 20, tokensDiaAgentes: 5_000_000 })
  mundo.gasto = { provedores: [{ provedor: 'claude', usdMes: 3, chamadas: 9 }], teto: null }
  await central.conferir()
  let painel = await central.painel()
  assert.equal(painel.gasto.paraSozinho, false)

  // Assistente com o teto: o que ele informa vale por cima do guardado, e travado vira alarme com o motivo dele.
  mundo.assistenteAceita = true
  mundo.gasto = { provedores: [{ provedor: 'claude', usdMes: 3, chamadas: 9 }], teto: { dayCapUsd: 1.5, monthCapUsd: 12, todayUsd: 1.6, monthUsd: 3, blocked: true, reason: 'O teto de gasto de hoje com IA paga foi atingido (US$ 1,60 de US$ 1,50).' } }
  // A plataforma informa o uso e os limites que ela aplica.
  mundo.uso = { dia: '2026-12-18', clientes: { chat: { pedidos: 4, lidos: 900, gerados: 100 }, agentes: { pedidos: 30, lidos: 880, gerados: 20 } }, tokensDosAgentes: 900, limites: { pedidoMinutos: 25, tokensDiaAgentes: 1000 } }
  await central.conferir()
  painel = await central.painel()
  assert.deepEqual([painel.gasto.paraSozinho, painel.gasto.travado, painel.gasto.hojeUsd], [true, true, 1.6])
  assert.deepEqual(painel.gasto.orcamento, { pagoDiaUsd: 1.5, pagoMesUsd: 12, trabalhoMinutos: 30, pedidoMinutos: 25, tokensDiaAgentes: 1000 })
  assert.deepEqual(painel.alarmes.map((a) => a.tipo), ['gasto', 'uso'])
  assert.match(painel.alarmes[0].texto, /teto de gasto de hoje.*travadas/)
  assert.match(painel.alarmes[1].texto, /80% da cota/)
  assert.equal(painel.uso.tokensDosAgentes, 900)
  mundo.uso.tokensDosAgentes = 1000
  await central.conferir()
  assert.match((await central.painel()).alarmes[1].texto, /cota de hoje dos agentes acabou/)
  assert.deepEqual((await salvar({ pagoDiaUsd: 3 })).aplicado, { assistente: 'aplicado', plataforma: 'aplicado' })
  mundo.assistenteCaiu = true
  assert.equal((await salvar({ pagoDiaUsd: 3 })).aplicado.assistente, 'falhou')
  central.fechar()
})

test('rotinas: só ligam depois de um teste que passou, e rodam uma vez por dia na hora marcada', async () => {
  const { central, mundo } = montar()
  assert.throws(() => central.ligarRotina('copia', true), /teste/)
  mundo.copiaFalha = true
  let id = central.enfileirar('copia', 'local', { teste: true })
  await esperar(40)
  assert.equal(trabalho(central, id).estado, 'erro')
  assert.throws(() => central.ligarRotina('copia', true), /teste/, 'teste que falhou não libera')
  mundo.copiaFalha = false
  id = central.enfileirar('copia', 'local', { teste: true })
  await esperar(40)
  assert.equal(trabalho(central, id).estado, 'pronto')
  central.ligarRotina('copia', true)
  let rotina = (await central.painel()).rotinas.find((r) => r.id === 'copia')
  assert.ok(rotina.ligada && rotina.testadaEm)
  assert.equal(rotina.ultimoDia, null, 'o teste não conta como a rodada do dia')

  // Antes da hora não entra; na hora entra uma vez; no mesmo dia não repete; no dia seguinte entra de novo.
  const naFila = () => central.db.prepare("SELECT COUNT(*) AS n FROM trabalhos WHERE rotina = 'copia' AND teste = 0").get().n
  mundo.relogio = new Date(2026, 11, 18, 3, 0, 0)
  central.marcarRotinasDoDia()
  assert.equal(naFila(), 0)
  mundo.relogio = new Date(2026, 11, 18, 3, 10, 0)
  central.marcarRotinasDoDia()
  await esperar(40)
  assert.equal(naFila(), 1)
  central.marcarRotinasDoDia()
  mundo.relogio = new Date(2026, 11, 18, 23, 0, 0)
  central.marcarRotinasDoDia()
  await esperar(20)
  assert.equal(naFila(), 1)
  mundo.relogio = new Date(2026, 11, 19, 3, 11, 0)
  central.marcarRotinasDoDia()
  await esperar(40)
  assert.equal(naFila(), 2)
  assert.equal((await central.painel()).operacoes.filter((o) => o.quem === 'rotina:copia').length, 4, 'as operações das rotinas ficam registradas com quem mandou')
  // Rotina desligada não entra, mesmo testada.
  central.ligarRotina('copia', false)
  mundo.relogio = new Date(2026, 11, 20, 5, 0, 0)
  central.marcarRotinasDoDia()
  assert.equal(naFila(), 2)
  central.fechar()
})

test('fila: um trabalho por vez, código de saída vira resultado e o tempo limite encerra o processo', async () => {
  const { central, mundo } = montar()
  const primeiro = central.enfileirar('longa', 'local')
  const segundo = central.enfileirar('copia', 'local')
  await esperar(20)
  assert.equal(trabalho(central, primeiro).estado, 'rodando')
  assert.equal(trabalho(central, segundo).estado, 'fila', 'o segundo espera o primeiro')
  assert.throws(() => central.enfileirar('longa', 'local'), /já está na fila/)
  mundo.processos[0].terminar(0, 'tudo certo\n')
  await esperar(40)
  assert.equal(trabalho(central, primeiro).estado, 'pronto')
  assert.match(trabalho(central, primeiro).saida, /tudo certo/)
  assert.equal(trabalho(central, segundo).estado, 'pronto')

  const comErro = central.enfileirar('longa', 'local')
  await esperar(20)
  mundo.processos[1].terminar(3, 'quebrou')
  await esperar(20)
  assert.equal(trabalho(central, comErro).estado, 'erro')
  assert.match(trabalho(central, comErro).motivo, /código 3/)

  // O limite é o menor entre o da rotina (3) e o teto geral (1): com o minuto de 20 ms, encerra em ~20 ms.
  await central.api({ method: 'PUT', corpo: { trabalhoMinutos: 1 } }, {}, null, ['orcamento'], { json: () => {}, lerCorpo: async (req) => req.corpo })
  const preso = central.enfileirar('longa', 'local')
  await esperar(80)
  assert.equal(mundo.mortos.length, 1, 'o processo foi encerrado')
  assert.equal(trabalho(central, preso).estado, 'erro')
  assert.match(trabalho(central, preso).motivo, /tempo limite de 1 min/)

  // Cancelar tira da fila e encerra o que estiver rodando.
  const cancelado = central.enfileirar('longa', 'local')
  await esperar(10)
  central.cancelar(cancelado)
  assert.equal(trabalho(central, cancelado).estado, 'cancelado')
  assert.equal(mundo.mortos.length, 2)
  assert.throws(() => central.cancelar(cancelado), /não está na fila/)
  central.fechar()
})

test('fila: trabalho que usa a placa espera ela ficar livre e desiste depois de duas horas', async () => {
  const { central, mundo } = montar()
  mundo.placa = { livre: false, motivo: 'jogo aberto' }
  const id = central.enfileirar('placa', 'local')
  await esperar(20)
  assert.equal(trabalho(central, id).estado, 'fila')
  assert.match(trabalho(central, id).motivo, /esperando a placa: jogo aberto/)
  assert.equal(mundo.processos.length, 0)
  mundo.placa = { livre: true }
  await central.andarFila()
  assert.equal(trabalho(central, id).estado, 'rodando')
  mundo.processos[0].terminar(0)
  await esperar(20)

  mundo.placa = { livre: false, motivo: 'Estúdio gerando' }
  const outro = central.enfileirar('placa', 'local')
  await esperar(20)
  mundo.relogio = new Date(mundo.relogio.getTime() + 121 * 20) // 121 "minutos" de 20 ms
  await central.andarFila()
  assert.equal(trabalho(central, outro).estado, 'pulado')
  assert.match(trabalho(central, outro).motivo, /a placa não ficou livre: Estúdio gerando/)
  central.fechar()
})

test('trabalho que rodava quando o chat caiu fica marcado, e as peças e rotinas de verdade estão bem formadas', async () => {
  const { central, dir } = montar()
  const id = central.enfileirar('longa', 'local')
  await esperar(20)
  assert.equal(trabalho(central, id).estado, 'rodando')
  // O chat cai sem avisar: outra central abre o mesmo banco e acha o trabalho pela metade.
  const outra = criarCentral({ dir, pecas: PECAS, rotinas: [] })
  assert.equal(trabalho(outra, id).estado, 'erro')
  assert.match(trabalho(outra, id).motivo, /reiniciou/)
  outra.fechar()
  central.fechar()

  const pecas = pecasPadrao({ raizLlm: 'C:/x' })
  assert.equal(new Set(pecas.map((p) => p.id)).size, pecas.length)
  for (const p of pecas) assert.ok(p.nome && p.oQueE && p.cuidador && p.grupo && (p.saude.url || p.saude.comando) && Array.isArray(p.operacoes), p.id)
  for (const r of rotinasPadrao({ raizLlm: 'C:/x' })) assert.ok(r.id && r.titulo && r.oQueFaz && /^\d\d:\d\d$/.test(r.hora) && r.limiteMin > 0 && (r.operacao || r.comando), r.id)
})

test('cópia: banco pelo SQLite com conferência, os outros arquivos como estão, e só as mais novas ficam', async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'central-copia-'))
  // Banco aberto e em WAL, com dado ainda só no -wal: a cópia precisa trazer o dado mesmo assim.
  const aberto = new DatabaseSync(path.join(pasta, 'chat.db'))
  aberto.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (x); INSERT INTO t VALUES ('ultimo')")
  fs.writeFileSync(path.join(pasta, 'progresso.json'), '{"pontos":3}')
  fs.mkdirSync(path.join(pasta, 'copias', 'central-2026-01-01'), { recursive: true })
  fs.mkdirSync(path.join(pasta, 'copias', 'central-2026-01-02'), { recursive: true })
  fs.mkdirSync(path.join(pasta, 'copias', 'outra-coisa'), { recursive: true })
  const r = copiarArquivos(pasta, ['chat.db', 'progresso.json', 'nao-existe.json'], 2)
  aberto.close()
  assert.equal(r.ok, true)
  assert.match(r.detalhe, /2 arquivo\(s\) conferido/)
  const nova = fs.readdirSync(path.join(pasta, 'copias')).filter((n) => n.startsWith('central-')).sort().at(-1)
  assert.deepEqual(fs.readdirSync(path.join(pasta, 'copias', nova)).sort(), ['chat.db', 'progresso.json'], 'sem -wal nem -shm: o banco vem inteiro num arquivo só')
  const copia = new DatabaseSync(path.join(pasta, 'copias', nova, 'chat.db'), { readOnly: true })
  assert.equal(copia.prepare('SELECT x FROM t').get().x, 'ultimo')
  copia.close()
  const ficaram = fs.readdirSync(path.join(pasta, 'copias')).sort()
  assert.equal(ficaram.length, 3, 'duas cópias da central mais a pasta que não é dela')
  assert.ok(!ficaram.includes('central-2026-01-01') && ficaram.includes('outra-coisa'))
  const antes = fs.readdirSync(path.join(pasta, 'copias')).length
  assert.equal(copiarArquivos(pasta, ['nada.db']).ok, false)
  assert.equal(fs.readdirSync(path.join(pasta, 'copias')).length, antes, 'cópia vazia não deixa pasta para trás')
})
