'use strict'
// Estudos: plano diário, tutor por aula e progresso. Usa $, esc, api, aviso, entrada, atualizarCompositor e carregarLista do app.js,
// e o PLANO montado por estudos-plano.js e estudos-m*.js.
//
// O tutor de uma aula é uma conversa comum do chat: o roteiro da aula vai como instrução da conversa, e o modelo local conduz.
// O progresso fica no servidor do chat (/api/estudos) e, como cópia, neste navegador. Se o servidor ainda não tem a rota
// (chat aberto antes desta versão), vale só a cópia do navegador até ele ser reiniciado.

const Estudos = (() => {
  const CHAVE = 'estudos.progresso'
  const vazio = () => ({ versao: 1, inicio: null, feitas: {}, notas: {}, conversas: {} })
  const e = { progresso: null, noServidor: true, aberta: null, moduloAberto: {}, primeiraMensagem: null }
  const vista = () => $('#vista-estudos')

  // Lista plana das aulas, com o lugar de cada uma no plano.
  const AULAS = []
  let numeroDaSemana = 0
  for (const [im, modulo] of PLANO.modulos.entries()) {
    for (const semana of modulo.semanas) {
      numeroDaSemana++
      for (const [ia, aula] of semana.aulas.entries()) AULAS.push({ ...aula, modulo, numeroModulo: im + 1, semana, numeroSemana: numeroDaSemana, numeroAula: ia + 1 })
    }
  }
  const TOTAL_SEMANAS = numeroDaSemana
  const porId = (id) => AULAS.find((a) => a.id === id)
  const feita = (a) => Boolean(e.progresso.feitas[a.id])
  const proxima = () => AULAS.find((a) => !feita(a)) ?? null
  const onde = (a) => `Módulo ${a.numeroModulo} · Semana ${a.numeroSemana} · Aula ${a.numeroAula}`

  // ---------- progresso ----------

  async function carregar() {
    let local = null
    try { local = JSON.parse(localStorage.getItem(CHAVE) ?? 'null') } catch { local = null }
    try {
      const doServidor = await api('GET', '/api/estudos')
      e.noServidor = true
      const servidorVazio = !doServidor.inicio && !Object.keys(doServidor.feitas).length && !Object.keys(doServidor.notas).length
      const localComAlgo = local && (local.inicio || Object.keys(local.feitas ?? {}).length || Object.keys(local.notas ?? {}).length)
      // Primeira vez com a rota no ar: sobe o que estava guardado só no navegador.
      if (servidorVazio && localComAlgo) { e.progresso = { ...vazio(), ...local }; await salvar() } else e.progresso = { ...vazio(), ...doServidor }
    } catch {
      e.noServidor = false
      e.progresso = { ...vazio(), ...(local ?? {}) }
    }
  }

  async function salvar() {
    localStorage.setItem(CHAVE, JSON.stringify(e.progresso))
    if (!e.noServidor) return
    try { await api('PUT', '/api/estudos', e.progresso) } catch { aviso('Não consegui guardar no servidor. Ficou guardado neste navegador.') }
  }

  // ---------- ritmo ----------

  const diaUtil = (d) => d.getDay() !== 0 && d.getDay() !== 6
  /** Dias úteis de `de` até `ate`, contando os dois. */
  function diasUteis(de, ate) {
    let n = 0
    const d = new Date(de.getFullYear(), de.getMonth(), de.getDate())
    const fim = new Date(ate.getFullYear(), ate.getMonth(), ate.getDate())
    for (; d <= fim; d.setDate(d.getDate() + 1)) if (diaUtil(d)) n++
    return n
  }
  /** A data em que se chega ao fim fazendo uma aula por dia útil a partir de hoje. */
  function previsaoDeFim(faltam) {
    const d = new Date()
    let resta = faltam
    while (resta > 0) { if (diaUtil(d)) resta--; if (resta > 0) d.setDate(d.getDate() + 1) }
    return d
  }

  function resumoHtml() {
    const feitas = AULAS.filter(feita).length
    const pct = (feitas / AULAS.length) * 100
    const atual = proxima()
    const partes = [`<strong>${feitas} de ${AULAS.length} aulas</strong>`]
    if (atual) partes.push(`semana ${atual.numeroSemana} de ${TOTAL_SEMANAS}`)
    let ritmo = ''
    if (e.progresso.inicio && atual) {
      const esperadas = Math.min(AULAS.length, diasUteis(new Date(e.progresso.inicio), new Date()))
      const atras = esperadas - feitas
      const fim = previsaoDeFim(AULAS.length - feitas).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' })
      ritmo = `${atras <= 0 ? 'Em dia com o ritmo de uma aula por dia útil.' : `${atras} ${atras === 1 ? 'aula' : 'aulas'} atrás do ritmo de uma por dia útil.`} Nesse ritmo, a partir de hoje, você termina em ${fim}.`
    }
    if (!atual) ritmo = 'Você concluiu o plano inteiro.'
    return `<div class="s-resumo"><div class="s-resumo-linha">${partes.join(' · ')}</div>
      <div class="barra"><span style="width:${pct.toFixed(1)}%"></span></div>
      ${ritmo ? `<div class="detalhe">${esc(ritmo)}</div>` : ''}</div>`
  }

  // ---------- desenho ----------

  const lista = (itens, tag) => `<${tag}>${itens.map((i) => `<li>${esc(i)}</li>`).join('')}</${tag}>`

  function aulaHtml(a) {
    // O atalho leva o id da aula no endereço: um link para o mesmo endereço em que a pessoa já está não dispara nada.
    const hoje = proxima()
    const eDeHoje = hoje?.id === a.id
    const temConversa = Boolean(e.progresso.conversas[a.id])
    return `<section class="secao s-aula" data-aula="${a.id}">
      <div class="s-cabeca"><span class="s-onde">${onde(a)} · ${esc(a.semana.titulo)}</span>
        ${feita(a) ? '<span class="selo ok">feita</span>' : eDeHoje ? '<span class="selo alerta">aula de hoje</span>' : ''}</div>
      <h3>${esc(a.titulo)}</h3>
      <p class="s-objetivo"><b>Objetivo:</b> ${esc(a.objetivo)}</p>
      <div class="s-grade">
        <div><h4>Conceitos</h4>${lista(a.conceitos, 'ul')}</div>
        <div><h4>Prática neste PC</h4>${lista(a.pratica, 'ol')}</div>
      </div>
      <p><b>Entrega:</b> ${esc(a.entrega)}</p>
      <p class="s-caso"><b>Caso real deste projeto:</b> ${esc(a.caso)}</p>
      <details class="s-perguntas"><summary>Perguntas para conferir no fim</summary>${lista(a.perguntas, 'ol')}</details>
      <label class="e-campo" for="s-nota"><span>O que aprendi nesta aula (fica guardado)</span>
        <textarea id="s-nota" rows="3" placeholder="Duas ou três linhas com as suas palavras. Serve de revisão e de material para o portfólio.">${esc(e.progresso.notas[a.id] ?? '')}</textarea></label>
      <div class="s-acoes">
        <button class="primario" data-s="tutor">${temConversa ? 'Voltar à conversa com o tutor' : 'Estudar com o tutor'}</button>
        ${feita(a) ? '<button class="secundario" data-s="desfazer">Desmarcar</button>' : '<button class="secundario" data-s="feita">Marcar como feita</button>'}
        ${!eDeHoje && hoje ? `<a class="secundario s-link" href="#/estudos/${hoje.id}">Ir para a aula de hoje</a>` : ''}
      </div>
    </section>`
  }

  function planoHtml() {
    const atual = proxima()
    return `<section class="secao"><h3>Plano completo</h3>
      <p class="sub">${esc(PLANO.ritmo)}</p>
      ${PLANO.modulos.map((m, im) => {
        const dele = AULAS.filter((a) => a.modulo === m)
        const feitas = dele.filter(feita).length
        const aberto = e.moduloAberto[m.id] ?? (atual ? atual.modulo === m : im === 0)
        return `<details class="s-modulo" data-modulo="${m.id}"${aberto ? ' open' : ''}>
          <summary><span class="s-modulo-nome">Módulo ${im + 1} · ${esc(m.titulo)}</span><span class="meta">${feitas} de ${dele.length}</span></summary>
          <p class="sub">${esc(m.resumo)}</p>
          <p class="s-projeto"><b>Projeto do módulo:</b> ${esc(m.projeto)}</p>
          ${m.semanas.map((s) => {
            const n = AULAS.find((a) => a.semana === s).numeroSemana
            return `<div class="s-semana"><div class="s-semana-nome">Semana ${n} · ${esc(s.titulo)}</div>
              <ol class="s-dias">${s.aulas.map((x) => { const a = porId(x.id); return `<li><a href="#/estudos/${a.id}" class="${feita(a) ? 'feita' : ''}${a.id === e.aberta ? ' aberta' : ''}${atual?.id === a.id ? ' hoje' : ''}">${feita(a) ? '<span class="s-marca" aria-label="feita">✓</span>' : `<span class="s-marca">${a.numeroAula}</span>`}${esc(a.titulo)}</a></li>` }).join('')}</ol></div>`
          }).join('')}
        </details>`
      }).join('')}
    </section>`
  }

  function desenhar() {
    const v = vista()
    const aula = porId(e.aberta) ?? proxima() ?? AULAS[AULAS.length - 1]
    e.aberta = aula.id
    const comecou = Boolean(e.progresso.inicio) || AULAS.some(feita)
    v.innerHTML = `<div class="pagina-conteudo">
      <div><h2>Estudos</h2><p class="sub">${esc(PLANO.titulo)}. ${esc(PLANO.meta)}</p></div>
      ${comecou ? resumoHtml() : `<section class="secao s-boas-vindas"><h3>Como funciona</h3>
        <ul><li>${esc(PLANO.ritmo)}</li><li>Cada aula tem conceitos, uma prática feita neste PC contra o modelo local e uma entrega.</li>
        <li>${esc(PLANO.portfolio)}</li><li>O tutor é o modelo deste PC, com o roteiro da aula como instrução. Ele precisa estar ligado em Andamento.</li></ul></section>`}
      ${e.noServidor ? '' : '<p class="s-aviso">O progresso está guardado só neste navegador. Ele passa a ficar no servidor quando o chat for reiniciado.</p>'}
      ${aulaHtml(aula)}
      ${planoHtml()}
    </div>`
  }

  // ---------- tutor ----------

  function instrucoesDoTutor(a) {
    return [
      'Você é o tutor de uma pessoa que já programa em JavaScript e TypeScript e estuda engenharia de IA. Cada aula leva cerca de 45 minutos.',
      '',
      'AMBIENTE DAS PRÁTICAS (use nos exemplos; não invente outro):',
      ...PLANO.ambiente.map((l) => `- ${l}`),
      '',
      `AULA DE HOJE: ${onde(a)}: ${a.titulo}`,
      `Objetivo: ${a.objetivo}`,
      'Conceitos a ensinar:',
      ...a.conceitos.map((c) => `- ${c}`),
      'Prática, que ele faz no PC dele:',
      ...a.pratica.map((p, i) => `${i + 1}. ${p}`),
      `Entrega: ${a.entrega}`,
      `Caso real do repositório: ${a.caso}`,
      'Perguntas de conferência:',
      ...a.perguntas.map((p, i) => `${i + 1}. ${p}`),
      '',
      'COMO CONDUZIR:',
      '1. Comece com uma pergunta curta para saber o que ele já sabe do assunto.',
      '2. Explique um conceito por vez, em até 6 linhas, com um exemplo do ambiente dele. Confirme que ele entendeu antes de seguir.',
      '3. Na prática, dê a estrutura e deixe que ele escreva o código. Peça para colar a saída. Só mostre o código pronto se ele travar ou pedir.',
      '4. Quando ele colar um erro, ajude a ler o erro antes de dar a correção.',
      '5. No fim, faça as perguntas de conferência uma por vez e corrija as respostas.',
      '6. Feche com um resumo de 3 linhas e diga o que anotar no portfólio.',
      '',
      'REGRAS: responda em português do Brasil, direto. Não invente números nem nomes de campo de API: se não tiver certeza de um detalhe, diga que não tem e mande conferir na documentação. Os números medidos no PC dele são os que estão nesta instrução. Fique no assunto da aula; se ele quiser adiantar algo, diga em que módulo aquilo aparece.',
    ].join('\n')
  }

  async function abrirTutor(a) {
    let id = e.progresso.conversas[a.id]
    // A conversa pode ter sido apagada: aí começa outra.
    if (id) { try { await api('GET', `/api/conversas/${id}`) } catch { id = null } }
    if (!id) {
      const c = await api('POST', '/api/conversas', { sistema: instrucoesDoTutor(a) })
      await api('PATCH', `/api/conversas/${c.id}`, { titulo: `Estudo S${a.numeroSemana}A${a.numeroAula}: ${a.titulo}` })
      id = c.id
      e.progresso.conversas[a.id] = id
      if (!e.progresso.inicio) e.progresso.inicio = new Date().toISOString()
      await salvar()
      e.primeiraMensagem = `Vamos começar a aula de hoje: ${a.titulo}.`
    }
    location.hash = `#/c/${id}`
    // Deixa a primeira mensagem pronta no campo; quem envia é a pessoa.
    setTimeout(() => {
      carregarLista()
      if (e.primeiraMensagem && !entrada.value) { entrada.value = e.primeiraMensagem; atualizarCompositor(); entrada.focus() }
      e.primeiraMensagem = null
    }, 400)
  }

  // ---------- eventos ----------

  function guardarNota() {
    const campo = $('#s-nota')
    if (!campo || !e.aberta) return false
    const antes = e.progresso.notas[e.aberta] ?? ''
    const agora = campo.value.trim()
    if (antes === agora) return false
    if (agora) e.progresso.notas[e.aberta] = agora; else delete e.progresso.notas[e.aberta]
    return true
  }

  function ligarEventos() {
    const v = vista()
    v.addEventListener('click', async (ev) => {
      const b = ev.target.closest('button[data-s]')
      if (!b) return
      const a = porId(e.aberta)
      if (!a) return
      b.disabled = true
      try {
        guardarNota()
        if (b.dataset.s === 'tutor') { await abrirTutor(a); return }
        if (b.dataset.s === 'feita') {
          e.progresso.feitas[a.id] = new Date().toISOString()
          if (!e.progresso.inicio) e.progresso.inicio = e.progresso.feitas[a.id]
          await salvar()
          aviso('Aula marcada como feita.')
          // Fica na mesma aula: a pessoa vê a marca e decide quando ir para a próxima.
        }
        if (b.dataset.s === 'desfazer') { delete e.progresso.feitas[a.id]; await salvar() }
        desenhar()
      } catch (err) { aviso(err.message) } finally { if (b.isConnected) b.disabled = false }
    })
    // A anotação é guardada quando a pessoa sai do campo.
    v.addEventListener('focusout', async (ev) => { if (ev.target.id === 's-nota' && guardarNota()) await salvar() })
    // "toggle" não sobe na árvore: por isso a captura. Lembra quais módulos estão abertos.
    v.addEventListener('toggle', (ev) => { const m = ev.target.dataset?.modulo; if (m) e.moduloAberto[m] = ev.target.open }, true)
  }

  let pronto = false
  async function abrir(idDaAula) {
    if (!pronto) { pronto = true; ligarEventos() }
    if (!e.progresso) { vista().innerHTML = '<div class="pagina-conteudo"><p class="sub">Carregando…</p></div>'; await carregar() }
    else if (guardarNota()) await salvar()
    e.aberta = porId(idDaAula) ? idDaAula : null
    desenhar()
    vista().scrollTop = 0
  }

  return { abrir, instrucoesDoTutor: (id) => instrucoesDoTutor(porId(id)) }
})()
