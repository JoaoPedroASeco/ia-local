'use strict'
// Estúdio: imagem, vídeo, edição e música com os modelos deste PC. Usa $, esc, num, api e aviso do app.js.

const Estudio = (() => {
  const ABAS = [
    { id: 'imagem', nome: 'Imagem', tipo: 'imagem', titulo: 'Criar imagem', botao: 'Gerar imagem' },
    { id: 'editar', nome: 'Editar imagem', tipo: 'edicao', titulo: 'Editar uma imagem por instrução', botao: 'Aplicar edição' },
    { id: 'video', nome: 'Vídeo', tipo: 'video', titulo: 'Criar vídeo', botao: 'Gerar vídeo' },
    { id: 'editar-video', nome: 'Editar vídeo', tipo: 'edicao-video', titulo: 'Editar um vídeo', botao: 'Aplicar' },
    { id: 'ferramentas', nome: 'Ferramentas', tipo: 'ferramenta', titulo: 'Ampliar, restaurar e recortar', botao: 'Rodar' },
    { id: 'musica', nome: 'Música', tipo: 'audio', titulo: 'Criar música', botao: 'Gerar música' },
  ]
  const ROTULO_PROMPT = {
    imagem: ['Descreva a imagem', 'Retrato de uma senhora de 70 anos numa feira livre, luz da manhã, foto 35 mm, pele com textura real'],
    edicao: ['O que mudar', 'Troque o fundo por uma praia ao pôr do sol e mantenha a pessoa igual'],
    video: ['Descreva o vídeo', 'A câmera avança devagar por uma rua molhada à noite, reflexos de néon, chuva fina'],
    audio: ['Estilo da música', 'Lo-fi hip hop calmo, 80 BPM, piano elétrico, vinil, baixo redondo, sem voz'],
  }
  const OPCOES = {
    proporcao: [['1:1', 'Quadrada (1:1)'], ['16:9', 'Paisagem (16:9)'], ['9:16', 'Vertical (9:16)'], ['4:3', '4:3'], ['3:4', '3:4'], ['3:2', '3:2'], ['2:3', '2:3'], ['21:9', 'Cinema (21:9)']],
    qualidade: [['normal', 'Normal (1 megapixel)'], ['rascunho', 'Rascunho (mais rápido)'], ['alta', 'Alta (1,6 megapixel)'], ['maxima', 'Máxima (2 megapixels)']],
    resolucao: [['480p', '480p (recomendado)'], ['360p', '360p (teste rápido)'], ['576p', '576p'], ['720p', '720p (bem mais lento)']],
    transicao: [['corte', 'Corte seco'], ['suave', 'Transição suave']],
    altura: [['1080', '1080p'], ['720', '720p'], ['480', '480p']],
    posicao: [['baixo', 'Embaixo'], ['topo', 'No topo'], ['meio', 'No meio']],
    estilo: [['frase', 'Frase por frase'], ['palavra', 'Palavra por palavra (destaque)']],
    idioma: [['pt', 'Português'], ['en', 'Inglês'], ['es', 'Espanhol'], ['auto', 'Detectar']],
    multiplicador: [['2', '2× os quadros'], ['4', '4× os quadros']],
  }
  // Campos cujo significado muda com a receita.
  const ESPECIAIS = {
    'vertical.modo': { tipo: 'opcoes', rotulo: 'Como encaixar', opcoes: [['desfoque', 'Vídeo inteiro com fundo desfocado'], ['corte', 'Cortar as laterais']] },
    'trilha.modo': { tipo: 'opcoes', rotulo: 'O áudio novo', opcoes: [['trocar', 'Substitui o som do vídeo'], ['misturar', 'Toca por cima do som do vídeo']] },
    'velocidade.fator': { tipo: 'numero', rotulo: 'Velocidade (0,5 = metade, 2 = dobro)', padrao: 2, min: 0.1, max: 10, passo: 0.05 },
    'ampliar-imagem.fator': { tipo: 'opcoes', rotulo: 'Quanto ampliar', opcoes: [['2', '2×'], ['3', '3×'], ['4', '4×']] },
    'restaurar-video.fator': { tipo: 'opcoes', rotulo: 'Quanto ampliar', opcoes: [['2', '2×'], ['1', 'Só restaurar (1×)'], ['3', '3×']] },
    // O Wan 14B gera no máximo 8 segundos (receitas.mjs corta acima disso); a tela não deixa pedir mais.
    'wan22-14b-t2v.duracao': { tipo: 'numero', rotulo: 'Duração (segundos, até 8)', padrao: 5, min: 1, max: 8, passo: 1 },
    'wan22-14b-i2v.duracao': { tipo: 'numero', rotulo: 'Duração (segundos, até 8)', padrao: 5, min: 1, max: 8, passo: 1 },
    'musica.duracao': { tipo: 'numero', rotulo: 'Duração (segundos)', padrao: 60, min: 10, max: 240, passo: 5 },
    'clipes.duracao': { tipo: 'numero', rotulo: 'Duração de cada corte (segundos)', padrao: 45, min: 15, max: 120, passo: 5 },
  }
  const CAMPOS = {
    negativo: { tipo: 'texto', rotulo: 'O que evitar (opcional)', linhas: 2 },
    letra: { tipo: 'texto', rotulo: 'Letra (opcional; vazio = instrumental)', linhas: 6, dica: '[Verse]\n...\n[Chorus]\n...' },
    texto: { tipo: 'texto', rotulo: 'Texto', linhas: 2 },
    semente: { tipo: 'numero', rotulo: 'Semente (vazio = sorteada)', min: 0, max: 281474976710655, passo: 1 },
    duracao: { tipo: 'numero', rotulo: 'Duração (segundos)', padrao: 5, min: 1, max: 10, passo: 1 },
    inicio: { tipo: 'numero', rotulo: 'Início (segundos)', padrao: 0, min: 0, max: 100000, passo: 0.1 },
    fim: { tipo: 'numero', rotulo: 'Fim (segundos)', min: 0, max: 100000, passo: 0.1 },
    instante: { tipo: 'numero', rotulo: 'Instante (segundos)', padrao: 0, min: 0, max: 100000, passo: 0.1 },
    volume: { tipo: 'numero', rotulo: 'Volume do áudio novo (1 = original)', padrao: 1, min: 0, max: 4, passo: 0.1 },
    foco: { tipo: 'numero', rotulo: 'Posição do corte (0 = esquerda, 1 = direita)', padrao: 0.5, min: 0, max: 1, passo: 0.05 },
    quantos: { tipo: 'numero', rotulo: 'Quantos cortes', padrao: 3, min: 1, max: 10, passo: 1 },
    melhorar: { tipo: 'chave', rotulo: 'Deixar o modelo reescrever o pedido com mais detalhe', padrao: true },
    rapido: { tipo: 'chave', rotulo: 'Modo de 4 passos (bem mais rápido, quase a mesma qualidade)', padrao: true },
    cameraLenta: { tipo: 'chave', rotulo: 'Câmera lenta (o vídeo dura mais, em vez de ficar mais fluido)', padrao: false },
    imagem: { tipo: 'arquivo', midia: 'image', rotulo: 'Imagem' },
    'imagem?': { tipo: 'arquivo', midia: 'image', rotulo: 'Imagem inicial (opcional)', chave: 'imagem' },
    imagem2: { tipo: 'arquivo', midia: 'image', rotulo: 'Segunda imagem de referência (opcional)' },
    video: { tipo: 'arquivo', midia: 'video', rotulo: 'Vídeo' },
    videos: { tipo: 'arquivo', midia: 'video', rotulo: 'Vídeos, na ordem', varios: true },
    audio: { tipo: 'arquivo', midia: 'audio', rotulo: 'Áudio' },
  }
  for (const [k, lista] of Object.entries(OPCOES)) CAMPOS[k] = { tipo: 'opcoes', rotulo: { proporcao: 'Formato', qualidade: 'Tamanho', resolucao: 'Resolução', transicao: 'Emenda', altura: 'Altura', posicao: 'Posição', estilo: 'Estilo da legenda', idioma: 'Idioma da fala', multiplicador: 'Quadros' }[k], opcoes: lista }

  // enviando = arquivos subindo agora; mandando = pedido sendo criado; enviado = o último pedido criado (para a confirmação).
  // comparando = a tabela de comparação está aberta; duracoes = segundos do vídeo de entrada de cada trabalho (para as estimativas).
  const e = { aba: 'imagem', dados: null, trabalhos: [], escolha: {}, valores: {}, arquivos: {}, timer: null, enviando: 0, mandando: false, enviado: null, comparando: false, duracoes: {} }
  const { FICHAS, NOTAS } = Fichas
  const ATIVOS = ['fila', 'esperando', 'rodando']
  // Abas em que os itens são alternativas para o mesmo trabalho: só nelas faz sentido dizer "mais rápido que".
  const COMPARAVEIS = new Set(['imagem', 'edicao', 'video'])
  const vista = () => $('#vista-estudio')
  const GB = (b) => `${num(b / 1e9, 1)} GB`
  const tempo = (s) => (s >= 90 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${num(s, s < 10 ? 1 : 0)} s`)
  const abaAtual = () => ABAS.find((a) => a.id === e.aba) ?? ABAS[0]

  function itensDaAba() {
    const a = abaAtual()
    if (!e.dados) return []
    return a.tipo === 'edicao-video' ? e.dados.operacoes.map((o) => ({ ...o, pronta: Boolean(e.dados.ffmpeg), operacao: true })) : e.dados.receitas.filter((r) => r.tipo === a.tipo)
  }
  function itemEscolhido() {
    const itens = itensDaAba()
    return itens.find((i) => i.id === e.escolha[e.aba]) ?? itens.find((i) => i.pronta) ?? itens[0] ?? null
  }
  const definicao = (item, campo) => ESPECIAIS[`${item.id}.${campo}`] ?? CAMPOS[campo]
  const chaveDe = (campo) => CAMPOS[campo]?.chave ?? campo
  const valores = (item) => (e.valores[item.id] ??= {})

  // ---------- desenho ----------

  function campoHtml(item, campo) {
    const d = definicao(item, campo)
    const v = valores(item)[chaveDe(campo)]
    const id = `ec-${campo.replace('?', '')}`
    if (campo === 'prompt') {
      const [rotulo, exemplo] = ROTULO_PROMPT[item.tipo] ?? ROTULO_PROMPT.imagem
      return `<label class="e-campo largo" for="${id}"><span>${rotulo}</span><textarea id="${id}" data-campo="prompt" rows="4" placeholder="${esc(exemplo)}">${esc(v ?? '')}</textarea></label>`
    }
    if (!d) return ''
    if (d.tipo === 'texto') return `<label class="e-campo largo" for="${id}"><span>${d.rotulo}</span><textarea id="${id}" data-campo="${campo}" rows="${d.linhas}" placeholder="${esc(d.dica ?? '')}">${esc(v ?? '')}</textarea></label>`
    if (d.tipo === 'numero') return `<label class="e-campo" for="${id}"><span>${d.rotulo}</span><input id="${id}" data-campo="${campo}" type="number" inputmode="decimal" min="${d.min}" max="${d.max}" step="${d.passo}" value="${esc(v ?? d.padrao ?? '')}"></label>`
    if (d.tipo === 'opcoes') {
      // Vídeo nasce em paisagem; o resto, na primeira opção da lista.
      const padrao = campo === 'proporcao' && item.tipo === 'video' ? '16:9' : d.opcoes[0][0]
      return `<label class="e-campo" for="${id}"><span>${d.rotulo}</span><select id="${id}" data-campo="${campo}">${d.opcoes.map(([val, txt]) => `<option value="${val}"${String(v ?? padrao) === val ? ' selected' : ''}>${txt}</option>`).join('')}</select></label>`
    }
    if (d.tipo === 'chave') return `<label class="chave e-chave"><input type="checkbox" data-campo="${campo}"${(v ?? d.padrao) ? ' checked' : ''}><span class="trilho"><span class="bola"></span></span>${d.rotulo}</label>`
    if (d.tipo === 'arquivo') {
      const lista = [].concat(e.arquivos[`${item.id}.${chaveDe(campo)}`] ?? [])
      const previa = lista.map((a) => `<span class="e-arquivo">${a.midia === 'image' ? `<img src="${esc(a.url)}" alt="">` : a.midia === 'video' ? `<video src="${esc(a.url)}#t=0.1" muted preload="metadata"></video>` : '<span class="e-nota">♪</span>'}
          <small>${a.info?.duracao ? `${tempo(a.info.duracao)} · ${a.info.largura ? `${a.info.largura}×${a.info.altura}` : 'áudio'}` : esc(a.nome.replace(/^[a-z0-9]+-/, ''))}</small>
          <button type="button" class="icone" data-tirar="${campo}" data-nome="${esc(a.nome)}" title="Tirar" aria-label="Tirar">${ICONES.lixo}</button></span>`).join('')
      return `<div class="e-campo largo"><span>${d.rotulo}</span>
        <label class="e-solte" data-solte="${campo}"><input type="file" data-arquivo="${campo}" accept="${d.midia}/*"${d.varios ? ' multiple' : ''} hidden>
          <span>${lista.length && !d.varios ? 'Trocar o arquivo' : 'Escolher arquivo'} <small>ou solte aqui</small></span></label>
        ${previa ? `<div class="e-arquivos">${previa}</div>` : ''}</div>`
    }
    return ''
  }

  function formulario() {
    const a = abaAtual()
    const itens = itensDaAba()
    const item = itemEscolhido()
    if (!item) return '<p class="sub">Nada disponível nesta aba.</p>'
    const opcoes = itens.map((i) => `<option value="${i.id}"${i.id === item.id ? ' selected' : ''}>${esc(i.nome)}${i.pronta ? '' : i.operacao ? ' (falta o FFmpeg)' : ` (falta baixar ${GB(i.faltam.reduce((s, f) => s + f.bytes, 0))})`}</option>`).join('')
    const campos = item.campos.filter((c) => c !== 'semente')
    const temSemente = item.campos.includes('semente')
    const bloqueio = !item.pronta
      ? (item.operacao ? 'O FFmpeg não está instalado neste PC.' : `Este modelo ainda não foi baixado. No terminal, na pasta ia-local/estudio: node baixar.mjs ${item.id}`)
      : ''
    return `<form id="e-form" class="e-form" novalidate>
      <label class="e-campo largo"><span>${a.tipo === 'edicao-video' ? 'O que fazer' : a.tipo === 'ferramenta' ? 'Ferramenta' : 'Modelo'}</span>
        <select id="e-item">${opcoes}</select></label>
      ${fichaHtml(item)}
      ${compararHtml(item)}
      ${campos.map((c) => campoHtml(item, c)).join('')}
      ${temSemente ? `<details class="e-avancado largo"><summary>Avançado</summary>${campoHtml(item, 'semente')}</details>` : ''}
      ${enviadoHtml(item)}
      <div class="e-acoes largo">${bloqueio ? `<span class="e-bloqueio">${esc(bloqueio)}</span>` : '<span class="e-estimativa" id="e-estimativa"></span>'}
        <button type="submit" class="primario"${item.pronta ? '' : ' disabled'}>${a.botao}</button></div>
    </form>`
  }

  // ---------- ficha do modelo, comparação e tempo estimado ----------

  const medidor = (n) => `<span class="e-medidor" role="img" aria-label="${n} de 5">${[1, 2, 3, 4, 5].map((i) => `<i${i <= n ? ' class="on"' : ''}></i>`).join('')}</span>`
  const plural = (n, um, varios) => (n === 1 ? um : varios)

  /** O que é o modelo escolhido, quanto entrega e quanto custa em tempo, placa e disco. */
  function fichaHtml(item) {
    const f = FICHAS[item.id] ?? {}
    const specs = [f.metodo, f.tamanho, f.placa ? `pico de ${num(f.placa, 1)} GB na placa` : null, item.bytes ? `${GB(item.bytes)} em disco` : null, f.licenca ? `licença: ${f.licenca}` : null].filter(Boolean)
    return `<div class="e-ficha largo">
      <div class="e-ficha-topo"><strong>${esc(item.nome)}</strong>${f.recomendado ? '<span class="selo ok">recomendado</span>' : ''}${f.tipo ? `<span class="e-tipo">${esc(f.tipo)}</span>` : ''}</div>
      <p class="e-resumo">${esc(item.resumo)}</p>
      <div class="e-medidas">
        ${f.qualidade ? `<div><span>Qualidade</span><b>${medidor(f.qualidade)}${NOTAS[f.qualidade]}</b></div>` : ''}
        <div><span>${COMPARAVEIS.has(abaAtual().tipo) ? 'Tempo, já carregado' : 'Tempo'}</span><b id="e-ficha-tempo"></b></div>
        ${COMPARAVEIS.has(abaAtual().tipo) ? '<div><span>Contra os outros</span><b id="e-ficha-relativo"></b></div>' : ''}
      </div>
      ${specs.length ? `<ul class="e-specs">${specs.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : ''}
      ${f.bom ? `<p><b>Melhor para:</b> ${esc(f.bom)}</p>` : ''}
      ${f.limite ? `<p><b>Limite:</b> ${esc(f.limite)}</p>` : ''}
      ${f.porque ? `<p class="e-base"><b>${f.qualidade ? 'Por que essa nota' : 'Nos testes'}:</b> ${esc(f.porque)}</p>` : ''}
    </div>`
  }

  /** Todos os itens da aba lado a lado; clicar no nome escolhe. */
  function compararHtml(item) {
    const itens = itensDaAba()
    if (itens.length < 2) return ''
    const tipo = abaAtual().tipo
    const oQue = tipo === 'edicao-video' ? `as ${itens.length} operações` : tipo === 'ferramenta' ? `as ${itens.length} ferramentas` : `os ${itens.length} modelos`
    const comNota = itens.some((i) => FICHAS[i.id]?.qualidade)
    const comPlaca = itens.some((i) => FICHAS[i.id]?.placa)
    const linhas = itens.map((i) => {
      const f = FICHAS[i.id] ?? {}
      return `<tr${i.id === item.id ? ' class="atual"' : ''}>
        <td><div class="e-nome"><button type="button" class="e-escolher" data-escolher="${i.id}"${i.pronta ? '' : ' disabled'}${i.id === item.id ? ' aria-current="true"' : ''}>${esc(i.nome)}</button>${f.recomendado ? '<span class="selo ok">recomendado</span>' : ''}</div></td>
        ${comNota ? `<td>${f.qualidade ? `${medidor(f.qualidade)}${NOTAS[f.qualidade]}` : '<span class="e-sem">sem nota</span>'}</td>` : ''}
        <td data-tempo-de="${i.id}"></td>
        ${comPlaca ? `<td class="num">${f.placa ? `${num(f.placa, 1)} GB` : tipo === 'edicao-video' ? 'não usa' : '—'}</td>` : ''}
        <td class="e-quebra">${esc(f.bom ?? i.resumo)}</td></tr>`
    }).join('')
    return `<details class="e-comparar largo"${e.comparando ? ' open' : ''}><summary>Comparar ${oQue} desta aba</summary>
      <div class="tabela-wrap"><table class="dados e-tabela"><thead><tr><th>${tipo === 'edicao-video' ? 'Operação' : tipo === 'ferramenta' ? 'Ferramenta' : 'Modelo'}</th>${comNota ? '<th>Qualidade</th>' : ''}<th>${COMPARAVEIS.has(tipo) ? 'Tempo, já carregado' : 'Tempo'}</th>${comPlaca ? '<th class="num">Placa</th>' : ''}<th>Melhor para</th></tr></thead><tbody>${linhas}</tbody></table></div>
      <p class="e-rodape">${COMPARAVEIS.has(tipo) ? 'O tempo é para o pedido como está preenchido agora. ' : ''}${comNota ? 'A qualidade é uma nota de 1 a 5 dentro desta aba, tirada de poucas amostras julgadas a olho neste PC e de rankings públicos. ' : ''}Tempos medidos em 17/12/2026 nesta placa; depois dos seus primeiros trabalhos, a estimativa passa a usar os seus tempos.</p></details>`
  }

  /** Segundos de vídeo que o item vai receber (soma dos arquivos escolhidos). null = não há vídeo de entrada ou ainda não foi escolhido. */
  function duracaoDaEntrada(item) {
    let total = 0
    for (const campo of item.campos) {
      const d = definicao(item, campo)
      if (d?.tipo !== 'arquivo' || d.midia !== 'video') continue
      for (const a of e.arquivos[`${item.id}.${chaveDe(campo)}`] ?? []) total += Number(a.info?.duracao) || 0
    }
    return total > 0 ? total : null
  }
  const unidadesDe = (t) => Fichas.unidades(t.receita, t.parametros, e.duracoes[t.id] ?? null)

  function guardarDuracao(id, segundos) {
    if (!(segundos > 0)) return
    e.duracoes[id] = segundos
    const chaves = Object.keys(e.duracoes)
    for (const k of chaves.slice(0, Math.max(0, chaves.length - 300))) delete e.duracoes[k]
    localStorage.setItem('estudio.duracoes', JSON.stringify(e.duracoes))
  }

  /** O modelo deste item ainda vai ser carregado? Sim se o motor está desligado ou se o último trabalho usou outro. */
  function vaiCarregar(id) {
    if (!FICHAS[id]?.tempo?.frio) return false
    if (!e.dados?.motor?.ligado) return true
    const ultimo = e.trabalhos.find((t) => ATIVOS.includes(t.estado) || t.inicio)
    return ultimo?.receita !== id
  }

  const estimativaDoTrabalho = (t) => Fichas.estimar(t.receita, t.parametros, { duracaoEntrada: e.duracoes[t.id] ?? null, trabalhos: e.trabalhos, unidadesDe })

  /** Segundos que faltam para um trabalho ativo terminar; null quando não há base para estimar. */
  function restante(t) {
    const est = estimativaDoTrabalho(t)
    if (!(est.seg > 0)) return null
    if (t.estado !== 'rodando' || !t.inicio) return est.seg
    return Math.max(0, est.seg - (Date.now() - Date.parse(t.inicio)) / 1000)
  }

  /** Quanto falta para a placa ficar livre: soma do que resta dos trabalhos dados. `incerto` = algum deles não tem estimativa. */
  function esperaDe(trabalhos) {
    let seg = 0
    let incerto = false
    for (const t of trabalhos) { const r = restante(t); if (r == null) incerto = true; else seg += r }
    return { seg, incerto }
  }

  /** Linha de previsão no cartão de um trabalho que ainda não terminou. */
  function previsaoHtml(t) {
    const est = estimativaDoTrabalho(t)
    if (t.estado === 'rodando' && t.inicio) {
      if (!(est.seg > 0)) return ''
      const passou = (Date.now() - Date.parse(t.inicio)) / 1000
      return passou > est.seg ? `Passou do previsto (${Fichas.aprox(est.seg)}); ainda trabalhando.` : `Faltam ${Fichas.aprox(est.seg - passou)} de ${Fichas.aprox(est.seg)} previstos.`
    }
    const previsto = est.seg > 0 ? `Previsto: ${Fichas.aprox(est.seg)}.` : ''
    if (t.estado === 'esperando') return previsto
    const naFrente = e.trabalhos.filter((x) => x.id < t.id && ATIVOS.includes(x.estado))
    if (!naFrente.length) return previsto
    const { seg, incerto } = esperaDe(naFrente)
    return `Começa em ${incerto ? 'pelo menos ' : ''}${Fichas.aprox(seg)}. ${previsto}`.trim()
  }

  /** Previsão para um pedido ainda não enviado: o número, de onde ele vem e o que pode fazê-lo errar. */
  function previsao(id, p, duracaoEntrada, frio = vaiCarregar(id)) {
    const f = FICHAS[id] ?? {}
    const est = Fichas.estimar(id, p, { duracaoEntrada, trabalhos: e.trabalhos, unidadesDe, frio })
    if (est.falta === 'arquivo') {
      const ritmo = Fichas.ritmoEmPalavras(id)
      return { curto: ritmo || 'sem medição', base: ritmo ? 'Escolha o arquivo para fechar a conta.' : 'Ainda sem medição neste PC: a estimativa aparece depois do primeiro trabalho.' }
    }
    if (est.falta === 'medida') {
      return { curto: 'sem medição', base: Fichas.variante(p) ? 'O modo completo (sem os 4 passos) não foi medido neste PC: espere várias vezes o tempo do modo rápido.' : 'Ainda sem medição neste PC: a estimativa aparece depois do primeiro trabalho.' }
    }
    const partes = [est.base === 'historico'
      ? `Pelo${plural(est.n, ' seu último trabalho', `s seus ${est.n} últimos trabalhos`)} deste tipo neste PC.`
      : `Pela medição de 17/12 neste PC (${f.tempo.medido}).`]
    if (est.carga > 0) partes.push(`Inclui ${Fichas.aprox(est.carga)} para carregar o modelo.`)
    if (est.base === 'medicao' && Fichas.foraDaMedicao(id, p)) partes.push('Este pedido está fora do que foi medido: a conta é extrapolação e pode errar bastante.')
    return { curto: Fichas.aprox(est.seg), seg: est.seg, base: partes.join(' ') }
  }

  const por = (el, html) => { if (el && el.innerHTML !== html) el.innerHTML = html }

  /** Preenche e mantém em dia os tempos da ficha, da tabela e do botão, sem redesenhar o formulário. */
  function atualizarTempos() {
    const item = itemEscolhido()
    if (!item || !$('#e-form')) return
    const p = lerFormulario(item)
    const dur = duracaoDaEntrada(item)
    const comparavel = COMPARAVEIS.has(abaAtual().tipo)
    // Ficha e tabela comparam os modelos já carregados; só a linha do botão soma a carga e a fila, que são deste pedido.
    const minha = previsao(item.id, p, dur)
    const outras = itensDaAba().map((i) => ({ i, pr: previsao(i.id, p, i.id === item.id || comparavel ? dur : null, false) }))
    const carregado = outras.find((o) => o.i.id === item.id).pr
    por($('#e-ficha-tempo'), esc(carregado.curto))

    for (const { i, pr } of outras) {
      const celula = vista().querySelector(`[data-tempo-de="${i.id}"]`)
      por(celula, esc(pr.curto))
      if (celula && celula.title !== pr.base) celula.title = pr.base
    }
    if (comparavel) {
      const comTempo = outras.filter((o) => o.pr.seg > 0)
      const maisRapido = comTempo.reduce((m, o) => (!m || o.pr.seg < m.pr.seg ? o : m), null)
      let relativo = 'sem base para comparar'
      if (carregado.seg > 0 && comTempo.length > 1) {
        const vezes = carregado.seg / maisRapido.pr.seg
        relativo = maisRapido.i.id === item.id || vezes < 1.15 ? 'entre os mais rápidos da aba' : `${num(vezes, vezes < 3 ? 1 : 0)}× o tempo do mais rápido (${esc(maisRapido.i.nome)})`
      }
      por($('#e-ficha-relativo'), relativo)
    }

    const ativos = e.trabalhos.filter((t) => ATIVOS.includes(t.estado))
    const espera = esperaDe(ativos)
    const fila = ativos.length ? `<small>${ativos.length} ${plural(ativos.length, 'trabalho', 'trabalhos')} na frente: este começa em ${espera.incerto ? 'pelo menos ' : ''}${Fichas.aprox(espera.seg)}.</small>` : ''
    por($('#e-estimativa'), `<strong>Tempo estimado: ${esc(minha.curto)}</strong><small>${esc(minha.base)}</small>${fila}`)
  }

  // Campos que valem só para um pedido e por isso saem do formulário depois do envio.
  const DO_PEDIDO = new Set(['semente', 'inicio', 'fim', 'instante'])
  const FRASE_ENVIADO = {
    fila: 'Pedido enviado. Está na fila, aguardando a vez. Acompanhe em Resultados, logo abaixo.',
    esperando: 'Pedido enviado. Está esperando a placa ficar livre. Acompanhe em Resultados, logo abaixo.',
    rodando: 'Pedido enviado. Já está gerando. Acompanhe em Resultados, logo abaixo.',
    pronto: 'O último pedido ficou pronto. Está em Resultados, logo abaixo.',
    erro: 'O último pedido deu erro. O motivo está em Resultados, logo abaixo.',
    cancelado: 'O último pedido foi cancelado.',
  }
  const trabalhoEnviado = () => (e.enviado ? e.trabalhos.find((t) => t.id === e.enviado.id) : null)

  /** Confirmação do envio, ao lado do botão. Some quando o trabalho é apagado ou outro pedido é enviado. */
  function enviadoHtml(item) {
    const t = trabalhoEnviado()
    if (!t || e.enviado.item !== item.id) return ''
    return `<div class="e-enviado largo" id="e-enviado" role="status" data-estado="${t.estado}"><span id="e-enviado-texto">${esc(FRASE_ENVIADO[t.estado] ?? 'Pedido enviado.')}</span>
      <button type="button" class="secundario" data-reaproveitar title="Traz de volta o texto e os arquivos deste pedido">Reaproveitar o pedido</button></div>`
  }

  /** Mantém a confirmação em dia sem redesenhar o formulário (a pessoa pode estar digitando o próximo pedido). */
  function atualizarEnviado() {
    const el = $('#e-enviado')
    if (!el) return
    const t = trabalhoEnviado()
    if (!t) { el.remove(); e.enviado = null; return }
    if (el.dataset.estado === t.estado) return
    el.dataset.estado = t.estado
    $('#e-enviado-texto').textContent = FRASE_ENVIADO[t.estado] ?? 'Pedido enviado.'
  }

  function midiaHtml(t) {
    if (!t.arquivos.length) return ''
    return `<div class="e-midias">${t.arquivos.map((a) => a.midia === 'image' ? `<a href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="Resultado" loading="lazy"></a>`
      : a.midia === 'video' ? `<video src="${esc(a.url)}" controls preload="metadata" playsinline></video>`
      : a.midia === 'audio' ? `<audio src="${esc(a.url)}" controls preload="none"></audio>` : '').join('')}</div>`
  }

  const ESTADOS = { fila: 'na fila', esperando: 'esperando a placa', rodando: 'gerando', pronto: 'pronto', erro: 'erro', cancelado: 'cancelado' }
  function nomeDe(id) { return e.dados?.receitas.find((r) => r.id === id)?.nome ?? e.dados?.operacoes.find((o) => o.id === id)?.nome ?? id }

  function cartaoTrabalho(t) {
    const ativo = ['fila', 'esperando', 'rodando'].includes(t.estado)
    const p = t.parametros
    const resumo = p.prompt ?? p.texto ?? ''
    const meta = [nomeDe(t.receita), t.segundos ? tempo(t.segundos) : null, t.vram_pico ? `pico de ${num(t.vram_pico / 1024, 1)} GB na placa` : null,
      Number.isFinite(p.semente) ? `semente ${p.semente}` : null].filter(Boolean).join(' · ')
    const primeiro = t.arquivos[0]
    const prev = ativo ? previsaoHtml(t) : ''
    const acoes = ativo
      ? '<button class="secundario" data-acao="cancelar">Cancelar</button>'
      : `${primeiro ? `<a class="secundario" href="${esc(primeiro.url)}" download>Baixar</a>` : ''}
         ${primeiro?.midia === 'image' ? '<button class="secundario" data-acao="usar" data-aba="editar">Editar</button><button class="secundario" data-acao="usar" data-aba="video">Animar</button><button class="secundario" data-acao="usar" data-aba="ferramentas">Ampliar</button>' : ''}
         ${primeiro?.midia === 'video' ? '<button class="secundario" data-acao="usar" data-aba="editar-video">Editar</button><button class="secundario" data-acao="usar" data-aba="ferramentas">Melhorar</button>' : ''}
         <button class="secundario" data-acao="repetir">Repetir</button><button class="perigo-btn" data-acao="apagar">Apagar</button>`
    return `<article class="e-trabalho ${t.estado}" data-id="${t.id}">
      ${midiaHtml(t)}
      <div class="e-info"><div class="e-linha"><span class="selo ${t.estado === 'erro' ? 'erro' : t.estado === 'pronto' ? 'ok' : 'alerta'}">${ESTADOS[t.estado] ?? t.estado}</span><span class="meta">${esc(meta)}</span></div>
        ${ativo ? `${barra(t.progresso, 1)}<span class="detalhe">${esc(t.etapa || (t.estado === 'fila' ? 'aguardando a vez' : 'carregando o modelo'))}</span>${prev ? `<span class="detalhe e-previsao">${esc(prev)}</span>` : ''}` : ''}
        ${resumo ? `<p class="e-prompt">${esc(resumo)}</p>` : ''}
        ${t.erro ? `<p class="e-erro">${esc(t.erro)}</p>` : ''}
        <div class="e-botoes">${acoes}</div></div></article>`
  }

  function cabecalho() {
    const d = e.dados
    if (!d) return ''
    const m = d.motor
    const estado = d.ocupado ? 'Gerando agora' : m.ligado ? 'Motor ligado' : 'Motor desligado'
    const detalhe = m.ligado && m.vramTotal ? `${num((m.vramTotal - m.vramLivre) / 1073741824, 1)} de ${num(m.vramTotal / 1073741824, 1)} GB da placa em uso` : 'Liga sozinho quando você pede algo e desliga depois de 10 minutos parado.'
    return `<div class="e-topo"><div><h2>Estúdio</h2><p class="sub">Imagem, vídeo, edição e música feitos neste PC. O modelo de texto e o Estúdio se revezam na placa.</p></div>
      <div class="e-motor"><span class="ponto ${m.ligado ? 'ligado' : 'desligado'}"></span><div><strong>${estado}</strong><small>${detalhe}</small></div>
        ${m.ligado && m.nosso && !d.ocupado ? '<button class="secundario" data-motor="desligar">Desligar</button>' : ''}</div></div>`
  }

  function desenhar() {
    const v = vista()
    const rolagemAntes = v.scrollTop
    const dono = document.activeElement?.id
    const tipo = abaAtual().tipo
    const lista = e.trabalhos.filter((t) => t.tipo === tipo)
    v.innerHTML = `<div class="pagina-conteudo">
      ${cabecalho()}
      <nav class="e-abas" role="tablist">${ABAS.map((a) => `<a role="tab" href="#/estudio/${a.id}" class="${a.id === e.aba ? 'ativo' : ''}" aria-selected="${a.id === e.aba}">${a.nome}</a>`).join('')}</nav>
      <section class="secao"><h3>${abaAtual().titulo}</h3>${e.dados ? formulario() : '<p class="sub">Carregando…</p>'}</section>
      <section class="secao"><h3>Resultados</h3><div class="e-lista" id="e-lista">${lista.length ? lista.map(cartaoTrabalho).join('') : '<p class="sub">Nada por aqui ainda.</p>'}</div></section>
    </div>`
    v.scrollTop = rolagemAntes
    if (dono) document.getElementById(dono)?.focus()
    atualizarTempos()
  }

  /** Atualiza só a lista de resultados, para não apagar o que a pessoa está digitando. */
  function desenharLista() {
    const el = $('#e-lista')
    if (!el) return desenhar()
    atualizarEnviado()
    atualizarTempos()
    const tocando = [...el.querySelectorAll('video, audio')].some((m) => !m.paused)
    if (tocando) return
    const lista = e.trabalhos.filter((t) => t.tipo === abaAtual().tipo)
    const html = lista.length ? lista.map(cartaoTrabalho).join('') : '<p class="sub">Nada por aqui ainda.</p>'
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html }
  }

  // ---------- dados ----------

  async function carregar(tudo = true) {
    try {
      if (tudo || !e.dados) e.dados = await api('GET', '/api/estudio/estado')
      e.trabalhos = await api('GET', '/api/estudio/trabalhos?limite=80')
    } catch (err) { aviso(err.message) }
  }

  function agendar() {
    clearTimeout(e.timer)
    if (rota().vista !== 'estudio') return
    const ativo = e.trabalhos.some((t) => ['fila', 'esperando', 'rodando'].includes(t.estado))
    e.timer = setTimeout(async () => {
      const antes = e.dados?.ocupado
      await carregar(!ativo || antes !== ativo)
      if (rota().vista === 'estudio') { desenharLista(); agendar() }
    }, ativo ? 2000 : 12_000)
  }

  function lerFormulario(item) {
    const v = valores(item)
    for (const el of vista().querySelectorAll('[data-campo]')) {
      const chave = chaveDe(el.dataset.campo)
      v[chave] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value
    }
    return v
  }

  async function enviarArquivos(item, campo, arquivos) {
    const d = definicao(item, campo)
    const chave = `${item.id}.${chaveDe(campo)}`
    for (const arq of arquivos) {
      e.enviando++
      aviso(`Enviando ${arq.name}…`)
      try {
        const r = await fetch(`/api/estudio/enviar?nome=${encodeURIComponent(arq.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: arq })
        const j = await r.json()
        if (!r.ok) throw new Error(j.erro || `Erro ${r.status}`)
        e.arquivos[chave] = d.varios ? [...(e.arquivos[chave] ?? []), j] : [j]
      } catch (err) { aviso(err.message) } finally { e.enviando-- }
    }
    lerFormulario(item)
    desenhar()
  }

  async function gerar() {
    const item = itemEscolhido()
    if (!item) return
    if (e.enviando) { aviso('Espere o envio do arquivo terminar.'); return }
    const p = { ...lerFormulario(item) }
    for (const campo of item.campos) {
      const d = definicao(item, campo)
      if (d?.tipo !== 'arquivo') continue
      const lista = e.arquivos[`${item.id}.${chaveDe(campo)}`] ?? []
      p[chaveDe(campo)] = d.varios ? lista.map((a) => a.nome) : lista[0]?.nome
      if (!campo.endsWith('?') && campo !== 'imagem2' && !lista.length) { aviso(`Falta escolher: ${d.rotulo.toLowerCase()}.`); return }
    }
    // Número fora da faixa não é enviado: a receita cortaria o valor em silêncio e o resultado sairia diferente do pedido.
    for (const campo of item.campos) {
      const d = definicao(item, campo)
      const valor = p[chaveDe(campo)]
      if (d?.tipo !== 'numero' || valor === '' || valor == null) continue
      if ((d.min != null && valor < d.min) || (d.max != null && valor > d.max)) {
        aviso(`${d.rotulo.replace(/ \(.*\)$/, '')}: use um valor de ${num(d.min)} a ${num(d.max)}.`)
        $(`#ec-${campo.replace('?', '')}`)?.focus()
        return
      }
    }
    if (item.campos.includes('prompt') && !String(p.prompt ?? '').trim()) { aviso('Escreva o pedido.'); $('#ec-prompt')?.focus(); return }
    if (e.mandando) return
    e.mandando = true
    const botao = $('#e-form button[type="submit"]')
    const rotuloDoBotao = botao?.textContent
    if (botao) { botao.disabled = true; botao.textContent = 'Enviando…' }
    const duracao = duracaoDaEntrada(item)
    try {
      const t = await api('POST', '/api/estudio/trabalhos', { receita: item.id, parametros: p })
      guardarDuracao(t.id, duracao)
      limparFormulario(item, t)
      aviso('Pedido enviado.')
      await carregar(true)
      desenhar()
      agendar()
    } catch (err) {
      aviso(err.message)
      if (botao?.isConnected) { botao.disabled = false; botao.textContent = rotuloDoBotao }
    } finally { e.mandando = false }
  }

  /**
   * Depois de enviar: guarda o que foi mandado e esvazia o que é daquele pedido (textos, arquivos,
   * semente e tempos de corte). O que é preferência (modelo, formato, tamanho, chaves) fica.
   */
  function limparFormulario(item, trabalho) {
    const v = valores(item)
    const guardado = { valores: { ...v }, arquivos: {} }
    for (const campo of item.campos) {
      const d = definicao(item, campo)
      const chave = chaveDe(campo)
      if (d?.tipo === 'arquivo') {
        const k = `${item.id}.${chave}`
        guardado.arquivos[k] = e.arquivos[k] ?? []
        delete e.arquivos[k]
      } else if (campo === 'prompt' || d?.tipo === 'texto' || DO_PEDIDO.has(chave)) delete v[chave]
    }
    e.enviado = { item: item.id, id: trabalho.id, ...guardado }
  }

  /** Traz de volta ao formulário o pedido que acabou de ser enviado, para mandar de novo com ajustes. */
  function reaproveitar() {
    const s = e.enviado
    const item = itemEscolhido()
    if (!s || !item || s.item !== item.id) return
    e.valores[item.id] = { ...s.valores }
    Object.assign(e.arquivos, s.arquivos)
    e.enviado = null
    desenhar()
    $('#ec-prompt')?.focus()
  }

  async function acao(id, b) {
    const t = e.trabalhos.find((x) => x.id === id)
    if (!t) return
    const a = b.dataset.acao
    try {
      if (a === 'cancelar') await api('POST', `/api/estudio/trabalhos/${id}/cancelar`)
      if (a === 'apagar') { if (!confirm('Apagar este resultado e os arquivos dele?')) return; await api('POST', `/api/estudio/trabalhos/${id}/apagar`) }
      if (a === 'repetir') {
        const novo = await api('POST', '/api/estudio/trabalhos', { receita: t.receita, parametros: { ...t.parametros, semente: '' } })
        guardarDuracao(novo.id, e.duracoes[t.id])
      }
      if (a === 'usar') {
        const arq = await api('POST', `/api/estudio/trabalhos/${id}/usar`, { arquivo: t.arquivos[0].caminho })
        e.aba = b.dataset.aba
        const midia = arq.midia
        // Põe o arquivo em toda receita da aba de destino que aceite esse tipo de entrada.
        for (const item of itensDaAba()) {
          const campo = item.campos.find((c) => CAMPOS[c]?.tipo === 'arquivo' && CAMPOS[c].midia === midia && !CAMPOS[c].varios && c !== 'imagem2')
          if (campo) e.arquivos[`${item.id}.${chaveDe(campo)}`] = [arq]
        }
        const destino = itensDaAba().find((i) => i.pronta && e.arquivos[`${i.id}.${midia === 'image' ? 'imagem' : 'video'}`])
        if (destino) e.escolha[e.aba] = destino.id
        location.hash = `#/estudio/${e.aba}`
        desenhar()
        vista().scrollTop = 0
        return
      }
      await carregar(false)
      desenharLista()
      agendar()
    } catch (err) { aviso(err.message) }
  }

  // ---------- eventos ----------

  function ligarEventos() {
    const v = vista()
    v.addEventListener('submit', (ev) => { if (ev.target.id === 'e-form') { ev.preventDefault(); gerar() } })
    v.addEventListener('change', (ev) => {
      const item = itemEscolhido()
      if (ev.target.id === 'e-item') { if (item) lerFormulario(item); e.escolha[e.aba] = ev.target.value; localStorage.setItem('estudio.escolha', JSON.stringify(e.escolha)); desenhar(); return }
      if (ev.target.dataset.arquivo && ev.target.files.length) enviarArquivos(item, ev.target.dataset.arquivo, [...ev.target.files])
    })
    v.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && ev.target.closest('#e-form')) { ev.preventDefault(); gerar() } })
    // Mudar tamanho, duração ou modo refaz a conta do tempo na hora.
    v.addEventListener('input', (ev) => { if (ev.target.closest('#e-form') && ev.target.id !== 'e-item') atualizarTempos() })
    // "toggle" não sobe na árvore: por isso a captura. Guarda se a comparação está aberta, para sobreviver ao redesenho.
    v.addEventListener('toggle', (ev) => { if (ev.target.classList?.contains('e-comparar')) e.comparando = ev.target.open }, true)
    v.addEventListener('click', async (ev) => {
      if (ev.target.closest('[data-reaproveitar]')) { reaproveitar(); return }
      const escolher = ev.target.closest('[data-escolher]')
      if (escolher) {
        const atual = itemEscolhido()
        if (atual) lerFormulario(atual)
        e.escolha[e.aba] = escolher.dataset.escolher
        localStorage.setItem('estudio.escolha', JSON.stringify(e.escolha))
        desenhar()
        return
      }
      const tirar = ev.target.closest('[data-tirar]')
      if (tirar) {
        const item = itemEscolhido()
        const chave = `${item.id}.${chaveDe(tirar.dataset.tirar)}`
        e.arquivos[chave] = (e.arquivos[chave] ?? []).filter((a) => a.nome !== tirar.dataset.nome)
        lerFormulario(item); desenhar(); return
      }
      const motor = ev.target.closest('[data-motor]')
      if (motor) {
        motor.disabled = true
        try { const r = await api('POST', `/api/estudio/motor/${motor.dataset.motor}`); if (!r.ok) aviso(r.erro) } catch (err) { aviso(err.message) }
        await carregar(true); desenhar(); return
      }
      const b = ev.target.closest('button[data-acao]')
      if (b) acao(Number(b.closest('.e-trabalho').dataset.id), b)
    })
    v.addEventListener('dragover', (ev) => { const z = ev.target.closest('[data-solte]'); if (z) { ev.preventDefault(); z.classList.add('sobre') } })
    v.addEventListener('dragleave', (ev) => ev.target.closest('[data-solte]')?.classList.remove('sobre'))
    v.addEventListener('drop', (ev) => {
      const z = ev.target.closest('[data-solte]')
      if (!z) return
      ev.preventDefault()
      z.classList.remove('sobre')
      if (ev.dataTransfer.files.length) enviarArquivos(itemEscolhido(), z.dataset.solte, [...ev.dataTransfer.files])
    })
  }

  let pronto = false
  async function abrir(aba) {
    if (!pronto) {
      pronto = true
      ligarEventos()
      try { e.escolha = JSON.parse(localStorage.getItem('estudio.escolha') ?? '{}') } catch { e.escolha = {} }
      try { e.duracoes = JSON.parse(localStorage.getItem('estudio.duracoes') ?? '{}') } catch { e.duracoes = {} }
    }
    const item = e.dados && itemEscolhido()
    if (item && $('#e-form')) lerFormulario(item)
    e.aba = ABAS.some((a) => a.id === aba) ? aba : (e.aba ?? 'imagem')
    // A confirmação de um pedido que já terminou não volta quando a pessoa troca de aba.
    if (e.enviado && !['fila', 'esperando', 'rodando'].includes(trabalhoEnviado()?.estado)) e.enviado = null
    if (!e.dados) desenhar()
    await carregar(true)
    if (rota().vista !== 'estudio') return
    desenhar()
    agendar()
  }
  const fechar = () => clearTimeout(e.timer)
  return { abrir, fechar }
})()
