'use strict'
// A conversa de uma passada (cena da trilha, papo livre com o Sam ou o seguimento de uma história).
// Usa esc, api e aviso do app.js, Escuta (ingles-escuta.js) e InglesVoz (ingles-voz.js).
//
// Mãos livres: o microfone fica aberto, a página percebe sozinha quando ele para de falar e manda a fala a
// /conversar; o servidor transcreve, o parceiro responde no papel e a voz volta aos pedaços. A correção de cada
// fala vem depois (/corrigir), sem interromper: no cartão embaixo da fala (nível 1 e 2, conforme o modo) ou só
// no fim. Também dá para apertar para falar ou escrever. Sem a voz deste PC, a do navegador lê a resposta.

const InglesConversa = (() => {
  const PAUSA = { A2: 1300, B1: 1100, B2: 950, C1: 850 }
  const TIPOS = { grammar: 'gramática', vocabulary: 'vocabulário', verb_tense: 'tempo verbal', preposition: 'preposição', word_order: 'ordem das palavras', false_friend: 'falso cognato', unnatural: 'pouco natural' }
  const LETRAS = ['a', 'b', 'c']
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
  const ic = (n) => UI.icone(n).outerHTML
  const relogio = (seg) => `${Math.floor(seg / 60)}:${String(Math.floor(seg % 60)).padStart(2, '0')}`

  async function lerEventos(resposta, aoEvento) {
    const leitor = resposta.body.pipeThrough(new TextDecoderStream()).getReader()
    let resto = ''
    for (;;) {
      const { value, done } = await leitor.read()
      if (done) break
      resto += value
      const blocos = resto.split('\n\n')
      resto = blocos.pop()
      for (const b of blocos) {
        const nome = /event: (\w+)/.exec(b)?.[1]
        if (nome) aoEvento(nome, JSON.parse(/data: (.*)/.exec(b)?.[1] ?? 'null'))
      }
    }
  }

  /** "Emma, a friendly coworker" → { nome: 'Emma', sub: 'a friendly coworker' }. */
  function quemE(papel = '') {
    const i = papel.indexOf(',')
    if (i > 0 && i < 40) return { nome: papel.slice(0, i).trim(), sub: papel.slice(i + 1).trim() }
    const nome = papel.replace(/^(a|an|the)\s+/i, '')
    return { nome: nome.charAt(0).toUpperCase() + nome.slice(1), sub: '' }
  }

  /**
   * Monta a conversa em `raiz`. dados: a resposta de /iniciar. prefs: { mostrarTexto, interromper, pausa }
   * (locais) e ajustes do servidor ({ maosLivres }). mensagens: o que já foi dito antes (história).
   * primeiraFala: texto mandado assim que a conversa começa (o monólogo da história).
   * aoEncerrar(resultado do /concluir). aoModo(maosLivres) grava o ajuste. aoAjustes abre a folha de ajustes.
   */
  function criar({ raiz, dados, prefs, ajustes = {}, mensagens = null, primeiraFala = '', aoEncerrar, aoModo, aoAjustes }) {
    const quem = dados.tipo === 'livre' ? { nome: dados.nome ?? 'Sam', sub: 'Amigo que trabalha com tecnologia em Toronto' } : quemE(dados.papel)
    const cartao = Boolean(dados.cartao)
    const tarefas = dados.tarefas ?? []
    const c = {
      sessao: dados.sessao, estado: dados.estado, mensagens: mensagens ? [...mensagens] : [{ papel: 'assistant', texto: dados.abertura }],
      fase: 'inicio', erro: '', nota: '', turno: null, aCorrigir: [], corrigindo: false, maos: false, gravacao: null,
      consertando: null, dica: null, escrever: !InglesVoz.podeGravar(), errosNoFim: 0, sugerirApertar: false, pausaExtra: 0,
      vivo: true, encerrada: false, inicio: Date.now(), surdoAte: 0, rascunho: '', mostrarTarefas: true,
    }
    const detector = Escuta.criarDetector()
    const pausaMs = () => (prefs.pausa || PAUSA[dados.cefr] || 1000) + c.pausaExtra
    detector.ajustar({ fimMs: pausaMs() })
    const podeFalar = () => InglesVoz.podeGravar()
    const podeConversar = () => InglesVoz.podeConversar()
    const taxa = Number(dados.velocidade) || 1
    let relogioLivre = null

    // ---------- desenho ----------

    const $c = (s) => raiz.querySelector(s)

    function cabecaHtml() {
      const chip = dados.tipo === 'cena' ? `Nível ${dados.nivel} · ${esc(dados.nomeNivel ?? '')}`
        : dados.tipo === 'historia' ? `Rodada ${dados.rodada}`
          : `<span class="ig-relogio-conv">${relogio((Date.now() - c.inicio) / 1000)}</span> de ${relogio(dados.tempoSugeridoSeg ?? 600)}`
      const pronto = c.estado.encerrando || (tarefas.length && c.estado.objetivos.length >= tarefas.length)
      return `<div class="ig-parceiro">
        <span class="ig-avatar" aria-hidden="true">${esc(quem.nome.charAt(0))}</span>
        <span class="ig-parceiro-texto"><span class="ig-parceiro-nome">${esc(quem.nome)}</span><span class="ig-parceiro-sub">${chip}</span></span>
        <button type="button" class="ui-botao-icone" data-c="opcoes" aria-label="Opções da conversa" aria-haspopup="menu">${ic('reticencias')}</button>
        <button type="button" class="ui-botao ui-botao--pequeno ${pronto ? '' : 'ui-botao--suave'}" data-c="encerrar"${c.estado.podeConcluir && c.fase !== 'concluindo' ? '' : ' disabled'}>Encerrar</button>
      </div>`
    }

    function tarefasHtml() {
      if (!tarefas.length) return ''
      const feitas = c.estado.objetivos
      return `<details class="ig-tarefas"${c.mostrarTarefas ? ' open' : ''}>
        <summary><span>Tarefas</span><span class="ig-tarefas-conta">${feitas.length} de ${tarefas.length}${dados.minimoTarefas < tarefas.length ? ` · passa com ${dados.minimoTarefas}` : ''}</span>${ic('baixo')}</summary>
        <ol class="ig-lista-tarefas">${tarefas.map((t, i) => `<li class="${feitas.includes(LETRAS[i]) ? 'feita' : ''}"><span class="ig-marca">${ic('check')}</span><span>${esc(t)}</span></li>`).join('')}</ol>
      </details>
      ${dados.mostrarExpressoes && dados.expressoes?.length ? `<details class="ig-expr-conv"><summary><span>Expressões</span>${ic('baixo')}</summary>
        <ul class="ig-expressoes">${dados.expressoes.map((x) => `<li><button type="button" class="ig-mini" data-c="dizer" data-texto="${esc(x.en)}" aria-label="Ouvir">${ic('alto_falante')}</button><span><span lang="en" class="ig-en">${esc(x.en)}</span>${x.pt ? `<span class="ig-pt">${esc(x.pt)}</span>` : ''}</span></li>`).join('')}</ul></details>` : ''}`
    }

    function correcaoHtml(m, i) {
      if (!cartao || m.semResposta) return ''
      if (!m.correcao) return m.falaId ? '<div class="ig-corr esperando"><span class="ui-girando" aria-hidden="true"></span>Corrigindo…</div>' : ''
      const k = m.correcao
      if (k.semCorrecao || m.mostrar === 'fim') return ''
      const melhor = k.melhor ? `<p class="ig-corr-melhor"><span>Mais natural</span> <span lang="en">${esc(k.melhor)}</span> <button type="button" class="ig-mini" data-c="dizer" data-texto="${esc(k.melhor)}" aria-label="Ouvir">${ic('alto_falante')}</button></p>` : ''
      if (k.limpo || !k.erros.length) return `<div class="ig-corr limpa"><span class="ig-ok">${ic('check')} Sem erros</span>${melhor}</div>`
      return `<div class="ig-corr">${k.erros.slice(0, 2).map((x, j) => {
        const ativo = c.consertando?.i === i && c.consertando?.j === j
        const situacao = x.consertado ? `<span class="ig-ok">${ic('check')} Consertado</span>`
          : x.tentou ? `<span class="ig-quase">Quase${x.ouvido ? `: ouvi «<span lang="en">${esc(x.ouvido)}</span>»` : ''}</span>` : ''
        return `<div class="ig-corr-item">
          <p class="ig-corr-linha"><del lang="en">${esc(x.dito)}</del> <span class="ig-seta" aria-hidden="true">→</span> <ins lang="en">${esc(x.certo)}</ins></p>
          <div class="ig-corr-acoes"><span class="ig-tipo">${esc(TIPOS[x.tipo] ?? x.tipo)}${x.alvo ? ' · alvo da semana' : ''}</span>
            <button type="button" class="ig-mini" data-c="dizer" data-texto="${esc(x.certo)}" aria-label="Ouvir a forma certa">${ic('alto_falante')}</button>
            ${x.digaCerto && podeFalar() && !x.consertado ? `<button type="button" class="ig-diga${ativo ? ' ativo' : ''}" data-c="digacerto" data-i="${i}" data-j="${j}" aria-pressed="${ativo}">${ic('microfone')}${ativo ? 'Fale agora' : 'Diga certo'}</button>` : ''}
            ${situacao}</div>
          ${x.explicacao ? `<p class="ig-corr-porque">${esc(x.explicacao)}</p>` : ''}
        </div>`
      }).join('')}${melhor}</div>`
    }

    function falasHtml() {
      return c.mensagens.map((m, i) => {
        if (m.papel === 'assistant') {
          const ver = prefs.mostrarTexto || m.revelada
          return `<div class="ig-fala parceiro"><div class="ig-bolha" lang="en">${ver ? `<span data-msg="${i}">${m.texto ? esc(m.texto) : '<span class="ig-digitando" aria-label="escrevendo"><i></i><i></i><i></i></span>'}</span>` : `<button type="button" class="ig-revelar" data-c="revelar" data-i="${i}">Toque para ler</button>`}</div>
            ${m.texto ? `<button type="button" class="ig-mini" data-c="ouvir" data-i="${i}" aria-label="Ouvir de novo">${ic('alto_falante')}</button>` : ''}</div>`
        }
        const longa = m.texto.length > 420 && !m.aberta
        return `<div class="ig-fala minha"><div class="ig-bolha${longa ? ' longa' : ''}" lang="en">${esc(m.texto)}</div>${longa ? `<button type="button" class="ig-link" data-c="expandir" data-i="${i}">Ver tudo</button>` : ''}${correcaoHtml(m, i)}</div>`
      }).join('')
    }

    const TEXTO_DA_FASE = {
      inicio: 'Toque para começar',
      ouvindo: 'Pode falar. Quando você parar, eu respondo.',
      voce: 'Ouvindo você…',
      pensando: 'Pensando…',
      pronto: 'Toque no microfone para falar',
      gravando: 'Gravando… toque de novo para enviar',
      transcrevendo: 'Entendendo o que você disse…',
      pausado: 'Em espera. Toque em Continuar quando quiser.',
      concluindo: 'Fechando a passada…',
    }
    function textoDoEstado() {
      if (c.erro) return c.erro
      if (c.nota) return c.nota
      if (c.consertando && ['ouvindo', 'pronto', 'voce'].includes(c.fase)) return c.fase === 'voce' ? 'Ouvindo você…' : `${c.maos ? 'Diga' : 'Toque no microfone e diga'}: «${c.consertando.certo}»`
      if (c.fase === 'parceiro') return `${quem.nome} está falando…${prefs.interromper ? ' Pode interromper.' : ''}`
      if (c.fase === 'respondendo') return `${quem.nome} está respondendo…`
      if (!podeFalar() && ['pronto', 'ouvindo'].includes(c.fase)) return 'Escreva sua resposta em inglês.'
      return TEXTO_DA_FASE[c.fase] ?? ''
    }

    function controle(acao, icone, rotulo, { desligado = false, pressionado = null, selo = null } = {}) {
      return `<button type="button" class="ig-ctrl" data-c="${acao}"${desligado ? ' disabled' : ''}${pressionado !== null ? ` aria-pressed="${pressionado}"` : ''}>
        <span class="ig-ctrl-icone">${ic(icone)}${selo !== null ? `<span class="ig-ctrl-selo">${selo}</span>` : ''}</span><span class="ig-ctrl-rotulo">${rotulo}</span></button>`
    }

    function orbeHtml() {
      const f = c.fase
      const icone = f === 'inicio' || f === 'pausado' ? 'tocar' : f === 'parceiro' || f === 'respondendo' ? 'alto_falante' : f === 'gravando' ? 'parar' : !podeFalar() ? 'teclado' : 'microfone'
      const rotulo = f === 'inicio' ? 'Começar a conversa' : f === 'pausado' ? 'Continuar' : f === 'parceiro' ? 'Interromper o parceiro' : f === 'gravando' ? 'Parar e enviar' : c.maos ? 'Segurar' : 'Falar'
      const desligado = f === 'concluindo' || f === 'transcrevendo' || (!podeFalar() && f !== 'inicio') || (f === 'pensando' && !c.maos) || f === 'respondendo'
      return `<button type="button" class="ig-orbe" data-c="orbe" data-fase="${f}" aria-label="${rotulo}"${desligado ? ' disabled' : ''}><span class="ig-orbe-anel" aria-hidden="true"></span><span class="ig-orbe-nucleo">${ic(icone)}</span></button>`
    }

    function docaHtml() {
      const est = c.estado
      const tudoFeito = tarefas.length && est.objetivos.length >= tarefas.length
      const banners = []
      if (c.dica) banners.push(`<div class="ig-aviso-conv ig-dica"><span class="ig-aviso-icone">${ic('lampada')}</span><p><span class="ig-rotulo">Você pode dizer</span><span lang="en">${esc(c.dica)}</span></p><button type="button" class="ig-mini" data-c="dizer" data-texto="${esc(c.dica)}" aria-label="Ouvir">${ic('alto_falante')}</button><button type="button" class="ig-mini" data-c="fechar-dica" aria-label="Fechar a dica">${ic('fechar')}</button></div>`)
      if (c.sugerirApertar && c.maos) banners.push(`<div class="ig-aviso-conv"><p>Cortando você? Com <b>Apertar para falar</b>, você decide quando terminou.</p><button type="button" class="ui-botao ui-botao--pequeno ui-botao--suave" data-c="modo-apertar">Trocar</button><button type="button" class="ig-mini" data-c="fechar-sugestao" aria-label="Fechar">${ic('fechar')}</button></div>`)
      if ((est.encerrando || tudoFeito) && c.fase !== 'concluindo' && !c.encerrada) banners.push(`<div class="ig-aviso-conv ig-pronto"><p>${tudoFeito ? 'As três tarefas estão feitas.' : 'A conversa chegou ao fim.'} Pode encerrar quando quiser.</p><button type="button" class="ui-botao ui-botao--pequeno" data-c="encerrar">Encerrar</button></div>`)
      const fim = !cartao && c.fase !== 'inicio' ? `<span class="ig-chip">${c.errosNoFim ? `${c.errosNoFim} para revisar no fim` : 'Correções no fim'}</span>` : ''
      const tarefasChip = tarefas.length ? `<button type="button" class="ig-chip ig-chip-botao" data-c="ver-tarefas">${ic('check')}${est.objetivos.length}/${tarefas.length}</button>` : ''
      const cortou = c.maos && c.mensagens.some((m) => m.papel === 'user') && !['inicio', 'concluindo'].includes(c.fase) ? `<button type="button" class="ig-link" data-c="corte">${ic('tesoura')}Me cortou</button>` : ''
      const cancelarConserto = c.consertando ? '<button type="button" class="ig-link" data-c="cancelar-conserto">Cancelar</button>' : ''
      // Dá para escrever enquanto o parceiro fala; enviar o interrompe (só fora de um turno de voz em andamento).
      const livre = ['pronto', 'ouvindo', 'pausado', 'parceiro'].includes(c.fase) && !c.turno
      const campoAberto = !['inicio', 'concluindo'].includes(c.fase)
      // Mãos livres e Apertar para falar com o mesmo peso (antes de começar, vale o ajuste guardado).
      const maosAgora = c.fase === 'inicio' ? podeConversar() && ajustes.maosLivres !== false : c.maos
      const modo = podeConversar() && c.fase !== 'concluindo' ? `<div class="ui-segmentos ig-modo" role="group" aria-label="Como falar">
          <button type="button" class="ui-segmento" data-c="modo-maos" aria-pressed="${maosAgora}">Mãos livres</button>
          <button type="button" class="ui-segmento" data-c="modo-apertar" aria-pressed="${!maosAgora}">Apertar para falar</button></div>` : ''
      return `${banners.join('')}
        <div class="ig-status${c.erro ? ' erro' : ''}"><span class="ig-status-texto" role="status">${esc(textoDoEstado())}</span>${cancelarConserto}${tarefasChip}${fim}${cortou}</div>
        ${modo}
        ${c.escrever ? `<form class="ig-escrever" data-c="form"><input class="ui-campo" name="fala" type="text" lang="en" autocomplete="off" autocapitalize="sentences" spellcheck="true" enterkeyhint="send" placeholder="Escreva em inglês" aria-label="Escreva sua resposta em inglês" value="${esc(c.rascunho)}"${campoAberto ? '' : ' disabled'}><button type="submit" class="ui-botao" aria-label="Enviar"${livre ? '' : ' disabled'}>${ic('enviar')}</button></form>` : ''}
        <div class="ig-controles">
          ${controle('segurar', c.fase === 'pausado' ? 'tocar' : 'pausa', c.fase === 'pausado' ? 'Continuar' : 'Segurar', { desligado: !c.maos || ['inicio', 'concluindo'].includes(c.fase), pressionado: c.fase === 'pausado' })}
          ${controle('dica', 'lampada', 'Dica', { desligado: !est.dicasRestantes || ['inicio', 'concluindo'].includes(c.fase), selo: est.dicasRestantes ?? 0 })}
          ${orbeHtml()}
          ${controle('comodizer', 'balao_idioma', 'Como se diz', { desligado: c.fase === 'concluindo' })}
          ${controle('escrever', 'teclado', 'Escrever', { desligado: !podeFalar() || c.fase === 'concluindo', pressionado: c.escrever })}
        </div>`
    }

    function desenhar() {
      raiz.innerHTML = `<div class="ig-conv" data-tipo="${dados.tipo}">
        <div id="ig-cabeca-conv">${cabecaHtml()}</div>
        <div class="ig-rolo" id="ig-rolo"><div id="ig-tarefas-conv">${tarefasHtml()}</div><div class="ig-falas" id="ig-falas">${falasHtml()}</div></div>
        <div class="ig-doca" id="ig-doca">${docaHtml()}</div>
      </div>`
      rolarParaOFim(true)
    }
    const pertoDoFim = () => { const r = $c('#ig-rolo'); return !r || r.scrollHeight - r.scrollTop - r.clientHeight < 140 }
    function rolarParaOFim(forcar = false) { const r = $c('#ig-rolo'); if (r && (forcar || pertoDoFim())) r.scrollTop = r.scrollHeight }
    function desenharFalas() {
      if (!c.vivo) return
      const estava = pertoDoFim()
      const f = $c('#ig-falas')
      if (!f) return desenhar()
      f.innerHTML = falasHtml()
      rolarParaOFim(estava)
    }
    function desenharCabeca() { const el = $c('#ig-cabeca-conv'); if (el) el.innerHTML = cabecaHtml() }
    function desenharTarefas() {
      const el = $c('#ig-tarefas-conv')
      if (!el) return
      const aberto = el.querySelector('.ig-tarefas')?.open
      if (aberto !== undefined) c.mostrarTarefas = aberto
      el.innerHTML = tarefasHtml()
    }
    function desenharDoca() {
      if (!c.vivo) return
      const doca = $c('#ig-doca')
      if (!doca) return
      const foco = document.activeElement === doca.querySelector('input[name="fala"]')
      doca.innerHTML = docaHtml()
      if (foco) doca.querySelector('input[name="fala"]')?.focus()
      desenharCabeca()
    }
    function mudarFase(fase, { nota = '' } = {}) {
      if (!c.vivo) return
      if (c.fase === fase && c.nota === nota && !c.erro) return
      c.fase = fase
      c.nota = nota
      if (!['ouvindo', 'pronto', 'pausado'].includes(fase)) c.erro = ''
      desenharDoca()
    }
    function mostrarTextoDoParceiro(msg) {
      const no = raiz.querySelector(`[data-msg="${c.mensagens.indexOf(msg)}"]`)
      if (no) { const estava = pertoDoFim(); no.textContent = msg.texto || '…'; rolarParaOFim(estava) }
    }

    // O círculo cresce com o volume do microfone (no máximo 20 vezes por segundo).
    let medidor = 0
    function mostrarNivel(db) {
      const agora = performance.now()
      if (agora - medidor < 50) return
      medidor = agora
      $c('.ig-orbe')?.style.setProperty('--nivel', InglesVoz.nivel(db).toFixed(2))
    }

    // ---------- microfone ----------

    async function abrirMic() { await InglesVoz.abrir(aoBloco) }
    function fecharMic() { InglesVoz.fechar(); detector.reiniciar() }

    /** Cada 20 ms de microfone passa por aqui. */
    function aoBloco(amostras) {
      if (!c.vivo) return
      if (c.fase === 'gravando') { c.gravacao.push(amostras); mostrarNivel(Escuta.dbfs(amostras)); return }
      if (!c.maos) return
      const fase = c.fase
      const ouvindo = fase === 'ouvindo' || fase === 'voce' || fase === 'pensando'
      const interrompendo = fase === 'parceiro' && prefs.interromper && !c.consertando
      if (!(ouvindo || interrompendo) || performance.now() < c.surdoAte) { mostrarNivel(-100); return }
      if (fase === 'pensando' && c.consertando) { mostrarNivel(-100); return }
      const ev = detector.bloco(amostras, { exigente: interrompendo })
      mostrarNivel(ev.db ?? -100)
      if (ev.tipo === 'inicio') {
        if (interrompendo) { InglesVoz.calar(); if (c.turno) c.turno.interrompido = true }
        mudarFase('voce')
      } else if (ev.tipo === 'fim') {
        if (c.consertando) consertarAudio(ev.amostras)
        else enviarAudio(ev.amostras)
      } else if (ev.tipo === 'descartado' && c.fase === 'voce') {
        const t = c.turno
        // O parceiro tinha se calado para esperar, mas era só um barulho: a fala anterior vai de novo, sozinha.
        if (t?.cancelado) { c.turno = null; enviarAudio(t.amostras) }
        else if (t && !t.interrompido) mudarFase(t.tocou ? 'parceiro' : 'pensando')
        else { if (t) t.acabou = true; c.turno = null; voltarAOuvir() }
      }
    }

    /** Depois que o parceiro termina: volta a ouvir (mãos livres) ou fica pronto para o próximo toque. */
    function voltarAOuvir(nota = '') {
      if (!c.vivo || c.fase === 'concluindo' || c.fase === 'pausado' || c.fase === 'inicio') return
      if (c.maos && InglesVoz.aberto()) {
        detector.reiniciar()
        c.surdoAte = performance.now() + 250 // o fim da voz do parceiro ainda pode estar no ar
        mudarFase('ouvindo', { nota })
      } else mudarFase('pronto', { nota })
    }

    // ---------- falas ----------

    /** Uma fala por voz: manda o áudio, mostra o que foi entendido, toca a resposta aos pedaços. */
    async function enviarAudio(amostras) {
      if (!c.vivo) return
      const anterior = c.turno
      if (anterior) {
        // O parceiro ainda não tinha começado a responder: era a mesma fala, com uma pausa no meio. Junta as duas.
        if (!anterior.respondida && !anterior.tocou) {
          amostras = Escuta.juntar([anterior.amostras, amostras])
          if (anterior.minha) c.mensagens.splice(c.mensagens.indexOf(anterior.minha), 2)
        }
        anterior.controle.abort()
        anterior.acabou = true
      }
      InglesVoz.calar()
      c.dica = null
      const turno = { amostras, controle: new AbortController(), respondida: false, tocou: false, acabou: false, interrompido: false, minha: null, resposta: null, esperandoNavegador: false, falado: 0 }
      c.turno = turno
      mudarFase('pensando')
      const desfazer = (erro) => {
        if (c.turno !== turno) return
        if (turno.minha && !turno.respondida) c.mensagens.splice(c.mensagens.indexOf(turno.minha), 2)
        c.turno = null
        c.erro = erro
        desenharFalas()
        voltarAOuvir()
        desenharDoca()
      }
      let r
      try {
        r = await fetch(`/api/ingles/conversar?${new URLSearchParams({ sessao: c.sessao })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: Escuta.paraPcm16(amostras), signal: turno.controle.signal })
      } catch { if (!turno.controle.signal.aborted) desfazer('Sem resposta do chat.'); return }
      if (!r.ok) { const j = await r.json().catch(() => ({})); return desfazer(j.erro || `Erro ${r.status}`) }
      try {
        await lerEventos(r, (nome, dado) => {
          if (c.turno !== turno || !c.vivo) return
          if (nome === 'ouvi') {
            turno.minha = { papel: 'user', texto: dado.texto }
            turno.resposta = { papel: 'assistant', texto: '' }
            c.mensagens.push(turno.minha, turno.resposta)
            c.erro = ''
            desenharFalas()
          } else if (nome === 'nada') {
            c.turno = null
            voltarAOuvir('Só ouvi ruído. Pode falar.')
          } else if (nome === 'texto') {
            turno.resposta.texto += dado.delta
            mostrarTextoDoParceiro(turno.resposta)
            // Sem a voz deste PC, a do navegador lê cada frase pronta.
            if (!temVozLocal() && !turno.interrompido) falarFrasesNoNavegador(turno, false)
          } else if (nome === 'audio') {
            if (turno.interrompido) return
            // Ele voltou a falar antes de ouvir a resposta: o parceiro espera ele terminar.
            if (detector.falando && !turno.tocou && !turno.respondida) { turno.cancelado = true; turno.controle.abort(); return }
            InglesVoz.tocador.tocarPcm(dado.pcm, dado.taxa)
            if (!turno.tocou) { turno.tocou = true; if (c.fase === 'pensando') mudarFase('parceiro') }
          } else if (nome === 'resposta') {
            turno.respondida = true
            turno.resposta.texto = dado.texto
            turno.minha.falaId = dado.falaId
            c.estado = dado.estado
            mostrarTextoDoParceiro(turno.resposta)
            desenharFalas()
            desenharDoca()
            c.aCorrigir.push(dado.falaId)
            corrigirFila()
            if (!temVozLocal() && !turno.interrompido) falarFrasesNoNavegador(turno, true)
          } else if (nome === 'fim') {
            if (dado.vozFalhou && temVozLocal() && !turno.interrompido && !turno.tocou) {
              turno.esperandoNavegador = true
              if (c.fase === 'pensando') mudarFase('parceiro')
              InglesVoz.dizer(turno.resposta.texto, { taxa, semLocal: true }).then(() => { turno.esperandoNavegador = false; fimDoTurno(turno) })
            }
          } else if (nome === 'erro') desfazer(dado.erro)
        })
      } catch { if (turno.controle.signal.aborted) return }
      if (c.turno !== turno) return
      if (!turno.respondida) return desfazer('A resposta não chegou inteira. Fale de novo.')
      turno.acabou = true
      fimDoTurno(turno)
    }

    const temVozLocal = () => InglesVoz.falaLocal()

    function falarFrasesNoNavegador(turno, ateOFim) {
      const pendente = turno.resposta.texto.slice(turno.falado)
      const corte = ateOFim ? pendente.length : Math.max(pendente.lastIndexOf('. '), pendente.lastIndexOf('? '), pendente.lastIndexOf('! ')) + 1
      if (corte <= 0) return
      turno.falado += corte
      turno.esperandoNavegador = true
      if (!turno.tocou) { turno.tocou = true; if (c.fase === 'pensando') mudarFase('parceiro') }
      InglesVoz.dizer(pendente.slice(0, corte), { taxa }).then(() => { if (!InglesVoz.falando()) { turno.esperandoNavegador = false; fimDoTurno(turno) } })
    }

    /** O turno acaba quando a resposta veio inteira e a voz terminou (ou foi interrompida). */
    function fimDoTurno(turno) {
      if (!c.vivo || c.turno !== turno || !turno.acabou) return
      if (!turno.interrompido && (InglesVoz.falando() || turno.esperandoNavegador)) return
      c.turno = null
      if (c.fase !== 'voce') voltarAOuvir()
    }

    /** As correções, uma de cada vez, sempre depois da conversa: se uma fala nova chega, a correção espera. */
    async function corrigirFila() {
      if (c.corrigindo) return
      c.corrigindo = true
      try {
        while (c.vivo && c.aCorrigir.length) {
          if (c.turno) { await dormir(400); continue }
          let k
          try { k = await api('POST', '/api/ingles/corrigir', { sessao: c.sessao }) } catch (err) {
            for (const id of c.aCorrigir) { const m = c.mensagens.find((x) => x.falaId === id); if (m) m.semResposta = true }
            c.aCorrigir = []
            if (!/corrigir/.test(err.message) && c.vivo) aviso(err.message)
            break
          }
          if (k.adiado) { await dormir(500); continue }
          c.aCorrigir = c.aCorrigir.filter((id) => id !== k.falaId)
          const minha = c.mensagens.find((x) => x.falaId === k.falaId)
          if (minha) { minha.correcao = k.correcao; minha.mostrar = k.mostrar }
          if (k.mostrar === 'fim' || !cartao) c.errosNoFim += k.correcao?.erros?.length ?? 0
          if (!c.vivo) break
          c.estado = { ...k.estado, falas: Math.max(k.estado.falas, c.estado.falas) }
          if (k.novosObjetivos?.length) aviso(k.novosObjetivos.length === 1 ? `Tarefa feita: ${tarefas[LETRAS.indexOf(k.novosObjetivos[0])] ?? ''}` : `${k.novosObjetivos.length} tarefas feitas.`)
          if (k.aviso) aviso(k.aviso)
          desenharTarefas()
          if (c.fase !== 'gravando') { desenharFalas(); desenharDoca() }
        }
      } finally { c.corrigindo = false }
    }

    /** Fala escrita: o texto vai direto ao parceiro, e a resposta é lida frase por frase. */
    async function enviarFala(texto) {
      texto = String(texto ?? '').trim()
      if (!c.vivo || !texto || !['pronto', 'ouvindo', 'pausado', 'parceiro'].includes(c.fase) || c.turno) return
      InglesVoz.calar()
      c.dica = null
      const minha = { papel: 'user', texto }
      const resposta = { papel: 'assistant', texto: '' }
      c.mensagens.push(minha, resposta)
      c.rascunho = ''
      const voltar = c.fase
      c.fase = 'respondendo'
      c.erro = ''
      c.nota = ''
      desenharFalas()
      desenharDoca()
      const desistir = (erro) => {
        c.mensagens.splice(c.mensagens.indexOf(minha), 2)
        c.erro = erro
        c.rascunho = texto
        c.fase = voltar === 'pausado' ? 'pausado' : 'pronto'
        desenharFalas()
        voltarAOuvir()
        desenharDoca()
      }
      let r
      try { r = await fetch('/api/ingles/responder', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessao: c.sessao, fala: texto }) }) } catch { return desistir('Sem resposta do chat.') }
      if (!r.ok) { const j = await r.json().catch(() => ({})); return desistir(j.erro || `Erro ${r.status}`) }
      let falado = 0
      let falhou = null
      let ultima = Promise.resolve()
      const falarFrasesProntas = (ateOFim) => {
        const pendente = resposta.texto.slice(falado)
        const corte = ateOFim ? pendente.length : Math.max(pendente.lastIndexOf('. '), pendente.lastIndexOf('? '), pendente.lastIndexOf('! ')) + 1
        if (corte > 0) { ultima = InglesVoz.dizer(pendente.slice(0, corte), { sessao: c.sessao, taxa }); falado += corte }
      }
      await lerEventos(r, (nome, dado) => {
        if (!c.vivo) return
        if (nome === 'texto') { resposta.texto += dado.delta; mostrarTextoDoParceiro(resposta); falarFrasesProntas(false) }
        else if (nome === 'fim') { resposta.texto = dado.texto; c.estado = dado.estado; minha.falaId = dado.falaId }
        else if (nome === 'erro') falhou = dado.erro
      }).catch((err) => { falhou = err.message })
      if (!c.vivo) return
      if (falhou) { InglesVoz.calar(); return desistir(falhou) }
      falarFrasesProntas(true)
      c.aCorrigir.push(minha.falaId)
      corrigirFila()
      c.fase = voltar === 'pausado' ? 'pausado' : c.maos ? 'parceiro' : 'pronto'
      desenharFalas()
      desenharDoca()
      if (c.fase === 'parceiro') { await ultima; if (c.vivo && c.fase === 'parceiro') voltarAOuvir() }
      else if (c.fase === 'pronto') { await ultima }
    }

    /** Apertar para falar: um toque começa, outro envia. */
    async function microfone() {
      if (c.maos || !podeFalar()) return
      if (c.fase === 'pronto') {
        InglesVoz.calar()
        try { await abrirMic() } catch (err) { c.erro = InglesVoz.erroDoMicrofone(err); return desenharDoca() }
        c.gravacao = []
        c.erro = ''
        return mudarFase('gravando')
      }
      if (c.fase !== 'gravando') return
      const amostras = Escuta.juntar(c.gravacao)
      c.gravacao = null
      if (amostras.length < Escuta.TAXA * 0.3) { c.erro = 'Gravação curta demais. Toque, fale e toque de novo.'; return mudarFase('pronto') }
      if (c.consertando) return consertarAudio(amostras)
      if (podeConversar()) return enviarAudio(amostras)
      // Servidor sem o bate-papo (versão anterior): transcreve e manda como texto.
      mudarFase('transcrevendo')
      try {
        const j = await InglesVoz.transcrever(amostras, { sessao: c.sessao })
        mudarFase('pronto')
        await enviarFala(j.texto)
      } catch (err) { c.erro = err.message; mudarFase('pronto') }
    }

    function segurar() {
      if (!c.maos || ['inicio', 'concluindo'].includes(c.fase)) return
      if (c.fase === 'pausado') return retomar()
      InglesVoz.calar()
      if (c.turno) { c.turno.controle.abort(); c.turno.acabou = true; c.turno = null }
      fecharMic()
      mudarFase('pausado')
    }
    async function retomar() {
      if (!c.vivo) return
      if (c.fase === 'inicio') return comecar()
      if (c.fase !== 'pausado') return
      await InglesVoz.destravar()
      if (c.maos) { try { await abrirMic() } catch (err) { c.erro = InglesVoz.erroDoMicrofone(err); c.maos = false } }
      c.fase = 'ouvindo'
      c.erro = c.erro || ''
      voltarAOuvir()
      desenharDoca()
    }
    function interromper() {
      InglesVoz.calar()
      if (c.turno) { c.turno.interrompido = true; fimDoTurno(c.turno) }
      if (c.fase === 'parceiro') voltarAOuvir()
    }
    async function trocarModo(ligar) {
      if (!c.vivo) return
      c.sugerirApertar = false
      aoModo?.(ligar)
      if (c.fase === 'inicio') { ajustes.maosLivres = ligar; return desenharDoca() }
      if (ligar === c.maos) return desenharDoca()
      if (ligar && podeConversar()) {
        try { await abrirMic() } catch (err) { c.erro = InglesVoz.erroDoMicrofone(err); return desenharDoca() }
        c.maos = true
        if (!c.turno && !InglesVoz.falando() && !['inicio', 'concluindo', 'respondendo'].includes(c.fase)) { c.fase = 'ouvindo'; voltarAOuvir() }
      } else {
        c.maos = false
        detector.reiniciar()
        if (!c.turno && !['respondendo', 'inicio', 'concluindo'].includes(c.fase)) c.fase = 'pronto'
      }
      desenharDoca()
    }

    // ---------- ajudas ----------

    async function pedirDica() {
      try {
        const r = await api('POST', '/api/ingles/dica', { sessao: c.sessao })
        c.dica = r.dica
        c.estado = { ...c.estado, dicasRestantes: r.restantes }
        desenharDoca()
      } catch (err) { aviso(err.message) }
    }

    async function meCortou() {
      try {
        const r = await api('POST', '/api/ingles/corte', { sessao: c.sessao })
        c.pausaExtra = Math.min(1500, c.pausaExtra + 300)
        detector.ajustar({ fimMs: pausaMs() })
        if (r.sugerirApertar && c.maos) c.sugerirApertar = true
        aviso('Anotado. Vou esperar um pouco mais antes de responder.')
        desenharDoca()
      } catch (err) { aviso(err.message) }
    }

    function comoSeDiz() {
      const corpo = document.createElement('div')
      corpo.className = 'ig-folha'
      corpo.innerHTML = `<form class="ig-folha-form"><label class="ui-rotulo" for="ig-cd-texto">Escreva em português o que você quer dizer</label>
          <textarea id="ig-cd-texto" class="ui-campo" rows="3" lang="pt-BR" maxlength="300" enterkeyhint="go" placeholder="Por exemplo: pode repetir mais devagar?"></textarea>
          <button type="submit" class="ui-botao ui-botao--bloco">Traduzir</button></form>
        <div class="ig-cd-resultado" aria-live="polite"></div>
        ${dados.comoDizerContaAjuda ? '<p class="ui-secao-rodape">No nível Realista, cada tradução conta como uma ajuda.</p>' : ''}`
      UI.folha({ titulo: 'Como se diz…?', corpo })
      const campo = corpo.querySelector('textarea')
      const saida = corpo.querySelector('.ig-cd-resultado')
      setTimeout(() => campo.focus(), 60)
      const traduzir = async () => {
        const texto = campo.value.trim()
        if (!texto) return
        saida.innerHTML = '<div class="ig-carregando"><span class="ui-girando"></span>Traduzindo…</div>'
        try {
          const r = await api('POST', '/api/ingles/comodizer', { texto, sessao: c.sessao })
          saida.innerHTML = `<div class="ig-cd-cartao"><p class="ig-cd-en" lang="en">${esc(r.ingles)}</p>
            <button type="button" class="ui-botao ui-botao--suave ui-botao--pequeno" data-ouvir>${ic('alto_falante')}Ouvir</button>
            ${r.nota ? `<p class="ig-cd-nota">${esc(r.nota)}</p>` : ''}${r.contaAjuda ? '<p class="ig-cd-nota">Contou como ajuda nesta passada.</p>' : ''}</div>`
          saida.querySelector('[data-ouvir]').addEventListener('click', () => { InglesVoz.calar(); InglesVoz.dizer(r.ingles, { sessao: c.sessao, taxa }) })
        } catch (err) { saida.innerHTML = `<p class="ig-erro">${esc(err.message)}</p>` }
      }
      corpo.querySelector('form').addEventListener('submit', (ev) => { ev.preventDefault(); traduzir() })
      campo.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); traduzir() } })
    }

    function digaCerto(i, j) {
      const x = c.mensagens[i]?.correcao?.erros?.[j]
      if (!x) return
      if (c.consertando?.i === i && c.consertando?.j === j) { c.consertando = null; desenharFalas(); return desenharDoca() }
      InglesVoz.calar()
      c.consertando = { i, j, certo: x.certo, dito: x.dito }
      if (c.maos) { if (c.fase === 'parceiro') interromper(); else if (c.fase !== 'pausado' && !c.turno) voltarAOuvir() }
      desenharFalas()
      desenharDoca()
    }
    async function consertarAudio(amostras) {
      const k = c.consertando
      if (!k) return
      mudarFase('transcrevendo')
      try {
        const ouvido = await InglesVoz.transcrever(amostras, { sessao: c.sessao })
        const r = await api('POST', '/api/ingles/consertar', { certo: k.certo, fala: ouvido.texto, dito: k.dito, sessao: c.sessao })
        const x = c.mensagens[k.i]?.correcao?.erros?.[k.j]
        if (x) { x.tentou = true; x.ouvido = ouvido.texto; if (r.acertou) x.consertado = true }
        if (r.acertou) { c.consertando = null; aviso(r.xp ? `Consertado. +${r.xp} pontos` : 'Consertado.') }
      } catch (err) { c.erro = err.message }
      if (!c.vivo) return
      desenharFalas()
      c.fase = 'pensando'
      voltarAOuvir()
      desenharDoca()
    }

    function opcoes(botao) {
      UI.menu(botao, [
        { rotulo: prefs.mostrarTexto ? 'Esconder o texto do parceiro' : 'Mostrar o texto do parceiro', icone: 'texto', aoTocar: () => { prefs.mostrarTexto = !prefs.mostrarTexto; aoModo?.(undefined, prefs); desenharFalas() } },
        { rotulo: 'Ouvir de novo a última fala', icone: 'alto_falante', aoTocar: () => { const m = c.mensagens.findLast((x) => x.papel === 'assistant' && x.texto); if (m) { InglesVoz.calar(); InglesVoz.dizer(m.texto, { sessao: c.sessao, taxa }) } } },
        { rotulo: 'Ajustes de voz', icone: 'engrenagem', aoTocar: () => aoAjustes?.() },
      ])
    }

    // ---------- começar, encerrar, sair ----------

    async function comecar() {
      if (!c.vivo || c.fase !== 'inicio') return
      await InglesVoz.destravar()
      c.maos = podeConversar() && ajustes.maosLivres !== false
      if (c.maos) { try { await abrirMic() } catch (err) { c.maos = false; c.erro = InglesVoz.erroDoMicrofone(err) } }
      if (!c.vivo) return
      if (primeiraFala) {
        c.fase = c.maos ? 'ouvindo' : 'pronto'
        desenharDoca()
        return enviarFala(primeiraFala)
      }
      c.fase = 'parceiro'
      desenharDoca()
      await InglesVoz.dizer(c.mensagens.at(-1)?.texto ?? dados.abertura, { sessao: c.sessao, taxa })
      if (c.vivo && c.fase === 'parceiro') voltarAOuvir()
    }

    async function encerrar() {
      if (!c.vivo || c.fase === 'concluindo' || c.encerrada) return
      if (c.turno && !c.turno.respondida) return aviso('Espere o parceiro responder e encerre em seguida.')
      if (c.fase === 'respondendo') return aviso('Espere o parceiro responder e encerre em seguida.')
      InglesVoz.calar()
      const antes = c.fase
      mudarFase('concluindo')
      // As correções que faltam entram na revisão e no baralho: espera por elas (até 90 s).
      const limite = Date.now() + 90_000
      while (c.vivo && (c.aCorrigir.length || c.corrigindo) && Date.now() < limite) {
        mudarFase('concluindo', { nota: `Esperando ${c.aCorrigir.length <= 1 ? 'a última correção' : `${c.aCorrigir.length} correções`}…` })
        await dormir(400)
      }
      if (!c.vivo) return
      try {
        const r = await api('POST', '/api/ingles/concluir', { sessao: c.sessao })
        c.encerrada = true
        destruir()
        aoEncerrar?.(r)
      } catch (err) {
        c.erro = err.message
        c.fase = antes === 'inicio' ? 'inicio' : c.maos && InglesVoz.aberto() ? 'ouvindo' : 'pronto'
        desenharDoca()
      }
    }

    /** Pausa por fora (a aba saiu da frente): cala, fecha o microfone, segura a conversa. */
    function pausarPorFora() {
      if (!c.vivo || ['inicio', 'concluindo', 'pausado'].includes(c.fase)) return false
      InglesVoz.calar()
      if (c.turno) { c.turno.controle.abort(); c.turno.acabou = true; c.turno = null }
      if (c.fase === 'gravando') c.gravacao = null
      fecharMic()
      c.fase = 'pausado'
      desenharDoca()
      return true
    }

    function destruir() {
      if (!c.vivo) return
      c.vivo = false
      clearInterval(relogioLivre)
      InglesVoz.calar()
      c.turno?.controle.abort()
      fecharMic()
      if (InglesVoz.tocador.aoAcabarDe === c) InglesVoz.tocador.aoAcabar = null
    }
    /** Saiu sem concluir: a conversa acaba no servidor também (o tempo de lição conta). */
    function sair() {
      const viva = c.vivo && !c.encerrada
      destruir()
      if (viva) fetch('/api/ingles/sair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessao: c.sessao }), keepalive: true }).catch(() => null)
    }

    // ---------- eventos ----------

    raiz.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-c]')
      if (!b || b.disabled || !c.vivo) return
      const acao = b.dataset.c
      if (acao === 'dizer') { InglesVoz.calar(); return InglesVoz.dizer(b.dataset.texto, { sessao: c.sessao, taxa }) }
      if (acao === 'ouvir') { InglesVoz.calar(); return InglesVoz.dizer(c.mensagens[Number(b.dataset.i)]?.texto, { sessao: c.sessao, taxa }) }
      if (acao === 'revelar') { c.mensagens[Number(b.dataset.i)].revelada = true; return desenharFalas() }
      if (acao === 'expandir') { c.mensagens[Number(b.dataset.i)].aberta = true; return desenharFalas() }
      if (acao === 'orbe') {
        if (c.fase === 'inicio') return comecar()
        if (c.fase === 'pausado') return retomar()
        if (!c.maos) return microfone()
        if (c.fase === 'parceiro') return interromper()
        return segurar()
      }
      if (acao === 'segurar') return segurar()
      if (acao === 'dica') return pedirDica()
      if (acao === 'comodizer') return comoSeDiz()
      if (acao === 'escrever') { c.escrever = !c.escrever; desenharDoca(); if (c.escrever) raiz.querySelector('input[name="fala"]')?.focus(); return }
      if (acao === 'encerrar') return encerrar()
      if (acao === 'opcoes') return opcoes(b)
      if (acao === 'corte') return meCortou()
      if (acao === 'modo-apertar') return trocarModo(false)
      if (acao === 'modo-maos') return trocarModo(true)
      if (acao === 'fechar-sugestao') { c.sugerirApertar = false; return desenharDoca() }
      if (acao === 'fechar-dica') { c.dica = null; return desenharDoca() }
      if (acao === 'digacerto') return digaCerto(Number(b.dataset.i), Number(b.dataset.j))
      if (acao === 'cancelar-conserto') { c.consertando = null; desenharFalas(); return desenharDoca() }
      if (acao === 'ver-tarefas') { c.mostrarTarefas = true; desenharTarefas(); $c('#ig-rolo').scrollTo({ top: 0, behavior: 'smooth' }) }
    })
    raiz.addEventListener('submit', (ev) => {
      if (ev.target.dataset.c !== 'form') return
      ev.preventDefault()
      const campo = ev.target.querySelector('input[name="fala"]')
      enviarFala(campo.value)
    })
    // O rascunho acompanha o que se digita, para sobreviver aos redesenhos da doca.
    raiz.addEventListener('input', (ev) => { if (ev.target.name === 'fala') c.rascunho = ev.target.value })
    raiz.addEventListener('toggle', (ev) => { if (ev.target.classList?.contains('ig-tarefas')) c.mostrarTarefas = ev.target.open }, true)

    InglesVoz.tocador.aoAcabar = () => { const t = c.turno; if (t) fimDoTurno(t) }
    InglesVoz.tocador.aoAcabarDe = c
    if (dados.tipo === 'livre') relogioLivre = setInterval(() => { const el = $c('.ig-relogio-conv'); if (el) el.textContent = relogio((Date.now() - c.inicio) / 1000) }, 1000)
    desenhar()

    return {
      comecar, encerrar, sair, destruir, pausarPorFora, retomar,
      get fase() { return c.fase },
      get sessao() { return c.sessao },
      get viva() { return c.vivo },
    }
  }

  return { criar, quemE, TIPOS }
})()
