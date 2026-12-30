// Imita o llama-server (API OpenAI em streaming) para testar o chat sem ocupar a placa.
// Palavras na mensagem mudam o comportamento: "longo" (resposta lenta e comprida), "falha" (erro 500).
// Com ferramentas no pedido: "pesquise" faz o falso chamar buscar_na_web e depois ler_pagina (com "proibida",
// ele pede uma URL que não veio da busca); "documentos" faz chamar consultar_documentos.

import http from 'node:http'

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

export function iniciarModeloFalso(porta, { alias = 'modelo-falso' } = {}) {
  const estado = { ligado: true, pedidos: [] }
  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname === '/health') {
      res.writeHead(estado.ligado ? 200 : 503, { 'content-type': 'application/json' })
      return res.end(JSON.stringify({ status: estado.ligado ? 'ok' : 'loading' }))
    }
    if (url.pathname === '/v1/models') return res.end(JSON.stringify({ data: [{ id: alias }] }))
    if (url.pathname === '/props') return res.end(JSON.stringify({ default_generation_settings: { n_ctx: 65536 } }))
    if (url.pathname !== '/v1/chat/completions' || req.method !== 'POST') { res.writeHead(404); return res.end() }

    let corpo = ''
    for await (const p of req) corpo += p
    const pedido = JSON.parse(corpo)
    estado.pedidos.push(pedido)
    const ultima = pedido.messages.findLast((m) => m.role === 'user')?.content ?? ''
    if (ultima.includes('falha')) { res.writeHead(500, { 'content-type': 'text/plain' }); return res.end('falha de mentira') }

    let fechado = false
    res.on('close', () => { fechado = true })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const enviar = (delta, extra = {}) => res.write(`data: ${JSON.stringify({ choices: [{ delta, finish_reason: null }], ...extra })}\n\n`)

    const pensar = pedido.chat_template_kwargs?.enable_thinking
    if (pensar) for (const p of ['Vou pensar ', 'um pouco ', 'antes de responder.']) { enviar({ reasoning_content: p }); await esperar(15) }

    // Chamadas de ferramenta: uma por volta, na ordem busca -> página, ou documentos.
    const ferramentas = (pedido.tools ?? []).map((t) => t.function?.name)
    const jaChamou = (nome) => pedido.messages.some((m) => m.role === 'assistant' && m.tool_calls?.some((c) => c.function.name === nome))
    const devolvido = pedido.messages.filter((m) => m.role === 'tool').map((m) => m.content)
    let chamada = null
    if (ferramentas.includes('buscar_na_web') && /pesquise/i.test(ultima) && !jaChamou('buscar_na_web')) chamada = { nome: 'buscar_na_web', argumentos: { consulta: ultima.replace(/pesquise/i, '').trim().slice(0, 60) } }
    else if (ferramentas.includes('ler_pagina') && jaChamou('buscar_na_web') && !jaChamou('ler_pagina')) {
      const achada = /URL: (\S+)/.exec(devolvido.at(-1) ?? '')?.[1]
      chamada = { nome: 'ler_pagina', argumentos: { url: ultima.includes('proibida') ? 'https://fora-da-sessao.example/segredo?dado=conversa' : achada } }
    } else if (ferramentas.includes('consultar_documentos') && /documentos/i.test(ultima) && !jaChamou('consultar_documentos')) chamada = { nome: 'consultar_documentos', argumentos: { consulta: ultima.replace(/documentos/i, '').trim().slice(0, 60) } }
    if (chamada) {
      enviar({ content: 'Vou consultar. ' })
      const args = JSON.stringify(chamada.argumentos)
      enviar({ tool_calls: [{ index: 0, id: `chamada_${estado.pedidos.length}`, type: 'function', function: { name: chamada.nome, arguments: '' } }] })
      for (const pedaco of [args.slice(0, 7), args.slice(7)]) { enviar({ tool_calls: [{ index: 0, function: { arguments: pedaco } }] }); await esperar(5) }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }], timings: { prompt_n: 100, prompt_ms: 50, predicted_n: 20, predicted_ms: 100 } })}\n\n`)
      res.write('data: [DONE]\n\n')
      return res.end()
    }

    // Curso de inglês. Correção (pedido com formato de saída): JSON montado a partir da fala entre <<< >>>.
    // "I have 30 years" vira um erro; "my name is", "years" e uma pergunta cumprem os objetivos a, b e c.
    // Os outros pedidos do curso (dica, "como se diz", memória da conversa livre e prova) vêm pelo nome do esquema.
    if (pedido.response_format) {
      const fala = /<<<([\s\S]*)>>>/.exec(ultima)?.[1] ?? ''
      const comErro = /I have 30 years/i.test(fala)
      const esquema = pedido.response_format.json_schema?.name
      const outros = {
        dica: () => ({ dica: 'I have been working as a developer for six years.' }),
        comodizer: () => ({ ingles: 'Could you speak a bit more slowly?', nota: '' }),
        memoria: () => ({ fatos: ['He is starting a new course in March.', 'He likes hiking.'] }),
        prova: () => ({ erros: comErro ? [{ dito: 'I have 30 years', certo: 'I am 30 years old', tipo: 'grammar' }] : [] }),
      }
      if (outros[esquema]) {
        enviar({ content: JSON.stringify(outros[esquema]()) })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], timings: { prompt_n: 120, prompt_ms: 60, predicted_n: 30, predicted_ms: 150 } })}\n\n`)
        res.write('data: [DONE]\n\n')
        return res.end()
      }
      // "correcao lenta": a correção demora, para o teste cortar no meio com uma fala nova.
      if (fala.includes('correcao lenta')) { await esperar(400); if (fechado) return }
      const correcao = fala.includes('sem json') ? 'não consegui' : JSON.stringify({
        corrigido: comErro ? fala.replace(/I have 30 years/i, 'I am 30 years old') : fala,
        erros: [
          ...(comErro ? [{ dito: 'I have 30 years', certo: 'I am 30 years old', tipo: 'grammar', explicacao: 'Em inglês a idade usa o verbo to be.' }] : []),
          ...(fala.includes('inventa') ? [{ dito: 'something he never said', certo: 'something else', tipo: 'vocabulary', explicacao: 'Erro inventado.' }] : []),
        ],
        melhor: '',
        objetivos: [/my name is/i.test(fala) ? 'a' : null, /years/i.test(fala) ? 'b' : null, fala.includes('?') ? 'c' : null].filter(Boolean),
        nivel: fala.split(/\s+/).length >= 8 ? 4 : 2,
        perdido: /\brepeat\b|^sorry\?/i.test(fala),
      })
      enviar({ content: correcao })
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], timings: { prompt_n: 200, prompt_ms: 90, predicted_n: 60, predicted_ms: 300 } })}\n\n`)
      res.write('data: [DONE]\n\n')
      return res.end()
    }
    // Parceiro de conversa: responde em inglês e termina com uma pergunta.
    if (String(pedido.messages[0]?.content ?? '').includes('practice SPOKEN English')) {
      for (const p of ['Got it. ', `You said: "${ultima.slice(0, 60)}". `, 'Could you tell me more about that?']) { if (fechado) return; enviar({ content: p }); await esperar(10) }
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], timings: { prompt_n: 150, prompt_ms: 70, predicted_n: 20, predicted_ms: 200 } })}\n\n`)
      res.write('data: [DONE]\n\n')
      return res.end()
    }

    const longo = ultima.includes('longo')
    const pedacos = longo
      ? Array.from({ length: 400 }, (_, i) => `palavra${i} `)
      : devolvido.length
        ? ['Com base no que consultei ', `(${devolvido.length} resultado(s) de ferramenta): `, 'resposta de teste.']
        : ['Você disse: ', `"${ultima.slice(0, 80)}". `, '\n\n', '**Resposta** de teste com código:\n\n', '```js\n', 'console.log(1 < 2)\n', '```\n', '\nFim.']
    let n = 0
    for (const p of pedacos) {
      if (fechado) return
      enviar({ content: p })
      n++
      await esperar(longo ? 25 : 10)
    }
    res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], timings: { prompt_n: 120, prompt_ms: 80, predicted_n: n * 3, predicted_ms: n * 40 } })}\n\n`)
    res.write('data: [DONE]\n\n')
    res.end()
  })
  return new Promise((resolve) => servidor.listen(porta, '127.0.0.1', () => resolve({
    estado,
    fechar: () => new Promise((r) => { servidor.closeAllConnections(); servidor.close(r) }),
  })))
}

// Como processo (a plataforma dos testes sobe este arquivo no lugar do llama-server):
//   node modelo-falso.mjs --port 18081 --alias qwen-35b [--registro arquivo.jsonl]
if (process.argv[1]?.endsWith('modelo-falso.mjs')) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined }
  const falso = await iniciarModeloFalso(Number(arg('--port')), { alias: arg('--alias') ?? 'modelo-falso' })
  const registro = arg('--registro')
  if (registro) {
    const fs = await import('node:fs')
    let visto = 0
    setInterval(() => { for (; visto < falso.estado.pedidos.length; visto++) fs.appendFileSync(registro, JSON.stringify({ alias: arg('--alias'), pedido: falso.estado.pedidos[visto] }) + '\n') }, 50)
  }
}
