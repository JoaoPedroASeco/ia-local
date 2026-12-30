// Prova de recuperação do perfil "codigo", no índice de verdade (%LLM_RAIZ%\especialistas\indice.db).
// 15 perguntas fixas, sobre os documentos deste repositório (a prova original tinha 25; dez dependiam de relatórios que não estão aqui). Cada uma tem a consulta
// que um modelo escreveria (3 a 6 palavras-chave, em português), o arquivo em que a resposta está e um pedaço
// literal da resposta.
//
// Mede três coisas, sempre nos 6 primeiros trechos que a busca devolve:
//   - arquivo: em quantas o arquivo certo aparece entre os 3 e entre os 6 primeiros (a medida pedida);
//   - resposta: em quantas algum trecho traz o pedaço literal da resposta (mais dura: o arquivo certo pode
//     vir com o pedaço errado);
//   - pergunta inteira: as mesmas contas mandando a pergunta como a pessoa escreveria, sem escolher palavras.
//
//   node teste/prova.mjs                       indexa o que mudou, mede e grava em medicoes/prova-<data>.json
//   node teste/prova.mjs --nota "texto"        anota a rodada (por exemplo "antes do ajuste")
//   node teste/prova.mjs --plural off          só o começo de palavra, sem as formas de plural e singular
//   node teste/prova.mjs --pesos 1,1,1         pesos de seção, texto e nome do arquivo na ordenação
//   node teste/prova.mjs --sem-gravar          só mostra
//
// Não usa a placa de vídeo nem chama modelo nenhum. As perguntas não mudam: quem muda é a busca.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { abrirIndice, FORMATO, PESOS } from '../indice.mjs'
import { carregarPerfis, perfilPorId, BANCO } from '../perfis.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))

// O nome no índice começa pela pasta em que o repositório foi clonado.
const R = path.basename(path.resolve(AQUI, '..', '..'))
const A = `${R}/docs/etapa-0-motor-e-modelo.md`
const B = `${R}/agentes/README.md`
const C = `${R}/chat/README.md`
const D = `${R}/estudio/README.md`
const E = `${R}/plataforma/README.md`
const F = `${R}/servicos/README.md`

export const PERGUNTAS = [
  { pergunta: 'Que erros o modelo de 9B costuma cometer na prova rápida?', consulta: 'erros típicos 9B prova rápida', esperado: A, resposta: 'CPF' },
  { pergunta: 'Quais parâmetros o servidor.ps1 aceita?', consulta: 'servidor.ps1 parâmetros modelo contexto porta', esperado: A, resposta: '-CpuMoe' },
  { pergunta: 'Como retomo uma prova de agentes que foi interrompida?', consulta: 'retomar prova interrompida bancada', esperado: B, resposta: '--continuar' },
  { pergunta: 'O que o Pi fez de errado na tarefa de probabilidade?', consulta: 'Pi erro tarefa probabilidade', esperado: B, resposta: 'prior' },
  { pergunta: 'Como faço a prova esperar quando o cliente de um jogo está aberto?', consulta: 'prova pausar cliente jogo aberto', esperado: B, resposta: '--pausar-tambem' },
  { pergunta: 'Como funciona a lixeira do chat?', consulta: 'chat lixeira apagar conversa', esperado: C, resposta: 'só a lixeira apaga de vez' },
  { pergunta: 'Quantas aulas e semanas tem o plano de estudos?', consulta: 'plano estudos aulas semanas módulos', esperado: C, resposta: '15 semanas' },
  { pergunta: 'Como desligo na hora o acesso remoto do chat?', consulta: 'desligar acesso remoto chat Tailscale', esperado: C, resposta: 'desliga o acesso remoto na hora' },
  { pergunta: 'O que o trabalhos.mjs do Estúdio faz?', consulta: 'trabalhos.mjs fila Estúdio', esperado: D, resposta: 'A fila: a vez da placa' },
  { pergunta: 'Depois de enviar um pedido no Estúdio o formulário apaga. Como recupero?', consulta: 'Estúdio formulário limpa recuperar pedido', esperado: D, resposta: 'Reaproveitar o pedido' },
  { pergunta: 'Como simulo o plano com uma placa de 16 GB?', consulta: 'planejar simular placa 16 GB', esperado: E, resposta: '--vram 16384' },
  { pergunta: 'Quais rotas o serviço da plataforma tem para pausar e recarregar?', consulta: 'rotas serviço plataforma pausar recarregar', esperado: E, resposta: '/_plataforma/estado' },
  { pergunta: 'Como reinicio o chat-local pelo serviço?', consulta: 'reiniciar serviço chat-local', esperado: F, resposta: 'reiniciar chat-local' },
  { pergunta: 'Em que pasta do Agendador ficam as tarefas dos serviços?', consulta: 'Agendador tarefas pasta serviços', esperado: F, resposta: '\\Locais\\' },
  { pergunta: 'Por que tenho de dobrar o sinal de porcentagem no comando de um serviço?', consulta: 'sinal porcentagem comando serviço cmd', esperado: F, resposta: '%%' },
]

function opcao(nome, padrao) {
  const i = process.argv.indexOf(`--${nome}`)
  return i >= 0 ? process.argv[i + 1] : padrao
}

const sem = (s) => s.normalize('NFC').toLowerCase()

/** Roda as perguntas com um jeito de escrever a consulta. Devolve as linhas e as contas. */
export function medir(indice, opcoes, campo = 'consulta') {
  const linhas = []
  let ms = 0
  for (const p of PERGUNTAS) {
    const inicio = performance.now()
    const trechos = indice.consultar('codigo', p[campo], { k: 6, ...opcoes })
    ms += performance.now() - inicio
    linhas.push({
      pergunta: p.pergunta,
      consulta: p[campo],
      esperado: p.esperado,
      resposta: p.resposta,
      posicaoDoArquivo: trechos.findIndex((t) => t.nome === p.esperado) + 1 || null,
      posicaoDaResposta: trechos.findIndex((t) => sem(t.texto).includes(sem(p.resposta))) + 1 || null,
      primeiros: trechos.map((t) => t.nome),
    })
  }
  const ate = (chave, n) => linhas.filter((l) => l[chave] && l[chave] <= n).length
  return {
    linhas,
    contas: {
      perguntas: linhas.length,
      arquivo: { primeiro: ate('posicaoDoArquivo', 1), entre3: ate('posicaoDoArquivo', 3), entre6: ate('posicaoDoArquivo', 6) },
      resposta: { primeiro: ate('posicaoDaResposta', 1), entre3: ate('posicaoDaResposta', 3), entre6: ate('posicaoDaResposta', 6) },
      msPorConsulta: Number((ms / linhas.length).toFixed(2)),
    },
  }
}

const resumo = (c) => `arquivo certo em 1º ${c.arquivo.primeiro}, entre os 3 ${c.arquivo.entre3}, entre os 6 ${c.arquivo.entre6}; `
  + `trecho com a resposta em 1º ${c.resposta.primeiro}, entre os 3 ${c.resposta.entre3}, entre os 6 ${c.resposta.entre6} (de ${c.perguntas})`

async function principal() {
  const plural = opcao('plural', 'on') !== 'off'
  const [secao, texto, nome] = opcao('pesos', `${PESOS.secao},${PESOS.texto},${PESOS.nome}`).split(',').map(Number)
  const opcoes = { plural, pesos: { secao, texto, nome } }
  const nota = opcao('nota', '')
  const gravar = !process.argv.includes('--sem-gravar')

  const perfil = perfilPorId(carregarPerfis(), 'codigo')
  const indice = abrirIndice(BANCO)
  const indexacao = await indice.indexar(perfil)
  const situacao = indice.situacao('codigo')
  const chaves = medir(indice, opcoes, 'consulta')
  const inteira = medir(indice, opcoes, 'pergunta')
  indice.fechar()

  const pos = (n) => (n ? `${n}º` : ' —')
  console.log('arq resp  consulta')
  for (const l of chaves.linhas) {
    console.log(`${pos(l.posicaoDoArquivo)}  ${pos(l.posicaoDaResposta)}   ${l.consulta}  →  ${l.esperado}${l.posicaoDoArquivo ? '' : `   (vieram: ${[...new Set(l.primeiros)].join('; ')})`}`)
  }
  console.log(`\nPalavras-chave:   ${resumo(chaves.contas)}`)
  console.log(`Pergunta inteira: ${resumo(inteira.contas)}`)
  console.log(`Índice: ${situacao.arquivos} arquivos, ${situacao.pedacos} pedaços; indexação desta rodada em ${indexacao.ms} ms `
    + `(${indexacao.novos} novos, ${indexacao.alterados} alterados, ${indexacao.inalterados} sem mudança); consulta média ${chaves.contas.msPorConsulta} ms`)

  if (!gravar) return
  const quando = new Date()
  const dia = `${quando.getFullYear()}-${String(quando.getMonth() + 1).padStart(2, '0')}-${String(quando.getDate()).padStart(2, '0')}`
  const arquivo = path.join(AQUI, '..', 'medicoes', `prova-${dia}.json`)
  let anteriores = []
  try { anteriores = JSON.parse(fs.readFileSync(arquivo, 'utf8')).rodadas ?? [] } catch { /* primeira rodada do dia */ }
  const rodada = {
    quando: quando.toISOString(),
    nota,
    busca: { ...opcoes, formato: FORMATO, k: 6 },
    indice: { arquivos: situacao.arquivos, pedacos: situacao.pedacos, bytes: fs.statSync(BANCO).size, indexacao },
    palavrasChave: chaves.contas,
    perguntaInteira: inteira.contas,
    perguntas: chaves.linhas,
    perguntasInteiras: inteira.linhas.map(({ consulta, esperado, posicaoDoArquivo, posicaoDaResposta }) => ({ consulta, esperado, posicaoDoArquivo, posicaoDaResposta })),
  }
  fs.mkdirSync(path.dirname(arquivo), { recursive: true })
  fs.writeFileSync(arquivo, JSON.stringify({ perfil: 'codigo', rodadas: [...anteriores, rodada] }, null, 1))
  console.log(`Gravado em ${arquivo} (rodada ${anteriores.length + 1} do dia)`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await principal()
