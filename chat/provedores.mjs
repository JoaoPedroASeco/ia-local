// Conversa com o modelo local (API compatível com a OpenAI, em streaming).
// O endereço pode ser a plataforma (../plataforma, a porta 8080 com modo jogo e troca de modelo) ou um
// llama-server solto (o modelo falso dos testes, ou o servidor.ps1 aberto à mão).
// Um provedor de API externa (Claude) entra aqui depois, com a mesma forma de saída.

const AMOSTRAGEM = {
  // Valores recomendados pela Qwen para a família Qwen3: com raciocínio, e sem.
  pensando: { temperature: 0.6, top_p: 0.95, top_k: 20 },
  direto: { temperature: 0.7, top_p: 0.8, top_k: 20 },
}

async function pegar(url, caminho, ms = 2500) {
  try {
    const r = await fetch(`${url}${caminho}`, { signal: AbortSignal.timeout(ms) })
    return { status: r.status, json: await r.json().catch(() => null) }
  } catch { return { status: 0, json: null } }
}

/**
 * Situação do servidor do modelo.
 *   plataforma: { ligado, plataforma: true, pausa, espera, catalogo: [{ id, nome, ctx, padrao }],
 *                 carregados: [{ id, fase }], modelo (o carregado, ou o padrão), contexto, ollama }
 *   servidor solto: { ligado, plataforma: false, modelo, contexto }
 * Na plataforma, "ligado" quer dizer que ela atende: o modelo carrega sozinho no primeiro pedido.
 */
export async function infoServidor(url) {
  const p = await pegar(url, '/_plataforma/estado')
  if (p.status === 200 && Array.isArray(p.json?.catalogo)) {
    const e = p.json
    const pronto = (e.modelos ?? []).find((m) => m.fase === 'pronto') ?? (e.modelos ?? [])[0]
    const padrao = e.catalogo.find((m) => m.padrao) ?? e.catalogo[0]
    const atual = e.catalogo.find((m) => m.id === pronto?.id) ?? padrao
    return {
      ligado: !e.pausa && e.fase !== 'parado',
      plataforma: true,
      pausa: e.pausa?.motivo ?? null,
      pausaChave: e.pausa?.chave ?? null,
      espera: e.espera?.motivo ?? null,
      catalogo: e.catalogo.map((m) => ({ id: m.id, nome: m.nome, ctx: m.ctx, padrao: Boolean(m.padrao) })),
      carregados: (e.modelos ?? []).map((m) => ({ id: m.id, fase: m.fase })),
      modelo: atual?.id ?? '',
      contexto: atual?.ctx ?? null,
      pedidos: e.pedidos ?? null,
    }
  }
  const saude = await pegar(url, '/health')
  if (saude.status !== 200 || saude.json?.status !== 'ok') return { ligado: false, plataforma: false }
  const [modelos, props] = await Promise.all([pegar(url, '/v1/models'), pegar(url, '/props')])
  return {
    ligado: true,
    plataforma: false,
    modelo: modelos.json?.data?.[0]?.id ?? '',
    contexto: props.json?.default_generation_settings?.n_ctx ?? props.json?.n_ctx ?? null,
  }
}

/** Ação da plataforma (pausar, retomar, carregar, descarregar). Devolve { ok, erro?, ...resposta }. */
export async function acaoDaPlataforma(url, acao, parametros = {}, ms = 6 * 60_000) {
  const q = new URLSearchParams(Object.entries(parametros).filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => [k, String(v)]))
  try {
    const r = await fetch(`${url}/_plataforma/${acao}${q.size ? `?${q}` : ''}`, { method: 'POST', signal: AbortSignal.timeout(ms) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return { ok: false, erro: j.error?.message ?? `A plataforma respondeu ${r.status}.` }
    return { ok: true, ...j }
  } catch (e) { return { ok: false, erro: `Sem resposta da plataforma: ${e.message}` } }
}

/** Corta as mensagens mais antigas até caber no contexto (estimativa de ~3 caracteres por token). */
export function caberNoContexto(mensagens, sistema, contexto, reservaResposta) {
  const tokens = (t) => Math.ceil(t.length / 3) + 8
  const limite = Math.max(2048, (contexto ?? 65536) - reservaResposta - 512)
  let total = tokens(sistema ?? '')
  const ficam = []
  for (let i = mensagens.length - 1; i >= 0; i--) {
    total += tokens(mensagens[i].content)
    if (total > limite && ficam.length > 0) break
    ficam.unshift(mensagens[i])
  }
  // Não começa com uma resposta do assistente sem a pergunta.
  while (ficam.length > 1 && ficam[0].role === 'assistant') ficam.shift()
  return { mensagens: ficam, cortadas: mensagens.length - ficam.length }
}

/**
 * Gera a resposta em pedaços: { tipo: 'texto' | 'raciocinio', delta } e, no fim,
 * { tipo: 'fim', motivo, timings, chamadas }. Com `ferramentas`, o modelo pode pedir chamadas:
 * `chamadas` vem como [{ id, nome, argumentos (texto JSON) }] e o motivo é 'tool_calls'.
 */
export async function* conversarLocal({ url, modelo, mensagens, pensar, maxTokens = 8192, signal, ferramentas, extra }) {
  const corpo = {
    model: modelo,
    messages: mensagens,
    stream: true,
    max_tokens: maxTokens,
    chat_template_kwargs: { enable_thinking: Boolean(pensar) },
    ...(pensar ? AMOSTRAGEM.pensando : AMOSTRAGEM.direto),
    ...(ferramentas?.length ? { tools: ferramentas, tool_choice: 'auto' } : {}),
    // Campos a mais do pedido (formato de saída, temperatura própria): valem por cima dos de cima.
    ...(extra ?? {}),
  }
  const r = await fetch(`${url}/v1/chat/completions`, {
    method: 'POST',
    // x-cliente: a plataforma separa o uso do chat do uso dos agentes, que têm cota diária.
    headers: { 'content-type': 'application/json', 'x-cliente': 'chat' },
    body: JSON.stringify(corpo),
    signal,
  })
  if (!r.ok || !r.body) {
    const t = await r.text()
    let mensagem = t.slice(0, 300)
    try { mensagem = JSON.parse(t).error?.message ?? mensagem } catch {}
    throw Object.assign(new Error(r.status === 503 ? mensagem : `O servidor local respondeu ${r.status}: ${mensagem}`), { status: r.status })
  }
  const leitor = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let resto = ''
  const fim = { tipo: 'fim', motivo: null, timings: null, chamadas: [] }
  const porIndice = new Map() // as chamadas de ferramenta chegam aos pedaços, por índice
  for (;;) {
    const { value, done } = await leitor.read()
    if (done) break
    resto += value
    const linhas = resto.split('\n')
    resto = linhas.pop() ?? ''
    for (const linha of linhas) {
      const l = linha.trim()
      if (!l.startsWith('data:')) continue
      const dado = l.slice(5).trim()
      if (dado === '[DONE]') continue
      let j
      try { j = JSON.parse(dado) } catch { continue }
      const delta = j.choices?.[0]?.delta ?? {}
      if (delta.reasoning_content) yield { tipo: 'raciocinio', delta: delta.reasoning_content }
      if (delta.content) yield { tipo: 'texto', delta: delta.content }
      for (const c of delta.tool_calls ?? []) {
        const i = c.index ?? 0
        const atual = porIndice.get(i) ?? { id: '', nome: '', argumentos: '' }
        if (c.id) atual.id = c.id
        if (c.function?.name) atual.nome += c.function.name
        if (c.function?.arguments) atual.argumentos += c.function.arguments
        porIndice.set(i, atual)
      }
      if (j.choices?.[0]?.finish_reason) fim.motivo = j.choices[0].finish_reason
      if (j.timings) fim.timings = j.timings
    }
  }
  fim.chamadas = [...porIndice.entries()].sort((a, b) => a[0] - b[0]).map(([i, c]) => ({ id: c.id || `chamada_${i}`, nome: c.nome, argumentos: c.argumentos }))
  yield fim
}
