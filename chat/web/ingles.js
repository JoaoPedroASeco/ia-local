'use strict'
// Inglês (v2): a lição do dia, a trilha de 12 semanas, o baralho, o papo livre com o Sam, as histórias para
// entrevista, o progresso e a prova do mês. Regras, pontos e progresso vêm do servidor (/api/ingles).
// Usa $, esc, num, api e aviso do app.js; UI (ui.js); Escuta, InglesVoz e InglesConversa.
//
// Rotas: #/ingles (começo), #/ingles/licao, /trilha, /baralho, /livre, /historias, /progresso, /prova, /ajustes.
// O que é "tela cheia" (a lição, uma conversa, a revisão do baralho, um monólogo) é um fluxo: esconde a barra do
// topo e as abas do celular, mantém a tela acesa e pausa quando a aba sai da frente.

const Ingles = (() => {
  const CHAVE = 'ingles.prefs'
  let prefs = { voz: '', mostrarTexto: true, interromper: false, pausa: 0 }
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(CHAVE) ?? '{}') } } catch { /* fica o padrão */ }
  const guardarPrefs = () => { try { localStorage.setItem(CHAVE, JSON.stringify(prefs)) } catch { /* sem armazenamento */ } }

  // semMicrofone: o microfone já falhou neste fluxo; os próximos monólogos começam por escrito, sem novo aviso.
  const e = { dados: null, hoje: null, sub: [], fluxo: null, geracao: 0, pendente: null, tela: null, semMicrofone: false }
  const vista = () => $('#vista-ingles')
  /** Desenha uma tela num contêiner novo: os ouvintes da tela anterior vão embora com o antigo. */
  function montar(html = '') {
    const el = document.createElement('div')
    el.className = 'ig-tela'
    el.innerHTML = html
    vista().replaceChildren(el)
    return el
  }
  const ic = (n) => UI.icone(n).outerHTML
  const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
  const relogio = (seg) => `${Math.floor(Math.max(0, seg) / 60)}:${String(Math.floor(Math.max(0, seg) % 60)).padStart(2, '0')}`
  const minVoz = (seg) => num(Math.floor((seg ?? 0) / 6) / 10, 1)
  const minInteiro = (seg) => Math.floor((seg ?? 0) / 60)
  const plural = (n, um, varios) => `${num(n)} ${n === 1 ? um : varios}`
  const TRILHAS = { entrevista: 'Entrevista', trabalho: 'Trabalho', 'morar fora': 'Morar fora', 'tudo junto': 'Tudo junto' }
  const TILE_DA_TRILHA = { entrevista: 'indigo', trabalho: 'azul', 'morar fora': 'teal', 'tudo junto': 'laranja' }
  const TIPOS = InglesConversa.TIPOS
  const TITULOS = { '': 'Inglês', licao: 'Lição de hoje', trilha: 'Trilha', baralho: 'Baralho', livre: 'Papo livre', historias: 'Histórias', progresso: 'Progresso', prova: 'Prova do mês', ajustes: 'Inglês' }
  const seta = () => '<svg class="ui-icone ui-celula-seta" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>'

  // ---------- dados ----------

  let indice = null
  function missaoDe(id) {
    if (!indice) {
      indice = new Map()
      for (const es of e.dados.curso.estagios) for (const u of es.unidades) for (const m of u.missoes) indice.set(m.id, { ...m, unidade: u.id })
    }
    return indice.get(id) ?? null
  }
  const nivelDe = (id) => e.dados.progresso.missoes[id]?.nivel ?? 0
  const aberta = (id) => e.dados.resumo.abertas.includes(id)
  const niveisDe = (id) => e.dados.resumo.niveisAbertos[id] ?? []
  const semanaDe = (id) => e.dados.trilha.semanas.find((s) => s.missoes.includes(id)) ?? null
  const ajustes = () => e.dados?.progresso?.ajustes ?? {}
  const nomeNivel = (n) => e.dados?.niveis?.[n]?.nome ?? `Nível ${n}`

  async function carregar({ hoje = false } = {}) {
    const [dados, h] = await Promise.all([api('GET', '/api/ingles'), hoje ? api('GET', '/api/ingles/hoje?aquecer=1') : null])
    e.dados = dados
    indice = null
    if (h) e.hoje = h
    InglesVoz.configurar(dados.voz, { vozNavegador: prefs.voz })
  }

  async function salvarAjustes(mudanca, { quieto = false } = {}) {
    try {
      const r = await api('PUT', '/api/ingles/ajustes', mudanca)
      if (e.dados) e.dados.progresso.ajustes = r.ajustes
      if (e.hoje) { e.hoje.ajustes = r.ajustes; e.hoje.meta = r.meta }
      if (!quieto) aviso('Ajuste salvo.')
      return r
    } catch (err) { aviso(err.message); return null }
  }

  // ---------- pedaços de tela ----------

  function pontos(n, { rotulo = true } = {}) {
    return `<span class="ig-pontos"${rotulo ? ` role="img" aria-label="Nível ${n} de 3"` : ' aria-hidden="true"'}>${[1, 2, 3].map((i) => `<i class="${n >= i ? 'on' : ''}"></i>`).join('')}</span>`
  }
  const carregandoHtml = () => '<div class="pagina-conteudo ig-pagina"><div class="ig-carregando"><span class="ui-girando" aria-hidden="true"></span>Carregando…</div></div>'
  const erroHtml = (msg) => `<div class="pagina-conteudo ig-pagina"><div class="ui-vazio">${ic('balao_idioma')}<p class="ui-vazio-titulo">Não deu para abrir o Inglês</p><p>${esc(msg)}</p><button type="button" class="ui-botao" data-acao="recarregar">Tentar de novo</button></div></div>`
  function celula({ href = '', acao = '', tile, icone, titulo, sub = '', valor = '', destaque = false }) {
    const dentro = `<span class="ui-tile ui-tile--${tile}">${ic(icone)}</span>
      <span class="ui-celula-texto"><span class="ui-celula-titulo">${esc(titulo)}</span>${sub ? `<span class="ui-celula-sub">${sub}</span>` : ''}</span>
      ${valor ? `<span class="ui-celula-valor${destaque ? ' ig-valor-destaque' : ''}">${valor}</span>` : ''}${seta()}`
    return href ? `<li><a class="ui-celula ui-com-tile" href="${href}">${dentro}</a></li>` : `<li><button type="button" class="ui-celula ui-com-tile" data-acao="${acao}">${dentro}</button></li>`
  }

  /** Confirmação no estilo do iOS: Cancelar à esquerda, a ação (em vermelho se perigosa) à direita. */
  function confirmar({ titulo, texto, sim = 'OK', perigo = false }) {
    return new Promise((resolve) => {
      const corpo = document.createElement('div')
      corpo.className = 'ig-folha'
      corpo.innerHTML = `<p class="ig-folha-texto">${esc(texto)}</p>`
      const f = UI.folha({ titulo, corpo, acao: { rotulo: sim, aoTocar: () => { resolve(true) } }, aoFechar: () => resolve(false) })
      if (perigo) f.dialogo.querySelector('.ui-folha-topo .ui-botao:last-child')?.classList.add('ig-texto-perigo')
    })
  }

  function imersiva(ligar) {
    const v = vista()
    v.classList.toggle('ig-imersiva', ligar)
    $('#app').classList.toggle('ingles-imersiva', ligar)
    document.body.classList.toggle('sem-abas', ligar)
    if (ligar) v.scrollTop = 0
  }

  // ---------- abrir e fechar ----------

  async function abrir(sub = []) {
    const g = ++e.geracao
    const tinhaFluxo = fecharFluxo()
    e.sub = sub
    let tela = sub[0] ?? ''
    // Endereço antigo (#/ingles/<missão>, da v1): abre a missão na trilha.
    if (!(tela in TITULOS)) {
      e.pendente = { no: tela }
      location.replace('#/ingles/trilha')
      return
    }
    $('#titulo').textContent = TITULOS[tela]
    document.title = `${TITULOS[tela]} · Chat local`
    // Trocando de tela (ou saindo de um fluxo), mostra "Carregando"; redesenhando a mesma, fica a anterior até chegar.
    if (!e.dados || tinhaFluxo || e.tela !== tela) {
      montar(carregandoHtml())
      vista().scrollTop = 0 // o mesmo elemento rola todas as telas do Inglês: tela nova começa do topo
    }
    e.tela = tela
    try { await carregar({ hoje: tela === '' || tela === 'licao' || tela === 'ajustes' || tela === 'progresso' }) } catch (err) {
      if (g === e.geracao) montar(erroHtml(err.message))
      return
    }
    if (g !== e.geracao) return
    if (tela === 'ajustes') { telaInicio(); abrirAjustes({ aoFechar: () => { if (e.sub[0] === 'ajustes') location.replace('#/ingles') } }); return }
    const telas = { '': telaInicio, licao: abrirLicao, trilha: telaTrilha, baralho: telaBaralho, livre: telaLivre, historias: telaHistorias, progresso: telaProgresso, prova: telaProva }
    try { await telas[tela](g) } catch (err) { if (g === e.geracao) montar(erroHtml(err.message)) }
  }

  /** Fecha o fluxo aberto (se houver). Devolve se havia um. */
  function fecharFluxo() {
    const f = e.fluxo
    e.fluxo = null
    f?.fechar()
    InglesVoz.manterTelaAcesa(false)
    imersiva(false)
    return Boolean(f)
  }
  function fechar() {
    e.geracao++
    fecharFluxo()
    InglesVoz.calar()
    InglesVoz.fechar()
  }
  /** Volta para a tela de onde o fluxo saiu, desenhada de novo (com os números novos). */
  function voltarDoFluxo() {
    fecharFluxo()
    abrir(e.sub)
  }

  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') e.fluxo?.pausar() })
  window.addEventListener('pagehide', () => e.fluxo?.sair())

  // ---------- fluxo em tela cheia ----------

  /**
   * Abre um fluxo: X para sair (com confirmação), barra fina de andamento e o corpo. `usar(peca)` registra o que
   * está ativo agora (conversa, gravador), para pausar, retomar e soltar o microfone.
   */
  function criarFluxo({ total = 0, perguntaSair = null, aoSair = voltarDoFluxo }) {
    fecharFluxo()
    e.semMicrofone = false
    imersiva(true)
    const v = vista()
    v.innerHTML = `<div class="ig-fluxo">
      <div class="ig-fluxo-topo">
        <button type="button" class="ui-botao-icone ig-fluxo-fechar" data-f="fechar" aria-label="Sair">${ic('fechar')}</button>
        <div class="ig-fluxo-barra"${total ? '' : ' hidden'} role="progressbar" aria-label="Andamento" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="0"><span></span></div>
        <span class="ig-fluxo-passo"></span>
      </div>
      <div class="ig-fluxo-corpo"></div>
      <button type="button" class="ig-pausado" data-f="retomar" hidden><span class="ig-pausado-icone">${ic('tocar')}</span><span class="ig-pausado-titulo">Pausado</span><span class="ig-pausado-sub">Toque para continuar</span></button>
    </div>`
    const corpo = v.querySelector('.ig-fluxo-corpo')
    const pausa = v.querySelector('.ig-pausado')
    let atual = null
    const fluxo = {
      vivo: true,
      /** Um contêiner novo para o próximo passo (os ouvintes do passo anterior vão junto com o antigo). */
      novo(classe = '') {
        atual?.destruir?.()
        atual = null
        corpo.className = `ig-fluxo-corpo${classe ? ` ${classe}` : ''}`
        const el = document.createElement('div')
        el.className = 'ig-passo-raiz'
        corpo.replaceChildren(el)
        corpo.scrollTop = 0
        return el
      },
      passo(i, rotulo = '') {
        const barra = v.querySelector('.ig-fluxo-barra')
        barra.setAttribute('aria-valuenow', String(i))
        barra.querySelector('span').style.width = `${total ? Math.round((i / total) * 100) : 0}%`
        v.querySelector('.ig-fluxo-passo').textContent = rotulo
      },
      usar(peca) { atual = peca },
      pausar() {
        if (!fluxo.vivo) return
        const pausou = Boolean(atual?.pausar?.())
        InglesVoz.calar()
        if (pausou) pausa.hidden = false
      },
      async retomar() {
        pausa.hidden = true
        await InglesVoz.destravar()
        atual?.retomar?.()
      },
      fechar() { fluxo.vivo = false; atual?.destruir?.(); atual = null },
      sair() { atual?.destruir?.() },
    }
    v.querySelector('[data-f="fechar"]').addEventListener('click', async () => {
      if (perguntaSair && !(await confirmar({ ...perguntaSair, sim: 'Sair', perigo: true }))) return
      if (fluxo.vivo) aoSair()
    })
    pausa.addEventListener('click', () => fluxo.retomar())
    e.fluxo = fluxo
    InglesVoz.manterTelaAcesa(true)
    return fluxo
  }

  // ---------- gravador de uma fala (baralho, "Diga certo") ----------

  /**
   * Botão grande de microfone: um toque grava, a pausa (ou outro toque) envia; o texto entendido vai para
   * aoTexto(texto). Sem microfone ou sem a voz deste PC, só o campo de escrever.
   */
  function criarGravador(el, { aoTexto, sessao = null, rotulo = 'Toque e fale', placeholder = 'Escreva em inglês', escrever = false }) {
    const podeFalar = InglesVoz.podeGravar()
    const g = { estado: 'parado', rec: null, vivo: true, msg: '', escrevendo: escrever || !podeFalar, desligado: false }
    function desenhar() {
      if (!g.vivo) return
      const legenda = g.msg || (g.estado === 'gravando' ? 'Ouvindo… toque para enviar' : g.estado === 'entendendo' ? 'Entendendo…' : rotulo)
      el.innerHTML = `<div class="ig-gravador" data-estado="${g.estado}">
        ${podeFalar ? `<button type="button" class="ig-mic" data-g="mic" aria-label="${g.estado === 'gravando' ? 'Parar e enviar' : 'Falar'}"${g.estado === 'entendendo' || g.desligado ? ' disabled' : ''}>
          <span class="ig-mic-anel" aria-hidden="true"></span><span class="ig-mic-nucleo">${g.estado === 'entendendo' ? '<span class="ui-girando"></span>' : ic(g.estado === 'gravando' ? 'parar' : 'microfone')}</span></button>
        <p class="ig-gravador-legenda${g.msg ? ' erro' : ''}" role="status">${esc(legenda)}</p>` : ''}
        ${g.escrevendo ? `<form class="ig-escrever" data-g="form"><input class="ui-campo" name="texto" type="text" lang="en" autocomplete="off" autocapitalize="sentences" enterkeyhint="done" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}"${g.desligado ? ' disabled' : ''}><button type="submit" class="ui-botao" aria-label="Conferir"${g.desligado ? ' disabled' : ''}>${ic('enviar')}</button></form>`
          : `<button type="button" class="ig-link" data-g="escrever">${ic('teclado')}Prefiro escrever</button>`}
      </div>`
    }
    async function enviar(texto) {
      texto = String(texto ?? '').trim()
      if (!texto || !g.vivo) return
      g.estado = 'entendendo'
      g.msg = ''
      desenhar()
      try { await aoTexto(texto) } catch (err) { g.msg = err.message }
      if (!g.vivo) return
      g.estado = 'parado'
      desenhar()
      // Quem escreveu continua escrevendo: o campo volta com o foco para a próxima tentativa.
      if (!g.desligado && el.isConnected && !el.closest('[hidden]')) el.querySelector('input[name="texto"]')?.focus()
    }
    async function tocar() {
      if (g.estado === 'gravando') { g.rec?.parar(); return }
      if (g.estado !== 'parado') return
      await InglesVoz.destravar()
      InglesVoz.calar()
      g.msg = ''
      g.estado = 'gravando'
      desenhar()
      const mic = () => el.querySelector('.ig-mic')
      g.rec = InglesVoz.gravarUmaFala({ aoNivel: (db) => mic()?.style.setProperty('--nivel', InglesVoz.nivel(db).toFixed(2)) })
      let amostras
      try { amostras = await g.rec.promessa } catch (err) {
        g.rec = null
        g.estado = 'parado'
        g.msg = InglesVoz.erroDoMicrofone(err)
        g.escrevendo = true
        return desenhar()
      }
      g.rec = null
      if (!g.vivo) return
      if (!amostras) { g.estado = 'parado'; g.msg = 'Não ouvi nada. Toque e fale de novo.'; return desenhar() }
      g.estado = 'entendendo'
      desenhar()
      try {
        const j = await InglesVoz.transcrever(amostras, { sessao })
        if (!g.vivo) return
        await aoTexto(j.texto)
      } catch (err) { g.msg = err.message }
      if (!g.vivo) return
      g.estado = 'parado'
      desenhar()
    }
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-g]')
      if (!b || b.disabled) return
      if (b.dataset.g === 'mic') tocar()
      else if (b.dataset.g === 'escrever') { g.escrevendo = true; desenhar(); el.querySelector('input')?.focus() }
    })
    el.addEventListener('submit', (ev) => {
      ev.preventDefault()
      const campo = ev.target.querySelector('input')
      const t = campo.value
      campo.value = ''
      enviar(t)
    })
    desenhar()
    return {
      pausar() { if (g.estado !== 'gravando') return false; g.rec?.cancelar(); return true },
      retomar() {},
      destruir() { g.vivo = false; g.rec?.cancelar(); InglesVoz.fechar() },
      desligar(sim) { g.desligado = sim; desenhar() },
    }
  }

  // ---------- revisão do baralho (aquecimento da lição e tela Baralho) ----------

  /** Revisa itens do baralho um por um. Resolve com { certos, total, xp, marcos, meta, sequencia }. */
  function revisarBaralho(fluxo, itens, { olho = 'Baralho', passo = null } = {}) {
    return new Promise((resolve) => {
      const r = { certos: 0, total: itens.length, xp: 0, marcos: [], meta: null, sequencia: null }
      let i = 0
      function proximo() {
        if (!fluxo.vivo) return
        if (i >= itens.length) return resolve(r)
        passo?.(i)
        const item = itens[i]
        const raiz = fluxo.novo()
        raiz.innerHTML = `<div class="ig-passo">
          <p class="ig-olho">${esc(olho)} · ${i + 1} de ${itens.length}</p>
          <h2 class="ig-passo-titulo">Diga a forma certa</h2>
          <div class="ig-cartao ig-cartao-baralho">
            <span class="ig-rotulo">Você disse</span>
            <p class="ig-dito" lang="en">«${esc(item.dito)}»</p>
            <span class="ig-tipo">${esc(TIPOS[item.tipo] ?? item.tipo ?? '')}</span>
          </div>
          <div class="ig-veredito-lugar" aria-live="polite"></div>
          <div class="ig-gravador-lugar"></div>
          <div class="ig-passo-acoes"><button type="button" class="ui-botao ui-botao--texto" data-b="naosei">Não lembro</button></div>
        </div>`
        const lugarVeredito = raiz.querySelector('.ig-veredito-lugar')
        const acoes = raiz.querySelector('.ig-passo-acoes')
        let respondido = null
        const gravador = criarGravador(raiz.querySelector('.ig-gravador-lugar'), {
          rotulo: 'Toque e diga a frase certa',
          aoTexto: async (fala) => mostrar(await api('POST', '/api/ingles/baralho/responder', { id: item.id, fala }), fala),
        })
        fluxo.usar(gravador)
        function mostrar(res, fala) {
          respondido = res
          r.xp += res.xp
          if (res.meta) r.meta = res.meta
          if (res.sequencia) r.sequencia = res.sequencia
          r.marcos.push(...(res.marcos ?? []))
          gravador.destruir()
          raiz.querySelector('.ig-gravador-lugar').innerHTML = ''
          desenharVeredito(fala)
          InglesVoz.dizer(res.esperado, { voz: ajustes().voz, velocidade: ajustes().velocidade })
        }
        function desenharVeredito(fala) {
          const ok = respondido.acertou
          lugarVeredito.innerHTML = `<div class="ig-veredito ${ok ? 'certo' : 'errado'}">
            <p class="ig-veredito-titulo">${ic(ok ? 'check' : 'fechar')}${ok ? 'Certo!' : fala ? 'Ainda não' : 'A forma certa'}</p>
            <p class="ig-certo" lang="en">${esc(respondido.esperado)} <button type="button" class="ig-mini" data-b="ouvir" aria-label="Ouvir">${ic('alto_falante')}</button></p>
            ${fala ? `<p class="ig-ouvi">Entendi: «<span lang="en">${esc(fala)}</span>»</p>` : ''}
            ${item.explicacao ? `<p class="ig-explicacao">${esc(item.explicacao)}</p>` : ''}
            <p class="ig-volta">${ok ? `Volta ${quandoVolta(respondido.proxima)}.` : 'Volta amanhã.'}${respondido.xp ? ` +${respondido.xp} pontos` : ''}</p>
          </div>`
          acoes.innerHTML = `${fala ? `<button type="button" class="ui-botao ui-botao--cinza" data-b="${ok ? 'errei' : 'acertei'}">${ok ? 'Na verdade, errei' : 'Eu acertei'}</button>` : ''}
            <button type="button" class="ui-botao" data-b="proximo">${i + 1 < itens.length ? 'Próximo' : 'Continuar'}</button>`
        }
        raiz.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-b]')
          if (!b || b.disabled) return
          const acao = b.dataset.b
          if (acao === 'ouvir') { InglesVoz.calar(); return InglesVoz.dizer(respondido.esperado, { voz: ajustes().voz, velocidade: ajustes().velocidade }) }
          if (acao === 'naosei') {
            b.disabled = true
            try { mostrar(await api('POST', '/api/ingles/baralho/responder', { id: item.id, veredito: 'errei' }), '') } catch (err) { b.disabled = false; aviso(err.message) }
            return
          }
          if (acao === 'acertei' || acao === 'errei') {
            b.disabled = true
            try {
              const novo = await api('POST', '/api/ingles/baralho/responder', { id: item.id, veredito: acao })
              const fala = raiz.querySelector('.ig-ouvi span')?.textContent ?? ''
              r.xp += novo.xp
              if (novo.meta) r.meta = novo.meta
              respondido = { ...novo }
              desenharVeredito(fala)
              acoes.querySelector('[data-b="acertei"], [data-b="errei"]')?.remove()
            } catch (err) { b.disabled = false; aviso(err.message) }
            return
          }
          if (acao === 'proximo') {
            if (respondido?.acertou) r.certos++
            InglesVoz.calar()
            i++
            proximo()
          }
        })
      }
      proximo()
    })
  }
  function quandoVolta(dia) {
    if (!dia) return 'depois'
    const hoje = new Date()
    const alvo = new Date(`${dia}T12:00:00`)
    const dias = Math.round((alvo - new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate(), 12)) / 86_400_000)
    return dias <= 0 ? 'hoje' : dias === 1 ? 'amanhã' : `em ${dias} dias`
  }

  // ---------- passos da lição (servem também à cena avulsa, ao Sam e às histórias) ----------

  /** Começa a passada no servidor e mostra o preparo. Resolve com os dados da passada, já iniciada. */
  function passoPreparo(fluxo, { missao, nivel }, { curto = false, olho = 'Preparo' } = {}) {
    return new Promise((resolve) => {
      const raiz = fluxo.novo()
      raiz.innerHTML = '<div class="ig-passo"><div class="ig-carregando"><span class="ui-girando" aria-hidden="true"></span>Preparando a cena…</div></div>'
      let dados = null
      let relogioPlano = null
      let faltaMs = 45_000
      // O tempo de planejar para quando a aba sai da frente e volta de onde parou.
      const contar = () => {
        const fim = Date.now() + faltaMs
        relogioPlano = setInterval(() => {
          faltaMs = Math.max(0, fim - Date.now())
          const falta = faltaMs / 1000
          const t = raiz.querySelector('.ig-plano-tempo')
          if (t) t.textContent = relogio(Math.ceil(falta))
          raiz.querySelector('.ig-plano-anel')?.style.setProperty('--p', (falta / 45).toFixed(3))
          if (falta <= 0) { clearInterval(relogioPlano); relogioPlano = null; seguir(false) }
        }, 250)
      }
      fluxo.usar({
        pausar: () => { if (!relogioPlano) return false; clearInterval(relogioPlano); relogioPlano = null; return true },
        retomar: () => { if (!relogioPlano && dados && !dados.usada && faltaMs > 0) contar() },
        destruir: () => { clearInterval(relogioPlano); if (dados && !dados.usada) fetch('/api/ingles/sair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessao: dados.sessao }), keepalive: true }).catch(() => null) },
      })
      api('POST', '/api/ingles/iniciar', { tipo: 'cena', missao, nivel }).then((d) => {
        if (!fluxo.vivo) { fetch('/api/ingles/sair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessao: d.sessao }), keepalive: true }).catch(() => null); return }
        dados = d
        const quem = InglesConversa.quemE(d.papel)
        raiz.innerHTML = `<div class="ig-passo">
          <p class="ig-olho">${esc(olho)}${d.semana ? ` · Semana ${d.semana}` : ''}${d.desafio ? ' · Desafio' : ''}</p>
          <h2 class="ig-passo-titulo">${esc(d.titulo)}</h2>
          <div class="ig-com"><span class="ig-avatar" aria-hidden="true">${esc(quem.nome.charAt(0))}</span><span>Com <b>${esc(quem.nome)}</b> · ${esc(d.cefr)}<br><span class="ig-com-nivel">Nível ${d.nivel} · ${esc(d.nomeNivel)}</span></span>${pontos(d.nivel, { rotulo: false })}</div>
          <div class="ig-cartao">
            <p class="ig-rotulo">Suas tarefas${d.minimoTarefas < 3 ? ` · passa com ${d.minimoTarefas}` : ''}</p>
            <ol class="ig-lista-tarefas">${d.tarefas.map((t) => `<li><span class="ig-marca">${ic('check')}</span><span>${esc(t)}</span></li>`).join('')}</ol>
          </div>
          ${d.expressoes?.length ? `<details class="ig-cartao ig-expr"${curto ? '' : ' open'}>
            <summary><span class="ig-rotulo">Expressões para usar</span>${ic('baixo')}</summary>
            <p class="ig-nota">Toque para ouvir e repita em voz alta.${d.mostrarExpressoes ? '' : ' Neste nível elas não aparecem durante a conversa.'}</p>
            <ul class="ig-expressoes">${d.expressoes.map((x) => `<li><button type="button" class="ig-expr-botao" data-p="dizer" data-texto="${esc(x.en)}"><span class="ig-mini" aria-hidden="true">${ic('alto_falante')}</span><span><span lang="en" class="ig-en">${esc(x.en)}</span><span class="ig-pt">${esc(x.pt)}</span></span></button></li>`).join('')}</ul>
          </details>` : ''}
        </div>
        <div class="ig-passo-rodape">
          ${curto ? '' : `<div class="ig-plano" role="timer"><span class="ig-plano-anel" style="--p:1"></span><span><b class="ig-plano-tempo">0:45</b> para planejar o que dizer</span></div>`}
          <button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-p="pronto">${curto ? 'Começar a conversa' : 'Estou pronto'}</button>
        </div>`
        if (!curto) contar()
      }).catch((err) => {
        if (!fluxo.vivo) return
        raiz.innerHTML = `<div class="ig-passo"><div class="ui-vazio">${ic('balao_idioma')}<p class="ui-vazio-titulo">Não deu para começar a cena</p><p>${esc(err.message)}</p></div></div>
          <div class="ig-passo-rodape"><button type="button" class="ui-botao ui-botao--cinza ui-botao--grande ui-botao--bloco" data-p="pular">Pular esta cena</button></div>`
      })
      // porToque: ele tocou em "Estou pronto" (a conversa já pode começar); senão o tempo de planejar acabou.
      function seguir(porToque) {
        if (!dados || dados.usada) return
        clearInterval(relogioPlano)
        dados.usada = true
        dados.porToque = porToque
        InglesVoz.calar()
        resolve(dados)
      }
      raiz.addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-p]')
        if (!b) return
        if (b.dataset.p === 'dizer') { await InglesVoz.destravar(); InglesVoz.calar(); InglesVoz.dizer(b.dataset.texto, { sessao: dados?.sessao }) }
        if (b.dataset.p === 'pronto') { await InglesVoz.destravar(); seguir(true) }
        if (b.dataset.p === 'pular') resolve(null)
      })
    })
  }

  /** A conversa. Resolve com a resposta de /concluir. */
  function passoConversa(fluxo, dados, { mensagens = null, primeiraFala = '' } = {}) {
    return new Promise((resolve) => {
      const raiz = fluxo.novo('ig-fluxo-corpo--conversa')
      const conv = InglesConversa.criar({
        raiz, dados, prefs, ajustes: ajustes(), mensagens, primeiraFala,
        aoEncerrar: (r) => resolve(r),
        aoModo: (maos, novas) => {
          if (novas) return guardarPrefs()
          if (typeof maos === 'boolean' && maos !== ajustes().maosLivres) salvarAjustes({ maosLivres: maos }, { quieto: true })
        },
        aoAjustes: () => abrirAjustes(),
      })
      fluxo.usar({ pausar: () => conv.pausarPorFora(), retomar: () => conv.retomar(), destruir: () => conv.sair() })
      // Veio de um toque (Estou pronto, Começar): o parceiro já fala. Se o tempo de planejar acabou sozinho, espera o toque.
      if (primeiraFala || dados.porToque) conv.comecar()
    })
  }

  /** Os três erros principais, um por um, ditos certo em voz alta. Resolve com quantos ele consertou. */
  function passoRevisao(fluxo, res, { sessao, olho = 'Revisão' } = {}) {
    return new Promise((resolve) => {
      const erros = res.tresErros ?? []
      let consertados = 0
      let i = 0
      const resumoHtml = () => {
        if (res.tipo === 'livre') return `<div class="ig-resultado ok">${ic('check')}<span>${res.passou ? 'Boa conversa!' : 'Conversa registrada.'} ${plural(res.falas, 'fala', 'falas')}, ${minVoz(res.vozSeg)} min da sua voz.</span></div>`
        if (res.tipo === 'historia') return `<div class="ig-resultado ${res.passou ? 'ok' : 'quase'}">${ic(res.passou ? 'check' : 'relogio')}<span>${res.passou ? `Rodada ${res.rodada} feita dentro do tempo.` : res.dentroDoTempo ? 'Responda à pergunta de seguimento para fechar a rodada.' : `Passou do tempo (${relogio(res.tempoLimiteSeg)}). Tente de novo.`}</span></div>`
        const feitas = (res.objetivos ?? []).filter(Boolean).length
        return `<div class="ig-resultado ${res.passou ? 'ok' : 'quase'}">${ic(res.passou ? 'check' : 'alvo')}<span>${res.passou ? `Passou no nível ${res.nivel}` : `Ainda não passou no nível ${res.nivel}`} · ${feitas} de 3 tarefas · ${plural(res.falas, 'fala', 'falas')}</span></div>`
      }
      function mostrarFim() {
        if (!fluxo.vivo) return
        resolve(consertados)
      }
      if (!erros.length) {
        const raiz = fluxo.novo()
        raiz.innerHTML = `<div class="ig-passo">
          <p class="ig-olho">${esc(olho)}</p>
          <h2 class="ig-passo-titulo">Nada para consertar</h2>
          ${resumoHtml()}
          <p class="ig-nota">Nenhum erro importante nesta passada.</p>
        </div>
        <div class="ig-passo-rodape"><button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-r="seguir">Continuar</button></div>`
        raiz.querySelector('[data-r="seguir"]').addEventListener('click', mostrarFim)
        return
      }
      function proximo() {
        if (!fluxo.vivo) return
        if (i >= erros.length) return mostrarFim()
        const x = erros[i]
        let tentativas = 0
        let feito = false
        const raiz = fluxo.novo()
        raiz.innerHTML = `<div class="ig-passo">
          <p class="ig-olho">${esc(olho)} · ${i + 1} de ${erros.length}</p>
          <h2 class="ig-passo-titulo">${i === 0 ? 'Conserte em voz alta' : 'Agora este'}</h2>
          ${i === 0 ? resumoHtml() : ''}
          <div class="ig-cartao ig-cartao-erro">
            <p class="ig-etiquetas"><span class="ig-tipo">${esc(TIPOS[x.tipo] ?? x.tipo)}</span>${x.alvo ? '<span class="ui-etiqueta ui-etiqueta--destaque">Alvo da semana</span>' : ''}${x.recorrente ? '<span class="ui-etiqueta ui-etiqueta--laranja">Repetido</span>' : ''}</p>
            <p class="ig-dito-riscado" lang="en"><del>${esc(x.dito)}</del></p>
            <p class="ig-certo" lang="en">${esc(x.certo)} <button type="button" class="ig-mini" data-r="ouvir" aria-label="Ouvir">${ic('alto_falante')}</button></p>
            ${x.explicacao ? `<button type="button" class="ig-link" data-r="porque" aria-expanded="false">Por quê?</button><p class="ig-explicacao" hidden>${esc(x.explicacao)}</p>` : ''}
          </div>
          <div class="ig-tentativa" aria-live="polite"></div>
          <div class="ig-gravador-lugar"></div>
        </div>
        <div class="ig-passo-rodape ig-passo-acoes"></div>`
        const tentativa = raiz.querySelector('.ig-tentativa')
        const acoes = raiz.querySelector('.ig-passo-acoes')
        const desenharAcoes = () => {
          acoes.innerHTML = feito ? `<button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-r="seguir">${i + 1 < erros.length ? 'Próximo' : 'Continuar'}</button>`
            : tentativas >= 2 ? '<button type="button" class="ui-botao ui-botao--cinza ui-botao--bloco" data-r="pular">Pular este</button>' : ''
        }
        const gravador = criarGravador(raiz.querySelector('.ig-gravador-lugar'), {
          rotulo: 'Toque e diga a frase certa',
          sessao,
          aoTexto: async (fala) => {
            const r = await api('POST', '/api/ingles/consertar', { certo: x.certo, fala, dito: x.dito, sessao })
            tentativas++
            if (r.acertou) {
              feito = true
              consertados++
              tentativa.innerHTML = `<div class="ig-veredito certo"><p class="ig-veredito-titulo">${ic('check')}Consertado!${r.xp ? ` +${r.xp} pontos` : ''}</p><p class="ig-ouvi">Entendi: «<span lang="en">${esc(fala)}</span>»</p></div>`
              gravador.desligar(true)
              raiz.querySelector('.ig-gravador-lugar').hidden = true
            } else {
              tentativa.innerHTML = `<div class="ig-veredito errado"><p class="ig-veredito-titulo">Quase. Tente de novo.</p><p class="ig-ouvi">Entendi: «<span lang="en">${esc(fala)}</span>»</p></div>`
            }
            desenharAcoes()
          },
        })
        fluxo.usar(gravador)
        desenharAcoes()
        raiz.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-r]')
          if (!b) return
          const acao = b.dataset.r
          if (acao === 'ouvir') { InglesVoz.calar(); InglesVoz.dizer(x.certo, { voz: ajustes().voz, velocidade: ajustes().velocidade }) }
          if (acao === 'porque') { const p = raiz.querySelector('.ig-explicacao'); p.hidden = !p.hidden; b.setAttribute('aria-expanded', String(!p.hidden)) }
          if (acao === 'seguir' || acao === 'pular') { InglesVoz.calar(); i++; proximo() }
        })
      }
      proximo()
    })
  }

  /** Fechamento: minutos, consertos, baralho, nível, sequência, marcos e o próximo passo. */
  function passoFechamento(fluxo, { titulo = 'Pronto por hoje', resultados = [], consertos = 0, baralho = null, botoes, extra = '' }) {
    const raiz = fluxo.novo()
    const ultimo = resultados.at(-1) ?? null
    const vozSeg = resultados.reduce((a, r) => a + (r.vozSeg ?? 0), 0)
    const consertados = resultados.reduce((a, r) => a + (r.consertados ?? 0), 0) + consertos
    const novos = resultados.reduce((a, r) => a + (r.novosNoBaralho ?? 0), 0)
    const xp = resultados.reduce((a, r) => a + (r.xp ?? 0), 0) + (baralho?.xp ?? 0)
    const meta = ultimo?.meta ?? baralho?.meta ?? null
    const seq = ultimo?.sequencia ?? baralho?.sequencia ?? null
    const marcos = [...(baralho?.marcos ?? []), ...resultados.flatMap((r) => r.marcos ?? [])]
    const cena = [...resultados].reverse().find((r) => r.tipo === 'cena')
    const m = cena ? missaoDe(cena.missao) : null
    const proxima = ultimo?.proxima ?? null
    // Papo livre não tem "passar": o selo de "ainda não" vale só para cena e história.
    const comNota = resultados.filter((r) => r.tipo !== 'livre')
    const naoPassou = comNota.length > 0 && comNota.every((r) => r.passou === false)
    const nivelTexto = !cena ? '' : cena.melhorNivel > cena.melhorAntes ? `Subiu para o nível ${cena.melhorNivel}`
      : cena.melhorNivel ? `Melhor nível: ${cena.melhorNivel}` : 'Ainda sem nível nesta cena'
    raiz.innerHTML = `<div class="ig-passo ig-fim">
      <div class="ig-fim-selo${naoPassou && !meta?.cumprida ? ' quase' : ''}">${ic(meta?.cumprida ? 'trofeu' : naoPassou ? 'alvo' : 'check')}</div>
      <h2 class="ig-passo-titulo">${esc(titulo)}</h2>
      ${meta?.cumprida ? '<p class="ig-fim-sub">Meta de hoje cumprida.</p>' : meta?.leve ? '<p class="ig-fim-sub">Dia leve garantido: a sequência continua.</p>' : ''}
      <div class="ig-numeros">
        <div><b>${minVoz(vozSeg)}</b><span>min da sua voz</span></div>
        <div><b>${num(consertados)}</b><span>${consertados === 1 ? 'erro consertado' : 'erros consertados'}</span></div>
        <div><b>${num(novos)}</b><span>${novos === 1 ? 'novo no baralho' : 'novos no baralho'}</span></div>
        ${baralho ? `<div><b>${num(baralho.certos)}/${num(baralho.total)}</b><span>no aquecimento</span></div>` : ''}
        <div><b>+${num(xp)}</b><span>pontos</span></div>
        ${seq ? `<div><b>${num(seq.dias)}</b><span>${seq.dias === 1 ? 'dia seguido' : 'dias seguidos'}</span></div>` : ''}
      </div>
      ${cena && m ? `<div class="ig-cartao ig-fim-nivel"><span>${esc(m.titulo)}</span>${pontos(cena.melhorNivel)}<span class="ig-nota">${nivelTexto}</span></div>` : ''}
      ${marcos.length ? `<ul class="ig-marcos">${marcos.map((x) => `<li>${ic(x.tipo === 'sequencia' ? 'fogo' : 'trofeu')}<span>${esc(x.texto)}</span></li>`).join('')}</ul>` : ''}
      ${extra}
      ${proxima ? `<p class="ig-proxima">Próximo passo: <b>${esc(proxima.titulo)}</b>, nível ${proxima.nivel}${proxima.semana ? ` · Semana ${proxima.semana}` : ''}</p>` : ''}
    </div>
    <div class="ig-passo-rodape ig-fim-botoes">${botoes}</div>`
    return raiz
  }

  // ---------- lição de hoje ----------

  async function abrirLicao(g) {
    const h = e.hoje
    const passadas = h.passadas ?? []
    if (!passadas.length) { montar(erroHtml('Não há cena aberta para a lição de hoje.')); return }
    const passos = [...(h.baralho.length ? ['Aquecimento'] : []), 'Preparo', 'Conversa', 'Revisão', 'Segunda passada', 'Fim']
    const fluxo = criarFluxo({
      total: passos.length,
      perguntaSair: { titulo: 'Sair da lição?', texto: 'O que você já fez fica salvo: baralho, minutos e passadas concluídas.' },
      aoSair: () => { location.hash = '#/ingles' },
    })
    const marcar = (nome, extra = '') => fluxo.passo(passos.indexOf(nome), `${passos.indexOf(nome) + 1} de ${passos.length}${extra}`)
    if (g !== e.geracao) return
    let baralho = null
    if (h.baralho.length) {
      marcar('Aquecimento')
      baralho = await revisarBaralho(fluxo, h.baralho, { olho: 'Aquecimento' })
      if (!fluxo.vivo) return
    }
    marcar('Preparo')
    const resultados = []
    let consertos = 0
    const d1 = await passoPreparo(fluxo, passadas[0], { olho: 'Preparo' })
    if (!fluxo.vivo) return
    if (d1) {
      marcar('Conversa')
      const r1 = await passoConversa(fluxo, d1)
      if (!fluxo.vivo) return
      resultados.push(r1)
      marcar('Revisão')
      consertos = await passoRevisao(fluxo, r1, { sessao: d1.sessao })
      if (!fluxo.vivo) return
    }
    // A segunda passada segue a regra de subir e descer (o que o servidor sugeriu depois da primeira).
    const segunda = resultados[0]?.proxima ?? passadas[1] ?? null
    if (segunda) {
      marcar('Segunda passada')
      const d2 = await passoPreparo(fluxo, segunda, { curto: true, olho: 'Segunda passada' })
      if (!fluxo.vivo) return
      if (d2) {
        resultados.push(await passoConversa(fluxo, d2))
        if (!fluxo.vivo) return
      }
    }
    fluxo.passo(passos.length, '')
    const r2 = resultados[1]
    const extra = r2?.tresErros?.length ? `<div class="ig-cartao ig-fim-erros"><p class="ig-rotulo">Da segunda passada, foram para o baralho</p>${r2.tresErros.map((x) => `<p class="ig-erro-linha"><del lang="en">${esc(x.dito)}</del> <span aria-hidden="true">→</span> <span lang="en">${esc(x.certo)}</span></p>`).join('')}</div>` : ''
    passoFechamento(fluxo, { titulo: 'Lição concluída', resultados, consertos, baralho, extra, botoes: '<a class="ui-botao ui-botao--grande ui-botao--bloco" href="#/ingles">Concluir</a><a class="ui-botao ui-botao--cinza ui-botao--bloco" href="#/ingles/trilha">Ver a trilha</a>' })
  }

  // ---------- começo do Inglês ----------

  function telaInicio() {
    const d = e.dados
    const h = e.hoje
    const r = d.resumo
    const meta = h.meta
    const seq = h.sequencia
    const [p1, p2] = h.passadas ?? []
    const semana = h.semana
    const pVoz = Math.min(1, meta.vozSeg / meta.metaVozSeg)
    const pLicao = Math.min(1, meta.sessaoSeg / meta.metaSessaoSeg)
    const p = Math.max(pVoz, pLicao)
    const raio = 30
    const volta = 2 * Math.PI * raio
    const pat = r.patente
    const pPat = pat.ate ? Math.min(1, (r.xp - pat.de) / (pat.ate - pat.de)) : 1
    const semVoz = !d.voz.pronta
    const historias = d.progresso.historias ?? []
    const prontas = historias.filter((x) => x.nivel >= 3).length
    const tela = montar(`<div class="pagina-conteudo ig-pagina">
      <div class="ig-cabeca"><h2>Inglês</h2><p class="sub">Semana ${semana.numero} · ${esc(TRILHAS[semana.trilha] ?? semana.trilha)} · ${esc(semana.titulo)}</p></div>
      ${semVoz ? '<div class="ui-faixa ui-faixa--alerta ig-faixa">A voz deste PC não está pronta. Dá para fazer tudo escrevendo; a voz do navegador lê as respostas.</div>' : ''}
      <section class="ig-hoje" aria-labelledby="ig-hoje-titulo">
        <div class="ig-hoje-topo"><span class="ig-olho">Lição de hoje · ~15 min</span>${meta.cumprida ? `<span class="ui-etiqueta ui-etiqueta--verde">${ic('check')}Meta cumprida</span>` : ''}</div>
        <h3 id="ig-hoje-titulo" class="ig-hoje-titulo">${esc(p1?.titulo ?? 'Sem cena aberta')}</h3>
        <ul class="ig-hoje-passos">
          <li>${ic('cartas')}<span>${h.baralho.length ? `Aquecimento: ${plural(h.baralho.length, 'frase do baralho', 'frases do baralho')}` : 'Sem revisão vencida hoje'}</span></li>
          ${p1 ? `<li>${ic('balao_idioma')}<span>${esc(p1.titulo)} · nível ${p1.nivel}, ${esc(nomeNivel(p1.nivel).toLowerCase())}</span></li>` : ''}
          ${p2 ? `<li>${ic('balao_idioma')}<span>${p2.missao === p1?.missao ? 'De novo' : esc(p2.titulo)} · nível ${p2.nivel}, ${esc(nomeNivel(p2.nivel).toLowerCase())}</span></li>` : ''}
        </ul>
        <a class="ui-botao ui-botao--grande ui-botao--bloco" href="#/ingles/licao" data-acao="comecar"${p1 ? '' : ' aria-disabled="true"'}>${meta.cumprida ? 'Fazer mais uma lição' : 'Começar'}</a>
      </section>
      <section class="ig-meta" aria-label="Meta de hoje">
        <div class="ig-anel" role="img" aria-label="Meta de hoje: ${Math.round(p * 100)}%">
          <svg viewBox="0 0 72 72" aria-hidden="true"><circle class="ig-anel-fundo" cx="36" cy="36" r="${raio}"/><circle class="ig-anel-cheio${meta.cumprida ? ' ok' : ''}" cx="36" cy="36" r="${raio}" stroke-dasharray="${volta.toFixed(1)}" stroke-dashoffset="${(volta * (1 - p)).toFixed(1)}"/></svg>
          <span class="ig-anel-texto">${meta.cumprida ? ic('check') : `${Math.round(p * 100)}%`}</span>
        </div>
        <div class="ig-meta-linhas">
          <p class="ig-meta-titulo">${meta.cumprida ? 'Meta de hoje cumprida' : meta.leve ? 'Dia leve garantido' : `Meta: ${meta.metaMin} min de lição ou ${num(meta.metaVozSeg / 60)} min falando`}</p>
          <div class="ig-meta-linha"><span>Sua voz</span><span class="ui-progresso"><span style="width:${Math.round(pVoz * 100)}%"></span></span><span class="ig-meta-num">${minVoz(meta.vozSeg)} de ${num(meta.metaVozSeg / 60)} min</span></div>
          <div class="ig-meta-linha"><span>Lição</span><span class="ui-progresso"><span style="width:${Math.round(pLicao * 100)}%"></span></span><span class="ig-meta-num">${minInteiro(meta.sessaoSeg)} de ${meta.metaMin} min</span></div>
        </div>
      </section>
      <div class="ig-fichas">
        <div class="ig-ficha"><span class="ig-ficha-icone ig-fogo">${ic('fogo')}</span><span><b>${plural(seq.dias, 'dia', 'dias')}</b><span>${seq.hojeConta ? 'hoje já conta' : 'em sequência'}</span></span></div>
        <div class="ig-ficha"><span class="ig-ficha-icone ig-gelo">${ic('gelo')}</span><span><b>${num(seq.congelamentosRestantes)} ${seq.congelamentosRestantes === 1 ? 'pausa' : 'pausas'}</b><span>livres nesta semana</span></span></div>
        <div class="ig-ficha"><span class="ig-ficha-icone ig-patente">${ic('estrela')}</span><span><b>${esc(pat.nome)}</b><span>${num(r.xp)} pontos</span><span class="ui-progresso ig-ficha-barra" aria-hidden="true"><span style="width:${Math.round(pPat * 100)}%"></span></span></span></div>
      </div>
      <section class="ui-secao">
        <ul class="ui-lista">
          ${celula({ href: '#/ingles/trilha', tile: TILE_DA_TRILHA[semana.trilha] ?? 'azul', icone: 'trilha', titulo: 'Trilha', sub: `Semana ${semana.numero} de 12 · ${plural(r.feitas, 'cena feita', 'cenas feitas')}` })}
          ${celula({ href: '#/ingles/baralho', tile: 'laranja', icone: 'cartas', titulo: 'Revisar baralho', sub: `${plural(r.baralho.total, 'frase', 'frases')} no baralho`, valor: r.baralho.vencidos ? `${num(r.baralho.vencidos)} ${r.baralho.vencidos === 1 ? 'vencida' : 'vencidas'}` : '', destaque: r.baralho.vencidos > 0 })}
          ${celula({ href: '#/ingles/livre', tile: 'verde', icone: 'grupo', titulo: 'Papo livre com o Sam', sub: d.progresso.memoria.total ? `O Sam lembra ${plural(d.progresso.memoria.total, 'coisa', 'coisas')} sobre você` : 'Conversa sem roteiro, 5 a 10 minutos' })}
          ${celula({ href: '#/ingles/historias', tile: 'indigo', icone: 'maleta', titulo: 'Histórias para entrevista', sub: historias.length ? `${plural(historias.length, 'história', 'histórias')} · ${plural(prontas, 'pronta', 'prontas')}` : 'Treine seus casos reais no formato STAR' })}
        </ul>
      </section>
      <section class="ui-secao">
        <ul class="ui-lista">
          ${celula({ href: '#/ingles/progresso', tile: 'azul', icone: 'grafico', titulo: 'Progresso', sub: 'Minutos de voz, ritmo e prontidão para entrevista' })}
          ${celula({ href: '#/ingles/prova', tile: h.provaDevida ? 'vermelho' : 'roxo', icone: 'relogio', titulo: 'Prova do mês', sub: 'Mede sua evolução, mês a mês', valor: h.provaDevida ? 'Fazer agora' : 'Em dia', destaque: h.provaDevida })}
          ${celula({ acao: 'ajustes', tile: 'cinza', icone: 'engrenagem', titulo: 'Ajustes', sub: 'Correção, velocidade, voz e meta diária' })}
        </ul>
      </section>
    </div>`)
    tela.querySelector('[data-acao="comecar"]')?.addEventListener('click', () => { InglesVoz.destravar() })
    tela.querySelector('[data-acao="ajustes"]')?.addEventListener('click', () => abrirAjustes({ aoFechar: () => { if (!e.fluxo && e.sub.length === 0) abrir([]) } }))
  }

  // ---------- trilha ----------

  function telaTrilha() {
    const d = e.dados
    const atual = d.resumo.semanaAtual
    const aq = d.trilha.aquecimento
    const aqFeitas = aq.missoes.filter((id) => nivelDe(id) > 0).length
    const tela = montar(`<div class="pagina-conteudo ig-pagina ig-trilha">
      <div class="ig-cabeca"><h2>Trilha</h2><p class="sub">12 semanas: entrevista, trabalho e morar fora, intercalados. Cada cena tem três níveis.</p></div>
      <details class="ig-aquecimento">
        <summary class="ig-aquecimento-cabeca"><span class="ui-tile ui-tile--cinza">${ic('sol')}</span><span class="ui-celula-texto"><span class="ui-celula-titulo">Aquecimento</span><span class="ui-celula-sub">Opcional · ${plural(aq.missoes.length, 'cena', 'cenas')} para soltar a língua · ${aqFeitas} ${aqFeitas === 1 ? 'feita' : 'feitas'}</span></span>${ic('baixo')}</summary>
        <ol class="ig-caminho">${aq.missoes.map((id) => noHtml(id, missaoDe(id)?.desafio)).join('')}</ol>
      </details>
      ${d.trilha.semanas.map((s) => semanaHtml(s, atual)).join('')}
    </div>`)
    tela.addEventListener('click', aoTocarNo)
    if (e.pendente?.no) {
      const id = e.pendente.no
      e.pendente = null
      if (missaoDe(id)) folhaDoNo(id)
    }
    // Leva a semana atual para perto do topo.
    requestAnimationFrame(() => {
      const el = tela.querySelector('.ig-semana.atual')
      if (el && atual > 1) vista().scrollTop += el.getBoundingClientRect().top - vista().getBoundingClientRect().top - 64
    })
  }
  function semanaHtml(s, atual) {
    const ids = [...s.missoes.filter((id) => id !== s.desafio), s.desafio]
    return `<section class="ig-semana${s.aberta ? '' : ' fechada'}${s.numero === atual ? ' atual' : ''}" aria-labelledby="ig-semana-${s.numero}">
      <header class="ig-semana-cabeca">
        <p class="ig-semana-linha"><span class="ig-semana-num">Semana ${s.numero}</span><span class="ui-etiqueta ig-trilha-${(s.trilha ?? '').replace(/\s/g, '-')}">${esc(TRILHAS[s.trilha] ?? s.trilha)}</span>
          ${s.fechada ? `<span class="ui-etiqueta ui-etiqueta--verde">${ic('check')}Fechada</span>` : s.numero === atual ? '<span class="ui-etiqueta ui-etiqueta--destaque">Você está aqui</span>' : !s.aberta ? `<span class="ig-fechada">${ic('cadeado')}Fechada</span>` : ''}</p>
        <h3 id="ig-semana-${s.numero}">${esc(s.titulo)}</h3>
      </header>
      <ol class="ig-caminho">${ids.map((id) => noHtml(id, id === s.desafio)).join('')}</ol>
    </section>`
  }
  function noHtml(id, desafio) {
    const m = missaoDe(id)
    if (!m) return ''
    const n = nivelDe(id)
    const ok = aberta(id)
    const quem = InglesConversa.quemE(m.papel).nome
    const icone = !ok ? 'cadeado' : desafio ? 'trofeu' : n >= 3 ? 'estrela' : n ? 'check' : 'balao_idioma'
    return `<li><button type="button" class="ig-no${ok ? '' : ' fechado'}${desafio ? ' desafio' : ''}${n ? ' feito' : ''}" data-no="${id}"${ok ? '' : ' aria-disabled="true"'}>
      <span class="ig-no-bola">${ic(icone)}</span>
      <span class="ig-no-texto"><span class="ig-no-titulo">${esc(m.titulo)}</span><span class="ig-no-sub">${desafio ? 'Desafio · ' : ''}${esc(m.nivel)} · com ${esc(quem)}</span></span>
      ${pontos(n)}
    </button></li>`
  }
  function aoTocarNo(ev) {
    const b = ev.target.closest('[data-no]')
    if (!b) return
    const id = b.dataset.no
    if (!aberta(id)) {
      const s = semanaDe(id)
      return aviso(s && !s.aberta ? `Passe no desafio da semana ${s.numero - 1} no nível 2 para abrir esta semana.` : 'Passe na cena anterior para abrir esta.')
    }
    folhaDoNo(id)
  }
  function descricaoDoNivel(n) {
    const c = e.dados.niveis[n]
    if (!c) return ''
    const partes = [
      c.velocidade < 1 ? 'voz mais devagar' : c.velocidade > 1 ? 'voz um pouco mais rápida' : 'voz no ritmo normal',
      c.dicas ? plural(c.dicas, 'dica', 'dicas') : 'sem dicas',
      c.expressoes ? 'expressões na tela' : 'sem expressões na tela',
      c.cartao ? 'correção durante a conversa' : 'correção só no fim',
    ]
    return `${partes.join(', ').replace(/^./, (x) => x.toUpperCase())}. Passa com ${c.minimoTarefas} de 3 tarefas.`
  }
  function folhaDoNo(id) {
    const m = missaoDe(id)
    const niveis = niveisDe(id)
    const feito = nivelDe(id)
    const s = semanaDe(id)
    let escolhido = niveis.includes(Math.min(3, feito + 1)) ? Math.min(3, feito + 1) : niveis.at(-1) ?? 1
    const quem = InglesConversa.quemE(m.papel).nome
    const corpo = document.createElement('div')
    corpo.className = 'ig-folha'
    const desenhar = () => {
      corpo.innerHTML = `<p class="ig-olho">${s ? `Semana ${s.numero} · ${esc(TRILHAS[s.trilha] ?? s.trilha)}` : 'Aquecimento'} · ${esc(m.nivel)}${m.desafio ? ' · Desafio' : ''}</p>
        <p class="ig-com"><span class="ig-avatar" aria-hidden="true">${esc(quem.charAt(0))}</span><span>Conversa com <b>${esc(quem)}</b>${feito ? ` · melhor nível ${feito}` : ''}</span>${pontos(feito, { rotulo: true })}</p>
        <div class="ig-cartao ig-cartao-plano">
          <p class="ig-rotulo">Tarefas</p>
          <ol class="ig-lista-tarefas">${m.objetivos.map((t) => `<li><span class="ig-marca">${ic('check')}</span><span>${esc(t)}</span></li>`).join('')}</ol>
        </div>
        <p class="ui-rotulo">Nível</p>
        <div class="ui-segmentos ig-segmentos" role="group" aria-label="Nível">${[1, 2, 3].map((n) => `<button type="button" class="ui-segmento" data-nivel="${n}" aria-pressed="${n === escolhido}"${niveis.includes(n) ? '' : ' disabled'}>${n <= feito ? ic('check') : niveis.includes(n) ? '' : ic('cadeado')}${n}. ${esc(nomeNivel(n))}</button>`).join('')}</div>
        <p class="ig-nota ig-nivel-desc">${esc(descricaoDoNivel(escolhido))}</p>
        ${niveis.length < 3 ? `<p class="ig-nota">O nível ${niveis.length + 1} abre quando você passar no ${niveis.length}.</p>` : ''}
        <button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="praticar">Praticar no nível ${escolhido}</button>`
    }
    desenhar()
    const f = UI.folha({ titulo: m.titulo, corpo })
    corpo.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-nivel], [data-acao]')
      if (!b || b.disabled) return
      if (b.dataset.nivel) { escolhido = Number(b.dataset.nivel); return desenhar() }
      if (b.dataset.acao === 'praticar') {
        InglesVoz.destravar()
        f.fechar()
        praticar(id, escolhido)
      }
    })
  }

  /** Uma cena avulsa: preparo, conversa, revisão e fim. */
  async function praticar(missao, nivel) {
    const passos = ['Preparo', 'Conversa', 'Revisão', 'Fim']
    const fluxo = criarFluxo({ total: passos.length, perguntaSair: { titulo: 'Sair da cena?', texto: 'Se a conversa já começou, ela não conta como passada.' } })
    fluxo.passo(0, '1 de 4')
    const d = await passoPreparo(fluxo, { missao, nivel })
    if (!fluxo.vivo) return
    if (!d) return voltarDoFluxo()
    fluxo.passo(1, '2 de 4')
    const r = await passoConversa(fluxo, d)
    if (!fluxo.vivo) return
    fluxo.passo(2, '3 de 4')
    const consertos = await passoRevisao(fluxo, r, { sessao: d.sessao })
    if (!fluxo.vivo) return
    fluxo.passo(4, '')
    const raiz = passoFechamento(fluxo, {
      titulo: r.passou ? 'Cena feita' : 'Boa tentativa', resultados: [r], consertos,
      botoes: `${r.proxima ? '<button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="proxima">Fazer o próximo passo</button>' : ''}<button type="button" class="ui-botao ui-botao--cinza ui-botao--bloco" data-acao="trilha">Voltar à trilha</button>`,
    })
    raiz.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-acao]')
      if (!b) return
      if (b.dataset.acao === 'trilha') voltarDoFluxo()
      if (b.dataset.acao === 'proxima') { InglesVoz.destravar(); praticar(r.proxima.missao, r.proxima.nivel) }
    })
  }

  // ---------- baralho ----------

  async function telaBaralho(g) {
    const b = await api('GET', '/api/ingles/baralho')
    if (g !== e.geracao) return
    const max = Math.max(1, ...b.porCaixa)
    const NOMES = ['Hoje', '1 dia', '2 dias', '4 dias', '8 dias', '16 dias', '32 dias']
    const tela = montar(`<div class="pagina-conteudo ig-pagina">
      <div class="ig-cabeca"><h2>Baralho</h2><p class="sub">Os erros que você já cometeu voltam no dia certo para você dizer a forma certa.</p></div>
      <section class="ig-hoje ig-baralho-topo">
        <div class="ig-hoje-topo"><span class="ig-olho">Para hoje</span></div>
        <p class="ig-grande">${num(b.totalVencidos)} <span>${b.totalVencidos === 1 ? 'frase vencida' : 'frases vencidas'}</span></p>
        <p class="ig-nota">${b.total ? `${plural(b.total, 'frase', 'frases')} no baralho. Cada acerto leva a frase para a próxima caixa; cada erro a traz de volta amanhã.` : 'O baralho enche sozinho: os três erros principais de cada conversa entram nele.'}</p>
        <button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="revisar"${b.vencidos.length ? '' : ' disabled'}>${b.vencidos.length ? 'Revisar agora' : 'Nada vencido hoje'}</button>
        ${b.vencidos.length ? '<p class="ig-nota ig-centro">Cinco respostas já garantem o dia leve.</p>' : ''}
      </section>
      <section class="ui-secao">
        <h3 class="ui-secao-titulo">Caixas</h3>
        <div class="ig-caixas" role="list">${b.porCaixa.map((n, i) => `<div class="ig-caixa" role="listitem" aria-label="Caixa ${i}: ${n} ${n === 1 ? 'frase' : 'frases'}, volta em ${NOMES[i]}"><span class="ig-caixa-num">${num(n)}</span><span class="ig-caixa-barra"><span style="height:${Math.round((n / max) * 100)}%"></span></span><span class="ig-caixa-nome">${NOMES[i]}</span></div>`).join('')}</div>
        <p class="ui-secao-rodape">Da esquerda para a direita, quanto tempo cada caixa espera até a próxima revisão.</p>
      </section>
    </div>`)
    tela.querySelector('[data-acao="revisar"]')?.addEventListener('click', async () => {
      await InglesVoz.destravar()
      const itens = b.vencidos.slice(0, 20)
      const fluxo = criarFluxo({ total: itens.length, perguntaSair: null })
      const r = await revisarBaralho(fluxo, itens, { olho: 'Baralho', passo: (i) => fluxo.passo(i, `${i + 1} de ${itens.length}`) })
      if (!fluxo.vivo) return
      fluxo.passo(itens.length, '')
      const raiz = fluxo.novo()
      raiz.innerHTML = `<div class="ig-passo ig-fim">
        <div class="ig-fim-selo">${ic('cartas')}</div>
        <h2 class="ig-passo-titulo">${r.certos === r.total ? 'Tudo certo!' : 'Revisão feita'}</h2>
        <div class="ig-numeros"><div><b>${num(r.certos)}/${num(r.total)}</b><span>certas</span></div><div><b>+${num(r.xp)}</b><span>pontos</span></div>${r.sequencia ? `<div><b>${num(r.sequencia.dias)}</b><span>${r.sequencia.dias === 1 ? 'dia seguido' : 'dias seguidos'}</span></div>` : ''}</div>
        ${r.meta?.cumprida ? '<p class="ig-fim-sub">Meta de hoje cumprida.</p>' : r.meta?.leve ? '<p class="ig-fim-sub">Dia leve garantido: a sequência continua.</p>' : ''}
        ${r.marcos.length ? `<ul class="ig-marcos">${r.marcos.map((x) => `<li>${ic('fogo')}<span>${esc(x.texto)}</span></li>`).join('')}</ul>` : ''}
      </div>
      <div class="ig-passo-rodape ig-fim-botoes"><button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="voltar">Concluir</button></div>`
      raiz.querySelector('[data-acao="voltar"]').addEventListener('click', voltarDoFluxo)
    })
  }

  // ---------- papo livre com o Sam ----------

  async function telaLivre(g) {
    const mem = await api('GET', '/api/ingles/memoria')
    if (g !== e.geracao) return
    const tela = montar()
    const desenhar = (fatos) => {
      tela.innerHTML = `<div class="pagina-conteudo ig-pagina">
        <div class="ig-cabeca"><h2>Papo livre</h2><p class="sub">Conversa sem roteiro, de 5 a 10 minutos.</p></div>
        <section class="ig-hoje ig-sam">
          <div class="ig-com ig-com-grande"><span class="ig-avatar ig-avatar-grande" aria-hidden="true">S</span><span><b>Sam</b><br><span class="ig-nota">Amigo que trabalha com tecnologia em Toronto. Curioso, conversa de igual para igual e lembra do que você conta.</span></span></div>
          <p class="ig-nota">Sem tarefas e sem correção durante a conversa. Os erros aparecem no fim e vão para o baralho.</p>
          <button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="conversar">Conversar com o Sam</button>
        </section>
        <section class="ui-secao">
          <h3 class="ui-secao-titulo">O que o Sam lembra de você</h3>
          <ul class="ui-lista">${fatos.length ? fatos.map((f, i) => `<li><div class="ui-celula ig-fato"><span class="ui-celula-texto"><span lang="en">${esc(f)}</span></span><button type="button" class="ui-botao-icone ig-apagar" data-apagar="${i}" aria-label="Apagar esta lembrança">${ic('lixeira')}</button></div></li>`).join('')
            : '<li><div class="ui-celula"><span class="ui-celula-texto"><span class="ui-celula-sub">Nada ainda. No fim de cada conversa, o Sam guarda até 5 coisas que você contou.</span></span></div></li>'}</ul>
          <p class="ui-secao-rodape">Fica só neste PC. Até 40 lembranças; as mais antigas saem primeiro.</p>
        </section>
      </div>`
    }
    desenhar(mem.fatos)
    tela.addEventListener('click', async (ev) => {
      const apagar = ev.target.closest('[data-apagar]')
      if (apagar) {
        const i = Number(apagar.dataset.apagar)
        const ok = await confirmar({ titulo: 'Apagar lembrança?', texto: 'O Sam deixa de saber isto sobre você. Não dá para desfazer.', sim: 'Apagar', perigo: true })
        if (!ok) return
        try { const r = await api('DELETE', `/api/ingles/memoria/${i}`); desenhar(r.fatos) } catch (err) { aviso(err.message) }
        return
      }
      if (ev.target.closest('[data-acao="conversar"]')) conversarComSam()
    })
  }
  async function conversarComSam() {
    await InglesVoz.destravar()
    const fluxo = criarFluxo({ total: 3, perguntaSair: { titulo: 'Sair da conversa?', texto: 'A conversa não é salva e o Sam não guarda nada desta vez.' } })
    fluxo.passo(0, '')
    let d
    try { d = await api('POST', '/api/ingles/iniciar', { tipo: 'livre' }) } catch (err) { aviso(err.message); return voltarDoFluxo() }
    if (!fluxo.vivo) { fetch('/api/ingles/sair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessao: d.sessao }), keepalive: true }).catch(() => null); return }
    d.porToque = true // veio do toque em "Conversar com o Sam": o áudio já está liberado
    const r = await passoConversa(fluxo, d)
    if (!fluxo.vivo) return
    fluxo.passo(1, '')
    const consertos = await passoRevisao(fluxo, r, { sessao: d.sessao, olho: 'Para revisar' })
    if (!fluxo.vivo) return
    fluxo.passo(3, '')
    const extra = r.fatosNovos?.length ? `<div class="ig-cartao"><p class="ig-rotulo">O Sam guardou</p><ul class="ig-fatos-novos">${r.fatosNovos.map((f) => `<li lang="en">${esc(f)}</li>`).join('')}</ul></div>` : r.aviso ? `<p class="ig-nota">${esc(r.aviso)}</p>` : ''
    const raiz = passoFechamento(fluxo, { titulo: 'Bom papo!', resultados: [r], consertos, extra, botoes: '<button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="voltar">Concluir</button>' })
    raiz.querySelector('[data-acao="voltar"]').addEventListener('click', voltarDoFluxo)
  }

  // ---------- histórias para entrevista ----------

  async function telaHistorias(g) {
    const h = await api('GET', '/api/ingles/historias')
    if (g !== e.geracao) return
    const tela = montar()
    const desenhar = () => {
      tela.innerHTML = `<div class="pagina-conteudo ig-pagina">
        <div class="ig-cabeca ig-cabeca-acao"><div><h2>Histórias</h2><p class="sub">Seus casos reais, contados no formato STAR: situação, tarefa, ação e resultado.</p></div>
          <button type="button" class="ui-botao-icone ui-botao-icone--cheio" data-acao="nova" aria-label="Nova história"${h.historias.length >= h.limite ? ' disabled' : ''}>${ic('mais_simples')}</button></div>
        ${h.historias.length ? `<section class="ui-secao">
          <h3 class="ui-secao-titulo">${plural(h.historias.length, 'história', 'histórias')} · ${plural(h.prontas, 'pronta', 'prontas')}</h3>
          <ul class="ui-lista">${h.historias.map((x) => `<li><button type="button" class="ui-celula ig-historia" data-historia="${esc(x.id)}">
            <span class="ui-celula-texto"><span class="ui-celula-titulo">${esc(x.titulo)}</span><span class="ui-celula-sub">${x.nivel >= 3 ? 'Pronta para entrevista' : x.vezes ? `Rodada ${Math.min(3, x.nivel + 1)} é a próxima` : 'Ainda não treinada'}${x.vezes ? ` · ${plural(x.vezes, 'treino', 'treinos')}` : ''}</span></span>
            ${x.nivel >= 3 ? `<span class="ui-etiqueta ui-etiqueta--verde">${ic('check')}Pronta</span>` : pontos(x.nivel)}${seta()}</button></li>`).join('')}</ul>
          <p class="ui-secao-rodape">Três rodadas, cada vez com menos tempo e um entrevistador mais exigente. A história fica pronta na terceira.</p>
        </section>` : `<div class="ui-vazio">${ic('maleta')}<p class="ui-vazio-titulo">Nenhuma história ainda</p><p>Cadastre de 8 a 12 casos dos seus projetos: um conflito, um prazo apertado, um erro em produção, algo que você liderou.</p><button type="button" class="ui-botao" data-acao="nova">Cadastrar a primeira</button></div>`}
      </div>`
    }
    desenhar()
    tela.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-acao="nova"]')) return editarHistoria(null, (lista) => { h.historias = lista; h.prontas = lista.filter((x) => x.nivel >= 3).length; desenhar() })
      const b = ev.target.closest('[data-historia]')
      if (b) folhaDaHistoria(h, h.historias.find((x) => x.id === b.dataset.historia), desenhar)
    })
  }
  function editarHistoria(historia, aoSalvar) {
    const corpo = document.createElement('form')
    corpo.className = 'ig-folha ig-folha-form'
    corpo.innerHTML = `<label class="ui-rotulo" for="ig-h-titulo">Título</label>
      <input id="ig-h-titulo" class="ui-campo" name="titulo" maxlength="120" required autocomplete="off" placeholder="Ex.: migração do pagamento que caiu em produção" value="${esc(historia?.titulo ?? '')}">
      <label class="ui-rotulo" for="ig-h-notas">Notas (português ou inglês)</label>
      <textarea id="ig-h-notas" class="ui-campo" name="notas" rows="7" maxlength="2000" placeholder="Situação: …&#10;Tarefa: …&#10;Ação: o que você fez…&#10;Resultado: números, se tiver…">${esc(historia?.notas ?? '')}</textarea>
      <p class="ig-nota">As notas aparecem antes de cada treino, para você lembrar dos pontos. O entrevistador não as vê.</p>`
    const salvar = async () => {
      const titulo = corpo.titulo.value.trim()
      const notas = corpo.notas.value.trim()
      if (!titulo) { corpo.titulo.focus(); aviso('Dê um título à história.'); return false }
      try {
        if (historia) {
          const r = await api('PUT', `/api/ingles/historias/${historia.id}`, { titulo, notas })
          Object.assign(historia, r.historia)
          aoSalvar?.(null)
        } else {
          const r = await api('POST', '/api/ingles/historias', { titulo, notas })
          aoSalvar?.(r.historias)
        }
        return true
      } catch (err) { aviso(err.message); return false }
    }
    corpo.addEventListener('submit', (ev) => { ev.preventDefault() })
    UI.folha({ titulo: historia ? 'Editar história' : 'Nova história', corpo, acao: { rotulo: 'Salvar', aoTocar: salvar } })
    setTimeout(() => corpo.titulo.focus(), 80)
  }
  function folhaDaHistoria(h, x, redesenhar) {
    if (!x) return
    const corpo = document.createElement('div')
    corpo.className = 'ig-folha'
    const proxima = Math.min(3, x.nivel + 1)
    const nomeDe = (papel) => InglesConversa.quemE(papel).nome
    corpo.innerHTML = `${x.notas ? `<div class="ig-cartao ig-notas"><p class="ig-rotulo">Suas notas</p><p class="ig-notas-texto">${esc(x.notas)}</p></div>` : '<p class="ig-nota">Sem notas. Vale anotar situação, tarefa, ação e resultado antes de treinar.</p>'}
      <p class="ui-rotulo">Treinar</p>
      <ul class="ui-lista ig-rodadas">${[1, 2, 3].map((n) => `<li><button type="button" class="ui-celula ui-com-tile" data-rodada="${n}">
        <span class="ui-tile ui-tile--${n <= x.nivel ? 'verde' : n === proxima ? 'indigo' : 'cinza'}">${n <= x.nivel ? ic('check') : `<b>${n}</b>`}</span>
        <span class="ui-celula-texto"><span class="ui-celula-titulo">Rodada ${n} · ${esc(nomeDe(h.entrevistadores[n - 1] ?? ''))}</span><span class="ui-celula-sub">${relogio(h.rodadas[n])} para contar${n === 1 ? ' · gentil' : n === 2 ? ' · pede detalhes' : ' · exigente'}</span></span>
        ${n === proxima && x.nivel < 3 ? '<span class="ui-etiqueta ui-etiqueta--destaque">Próxima</span>' : ''}${seta()}</button></li>`).join('')}</ul>
      <div class="ig-folha-acoes"><button type="button" class="ui-botao ui-botao--cinza" data-acao="editar">${ic('lapis')}Editar</button><button type="button" class="ui-botao ui-botao--perigo-suave" data-acao="apagar">${ic('lixeira')}Apagar</button></div>`
    const f = UI.folha({ titulo: x.titulo, corpo })
    corpo.addEventListener('click', async (ev) => {
      const r = ev.target.closest('[data-rodada]')
      if (r) { InglesVoz.destravar(); f.fechar(); return treinarHistoria(h, x, Number(r.dataset.rodada)) }
      const b = ev.target.closest('[data-acao]')
      if (!b) return
      if (b.dataset.acao === 'editar') { f.fechar(); editarHistoria(x, () => redesenhar()) }
      if (b.dataset.acao === 'apagar') {
        f.fechar()
        if (!(await confirmar({ titulo: 'Apagar história?', texto: `"${x.titulo}" sai do banco, com o nível e as notas. Não dá para desfazer.`, sim: 'Apagar', perigo: true }))) return
        try {
          const res = await api('DELETE', `/api/ingles/historias/${x.id}`)
          h.historias = res.historias
          h.prontas = res.historias.filter((y) => y.nivel >= 3).length
          redesenhar()
        } catch (err) { aviso(err.message) }
      }
    })
  }

  /**
   * Monólogo com tempo: transcreve cada trecho entre pausas (na ordem) e entrega o texto inteiro quando ele toca
   * "Terminei" ou o tempo acaba. Sem microfone, escreve. começarJa: já começa a ouvir (depois da pergunta).
   */
  function criarMonologo(el, { segundos, sessao = null, aoTerminar, comecarJa = false, dica = '' }) {
    const podeFalar = InglesVoz.podeGravar()
    const m = { estado: 'antes', partes: [], trechos: [], vozSeg: 0, fila: Promise.resolve(), pendentes: 0, ouvinte: null, fim: 0, restante: segundos, relogio: null, vivo: true, escrevendo: !podeFalar || e.semMicrofone, falando: false, rascunho: '' }
    const raio = 44
    const volta = 2 * Math.PI * raio
    const ouvindo = () => m.estado === 'falando' && !m.escrevendo
    function legenda() {
      if (m.estado === 'antes') return m.escrevendo ? 'Toque em Começar e escreva. O tempo começa no toque.' : dica || 'Toque em Começar e fale. O tempo começa no toque.'
      if (m.estado === 'falando') return m.escrevendo ? 'Escreva sua resposta. O tempo está correndo.' : m.falando ? 'Ouvindo…' : 'Pode falar. Pausas são normais.'
      if (m.estado === 'pausado') return 'Pausado.'
      return 'Juntando o que você disse…'
    }
    function desenhar() {
      if (!m.vivo) return
      const p = Math.max(0, m.restante / segundos)
      el.innerHTML = `<div class="ig-mono" data-estado="${m.estado}">
        <div class="ig-cronometro${m.restante <= 15 && m.estado === 'falando' ? ' acabando' : ''}" role="timer" aria-label="Tempo restante">
          <svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ig-anel-fundo" cx="50" cy="50" r="${raio}"/><circle class="ig-anel-cheio" cx="50" cy="50" r="${raio}" stroke-dasharray="${volta.toFixed(1)}" stroke-dashoffset="${(volta * (1 - p)).toFixed(1)}"/></svg>
          <span class="ig-cronometro-tempo">${relogio(Math.ceil(m.restante))}</span>
          ${ouvindo() ? `<span class="ig-cronometro-mic${m.falando ? ' ativo' : ''}">${ic('microfone')}</span>` : ''}
        </div>
        <p class="ig-mono-estado" role="status">${esc(legenda())}</p>
        ${m.partes.length ? `<div class="ig-mono-texto" lang="en">${m.partes.map((t) => esc(t)).join(' ')}${m.pendentes ? ' <span class="ig-digitando" aria-hidden="true"><i></i><i></i><i></i></span>' : ''}</div>` : m.pendentes ? '<div class="ig-mono-texto"><span class="ig-digitando" aria-label="transcrevendo"><i></i><i></i><i></i></span></div>' : ''}
        ${m.escrevendo && m.estado !== 'antes' && m.estado !== 'juntando' ? `<form class="ig-mono-escrever"><textarea class="ui-campo" name="texto" rows="5" lang="en" placeholder="${m.partes.length ? 'Continue por escrito, em inglês' : 'Escreva sua resposta em inglês'}" aria-label="Escreva sua resposta em inglês">${esc(m.rascunho)}</textarea><button type="submit" class="ui-botao ui-botao--grande ui-botao--bloco">Enviar resposta</button></form>` : ''}
        <div class="ig-mono-acoes">
          ${m.estado === 'antes' ? '<button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-m="comecar">Começar</button>' : ''}
          ${ouvindo() ? '<button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-m="terminei">Terminei</button>' : ''}
          ${podeFalar && !m.escrevendo && m.estado !== 'juntando' ? '<button type="button" class="ig-link" data-m="escrever">Prefiro escrever</button>' : ''}
        </div>
      </div>`
    }
    function ouvir() {
      m.ouvinte = InglesVoz.escutarTrechos({
        aoNivel: (db) => el.querySelector('.ig-cronometro-mic')?.style.setProperty('--nivel', InglesVoz.nivel(db).toFixed(2)),
        aoFalando: (sim) => { m.falando = sim; el.querySelector('.ig-cronometro-mic')?.classList.toggle('ativo', sim); const s = el.querySelector('.ig-mono-estado'); if (s && ouvindo()) s.textContent = legenda() },
        aoTrecho: (amostras) => {
          m.pendentes++
          desenhar()
          m.fila = m.fila.then(() => InglesVoz.transcrever(amostras, { sessao }).then((j) => {
            m.partes.push(j.texto)
            m.trechos.push(Math.min(2000, j.texto.trim().split(/\s+/).filter(Boolean).length))
            m.vozSeg += j.vozSeg ?? amostras.length / Escuta.TAXA
          }).catch(() => null)).finally(() => { m.pendentes--; desenhar() })
        },
      })
      // Sem microfone, o tempo continua (no servidor ele já corre) e a resposta vai por escrito.
      m.ouvinte.pronto.catch((err) => { m.ouvinte = null; m.escrevendo = true; e.semMicrofone = true; aviso(InglesVoz.erroDoMicrofone(err)); desenhar() })
    }
    async function comecar() {
      if (m.estado !== 'antes' && m.estado !== 'pausado') return
      await InglesVoz.destravar()
      InglesVoz.calar()
      m.estado = 'falando'
      m.fim = Date.now() + m.restante * 1000
      if (!m.escrevendo) ouvir()
      clearInterval(m.relogio)
      m.relogio = setInterval(() => {
        m.restante = Math.max(0, (m.fim - Date.now()) / 1000)
        const t = el.querySelector('.ig-cronometro-tempo')
        if (t) t.textContent = relogio(Math.ceil(m.restante))
        el.querySelector('.ig-cronometro .ig-anel-cheio')?.setAttribute('stroke-dashoffset', (volta * (1 - m.restante / segundos)).toFixed(1))
        el.querySelector('.ig-cronometro')?.classList.toggle('acabando', m.restante <= 15)
        if (m.restante <= 0) terminar()
      }, 250)
      desenhar()
      if (m.escrevendo) el.querySelector('textarea')?.focus()
    }
    /** Junta o que foi transcrito (esperando os trechos na fila) com o que foi escrito. */
    async function terminar() {
      if (!m.vivo || m.estado === 'juntando') return
      clearInterval(m.relogio)
      m.ouvinte?.parar()
      m.ouvinte = null
      const escrito = m.rascunho.trim()
      m.estado = 'juntando'
      desenhar()
      await m.fila
      if (!m.vivo) return
      m.vivo = false
      aoTerminar({ texto: [...m.partes, escrito].filter(Boolean).join(' ').trim(), vozSeg: m.vozSeg, trechos: m.trechos })
    }
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-m]')
      if (!b) return
      if (b.dataset.m === 'comecar') comecar()
      if (b.dataset.m === 'terminei') terminar()
      if (b.dataset.m === 'escrever') {
        // O trecho que estava sendo dito vai para a fila; o resto é escrito.
        m.escrevendo = true
        m.ouvinte?.parar()
        m.ouvinte = null
        desenhar()
        el.querySelector('textarea')?.focus()
      }
    })
    el.addEventListener('input', (ev) => { if (ev.target.name === 'texto') m.rascunho = ev.target.value })
    el.addEventListener('submit', (ev) => {
      ev.preventDefault()
      if (!m.rascunho.trim() && !m.partes.length) return
      terminar()
    })
    desenhar()
    if (comecarJa) comecar()
    return {
      pausar() {
        if (m.estado !== 'falando') return false
        clearInterval(m.relogio)
        m.ouvinte?.parar()
        m.ouvinte = null
        m.estado = 'pausado'
        desenhar()
        return true
      },
      retomar() { if (m.estado === 'pausado') comecar() },
      destruir() { m.vivo = false; clearInterval(m.relogio); m.ouvinte?.parar(); InglesVoz.fechar() },
    }
  }

  async function treinarHistoria(h, x, rodada) {
    const fluxo = criarFluxo({ total: 4, perguntaSair: { titulo: 'Sair do treino?', texto: 'Esta rodada não conta.' } })
    fluxo.passo(0, `Rodada ${rodada}`)
    const entrevistador = InglesConversa.quemE(h.entrevistadores[rodada - 1] ?? '')
    const raiz = fluxo.novo()
    raiz.innerHTML = `<div class="ig-passo">
      <p class="ig-olho">Rodada ${rodada} · ${relogio(h.rodadas[rodada])} para contar</p>
      <h2 class="ig-passo-titulo">${esc(x.titulo)}</h2>
      <div class="ig-com"><span class="ig-avatar" aria-hidden="true">${esc(entrevistador.nome.charAt(0))}</span><span>Entrevista com <b>${esc(entrevistador.nome)}</b><br><span class="ig-com-nivel">${rodada === 1 ? 'Gentil, faz uma pergunta simples depois' : rodada === 2 ? 'Pede detalhes: o que você fez e o resultado' : 'Exigente: questiona escolhas e impacto'}</span></span></div>
      ${x.notas ? `<details class="ig-cartao ig-notas" open><summary><span class="ig-rotulo">Suas notas</span>${ic('baixo')}</summary><p class="ig-notas-texto">${esc(x.notas)}</p></details>` : ''}
      <p class="ig-nota">${esc(entrevistador.nome)} faz uma pergunta de entrevista. Responda contando esta história. O tempo começa depois da pergunta; toque em Terminei quando acabar.</p>
    </div>
    <div class="ig-passo-rodape"><button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="comecar">Começar</button></div>`
    await new Promise((resolve) => raiz.querySelector('[data-acao="comecar"]').addEventListener('click', resolve, { once: true }))
    if (!fluxo.vivo) return
    await InglesVoz.destravar()
    let d
    try { d = await api('POST', '/api/ingles/iniciar', { tipo: 'historia', historia: x.id, rodada }) } catch (err) { aviso(err.message); return voltarDoFluxo() }
    if (!fluxo.vivo) return
    fluxo.passo(1, `Rodada ${rodada}`)
    const sair = () => fetch('/api/ingles/sair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessao: d.sessao }), keepalive: true }).catch(() => null)
    const r2 = fluxo.novo()
    r2.innerHTML = `<div class="ig-passo ig-passo-mono">
      <div class="ig-pergunta"><span class="ig-avatar" aria-hidden="true">${esc(entrevistador.nome.charAt(0))}</span><div class="ig-bolha" lang="en">${esc(d.pergunta)}</div><button type="button" class="ig-mini" data-acao="ouvir" aria-label="Ouvir a pergunta">${ic('alto_falante')}</button></div>
      <div class="ig-mono-lugar"></div>
    </div>`
    r2.querySelector('[data-acao="ouvir"]').addEventListener('click', () => { InglesVoz.calar(); InglesVoz.dizer(d.pergunta, { sessao: d.sessao }) })
    const texto = await new Promise((resolve) => {
      let mono = null
      let entregue = false
      const lugar = r2.querySelector('.ig-mono-lugar')
      // Saiu no meio do monólogo: a passada acaba no servidor. Depois de entregue, ela segue na conversa.
      fluxo.usar({ pausar: () => mono?.pausar() ?? false, retomar: () => mono?.retomar(), destruir: () => { mono?.destruir(); if (!entregue) sair() } })
      InglesVoz.dizer(d.pergunta, { sessao: d.sessao }).then(() => {
        if (!fluxo.vivo) return
        mono = criarMonologo(lugar, { segundos: d.tempoLimiteSeg, sessao: d.sessao, comecarJa: true, aoTerminar: (t) => { entregue = Boolean(t.texto); resolve(t) } })
      })
    })
    if (!fluxo.vivo) return
    if (!texto.texto) {
      aviso('Não chegou nada para mandar. Tente de novo.')
      sair()
      return voltarDoFluxo()
    }
    fluxo.passo(2, `Rodada ${rodada}`)
    const r = await passoConversa(fluxo, d, { mensagens: [{ papel: 'assistant', texto: d.pergunta }], primeiraFala: texto.texto })
    if (!fluxo.vivo) return
    fluxo.passo(3, `Rodada ${rodada}`)
    const consertos = await passoRevisao(fluxo, r, { sessao: d.sessao, olho: 'Para revisar' })
    if (!fluxo.vivo) return
    fluxo.passo(4, '')
    if (r.tipo === 'historia') x.nivel = r.melhorNivel ?? x.nivel
    const tempo = r.segundosAteContar != null ? `<p class="ig-nota ig-centro">Você contou a história em ${relogio(r.segundosAteContar)}, de ${relogio(r.tempoLimiteSeg)}.</p>` : ''
    const fim = passoFechamento(fluxo, {
      titulo: r.passou ? `Rodada ${rodada} feita` : 'Rodada registrada', resultados: [r], consertos, extra: tempo,
      botoes: `${r.passou && rodada < 3 ? `<button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="seguinte">Fazer a rodada ${rodada + 1}</button>` : ''}${!r.passou ? '<button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="repetir">Tentar de novo</button>' : ''}<button type="button" class="ui-botao ui-botao--cinza ui-botao--bloco" data-acao="voltar">Voltar às histórias</button>`,
    })
    fim.addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-acao]')
      if (!b) return
      if (b.dataset.acao === 'voltar') voltarDoFluxo()
      if (b.dataset.acao === 'seguinte') treinarHistoria(h, x, rodada + 1)
      if (b.dataset.acao === 'repetir') treinarHistoria(h, x, rodada)
    })
  }

  // ---------- progresso ----------

  async function telaProgresso(g) {
    const p = await api('GET', '/api/ingles/progresso')
    if (g !== e.geracao) return
    const r = e.dados.resumo
    const maxVoz = Math.max(e.dados.progresso.ajustes.metaMin / 3, ...p.semanas.map((s) => s.vozMin), 1)
    const comPpm = p.tendencia.filter((t) => t.ppm != null)
    const comErros = p.tendencia.filter((t) => t.errosPor100 != null)
    const media = (lista, campo) => (lista.length ? lista.reduce((a, x) => a + x[campo], 0) / lista.length : null)
    const metade = (lista) => [lista.slice(0, Math.ceil(lista.length / 2)), lista.slice(Math.ceil(lista.length / 2))]
    const [ppmAntes, ppmDepois] = metade(comPpm)
    const [errAntes, errDepois] = metade(comErros)
    const maxPpm = Math.max(1, ...comPpm.map((t) => t.ppm))
    const maxErr = Math.max(1, ...comErros.map((t) => t.errosPor100))
    const dataCurta = (iso) => new Date(`${iso.slice(0, 10)}T12:00:00`).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    const pr = p.prontidao
    const provaEmDia = e.hoje ? !e.hoje.provaDevida : p.provas.length > 0 && Date.now() - new Date(p.provas.at(-1).quando) < 28 * 86_400_000
    const NOMES_PROVA = Object.fromEntries((p.prova?.tarefas ?? []).map((t) => [t.id, t.titulo]))
    const barras = (lista, campo, max, classe) => `<div class="ig-mini-barras ${classe}" aria-hidden="true">${lista.map((t) => `<span style="height:${Math.max(4, Math.round((t[campo] / max) * 100))}%"></span>`).join('')}</div>`
    const tendencia = (antes, depois, campo, unidade, melhorMaior) => {
      const a = media(antes, campo)
      const b = media(depois, campo)
      if (a == null || b == null || !antes.length || !depois.length) return ''
      const subiu = b > a
      const bom = subiu === melhorMaior
      return `<span class="ig-tend ${Math.abs(b - a) < 0.5 ? '' : bom ? 'bom' : 'ruim'}">${num(a)} → ${num(b)} ${unidade}</span>`
    }
    montar(`<div class="pagina-conteudo ig-pagina">
      <div class="ig-cabeca"><h2>Progresso</h2><p class="sub">${esc(r.patente.nome)} · ${num(r.xp)} pontos</p></div>
      <div class="ig-numeros ig-numeros-pagina">
        <div><b>${num(p.totais.vozMin, p.totais.vozMin < 10 ? 1 : 0)}</b><span>min da sua voz</span></div>
        <div><b>${num(p.totais.passadas)}</b><span>passadas</span></div>
        <div><b>${num(p.totais.palavras)}</b><span>palavras ditas</span></div>
      </div>
      <section class="ig-cartao ig-grafico">
        <h3 class="ig-grafico-titulo">Minutos de voz por semana</h3>
        <div class="ig-barras" role="list">${p.semanas.map((s, i) => `<div class="ig-barra${i === p.semanas.length - 1 ? ' atual' : ''}" role="listitem" aria-label="Semana de ${dataCurta(s.inicio)}: ${num(s.vozMin, 1)} minutos de voz"><span class="ig-barra-valor">${s.vozMin ? num(s.vozMin, s.vozMin < 10 ? 1 : 0) : ''}</span><span class="ig-barra-coluna"><span style="height:${Math.round((s.vozMin / maxVoz) * 100)}%"></span></span><span class="ig-barra-rotulo">${dataCurta(s.inicio)}</span></div>`).join('')}</div>
      </section>
      <section class="ig-cartao ig-grafico">
        <h3 class="ig-grafico-titulo">Ritmo e erros</h3>
        ${comPpm.length ? `<div class="ig-tendencia"><div class="ig-tendencia-texto"><b>Palavras por minuto</b>${tendencia(ppmAntes, ppmDepois, 'ppm', 'ppm', true) || `<span class="ig-tend">${num(comPpm.at(-1).ppm)} ppm</span>`}</div>${barras(comPpm, 'ppm', maxPpm, 'azul')}</div>` : ''}
        ${comErros.length ? `<div class="ig-tendencia"><div class="ig-tendencia-texto"><b>Erros a cada 100 palavras</b>${tendencia(errAntes, errDepois, 'errosPor100', '', false) || `<span class="ig-tend">${num(comErros.at(-1).errosPor100, 1)}</span>`}</div>${barras(comErros, 'errosPor100', maxErr, 'laranja')}</div>` : ''}
        ${!comPpm.length && !comErros.length ? '<p class="ig-nota">Aparece depois das primeiras passadas por voz.</p>' : '<p class="ig-nota">Cada barra é uma passada, da mais antiga para a mais recente.</p>'}
      </section>
      <section class="ui-secao">
        <h3 class="ui-secao-titulo">Prontidão para entrevista</h3>
        <ul class="ui-lista ig-prontidao">
          <li><div class="ui-celula">${pr.historiasProntas >= 3 ? `<span class="ig-ok-icone">${ic('check')}</span>` : '<span class="ig-pendente-icone"></span>'}<span class="ui-celula-texto"><span class="ui-celula-titulo">Histórias prontas</span><span class="ui-celula-sub">Na rodada 3, dentro do tempo</span></span><span class="ui-celula-valor">${num(pr.historiasProntas)} de ${Math.max(3, pr.historias)}</span></div></li>
          ${pr.semanasEntrevista.map((s) => `<li><div class="ui-celula">${s.pronta ? `<span class="ig-ok-icone">${ic('check')}</span>` : '<span class="ig-pendente-icone"></span>'}<span class="ui-celula-texto"><span class="ui-celula-titulo">Semana ${s.numero} · ${esc(s.titulo)}</span><span class="ui-celula-sub">Todas as cenas no nível 3</span><span class="ig-pontos-grupo">${s.niveis.map((n) => pontos(n)).join('')}</span></span></div></li>`).join('')}
          <li><div class="ui-celula">${provaEmDia ? `<span class="ig-ok-icone">${ic('check')}</span>` : '<span class="ig-pendente-icone"></span>'}<span class="ui-celula-texto"><span class="ui-celula-titulo">Prova do mês em dia</span></span><a class="ui-botao ui-botao--pequeno ui-botao--suave" href="#/ingles/prova">Abrir</a></div></li>
        </ul>
      </section>
      <section class="ui-secao">
        <h3 class="ui-secao-titulo">Provas</h3>
        ${p.provas.length ? `<ul class="ui-lista">${[...p.provas].reverse().map((x) => `<li><div class="ui-celula ig-prova-linha"><span class="ui-celula-texto"><span class="ui-celula-titulo">${new Date(x.quando).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' })}</span>
          <span class="ig-prova-tarefas">${x.tarefas.map((t) => `<span><b>${esc(NOMES_PROVA[t.id] ?? t.id)}</b> ${t.ppm != null ? `${num(t.ppm)} ppm` : 'por escrito'}${t.errosPor100 != null ? ` · ${num(t.errosPor100, 1)} erros/100` : ''}</span>`).join('')}</span></span></div></li>`).join('')}</ul>`
          : '<ul class="ui-lista"><li><div class="ui-celula"><span class="ui-celula-texto"><span class="ui-celula-sub">Nenhuma prova ainda. A primeira serve de ponto de partida.</span></span><a class="ui-botao ui-botao--pequeno" href="#/ingles/prova">Fazer</a></div></li></ul>'}
      </section>
    </div>`)
  }

  // ---------- prova do mês ----------

  async function telaProva(g) {
    const p = await api('GET', '/api/ingles/progresso')
    if (g !== e.geracao) return
    const ultima = p.provas.at(-1) ?? null
    const tarefas = e.dados.prova.tarefas
    const total = tarefas.reduce((a, t) => a + t.segundos * (t.perguntas?.length ?? 1), 0)
    const tela = montar(`<div class="pagina-conteudo ig-pagina">
      <div class="ig-cabeca"><h2>Prova do mês</h2><p class="sub">Sempre as mesmas três tarefas, para comparar um mês com o outro.</p></div>
      <section class="ig-hoje">
        <div class="ig-hoje-topo"><span class="ig-olho">Cerca de ${Math.ceil(total / 60) + 1} minutos</span>${ultima ? `<span class="ui-etiqueta">Última: ${new Date(ultima.quando).toLocaleDateString('pt-BR', { day: 'numeric', month: 'short' })}</span>` : ''}</div>
        <ol class="ig-prova-lista">${tarefas.map((t) => `<li><b>${esc(t.titulo)}</b><span>${esc(t.instrucao)}</span></li>`).join('')}</ol>
        <p class="ig-nota">Fale sem ajuda: sem dicas, sem correção no meio. No fim aparecem palavras por minuto, o tamanho dos trechos sem pausa e os erros a cada 100 palavras.</p>
        <button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="comecar">Começar a prova</button>
      </section>
    </div>`)
    tela.querySelector('[data-acao="comecar"]').addEventListener('click', () => fazerProva(ultima))
  }

  async function fazerProva(anterior) {
    await InglesVoz.destravar()
    const tarefas = e.dados.prova.tarefas
    const fluxo = criarFluxo({ total: tarefas.length + 1, perguntaSair: { titulo: 'Sair da prova?', texto: 'Nada é salvo. Dá para recomeçar quando quiser.' } })
    const respostas = []
    for (const [i, t] of tarefas.entries()) {
      fluxo.passo(i, `${i + 1} de ${tarefas.length}`)
      if (t.tipo === 'perguntas') {
        const partes = { texto: [], vozSeg: 0, trechos: [] }
        for (const [j, pergunta] of t.perguntas.entries()) {
          const raiz = fluxo.novo()
          raiz.innerHTML = `<div class="ig-passo ig-passo-mono">
            <p class="ig-olho">${esc(t.titulo)} · pergunta ${j + 1} de ${t.perguntas.length}</p>
            <div class="ig-pergunta"><span class="ig-avatar" aria-hidden="true">R</span><div class="ig-bolha" lang="en">${esc(pergunta)}</div><button type="button" class="ig-mini" data-acao="ouvir" aria-label="Ouvir a pergunta">${ic('alto_falante')}</button></div>
            <div class="ig-mono-lugar"></div>
          </div>`
          raiz.querySelector('[data-acao="ouvir"]').addEventListener('click', () => { InglesVoz.calar(); InglesVoz.dizer(pergunta, { voz: ajustes().voz, velocidade: ajustes().velocidade }) })
          const r = await new Promise((resolve) => {
            let mono = null
            fluxo.usar({ pausar: () => mono?.pausar() ?? false, retomar: () => mono?.retomar(), destruir: () => mono?.destruir() })
            InglesVoz.dizer(pergunta, { voz: ajustes().voz, velocidade: ajustes().velocidade }).then(() => {
              if (!fluxo.vivo) return
              mono = criarMonologo(raiz.querySelector('.ig-mono-lugar'), { segundos: t.segundos, comecarJa: true, aoTerminar: resolve })
            })
          })
          if (!fluxo.vivo) return
          if (r.texto) partes.texto.push(r.texto)
          partes.vozSeg += r.vozSeg
          partes.trechos.push(...r.trechos)
        }
        respostas.push({ id: t.id, texto: partes.texto.join(' '), vozSeg: Math.round(partes.vozSeg * 10) / 10, trechos: partes.trechos })
      } else {
        const raiz = fluxo.novo()
        raiz.innerHTML = `<div class="ig-passo ig-passo-mono">
          <p class="ig-olho">Tarefa ${i + 1} de ${tarefas.length}</p>
          <h2 class="ig-passo-titulo">${esc(t.titulo)}</h2>
          <p class="ig-nota">${esc(t.instrucao)}</p>
          <div class="ig-mono-lugar"></div>
        </div>`
        const r = await new Promise((resolve) => {
          const mono = criarMonologo(raiz.querySelector('.ig-mono-lugar'), { segundos: t.segundos, aoTerminar: resolve, dica: 'Toque em Começar quando estiver pronto. Fale até o tempo acabar.' })
          fluxo.usar(mono)
        })
        if (!fluxo.vivo) return
        respostas.push({ id: t.id, texto: r.texto, vozSeg: Math.round(r.vozSeg * 10) / 10, trechos: r.trechos })
      }
    }
    fluxo.passo(tarefas.length, 'Resultado')
    const raiz = fluxo.novo()
    raiz.innerHTML = '<div class="ig-passo"><div class="ig-carregando"><span class="ui-girando" aria-hidden="true"></span>Contando palavras e erros…</div></div>'
    let res
    try { res = await api('POST', '/api/ingles/prova', { tarefas: respostas.map((x) => ({ ...x, vozSeg: Math.min(900, x.vozSeg) })) }) } catch (err) {
      if (!fluxo.vivo) return
      raiz.innerHTML = `<div class="ig-passo"><div class="ui-vazio">${ic('relogio')}<p class="ui-vazio-titulo">Não deu para salvar a prova</p><p>${esc(err.message)}</p><button type="button" class="ui-botao" data-acao="voltar">Voltar</button></div></div>`
      raiz.querySelector('[data-acao="voltar"]').addEventListener('click', voltarDoFluxo)
      return
    }
    if (!fluxo.vivo) return
    fluxo.passo(tarefas.length + 1, '')
    const NOMES = Object.fromEntries(tarefas.map((t) => [t.id, t.titulo]))
    const antes = Object.fromEntries((anterior?.tarefas ?? []).map((t) => [t.id, t]))
    const compara = (agora, antigo, casas = 0) => (antigo == null || agora == null ? '' : ` <span class="ig-antes">(antes ${num(antigo, casas)})</span>`)
    raiz.innerHTML = `<div class="ig-passo ig-fim">
      <div class="ig-fim-selo">${ic('trofeu')}</div>
      <h2 class="ig-passo-titulo">Prova salva</h2>
      <p class="ig-fim-sub">+${num(res.xp)} pontos${res.aviso ? `. ${esc(res.aviso)}` : ''}</p>
      <ul class="ui-lista ig-prova-resultado">${res.prova.tarefas.map((t) => `<li><div class="ui-celula"><span class="ui-celula-texto"><span class="ui-celula-titulo">${esc(NOMES[t.id] ?? t.id)}</span>
        <span class="ig-prova-metricas">${t.ppm != null ? `<span><b>${num(t.ppm)}</b> palavras/min${compara(t.ppm, antes[t.id]?.ppm)}</span>` : ''}${t.trechoMedio != null ? `<span><b>${num(t.trechoMedio, 1)}</b> palavras por trecho${compara(t.trechoMedio, antes[t.id]?.trechoMedio, 1)}</span>` : ''}<span><b>${t.errosPor100 != null ? num(t.errosPor100, 1) : '—'}</b> erros/100 palavras${compara(t.errosPor100, antes[t.id]?.errosPor100, 1)}</span><span>${t.vozSeg ? `${plural(t.palavras, 'palavra', 'palavras')} em ${relogio(t.vozSeg)} de voz` : `${plural(t.palavras, 'palavra', 'palavras')} por escrito. Ritmo e trechos só contam falando.`}</span></span></span></div></li>`).join('')}</ul>
    </div>
    <div class="ig-passo-rodape ig-fim-botoes"><button type="button" class="ui-botao ui-botao--grande ui-botao--bloco" data-acao="voltar">Concluir</button><a class="ui-botao ui-botao--cinza ui-botao--bloco" href="#/ingles/progresso">Ver o progresso</a></div>`
    raiz.querySelector('[data-acao="voltar"]').addEventListener('click', () => { location.hash = '#/ingles' })
  }

  // ---------- ajustes ----------

  function abrirAjustes({ aoFechar } = {}) {
    const a = { ...ajustes() }
    const vozes = e.dados?.voz?.vozes ?? []
    const local = InglesVoz.falaLocal()
    const navegador = InglesVoz.vozesDoNavegador()
    const podeConversar = InglesVoz.podeConversar()
    const seg = (campo, opcoes) => `<div class="ui-segmentos ig-segmentos" role="group">${opcoes.map(([v, rot]) => `<button type="button" class="ui-segmento" data-campo="${campo}" data-valor="${esc(String(v))}" aria-pressed="${a[campo] === v}">${esc(rot)}</button>`).join('')}</div>`
    const corpo = document.createElement('div')
    corpo.className = 'ig-folha ig-ajustes'
    const desenhar = () => {
      corpo.innerHTML = `<p class="ui-rotulo">Correção</p>
        ${seg('correcao', [['suave', 'Suave'], ['padrao', 'Padrão'], ['rigoroso', 'Rigoroso']])}
        <p class="ig-nota">${a.correcao === 'suave' ? 'Correções só no fim da conversa.' : a.correcao === 'rigoroso' ? 'Cartão em toda fala e "Diga certo" em todo erro.' : 'Cartão durante a conversa; "Diga certo" nos erros que são alvo da semana.'} No nível 3, sempre só no fim.</p>
        <p class="ui-rotulo">Velocidade da voz</p>
        ${seg('velocidade', [['lento', 'Lento'], ['normal', 'Normal'], ['rapido', 'Rápido']])}
        <p class="ui-rotulo">Voz</p>
        ${local ? `<div class="ig-linha-voz"><select class="ui-campo" data-campo-select="voz" aria-label="Voz">${['americano', 'britânico'].map((s) => `<optgroup label="${s === 'americano' ? 'Americano' : 'Britânico'}">${vozes.filter((v) => v.sotaque === s).map((v) => `<option value="${esc(v.id)}"${v.id === a.voz ? ' selected' : ''}>${esc(v.nome)} (${v.genero === 'f' ? 'feminina' : 'masculina'})</option>`).join('')}</optgroup>`).join('')}</select>
          <button type="button" class="ui-botao ui-botao--suave" data-acao="ouvir-voz">${ic('alto_falante')}Ouvir</button></div>
          <p class="ig-nota">No nível 2 a cena usa outra pessoa, com outra voz.</p>`
          : `<div class="ig-linha-voz"><select class="ui-campo" data-campo-select="navegador" aria-label="Voz do navegador">${navegador.length ? navegador.map((v) => `<option value="${esc(v.name)}"${v.name === prefs.voz ? ' selected' : ''}>${esc(v.name)}</option>`).join('') : '<option>Voz padrão</option>'}</select><button type="button" class="ui-botao ui-botao--suave" data-acao="ouvir-voz">${ic('alto_falante')}Ouvir</button></div>
          <p class="ig-nota">A voz deste PC não está pronta; quem lê é o navegador.</p>`}
        ${podeConversar ? `<p class="ui-rotulo">Microfone</p>${seg('maosLivres', [[true, 'Mãos livres'], [false, 'Apertar para falar']])}
          <p class="ig-nota">${a.maosLivres ? 'O microfone fica aberto e eu respondo quando você para de falar.' : 'Você toca para começar e toca de novo quando terminar.'}</p>` : ''}
        <p class="ui-rotulo">Meta diária</p>
        ${seg('metaMin', [[10, '10 min'], [15, '15 min'], [20, '20 min'], [30, '30 min']])}
        <p class="ig-nota">Minutos de lição, ou um terço disso falando. O que vier primeiro.</p>
        <ul class="ui-lista ig-chaves">
          <li><label class="ui-celula"><span class="ui-celula-texto"><span class="ui-celula-titulo">Mostrar o texto do parceiro</span><span class="ui-celula-sub">Desligado, você só ouve e toca para ler</span></span><span class="ui-chave"><input type="checkbox" data-pref="mostrarTexto"${prefs.mostrarTexto ? ' checked' : ''}><span class="ui-chave-trilho"></span></span></label></li>
          <li><label class="ui-celula"><span class="ui-celula-texto"><span class="ui-celula-titulo">Interromper o parceiro</span><span class="ui-celula-sub">Falar por cima corta a voz dele (melhor com fone)</span></span><span class="ui-chave"><input type="checkbox" data-pref="interromper"${prefs.interromper ? ' checked' : ''}><span class="ui-chave-trilho"></span></span></label></li>
        </ul>`
    }
    desenhar()
    UI.folha({ titulo: 'Ajustes', corpo, aoFechar })
    corpo.addEventListener('click', async (ev) => {
      const b = ev.target.closest('[data-campo], [data-acao]')
      if (!b) return
      if (b.dataset.acao === 'ouvir-voz') {
        await InglesVoz.destravar()
        InglesVoz.calar()
        return InglesVoz.dizer("Hi! Let's practice a little English today. How was your weekend?", { voz: a.voz, velocidade: a.velocidade })
      }
      const campo = b.dataset.campo
      let valor = b.dataset.valor
      if (campo === 'maosLivres') valor = valor === 'true'
      if (campo === 'metaMin') valor = Number(valor)
      if (a[campo] === valor) return
      const antes = a[campo]
      a[campo] = valor
      desenhar()
      const r = await salvarAjustes({ [campo]: valor }, { quieto: true })
      if (!r) { a[campo] = antes; desenhar() }
    })
    corpo.addEventListener('change', async (ev) => {
      const sel = ev.target.closest('[data-campo-select]')
      if (sel?.dataset.campoSelect === 'voz') {
        const antes = a.voz
        a.voz = sel.value
        const r = await salvarAjustes({ voz: a.voz }, { quieto: true })
        if (!r) { a.voz = antes; desenhar() }
        return
      }
      if (sel?.dataset.campoSelect === 'navegador') {
        prefs.voz = sel.value
        guardarPrefs()
        InglesVoz.configurar(e.dados.voz, { vozNavegador: prefs.voz })
        return
      }
      const chave = ev.target.closest('[data-pref]')
      if (chave) { prefs[chave.dataset.pref] = chave.checked; guardarPrefs() }
    })
  }

  // Botão "Tentar de novo" das telas de erro.
  document.addEventListener('click', (ev) => {
    if (ev.target.closest('#vista-ingles [data-acao="recarregar"]')) abrir(e.sub)
  })

  return { abrir, fechar }
})()
