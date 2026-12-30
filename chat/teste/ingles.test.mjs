// Regras do curso de inglês: o curso, a leitura da correção do modelo, a voz e o detector de fala.
// As regras da v2 (trilha, níveis, baralho, sequência com congelamentos, pontos, rotas) estão em ingles-v2.test.mjs.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { CURSO, MISSOES, NIVEIS, UNIDADES } from '../ingles-curso.mjs'
import { instrucaoDoParceiro, lerCorrecao, limparProgresso, patente, pedidoDeCorrecao } from '../ingles.mjs'

test('o curso tem 5 estágios, 15 unidades e 60 missões bem formadas', () => {
  assert.equal(CURSO.estagios.length, 5)
  assert.equal(UNIDADES.length, 15)
  assert.equal(MISSOES.length, 60)
  assert.equal(new Set(MISSOES.map((m) => m.id)).size, 60)
  for (const u of UNIDADES) {
    assert.equal(u.missoes.length, 4, u.id)
    assert.deepEqual(u.missoes.map((m) => m.desafio), [false, false, false, true], `${u.id}: o desafio é a última`)
  }
  for (const m of MISSOES) {
    assert.match(m.id, /^e\du\dm\d$/, m.id)
    assert.ok(NIVEIS[m.nivel], `${m.id}: nível`)
    assert.ok(m.titulo && m.papel && m.cenario && m.abertura, `${m.id}: textos`)
    assert.equal(m.objetivos.length, 3, `${m.id}: três objetivos`)
    assert.equal(m.frases.length, m.desafio ? 0 : 3, `${m.id}: frases`)
    assert.ok(m.turnos >= 5 && m.turnos <= 8, `${m.id}: falas mínimas`)
    assert.match(m.abertura, /[?.!]$/, `${m.id}: a abertura é uma fala inteira`)
  }
})

test('patente pelos pontos', () => {
  assert.deepEqual(patente(0), { numero: 1, nome: 'Iniciante', de: 0, ate: 300 })
  assert.equal(patente(300).nome, 'Viajante')
  assert.equal(patente(899).nome, 'Viajante')
  assert.deepEqual(patente(99_999), { numero: 6, nome: 'Fluente', de: 5500, ate: null })
})

test('o progresso guarda só o que o formato conhece (e sai sempre na versão 2)', () => {
  const p = limparProgresso({ xp: '120', intruso: 1, missoes: { e1u1m1: { estrelas: 9, vezes: 2, feita: '2026-12-18T10:00:00.000Z' }, naoexiste: { estrelas: 3 } }, dias: { '2026-12-18': { xp: 70, falas: 6 }, ontem: { xp: 1 } }, erros: [{ dito: 'a', certo: 'b', tipo: 'inventado' }, { dito: '', certo: 'x' }] }, { hoje: '2026-12-20' })
  assert.equal(p.versao, 2)
  assert.equal(p.xp, 120)
  assert.equal('intruso' in p, false)
  assert.deepEqual(p.missoes, { e1u1m1: { nivel: 3, vezes: 2, feita: '2026-12-18T10:00:00.000Z', ultima: '2026-12-18T10:00:00.000Z', falhas: {} } })
  assert.deepEqual(Object.keys(p.dias), ['2026-12-18'])
  assert.equal(p.erros.length, 1)
  assert.equal(p.erros[0].tipo, 'grammar')
})

test('a correção do modelo é conferida antes de valer', () => {
  const fala = 'I have 30 years and I work with programming since 6 years'
  const json = JSON.stringify({
    corrigido: 'I am 30 years old and I have been working in programming for six years.',
    erros: [
      { dito: 'I have thirty years', certo: 'I am 30 years old', tipo: 'grammar', explicacao: 'Idade usa to be.' },
      { dito: 'since 6 years', certo: 'for six years', tipo: 'preposition', explicacao: 'Duração usa for.' },
      { dito: 'I pretend to move', certo: 'I intend to move', tipo: 'false_friend', explicacao: 'Não foi dito.' },
      { dito: 'work with', certo: 'Work with', tipo: 'grammar', explicacao: 'Igual ao que foi dito.' },
    ],
    melhor: 'I am 30 years old and I have been working in programming for six years.',
    objetivos: ['A', 'b', 'x', 'b'],
    nivel: 9,
  })
  const c = lerCorrecao(`Claro:\n${json}\nFim.`, fala)
  assert.deepEqual(c.erros.map((e) => e.certo), ['I am 30 years old', 'for six years'], 'ficam o erro citado com número por extenso e o literal; saem o inventado e o igual')
  assert.equal(c.limpo, false)
  assert.equal(c.melhor, '', 'versão "melhor" igual à corrigida não se repete')
  assert.deepEqual(c.objetivos, ['a', 'b'])
  assert.equal(c.nivel, 5)
  // O mesmo trecho apontado duas vezes fica uma vez só (visto com o modelo de verdade em 18/12).
  const repetido = lerCorrecao(JSON.stringify({ corrigido: 'I will fix it by tomorrow', erros: [{ dito: 'fix until tomorrow', certo: 'fix it by tomorrow', tipo: 'preposition', explicacao: 'Prazo usa by.' }, { dito: 'fix until tomorrow', certo: 'fix it by tomorrow', tipo: 'grammar', explicacao: 'Falta o objeto.' }, { dito: 'until tomorrow', certo: 'by tomorrow', tipo: 'preposition', explicacao: 'De novo.' }], melhor: '', objetivos: [], nivel: 3 }), 'I will fix until tomorrow')
  assert.equal(repetido.erros.length, 1)
  // Sem JSON legível, a fala passa sem correção e sem bônus de acerto.
  const s = lerCorrecao('não consegui', fala)
  assert.equal(s.semCorrecao, true)
  assert.deepEqual(s.erros, [])
  assert.equal(s.corrigido, fala)
  // Fala certa: lista vazia é fala limpa.
  assert.equal(lerCorrecao('{"corrigido":"Nice to meet you.","erros":[],"melhor":"","objetivos":[],"nivel":3}', 'Nice to meet you').limpo, true)
})

test('as instruções ao modelo levam o papel, o nível e os objetivos', () => {
  const m = MISSOES.find((x) => x.id === 'e3u1m1')
  const parceiro = instrucaoDoParceiro(m)
  assert.ok(parceiro.includes(m.papel) && parceiro.includes(NIVEIS.B1) && parceiro.includes(m.objetivos[2]))
  assert.match(parceiro, /Never correct his English/)
  const [sistema, usuario] = pedidoDeCorrecao(m, [{ papel: 'assistant', texto: m.abertura }], 'I am developer')
  assert.match(sistema.content, /JSON only/)
  assert.ok(usuario.content.includes('<<<I am developer>>>') && usuario.content.includes(`PARTNER: ${m.abertura}`))
})

// ---------- bate-papo por voz ----------

test('no bate-papo o parceiro fala ainda mais curto, como numa conversa de verdade', () => {
  const m = MISSOES[0]
  assert.match(instrucaoDoParceiro(m, { batePapo: true }), /at most 30 words/)
  assert.match(instrucaoDoParceiro(m), /at most 45 words/)
  assert.match(instrucaoDoParceiro(m, { batePapo: true }), /Never correct his English/)
})

test('o texto que chega aos pedaços vira frases prontas para a voz, sem cortar número nem abreviação', async () => {
  const { dividirFrases } = await import('../voz.mjs')
  assert.deepEqual(dividirFrases('Nice to meet you. How long have you'), { prontas: ['Nice to meet you.'], resto: 'How long have you' })
  assert.deepEqual(dividirFrases('It costs 3.5 dollars'), { prontas: [], resto: 'It costs 3.5 dollars' }, '3.5 não é fim de frase')
  assert.deepEqual(dividirFrases('Talk to Mr. Smith about it. He knows. '), { prontas: ['Talk to Mr. Smith about it.'], resto: 'He knows. ' }, 'Mr. não corta; frase curta espera a próxima')
  assert.deepEqual(dividirFrases('Oh. That sounds great! What did you do next?', { fim: true }).prontas, ['Oh. That sounds great!', 'What did you do next?'], 'frase curta junta com a seguinte')
  assert.deepEqual(dividirFrases('Really?', { fim: true }).prontas, ['Really?'], 'no fim, o que sobrou vai mesmo curto')
  assert.deepEqual(dividirFrases('  ', { fim: true }).prontas, [])
})

test('a voz não lê marcação, emoji nem rubrica; "um" sozinho não é fala', async () => {
  const { paraFala, soPreenchimento } = await import('../voz.mjs')
  assert.equal(paraFala('*smiles* Hi **there**! 😀 [laughs] How are you?'), 'Hi there! How are you?')
  assert.equal(paraFala('I *really* like it. *laughs*'), 'I really like it.')
  assert.equal(paraFala('Great! *nods* Tell me more.'), 'Great! Tell me more.')
  assert.equal(soPreenchimento('Um...'), true)
  assert.equal(soPreenchimento('uh hmm, er'), true)
  assert.equal(soPreenchimento('Um, I think so.'), false)
  assert.equal(soPreenchimento(''), true)
})

test('PCM de 16 bits vai e volta, e o WAV sai com o cabeçalho certo', async () => {
  const { floatParaPcm16, pcm16ParaFloat, wav, dbfs } = await import('../voz.mjs')
  const amostras = Float32Array.from([0, 0.5, -0.5, 1, -1, 1.7])
  const volta = pcm16ParaFloat(floatParaPcm16(amostras))
  assert.equal(volta.length, 6)
  for (const [i, esperado] of [0, 0.5, -0.5, 1, -1, 1].entries()) assert.ok(Math.abs(volta[i] - esperado) < 1e-4, `amostra ${i}`)
  const arquivo = wav(amostras, 24000)
  assert.equal(arquivo.length, 44 + 12)
  assert.equal(arquivo.toString('ascii', 0, 4), 'RIFF')
  assert.equal(arquivo.toString('ascii', 8, 12), 'WAVE')
  assert.equal(arquivo.readUInt32LE(24), 24000)
  assert.equal(arquivo.readUInt32LE(40), 12)
  assert.equal(dbfs(new Float32Array(100)), -100)
  assert.ok(Math.abs(dbfs(new Float32Array(100).fill(0.5)) - -6.02) < 0.01)
})

test('as vozes do Kokoro em inglês têm número único e a padrão existe', async () => {
  const { VOZES, VOZ_PADRAO, vozPorId } = await import('../voz.mjs')
  assert.equal(new Set(VOZES.map((v) => v.sid)).size, VOZES.length)
  assert.ok(VOZES.every((v) => /^[ab][fm]_[a-z]+$/.test(v.id) && v.sid >= 0 && v.sid <= 27))
  assert.equal(vozPorId(VOZ_PADRAO).id, 'af_heart')
  assert.equal(vozPorId('inexistente').id, 'af_heart')
})

// O detector de fala roda no navegador (web/ingles-escuta.js): o teste carrega o arquivo como a página carrega.
const PASTA_WEB = process.env.INGLES_WEB_DIR ? path.resolve(process.env.INGLES_WEB_DIR) : fileURLToPath(new URL('../web/', import.meta.url))
const Escuta = new Function(`${fs.readFileSync(path.join(PASTA_WEB, 'ingles-escuta.js'), 'utf8')}; return Escuta`)()

function blocos(amplitude, ms) {
  return Array.from({ length: ms / 20 }, () => { const b = new Float32Array(320); for (let i = 0; i < 320; i++) b[i] = amplitude * Math.sin(i / 3) + (Math.random() - 0.5) * 0.002; return b })
}
function passar(detector, lista, opcoes) { return lista.map((b) => detector.bloco(b, opcoes)).filter((ev) => ev.tipo !== 'nivel') }

test('detector: acha o começo e o fim da fala, com um pouco de antes e de depois', () => {
  const d = Escuta.criarDetector({ fimMs: 600 })
  passar(d, blocos(0.001, 1000)) // um segundo de sala quieta: o piso desce
  assert.ok(d.piso < -55, `piso ${d.piso}`)
  const eventos = passar(d, [...blocos(0.2, 1200), ...blocos(0.001, 800)])
  assert.deepEqual(eventos.map((ev) => ev.tipo), ['inicio', 'fim'])
  const fala = eventos[1]
  // 1,2 s de fala + até 300 ms de antes + 300 ms de silêncio no fim.
  assert.ok(fala.ms >= 1200 && fala.ms <= 1200 + 300 + 320, `${fala.ms} ms`)
  assert.equal(d.falando, false)
})

test('detector: pausa curta no meio não corta a frase; pausa longa corta', () => {
  const d = Escuta.criarDetector({ fimMs: 900 })
  passar(d, blocos(0.001, 600))
  const juntos = passar(d, [...blocos(0.2, 500), ...blocos(0.001, 500), ...blocos(0.2, 500), ...blocos(0.001, 1000)])
  assert.deepEqual(juntos.map((ev) => ev.tipo), ['inicio', 'fim'], 'meio segundo de pausa é a mesma fala')
  assert.ok(juntos[1].ms >= 1500)
  d.ajustar({ fimMs: 400 })
  const separados = passar(d, [...blocos(0.2, 500), ...blocos(0.001, 500), ...blocos(0.2, 500), ...blocos(0.001, 600)])
  assert.deepEqual(separados.map((ev) => ev.tipo), ['inicio', 'fim', 'inicio', 'fim'])
})

test('detector: estalo curto é descartado, ruído constante sobe o piso e enquanto o parceiro fala é preciso mais', () => {
  const d = Escuta.criarDetector({ fimMs: 500 })
  passar(d, blocos(0.001, 600))
  assert.deepEqual(passar(d, [...blocos(0.3, 80), ...blocos(0.001, 700)]).map((ev) => ev.tipo), ['inicio', 'descartado'])
  // Ventilador forte ligado de repente: no começo parece fala (vai uma vez, e o Silero do servidor descarta),
  // depois de 3 s vira o piso e deixa de disparar.
  const ruido = Escuta.criarDetector({ fimMs: 500 })
  passar(ruido, blocos(0.001, 400))
  const primeiros = passar(ruido, blocos(0.02, 12000))
  assert.ok(primeiros.length <= 2, `no máximo um disparo (${primeiros.map((ev) => ev.tipo)})`)
  assert.ok(ruido.piso > -40, `piso subiu para ${ruido.piso.toFixed(1)}`)
  assert.deepEqual(passar(ruido, blocos(0.02, 3000)), [])
  // E com o ventilador ligado, a fala (mais alta que ele) continua sendo achada.
  assert.deepEqual(passar(ruido, [...blocos(0.3, 600), ...blocos(0.02, 700)]).map((ev) => ev.tipo), ['inicio', 'fim'])
  // Exigente: 100 ms de fala não bastam para interromper o parceiro; 300 ms bastam.
  const e = Escuta.criarDetector({ fimMs: 500 })
  passar(e, blocos(0.001, 600))
  assert.deepEqual(passar(e, [...blocos(0.2, 100), ...blocos(0.001, 300)], { exigente: true }), [])
  assert.deepEqual(passar(e, blocos(0.2, 300), { exigente: true }).map((ev) => ev.tipo), ['inicio'])
})

test('detector: fala que não acaba é enviada aos 30 s; PCM vai ao servidor em little-endian', () => {
  const d = Escuta.criarDetector({ fimMs: 900, maxMs: 2000 })
  passar(d, blocos(0.001, 400))
  const eventos = passar(d, blocos(0.2, 2600))
  assert.deepEqual(eventos.slice(0, 2).map((ev) => ev.tipo), ['inicio', 'fim'])
  assert.ok(eventos[1].ms >= 2000 && eventos[1].ms <= 2400, `${eventos[1].ms} ms`)
  const pcm = new DataView(Escuta.paraPcm16(Float32Array.from([0.5, -1])))
  assert.equal(pcm.getInt16(0, true), 16383)
  assert.equal(pcm.getInt16(2, true), -32768)
  const volta = Escuta.dePcm16Base64(Buffer.from(Escuta.paraPcm16(Float32Array.from([0.25, -0.25]))).toString('base64'))
  assert.ok(Math.abs(volta[0] - 0.25) < 1e-3 && Math.abs(volta[1] + 0.25) < 1e-3)
})

test('a voz recebe números por extenso: ano, hora, dinheiro, porcentagem, ordinal, decimal e intervalo', async () => {
  const { numerosPorExtenso, porExtenso, ano } = await import('../voz.mjs')
  assert.equal(porExtenso(28), 'twenty eight')
  assert.equal(porExtenso(1205), 'one thousand two hundred five')
  assert.equal(porExtenso(3000000), 'three million')
  assert.equal(ano(2020), 'twenty twenty')
  assert.equal(ano(2005), 'two thousand five')
  assert.equal(ano(1907), 'nineteen oh seven')
  assert.equal(numerosPorExtenso('I have 30 years and started in 2020.'), 'I have thirty years and started in twenty twenty.')
  assert.equal(numerosPorExtenso('It costs $12.50 or R$ 60, about 15% more.'), 'It costs twelve dollars and fifty cents or sixty reais, about fifteen percent more.')
  assert.equal(numerosPorExtenso('At 9:30 am, 9:05, 10:00 or 7pm.'), "At nine thirty a m, nine oh five, ten o'clock or seven p m.")
  assert.equal(numerosPorExtenso('The 1st, 2nd, 3rd and 21st days.'), 'The first, second, third and twenty first days.')
  assert.equal(numerosPorExtenso('3.5 million users, 1,500 teams, 5-10 people, $1.'), 'three point five million users, fifteen hundred teams, five to ten people, one dollar.')
})

test('a pronúncia: americano antes do britânico, derivadas, palavras fracas, siglas, compostas e acentos', async () => {
  const { criarFonetizador, lerDicionario, SUFIXOS, paraCodigos } = await import('../voz-fonemas.mjs')
  const americano = lerDicionario([
    'the ð i', 'a A', 'an æ n', 'and æ n d', 'you j u', 'that ð æ t', 'weekend w ˈ i k ˌ ɛ n d', 'payment p ˈ A m ə n t',
    'service s ˈ ɜ ɹ v ə s', 'box b ˈ ɑ k s', 'city s ˈ ɪ ɾ i', 'work w ˈ ɜ ɹ k', 'want w ˈ ɑ n t', 'play p l ˈ A', 'stop s t ˈ ɑ p',
    'make m ˌ A k', 'run ɹ ˈ ʌ n', 'apple ˈ æ p ə l', 'full f ˈ ʊ l', 'stack s t ˈ æ k', 'git ɡ ˈ ɪ t', 'hub h ˈ ʌ b', 'dev d ˈ ɛ v', 'ops ˈ ɑ p s',
    'p p ˈ i', 'i ˈ I', 's ˈ ɛ s', 'w d ˈ ʌ b ə l j u', 'ok ˌ O k ˈ A', 'is ɪ z',
  ].join('\n'))
  const britanico = lerDicionario('you j u ː\nweekend w ˌ i ː k ˈ ɛ n d\nlorry l ˈ ɒ ɹ i')
  const extra = lerDicionario('jose h O z ˈ A\napi ˌ A p i ˈ I')
  const f = criarFonetizador({ americano, britanico, extra })
  const um = (texto) => { const r = f(texto); return [r.frases.join(' | '), r.desconhecidas.join(',')] }
  assert.deepEqual(um('And you, the weekend?'), ['ænd ju, ðə wˈikˌɛnd?', ''], 'americano vence o britânico')
  assert.deepEqual(um('A lorry.'), ['ɐ lˈɒɹi.', ''], 'britânico só quando o americano não tem')
  assert.deepEqual(um('You and stack A.'), ['ju ænd stˈæk ˈA.', ''], 'letra A no fim')
  assert.deepEqual(um("That's the apple, an apple."), ['ðæts ði ˈæpəl, ən ˈæpəl.', ''], "'s, the antes de vogal, a/an fracos")
  assert.deepEqual(um('Weekends, payments, services, boxes, cities.'), ['wˈikˌɛndz, pˈAmənts, sˈɜɹvəsᵻz, bˈɑksᵻz, sˈɪɾiz.', ''])
  assert.deepEqual(um('Worked, wanted, played, stopped.'), ['wˈɜɹkt, wˈɑntᵻd, plˈAd, stˈɑpt.', ''])
  assert.deepEqual(um('Making, running, working.'), ['mˌAkɪŋ, ɹˈʌnɪŋ, wˈɜɹkɪŋ.', ''])
  assert.deepEqual(um('José: full-stack, DevOps, GitHub.'), ['hOzˈA: fˈʊl stˈæk, dˈɛv ˈɑps, ɡˈɪt hˈʌb.', ''])
  assert.deepEqual(um('API, PS, OK. A apple is ok!'), ['ˈApˈiˈI, pˈiˈɛs, ˌOkˈA. | ɐ ˈæpəl ɪz ˌOkˈA!', ''], 'sigla soletrada, OK lido, I com letra')
  assert.deepEqual(um('Xyzzy is ok.'), ['ɪz ˌOkˈA.', 'Xyzzy'], 'o que não tem jeito é contado e pulado')
  assert.deepEqual(um('...'), ['', ''])
  assert.equal(SUFIXOS.S('bˈʌs'), 'bˈʌsᵻz')
  assert.equal(SUFIXOS.ED('nˈid'), 'nˈidᵻd')
  assert.deepEqual(paraCodigos(['ðə']), [[0xf0, 0x259]])
})

test('o dicionário extra da voz é bem formado: uma palavra minúscula e símbolos separados por espaço', () => {
  const linhas = fs.readFileSync(new URL('../voz-lexico.txt', import.meta.url), 'utf8').split(/\r?\n/).filter(Boolean)
  assert.ok(linhas.length >= 50)
  for (const l of linhas) {
    const [palavra, ...simbolos] = l.split(' ')
    assert.match(palavra, /^[a-z]+$/, l)
    assert.ok(simbolos.length >= 2 && simbolos.every((s) => s.length >= 1 && s.length <= 2), l)
    assert.ok(simbolos.includes('ˈ'), `${palavra}: sem sílaba tônica`)
    assert.ok(!simbolos.includes('g'), `${palavra}: use ɡ (U+0261), não g`)
  }
  assert.equal(new Set(linhas.map((l) => l.split(' ')[0])).size, linhas.length, 'sem palavra repetida')
})

test('a página monta um WAV de 16 bits a 16 kHz para o caminho antigo de transcrição', async () => {
  const amostras = Float32Array.from({ length: 1600 }, (_, i) => Math.sin(i / 10) * 0.5)
  const b = Buffer.from(Escuta.paraWav(amostras))
  assert.equal(b.toString('ascii', 0, 4), 'RIFF')
  assert.equal(b.toString('ascii', 8, 16), 'WAVEfmt ')
  assert.equal(b.readUInt16LE(20), 1, 'PCM')
  assert.equal(b.readUInt16LE(22), 1, 'mono')
  assert.equal(b.readUInt32LE(24), 16000)
  assert.equal(b.readUInt16LE(34), 16)
  assert.equal(b.toString('ascii', 36, 40), 'data')
  assert.equal(b.readUInt32LE(40), 3200)
  assert.equal(b.length, 44 + 3200)
  assert.equal(b.readUInt32LE(4), b.length - 8)
  // O mesmo PCM que o servidor lê de volta.
  const { pcm16ParaFloat } = await import('../voz.mjs')
  const volta = pcm16ParaFloat(b.subarray(44))
  assert.ok(Math.abs(volta[100] - amostras[100]) < 1e-4)
})
