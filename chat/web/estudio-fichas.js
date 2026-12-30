'use strict'
// Fichas dos modelos e métodos do Estúdio: o que cada um é, o que entrega e quanto demora neste PC.
//
// De onde vem cada coisa:
// - tempo e placa: medidos em 17/12/2026 na RTX 3060 de 8 GB (ia-local/estudio/README.md).
// - qualidade (1 a 5): compara só os itens da mesma aba. A base de cada nota está em "porque":
//   o que as amostras deste PC mostraram e, quando existe, a posição em ranking público.
//   São poucas amostras, julgadas a olho. Sem base para comparar, o item fica sem nota.
// - disco: não está aqui; vem da API (soma dos arquivos da receita).
//
// tempo = { seg, por, frio, medido }
//   seg     segundos por unidade com o modelo já na placa
//   por     megapixel | video480 (um segundo de vídeo em 480p) | entrada (um segundo do vídeo enviado) | fixo
//   frio    segundos a mais quando o modelo ainda não está carregado (0 = a medição já inclui a carga)
//   medido  com o que a medição foi feita; fora disso a estimativa é extrapolação
//   maxDuracao  duração máxima (segundos) que a medição cobriu, quando o tempo é fixo
//   tetoDuracao  a receita não gera mais que isso por vez (tem de bater com receitas.mjs; o teste confere)
//
// Este arquivo não toca na página: as funções são puras, para o teste em Node conferir (estudio/teste/fichas.test.mjs).

const Fichas = (() => {
  const FFMPEG = 'FFmpeg no processador (não ocupa a placa), H.264 em qualidade alta'
  const FICHAS = {
    // ---------- imagem ----------
    'z-turbo': {
      tipo: 'Texto → imagem', metodo: 'Destilado, 8 passos', tamanho: '6B de parâmetros', licenca: 'Apache-2.0', placa: 7.3,
      qualidade: 4, recomendado: true,
      porque: 'Nas amostras deste PC escreveu o texto do cartaz sem erro e desenhou mãos sem defeito. No ranking de modelos abertos da Artificial Analysis fica uns 110 pontos abaixo do Qwen-Image-2.1.',
      bom: 'Foto realista no dia a dia. É o mais rápido.',
      limite: 'Não aceita prompt negativo e varia menos entre uma semente e outra que a versão completa.',
      tempo: { seg: 15, por: 'megapixel', frio: 55, medido: '1 e 2 megapixels' },
    },
    'z-base': {
      tipo: 'Texto → imagem', metodo: 'Sem destilação, 25 passos', tamanho: '6B de parâmetros', licenca: 'Apache-2.0', placa: 7.4,
      qualidade: 4,
      porque: 'É o mesmo modelo do Turbo sem a destilação. A qualidade dos dois não foi comparada lado a lado neste PC.',
      bom: 'Variar bastante o resultado e usar prompt negativo.',
      limite: 'Uns 5× mais lento que o Turbo.',
      tempo: { seg: 77, por: 'megapixel', frio: 0, medido: '1 megapixel, uma medição' },
    },
    'qwen21-turbo': {
      tipo: 'Texto → imagem', metodo: 'Destilado, 8 passos', tamanho: '7B de parâmetros', licenca: 'Qwen Research (não comercial)', placa: 7.5,
      qualidade: 5,
      porque: 'É a versão de 8 passos do Qwen-Image-2.1, apontado como o melhor modelo aberto no LMArena em 16/12/2026. Nas amostras deste PC escreveu o texto do cartaz sem erro.',
      bom: 'Texto dentro da imagem (cartaz, capa) e cenas com muitos elementos.',
      limite: 'Licença só para pesquisa e avaliação: o resultado não pode ter uso comercial.',
      tempo: { seg: 18, por: 'megapixel', frio: 24, medido: '1 e 2 megapixels' },
    },
    'krea2-turbo': {
      tipo: 'Texto → imagem', metodo: 'Destilado; o próprio modelo reescreve o pedido', licenca: 'Krea 2 Community (termos não conferidos)', placa: 7.2,
      qualidade: 4,
      porque: 'Marca 1.117 pontos na categoria fotorrealista do LMArena (16/12/2026). Nas amostras deste PC acertou texto e mãos.',
      bom: 'Estética de fotografia e de ilustração.',
      limite: 'Uns 3× mais lento que os outros dois Turbo e o maior em disco.',
      tempo: { seg: 45, por: 'megapixel', frio: 10, medido: '1 megapixel' },
    },
    moss: {
      tipo: 'Texto → imagem', metodo: '25 passos; codificador de texto Qwen 3.5 9B, que reescreve o pedido', licenca: 'Apache-2.0', placa: 7.4,
      qualidade: 3,
      porque: 'Nas amostras deste PC acertou texto e mãos, como os outros. Não aparece nos rankings públicos consultados, então não há base para dizer que supera os demais.',
      bom: 'Alternativa de licença livre com 25 passos.',
      limite: 'Lento: mais de um minuto por imagem.',
      tempo: { seg: 69, por: 'megapixel', frio: 0, medido: '1 megapixel' },
    },

    // ---------- edição de imagem ----------
    'qwen21-editar': {
      tipo: 'Imagem + instrução → imagem', metodo: 'Sem destilação, 25 passos', tamanho: '7B de parâmetros', licenca: 'Qwen Research (não comercial)', placa: 7.5,
      qualidade: 5, recomendado: true,
      porque: 'No teste deste PC pôs óculos e trocou a blusa mantendo rosto e cabelo da pessoa.',
      bom: 'O resultado final. Aceita uma segunda imagem de referência.',
      limite: 'Licença só para pesquisa e avaliação.',
      tempo: { seg: 78, por: 'fixo', frio: 0, medido: 'imagem de cerca de 1 megapixel' },
    },
    'qwen21-turbo-editar': {
      tipo: 'Imagem + instrução → imagem', metodo: 'Destilado, 8 passos', tamanho: '7B de parâmetros', licenca: 'Qwen Research (não comercial)', placa: 7.5,
      qualidade: 4,
      porque: 'No teste deste PC trocou o fundo por uma praia mantendo a pessoa, com instrução em português.',
      bom: 'Testar a instrução rápido antes de gastar os 25 passos.',
      limite: 'Menos passos que a versão completa. Licença só para pesquisa e avaliação.',
      tempo: { seg: 46, por: 'fixo', frio: 0, medido: 'imagem de cerca de 1 megapixel' },
    },
    'moss-editar': {
      tipo: 'Imagem + instrução → imagem', metodo: '30 passos, com um LoRA de edição', licenca: 'Apache-2.0', placa: 7.4,
      qualidade: 2,
      porque: 'No teste deste PC trocou a pessoa: no pedido "dia de chuva, mantenha a mulher igual", a senhora de 70 anos virou uma mulher jovem.',
      bom: 'Só quando a licença livre for obrigatória e a imagem não for retrato.',
      limite: 'Não use em retrato. É o mais lento dos três.',
      tempo: { seg: 97, por: 'fixo', frio: 0, medido: 'imagem de cerca de 1 megapixel' },
    },

    // ---------- vídeo ----------
    'wan22-14b-t2v': {
      tipo: 'Texto → vídeo', metodo: 'Dois especialistas de 14B, 4 passos (LoRA lightx2v)', tamanho: '14B de parâmetros', licenca: 'Apache-2.0', placa: 7.4,
      qualidade: 5, recomendado: true,
      porque: 'No teste deste PC seguiu o pedido à risca, o que o 5B não fez no mesmo tempo.',
      bom: 'Cena criada só a partir do texto. 16 quadros por segundo.',
      limite: 'Gera no máximo 8 segundos por vez e sem som. Só 5 segundos em 480p foram medidos: 720p e durações maiores podem demorar bem mais que a conta mostra.',
      tempo: { seg: 72, por: 'video480', frio: 0, medido: '5 segundos em 480p, modo de 4 passos', tetoDuracao: 8 },
    },
    'wan22-14b-i2v': {
      tipo: 'Imagem + texto → vídeo', metodo: 'Dois especialistas de 14B, 4 passos (LoRA lightx2v)', tamanho: '14B de parâmetros', licenca: 'Apache-2.0', placa: 7.6,
      qualidade: 5,
      porque: 'No teste deste PC deu movimento à imagem seguindo o pedido à risca.',
      bom: 'Animar uma imagem pronta, mantendo o que está nela. 16 quadros por segundo.',
      limite: 'Gera no máximo 8 segundos por vez e sem som. Só 5 segundos em 480p foram medidos: 720p e durações maiores podem demorar bem mais que a conta mostra.',
      tempo: { seg: 76, por: 'video480', frio: 0, medido: '5 segundos em 480p, modo de 4 passos', tetoDuracao: 8 },
    },
    'wan22-5b': {
      tipo: 'Texto ou imagem → vídeo', metodo: 'Um modelo de 5B, 24 quadros por segundo', tamanho: '5B de parâmetros', licenca: 'Apache-2.0', placa: 7.4,
      qualidade: 3,
      porque: 'No teste deste PC errou detalhes do pedido que o 14B acertou, no mesmo tempo.',
      bom: 'Movimento mais fluido (24 quadros por segundo), com ou sem imagem inicial.',
      limite: 'Demora o mesmo que o 14B e segue pior o pedido. Sem som.',
      tempo: { seg: 70, por: 'video480', frio: 0, medido: '5 segundos em 480p' },
    },

    // ---------- ferramentas ----------
    'remover-fundo': {
      tipo: 'Imagem → PNG com transparência', metodo: 'BiRefNet v2, uma passada', licenca: 'não conferida',
      bom: 'Recortar pessoa, produto ou objeto do fundo.',
      tempo: { seg: 4.5, por: 'fixo', frio: 0, medido: 'uma imagem' },
    },
    'ampliar-imagem': {
      tipo: 'Imagem → imagem maior', metodo: 'SeedVR2 7B, um passo; recria detalhe', licenca: 'Apache-2.0', placa: 7.0,
      bom: 'Aumentar a resolução de foto ou imagem gerada.',
      limite: 'O tempo cresce com o tamanho da imagem e com o fator.',
      tempo: { seg: 19, por: 'fixo', frio: 0, medido: 'ampliar 2× até 1760×2368' },
    },
    interpolar: {
      tipo: 'Vídeo → vídeo com mais quadros', metodo: 'FILM, cria quadros intermediários', placa: 2.3,
      bom: 'Deixar o movimento mais fluido ou fazer câmera lenta.',
      tempo: { seg: 8.4, por: 'entrada', frio: 0, medido: 'vídeo de 5 segundos, dobrando os quadros' },
    },
    'ampliar-video': {
      tipo: 'Vídeo → vídeo com o dobro da resolução', metodo: 'RelayVSR, um passo', licenca: 'não conferida', placa: 7.2,
      recomendado: true,
      porque: 'Dobrou um vídeo de 480p para 1664×960 em 24 segundos. A qualidade contra o SeedVR2 não foi comparada lado a lado.',
      bom: 'Ampliar vídeo gerado aqui. Mantém o áudio.',
      tempo: { seg: 4.8, por: 'entrada', frio: 0, medido: 'vídeo de 5 segundos em 480p' },
    },
    'restaurar-video': {
      tipo: 'Vídeo → vídeo limpo e maior', metodo: 'SeedVR2 3B', licenca: 'Apache-2.0', placa: 7.2,
      porque: 'Levou 400 segundos no mesmo vídeo que o RelayVSR ampliou em 24. A qualidade dos dois não foi comparada lado a lado.',
      bom: 'Vídeo com compressão forte ou ruído, quando o tempo não importa.',
      limite: 'Transborda os 8 GB para a memória compartilhada e fica uns 17× mais lento que o RelayVSR.',
      tempo: { seg: 80, por: 'entrada', frio: 0, medido: 'vídeo de 5 segundos em 480p, ampliando 2×' },
    },

    // ---------- música ----------
    musica: {
      tipo: 'Texto (e letra) → música', metodo: 'ACE Music Flash', licenca: 'não conferida', placa: 7.5,
      bom: 'Trilha instrumental ou com voz a partir de uma descrição de estilo.',
      limite: 'A qualidade do som não foi julgada por ouvido: só o tempo foi medido. Músicas mais longas que 40 segundos não foram medidas.',
      tempo: { seg: 36, por: 'fixo', frio: 0, medido: 'músicas de 30 a 40 segundos', maxDuracao: 40 },
    },

    // ---------- edição de vídeo ----------
    cortar: { tipo: 'Vídeo → trecho', metodo: FFMPEG },
    juntar: { tipo: 'Vários vídeos → um vídeo', metodo: FFMPEG },
    vertical: { tipo: 'Vídeo → vídeo 9:16', metodo: FFMPEG },
    velocidade: { tipo: 'Vídeo → vídeo mais rápido ou mais lento', metodo: FFMPEG },
    comprimir: { tipo: 'Vídeo → MP4 menor', metodo: FFMPEG },
    estabilizar: { tipo: 'Vídeo → vídeo sem tremor', metodo: 'FFmpeg no processador, em duas passadas (analisa e depois corrige)' },
    trilha: { tipo: 'Vídeo + áudio → vídeo', metodo: FFMPEG },
    titulo: { tipo: 'Vídeo + texto → vídeo', metodo: FFMPEG },
    quadro: { tipo: 'Vídeo → imagem', metodo: 'FFmpeg no processador', tempo: { por: 'fixo' } },
    legendar: {
      tipo: 'Vídeo → vídeo legendado', metodo: 'Whisper large-v3 na placa transcreve; o FFmpeg grava a legenda', placa: 4.0,
      bom: 'Legenda em português gravada no vídeo, por frase ou palavra por palavra.',
      tempo: { seg: 0.17, por: 'entrada', frio: 0, medido: 'vídeo de 150 segundos' },
    },
    clipes: {
      tipo: 'Vídeo longo → cortes verticais legendados', metodo: 'Whisper transcreve, o Qwen 35B escolhe os trechos, o FFmpeg corta e legenda', placa: 4.4,
      bom: 'Tirar cortes para Reels e Shorts de um vídeo longo.',
      limite: 'Desliga o motor de imagem e liga o modelo de texto no meio do trabalho.',
      tempo: { seg: 0.56, por: 'entrada', frio: 0, medido: 'vídeo de 150 segundos, 2 cortes' },
    },
  }

  const MP_IMAGEM = { rascunho: 0.6, normal: 1, alta: 1.6, maxima: 2.1 }
  const MP_VIDEO = { '360p': 0.22, '480p': 0.38, '576p': 0.56, '720p': 0.88 }
  const NOTAS = ['', 'fraca', 'abaixo das outras', 'boa', 'alta', 'a mais alta']

  /** O modo fora do padrão muda o tempo de um jeito que a medição não cobre (Wan sem os 4 passos). */
  const variante = (p) => (p?.rapido === false ? 'completo' : '')

  /** Quanto trabalho um pedido representa, na unidade da ficha. null = falta saber a duração do arquivo. */
  function unidades(id, p = {}, duracaoEntrada = null) {
    const t = FICHAS[id]?.tempo
    const por = t?.por ?? 'entrada'
    if (por === 'megapixel') return MP_IMAGEM[p.qualidade] ?? 1
    if (por === 'video480') return Math.min(Number(p.duracao) > 0 ? Number(p.duracao) : 5, t.tetoDuracao ?? Infinity) * (MP_VIDEO[p.resolucao] ?? MP_VIDEO['480p']) / MP_VIDEO['480p']
    if (por === 'entrada') return duracaoEntrada > 0 ? duracaoEntrada : null
    return 1
  }

  const mediana = (lista) => { const o = [...lista].sort((a, b) => a - b); const m = o.length >> 1; return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2 }

  /**
   * Ritmo (segundos por unidade) tirado dos trabalhos que já terminaram neste PC com a mesma receita e o mesmo modo.
   * `unidadesDe(trabalho)` devolve as unidades daquele trabalho, ou null se não dá para saber.
   */
  function ritmoDoHistorico(id, p, trabalhos, unidadesDe) {
    const ritmos = []
    for (const t of trabalhos) {
      if (t.receita !== id || t.estado !== 'pronto' || !(t.segundos > 0) || variante(t.parametros) !== variante(p)) continue
      const u = unidadesDe(t)
      if (u > 0) ritmos.push(t.segundos / u)
      if (ritmos.length === 5) break
    }
    return ritmos.length ? { ritmo: mediana(ritmos), n: ritmos.length } : null
  }

  /**
   * Tempo previsto para um pedido.
   *   { seg, base: 'historico', n }   pelos trabalhos anteriores do próprio usuário
   *   { seg, base: 'medicao' }        pela medição de 17/12 guardada na ficha
   *   { falta: 'arquivo' }            depende da duração de um arquivo que ainda não foi escolhido
   *   { falta: 'medida' }             ninguém mediu ainda
   * `frio` (segundos) entra somado quando o modelo ainda vai ser carregado.
   */
  function estimar(id, p, { duracaoEntrada = null, trabalhos = [], unidadesDe = () => null, frio = false } = {}) {
    const f = FICHAS[id]
    const u = unidades(id, p, duracaoEntrada)
    const carga = frio ? (f?.tempo?.frio ?? 0) : 0
    const h = ritmoDoHistorico(id, p, trabalhos, unidadesDe)
    if (h && u != null) return { seg: h.ritmo * u + carga, base: 'historico', n: h.n, carga }
    if (u == null) return { falta: 'arquivo' }
    if (!(f?.tempo?.seg > 0) || variante(p)) return { falta: 'medida' }
    return { seg: f.tempo.seg * u + carga, base: 'medicao', carga }
  }

  /** A medição guardada cobre este pedido? Fora dela a conta é extrapolação e pode errar muito. */
  function foraDaMedicao(id, p = {}) {
    const t = FICHAS[id]?.tempo
    if (t?.por === 'video480') return Math.abs(unidades(id, p) - 5) > 0.01
    if (t?.maxDuracao) return Number(p.duracao) > t.maxDuracao
    return false
  }

  /** "~15 s", "~1 min 20 s", "~6 min e meio", "~12 min", "~1 h 10 min": arredondado, porque é estimativa. */
  function aprox(seg) {
    if (!(seg > 0)) return '~0 s'
    if (seg < 8) return `~${Math.max(1, Math.round(seg))} s`
    if (seg < 55) return `~${Math.round(seg / 5) * 5} s`
    if (seg < 115) { const resto = Math.round((seg - 60) / 10) * 10; return resto > 0 ? `~1 min ${resto} s` : '~1 min' }
    if (seg < 585) { const meios = Math.round(seg / 30); return `~${meios >> 1} min${meios % 2 ? ' e meio' : ''}` }
    const min = Math.round(seg / 60)
    if (min < 60) return `~${min} min`
    return `~${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`
  }

  /** O ritmo em palavras, para quando ainda não dá para fechar a conta ("~5 s por segundo de vídeo"). */
  function ritmoEmPalavras(id) {
    const t = FICHAS[id]?.tempo
    if (!(t?.seg > 0)) return ''
    const n = t.seg >= 10 ? Math.round(t.seg) : String(t.seg).replace('.', ',')
    if (t.por === 'megapixel') return `~${n} s por megapixel`
    if (t.por === 'video480') return `~${n} s por segundo de vídeo em 480p`
    if (t.por === 'entrada') return t.seg < 1 ? `~${Math.round(t.seg * 60)} s por minuto de vídeo` : `~${n} s por segundo de vídeo`
    return aprox(t.seg)
  }

  return { FICHAS, NOTAS, MP_IMAGEM, MP_VIDEO, variante, unidades, ritmoDoHistorico, estimar, foraDaMedicao, aprox, ritmoEmPalavras }
})()
