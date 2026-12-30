'use strict'
// Central: saúde, filas, gasto, operações e rotinas de tudo que roda neste PC, numa tela só.
// Usa $, esc, num, api, aviso e barra do app.js. Os dados e as regras vêm do servidor (/api/central):
// aqui só se desenha e se manda o pedido. Nenhuma operação existe só na tela.

const Central = (() => {
  const e = { dados: null, timer: null, digitando: false, pedindo: false, erro: null }
  const vista = () => $('#vista-central')

  // O que cada operação quer dizer para quem usa, e em que estado da peça o botão aparece.
  const OPERACOES = {
    iniciar: { rotulo: 'Ligar', em: ['falha'] },
    reiniciar: { rotulo: 'Reiniciar', em: ['ok', 'falha'] },
    parar: { rotulo: 'Parar', em: ['ok'], perigo: true },
    'tirar-modelo': { rotulo: 'Tirar o modelo da placa', em: ['ok'] },
    desligar: { rotulo: 'Desligar agora', em: ['ok'] },
    copia: { rotulo: 'Fazer cópia agora', em: ['ok', 'falha'] },
  }
  // Operações que interrompem alguma coisa pedem confirmação, dizendo o que para.
  const CONFIRMAR = {
    'plataforma:reiniciar': 'Reiniciar o modelo de texto?\n\nRespostas em andamento são interrompidas. Ele volta em alguns segundos e carrega o modelo de novo no próximo pedido.',
    'plataforma:parar': 'Parar o modelo de texto?\n\nO chat, os Estudos e o Inglês ficam sem resposta até você ligar de novo por aqui.',
    'chat:reiniciar': 'Reiniciar o chat?\n\nRespostas em andamento, o motor de imagem e a fila do Estúdio são interrompidos. Esta página volta sozinha em alguns segundos.',
    'gerenciador:reiniciar': 'Reiniciar o assistente pessoal?\n\nEle fica alguns segundos fora do ar e volta sozinho.',
  }
  const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']
  const ESTADO_DO_TRABALHO = { fila: 'na fila', rodando: 'rodando', pronto: 'deu certo', erro: 'falhou', pulado: 'pulado', cancelado: 'cancelado' }

  const hora = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
  function dataHora(iso) {
    if (!iso) return ''
    const d = new Date(iso)
    if (d.toDateString() === new Date().toDateString()) return `hoje, ${hora(iso)}`
    return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}, ${hora(iso)}`
  }
  function haQuanto(iso) {
    const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000)
    if (s < 90) return 'agora há pouco'
    if (s < 3600) return `há ${Math.round(s / 60)} min`
    if (s < 86_400) return `há ${Math.round(s / 3600)} h`
    return `há ${Math.round(s / 86_400)} dias`
  }
  const usd = (n) => `US$ ${num(n, 2)}`
  const quem = (q) => (String(q).startsWith('rotina:') ? 'rotina automática' : q === 'celular' ? 'você, pelo celular' : 'você, neste PC')
  const nomeDaPeca = (id) => e.dados.pecas.find((p) => p.id === id)?.nome ?? id
  const rotuloDaOperacao = (acao) => OPERACOES[acao]?.rotulo ?? acao

  // ---------- pedaços da tela ----------

  function faixa(d) {
    if (!d.conferidoEm) return '<div class="c-faixa neutra" role="status"><strong>Conferindo os serviços…</strong></div>'
    if (!d.alarmes.length) {
      const parados = d.resumo.parados ? ` ${d.resumo.parados === 1 ? 'Um fica parado e liga sozinho' : `${d.resumo.parados} ficam parados e ligam sozinhos`} quando você usa.` : ''
      return `<div class="c-faixa ok" role="status"><strong>Tudo funcionando.</strong> <span>${d.resumo.ok} de ${d.resumo.total} serviços no ar.${parados}</span></div>`
    }
    return `<div class="c-faixa problema" role="alert"><strong>${d.alarmes.length === 1 ? 'Um ponto pede atenção' : `${d.alarmes.length} pontos pedem atenção`}</strong>
      <ul>${d.alarmes.map((a) => `<li>${esc(a.texto)}</li>`).join('')}</ul></div>`
  }

  function cartoes(d) {
    const r = d.recursos ?? {}
    const g = d.gasto
    const usandoAPlaca = [
      ...(d.filas.plataforma?.carregados ?? []).map(() => 'modelo de texto'),
      d.pecas.find((p) => p.id === 'estudio-motor')?.estado === 'ok' ? 'motor de imagem' : null,
    ].filter(Boolean)
    const placa = r.placa
      ? `<div class="grande">${num(r.placa.usadaMiB / 1024, 1)} de ${num(r.placa.totalMiB / 1024, 0)} GB</div>${barra(r.placa.usadaMiB, r.placa.totalMiB, 88)}
         <div class="detalhe">${usandoAPlaca.length ? `Em uso por: ${esc([...new Set(usandoAPlaca)].join(' e '))}.` : 'Nenhum modelo nosso carregado agora.'}</div>`
      : '<div class="grande">Sem leitura</div><div class="detalhe">O programa da placa não respondeu.</div>'
    const mem = r.memoria
      ? `<div class="grande">${num(r.memoria.totalGb - r.memoria.livreGb, 0)} de ${num(r.memoria.totalGb, 0)} GB</div>${barra(r.memoria.totalGb - r.memoria.livreGb, r.memoria.totalGb, 90)}<div class="detalhe">${num(r.memoria.livreGb, 0)} GB livres.</div>`
      : '<div class="grande">Sem leitura</div>'
    const disco = r.disco
      ? `<div class="grande">${num(r.disco.livreGb, 0)} GB livres</div>${barra(r.disco.totalGb - r.disco.livreGb, r.disco.totalGb, 92)}<div class="detalhe">De ${num(r.disco.totalGb, 0)} GB. A central avisa abaixo de 40 GB.</div>`
      : '<div class="grande">Sem leitura</div>'
    const gasto = g.disponivel
      ? `<div class="grande">${usd(g.hojeUsd)} hoje</div>${barra(g.hojeUsd, g.orcamento.pagoDiaUsd, 79)}
         <div class="detalhe">Teto do dia: ${usd(g.orcamento.pagoDiaUsd)}. No mês: ${usd(g.mesUsd)} de ${usd(g.orcamento.pagoMesUsd)}.</div>`
      : '<div class="grande">Sem leitura</div><div class="detalhe">O assistente pessoal não respondeu, então não sei quanto foi gasto. Os modelos deste PC não custam nada por uso.</div>'
    return `<div class="cartoes c-cartoes">
      <div class="cartao"><h3>Placa de vídeo</h3>${placa}</div>
      <div class="cartao"><h3>Memória</h3>${mem}</div>
      <div class="cartao"><h3>Disco</h3>${disco}</div>
      <div class="cartao"><h3>Gasto com IA paga</h3>${gasto}</div>
    </div>`
  }

  function estadoDaPeca(p) {
    if (p.estado === 'ok') return `<span class="c-estado ok"><i></i>No ar</span><span class="c-quando">${p.ms ? `respondeu em ${num(p.ms)} ms` : esc(p.detalhe)}</span>`
    if (p.estado === 'parado') return '<span class="c-estado parado"><i></i>Parado</span><span class="c-quando">liga sozinho quando você usa</span>'
    if (p.estado === 'falha') return `<span class="c-estado falha"><i></i>Fora do ar</span><span class="c-quando">${esc(p.detalhe)} · desde ${esc(dataHora(p.desde))}</span>`
    return '<span class="c-estado parado"><i></i>Conferindo…</span>'
  }

  function servicos(d) {
    const grupos = [...new Set(d.pecas.map((p) => p.grupo))]
    return `<section class="secao"><div class="secao-cabeca"><div><h3>Serviços</h3>
      <p class="sub">Conferidos a cada minuto${d.conferidoEm ? ` · última conferência ${esc(haQuanto(d.conferidoEm))}` : ''}.</p></div>
      <button class="secundario" data-central="conferir">Conferir agora</button></div>
      ${grupos.map((g) => `<div class="c-grupo"><h4>${esc(g)}</h4>${d.pecas.filter((p) => p.grupo === g).map((p) => `
        <div class="c-peca" data-peca="${esc(p.id)}">
          <div class="c-peca-nome"><strong>${esc(p.nome)}</strong><span>${esc(p.oQueE)}</span><span class="c-cuidador">Quem cuida: ${esc(p.cuidador)}.</span></div>
          <div class="c-peca-lado"><div class="c-peca-estado">${estadoDaPeca(p)}</div>
          <div class="botoes">${p.operacoes.filter((a) => OPERACOES[a]?.em.includes(p.estado)).map((a) => `<button class="${OPERACOES[a].perigo ? 'perigo-btn' : 'secundario'}" data-operar="${esc(p.id)}:${esc(a)}">${esc(OPERACOES[a].rotulo)}</button>`).join('')}</div></div>
        </div>`).join('')}</div>`).join('')}
    </section>`
  }

  function filas(d) {
    const f = d.filas
    const linhas = []
    if (f.plataforma) {
      const p = f.plataforma
      const carregado = p.carregados.length ? `modelo carregado (${esc(p.carregados.map((m) => m.id).join(', '))})` : 'nenhum modelo carregado'
      const parte = p.emAndamento || p.esperando ? `${p.emAndamento} respondendo e ${p.esperando} esperando a vez` : 'nenhum pedido agora'
      linhas.push(['Modelo de texto', `${parte} · ${carregado}${p.pausa ? ` · em pausa: ${esc(p.pausa)}` : ''}${p.espera ? ` · esperando: ${esc(p.espera)}` : ''}`, Boolean(p.emAndamento || p.esperando)])
    } else linhas.push(['Modelo de texto', 'sem leitura da fila (a plataforma não respondeu)', false])
    if (f.chat) linhas.push(['Chat', f.chat.gerando ? `${f.chat.gerando} resposta(s) sendo escrita(s)` : 'nenhuma resposta em andamento', Boolean(f.chat.gerando)])
    if (f.estudio) linhas.push(['Estúdio', f.estudio.ativos ? `${f.estudio.ativos} trabalho(s) na fila${f.estudio.atual ? ` · fazendo agora: ${esc(f.estudio.atual)}` : ''}` : 'fila vazia', Boolean(f.estudio.ativos)])
    linhas.push(['Rotinas da central', f.central.rodando || f.central.esperando ? `${f.central.rodando} rodando e ${f.central.esperando} na fila` : 'nada rodando', Boolean(f.central.rodando || f.central.esperando)])
    return `<section class="secao"><div><h3>O que está rodando agora</h3><p class="sub">A placa é uma só: quem pede primeiro usa, os outros esperam a vez.</p></div>
      <div class="c-filas">${linhas.map(([nome, texto, ativo]) => `<div class="c-fila${ativo ? ' ativa' : ''}"><strong>${esc(nome)}</strong><span>${texto}</span></div>`).join('')}</div></section>`
  }

  function limites(d) {
    const o = d.gasto.orcamento
    const pagos = (d.gasto.provedores ?? []).filter((p) => p.chamadas || p.usdMes).map((p) => `${esc(p.provedor)}: ${num(p.chamadas)} chamada(s), ${usd(p.usdMes)} no mês`).join(' · ')
    const dinheiro = !d.gasto.disponivel
      ? 'O assistente pessoal não respondeu: não sei dizer se o teto está aplicado.'
      : d.gasto.paraSozinho
        ? 'Passou do teto, o assistente para sozinho de chamar a IA paga, antes de a pergunta sair do computador.'
        : 'Esta versão do assistente não informa se aplica o teto: aqui ele só avisa.'
    const modelo = d.uso
      ? 'Quem aplica é a plataforma do modelo: pedido que passa do tempo é encerrado; acabou a cota, os agentes esperam até a meia-noite. O chat, o Inglês e os Estudos não entram na cota.'
      : 'A plataforma do modelo não informou os limites dela: os valores abaixo ficam guardados e são entregues quando ela responder.'
    const campo = (rotulo, nome, valor, extra) => `<label>${rotulo}<input type="number" name="${nome}" value="${esc(valor)}" ${extra}></label>`
    return `<section class="secao"><div><h3>Limites</h3>
      <p class="sub">Para nada gastar ou rodar sem controle. Zero desliga um limite do modelo; no dinheiro, zero quer dizer não gastar nada.</p></div>
      <form class="c-limites" data-central="limites">
        <fieldset><legend>Dinheiro: IA paga</legend><p class="c-quando">${dinheiro}${pagos ? ` Neste mês: ${pagos}.` : d.gasto.disponivel ? ' Nenhuma chamada paga neste mês.' : ''}</p>
          <div class="c-campos">${campo('Teto por dia (US$)', 'pagoDiaUsd', o.pagoDiaUsd, 'min="0" max="1000" step="any" inputmode="decimal"')}${campo('Teto por mês (US$)', 'pagoMesUsd', o.pagoMesUsd, 'min="0" max="10000" step="any" inputmode="decimal"')}</div></fieldset>
        <fieldset><legend>Modelo deste PC</legend><p class="c-quando">${modelo}</p>
          <div class="c-campos">${campo('Tempo máximo de um pedido (min)', 'pedidoMinutos', o.pedidoMinutos, 'min="0" max="600" step="1" inputmode="numeric"')}${campo('Cota diária dos agentes (milhões de tokens)', 'milhoesAgentes', o.tokensDiaAgentes / 1e6, 'min="0" max="1000" step="any" inputmode="decimal"')}</div></fieldset>
        <fieldset><legend>Rotinas da central</legend><p class="c-quando">Trabalho da fila que passa do tempo é encerrado pela central e fica registrado como falha.</p>
          <div class="c-campos">${campo('Tempo máximo de um trabalho (min)', 'trabalhoMinutos', o.trabalhoMinutos, 'min="1" max="600" step="1" inputmode="numeric"')}</div></fieldset>
        <div><button class="primario" type="submit">Salvar limites</button></div>
      </form>
    </section>`
  }

  function uso(d) {
    if (!d.uso) return ''
    const o = d.gasto.orcamento
    const linhas = Object.entries(d.uso.clientes ?? {}).sort(([a], [b]) => (a === 'chat' ? -1 : b === 'chat' ? 1 : a.localeCompare(b)))
    const nome = (c) => (c === 'chat' ? 'Chat, Inglês e Estudos' : c === 'agentes' ? 'Agentes e scripts' : c)
    const tempo = (seg) => (seg >= 90 ? `${num(seg / 60, 0)} min` : `${num(seg, 0)} s`)
    const cota = o.tokensDiaAgentes > 0
      ? `<div class="c-cota"><div class="c-quando">Cota dos agentes hoje: ${num(d.uso.tokensDosAgentes)} de ${num(o.tokensDiaAgentes)} tokens</div>${barra(d.uso.tokensDosAgentes, o.tokensDiaAgentes, 79)}</div>`
      : '<p class="c-quando">A cota diária dos agentes está desligada.</p>'
    return `<section class="secao"><div><h3>Uso do modelo hoje</h3><p class="sub">Quanto o modelo deste PC trabalhou desde a meia-noite, e para quem. Não custa dinheiro: custa tempo de placa.</p></div>
      ${linhas.length ? `<div class="tabela-wrap"><table class="dados"><thead><tr><th>Para quem</th><th class="num">Pedidos</th><th class="num">Tokens lidos</th><th class="num">Tokens gerados</th><th class="num">Tempo</th><th class="num">Cortados</th><th class="num">Recusados</th></tr></thead><tbody>
        ${linhas.map(([c, u]) => `<tr><td>${esc(nome(c))}</td><td class="num">${num(u.pedidos ?? 0)}</td><td class="num">${num(u.lidos ?? 0)}</td><td class="num">${num(u.gerados ?? 0)}</td><td class="num">${tempo(u.segundos ?? 0)}</td><td class="num">${num(u.cortados ?? 0)}</td><td class="num">${num(u.recusados ?? 0)}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="sub">Nenhum pedido ao modelo hoje.</p>'}
      ${cota}</section>`
  }

  function quandoRoda(r) { return r.diaDaSemana == null ? `todo dia às ${esc(r.hora)}` : `${[0, 6].includes(r.diaDaSemana) ? 'todo' : 'toda'} ${DIAS[r.diaDaSemana]} às ${esc(r.hora)}` }

  function rotinas(d) {
    return `<section class="secao"><div><h3>Rotinas automáticas</h3>
      <p class="sub">Trabalhos com hora marcada. Cada um nasce desligado e só pode ser ligado depois de um teste que deu certo.</p></div>
      <div class="c-rotinas">${d.rotinas.map((r) => {
        const naFila = d.trabalhos.some((t) => t.rotina === r.id && ['fila', 'rodando'].includes(t.estado))
        const situacao = r.ligada ? '<span class="selo ok">ligada</span>' : r.testadaEm ? '<span class="selo">desligada</span>' : '<span class="selo alerta">ainda não testada</span>'
        const ultima = r.ultimoDia ? `Última rodada: ${esc(r.ultimoDia.split('-').reverse().join('/'))}, ${esc(ESTADO_DO_TRABALHO[r.ultimoEstado] ?? r.ultimoEstado)}.` : 'Ainda não rodou pela hora marcada.'
        return `<div class="c-rotina">
          <div class="c-rotina-texto"><strong>${esc(r.titulo)}${situacao}</strong><span>${esc(r.oQueFaz)}</span>
            <span class="c-cuidador">${quandoRoda(r)} · até ${num(Math.min(r.limiteMin, d.gasto.orcamento.trabalhoMinutos))} min${r.precisaDaPlaca ? ' · usa a placa' : ' · não usa a placa'} · ${r.testadaEm ? `testada ${esc(dataHora(r.testadaEm))}` : 'sem teste'}. ${ultima}</span></div>
          <div class="botoes">
            ${naFila ? '<span class="c-quando">na fila…</span>' : `<button class="secundario" data-rotina="${esc(r.id)}:testar">Testar agora</button>`}
            ${r.ligada ? `<button class="secundario" data-rotina="${esc(r.id)}:desligar">Desligar</button>` : `<button class="primario" data-rotina="${esc(r.id)}:ligar"${r.testadaEm ? '' : ' disabled title="Rode o teste antes de ligar"'}>Ligar</button>`}
          </div></div>`
      }).join('')}</div></section>`
  }

  function trabalhos(d) {
    if (!d.trabalhos.length) return ''
    return `<section class="secao"><h3>Trabalhos recentes</h3><div class="tabela-wrap"><table class="dados">
      <thead><tr><th>Quando</th><th>Trabalho</th><th>Quem pediu</th><th>Resultado</th><th></th></tr></thead><tbody>
      ${d.trabalhos.map((t) => `<tr><td>${esc(dataHora(t.inicio ?? t.criado))}</td>
        <td class="quebra">${esc(t.titulo)}${t.motivo ? `<div class="c-quando">${esc(t.motivo)}</div>` : ''}${t.saida && t.estado !== 'fila' ? `<details><summary>Ver o que ele escreveu</summary><pre class="c-saida">${esc(t.saida)}</pre></details>` : ''}</td>
        <td>${esc(quem(t.quem))}</td>
        <td><span class="selo${t.estado === 'pronto' ? ' ok' : t.estado === 'erro' ? ' erro' : t.estado === 'pulado' ? ' alerta' : ''}">${esc(ESTADO_DO_TRABALHO[t.estado] ?? t.estado)}</span></td>
        <td>${['fila', 'rodando'].includes(t.estado) ? `<button class="secundario" data-cancelar="${t.id}">Cancelar</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div></section>`
  }

  function historico(d) {
    const operacoes = d.operacoes.length
      ? `<div class="tabela-wrap"><table class="dados"><thead><tr><th>Quando</th><th>Operação</th><th>Quem</th><th>Resultado</th></tr></thead><tbody>
        ${d.operacoes.map((o) => `<tr><td>${esc(dataHora(o.quando))}</td><td class="quebra">${esc(rotuloDaOperacao(o.acao))}: ${esc(nomeDaPeca(o.peca))}${o.detalhe ? `<div class="c-quando">${esc(o.detalhe)}</div>` : ''}</td><td>${esc(quem(o.quem))}</td>
          <td><span class="selo ${o.ok ? 'ok' : 'erro'}">${o.ok ? 'feito' : 'falhou'}</span></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="sub">Nenhuma operação feita por aqui ainda.</p>'
    const mudou = { ok: 'voltou ao ar', falha: 'saiu do ar', parado: 'parou' }
    const eventos = d.eventos.length
      ? `<div class="tabela-wrap"><table class="dados"><thead><tr><th>Quando</th><th>Serviço</th><th>O que mudou</th></tr></thead><tbody>
        ${d.eventos.map((v) => `<tr><td>${esc(dataHora(v.quando))}</td><td>${esc(nomeDaPeca(v.peca))}</td><td class="quebra">${esc(v.de === 'parado' && v.para === 'ok' ? 'ligou' : mudou[v.para] ?? v.para)} <span class="c-quando">${esc(v.detalhe ?? '')}</span></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="sub">Nenhum serviço caiu nem voltou desde que a central começou a olhar.</p>'
    return `<section class="secao"><div><h3>Registro de operações</h3><p class="sub">Tudo que foi mandado fazer por esta tela ou por uma rotina, com quem mandou e o resultado.</p></div>${operacoes}</section>
      <section class="secao"><div><h3>Quedas e voltas</h3><p class="sub">Cada vez que um serviço saiu do ar ou voltou.</p></div>${eventos}</section>`
  }

  // ---------- desenhar e atualizar ----------

  function desenhar() {
    const v = vista()
    const d = e.dados
    if (!d) { v.innerHTML = `<div class="pagina-conteudo"><p class="sub">${e.erro ? esc(e.erro) : 'Carregando…'}</p></div>`; return }
    const abertos = new Set([...v.querySelectorAll('details[open]')].map((x) => x.closest('tr')?.rowIndex))
    const rolagem = v.scrollTop
    v.innerHTML = `<div class="pagina-conteudo">
      <div><h2>Central</h2><p class="sub">Tudo que roda neste PC, num lugar só: o que está no ar, o que está na fila, quanto foi gasto e o que roda sozinho. Atualiza a cada 15 segundos.</p></div>
      ${e.erro ? `<div class="c-faixa problema" role="alert"><strong>Sem resposta do chat.</strong> <span>${esc(e.erro)} Mostrando a última leitura; tento de novo sozinho.</span></div>` : faixa(d)}
      ${cartoes(d)}${servicos(d)}${filas(d)}${uso(d)}${limites(d)}${rotinas(d)}${trabalhos(d)}${historico(d)}
    </div>`
    v.querySelectorAll('section table.dados tr').forEach((tr) => { if (abertos.has(tr.rowIndex)) { const x = tr.querySelector('details'); if (x) x.open = true } })
    v.scrollTop = rolagem
  }

  async function atualizar({ conferir = false } = {}) {
    // Com um campo dos limites em edição ou um pedido em andamento, redesenhar atrapalha: espera a próxima volta.
    if (e.digitando || e.pedindo) return
    try { e.dados = await api(conferir ? 'POST' : 'GET', conferir ? '/api/central/conferir' : '/api/central'); e.erro = null } catch (erro) { e.erro = erro.message === 'Failed to fetch' ? 'O chat não respondeu.' : erro.message }
    if (!vista().hidden && !e.digitando) desenhar()
  }

  /** Faz um pedido com o botão travado e redesenha no fim; devolve a resposta ou null se falhou. */
  async function pedir(botao, metodo, url, corpo) {
    if (e.pedindo) return null
    e.pedindo = true
    const texto = botao?.textContent
    if (botao) { botao.disabled = true; botao.textContent = 'Fazendo…' }
    let resposta = null
    try { resposta = await api(metodo, url, corpo) } catch (erro) { aviso(erro.message) }
    e.pedindo = false
    if (botao?.isConnected) { botao.disabled = false; botao.textContent = texto }
    await atualizar()
    return resposta
  }

  async function aoClicar(ev) {
    const b = ev.target.closest('button')
    if (!b || b.disabled) return
    if (b.dataset.central === 'conferir') { b.disabled = true; b.textContent = 'Conferindo…'; await atualizar({ conferir: true }); return }
    if (b.dataset.operar) {
      const [peca, acao] = b.dataset.operar.split(':')
      if (CONFIRMAR[b.dataset.operar] && !confirm(CONFIRMAR[b.dataset.operar])) return
      const r = await pedir(b, 'POST', '/api/central/operar', { peca, acao })
      if (r) aviso(r.ok ? `${rotuloDaOperacao(acao)}: ${r.detalhe || 'feito'}` : `Não deu certo: ${r.detalhe}`)
      // Depois de mexer num serviço, confere de novo em alguns segundos para a tela mostrar o estado novo.
      setTimeout(() => atualizar({ conferir: true }), 4000)
      return
    }
    if (b.dataset.rotina) {
      const [id, acao] = b.dataset.rotina.split(':')
      const r = await pedir(b, 'POST', `/api/central/rotinas/${encodeURIComponent(id)}/${acao}`, {})
      if (r && acao === 'testar') { aviso('Teste na fila. O resultado aparece em Trabalhos recentes.'); acompanhar() }
      return
    }
    if (b.dataset.cancelar) await pedir(b, 'POST', `/api/central/trabalhos/${Number(b.dataset.cancelar)}/cancelar`, {})
  }

  /** Enquanto houver trabalho na fila, atualiza a cada 2 segundos, para o resultado do teste aparecer logo. */
  function acompanhar(voltas = 0) {
    setTimeout(async () => {
      if (vista().hidden) return
      await atualizar()
      if (voltas < 90 && e.dados?.trabalhos.some((t) => ['fila', 'rodando'].includes(t.estado))) acompanhar(voltas + 1)
    }, 2000)
  }

  async function aoEnviar(ev) {
    if (ev.target.dataset.central !== 'limites') return
    ev.preventDefault()
    const f = new FormData(ev.target)
    const corpo = { pagoDiaUsd: Number(f.get('pagoDiaUsd')), pagoMesUsd: Number(f.get('pagoMesUsd')), trabalhoMinutos: Number(f.get('trabalhoMinutos')), pedidoMinutos: Number(f.get('pedidoMinutos')), tokensDiaAgentes: Math.round(Number(f.get('milhoesAgentes')) * 1e6) }
    if ([...f.values()].some((v) => String(v).trim() === '') || Object.values(corpo).some((n) => !Number.isFinite(n) || n < 0)) { aviso('Preencha todos os limites com números.'); return }
    e.digitando = false
    e.pedindo = true
    try {
      const r = await api('PUT', '/api/central/orcamento', corpo)
      const faltou = []
      if (r.aplicado?.assistente === 'falhou') faltou.push('o assistente pessoal não respondeu')
      if (r.aplicado?.plataforma !== 'aplicado') faltou.push('a plataforma do modelo não recebeu')
      aviso(faltou.length ? `Limites guardados, mas ${faltou.join(' e ')}.` : 'Limites salvos.')
    } catch (erro) { aviso(erro.message) }
    e.pedindo = false
    await atualizar()
  }

  let ligado = false
  async function abrir() {
    const v = vista()
    if (!ligado) {
      ligado = true
      v.addEventListener('click', (ev) => { aoClicar(ev).catch((erro) => aviso(erro.message)) })
      v.addEventListener('submit', (ev) => { aoEnviar(ev).catch((erro) => aviso(erro.message)) })
      v.addEventListener('focusin', (ev) => { if (ev.target.matches('.c-limites input')) e.digitando = true })
      v.addEventListener('focusout', (ev) => { if (ev.target.matches('.c-limites input')) e.digitando = false })
    }
    desenhar()
    await atualizar()
    clearInterval(e.timer)
    e.timer = setInterval(atualizar, 15_000)
    if (e.dados?.trabalhos.some((t) => ['fila', 'rodando'].includes(t.estado))) acompanhar()
  }
  function fechar() { clearInterval(e.timer); e.timer = null; e.digitando = false }

  return { abrir, fechar }
})()
