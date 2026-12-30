'use strict'

// ---------- utilidades ----------

const $ = (s, raiz = document) => raiz.querySelector(s)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const num = (n, casas = 0) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })

const ICONES = {
  copiar: '<svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/></svg>',
  ok: '<svg viewBox="0 0 24 24"><path d="M5 12l5 5 9-10"/></svg>',
  refazer: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>',
  mais: '<svg viewBox="0 0 24 24"><path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/></svg>',
  lapis: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>',
  alfinete: '<svg viewBox="0 0 24 24"><path d="M9 4h6l-1 6 3 3H7l3-3zM12 13v7"/></svg>',
  baixar: '<svg viewBox="0 0 24 24"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>',
  lixo: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
}

const NOMES_AGENTE = { pi: 'Pi', qwen: 'Qwen Code', opencode: 'OpenCode' }
const NOMES_TAREFA = {
  'defeito-urgencia': 'Defeito: ordem de urgência',
  'defeito-am-pm': 'Defeito: horário AM/PM',
  'defeito-desgaste': 'Defeito: regra de desgaste',
  'defeito-probabilidade': 'Defeito: cálculo de probabilidade',
  'recurso-nivel': 'Função nova: nível da probabilidade',
  'recurso-vence-hoje': 'Função nova: tarefas que vencem hoje',
  'recurso-hifen': 'Função nova: data com hífen',
  'git-ramo-commit': 'Git: corrigir, criar ramo e commit',
}

function nomeModelo(id) {
  const m = /qwen-(?:local-)?(\w+)/.exec(id ?? '')
  return m ? `Qwen ${m[1].toUpperCase()}` : (id || '')
}

async function api(metodo, url, corpo) {
  const opcoes = { method: metodo }
  if (metodo !== 'GET') {
    opcoes.headers = { 'content-type': 'application/json' }
    opcoes.body = JSON.stringify(corpo ?? {})
  }
  const r = await fetch(url, opcoes)
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`)
  return j
}

// Aviso que desce do topo (biblioteca compartilhada). Sem ela, a caixa antiga embaixo.
let temporizadorAviso = null
function aviso(texto, acao) {
  if (window.UI) { UI.aviso(texto, { ms: 3500, acao }); return }
  const a = $('#aviso')
  a.textContent = texto
  a.hidden = false
  clearTimeout(temporizadorAviso)
  temporizadorAviso = setTimeout(() => { a.hidden = true }, 3500)
}
const celular = () => window.matchMedia('(max-width: 899px)').matches

async function copiar(texto, botao) {
  try {
    await navigator.clipboard.writeText(texto)
    if (botao) {
      const antes = botao.innerHTML
      botao.innerHTML = botao.classList.contains('copiar-codigo') ? `${ICONES.ok}<span>Copiado</span>` : ICONES.ok
      setTimeout(() => { botao.innerHTML = antes }, 1500)
    }
  } catch { aviso('Não consegui copiar.') }
}

// ---------- markdown (sem HTML cru, links só http/https/mailto) ----------

const md = new marked.Marked({ gfm: true, breaks: false })
md.use({
  renderer: {
    html({ text }) { return esc(text) },
    image({ text }) { return esc(text ? `[imagem: ${text}]` : '[imagem]') },
    link({ href, title, tokens }) {
      const texto = this.parser.parseInline(tokens)
      if (!/^(https?:|mailto:)/i.test(href ?? '')) return texto
      return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer"${title ? ` title="${esc(title)}"` : ''}>${texto}</a>`
    },
    code({ text, lang }) {
      const linguagem = (lang ?? '').match(/^\S*/)[0]
      return `<div class="bloco-codigo"><div class="cabeca"><span>${esc(linguagem || 'código')}</span>` +
        `<button type="button" class="copiar-codigo" title="Copiar código">${ICONES.copiar}<span>Copiar</span></button></div>` +
        `<pre><code>${esc(text)}</code></pre></div>`
    },
  },
})
const markdown = (texto) => md.parse(texto ?? '')

// ---------- estado ----------

const estado = {
  conversaId: null,
  conversa: null,
  lista: [],
  gerandoEm: null,     // id da conversa que está recebendo resposta
  noStreaming: null,   // o balão da resposta em andamento
  controle: null,
  servidor: null,
  processos: null,
  sistemaPendente: '', // instruções escritas antes de a conversa existir
  pendente: { modelo: '', especialista: '' }, // escolhas feitas antes de a conversa existir
  anexos: [],          // arquivos de texto esperando a próxima mensagem: { nome, texto }
  ferramentas: null,   // { web: a busca está no ar?, especialistas: [...] }
  timerAndamento: null,
  provaEscolhida: null,
}

const entrada = $('#entrada')
const rolagem = $('#rolagem')
const mensagensEl = $('#mensagens')

// ---------- rotas ----------

function rota() {
  const h = location.hash || '#/'
  const m = /^#\/c\/(\d+)/.exec(h)
  if (m) return { vista: 'chat', id: Number(m[1]) }
  if (h.startsWith('#/conversas')) return { vista: 'conversas' }
  if (h.startsWith('#/aprender')) return { vista: 'aprender' }
  if (h.startsWith('#/mais')) return { vista: 'mais' }
  if (h.startsWith('#/central')) return { vista: 'central' }
  if (h.startsWith('#/andamento')) return { vista: 'andamento' }
  if (h.startsWith('#/ingles')) return { vista: 'ingles', sub: h.split('/').slice(2).filter(Boolean) }
  if (h.startsWith('#/estudos')) return { vista: 'estudos', aula: h.split('/')[2] || null }
  if (h.startsWith('#/estudio')) return { vista: 'estudio', aba: h.split('/')[2] || null }
  if (h.startsWith('#/lixeira')) return { vista: 'lixeira' }
  return { vista: 'chat', id: null }
}

// Navegação: a aba de baixo (ou do trilho) de cada tela e para onde o "voltar" do topo leva.
const ABA_DA_VISTA = { chat: 'chat', conversas: 'chat', estudio: 'estudio', aprender: 'aprender', estudos: 'aprender', ingles: 'aprender', mais: 'mais', central: 'mais', andamento: 'mais', lixeira: 'mais' }
const VOLTAR_DA_VISTA = {
  chat: ['#/conversas', 'Conversas'],
  estudos: ['#/aprender', 'Aprender'],
  ingles: ['#/aprender', 'Aprender'],
  central: ['#/mais', 'Mais'],
  andamento: ['#/mais', 'Mais'],
  lixeira: ['#/mais', 'Mais'],
}
const VISTAS = ['chat', 'estudio', 'aprender', 'estudos', 'ingles', 'mais', 'central', 'andamento', 'lixeira']

async function aplicarRota() {
  const r = rota()
  // "Conversas" é a lista em tela cheia no celular; no computador a lista já está ao lado, e fica a conversa aberta.
  const vistaVisivel = r.vista === 'conversas' ? 'chat' : r.vista
  for (const v of VISTAS) $(`#vista-${v}`).hidden = vistaVisivel !== v
  $('#app').dataset.vista = r.vista
  document.body.classList.toggle('sem-abas', r.vista === 'chat')
  $('#acoes-topo').hidden = vistaVisivel !== 'chat'
  $('#titulo-sub').hidden = vistaVisivel !== 'chat'
  $('#titulo-botao').disabled = vistaVisivel !== 'chat'
  // Fora do chat o título é só título: sem "Opções desta conversa" para o leitor de tela.
  if (vistaVisivel === 'chat') { $('#titulo-botao').title = 'Opções desta conversa'; $('#titulo-botao').setAttribute('aria-haspopup', 'dialog') }
  else { $('#titulo-botao').removeAttribute('title'); $('#titulo-botao').removeAttribute('aria-haspopup') }
  // As telas de dentro do Inglês (trilha, baralho...) voltam para o começo do Inglês.
  const voltar = r.vista === 'ingles' && r.sub.length && r.sub[0] !== 'ajustes' ? ['#/ingles', 'Inglês'] : VOLTAR_DA_VISTA[r.vista]
  $('#voltar').hidden = !voltar
  if (voltar) { $('#voltar').href = voltar[0]; $('#voltar-rotulo').textContent = voltar[1]; $('#voltar').setAttribute('aria-label', `Voltar para ${voltar[1]}`) }
  $('#topo').classList.remove('rolou')
  window.UI?.marcarAba(ABA_DA_VISTA[r.vista])
  Estudio.fechar()
  // Sair da tela de inglês para a voz, solta o microfone e encerra a conversa.
  if (r.vista !== 'ingles') Ingles.fechar()
  if (r.vista !== 'central') Central.fechar()
  clearInterval(estado.timerAndamento)
  document.querySelectorAll('.pagina').forEach((p) => { if (!p.hidden) p.scrollTop = 0 })

  if (r.vista === 'conversas') {
    carregarLista()
    if (!estado.conversa && !estado.conversaId) await abrirConversa(null)
    else desenharTitulo()
    if (celular()) document.title = 'Conversas · Chat local'
  } else if (r.vista === 'aprender') {
    $('#titulo').textContent = 'Aprender'
    document.title = 'Aprender · Chat local'
    await Hubs.aprender()
  } else if (r.vista === 'mais') {
    $('#titulo').textContent = 'Mais'
    document.title = 'Mais · Chat local'
    await Hubs.mais()
  } else if (r.vista === 'andamento') {
    $('#titulo').textContent = 'Andamento'
    document.title = 'Andamento · Chat local'
    await desenharAndamento()
    estado.timerAndamento = setInterval(desenharAndamento, 15_000)
  } else if (r.vista === 'central') {
    $('#titulo').textContent = 'Central'
    document.title = 'Central · Chat local'
    await Central.abrir()
  } else if (r.vista === 'estudio') {
    $('#titulo').textContent = 'Estúdio'
    document.title = 'Estúdio · Chat local'
    await Estudio.abrir(r.aba)
  } else if (r.vista === 'ingles') {
    $('#titulo').textContent = 'Inglês'
    document.title = 'Inglês · Chat local'
    await Ingles.abrir(r.sub)
  } else if (r.vista === 'estudos') {
    $('#titulo').textContent = 'Estudos'
    document.title = 'Estudos · Chat local'
    await Estudos.abrir(r.aula)
  } else if (r.vista === 'lixeira') {
    $('#titulo').textContent = 'Lixeira'
    document.title = 'Lixeira · Chat local'
    await desenharLixeira()
  } else {
    if (r.id !== estado.conversaId || !estado.conversa) await abrirConversa(r.id)
    else {
      desenharTitulo()
      // Voltando de outra tela (a lista, no celular), a conversa reabre no fim, como no Mensagens.
      if (estado.vistaAnterior !== 'chat') requestAnimationFrame(() => { rolagem.scrollTop = rolagem.scrollHeight })
    }
    // No celular, focar abre o teclado por cima da conversa: só numa conversa nova.
    if (!celular() || !r.id) entrada.focus({ preventScroll: true })
  }
  estado.vistaAnterior = r.vista
  marcarAtiva()
}

async function abrirConversa(id) {
  estado.conversaId = id
  estado.conversa = null
  if (id) {
    try {
      estado.conversa = await api('GET', `/api/conversas/${id}`)
    } catch {
      aviso('Conversa não encontrada.')
      location.hash = '#/'
      return
    }
  }
  desenharConversa()
}

// ---------- lista lateral ----------

function grupoDe(iso) {
  const d = new Date(iso)
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  const dias = Math.floor((hoje - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86_400_000)
  if (dias <= 0) return 'Hoje'
  if (dias === 1) return 'Ontem'
  if (dias < 7) return 'Últimos 7 dias'
  if (dias < 30) return 'Últimos 30 dias'
  return 'Mais antigas'
}

async function carregarLista() {
  const q = $('#busca').value.trim()
  try {
    estado.lista = await api('GET', `/api/conversas${q ? `?q=${encodeURIComponent(q)}` : ''}`)
  } catch (e) { aviso(e.message); return }
  desenharLista(q)
}

function desenharLista(busca) {
  const lista = $('#lista')
  if (!estado.lista.length) {
    lista.innerHTML = `<div class="lista-vazia">${busca ? 'Nada encontrado.' : 'Nenhuma conversa ainda.'}</div>`
    return
  }
  let html = ''
  let grupoAtual = null
  for (const c of estado.lista) {
    const grupo = busca ? 'Resultados' : c.fixada ? 'Fixadas' : grupoDe(c.atualizada)
    if (grupo !== grupoAtual) { html += `${grupoAtual ? '</div>' : ''}<div class="grupo">${grupo}</div><div class="grupo-itens">`; grupoAtual = grupo }
    const trecho = c.trecho
      ? `<span class="trecho">${esc(c.trecho).replaceAll('\u0002', '<mark>').replaceAll('\u0003', '</mark>')}</span>`
      : `<span class="trecho">${c.mensagens ? `${c.mensagens} ${c.mensagens === 1 ? 'mensagem' : 'mensagens'}` : 'Sem mensagens'}</span>`
    html += `<div class="item" data-id="${c.id}"><a href="#/c/${c.id}">` +
      `<span class="item-linha"><span class="nome">${c.fixada && busca ? `${ICONES.alfinete} ` : ''}${esc(c.titulo)}</span><span class="quando">${quandoCurto(c.atualizada)}</span></span>${trecho}</a>` +
      `<button class="mais" title="Mais opções" aria-label="Mais opções de ${esc(c.titulo)}" aria-haspopup="menu">${ICONES.mais}</button>` +
      // Ações do deslizar (celular). As mesmas estão no menu "…", que é o caminho acessível.
      `<div class="deslize" aria-hidden="true"><button type="button" tabindex="-1" data-deslize="fixar">${ICONES.alfinete}${c.fixada ? 'Desafixar' : 'Fixar'}</button>` +
      `<button type="button" tabindex="-1" data-deslize="apagar">${ICONES.lixo}Lixeira</button></div></div>`
  }
  lista.innerHTML = `${html}</div>`
  marcarAtiva()
}

/** Hora de hoje, "Ontem", dia da semana ou data curta, como na lista do Mensagens. */
function quandoCurto(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const hoje = new Date(); hoje.setHours(0, 0, 0, 0)
  const dias = Math.floor((hoje - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86_400_000)
  if (dias <= 0) return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  if (dias === 1) return 'Ontem'
  if (dias < 7) return d.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })
}

function marcarAtiva() {
  for (const item of document.querySelectorAll('.item')) {
    item.classList.toggle('ativo', ['chat', 'conversas'].includes(rota().vista) && Number(item.dataset.id) === estado.conversaId)
  }
}

function fecharMenus() {
  for (const m of document.querySelectorAll('.menu')) m.remove()
}

/** Ações de uma conversa: as mesmas no menu da lista e na folha do título. */
function acoesDaConversa(id) {
  const c = estado.lista.find((x) => x.id === id) ?? (estado.conversa?.id === id ? estado.conversa : null)
  return {
    renomear: () => renomear(id),
    fixar: async () => { await api('PATCH', `/api/conversas/${id}`, { fixada: !c?.fixada }); if (estado.conversa?.id === id) estado.conversa.fixada = c?.fixada ? 0 : 1; carregarLista() },
    exportar: () => { location.href = `/api/conversas/${id}/exportar` },
    apagar: async () => {
      await api('DELETE', `/api/conversas/${id}`)
      const eraAberta = id === estado.conversaId
      aviso('Conversa na lixeira.', {
        rotulo: 'Desfazer',
        aoTocar: async () => {
          try { await api('POST', `/api/conversas/${id}/restaurar`) } catch (e) { return aviso(`Não deu para restaurar: ${e.message}`) }
          await carregarLista()
          // Se ela estava aberta, volta a abrir; da lista, só reaparece na lista.
          if (eraAberta) location.hash = `#/c/${id}`
        },
      })
      if (id === estado.conversaId) { estado.conversa = null; estado.conversaId = null; location.hash = celular() ? '#/conversas' : '#/' }
      carregarLista()
    },
    fixada: Boolean(c?.fixada),
  }
}

function abrirMenu(item, botao) {
  const id = Number(item.dataset.id)
  const a = acoesDaConversa(id)
  UI.menu(botao, [
    { rotulo: 'Renomear', icone: 'lapis', aoTocar: a.renomear },
    { rotulo: a.fixada ? 'Desafixar' : 'Fixar no topo', icone: 'alvo', aoTocar: a.fixar },
    { rotulo: 'Exportar em Markdown', icone: 'exportar', aoTocar: a.exportar },
    { rotulo: 'Mandar para a lixeira', icone: 'lixeira', perigo: true, aoTocar: a.apagar },
  ])
}

/** Renomear: no lugar, na lista do computador; numa folha no celular (ou com a lista escondida). */
function renomear(id) {
  const item = document.querySelector(`.item[data-id="${id}"]`)
  if (item && !celular()) return renomearInline(item, id)
  const atual = estado.lista.find((x) => x.id === id)?.titulo ?? estado.conversa?.titulo ?? ''
  const campo = document.createElement('input')
  campo.className = 'ui-campo'
  campo.value = atual
  campo.setAttribute('aria-label', 'Nome da conversa')
  campo.enterKeyHint = 'done'
  const corpo = document.createElement('div')
  corpo.className = 'folha-campo'
  corpo.append(campo)
  const salvar = async () => {
    const novo = campo.value.trim()
    if (!novo || novo === atual) return
    await api('PATCH', `/api/conversas/${id}`, { titulo: novo })
    if (id === estado.conversaId && estado.conversa) { estado.conversa.titulo = novo; desenharTitulo() }
    carregarLista()
  }
  const f = UI.folha({ titulo: 'Renomear', corpo, acao: { rotulo: 'Salvar', aoTocar: salvar } })
  campo.addEventListener('keydown', async (e) => { if (e.key === 'Enter') { e.preventDefault(); await salvar(); f.fechar() } })
  setTimeout(() => { campo.focus(); campo.select() }, 50)
}

function renomearInline(item, id) {
  const nome = $('.nome', item)
  const atual = estado.lista.find((x) => x.id === id)?.titulo ?? nome.textContent
  const campo = document.createElement('input')
  campo.value = atual
  campo.className = 'renomear'
  campo.setAttribute('aria-label', 'Novo nome')
  nome.replaceWith(campo)
  campo.focus()
  campo.select()
  let feito = false
  const salvar = async (gravar) => {
    if (feito) return
    feito = true
    const novo = campo.value.trim()
    if (gravar && novo && novo !== atual) {
      await api('PATCH', `/api/conversas/${id}`, { titulo: novo })
      if (id === estado.conversaId && estado.conversa) { estado.conversa.titulo = novo; desenharTitulo() }
    }
    carregarLista()
  }
  campo.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); salvar(true) }
    if (e.key === 'Escape') salvar(false)
  })
  campo.addEventListener('blur', () => salvar(true))
  campo.addEventListener('click', (e) => e.preventDefault())
}

// ---------- conversa ----------

function desenharTitulo() {
  const t = estado.conversa?.titulo ?? 'Nova conversa'
  $('#titulo').textContent = t
  document.title = `${t} · Chat local`
  $('#btn-exportar').hidden = !estado.conversa
  desenharSeletores()
}

/** Modelo e especialista da conversa (ou da próxima, se ela ainda não existe). */
function desenharSeletores() {
  const catalogo = estado.servidor?.plataforma ? (estado.servidor.catalogo ?? []) : []
  const selM = $('#sel-modelo')
  selM.hidden = catalogo.length < 2
  if (!selM.hidden) {
    const padrao = catalogo.find((m) => m.padrao) ?? catalogo[0]
    const escolhido = (estado.conversa ? estado.conversa.modelo : estado.pendente.modelo) || padrao.id
    selM.innerHTML = catalogo.map((m) => `<option value="${esc(m.id)}"${m.id === escolhido ? ' selected' : ''}>${esc(nomeModelo(m.id))}${m.padrao ? '' : ' (rápido)'}</option>`).join('')
  }
  const perfis = estado.ferramentas?.especialistas ?? []
  const selE = $('#sel-especialista')
  selE.hidden = perfis.length < 2
  if (!selE.hidden) {
    const escolhido = (estado.conversa ? estado.conversa.especialista : estado.pendente.especialista) || perfis[0].id
    selE.innerHTML = perfis.map((p) => `<option value="${esc(p.id)}"${p.id === escolhido ? ' selected' : ''} title="${esc(p.descricao)}">${esc(p.nome)}</option>`).join('')
  }
  // Linha pequena embaixo do título (celular): modelo e especialista desta conversa.
  const partes = []
  if (!selM.hidden) partes.push(selM.selectedOptions[0]?.textContent.replace(' (rápido)', '') ?? '')
  if (!selE.hidden && selE.selectedIndex > 0) partes.push(selE.selectedOptions[0]?.textContent ?? '')
  $('#titulo-sub').textContent = partes.filter(Boolean).join(' · ')
}

/** Folha de opções da conversa (toque no título): especialista, modelo, instruções e ações. */
function abrirOpcoesConversa() {
  if (!['chat', 'conversas'].includes(rota().vista)) return
  desenharSeletores()
  const c = estado.conversa
  const corpo = document.createElement('div')
  const check = '<svg class="ui-icone folha-check" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'
  const secaoEscolha = (titulo, sel, descricao) => {
    if (sel.hidden) return ''
    return `<section class="ui-secao"><h3 class="ui-secao-titulo">${titulo}</h3><ul class="ui-lista">${[...sel.options].map((o) => `
      <li><button type="button" class="ui-celula" data-escolher="${sel.id}" data-valor="${esc(o.value)}" aria-pressed="${o.selected}">
        <span class="ui-celula-texto"><span class="ui-celula-titulo">${esc(o.textContent)}</span>${descricao(o) ? `<span class="ui-celula-sub">${esc(descricao(o))}</span>` : ''}</span>
        ${o.selected ? check : ''}</button></li>`).join('')}</ul>${titulo === 'Modelo' ? '<p class="ui-secao-rodape">O modelo rápido responde antes, mas erra mais em código e contas.</p>' : ''}</section>`
  }
  const perfis = estado.ferramentas?.especialistas ?? []
  const temInstrucoes = Boolean((c?.sistema ?? estado.sistemaPendente)?.trim())
  const tile = (cor, icone) => `<span class="ui-tile ui-tile--${cor}">${UI.icone(icone).outerHTML}</span>`
  const seta = '<svg class="ui-icone ui-celula-seta" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>'
  corpo.innerHTML = `
    ${secaoEscolha('Especialista', $('#sel-especialista'), (o) => perfis.find((p) => p.id === o.value)?.descricao ?? '')}
    ${secaoEscolha('Modelo', $('#sel-modelo'), () => '')}
    <section class="ui-secao"><ul class="ui-lista">
      <li><button type="button" class="ui-celula ui-com-tile" data-acao="instrucoes">${tile('indigo', 'instrucoes')}<span class="ui-celula-texto"><span class="ui-celula-titulo">Instruções</span></span><span class="ui-celula-valor">${temInstrucoes ? 'Definidas' : 'Nenhuma'}</span>${seta}</button></li>
      ${c ? `
      <li><button type="button" class="ui-celula ui-com-tile" data-acao="renomear">${tile('azul', 'lapis')}<span class="ui-celula-texto"><span class="ui-celula-titulo">Renomear</span></span></button></li>
      <li><button type="button" class="ui-celula ui-com-tile" data-acao="fixar">${tile('laranja', 'alvo')}<span class="ui-celula-texto"><span class="ui-celula-titulo">${c.fixada ? 'Desafixar' : 'Fixar no topo da lista'}</span></span></button></li>
      <li><button type="button" class="ui-celula ui-com-tile" data-acao="exportar">${tile('verde', 'exportar')}<span class="ui-celula-texto"><span class="ui-celula-titulo">Exportar em Markdown</span></span></button></li>` : ''}
    </ul></section>
    ${c ? '<section class="ui-secao"><ul class="ui-lista"><li><button type="button" class="ui-celula folha-perigo" data-acao="apagar">Mandar para a lixeira</button></li></ul></section>' : ''}`
  const f = UI.folha({ titulo: c ? 'Esta conversa' : 'Nova conversa', corpo })
  corpo.addEventListener('click', (e) => {
    const escolha = e.target.closest('[data-escolher]')
    if (escolha) {
      const sel = $(`#${escolha.dataset.escolher}`)
      sel.value = escolha.dataset.valor
      sel.dispatchEvent(new Event('change'))
      for (const b of corpo.querySelectorAll(`[data-escolher="${sel.id}"]`)) {
        const marcado = b === escolha
        b.setAttribute('aria-pressed', String(marcado))
        b.querySelector('.folha-check')?.remove()
        if (marcado) b.insertAdjacentHTML('beforeend', check)
      }
      return
    }
    const acao = e.target.closest('[data-acao]')?.dataset.acao
    if (!acao) return
    f.fechar()
    if (acao === 'instrucoes') abrirInstrucoes()
    else if (c) acoesDaConversa(c.id)[acao]()
  })
}

function abrirInstrucoes() {
  $('#instrucoes').value = estado.conversa?.sistema ?? estado.sistemaPendente
  $('#dialogo-instrucoes').showModal()
}

/** "+" do compositor no celular: anexar e as chaves de raciocínio e web. */
function abrirMaisCompositor() {
  const temWeb = Boolean(estado.ferramentas?.web)
  const tile = (cor, icone) => `<span class="ui-tile ui-tile--${cor}">${UI.icone(icone).outerHTML}</span>`
  const corpo = document.createElement('div')
  corpo.innerHTML = `
    <section class="ui-secao"><ul class="ui-lista">
      <li><button type="button" class="ui-celula ui-com-tile" data-acao="anexar">${tile('azul', 'anexo')}<span class="ui-celula-texto"><span class="ui-celula-titulo">Anexar arquivo de texto</span><span class="ui-celula-sub">Código, notas, CSV e registros (até 600 KB)</span></span></button></li>
    </ul></section>
    <section class="ui-secao"><h3 class="ui-secao-titulo">Nesta mensagem</h3><ul class="ui-lista">
      <li><label class="ui-celula ui-com-tile">${tile('amarelo', 'lampada')}<span class="ui-celula-texto"><span class="ui-celula-titulo">Raciocínio</span><span class="ui-celula-sub">Pensa antes de responder: acerta mais em coisas difíceis, mas demora bem mais.</span></span>
        <span class="ui-chave"><input type="checkbox" data-espelho="pensar"${$('#pensar').checked ? ' checked' : ''}><span class="ui-chave-trilho"></span></span></label></li>
      <li><label class="ui-celula ui-com-tile">${tile('teal', 'globo')}<span class="ui-celula-texto"><span class="ui-celula-titulo">Web</span><span class="ui-celula-sub">${temWeb ? 'Pesquisa na internet e lê páginas; as fontes aparecem embaixo da resposta.' : 'A busca na web está fora do ar agora.'}</span></span>
        <span class="ui-chave"><input type="checkbox" data-espelho="web"${$('#web').checked ? ' checked' : ''}${temWeb ? '' : ' disabled'}><span class="ui-chave-trilho"></span></span></label></li>
    </ul></section>`
  const f = UI.folha({ titulo: 'Adicionar', corpo })
  corpo.addEventListener('change', (e) => {
    const alvo = e.target.closest('[data-espelho]')
    if (!alvo) return
    const original = $(`#${alvo.dataset.espelho}`)
    original.checked = alvo.checked
    original.dispatchEvent(new Event('change'))
  })
  corpo.querySelector('[data-acao="anexar"]').addEventListener('click', () => { $('#arquivo').click(); f.fechar() })
}

function desenharConversa() {
  desenharTitulo()
  mensagensEl.innerHTML = ''
  const msgs = estado.conversa?.mensagens ?? []
  for (const m of msgs) mensagensEl.append(noMensagem(m))
  if (estado.gerandoEm === estado.conversaId && estado.noStreaming && estado.conversaId) mensagensEl.append(estado.noStreaming)
  $('#vazio').hidden = msgs.length > 0 || estado.gerandoEm === estado.conversaId && Boolean(estado.conversaId)
  marcarUltima()
  atualizarCompositor()
  requestAnimationFrame(() => { rolagem.scrollTop = rolagem.scrollHeight })
}

function metaDe(m) {
  const partes = []
  if (m.modelo) partes.push(nomeModelo(m.modelo).replace(' local', ''))
  if (m.tokens_gerados && m.ms_geracao) partes.push(`${num(m.tokens_gerados / (m.ms_geracao / 1000), 1)} tokens/s`)
  const total = (m.ms_leitura ?? 0) + (m.ms_geracao ?? 0)
  if (total) partes.push(`${num(total / 1000, 1)} s`)
  if (m.pensou) partes.push('com raciocínio')
  return partes.join(' · ')
}

function seloDe(estadoMsg) {
  if (estadoMsg === 'erro') return '<span class="selo erro">erro</span>'
  if (estadoMsg === 'interrompida') return '<span class="selo alerta">interrompida</span>'
  if (estadoMsg === 'cortada') return '<span class="selo alerta">cortada no limite de tamanho</span>'
  return ''
}

const tamanhoDe = (n) => (n >= 1000 ? `${num(n / 1000, n < 10_000 ? 1 : 0)} mil caracteres` : `${n} caracteres`)

function htmlAnexos(anexos, { remover = false } = {}) {
  return (anexos ?? []).map((a, i) => `<span class="anexo"><span title="${esc(a.nome)}">${esc(a.nome)}</span><small>${tamanhoDe((a.texto ?? '').length)}</small>` +
    (remover ? `<button type="button" data-tirar="${i}" title="Tirar" aria-label="Tirar ${esc(a.nome)}">×</button>` : '') + '</span>').join('')
}

const ROTULO_PASSO = { busca: 'Busca na web', pagina: 'Página lida', documentos: 'Documentos consultados', outro: 'Consulta' }
function itemPasso(p) {
  const classe = p.estado === 'rodando' ? 'rodando' : (p.ok === false || p.estado === 'erro') ? 'erro' : ''
  return `<li class="${classe}"><span class="rotulo">${ROTULO_PASSO[p.tipo] ?? ROTULO_PASSO.outro}:</span> ${esc(p.texto)}${classe === 'erro' ? ' (não deu certo)' : ''}</li>`
}
function resumoPassos(passos) {
  const n = (tipo) => passos.filter((p) => p.tipo === tipo).length
  const partes = []
  if (n('busca')) partes.push(n('busca') === 1 ? '1 busca na web' : `${n('busca')} buscas na web`)
  if (n('pagina')) partes.push(n('pagina') === 1 ? '1 página lida' : `${n('pagina')} páginas lidas`)
  if (n('documentos')) partes.push(n('documentos') === 1 ? '1 consulta aos documentos' : `${n('documentos')} consultas aos documentos`)
  return partes.join(', ') || `${passos.length} consultas`
}
function htmlPassos(passos) {
  if (!passos?.length) return ''
  return `<details class="passos"><summary>${esc(resumoPassos(passos))}</summary><ul>${passos.map(itemPasso).join('')}</ul></details>`
}
function htmlFontes(fontes) {
  if (!fontes?.length) return ''
  const itens = fontes.map((f) => {
    if (f.url && /^https?:\/\//i.test(f.url)) {
      let host = ''
      try { host = new URL(f.url).hostname.replace(/^www\./, '') } catch {}
      return `<li><a href="${esc(f.url)}" target="_blank" rel="noopener noreferrer">${esc(f.titulo || f.url)}</a> <small>${esc(host)}</small></li>`
    }
    return `<li>${esc(f.titulo || f.arquivo || 'documento')}${f.arquivo && f.titulo && f.titulo !== f.arquivo ? ` <small>${esc(f.arquivo)}</small>` : ''}</li>`
  }).join('')
  return `<div class="fontes"><span>Fontes</span><ol>${itens}</ol></div>`
}

function noMensagem(m) {
  const no = document.createElement('div')
  no._texto = m.texto
  if (m.papel === 'user') {
    no.className = 'msg usuario'
    no.innerHTML = `<div class="conteudo">${esc(m.texto)}</div>` +
      (m.anexos?.length ? `<div class="anexos">${htmlAnexos(m.anexos)}</div>` : '') +
      `<div class="rodape-msg"><button class="icone" data-acao="copiar" title="Copiar" aria-label="Copiar">${ICONES.copiar}</button></div>`
    return no
  }
  no.className = 'msg assistente'
  const raciocinio = m.raciocinio
    ? `<details class="raciocinio"><summary>Raciocínio</summary><div class="texto-raciocinio">${esc(m.raciocinio)}</div></details>`
    : ''
  no.innerHTML = `${raciocinio}${htmlPassos(m.passos)}<div class="conteudo">${markdown(m.texto)}</div>${htmlFontes(m.fontes)}` +
    `<div class="rodape-msg"><button class="icone" data-acao="copiar" title="Copiar resposta" aria-label="Copiar resposta">${ICONES.copiar}</button>` +
    `<button class="icone" data-acao="refazer" title="Gerar de novo" aria-label="Gerar de novo" hidden>${ICONES.refazer}</button>` +
    `<span class="meta">${esc(metaDe(m))}</span>${seloDe(m.estado)}</div>`
  return no
}

/** Só a última resposta pode ser gerada de novo. */
function marcarUltima() {
  const respostas = mensagensEl.querySelectorAll('.msg.assistente')
  respostas.forEach((no, i) => {
    const b = $('[data-acao="refazer"]', no)
    if (b) b.hidden = i !== respostas.length - 1 || no !== mensagensEl.lastElementChild || estado.gerandoEm !== null
  })
}

function pertoDoFim() { return rolagem.scrollHeight - rolagem.scrollTop - rolagem.clientHeight < 120 }
function rolarSeteEstavaNoFim(estava) { if (estava) rolagem.scrollTop = rolagem.scrollHeight }

function noRespostaEmAndamento() {
  const no = document.createElement('div')
  no.className = 'msg assistente'
  no.innerHTML = `<details class="raciocinio" hidden><summary>Pensando…</summary><div class="texto-raciocinio"></div></details>` +
    `<details class="passos" open hidden><summary>Consultando…</summary><ul></ul></details>` +
    `<div class="conteudo"><span class="digitando"><span></span><span></span><span></span></span></div>` +
    `<div class="rodape-msg"><span class="meta"></span></div>`
  return no
}

// ---------- envio e resposta em tempo real ----------

function atualizarCompositor() {
  const gerandoAqui = estado.gerandoEm !== null && estado.gerandoEm === estado.conversaId
  $('#enviar').hidden = gerandoAqui
  $('#parar').hidden = !gerandoAqui
  $('#enviar').disabled = (!entrada.value.trim() && !estado.anexos.length) || estado.gerandoEm !== null
  const caixaAnexos = $('#anexos')
  caixaAnexos.hidden = !estado.anexos.length
  caixaAnexos.innerHTML = htmlAnexos(estado.anexos, { remover: true })
  entrada.style.height = 'auto'
  entrada.style.height = `${Math.min(entrada.scrollHeight, 240)}px`
}

const webLigada = () => $('#web').checked && Boolean(estado.ferramentas?.web)

async function enviar(texto) {
  texto = texto.trim()
  const anexos = estado.anexos
  if (!texto && !anexos.length) return
  if (estado.gerandoEm !== null) { aviso('Espere a resposta em andamento terminar.'); return }
  const s = estado.servidor
  if (!s?.ligado) { aviso(s?.pausa ? `O modelo está pausado: ${s.pausa}. Ele volta sozinho.` : 'O servidor do modelo não responde. Veja em Andamento.'); return }

  if (!estado.conversaId) {
    try {
      const c = await api('POST', '/api/conversas', { sistema: estado.sistemaPendente, modelo: estado.pendente.modelo, especialista: estado.pendente.especialista })
      estado.sistemaPendente = ''
      estado.pendente = { modelo: '', especialista: '' }
      estado.conversaId = c.id
      estado.conversa = c
      location.hash = `#/c/${c.id}`
    } catch (e) { aviso(e.message); return }
  }
  const noUsuario = noMensagem({ papel: 'user', texto: texto || 'Veja o arquivo anexado.', anexos })
  mensagensEl.append(noUsuario)
  $('#vazio').hidden = true
  entrada.value = ''
  estado.anexos = []
  atualizarCompositor()
  rolagem.scrollTop = rolagem.scrollHeight
  await transmitir(`/api/conversas/${estado.conversaId}/mensagens`, { texto, pensar: $('#pensar').checked, web: webLigada(), anexos }, { noUsuario, texto, anexos })
}

/** Arquivos de texto para a próxima mensagem. Binário (imagem, PDF, planilha) é recusado com o motivo. */
async function anexar(arquivos) {
  for (const f of arquivos) {
    if (estado.anexos.length >= 8) { aviso('No máximo 8 arquivos por mensagem.'); break }
    if (f.size > 600_000) { aviso(`${f.name}: grande demais (${num(f.size / 1000)} KB). O limite é 600 KB por arquivo.`); continue }
    let conteudo = ''
    try { conteudo = await f.text() } catch { aviso(`Não consegui ler ${f.name}.`); continue }
    if (!conteudo.trim()) { aviso(`${f.name}: arquivo vazio.`); continue }
    if (/[\u0000-\u0008\u000e-\u001a]/.test(conteudo.slice(0, 4000))) { aviso(`${f.name}: não é arquivo de texto. Aqui entram código, notas, CSV e registros; PDF e imagem ainda não.`); continue }
    estado.anexos.push({ nome: f.name, texto: conteudo })
  }
  const total = estado.anexos.reduce((n, a) => n + a.texto.length, 0)
  if (total > 150_000) aviso(`Os arquivos somam ${num(total / 1000)} mil caracteres; o limite é 150 mil. Tire algum antes de enviar.`)
  atualizarCompositor()
  entrada.focus()
}

async function regenerar() {
  if (estado.gerandoEm !== null || !estado.conversaId) return
  const ultima = mensagensEl.lastElementChild
  if (ultima?.classList.contains('assistente')) ultima.remove()
  await transmitir(`/api/conversas/${estado.conversaId}/regenerar`, { pensar: $('#pensar').checked, web: webLigada() }, {})
}

async function transmitir(url, corpo, { noUsuario, texto, anexos }) {
  const conversaId = estado.conversaId
  const no = noRespostaEmAndamento()
  mensagensEl.append(no)
  estado.gerandoEm = conversaId
  estado.noStreaming = no
  estado.controle = new AbortController()
  marcarUltima()
  atualizarCompositor()
  rolagem.scrollTop = rolagem.scrollHeight

  const conteudo = $('.conteudo', no)
  const detalhes = $('.raciocinio', no)
  const textoRaciocinio = $('.texto-raciocinio', no)
  const passosVivos = $('.passos', no)
  const passos = []
  let avisoEstado = null
  let resposta = ''
  let raciocinio = ''
  let inicioRaciocinio = null
  let fimRaciocinio = null
  let desenhoPendente = false
  // Sem nenhum pedaço em 4 s: o modelo está lendo uma conversa longa ou atendendo outro pedido (ele faz um por vez).
  const temporizadorFila = setTimeout(() => {
    if (!resposta && !raciocinio && !avisoEstado && !passos.length) conteudo.insertAdjacentHTML('beforeend', '<span class="esperando">Esperando o modelo: ele está lendo a conversa ou atendendo outro pedido.</span>')
  }, 4000)
  const desenharPassos = () => {
    passosVivos.hidden = !passos.length
    $('summary', passosVivos).textContent = passos.some((p) => p.estado === 'rodando') ? 'Consultando…' : resumoPassos(passos)
    $('ul', passosVivos).innerHTML = passos.map(itemPasso).join('')
  }
  const desenhar = () => {
    if (desenhoPendente) return
    desenhoPendente = true
    requestAnimationFrame(() => {
      desenhoPendente = false
      const estava = pertoDoFim()
      if (raciocinio) {
        detalhes.hidden = false
        textoRaciocinio.textContent = raciocinio
        if (!resposta) { detalhes.open = true; textoRaciocinio.scrollTop = textoRaciocinio.scrollHeight }
      }
      if (resposta) {
        if (raciocinio && fimRaciocinio === null) {
          // A resposta começou: o raciocínio fecha e mostra quanto durou.
          fimRaciocinio = Date.now()
          detalhes.open = false
          $('summary', detalhes).textContent = `Raciocínio (${num(Math.max(1, (fimRaciocinio - inicioRaciocinio) / 1000))} s)`
        }
        conteudo.innerHTML = markdown(resposta)
      }
      rolarSeteEstavaNoFim(estava)
    })
  }

  const terminar = (mensagemSalva) => {
    clearTimeout(temporizadorFila)
    estado.gerandoEm = null
    estado.noStreaming = null
    estado.controle = null
    if (mensagemSalva) {
      const final = noMensagem(mensagemSalva)
      no.replaceWith(final)
      if (estado.conversa?.id === conversaId) estado.conversa.mensagens.push(mensagemSalva)
    } else {
      no.remove()
    }
    marcarUltima()
    atualizarCompositor()
    carregarLista()
  }

  let r
  try {
    r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corpo), signal: estado.controle.signal })
  } catch (e) {
    terminar(null)
    aviso(`Sem resposta do chat: ${e.message}`)
    return
  }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}))
    terminar(null)
    // A pergunta não foi gravada: volta para a caixa de texto, com os anexos.
    if (noUsuario) { noUsuario.remove(); entrada.value = texto; if (anexos?.length) estado.anexos = anexos; atualizarCompositor() }
    if (estado.conversa?.mensagens.length === 0) $('#vazio').hidden = false
    aviso(j.erro || `Erro ${r.status}`)
    return
  }

  const leitor = r.body.pipeThrough(new TextDecoderStream()).getReader()
  let resto = ''
  let salva = null
  try {
    for (;;) {
      const { value, done } = await leitor.read()
      if (done) break
      resto += value
      const blocos = resto.split('\n\n')
      resto = blocos.pop() ?? ''
      for (const bloco of blocos) {
        let nome = 'message'
        let dado = ''
        for (const linha of bloco.split('\n')) {
          if (linha.startsWith('event:')) nome = linha.slice(6).trim()
          else if (linha.startsWith('data:')) dado += linha.slice(5).trim()
        }
        let j
        try { j = JSON.parse(dado) } catch { continue }
        if (nome === 'inicio') {
          if (j.mensagemUsuario && estado.conversa?.id === conversaId) estado.conversa.mensagens.push(j.mensagemUsuario)
          if (estado.conversa?.id === conversaId && j.titulo) { estado.conversa.titulo = j.titulo; if (estado.conversaId === conversaId) desenharTitulo() }
          if (j.cortadas > 0) aviso(`${j.cortadas} mensagens antigas não couberam no contexto do modelo e ficaram de fora desta resposta.`)
          $('.meta', no).textContent = nomeModelo(j.modelo)
          carregarLista()
        } else if (nome === 'estado') {
          // Carregando o modelo ou esperando a placa: o aviso fica até o primeiro pedaço chegar.
          avisoEstado = j.texto
          if (!resposta && !raciocinio) {
            $('.esperando', conteudo)?.remove()
            conteudo.insertAdjacentHTML('beforeend', `<span class="esperando">${esc(j.texto)}</span>`)
          }
        } else if (nome === 'passo') {
          const estava = pertoDoFim()
          const aberto = passos.findLast((p) => p.estado === 'rodando' && p.tipo === j.tipo && p.texto === j.texto)
          if (aberto) aberto.estado = j.estado
          else passos.push(j)
          desenharPassos()
          rolarSeteEstavaNoFim(estava)
        } else if (nome === 'delta') {
          if (j.t === 'raciocinio') { raciocinio += j.d; inicioRaciocinio ??= Date.now() } else resposta += j.d
          desenhar()
        } else if (nome === 'fim' || nome === 'erro') {
          salva = j.mensagem
          if (nome === 'erro') aviso(j.erro)
        }
      }
    }
  } catch (e) {
    if (e.name !== 'AbortError') aviso(`A conexão caiu: ${e.message}`)
  }
  terminar(salva)
}

async function parar() {
  if (estado.gerandoEm === null) return
  try { await api('POST', `/api/conversas/${estado.gerandoEm}/parar`) } catch { estado.controle?.abort() }
}

// ---------- estado do servidor ----------

async function atualizarEstado() {
  try {
    const e = await api('GET', '/api/estado')
    estado.servidor = e.servidor
    estado.processos = e.processos
    estado.ferramentas = e.ferramentas ?? null
  } catch {
    estado.servidor = { ligado: false }
  }
  const s = estado.servidor
  // Na plataforma o modelo carrega sozinho: "pronto" é poder mandar mensagem, com ou sem modelo na placa.
  const naPlaca = s.plataforma ? (s.carregados ?? []).find((m) => m.fase === 'pronto') : null
  const carregando = s.plataforma ? (s.carregados ?? []).find((m) => m.fase !== 'pronto') : null
  let ponto = 'desligado'
  let texto = 'Modelo fora do ar'
  if (s.plataforma && s.pausa) { ponto = 'pausado'; texto = 'Modelo pausado' }
  else if (s.plataforma && s.espera) { ponto = 'pausado'; texto = 'Esperando a placa' }
  else if (naPlaca) { ponto = 'ligado'; texto = `${nomeModelo(naPlaca.id)} na placa` }
  else if (carregando) { ponto = 'pausado'; texto = `Carregando ${nomeModelo(carregando.id)}…` }
  else if (s.plataforma && s.ligado) { ponto = 'pronto'; texto = 'Modelo pronto (carrega ao usar)' }
  else if (s.ligado) { ponto = 'ligado'; texto = `${nomeModelo(s.modelo)} pronto` }
  $('#status-ponto').className = `ponto ${ponto}`
  $('#status-texto').textContent = texto
  $('#modelo-atual').textContent = naPlaca ? nomeModelo(naPlaca.id) : (!s.plataforma && s.ligado ? nomeModelo(s.modelo) : '')
  // A chave Web só funciona com a busca no ar.
  const temWeb = Boolean(estado.ferramentas?.web)
  $('#chave-web').classList.toggle('indisponivel', !temWeb)
  $('#web').disabled = !temWeb
  $('#chave-web').title = temWeb
    ? 'Web: o modelo pode pesquisar na internet e ler páginas para responder. As fontes aparecem embaixo da resposta.'
    : 'A busca na web está fora do ar (o SearXNG deste PC não respondeu). Veja em Andamento.'
  if (rota().vista === 'chat') desenharSeletores()
  const faixa = $('#faixa')
  if (s.plataforma && s.pausa) {
    faixa.hidden = false
    faixa.className = 'faixa alerta'
    faixa.textContent = `O modelo está pausado: ${s.pausa}. Ele volta sozinho.`
  } else if (s.plataforma && s.espera) {
    faixa.hidden = false
    faixa.className = 'faixa'
    faixa.textContent = `Esperando a placa: ${s.espera}. A sua mensagem entra assim que ela ficar livre.`
  } else if (!s.ligado) {
    faixa.hidden = false
    faixa.className = 'faixa alerta'
    faixa.innerHTML = 'O servidor do modelo não responde. <a href="#/andamento">Ver em Andamento</a>'
  } else if (estado.processos?.provaRodando && s.url === 'http://127.0.0.1:8080') {
    faixa.hidden = false
    faixa.className = 'faixa'
    faixa.innerHTML = 'A prova dos agentes está usando o modelo agora. Uma mensagem aqui entra na fila, atrasa a prova e mexe nos tempos medidos. <a href="#/andamento">Ver a prova</a>'
  } else {
    faixa.hidden = true
  }
}

// ---------- andamento ----------

/** Barra de proporção; `alertaAcimaDe` pinta de laranja quando passa do limite (memória da placa). */
function barra(valor, total, alertaAcimaDe = Infinity) {
  const pct = total ? Math.min(100, (valor / total) * 100) : 0
  return `<div class="barra${pct > alertaAcimaDe ? ' cheia' : ''}"><span style="width:${pct.toFixed(1)}%"></span></div>`
}

function cartoesAndamento(a) {
  const s = a.servidor
  const p = a.placa
  const proc = a.processos ?? {}
  const servidor = s.plataforma ? cartaoPlataforma(s) : `<div class="cartao"><h3>Modelo de texto</h3>
    <div class="grande">${s.ligado ? esc(nomeModelo(s.modelo)) : 'Fora do ar'}</div>
    <div class="detalhe">${s.ligado ? `Contexto de ${num(s.contexto ?? 0)} tokens · ${esc(s.url)} (servidor solto, sem a plataforma)` : `A plataforma não responde em ${esc(s.url)}. Ela sobe pelo Agendador do Windows: veja com servicos\\servico.ps1.`}</div></div>`
  const web = `<div class="cartao"><h3>Busca na web</h3>
    <div class="grande">${a.ferramentas?.web ? 'No ar' : 'Fora do ar'}</div>
    <div class="detalhe">${a.ferramentas?.web ? 'SearXNG deste PC. Ligue a chave Web na conversa para o modelo pesquisar e ler páginas.' : 'O SearXNG (Docker) não respondeu. Com o Docker aberto: busca\\subir.ps1.'}</div></div>`
  const placa = p ? `<div class="cartao"><h3>Placa de vídeo</h3>
    <div class="grande">${num(p.usadaMiB / 1024, 1)} de ${num(p.totalMiB / 1024, 1)} GB</div>
    ${barra(p.usadaMiB, p.totalMiB, 90)}
    <div class="detalhe">${esc(p.nome)} · uso ${num(p.usoPct)}%</div></div>`
    : '<div class="cartao"><h3>Placa de vídeo</h3><div class="detalhe">Não consegui ler (nvidia-smi).</div></div>'
  const oll = a.ollama
  const ollama = `<div class="cartao"><h3>Ollama (assistente pessoal)</h3>
    <div class="grande">${oll.ligado ? 'Ligado' : 'Desligado'}</div>
    <div class="detalhe">${oll.ligado ? (oll.modelos.length ? oll.modelos.map((m) => `${esc(m.nome)} (${num(m.vramMiB / 1024, 1)} GB na placa)`).join(', ') : 'Nenhum modelo carregado agora.') : 'O assistente usa regras fixas enquanto ele estiver fora.'}</div></div>`
  const agora = `<div class="cartao"><h3>Agora</h3>
    <div class="grande">${proc.jogo ? 'Jogo aberto' : proc.provaRodando ? 'Prova rodando' : 'Livre'}</div>
    <div class="detalhe">${proc.jogo ? `${esc(proc.jogo)}: o modelo sai da placa e volta sozinho um minuto depois de o jogo fechar.` : proc.provaRodando ? 'A prova dos agentes está com a placa.' : 'Nenhum jogo nem prova em andamento.'}</div></div>`
  return `<div class="cartoes">${servidor}${placa}${ollama}${web}${agora}</div>`
}

/** O modelo de texto pela plataforma: o que está na placa, por que está pausado e os botões de carregar. */
function cartaoPlataforma(s) {
  const naPlaca = (s.carregados ?? []).find((m) => m.fase === 'pronto')
  const carregando = (s.carregados ?? []).find((m) => m.fase !== 'pronto')
  const ctx = (id) => s.catalogo.find((m) => m.id === id)?.ctx
  let grande = 'Pronto, fora da placa'
  let detalhe = 'O modelo carrega sozinho na primeira mensagem (20 a 40 segundos) e sai depois de 30 minutos sem uso.'
  if (s.pausa) { grande = 'Pausado'; detalhe = `${s.pausa}. Volta sozinho.` }
  else if (s.espera) { grande = 'Esperando a placa'; detalhe = `${s.espera}. Os pedidos novos esperam; o que estava em andamento termina.` }
  else if (naPlaca) { grande = nomeModelo(naPlaca.id); detalhe = `Na placa, contexto de ${num(ctx(naPlaca.id) ?? 0)} tokens. Sai sozinho depois de 30 minutos sem uso.` }
  else if (carregando) { grande = `Carregando ${nomeModelo(carregando.id)}…`; detalhe = 'Leva de 20 a 40 segundos.' }
  const botoes = s.doChat ? s.catalogo.filter((m) => m.id !== naPlaca?.id && m.id !== carregando?.id)
    .map((m) => `<button class="${m.padrao ? 'primario' : 'secundario'}" data-servidor="ligar" data-modelo="${esc(m.id)}"${s.pausa ? ' disabled' : ''}>Carregar ${esc(nomeModelo(m.id).replace('Qwen ', ''))}</button>`).join('') +
    (naPlaca ? '<button class="secundario" data-servidor="desligar">Tirar da placa</button>' : '') : ''
  return `<div class="cartao"><h3>Modelo de texto</h3>
    <div class="grande">${esc(grande)}</div>
    <div class="detalhe">${esc(detalhe)}</div>
    <div class="botoes">${botoes}</div></div>`
}

/** Motor (llama.cpp): a build em uso e o que o ciclo de melhoria concluiu, com promover e desfazer. */
function secaoMotor(c) {
  if (!c) return ''
  const u = c.ultimo
  const quando = u ? new Date(u.quando).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : null
  const botoes = !c.podeTrocar ? '' : [
    u?.situacao === 'passou' && u.build ? `<button class="primario" data-motor="promover" data-build="${esc(u.build)}">Usar a build ${esc(u.build)}</button>` : '',
    c.desfazer ? `<button class="secundario" data-motor="desfazer">Voltar para a ${esc(c.desfazer.para)}</button>` : '',
  ].join(' ')
  return `<section class="secao"><h3>Motor do modelo (llama.cpp)</h3>
    <p class="sub">Em uso: build ${esc(c.emUso ?? '?')}. Uma build nova só vira padrão depois de medir igual ou melhor que a atual neste PC (velocidade num agente e a prova rápida, as duas na mesma sessão).
    ${c.automatico ? `O ciclo roda sozinho todo dia às ${c.hora}h, com a placa livre.` : 'O ciclo roda quando você manda: <code>node plataforma\\ciclo.mjs</code>.'}</p>
    <p>${u ? `<strong>Último ciclo (${quando}):</strong> ${esc(u.detalhe)}` : 'O ciclo ainda não rodou.'}</p>
    ${botoes ? `<div class="botoes">${botoes}</div>` : ''}</section>`
}

/** Especialistas: os documentos locais que cada um consulta, com reindexar, adicionar e tirar. */
function secaoEspecialistas(lista) {
  if (!lista?.length) return ''
  const linhas = lista.map((p) => {
    const arquivos = (p.lista ?? []).filter((x) => x.removivel)
    return `<tr data-perfil="${esc(p.id)}">
      <td class="quebra"><strong>${esc(p.nome)}</strong><br><small class="detalhe">${esc(p.descricao)}</small>
        ${arquivos.length ? `<details><summary class="detalhe">${arquivos.length} ${arquivos.length === 1 ? 'arquivo seu' : 'arquivos seus'}</summary><ul class="docs-lista">${arquivos.map((x) => `<li><span>${esc(x.nome)}</span><button type="button" data-doc-tirar="${esc(x.nome)}" title="Tirar este arquivo">tirar</button></li>`).join('')}</ul></details>` : ''}</td>
      <td class="num">${num(p.arquivos)}</td>
      <td class="num">${num(p.pedacos)}</td>
      <td>${p.indexadoEm ? new Date(p.indexadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—'}</td>
      <td>${p.id === 'geral' ? '' : `<button class="secundario" data-doc-adicionar>Adicionar arquivo</button> <button class="secundario" data-doc-indexar>Reindexar</button>`}</td></tr>`
  }).join('')
  return `<section class="secao"><h3>Especialistas e documentos locais</h3>
    <p class="sub">Cada especialista é o mesmo modelo com outras instruções e uma coleção de documentos deste PC, que ele consulta antes de responder e cita como fonte. Escolha o especialista no alto da conversa. Formatos aceitos: Markdown, texto, HTML, código e PDF.</p>
    <div class="tabela-wrap"><table class="dados"><thead><tr><th>Especialista</th><th class="num">Arquivos</th><th class="num">Trechos</th><th>Indexado em</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>
    <input type="file" id="doc-arquivo" multiple hidden></section>`
}

// Os dois modelos de texto que o chat liga, com o que foi medido neste PC em 15/12/2026 (ia-local/README.md):
// prova rápida (12 funções corrigidas por teste, 3 rodadas; 8 pedidos de ferramenta, 3 vezes) e velocidade pelo
// llama-server com contexto de 64 mil tokens e raciocínio desligado. gera/le = [contexto cheio, contexto vazio], em tokens por segundo.
const MODELOS_DE_TEXTO = [
  { id: '35b', nome: 'Qwen 3.6 35B-A3B', recomendado: true, tipo: 'Especialistas (MoE): parte na placa, parte na memória', codigo: 83, ferramentas: '24 de 24', gera: [23, 31], le: [950, 1490], placa: 'pico de 5,8 GB na placa', disco: '16,6 GB', bom: 'O dia a dia: código, textos longos e perguntas difíceis.' },
  { id: '9b', nome: 'Qwen 3.5 9B', tipo: 'Modelo menor, inteiro na placa', codigo: 47, ferramentas: '24 de 24', gera: [30, 40], le: [1117, 1843], placa: 'cabe inteiro na placa (pico não medido)', disco: '6,6 GB', bom: 'Resposta curta e rápida. Erra bem mais em código.' },
]

/** Qual modelo de texto ligar: acerto, velocidade e quanto uma resposta demora. */
function secaoModelosDeTexto() {
  const linhas = MODELOS_DE_TEXTO.map((m) => `<tr>
    <td><div class="e-nome"><strong>${esc(m.nome)}</strong>${m.recomendado ? '<span class="selo ok">recomendado</span>' : ''}</div><small class="detalhe">${esc(m.tipo)} · ${esc(m.disco)} em disco · ${esc(m.placa)}</small></td>
    <td><div class="acerto">${barra(m.codigo, 100)}<span>${m.codigo}%</span></div></td>
    <td class="num">${m.gera[0]} a ${m.gera[1]}</td>
    <td class="num">${num(m.le[0])} a ${num(m.le[1])}</td>
    <td class="num">${Math.round(500 / m.gera[1])} a ${Math.round(500 / m.gera[0])} s</td>
    <td class="e-quebra">${esc(m.bom)}</td></tr>`).join('')
  return `<section class="secao"><h3>Modelos de texto: qual ligar</h3>
    <div class="tabela-wrap"><table class="dados e-tabela"><thead><tr><th>Modelo</th><th>Acerto em código</th><th class="num">Escreve (tokens/s)</th><th class="num">Lê (tokens/s)</th><th class="num">Resposta de 500 tokens</th><th>Melhor para</th></tr></thead><tbody>${linhas}</tbody></table></div>
    <p class="sub">Medido neste PC em 15/12/2026, com contexto de 64 mil tokens e raciocínio desligado. Nos pedidos que exigem chamar uma ferramenta, os dois acertaram 24 de 24. A velocidade cai conforme a conversa enche o contexto: o número menor é com ele cheio. Com o raciocínio ligado, o 35B levou de 80 a 300 segundos por tarefa difícil, com acerto parecido (uma rodada só).</p></section>`
}

function secaoEtapas(etapas) {
  if (!etapas.length) return ''
  const rotulo = { feito: 'feito', andamento: 'em andamento', proxima: 'próxima', futuro: 'depois' }
  return `<section class="secao"><h3>Etapas</h3><ol class="etapas">${etapas.map((e, i) => `
    <li class="${esc(e.estado)}"><span class="marcador">${e.estado === 'feito' ? '✓' : i + 1}</span>
      <div><span class="nome">${esc(e.titulo)}</span><span class="estado">${rotulo[e.estado] ?? ''}</span>
      <div class="resumo">${esc(e.resumo)}</div></div></li>`).join('')}</ol></section>`
}

function secaoProvas(provas, rodando) {
  if (!provas.length) return ''
  const escolhida = provas.find((p) => p.nome === estado.provaEscolhida) ?? provas[0]
  const emAndamento = rodando && escolhida === provas[0]
  const feitas = escolhida.resultados.length
  const total = escolhida.total
  const varias = escolhida.repeticoes > 1
  const nomeAgente = (a) => esc(NOMES_AGENTE[a] ?? a)
  const nomeTarefa = (r) => esc(r.nomeTarefa ?? NOMES_TAREFA[r.tarefa] ?? r.tarefa)
  const seletor = provas.length > 1
    ? `<select id="prova-escolha" aria-label="Escolher a prova">${provas.map((p) => `<option value="${esc(p.nome)}"${p === escolhida ? ' selected' : ''}>${esc(p.nome)}</option>`).join('')}</select>`
    : ''
  const resumo = escolhida.resumo.map((r) => `<div class="cartao"><h3>${nomeAgente(r.agente)}</h3>
      <div class="grande">${r.passou} de ${r.total}</div>${barra(r.passou, r.total)}
      <div class="detalhe">${r.estrito < r.passou ? `${r.estrito} também com os tipos certos (typecheck) · ` : ''}mediana de ${num(r.medianaSegundos)} s por tarefa${Number.isFinite(r.medianaGerados) ? ` · ${num(r.medianaGerados)} tokens gerados` : ''}</div></div>`).join('')
  // Com várias rodadas: uma linha por tarefa, uma coluna por agente ("2 de 3 · 210 s").
  const celula = (c) => {
    if (!c || !c.rodadas) return '<td class="num">—</td>'
    const classe = c.passou === c.rodadas ? 'passou' : c.passou === 0 ? 'falhou' : 'parcial'
    return `<td class="num"><span class="${classe}">${c.passou} de ${c.rodadas}</span> · ${num(c.medianaSegundos)} s</td>`
  }
  const grade = varias && escolhida.tarefas.length
    ? `<div class="tabela-wrap"><table class="dados"><thead><tr><th>Tarefa</th>${escolhida.ids.map((a) => `<th class="num">${nomeAgente(a)}</th>`).join('')}</tr></thead><tbody>
        ${escolhida.tarefas.map((t) => `<tr><td>${esc(t.nome)}</td>${escolhida.ids.map((a) => celula(t.porAgente[a])).join('')}</tr>`).join('')}</tbody></table></div>`
    : ''
  const linhas = escolhida.resultados.map((r) => `<tr>
      <td>${nomeAgente(r.agente)}</td>
      <td>${nomeTarefa(r)}</td>${varias ? `<td class="num">${r.rep}</td>` : ''}
      <td class="${r.ok ? 'passou' : 'falhou'}"${r.reavaliacao ? ` title="${esc(r.reavaliacao)}"` : ''}>${r.ok ? (r.okEstrito ? 'Passou' : 'Passou (tipos com erro)') : r.reavaliacao ? 'Reprovado na revisão' : (r.estourouTempo ? 'Estourou o tempo' : 'Falhou')}</td>
      <td class="num">${num(r.segundos)} s</td>
      <td class="num">${Number.isFinite(r.tokensGerados) ? num(r.tokensGerados) : '—'}</td>
      <td>${r.suspeito?.length ? `<span class="falhou">${esc(r.suspeito.join(', '))}</span>` : ''}</td></tr>`).join('')
  const tabela = linhas
    ? `<div class="tabela-wrap"><table class="dados"><thead><tr><th>Agente</th><th>Tarefa</th>${varias ? '<th class="num">Rodada</th>' : ''}<th>Resultado</th><th class="num">Tempo</th><th class="num">Tokens gerados</th><th></th></tr></thead><tbody>${linhas}</tbody></table></div>`
    : '<p class="sub">Esperando a primeira tarefa terminar.</p>'
  const descricao = `${esc(escolhida.agentes.join(', '))} com o ${esc(nomeModelo(escolhida.modelo))}${escolhida.raciocinio === 'on' ? ', raciocínio ligado' : ''}.
      ${escolhida.conjunto === 'dificil' ? 'Tarefas difíceis' : 'Tarefas'} do assistente pessoal${varias ? `, ${escolhida.repeticoes} rodadas de cada` : ''}, corrigidas por testes escondidos do agente.`
  return `<section class="secao"><div class="secao-cabeca"><div><h3>Prova dos agentes de código</h3>
      <p class="sub">${descricao}
      ${emAndamento ? `<strong>Rodando: ${feitas}${total ? ` de ${total}` : ''} concluídas.</strong>` : `${feitas} execuções.`}</p></div>${seletor}</div>
    ${resumo ? `<div class="resumo-agentes">${resumo}</div>` : ''}
    ${grade}
    ${varias && linhas ? `<details class="execucoes"><summary>Todas as ${feitas} execuções</summary>${tabela}</details>` : tabela}
  </section>`
}

function secaoProvaRapida(lista) {
  if (!lista.length) return ''
  const linhas = lista.map((p) => `<tr>
      <td>${esc(p.rotulo)}${p.pensar ? ' (com raciocínio)' : ''}</td>
      <td>${new Date(p.inicio).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</td>
      <td class="num">${p.ferramentas ? `${p.ferramentas.ok}/${p.ferramentas.total}` : '—'}</td>
      <td class="num">${p.codigo ? `${p.codigo.ok}/${p.codigo.total} (${num((p.codigo.ok / p.codigo.total) * 100)}%)` : '—'}</td>
      <td class="num">${p.codigo ? `${num(p.codigo.segundos)} s` : '—'}</td></tr>`).join('')
  return `<section class="secao"><h3>Prova rápida do modelo (etapa 0)</h3>
    <p class="sub">Chamada de ferramentas e 12 exercícios de código, sem agente. Mostra a força do modelo puro.</p>
    <div class="tabela-wrap"><table class="dados"><thead><tr><th>Modelo</th><th>Quando</th><th class="num">Ferramentas</th><th class="num">Código</th><th class="num">Tempo do código</th></tr></thead><tbody>${linhas}</tbody></table></div></section>`
}

async function desenharAndamento() {
  const vista = $('#vista-andamento')
  if (!vista.innerHTML) vista.innerHTML = '<div class="pagina-conteudo"><p class="sub">Carregando…</p></div>'
  // Com um seletor de arquivo ou um detalhe aberto, redesenhar atrapalha: espera a próxima volta.
  if (estado.andamentoOcupado) return
  let a
  let especialistas = []
  try { [a, especialistas] = await Promise.all([api('GET', '/api/andamento'), api('GET', '/api/especialistas').catch(() => [])]) } catch (e) { vista.innerHTML = `<div class="pagina-conteudo"><p class="sub">${esc(e.message)}</p></div>`; return }
  if (rota().vista !== 'andamento') return
  const abertos = new Set([...vista.querySelectorAll('tr[data-perfil] details[open]')].map((d) => d.closest('tr').dataset.perfil))
  const rolagemAntes = vista.scrollTop
  vista.innerHTML = `<div class="pagina-conteudo">
    <div><h2>Andamento</h2><p class="sub">O que já foi provado neste PC e o que está rodando agora. Atualiza a cada 15 segundos.</p></div>
    ${cartoesAndamento(a)}
    ${secaoModelosDeTexto()}
    ${secaoEspecialistas(especialistas)}
    ${secaoMotor(a.ciclo)}
    ${secaoProvas(a.provasDeAgente, a.processos?.provaRodando)}
    ${secaoEtapas(a.etapas)}
    ${secaoProvaRapida(a.provaRapida)}
    <p class="sub">Conversas guardadas em ${esc(a.banco)}.</p>
  </div>`
  for (const id of abertos) { const d = vista.querySelector(`tr[data-perfil="${CSS.escape(id)}"] details`); if (d) d.open = true }
  vista.scrollTop = rolagemAntes
}

$('#vista-andamento').addEventListener('change', (e) => {
  if (e.target.id === 'prova-escolha') { estado.provaEscolhida = e.target.value; desenharAndamento() }
})
$('#vista-andamento').addEventListener('click', async (e) => {
  const perfil = e.target.closest('tr[data-perfil]')?.dataset.perfil
  if (perfil && e.target.closest('[data-doc-adicionar]')) {
    estado.perfilDoEnvio = perfil
    estado.andamentoOcupado = true
    setTimeout(() => { estado.andamentoOcupado = false }, 60_000) // se a pessoa cancelar a escolha do arquivo
    return $('#doc-arquivo').click()
  }
  if (perfil && e.target.closest('[data-doc-indexar]')) {
    const b = e.target.closest('button')
    b.disabled = true
    b.textContent = 'Indexando…'
    try {
      const r = await api('POST', `/api/especialistas/${encodeURIComponent(perfil)}/indexar`)
      aviso(r.ok ? 'Documentos indexados.' : r.erro)
    } catch (err) { aviso(err.message) }
    return desenharAndamento()
  }
  const tirar = e.target.closest('[data-doc-tirar]')
  if (perfil && tirar) {
    if (!confirm(`Tirar "${tirar.dataset.docTirar}" dos documentos deste especialista? O arquivo é apagado da pasta dele.`)) return
    try {
      const r = await fetch(`/api/especialistas/${encodeURIComponent(perfil)}/documentos/${encodeURIComponent(tirar.dataset.docTirar)}`, { method: 'DELETE' }).then((x) => x.json())
      aviso(r.ok ? 'Arquivo tirado.' : r.erro)
    } catch (err) { aviso(err.message) }
    return desenharAndamento()
  }
  const motor = e.target.closest('[data-motor]')
  if (motor) {
    const promover = motor.dataset.motor === 'promover'
    if (!confirm(promover ? `Passar a usar a build ${motor.dataset.build}? O modelo sai da placa e carrega de novo no próximo pedido. Dá para voltar depois.` : 'Voltar para a build anterior?')) return
    motor.disabled = true
    try {
      const r = await api('POST', `/api/motor/${motor.dataset.motor}`, { build: motor.dataset.build })
      aviso(r.ok ? (promover ? 'Build trocada.' : 'Build anterior de volta.') : r.erro)
    } catch (err) { aviso(err.message) }
    return desenharAndamento()
  }
  const b = e.target.closest('[data-servidor]')
  if (!b) return
  b.disabled = true
  const acao = b.dataset.servidor
  if (acao === 'ligar') b.textContent = 'Carregando… (20 a 40 s)'
  try {
    const r = await api('POST', `/api/servidor/${acao}`, { modelo: b.dataset.modelo })
    aviso(r.ok ? (acao === 'ligar' ? 'Modelo na placa.' : 'Modelo fora da placa.') : r.erro)
  } catch (err) { aviso(err.message) }
  await atualizarEstado()
  desenharAndamento()
})
$('#vista-andamento').addEventListener('change', async (e) => {
  if (e.target.id !== 'doc-arquivo') return
  const perfil = estado.perfilDoEnvio
  const arquivos = [...e.target.files]
  estado.andamentoOcupado = false
  if (!perfil || !arquivos.length) return
  let certos = 0
  for (const f of arquivos) {
    try {
      const r = await fetch(`/api/especialistas/${encodeURIComponent(perfil)}/documentos?nome=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: f }).then((x) => x.json())
      if (r.ok) certos += 1
      else aviso(`${f.name}: ${r.erro}`)
    } catch (err) { aviso(`${f.name}: ${err.message}`) }
  }
  if (certos) aviso(certos === 1 ? 'Arquivo adicionado e indexado.' : `${certos} arquivos adicionados e indexados.`)
  desenharAndamento()
})

// ---------- lixeira ----------

async function desenharLixeira() {
  const vista = $('#vista-lixeira')
  const itens = await api('GET', '/api/lixeira').catch(() => [])
  vista.innerHTML = `<div class="pagina-conteudo">
    <div><h2>Lixeira</h2><p class="sub">Conversas apagadas ficam aqui até você apagar de vez.</p></div>
    ${itens.length ? `<ul class="ui-lista lixeira-lista">${itens.map((c) => `
      <li><div class="ui-celula lixeira-item" data-id="${c.id}">
        <span class="ui-celula-texto"><span class="ui-celula-titulo">${esc(c.titulo)}</span>
          <span class="ui-celula-sub">${c.mensagens} ${c.mensagens === 1 ? 'mensagem' : 'mensagens'} · apagada em ${new Date(c.apagada).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span></span>
        <span class="botoes"><button class="secundario" data-acao="restaurar">Restaurar</button>
        <button class="perigo-btn" data-acao="apagar-de-vez">Apagar de vez</button></span></div></li>`).join('')}</ul>`
    : `<div class="ui-vazio">${UI.icone('lixeira').outerHTML}<p class="ui-vazio-titulo">A lixeira está vazia</p><p>As conversas que você apagar aparecem aqui.</p></div>`}
  </div>`
}

$('#vista-lixeira').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-acao]')
  if (!b) return
  const id = Number(b.closest('.lixeira-item').dataset.id)
  if (b.dataset.acao === 'restaurar') { await api('POST', `/api/conversas/${id}/restaurar`); aviso('Conversa restaurada.') }
  if (b.dataset.acao === 'apagar-de-vez') {
    if (!confirm('Apagar esta conversa de vez? Não dá para desfazer.')) return
    await api('POST', `/api/conversas/${id}/apagar-de-vez`)
    aviso('Conversa apagada de vez.')
  }
  desenharLixeira()
  carregarLista()
})

// ---------- eventos ----------

$('#compositor').addEventListener('submit', (e) => { e.preventDefault(); enviar(entrada.value) })
entrada.addEventListener('input', atualizarCompositor)
entrada.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); enviar(entrada.value) }
})
$('#parar').addEventListener('click', parar)
$('#anexar').addEventListener('click', () => (celular() ? abrirMaisCompositor() : $('#arquivo').click()))
$('#arquivo').addEventListener('change', async (e) => { await anexar([...e.target.files]); e.target.value = '' })
$('#anexos').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tirar]')
  if (!b) return
  estado.anexos.splice(Number(b.dataset.tirar), 1)
  atualizarCompositor()
})
// Soltar arquivos em cima da caixa de mensagem também anexa.
const compositor = $('#compositor')
compositor.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); compositor.classList.add('soltar') } })
compositor.addEventListener('dragleave', () => compositor.classList.remove('soltar'))
compositor.addEventListener('drop', (e) => {
  compositor.classList.remove('soltar')
  if (!e.dataTransfer?.files?.length) return
  e.preventDefault()
  anexar([...e.dataTransfer.files])
})
// A escolha vale na hora (o seletor pode ser redesenhado enquanto o servidor grava) e volta se a gravação falhar.
async function escolherDaConversa(campo, valor, mensagem) {
  if (!estado.conversa) { estado.pendente[campo] = valor; desenharSeletores(); return }
  const c = estado.conversa
  const anterior = c[campo]
  c[campo] = valor
  desenharSeletores()
  try { await api('PATCH', `/api/conversas/${c.id}`, { [campo]: valor }); aviso(mensagem) } catch (err) { c[campo] = anterior; desenharSeletores(); aviso(err.message) }
}
$('#sel-modelo').addEventListener('change', (e) => escolherDaConversa('modelo', e.target.value, `Esta conversa passa a usar o ${nomeModelo(e.target.value)}.`))
$('#sel-especialista').addEventListener('change', (e) => escolherDaConversa('especialista', e.target.value, `Especialista desta conversa: ${e.target.selectedOptions[0]?.textContent ?? ''}.`))
function novaConversa() {
  estado.sistemaPendente = ''
  estado.pendente = { modelo: '', especialista: '' }
  if (location.hash === '#/' || location.hash === '') { abrirConversa(null); entrada.focus() } else location.hash = '#/'
}
$('#nova').addEventListener('click', novaConversa)
$('#nova-topo').addEventListener('click', novaConversa)
$('#sugestoes').addEventListener('click', (e) => {
  const b = e.target.closest('button')
  if (!b) return
  entrada.value = b.textContent
  atualizarCompositor()
  entrada.focus()
})
mensagensEl.addEventListener('click', (e) => {
  const codigo = e.target.closest('.copiar-codigo')
  if (codigo) return copiar($('pre code', codigo.closest('.bloco-codigo')).textContent, codigo)
  const b = e.target.closest('button[data-acao]')
  if (!b) return
  const no = b.closest('.msg')
  if (b.dataset.acao === 'copiar') copiar(no._texto ?? $('.conteudo', no).innerText, b)
  if (b.dataset.acao === 'refazer') regenerar()
})

let temporizadorBusca = null
$('#busca').addEventListener('input', () => { clearTimeout(temporizadorBusca); temporizadorBusca = setTimeout(carregarLista, 250) })
$('#lista').addEventListener('click', (e) => {
  const d = e.target.closest('[data-deslize]')
  if (d) {
    e.preventDefault()
    const item = d.closest('.item')
    fecharDeslize()
    const acoes = acoesDaConversa(Number(item.dataset.id))
    return d.dataset.deslize === 'apagar' ? acoes.apagar() : acoes.fixar()
  }
  // Tocar numa conversa aberta pelo deslizar só fecha as ações.
  const item = e.target.closest('.item')
  if (item && item === itemDeslizado) { e.preventDefault(); return fecharDeslize() }
  const mais = e.target.closest('.mais')
  if (mais) { e.preventDefault(); abrirMenu(mais.closest('.item'), mais) }
})

// Deslizar uma conversa para a esquerda (celular) mostra Fixar e Lixeira, como no Mensagens.
const DESLIZE_ABERTO = -156
let deslize = null
let itemDeslizado = null
function fecharDeslize(exceto) {
  if (!itemDeslizado || itemDeslizado === exceto) return
  itemDeslizado.style.removeProperty('--dx')
  itemDeslizado = null
}
$('#lista').addEventListener('touchstart', (e) => {
  const item = e.target.closest('.item')
  if (!celular() || !item || e.target.closest('.deslize, input') || e.touches.length > 1) return
  fecharDeslize(item)
  const t = e.touches[0]
  deslize = { item, x0: t.clientX, y0: t.clientY, dx: 0, horizontal: null, base: item === itemDeslizado ? DESLIZE_ABERTO : 0 }
}, { passive: true })
$('#lista').addEventListener('touchmove', (e) => {
  if (!deslize) return
  const t = e.touches[0]
  const mx = t.clientX - deslize.x0
  const my = t.clientY - deslize.y0
  // Decide a direção nos primeiros pixels: vertical é rolagem da lista e fica com o navegador.
  if (deslize.horizontal === null && Math.hypot(mx, my) > 8) deslize.horizontal = Math.abs(mx) > Math.abs(my) * 1.2
  if (!deslize.horizontal) return
  e.preventDefault()
  deslize.item.classList.add('deslizando')
  let dx = Math.min(0, deslize.base + mx)
  if (dx < DESLIZE_ABERTO) dx = DESLIZE_ABERTO + (dx - DESLIZE_ABERTO) * 0.3
  deslize.dx = dx
  deslize.item.style.setProperty('--dx', `${Math.round(dx)}px`)
}, { passive: false })
for (const fim of ['touchend', 'touchcancel']) {
  $('#lista').addEventListener(fim, () => {
    if (!deslize) return
    const { item, dx, horizontal } = deslize
    deslize = null
    item.classList.remove('deslizando')
    if (!horizontal) return
    if (dx < DESLIZE_ABERTO / 2) { item.style.setProperty('--dx', `${DESLIZE_ABERTO}px`); itemDeslizado = item }
    else { item.style.removeProperty('--dx'); if (itemDeslizado === item) itemDeslizado = null }
  })
}
$('#lista').addEventListener('scroll', () => fecharDeslize(), { passive: true })
// Tocar e segurar uma conversa da lista abre o mesmo menu (como no iPhone).
let toqueLongo = null
$('#lista').addEventListener('touchstart', (e) => {
  const item = e.target.closest('.item')
  if (!item || e.target.closest('.mais') || e.target.closest('input')) return
  toqueLongo = setTimeout(() => { toqueLongo = 'disparou'; navigator.vibrate?.(10); abrirMenu(item, $('.mais', item)) }, 500)
}, { passive: true })
for (const fim of ['touchend', 'touchmove', 'touchcancel']) {
  $('#lista').addEventListener(fim, (e) => {
    if (toqueLongo === 'disparou' && fim === 'touchend') e.preventDefault()
    if (toqueLongo !== 'disparou') clearTimeout(toqueLongo)
    if (fim !== 'touchmove') toqueLongo = null
  })
}
$('#lista').addEventListener('contextmenu', (e) => { if (celular() && e.target.closest('.item')) e.preventDefault() })

$('#btn-instrucoes').addEventListener('click', abrirInstrucoes)
$('#titulo-botao').addEventListener('click', abrirOpcoesConversa)
$('#dialogo-instrucoes').addEventListener('close', async () => {
  if ($('#dialogo-instrucoes').returnValue !== 'salvar') return
  const texto = $('#instrucoes').value.trim()
  if (estado.conversa) {
    await api('PATCH', `/api/conversas/${estado.conversa.id}`, { sistema: texto })
    estado.conversa.sistema = texto
  } else estado.sistemaPendente = texto
  aviso(texto ? 'Instruções salvas para esta conversa.' : 'Instruções removidas.')
})
$('#btn-exportar').addEventListener('click', () => { if (estado.conversaId) location.href = `/api/conversas/${estado.conversaId}/exportar` })

// Título grande das páginas: some no topo enquanto o da página aparece e volta ao rolar (como no iOS).
document.addEventListener('scroll', (e) => {
  const alvo = e.target
  if (!(alvo instanceof Element) || alvo.hidden) return
  if (alvo.classList.contains('pagina') || alvo.id === 'rolagem') $('#topo').classList.toggle('rolou', alvo.scrollTop > 24)
  if (alvo.id === 'lista') $('#lateral').classList.toggle('rolou', alvo.scrollTop > 24)
}, true)

// Navegação global (biblioteca compartilhada): abas embaixo no celular, trilho à esquerda no computador.
UI.navegacao({ atual: 'chat', chat: '', assistente: '/assistente/' })

$('#pensar').checked = localStorage.getItem('chat.pensar') === '1'
$('#pensar').addEventListener('change', () => localStorage.setItem('chat.pensar', $('#pensar').checked ? '1' : '0'))
$('#web').checked = localStorage.getItem('chat.web') === '1'
$('#web').addEventListener('change', () => localStorage.setItem('chat.web', $('#web').checked ? '1' : '0'))

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && estado.gerandoEm !== null && !$('#dialogo-instrucoes').open) parar()
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'o') { e.preventDefault(); $('#nova').click() }
})

window.addEventListener('hashchange', aplicarRota)

// ---------- início ----------

;(async () => {
  // No celular o app abre na lista de conversas, como o Mensagens.
  if (celular() && (!location.hash || location.hash === '#/')) history.replaceState(null, '', '#/conversas')
  await Promise.all([atualizarEstado(), carregarLista()])
  await aplicarRota()
  setInterval(atualizarEstado, 8000)
})()
