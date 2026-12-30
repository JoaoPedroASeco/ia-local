'use strict'

// Telas de entrada das abas Aprender e Mais (lista agrupada no estilo dos Ajustes do iOS).
// Os números vêm das mesmas rotas que as telas de destino usam; nada é guardado aqui.

const Hubs = (() => {
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  const ic = (nome) => UI.icone(nome).outerHTML
  const seta = () => `<svg class="ui-icone ui-celula-seta" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>`

  /** Uma célula de lista que leva a outra tela. */
  function celula({ href, tile, icone, titulo, sub = '', valor = '' }) {
    return `<li><a class="ui-celula ui-com-tile" href="${href}">
      <span class="ui-tile ui-tile--${tile}">${ic(icone)}</span>
      <span class="ui-celula-texto"><span class="ui-celula-titulo">${e(titulo)}</span>${sub ? `<span class="ui-celula-sub">${sub}</span>` : ''}</span>
      ${valor ? `<span class="ui-celula-valor">${valor}</span>` : ''}${seta()}</a></li>`
  }

  // ---------- Aprender ----------

  function totalDeAulas() {
    try { return PLANO.modulos.reduce((n, m) => n + m.semanas.reduce((k, s) => k + s.aulas.length, 0), 0) } catch { return 0 }
  }

  async function aprender() {
    const vista = document.getElementById('vista-aprender')
    const [estudos, ingles] = await Promise.all([
      fetch('/api/estudos').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/ingles').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ])
    const total = totalDeAulas()
    const feitas = estudos ? Object.keys(estudos.feitas ?? {}).length : 0
    const pct = total ? Math.round((feitas / total) * 100) : 0
    const r = ingles?.resumo
    // Meta do dia (v2): X minutos de lição ou X/3 minutos da própria voz, o que vier primeiro.
    const meta = r?.hoje?.meta
    const metaHoje = meta ? Math.min(100, Math.round(Math.max(meta.sessaoSeg / meta.metaSessaoSeg, meta.vozSeg / meta.metaVozSeg) * 100)) : 0
    const dias = r?.sequencia?.dias ?? 0
    const linhaIngles = !meta ? 'Conversa em voz com correção'
      : `${meta.cumprida ? 'Meta de hoje cumprida' : meta.leve ? 'Dia leve garantido' : `${Math.round(meta.sessaoSeg / 60)} de ${meta.metaMin} min hoje`}${dias ? ` · ${dias} ${dias === 1 ? 'dia seguido' : 'dias seguidos'}` : ''}`

    vista.innerHTML = `<div class="pagina-conteudo hub">
      <div class="hub-cabeca"><h2>Aprender</h2><p class="sub">Um pouco por dia, no seu ritmo. Tudo roda neste PC.</p></div>
      <div class="hub-cartoes">
        <a class="hub-cartao ui-pressionavel" href="#/estudos">
          <span class="ui-tile ui-tile--indigo ui-tile--grande">${ic('livro')}</span>
          <span class="hub-cartao-texto">
            <strong>Engenharia de IA</strong>
            <span>${total ? `${feitas} de ${total} aulas` : 'Plano de 15 semanas'}${feitas && feitas < total ? ` · ${pct}%` : ''}</span>
          </span>
          <span class="ui-progresso" aria-hidden="true"><span style="width:${pct}%"></span></span>
          <span class="hub-cartao-rodape">${feitas ? (feitas >= total ? 'Plano concluído' : 'Continuar de onde parou') : 'Começar a primeira aula'}</span>
        </a>
        <a class="hub-cartao ui-pressionavel" href="#/ingles">
          <span class="ui-tile ui-tile--laranja ui-tile--grande">${ic('balao_idioma')}</span>
          <span class="hub-cartao-texto">
            <strong>Inglês</strong>
            <span>${e(linhaIngles)}</span>
          </span>
          <span class="ui-progresso" aria-hidden="true"><span style="width:${metaHoje}%"></span></span>
          <span class="hub-cartao-rodape">${r ? `${e(r.patente?.nome ?? '')}${r.patente?.nome ? ' · ' : ''}${r.xp ?? 0} pontos${r.baralho?.vencidos ? ` · ${r.baralho.vencidos} para revisar` : ''}` : 'Abrir o curso'}</span>
        </a>
      </div>
    </div>`
  }

  // ---------- Mais ----------

  async function mais() {
    const vista = document.getElementById('vista-mais')
    const [central, lixeira] = await Promise.all([
      fetch('/api/central').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      fetch('/api/lixeira').then((r) => (r.ok ? r.json() : [])).catch(() => []),
    ])
    // Mesmo critério da faixa da Central: os alarmes.
    const comProblema = central ? (central.alarmes ?? []).length : 0
    const status = document.getElementById('status-texto')?.textContent ?? ''
    const ponto = document.getElementById('status-ponto')?.className ?? 'ponto'

    vista.innerHTML = `<div class="pagina-conteudo hub">
      <div class="hub-cabeca"><h2>Mais</h2></div>
      <section class="ui-secao">
        <ul class="ui-lista">
          <li><div class="ui-celula ui-com-tile">
            <span class="ui-tile ui-tile--teal">${ic('cpu')}</span>
            <span class="ui-celula-texto"><span class="ui-celula-titulo">Modelo de texto</span><span class="ui-celula-sub"><span class="${e(ponto)}"></span> ${e(status)}</span></span>
          </div></li>
        </ul>
      </section>
      <section class="ui-secao">
        <h3 class="ui-secao-titulo">Este PC</h3>
        <ul class="ui-lista">
          ${celula({ href: '#/central', tile: comProblema ? 'vermelho' : 'verde', icone: 'painel', titulo: 'Central', sub: 'O que está no ar, filas, gasto e rotinas', valor: central ? (comProblema ? `${comProblema} ${comProblema === 1 ? 'aviso' : 'avisos'}` : 'Tudo certo') : '' })}
          ${celula({ href: '#/andamento', tile: 'indigo', icone: 'grafico', titulo: 'Andamento', sub: 'Provas dos modelos e etapas do projeto' })}
        </ul>
      </section>
      <section class="ui-secao">
        <h3 class="ui-secao-titulo">Conversas</h3>
        <ul class="ui-lista">
          ${celula({ href: '#/lixeira', tile: 'cinza', icone: 'lixeira', titulo: 'Lixeira', valor: lixeira.length ? String(lixeira.length) : '' })}
        </ul>
      </section>
      <p class="ui-secao-rodape hub-rodape">Chat local · tudo roda neste PC · interface ${e(UI.versao)}</p>
    </div>`
  }

  return { aprender, mais }
})()
