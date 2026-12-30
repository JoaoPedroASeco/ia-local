// Acesso remoto ao chat pelo Tailscale Serve, só para uma conta.
//
// O chat continua escutando só em 127.0.0.1. Quem publica é o Tailscale deste PC ("tailscale serve"):
// ele recebe o pedido de um aparelho da mesma rede Tailscale, entrega aqui e acrescenta o cabeçalho
// Tailscale-User-Login com a conta de quem pediu (se o cliente mandar esse cabeçalho, o Serve apaga).
// Aqui se confere que a conta é a do dono. Aparelho com etiqueta, Funnel (internet aberta) e pedido
// sem identidade chegam sem o cabeçalho e são recusados.
//
// Liga com um arquivo (padrão %LLM_RAIZ%\chat\remoto.json):
//   { "host": "nome-do-pc.tailxxxx.ts.net", "login": "conta@exemplo.com" }
// Sem o arquivo nada muda: só 127.0.0.1/localhost. O arquivo é relido a cada pedido de fora, então
// apagá-lo desliga o acesso remoto na hora, sem reiniciar o chat.
//
// Registro ao lado do arquivo (remoto-acessos.log): recusas, escritas e aberturas da página.

import fs from 'node:fs'

// Cabeçalhos que só um proxy acrescenta: com eles o pedido não veio direto do navegador deste PC.
const ENCAMINHADO = /^(x-forwarded-|tailscale-|forwarded$|x-real-ip$|via$)/
const LIMITE_DO_REGISTRO = 2 * 1024 * 1024

export function lerConfig(texto) {
  let bruto
  try { bruto = JSON.parse(texto) } catch { return { erro: 'o arquivo não é JSON válido' } }
  const host = String(bruto?.host ?? '').trim().toLowerCase()
  const login = String(bruto?.login ?? '').trim().toLowerCase()
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net$/.test(host)) return { erro: 'o "host" precisa ser um nome do Tailscale, terminado em .ts.net' }
  if (!login || /\s/.test(login)) return { erro: 'falta o "login" (a conta do Tailscale que pode entrar)' }
  return { host, login }
}

export function criarRemoto({ arquivo, hostsLocais }) {
  const registro = arquivo.replace(/\.json$/i, '') + '-acessos.log'
  let lido = { assinatura: null, cfg: null }

  function anotar(linha) {
    try {
      if (fs.existsSync(registro) && fs.statSync(registro).size > LIMITE_DO_REGISTRO) fs.renameSync(registro, registro + '.1')
      fs.appendFileSync(registro, `${new Date().toISOString()} ${linha}\n`)
    } catch { /* o registro nunca derruba um pedido */ }
  }

  function config() {
    let st
    try { st = fs.statSync(arquivo) } catch { lido = { assinatura: null, cfg: null }; return null }
    const assinatura = `${st.mtimeMs}:${st.size}`
    if (assinatura !== lido.assinatura) {
      let cfg = null
      try { cfg = lerConfig(fs.readFileSync(arquivo, 'utf8').replace(/^\uFEFF/, '')) } catch (e) { cfg = { erro: e.message } }
      if (cfg.erro) { anotar(`configuracao invalida: ${cfg.erro}`); cfg = null }
      lido = { assinatura, cfg }
    }
    return lido.cfg
  }

  const limpo = (v) => String(v ?? '').replace(/[^\x20-\x7e]/g, '?').slice(0, 120)

  /**
   * Diz de onde vem o pedido: { tipo: 'local' }, { tipo: 'remoto', login, origem } ou
   * { tipo: 'recusado', erro }. `api` liga a conferência de pedido vindo de outro site.
   */
  function avaliar(req, { api = false } = {}) {
    const host = String(req.headers.host ?? '').toLowerCase()
    const local = hostsLocais.has(host)
    const encaminhado = Object.keys(req.headers).some((nome) => ENCAMINHADO.test(nome))
    if (local && !encaminhado) return { tipo: 'local' }

    const cfg = config()
    // Acesso remoto desligado: tudo o que não é local é recusado, como sempre foi.
    if (!cfg) return { tipo: 'recusado', erro: 'Host não permitido.' }

    const recusar = (motivo, erro = 'Acesso recusado.') => {
      anotar(`recusado ${limpo(req.method)} ${limpo((req.url ?? '').split('?')[0])} motivo="${motivo}" host="${limpo(host)}" conta="${limpo(req.headers['tailscale-user-login'])}"`)
      return { tipo: 'recusado', erro }
    }
    // O Serve pode entregar o pedido com o nome de fora ou com o endereço local; os dois valem.
    if (!(host === cfg.host || host === `${cfg.host}:443` || local)) return recusar('nome de host desconhecido', 'Host não permitido.')
    const login = req.headers['tailscale-user-login']
    if (typeof login !== 'string' || !login.trim()) return recusar('sem identidade do Tailscale')
    if (login.trim().toLowerCase() !== cfg.login) return recusar('outra conta')
    // Página de outro site aberta no aparelho do dono chegaria com a identidade dele: a API não atende.
    const site = req.headers['sec-fetch-site']
    if (api && site && site !== 'same-origin' && site !== 'none') return recusar('pedido de outro site')
    return { tipo: 'remoto', login: cfg.login, origem: `https://${cfg.host}` }
  }

  /** Registra o pedido remoto aceito quando ele termina: escritas, abertura da página e erros. */
  function acompanhar(req, res, caminho) {
    res.on('finish', () => {
      if (req.method !== 'GET' || caminho === '/' || res.statusCode >= 400) anotar(`atendido ${limpo(req.method)} ${limpo(caminho)} ${res.statusCode}`)
    })
  }

  return { avaliar, acompanhar, ligado: () => Boolean(config()), registro }
}
