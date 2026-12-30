/*
 * Biblioteca visual compartilhada: JavaScript (sem dependências, script comum, expõe window.UI).
 *
 * Fonte única em ia-local/ui/. O chat e o assistente pessoal recebem cópia por
 * `node ui/sincronizar.mjs`; não edite as cópias.
 *
 *   UI.icone(nome)                       elemento <svg class="ui-icone">
 *   UI.navegacao({ atual, chat, assistente, selos })   barra global (abas no celular, trilho no computador)
 *   UI.selo(id, n)                       número na aba (0 esconde)
 *   UI.aviso(texto, { tipo, ms })        aviso que desce do topo
 *   UI.folha({ titulo, corpo, acao })    folha que sobe de baixo (no computador, diálogo no centro)
 *   UI.menu(ancora, itens)               menu de ações junto de um botão
 *   UI.celular()                         true na largura de celular
 */
;(function () {
  'use strict'

  // Ícones de traço, no espírito do SF Symbols (24×24, traço 1,7).
  const ICONES = {
    chat: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H11l-4.5 3.5V17h0A2.5 2.5 0 0 1 4 14.5z"/>',
    assistente: '<path d="M12 3.5l1.9 4.6 4.6 1.9-4.6 1.9L12 16.5l-1.9-4.6L5.5 10l4.6-1.9z"/><path d="M18.5 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
    estudio: '<rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="9" cy="10" r="1.7"/><path d="M4 17.5l5-4.5 4 3.2 3-2.4 4.5 3.7"/>',
    aprender: '<path d="M2.5 9L12 4.5 21.5 9 12 13.5z"/><path d="M6.5 11v4.5c0 1.4 2.5 3 5.5 3s5.5-1.6 5.5-3V11"/><path d="M21.5 9v5"/>',
    mais: '<circle cx="12" cy="12" r="9"/><circle cx="8" cy="12" r=".9" fill="currentColor"/><circle cx="12" cy="12" r=".9" fill="currentColor"/><circle cx="16" cy="12" r=".9" fill="currentColor"/>',
    voltar: '<path d="M15 5l-7 7 7 7"/>',
    seta: '<path d="M9 5l7 7-7 7"/>',
    baixo: '<path d="M6 9l6 6 6-6"/>',
    nova: '<path d="M12 4H6.5A2.5 2.5 0 0 0 4 6.5v11A2.5 2.5 0 0 0 6.5 20h11a2.5 2.5 0 0 0 2.5-2.5V12"/><path d="M17.5 3.5a2.1 2.1 0 0 1 3 3L13 14l-4 1 1-4z"/>',
    busca: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    mais_simples: '<path d="M12 5v14M5 12h14"/>',
    fechar: '<path d="M6 6l12 12M18 6L6 18"/>',
    reticencias: '<circle cx="6" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18" cy="12" r="1.3" fill="currentColor"/>',
    enviar: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    parar: '<rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" stroke="none"/>',
    anexo: '<path d="M20 12.5l-7.8 7.8a5 5 0 0 1-7-7l8.5-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.7"/>',
    microfone: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>',
    globo: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
    lampada: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/>',
    livro: '<path d="M12 6.5C10 5.2 7.5 4.5 4 4.5v13c3.5 0 6 .7 8 2 2-1.3 4.5-2 8-2v-13c-3.5 0-6 .7-8 2zM12 6.5v13"/>',
    balao_idioma: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6a1.5 1.5 0 0 1-1.5 1.5H9l-3 2.5V13h-.5A1.5 1.5 0 0 1 4 11.5z"/><path d="M18 9h.5A1.5 1.5 0 0 1 20 10.5v6a1.5 1.5 0 0 1-1.5 1.5H18v2.5L15 18h-4.5A1.5 1.5 0 0 1 9 16.5V16"/>',
    painel: '<path d="M4.5 16a7.5 7.5 0 1 1 15 0"/><path d="M12 16l3.5-4.5"/><circle cx="12" cy="16" r="1.2" fill="currentColor"/><path d="M4 20h16"/>',
    grafico: '<path d="M4 20V10M10 20V4M16 20v-7M21 20H3"/>',
    lixeira: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    engrenagem: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    sol: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    pessoa: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>',
    quadro: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M15 4v16"/>',
    grupo: '<circle cx="9" cy="8" r="3.2"/><path d="M3 19c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.6"/><path d="M16 13.2c2.8.3 5 2.6 5 5.4"/>',
    dinheiro: '<rect x="3" y="6" width="18" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9.5h.01M17.5 14.5h.01"/>',
    alvo: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>',
    estetoscopio: '<path d="M6 3v6a4 4 0 0 0 8 0V3"/><path d="M10 13v2a5 5 0 0 0 10 0v-2"/><circle cx="20" cy="11" r="2"/>',
    servidor: '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/><path d="M8 7.5h.01M8 16.5h.01"/>',
    coracao: '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.4 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/>',
    casa: '<path d="M4 11l8-7 8 7v8.5a1.5 1.5 0 0 1-1.5 1.5H15v-6H9v6H5.5A1.5 1.5 0 0 1 4 19.5z"/>',
    maleta: '<rect x="3" y="7" width="18" height="13" rx="2.5"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3 12.5h18"/>',
    calendario: '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    relogio: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    exportar: '<path d="M12 15V3M7.5 7.5L12 3l4.5 4.5"/><path d="M5 12v7.5A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5V12"/>',
    lapis: '<path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z"/>',
    instrucoes: '<path d="M4 6h16M4 12h10M4 18h7"/><circle cx="18" cy="16" r="3"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
    musica: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    codigo: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15"/>',
    video: '<rect x="3" y="6" width="13" height="12" rx="2.5"/><path d="M16 10.5l5-3v9l-5-3z"/>',
    texto: '<path d="M5 6h14M5 12h14M5 18h9"/>',
    alto_falante: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    pausa: '<path d="M9 5.5v13M15 5.5v13"/>',
    tocar: '<path d="M8 5.5v13l10.5-6.5z"/>',
    fogo: '<path d="M12 21c-3.9 0-7-2.8-7-6.6 0-3.1 2-5.4 3.6-7.1.4 1.6 1.3 2.8 2.6 3.4C11 7 12.6 4.6 15 3c-.3 2.5.6 4.3 2 6 1.3 1.6 2 3.3 2 5.4C19 18.2 15.9 21 12 21z"/>',
    gelo: '<path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5L12 6l2.5-1.5M9.5 19.5L12 18l2.5 1.5"/>',
    cartas: '<rect x="4" y="7" width="12" height="14" rx="2.2"/><path d="M8 4h9.8A2.2 2.2 0 0 1 20 6.2V17"/>',
    trofeu: '<path d="M8 4h8v5.5a4 4 0 0 1-8 0z"/><path d="M8 6.5H5.5a2.5 2.5 0 0 0 2.6 3.9M16 6.5h2.5a2.5 2.5 0 0 1-2.6 3.9M12 13.5V17M8.5 20h7M10 17h4"/>',
    trilha: '<circle cx="6" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><path d="M8 18h7.5a3 3 0 0 0 0-6h-7a3 3 0 0 1 0-6H16"/>',
    tesoura: '<circle cx="6" cy="7" r="2.5"/><circle cx="6" cy="17" r="2.5"/><path d="M8.2 8.3L20 18M8.2 15.7L20 6"/>',
    cadeado: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
    teclado: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M6 14h.01M18 14h.01M9 14h6"/>',
    estrela: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/>',
  }

  const NS = 'http://www.w3.org/2000/svg'
  function icone(nome, classe = '') {
    const svg = document.createElementNS(NS, 'svg')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('class', `ui-icone ${classe}`.trim())
    svg.setAttribute('aria-hidden', 'true')
    svg.innerHTML = ICONES[nome] ?? ICONES.mais
    return svg
  }

  // Pasta da biblioteca (para achar marca.svg), a partir do próprio script.
  const PASTA = (() => {
    const src = document.currentScript?.src ?? ''
    return src.slice(0, src.lastIndexOf('/') + 1)
  })()

  const celular = () => window.matchMedia('(max-width: 899px)').matches

  /*
   * Navegação global, igual nos dois apps.
   *   atual:       'chat' | 'assistente' | 'estudio' | 'aprender' | 'mais'
   *   chat:        prefixo do chat ('' quando a página é servida pelo próprio chat)
   *   assistente:  endereço do assistente ('/assistente/' pelo chat; './' quando é ele mesmo)
   */
  let barra = null
  function navegacao({ atual = 'chat', chat = '', assistente = '/assistente/', ondeInserir = document.body } = {}) {
    const itens = [
      { id: 'chat', rotulo: 'Chat', icone: 'chat', href: `${chat}/#/conversas` },
      { id: 'assistente', rotulo: 'Assistente', icone: 'assistente', href: assistente },
      { id: 'estudio', rotulo: 'Estúdio', icone: 'estudio', href: `${chat}/#/estudio` },
      { id: 'aprender', rotulo: 'Aprender', icone: 'aprender', href: `${chat}/#/aprender` },
      { id: 'mais', rotulo: 'Mais', icone: 'mais', href: `${chat}/#/mais` },
    ]
    barra?.remove()
    barra = document.createElement('nav')
    barra.className = 'ui-abas'
    barra.setAttribute('aria-label', 'Navegação principal')
    const marca = document.createElement('a')
    marca.className = 'ui-abas-marca'
    marca.href = `${chat}/#/`
    marca.title = 'Nova conversa'
    const img = document.createElement('img')
    img.src = `${PASTA}marca.svg`
    img.alt = ''
    marca.append(img)
    barra.append(marca)
    for (const item of itens) {
      const a = document.createElement('a')
      a.className = 'ui-aba'
      a.href = item.href
      a.dataset.aba = item.id
      a.append(icone(item.icone))
      const rotulo = document.createElement('span')
      rotulo.className = 'ui-aba-rotulo'
      rotulo.textContent = item.rotulo
      a.append(rotulo)
      if (item.id === atual) a.setAttribute('aria-current', 'page')
      barra.append(a)
    }
    ondeInserir.append(barra)
    return barra
  }
  function marcarAba(id) {
    barra?.querySelectorAll('.ui-aba').forEach((a) => (a.dataset.aba === id ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')))
  }
  function selo(id, n) {
    const aba = barra?.querySelector(`.ui-aba[data-aba="${id}"]`)
    if (!aba) return
    let s = aba.querySelector('.ui-selo')
    if (!n) return s?.remove()
    if (!s) { s = document.createElement('span'); s.className = 'ui-selo'; aba.append(s) }
    s.textContent = n > 99 ? '99+' : String(n)
  }

  // Avisos que descem do topo.
  let caixaAvisos = null
  // acao: { rotulo, aoTocar } põe um botão no aviso ("Desfazer"); tocar nele fecha o aviso.
  function aviso(texto, { tipo = '', ms = 3200, acao } = {}) {
    if (!caixaAvisos) {
      caixaAvisos = document.createElement('div')
      caixaAvisos.className = 'ui-avisos'
      caixaAvisos.setAttribute('role', 'status')
      caixaAvisos.setAttribute('aria-live', 'polite')
      document.body.append(caixaAvisos)
    }
    const el = document.createElement('div')
    el.className = `ui-aviso${tipo ? ` ui-aviso--${tipo}` : ''}${acao ? ' ui-aviso--acao' : ''}`
    const txt = document.createElement('span')
    txt.textContent = texto
    el.append(txt)
    if (acao) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'ui-aviso-acao'
      b.textContent = acao.rotulo
      b.addEventListener('click', () => { el.remove(); acao.aoTocar?.() })
      el.append(b)
    }
    caixaAvisos.append(el)
    // Com ação, o aviso fica mais tempo e não some enquanto o dedo ou o mouse está nele.
    let prazo = setTimeout(() => el.remove(), acao ? Math.max(ms, 8000) : ms)
    el.addEventListener('pointerenter', () => clearTimeout(prazo))
    el.addEventListener('pointerleave', () => { prazo = setTimeout(() => el.remove(), 2000) })
    return el
  }

  /*
   * Folha que sobe de baixo. corpo: elemento (ou função que recebe { fechar } e devolve um elemento).
   * acao: { rotulo, aoTocar } vira o botão da direita no topo ("OK", "Salvar").
   * Arrastar a alça para baixo fecha.
   */
  function folha({ titulo = '', corpo, acao, aoFechar } = {}) {
    const d = document.createElement('dialog')
    d.className = 'ui-folha ui-base'
    const fechar = () => { if (d.open) d.close() }
    d.addEventListener('close', () => { d.remove(); aoFechar?.() })
    d.addEventListener('click', (e) => { if (e.target === d) fechar() })
    const alca = document.createElement('div')
    alca.className = 'ui-folha-alca'
    const topo = document.createElement('div')
    topo.className = 'ui-folha-topo'
    const cancelar = document.createElement('button')
    cancelar.className = 'ui-botao ui-botao--texto'
    cancelar.type = 'button'
    cancelar.textContent = acao ? 'Cancelar' : ''
    if (!acao) cancelar.style.visibility = 'hidden'
    cancelar.addEventListener('click', fechar)
    const h = document.createElement('h2')
    h.className = 'ui-folha-titulo'
    h.textContent = titulo
    const direita = document.createElement('button')
    direita.type = 'button'
    direita.className = 'ui-botao ui-botao--texto'
    direita.style.fontWeight = '600'
    direita.textContent = acao?.rotulo ?? 'OK'
    direita.addEventListener('click', async () => {
      if (acao?.aoTocar && (await acao.aoTocar()) === false) return
      fechar()
    })
    topo.append(cancelar, h, direita)
    const conteudo = document.createElement('div')
    conteudo.className = 'ui-folha-corpo'
    conteudo.append(typeof corpo === 'function' ? corpo({ fechar }) : corpo ?? '')
    d.append(alca, topo, conteudo)
    document.body.append(d)
    d.showModal()
    // Arrastar para baixo (pela alça ou pelo topo) fecha.
    let inicio = null
    const pegar = (e) => { inicio = e.touches?.[0]?.clientY ?? null; d.style.transition = 'none' }
    const mover = (e) => { if (inicio == null) return; const dy = Math.max(0, e.touches[0].clientY - inicio); d.style.transform = `translateY(${dy}px)` }
    const soltar = (e) => {
      if (inicio == null) return
      const dy = (e.changedTouches?.[0]?.clientY ?? inicio) - inicio
      inicio = null
      d.style.transition = 'transform 280ms cubic-bezier(.32,.72,0,1)'
      if (dy > 90) { d.style.transform = 'translateY(100%)'; setTimeout(fechar, 200) } else d.style.transform = ''
    }
    for (const alvo of [alca, topo]) {
      alvo.addEventListener('touchstart', pegar, { passive: true })
      alvo.addEventListener('touchmove', mover, { passive: true })
      alvo.addEventListener('touchend', soltar)
    }
    return { fechar, dialogo: d }
  }

  // Menu de ações junto de um botão. itens: [{ rotulo, icone, perigo, aoTocar }]
  let menuAberto = null
  function menu(ancora, itens) {
    menuAberto?.remove()
    const m = document.createElement('div')
    m.className = 'ui-menu ui-base'
    m.setAttribute('role', 'menu')
    for (const it of itens) {
      const b = document.createElement('button')
      b.type = 'button'
      b.setAttribute('role', 'menuitem')
      if (it.perigo) b.classList.add('ui-perigo')
      const t = document.createElement('span')
      t.textContent = it.rotulo
      b.append(t)
      if (it.icone) b.append(icone(it.icone))
      b.addEventListener('click', () => { fecharMenu(); it.aoTocar?.() })
      m.append(b)
    }
    document.body.append(m)
    const r = ancora.getBoundingClientRect()
    const largura = m.offsetWidth
    m.style.top = `${Math.min(r.bottom + 6 + window.scrollY, window.scrollY + window.innerHeight - m.offsetHeight - 12)}px`
    m.style.left = `${Math.max(12, Math.min(r.right - largura, window.innerWidth - largura - 12))}px`
    menuAberto = m
    const fora = (e) => { if (!m.contains(e.target) && e.target !== ancora) fecharMenu() }
    const tecla = (e) => { if (e.key === 'Escape') fecharMenu() }
    function fecharMenu() { m.remove(); menuAberto = null; document.removeEventListener('pointerdown', fora, true); document.removeEventListener('keydown', tecla) }
    setTimeout(() => { document.addEventListener('pointerdown', fora, true); document.addEventListener('keydown', tecla) })
    m.querySelector('button')?.focus()
    return { fechar: fecharMenu }
  }

  /*
   * Teclado do celular. No iPhone o teclado cobre a parte de baixo sem mudar o 100dvh: a altura que
   * sobra vai em --ui-altura-visivel (o app usa no contêiner da tela) e a página volta ao topo, para
   * o cabeçalho não sumir. Enquanto se digita, html.ui-digitando esconde a barra de abas (no Android
   * ela subiria junto com o teclado).
   */
  function acompanharTeclado() {
    const vv = window.visualViewport
    const raiz = document.documentElement
    const ehCampo = (el) => el?.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]), textarea, select, [contenteditable=""], [contenteditable=true]')
    const aplicar = () => {
      if (!vv) return
      raiz.style.setProperty('--ui-altura-visivel', `${Math.round(vv.height)}px`)
      if (vv.offsetTop > 0 && ehCampo(document.activeElement)) window.scrollTo(0, 0)
    }
    vv?.addEventListener('resize', aplicar)
    vv?.addEventListener('scroll', aplicar)
    // Seletor abre uma roda ou uma janela, não o teclado: não esconde as abas.
    const digita = (el) => ehCampo(el) && el.tagName !== 'SELECT'
    document.addEventListener('focusin', (e) => { if (celular() && digita(e.target)) raiz.classList.add('ui-digitando') })
    document.addEventListener('focusout', () => setTimeout(() => { if (!digita(document.activeElement)) raiz.classList.remove('ui-digitando') }, 50))
    aplicar()
  }
  acompanharTeclado()

  window.UI = { icone, navegacao, marcarAba, selo, aviso, folha, menu, celular, ICONES, versao: '1.1' }
})()
