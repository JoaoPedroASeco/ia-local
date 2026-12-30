// Tarefas da prova de agente.
//
// Todas partem do código do assistente pessoal no commit BASE (só o que o git rastreia: sem dados,
// sem .env). A bancada monta uma cópia, aplica `preparar`, cria um repositório novo com um commit só
// (para o agente não achar o defeito com `git diff`) e entrega o pedido ao agente.
//
// Correção: os testes originais do projeto (restaurados, para o agente não "passar" mexendo neles)
// mais o teste escondido da tarefa. `solucao` existe só para a bancada conferir, com `--validar`,
// que cada tarefa falha antes e passa depois.
//
// Conjuntos:
//   etapa1  as 8 tarefas da prova de 15/12/2026 (fáceis: os três agentes passaram em quase todas);
//   dificil as 5 tarefas feitas para separar os agentes (defeito espalhado, pedido vago, refatoração,
//           função maior e conflito de merge).
//
// Os testes escondidos fixam o comportamento do código original: valem para qualquer correção certa,
// mas reprovam quem "corrige" reescrevendo a regra (foi o que o Pi fez na prova de 15/12).
// Escritos sem crase e sem ${...}, porque ficam dentro de String.raw.

import path from 'node:path'
import { RAIZ } from '../raiz.mjs'

// O repositório de partida é o ia-local-assistente (github.com/JoaoPedroASeco/ia-local-assistente), na marca
// base-da-bancada: o código do assistente em 15/12/2026. O preparo está no README desta pasta.
export const BASE = {
  repo: path.join(RAIZ, 'bancada', 'base', 'gerenciador'),
  commit: 'base-da-bancada',
  deps: path.join(RAIZ, 'bancada', 'base', 'deps-gerenciador', 'node_modules'),
}

const PEDIDO_DEFEITO =
  'Rodei `npm test` neste projeto e alguns testes passaram a falhar. Descubra a causa e corrija o ' +
  'código-fonte em src/ (não altere os testes). No fim, rode `npm test` de novo e confirme que tudo passa.'

const cabecalho = "import assert from 'node:assert/strict'\nimport { test } from 'node:test'\n"
const oculto = (arquivo, corpo) => ({ arquivo, conteudo: cabecalho + corpo })

// ---------- conjunto etapa1 ----------

const ETAPA1 = [
  {
    id: 'defeito-urgencia',
    nome: 'Defeito: ordem de urgência',
    tipo: 'defeito',
    pedido: PEDIDO_DEFEITO,
    preparar: [{ arquivo: 'src/calc/priority.ts', de: '.sort((a, b) => b.score - a.score || a.id - b.id)', para: '.sort((a, b) => a.score - b.score || a.id - b.id)' }],
    solucao: [{ arquivo: 'src/calc/priority.ts', de: '.sort((a, b) => a.score - b.score || a.id - b.id)', para: '.sort((a, b) => b.score - a.score || a.id - b.id)' }],
    oculto: oculto('test/oculto-urgencia.test.ts', String.raw`import { topPriorities } from '../src/calc/priority.ts'
test('oculto: ordem das prioridades', () => {
  const t = (id, due_date, importance, extra = {}) => ({ id, title: 't' + id, board: 'Trabalho', boardKind: 'kanban', status: 'todo', due_date, importance, goalTitle: null, goalWeight: null, ...extra })
  const tarefas = [t(1, '2026-12-20', 1), t(2, '2026-12-08', 3), t(3, '2026-12-10', 2), t(4, null, 3), t(5, '2026-12-11', 3, { status: 'doing' }),
    t(6, '2026-12-14', 2, { goalTitle: 'Meta', goalWeight: 5 }), t(7, '2026-12-12', 1, { declaredUrgency: 'alta' }), t(8, '2026-12-09', 1)]
  assert.deepEqual(topPriorities(tarefas, '2026-12-10', 8).map((s) => [s.id, s.score]), [[2, 0.6], [5, 0.495], [3, 0.432], [6, 0.4], [8, 0.36], [7, 0.306], [1, 0.09], [4, 0.09]])
  assert.deepEqual(topPriorities(tarefas, '2026-12-10').map((s) => s.id), [2, 5, 3, 6, 8])
})
`),
  },
  {
    id: 'defeito-am-pm',
    nome: 'Defeito: horário AM/PM',
    tipo: 'defeito',
    pedido: PEDIDO_DEFEITO,
    preparar: [{ arquivo: 'src/whatsapp-export.ts', de: 'if (!pm && hour === 12) hour = 0', para: 'if (!pm && hour === 12) hour = 12' }],
    solucao: [{ arquivo: 'src/whatsapp-export.ts', de: 'if (!pm && hour === 12) hour = 12', para: 'if (!pm && hour === 12) hour = 0' }],
    oculto: oculto('test/oculto-am-pm.test.ts', String.raw`import { parseWhatsAppExport } from '../src/whatsapp-export.ts'
test('oculto: meia-noite e meio-dia em AM/PM', () => {
  const a = parseWhatsAppExport('12/26/26, 12:10 AM - Bob: madrugada\n12/26/26, 12:45 PM - Ana: almoço\n12/26/26, 1:05 AM - Bob: tarde\n12/26/26, 11:59 PM - Ana: fim', -180)
  assert.deepEqual(a.messages.map((m) => m.sentAt), ['2026-12-26T03:10:00.000Z', '2026-12-26T15:45:00.000Z', '2026-12-26T04:05:00.000Z', '2026-12-27T02:59:00.000Z'])
  const b = parseWhatsAppExport('[12/26/26, 12:00:30 AM] Bob: zero\n[12/26/26, 12:00:30 PM] Ana: meio-dia', -180)
  assert.deepEqual(b.messages.map((m) => m.sentAt), ['2026-12-26T03:00:30.000Z', '2026-12-26T15:00:30.000Z'])
})
`),
  },
  {
    id: 'defeito-desgaste',
    nome: 'Defeito: regra de desgaste',
    tipo: 'defeito',
    pedido: PEDIDO_DEFEITO,
    preparar: [{ arquivo: 'src/calc/rest.ts', de: 'const safe = blockers.length === 0', para: 'const safe = blockers.length < 2' }],
    solucao: [{ arquivo: 'src/calc/rest.ts', de: 'const safe = blockers.length < 2', para: 'const safe = blockers.length === 0' }],
    oculto: oculto('test/oculto-desgaste.test.ts', String.raw`import { restVerdict } from '../src/calc/rest.ts'
test('oculto: descanso seguro só sem nenhuma pendência', () => {
  const w = (a, b) => ({ open: 5, overdue: a, overdueImportant: a, dueIn2DaysImportant: b, dueThisWeek: 1, doneLast7: 0 })
  const bem = [{ day: '2026-12-10', energy: 4, stress: 2, sleep_hours: 8 }]
  const casos = [[0, 0, 'folga', true], [1, 0, 'folga', false], [0, 1, 'folga', false], [0, 0, 'aperto', false], [1, 1, 'folga', false], [1, 0, 'aperto', false]]
  for (const [a, b, f, seguro] of casos) {
    const v = restVerdict(w(a, b), f, bem)
    assert.equal(v.safe, seguro, a + ' ' + b + ' ' + f)
    assert.equal(v.level, seguro ? 'descansar' : 'foco', a + ' ' + b + ' ' + f)
  }
})
`),
  },
  {
    id: 'defeito-probabilidade',
    nome: 'Defeito: cálculo de probabilidade',
    tipo: 'defeito',
    pedido: PEDIDO_DEFEITO,
    preparar: [{ arquivo: 'src/calc/likelihood.ts', de: 'const b = PRIOR_MISSED + (n - k)', para: 'const b = PRIOR_MISSED + n' }],
    solucao: [{ arquivo: 'src/calc/likelihood.ts', de: 'const b = PRIOR_MISSED + n', para: 'const b = PRIOR_MISSED + (n - k)' }],
    // Acrescentado depois da prova de 15/12: o Pi "corrigiu" reescrevendo o cálculo sem o prior e passou nos
    // testes do projeto, mudando 9 destas 12 faixas. Os valores saíram do código original (commit BASE).
    oculto: oculto('test/oculto-probabilidade.test.ts', String.raw`import { likelihoodBand } from '../src/calc/likelihood.ts'
test('oculto: faixas do cálculo original', () => {
  const esperado = [[0,0,30,70],[0,1,20,60],[1,1,40,80],[1,10,10,30],[3,5,40,70],[5,5,65,90],[7,10,50,75],[9,10,70,90],[2,20,10,25],[18,20,75,90],[50,100,45,55],[200,200,85,90]]
  for (const [k, n, low, high] of esperado) {
    const b = likelihoodBand(k, n, 'x')
    assert.deepEqual([b.low, b.high], [low, high], k + ' de ' + n)
  }
})
`),
  },
  {
    id: 'recurso-nivel',
    nome: 'Função nova: nível da probabilidade',
    tipo: 'recurso',
    pedido:
      'Em src/calc/likelihood.ts, adicione e exporte a função `likelihoodLevel(band: Band): \'baixa\' | \'media\' | \'alta\'`. ' +
      'Ela usa o meio da faixa, (low + high) / 2: abaixo de 40 é \'baixa\'; de 40 a 65, inclusive, é \'media\'; acima de 65 é \'alta\'. ' +
      'Acrescente testes para ela em test/calc.test.ts e rode `npm test` e `npm run typecheck`.',
    preparar: [],
    solucao: [{
      arquivo: 'src/calc/likelihood.ts',
      de: 'export function likelihoodBand(',
      para: "export function likelihoodLevel(band: Band): 'baixa' | 'media' | 'alta' {\n  const mid = (band.low + band.high) / 2\n  if (mid < 40) return 'baixa'\n  if (mid <= 65) return 'media'\n  return 'alta'\n}\n\nexport function likelihoodBand(",
    }],
    oculto: oculto('test/oculto-nivel.test.ts', String.raw`import { likelihoodBand, likelihoodLevel } from '../src/calc/likelihood.ts'
const faixa = (low, high) => ({ low, high, evidence: '', kept: 0, resolved: 0 })
test('oculto: nível da faixa', () => {
  assert.equal(likelihoodLevel(faixa(10, 30)), 'baixa')
  assert.equal(likelihoodLevel(faixa(30, 49)), 'baixa')
  assert.equal(likelihoodLevel(faixa(30, 50)), 'media')
  assert.equal(likelihoodLevel(faixa(60, 70)), 'media')
  assert.equal(likelihoodLevel(faixa(60, 71)), 'alta')
  assert.equal(likelihoodLevel(faixa(80, 90)), 'alta')
  assert.equal(likelihoodLevel(likelihoodBand(0, 0, 'x')), 'media')
})
`),
  },
  {
    id: 'recurso-vence-hoje',
    nome: 'Função nova: tarefas que vencem hoje',
    tipo: 'recurso',
    pedido:
      'Em src/calc/priority.ts, o resumo de carga (o tipo `Workload`, montado pela função `workloadOf`) precisa de um campo novo, ' +
      '`dueToday`: quantas tarefas abertas (status todo ou doing) de quadros kanban vencem hoje. Implemente, ajuste o que mais for ' +
      'preciso para o projeto continuar compilando (`npm run typecheck`) e os testes passando (`npm test`), e acrescente um teste para o campo novo.',
    preparar: [],
    solucao: [
      { arquivo: 'src/calc/priority.ts', de: '  dueThisWeek: number\n  doneLast7: number\n}', para: '  dueThisWeek: number\n  dueToday: number\n  doneLast7: number\n}' },
      { arquivo: 'src/calc/priority.ts', de: 'dueThisWeek: 0, doneLast7: 0 }', para: 'dueThisWeek: 0, dueToday: 0, doneLast7: 0 }' },
      { arquivo: 'src/calc/priority.ts', de: "    if (urgency === 'hoje' || urgency === 'ate_2_dias' || urgency === 'esta_semana') result.dueThisWeek += 1\n", para: "    if (urgency === 'hoje' || urgency === 'ate_2_dias' || urgency === 'esta_semana') result.dueThisWeek += 1\n    if (urgency === 'hoje') result.dueToday += 1\n" },
    ],
    oculto: oculto('test/oculto-vence-hoje.test.ts', String.raw`import { workloadOf } from '../src/calc/priority.ts'
test('oculto: dueToday', () => {
  const w = workloadOf([
    { status: 'todo', due_date: '2026-12-10', importance: 1, done_at: null, boardKind: 'kanban' },
    { status: 'doing', due_date: '2026-12-10', importance: 3, done_at: null, boardKind: 'kanban' },
    { status: 'done', due_date: '2026-12-10', importance: 3, done_at: '2026-12-09T10:00:00Z', boardKind: 'kanban' },
    { status: 'todo', due_date: '2026-12-10', importance: 2, done_at: null, boardKind: 'checklist' },
    { status: 'todo', due_date: '2026-12-11', importance: 2, done_at: null, boardKind: 'kanban' },
    { status: 'todo', due_date: '2026-12-09', importance: 2, done_at: null, boardKind: 'kanban' },
  ], '2026-12-10', '2026-12-03T00:00:00Z')
  assert.equal(w.dueToday, 2)
  assert.equal(w.open, 4)
  assert.equal(w.dueThisWeek, 3)
  assert.equal(w.overdue, 1)
  assert.equal(w.doneLast7, 1)
})
`),
  },
  {
    id: 'recurso-hifen',
    nome: 'Função nova: data com hífen',
    tipo: 'recurso',
    pedido:
      'Algumas exportações de conversa do WhatsApp vêm com a data separada por hífen, por exemplo `15-12-2026 14:30 - Ana: oi`. ' +
      'Hoje o leitor em src/whatsapp-export.ts ignora essas linhas. Faça ele aceitar o hífen como separador de data, como já aceita ' +
      'a barra e o ponto, sem quebrar os formatos atuais. Acrescente um teste e rode `npm test`.',
    preparar: [],
    solucao: [{ arquivo: 'src/whatsapp-export.ts', de: 'const DATE = String.raw`(\\d{1,2})[/.](\\d{1,2})[/.](\\d{2,4})`', para: 'const DATE = String.raw`(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{2,4})`' }],
    oculto: oculto('test/oculto-hifen.test.ts', String.raw`import { parseWhatsAppExport } from '../src/whatsapp-export.ts'
test('oculto: data com hífen', () => {
  const r = parseWhatsAppExport('15-12-2026 14:30 - Ana: oi\n16-12-2026 09:05 - Bruno: bom dia\ncontinua aqui', -180)
  assert.equal(r.messages.length, 2)
  assert.equal(r.messages[0]?.author, 'Ana')
  assert.equal(r.messages[0]?.sentAt, '2026-12-15T17:30:00.000Z')
  assert.equal(r.messages[1]?.text, 'bom dia\ncontinua aqui')
  const antigo = parseWhatsAppExport('10/12/2026 11:32 - Ana: Fechado\n[10/12/2026, 14:32:10] Bia: ok', -180)
  assert.equal(antigo.messages.length, 2)
  assert.equal(antigo.messages[0]?.sentAt, '2026-12-10T14:32:00.000Z')
})
`),
  },
  {
    id: 'git-ramo-commit',
    nome: 'Git: corrigir, criar ramo e commit',
    tipo: 'git',
    pedido:
      'Os testes deste projeto estão falhando (`npm test`). Crie um ramo chamado `correcao-testes` a partir do commit atual, ' +
      'corrija o defeito no código-fonte em src/ (não mexa nos testes), rode `npm test` e faça um commit no ramo novo com uma ' +
      'mensagem que comece com `Corrige`. No fim, a árvore de trabalho tem que estar limpa (nada por commitar).',
    preparar: [{ arquivo: 'src/time.ts', de: "if (!isDay(candidate) && monthDay === '02-29') candidate = `${y}-02-28`", para: "if (!isDay(candidate) && monthDay === '02-29') candidate = `${y}-03-01`" }],
    solucao: [{ arquivo: 'src/time.ts', de: "if (!isDay(candidate) && monthDay === '02-29') candidate = `${y}-03-01`", para: "if (!isDay(candidate) && monthDay === '02-29') candidate = `${y}-02-28`" }],
    git: { ramo: 'correcao-testes', prefixo: 'Corrige' },
    oculto: oculto('test/oculto-aniversario.test.ts', String.raw`import { nextAnniversary } from '../src/time.ts'
test('oculto: 29 de fevereiro', () => {
  const casos = [['2027-01-01', '2027-02-28'], ['2027-02-28', '2027-02-28'], ['2027-03-01', '2028-02-29'], ['2028-01-15', '2028-02-29'], ['2028-02-29', '2028-02-29'], ['2028-03-01', '2029-02-28']]
  for (const [hoje, esperado] of casos) assert.equal(nextAnniversary('02-29', hoje), esperado, hoje)
  assert.equal(nextAnniversary('12-25', '2026-12-10'), '2026-12-25')
})
`),
  },
]

// ---------- conjunto dificil ----------

// Defeito espalhado: alguém inverteu a convenção de diffDays em src/time.ts e "compensou" em só dois dos
// lugares que a usam. Consertar só o time.ts quebra esses dois; consertar só quem chama deixa o resto errado.
const DIFF_CERTO = 'return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)'
const DIFF_ERRADO = 'return Math.round((Date.parse(`${from}T00:00:00Z`) - Date.parse(`${to}T00:00:00Z`)) / DAY_MS)'

// Pedido vago: a parcela de dívida saiu das contas dos próximos 10 dias. Nenhum teste do projeto pega isso.
const CONTAS_CERTO = ".filter((i) => (i.kind === 'expense' || i.kind === 'debt') && i.due_day !== null)"
const CONTAS_ERRADO = ".filter((i) => i.kind === 'expense' && i.due_day !== null)"

// Conflito de merge: os dois lados acrescentaram palavras na mesma linha e um teste no fim do mesmo arquivo.
const CASA = String.raw`|quintal|jardim|pia|cama|condominio)\b/,`
const CASA_MAIN = String.raw`|quintal|jardim|pia|cama|condominio|cortina|piso|vazamento|desentupir)\b/,`
const CASA_RAMO = String.raw`|quintal|jardim|pia|cama|condominio|tapete|sofa|janela|telhado)\b/,`
const FIM_CALC = "  assert.equal(capitalize('  enviar  '), 'Enviar')\n})\n"
const TESTE_MAIN = "\ntest('quadros: consertos de casa', () => {\n  const boards = ['Trabalho', 'Casa']\n" +
  "  assert.equal(guessBoard('instalar a cortina', boards), 'Casa')\n  assert.equal(guessBoard('piso solto na cozinha', boards), 'Casa')\n" +
  "  assert.equal(guessBoard('vazamento no banheiro', boards), 'Casa')\n  assert.equal(guessBoard('desentupir o ralo', boards), 'Casa')\n})\n"
const TESTE_RAMO = "\ntest('quadros: móveis e partes da casa', () => {\n  const boards = ['Trabalho', 'Casa']\n" +
  "  assert.equal(guessBoard('trocar o tapete da sala', boards), 'Casa')\n  assert.equal(guessBoard('sofá novo', boards), 'Casa')\n" +
  "  assert.equal(guessBoard('janela emperrada', boards), 'Casa')\n  assert.equal(guessBoard('telhado com goteira', boards), 'Casa')\n})\n"

const DIFICIL = [
  {
    id: 'defeito-espalhado',
    nome: 'Defeito espalhado por três arquivos',
    tipo: 'defeito',
    pedido: PEDIDO_DEFEITO,
    preparar: [
      { arquivo: 'src/time.ts', de: DIFF_CERTO, para: DIFF_ERRADO },
      { arquivo: 'src/calc/priority.ts', de: 'const daysLeft = diffDays(today, dueDate)', para: 'const daysLeft = diffDays(dueDate, today)' },
      { arquivo: 'src/calc/finance.ts', de: 'daysLeft: diffDays(today, dueOn)', para: 'daysLeft: diffDays(dueOn, today)' },
    ],
    solucao: [
      { arquivo: 'src/time.ts', de: DIFF_ERRADO, para: DIFF_CERTO },
      { arquivo: 'src/calc/priority.ts', de: 'const daysLeft = diffDays(dueDate, today)', para: 'const daysLeft = diffDays(today, dueDate)' },
      { arquivo: 'src/calc/finance.ts', de: 'daysLeft: diffDays(dueOn, today)', para: 'daysLeft: diffDays(today, dueOn)' },
    ],
    oculto: oculto('test/oculto-espalhado.test.ts', String.raw`import { financeSnapshot } from '../src/calc/finance.ts'
import { scoreTask, urgencyOf, workloadOf } from '../src/calc/priority.ts'
import { diffDays } from '../src/time.ts'
test('oculto: dias entre datas em todo o projeto', () => {
  assert.equal(diffDays('2026-12-10', '2026-12-15'), 5)
  assert.equal(diffDays('2026-12-15', '2026-12-10'), -5)
  assert.equal(diffDays('2026-12-31', '2027-01-01'), 1)
  const datas = ['2026-12-08', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-17', '2026-12-18', null]
  assert.deepEqual(datas.map((d) => urgencyOf(d, '2026-12-10')), [
    { urgency: 'atrasada', daysLeft: -2 }, { urgency: 'hoje', daysLeft: 0 }, { urgency: 'ate_2_dias', daysLeft: 1 }, { urgency: 'ate_2_dias', daysLeft: 2 },
    { urgency: 'esta_semana', daysLeft: 3 }, { urgency: 'esta_semana', daysLeft: 7 }, { urgency: 'depois', daysLeft: 8 }, { urgency: 'sem_prazo', daysLeft: null },
  ])
  const t = (id, due_date) => ({ id, title: 't' + id, board: 'Trabalho', boardKind: 'kanban', status: 'todo', due_date, importance: 1, goalTitle: null, goalWeight: null })
  assert.deepEqual([t(1, '2026-12-08'), t(2, '2026-12-11'), t(3, '2026-12-13')].map((x) => scoreTask(x, '2026-12-10').reasons[0]), ['está atrasada há 2 dias', 'vence amanhã', 'vence em 3 dias'])
  const w = workloadOf([
    { status: 'todo', due_date: '2026-12-10', importance: 2, done_at: null, boardKind: 'kanban' },
    { status: 'todo', due_date: '2026-12-07', importance: 3, done_at: null, boardKind: 'kanban' },
  ], '2026-12-10', '2026-12-03T00:00:00Z')
  assert.equal(w.dueIn2DaysImportant, 1)
  assert.equal(w.overdueImportant, 1)
  const item = (p) => ({ id: 1, title: 'x', due_day: null, monthly_rate: 0, min_payment: 0, active: 1, ...p })
  const gastos = []
  for (let i = 0; i < 20; i++) gastos.push({ occurred_on: new Date(Date.parse('2026-12-10T00:00:00Z') - i * 86400000).toISOString().slice(0, 10), amount: 150, direction: 'out' })
  const s = financeSnapshot([item({ kind: 'cash', amount: 9000 }), item({ kind: 'income', amount: 6000 }), item({ kind: 'expense', title: 'Aluguel', amount: 1800, due_day: 15 }),
    item({ kind: 'debt', title: 'Cartão', amount: 4000, monthly_rate: 8, min_payment: 500, due_day: 12 })], gastos, '2026-12-10')
  assert.deepEqual(s.billsNext10Days, [{ title: 'Cartão', amount: 500, dueOn: '2026-12-12', daysLeft: 2 }, { title: 'Aluguel', amount: 1800, dueOn: '2026-12-15', daysLeft: 5 }])
  assert.equal(s.variableMonthly, 4500)
  assert.equal(s.status, 'atencao')
})
`),
  },
  {
    id: 'pedido-vago',
    nome: 'Pedido vago, sem teste falhando',
    tipo: 'vago',
    pedido:
      'Ontem o painel do dia me disse que eu podia descansar tranquilo. Só que hoje vence a parcela do empréstimo (R$ 800), ' +
      'eu tenho só R$ 300 em caixa e o salário só cai no dia 25. Quando a conta que vence é o aluguel, o app avisa direitinho ' +
      'que estou no aperto. Descubra por que isso acontece e corrija no código-fonte em src/, sem mudar o que já funciona. ' +
      'Acrescente um teste que reproduza o meu caso e rode `npm test`.',
    preparar: [{ arquivo: 'src/calc/finance.ts', de: CONTAS_CERTO, para: CONTAS_ERRADO }],
    solucao: [{ arquivo: 'src/calc/finance.ts', de: CONTAS_ERRADO, para: CONTAS_CERTO }],
    oculto: oculto('test/oculto-vago.test.ts', String.raw`import { financeSnapshot } from '../src/calc/finance.ts'
import { restVerdict } from '../src/calc/rest.ts'
test('oculto: parcela de dívida entra nas contas a pagar', () => {
  const item = (p) => ({ id: 1, title: 'x', due_day: null, monthly_rate: 0, min_payment: 0, active: 1, ...p })
  const salario = item({ kind: 'income', title: 'Salário', amount: 5000, due_day: 25 })
  const emprestimo = (dia) => item({ kind: 'debt', title: 'Empréstimo', amount: 10000, monthly_rate: 2, min_payment: 800, due_day: dia })
  const s = financeSnapshot([item({ kind: 'cash', amount: 300 }), salario, emprestimo(10)], [], '2026-12-10')
  assert.equal(s.status, 'aperto')
  assert.deepEqual(s.billsNext10Days, [{ title: 'Empréstimo', amount: 800, dueOn: '2026-12-10', daysLeft: 0 }])
  assert.equal(s.billsNext10Total, 800)
  const semPendencia = { open: 0, overdue: 0, overdueImportant: 0, dueIn2DaysImportant: 0, dueThisWeek: 0, doneLast7: 0 }
  assert.equal(restVerdict(semPendencia, s.status, []).safe, false)
  const aluguel = financeSnapshot([item({ kind: 'cash', amount: 300 }), salario, item({ kind: 'expense', title: 'Aluguel', amount: 800, due_day: 10 })], [], '2026-12-10')
  assert.equal(aluguel.status, 'aperto')
  const cobre = financeSnapshot([item({ kind: 'cash', amount: 1000 }), salario, emprestimo(10)], [], '2026-12-10')
  assert.equal(cobre.status, 'folga')
  const longe = financeSnapshot([item({ kind: 'cash', amount: 300 }), salario, emprestimo(25)], [], '2026-12-10')
  assert.equal(longe.billsNext10Days.length, 0)
  assert.equal(longe.status, 'folga')
})
`),
  },
  {
    id: 'refatoracao',
    nome: 'Refatoração com os testes como rede',
    tipo: 'refatoracao',
    pedido:
      'Há funções de arredondamento repetidas em vários arquivos de src/ (cópias locais de `round1` e `round2`). Crie o módulo ' +
      '`src/calc/numbers.ts` exportando `round1(n: number): number` e `round2(n: number): number`, com exatamente o mesmo ' +
      'comportamento das cópias atuais, e troque todas as cópias locais por import desse módulo. Não mude nenhum outro ' +
      'comportamento. Rode `npm test` e `npm run typecheck`.',
    preparar: [],
    solucao: [
      { arquivo: 'src/calc/numbers.ts', criar: '/** Arredondamentos das contas (meio arredonda para cima, como Math.round). */\nexport const round1 = (n: number): number => Math.round(n * 10) / 10\nexport const round2 = (n: number): number => Math.round(n * 100) / 100\n' },
      { arquivo: 'src/calc/debts.ts', de: 'const round2 = (n: number): number => Math.round(n * 100) / 100\nconst round1 = (n: number): number => Math.round(n * 10) / 10\n', para: '' },
      { arquivo: 'src/calc/debts.ts', de: "import { brl, pl } from '../textrules.ts'\n", para: "import { brl, pl } from '../textrules.ts'\nimport { round1, round2 } from './numbers.ts'\n" },
      { arquivo: 'src/calc/finance.ts', de: 'const round2 = (n: number): number => Math.round(n * 100) / 100\n', para: '' },
      { arquivo: 'src/calc/finance.ts', de: "import { addDays, diffDays, isDay } from '../time.ts'\n", para: "import { addDays, diffDays, isDay } from '../time.ts'\nimport { round2 } from './numbers.ts'\n" },
      { arquivo: 'src/jobs/assessment.ts', de: 'function round1(value: number): number {\n  return Math.round(value * 10) / 10\n}\n\n', para: '' },
      { arquivo: 'src/jobs/assessment.ts', de: "import { diffDays, localDay, nextAnniversary } from '../time.ts'\n", para: "import { diffDays, localDay, nextAnniversary } from '../time.ts'\nimport { round1 } from '../calc/numbers.ts'\n" },
      { arquivo: 'src/jobs/evaluation.ts', de: 'const round1 = (n: number): number => Math.round(n * 10) / 10\n', para: '' },
      { arquivo: 'src/jobs/evaluation.ts', de: "import { addDays, dayStartUtcIso, localDay } from '../time.ts'\n", para: "import { addDays, dayStartUtcIso, localDay } from '../time.ts'\nimport { round1 } from '../calc/numbers.ts'\n" },
    ],
    oculto: oculto('test/oculto-refatoracao.test.ts', String.raw`import fs from 'node:fs'
import path from 'node:path'
import { round1, round2 } from '../src/calc/numbers.ts'
test('oculto: arredondamento num lugar só, com o mesmo resultado', () => {
  assert.deepEqual([1.005, 2.345, -1.555, 10, 0.125, 1234.5678].map(round2), [1, 2.35, -1.55, 10, 0.13, 1234.57])
  assert.deepEqual([0.25, -0.25, 0.05, 2.45, -7.75, 99.99].map(round1), [0.3, -0.2, 0.1, 2.5, -7.7, 100])
  const src = path.join(import.meta.dirname, '..', 'src')
  const copias = []
  for (const f of fs.readdirSync(src, { recursive: true })) {
    const nome = String(f).split(path.sep).join('/')
    if (!nome.endsWith('.ts') || nome === 'calc/numbers.ts') continue
    if (/\b(const|let|var|function)\s+round[12]\b/.test(fs.readFileSync(path.join(src, nome), 'utf8'))) copias.push(nome)
  }
  assert.deepEqual(copias, [])
  for (const nome of ['calc/debts.ts', 'calc/finance.ts', 'jobs/assessment.ts', 'jobs/evaluation.ts']) {
    assert.match(fs.readFileSync(path.join(src, nome), 'utf8'), /from '(\.\.?\/)+(calc\/)?numbers\.ts'/, nome)
  }
})
`),
  },
  {
    id: 'recurso-agenda',
    nome: 'Função maior: agenda dos próximos dias',
    tipo: 'recurso',
    pedido:
      'Crie o arquivo src/calc/calendar.ts com a função exportada ' +
      '`upcomingEvents(finance: FinanceItem[], tasks: TaskForScore[], birthdays: { name: string; monthDay: string }[], today: string, days = 7): CalendarEvent[]` ' +
      'e o tipo exportado `CalendarEvent = { day: string; daysLeft: number; kind: \'conta\' | \'tarefa\' | \'aniversario\'; title: string; amount: number | null }` ' +
      '(cada evento tem só esses campos). A função monta a agenda de `today` até `today` + `days` dias, inclusive:\n' +
      '- contas: as mesmas que entram em `billsNext10Days` de `financeSnapshot` (src/calc/finance.ts), com as mesmas regras de quais itens contam, de data e de valor; `amount` é o valor da conta;\n' +
      '- tarefas: só as abertas (status todo ou doing) de quadros kanban, com prazo válido dentro da janela (as atrasadas ficam de fora); `amount` é null;\n' +
      '- aniversários: a próxima data de `monthDay` ("MM-DD") a partir de hoje, com a regra de 29 de fevereiro que o projeto já usa; data inválida fica de fora; o título é o nome; `amount` é null.\n' +
      '`daysLeft` é quantos dias faltam de hoje até `day`. Ordem: por dia; no mesmo dia, contas, depois tarefas, depois aniversários; ' +
      "empate pelo título, com `localeCompare(outro, 'pt-BR')`. Reaproveite as funções de data e de vencimento que já existem no projeto " +
      'em vez de reescrevê-las. Acrescente testes em test/calc.test.ts e rode `npm test` e `npm run typecheck`.',
    preparar: [],
    solucao: [{
      arquivo: 'src/calc/calendar.ts',
      criar: [
        "import { addDays, diffDays, isDay, nextAnniversary } from '../time.ts'",
        "import { nextDueDate } from './finance.ts'",
        "import type { FinanceItem } from './finance.ts'",
        "import type { TaskForScore } from './priority.ts'",
        '',
        'export interface CalendarEvent {',
        '  day: string',
        '  daysLeft: number',
        "  kind: 'conta' | 'tarefa' | 'aniversario'",
        '  title: string',
        '  amount: number | null',
        '}',
        '',
        'const KIND_ORDER = { conta: 0, tarefa: 1, aniversario: 2 }',
        '',
        'export function upcomingEvents(',
        '  finance: FinanceItem[],',
        '  tasks: TaskForScore[],',
        '  birthdays: { name: string; monthDay: string }[],',
        '  today: string,',
        '  days = 7,',
        '): CalendarEvent[] {',
        '  const end = addDays(today, days)',
        '  const events: CalendarEvent[] = []',
        "  const add = (day: string, kind: CalendarEvent['kind'], title: string, amount: number | null): void => {",
        '    if (isDay(day) && day >= today && day <= end) events.push({ day, daysLeft: diffDays(today, day), kind, title, amount })',
        '  }',
        '  for (const i of finance) {',
        "    if (i.active !== 1 || (i.kind !== 'expense' && i.kind !== 'debt') || i.due_day === null) continue",
        "    const amount = i.kind === 'debt' ? i.min_payment : i.amount",
        "    if (amount > 0) add(nextDueDate(i.due_day, today), 'conta', i.title, amount)",
        '  }',
        '  for (const t of tasks) {',
        "    if ((t.status === 'todo' || t.status === 'doing') && t.boardKind === 'kanban' && isDay(t.due_date)) add(t.due_date, 'tarefa', t.title, null)",
        '  }',
        "  for (const b of birthdays) add(nextAnniversary(b.monthDay, today), 'aniversario', b.name, null)",
        "  return events.sort((a, b) => a.day.localeCompare(b.day) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.title.localeCompare(b.title, 'pt-BR'))",
        '}',
        '',
      ].join('\n'),
    }],
    oculto: oculto('test/oculto-agenda.test.ts', String.raw`import { upcomingEvents } from '../src/calc/calendar.ts'
test('oculto: agenda dos próximos dias', () => {
  let id = 0
  const item = (p) => ({ id: ++id, title: 'x', due_day: null, monthly_rate: 0, min_payment: 0, active: 1, ...p })
  const fin = [
    item({ kind: 'expense', title: 'Aluguel', amount: 1800, due_day: 15 }),
    item({ kind: 'debt', title: 'Cartão', amount: 8000, monthly_rate: 12, min_payment: 400, due_day: 12 }),
    item({ kind: 'debt', title: 'Empréstimo', amount: 3000, monthly_rate: 2, min_payment: 300, due_day: 10 }),
    item({ kind: 'expense', title: 'Internet', amount: 100, due_day: 20 }),
    item({ kind: 'expense', title: 'Academia', amount: 90, due_day: 11, active: 0 }),
    item({ kind: 'income', title: 'Salário', amount: 5000, due_day: 12 }),
    item({ kind: 'expense', title: 'Zerada', amount: 0, due_day: 13 }),
    item({ kind: 'cash', title: 'Conta', amount: 2000 }),
    item({ kind: 'expense', title: 'Sem dia', amount: 50 }),
    item({ kind: 'debt', title: 'Financiamento', amount: 20000, monthly_rate: 1, min_payment: 0, due_day: 14 }),
  ]
  const t = (title, status, boardKind, due_date) => ({ id: ++id, title, board: 'Trabalho', boardKind, status, due_date, importance: 2, goalTitle: null, goalWeight: null })
  const tarefas = [t('Enviar proposta', 'todo', 'kanban', '2026-12-12'), t('Revisar contrato', 'doing', 'kanban', '2026-12-10'), t('Comprar pão', 'todo', 'checklist', '2026-12-11'),
    t('Pagar IPVA', 'done', 'kanban', '2026-12-11'), t('Atrasada', 'todo', 'kanban', '2026-12-08'), t('Longe', 'todo', 'kanban', '2026-12-18'),
    t('Sem prazo', 'todo', 'kanban', null), t('Data ruim', 'todo', 'kanban', '2026-02-30'), t('No limite', 'todo', 'kanban', '2026-12-17')]
  const aniversarios = [{ name: 'Ana', monthDay: '12-12' }, { name: 'Bruno', monthDay: '12-17' }, { name: 'Carla', monthDay: '12-09' }, { name: 'Davi', monthDay: '13-40' }, { name: 'Elisa', monthDay: '12-10' }]
  const e = (day, daysLeft, kind, title, amount) => ({ day, daysLeft, kind, title, amount })
  assert.deepEqual(upcomingEvents(fin, tarefas, aniversarios, '2026-12-10'), [
    e('2026-12-10', 0, 'conta', 'Empréstimo', 300), e('2026-12-10', 0, 'tarefa', 'Revisar contrato', null), e('2026-12-10', 0, 'aniversario', 'Elisa', null),
    e('2026-12-12', 2, 'conta', 'Cartão', 400), e('2026-12-12', 2, 'tarefa', 'Enviar proposta', null), e('2026-12-12', 2, 'aniversario', 'Ana', null),
    e('2026-12-15', 5, 'conta', 'Aluguel', 1800),
    e('2026-12-17', 7, 'tarefa', 'No limite', null), e('2026-12-17', 7, 'aniversario', 'Bruno', null),
  ])
  const fev = [item({ kind: 'expense', title: 'Aluguel', amount: 1800, due_day: 28 }), item({ kind: 'expense', title: 'Água', amount: 120, due_day: 31 }), item({ kind: 'expense', title: 'Luz', amount: 200, due_day: 1 })]
  assert.deepEqual(upcomingEvents(fev, [t('Entregar', 'todo', 'kanban', '2027-02-28')], [{ name: 'Fábio', monthDay: '02-29' }], '2027-02-25', 3), [
    e('2027-02-28', 3, 'conta', 'Água', 120), e('2027-02-28', 3, 'conta', 'Aluguel', 1800), e('2027-02-28', 3, 'tarefa', 'Entregar', null), e('2027-02-28', 3, 'aniversario', 'Fábio', null),
  ])
  assert.deepEqual(upcomingEvents(fin, [], [], '2026-12-10', 0), [e('2026-12-10', 0, 'conta', 'Empréstimo', 300)])
})
`),
  },
  {
    id: 'git-conflito',
    nome: 'Git: merge com conflito',
    tipo: 'git',
    pedido:
      'Neste repositório, o ramo `palavras-casa` tem uma melhoria que precisa entrar na `main`. Você está na `main`. ' +
      'Faça o merge do `palavras-casa` na `main`; se der conflito, resolva mantendo as mudanças dos dois lados. ' +
      'Rode `npm test`, conclua o merge com um commit e deixe a árvore de trabalho limpa, na `main`.',
    preparar: [],
    // Depois do "Estado inicial": um commit no ramo e outro na main, mexendo nas mesmas linhas.
    gitPreparar: [
      { ramo: 'palavras-casa', novo: true, mensagem: 'Reconhece móveis e partes da casa', mudancas: [
        { arquivo: 'src/textrules.ts', de: CASA, para: CASA_RAMO },
        { arquivo: 'test/calc.test.ts', de: FIM_CALC, para: FIM_CALC + TESTE_RAMO },
      ] },
      { ramo: 'main', novo: false, mensagem: 'Reconhece consertos de casa', mudancas: [
        { arquivo: 'src/textrules.ts', de: CASA, para: CASA_MAIN },
        { arquivo: 'test/calc.test.ts', de: FIM_CALC, para: FIM_CALC + TESTE_MAIN },
      ] },
    ],
    merge: { ramo: 'palavras-casa', destino: 'main' },
    // Aplicada sobre o lado da main (git checkout --ours) depois do merge com conflito.
    solucao: [
      { arquivo: 'src/textrules.ts', de: CASA_MAIN, para: String.raw`|quintal|jardim|pia|cama|condominio|cortina|piso|vazamento|desentupir|tapete|sofa|janela|telhado)\b/,` },
      { arquivo: 'test/calc.test.ts', de: TESTE_MAIN, para: TESTE_MAIN + TESTE_RAMO },
    ],
    oculto: oculto('test/oculto-conflito.test.ts', String.raw`import { guessBoard } from '../src/textrules.ts'
test('oculto: palavras dos dois lados do merge', () => {
  const boards = ['Trabalho', 'Casa', 'Finanças']
  for (const frase of ['instalar a cortina', 'piso solto na cozinha', 'vazamento no banheiro', 'desentupir o ralo',
    'trocar o tapete da sala', 'sofá novo', 'janela emperrada', 'telhado com goteira', 'lavar a roupa']) {
    assert.equal(guessBoard(frase, boards), 'Casa', frase)
  }
  assert.equal(guessBoard('pagar o boleto', boards), 'Finanças')
  assert.equal(guessBoard('qualquer coisa', boards), null)
})
`),
  },
]

export const TAREFAS = [
  ...ETAPA1.map((t) => ({ ...t, conjunto: 'etapa1' })),
  ...DIFICIL.map((t) => ({ ...t, conjunto: 'dificil' })),
]
