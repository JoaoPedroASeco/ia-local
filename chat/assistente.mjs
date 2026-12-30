// Ponte para o assistente pessoal (ia-local-assistente, http://127.0.0.1:4300).
//
// O assistente só escuta neste PC. Para ele abrir no celular sem abrir porta nova nem mudar o
// Tailscale, o chat repassa /assistente/... para ele: quem chega de fora já passou pela trava do
// remoto.mjs (Tailscale Serve + conta do dono), igual ao resto do chat.
//
// Regras:
//  - escrita (POST, PUT, PATCH, DELETE) só com a origem da própria página, e de fora só com a origem
//    do endereço remoto: outro site aberto no navegador não consegue mandar pedidos ao assistente;
//  - o assistente recebe o pedido como se viesse dele mesmo (Host e Origin de 127.0.0.1:4300), que é
//    o que a proteção dele contra DNS rebinding aceita;
//  - os cabeçalhos do Tailscale não seguem adiante;
//  - CHAT_ASSISTENTE=off desliga a ponte (instâncias de teste não mostram dados de verdade).

import http from 'node:http'

export const PREFIXO = '/assistente'

// Cabeçalhos de uma conexão só, que não se repassam (RFC 9110, 7.6.1).
const DE_UMA_CONEXAO = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'te', 'trailer', 'upgrade', 'proxy-authorization', 'proxy-authenticate']

function json(res, status, corpo) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(corpo))
}

export function criarPonteAssistente({ alvo, hostsLocais }) {
  const ligada = Boolean(alvo) && alvo !== 'off'
  const destino = ligada ? new URL(alvo) : null

  return {
    ligada,
    alvo: ligada ? destino.origin : null,
    /** O pedido é para o assistente? */
    eDele: (caminho) => caminho === PREFIXO || caminho.startsWith(`${PREFIXO}/`),
    /** É a API dele (para a trava do remoto tratar como API)? */
    eApi: (caminho) => caminho.startsWith(`${PREFIXO}/api/`),

    encaminhar(req, res, url, acesso) {
      if (!ligada) return json(res, 404, { erro: 'O assistente pessoal não está ligado a este chat.' })
      // Sem a barra no fim, os endereços relativos da página dele apontariam para o chat.
      if (url.pathname === PREFIXO) {
        res.writeHead(308, { location: `${PREFIXO}/${url.search}` })
        return res.end()
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        const origem = req.headers.origin
        const origemOk = acesso.tipo === 'remoto' ? origem === acesso.origem : Boolean(origem) && hostsLocais.has(String(origem).replace(/^https?:\/\//, ''))
        if (!origemOk) return json(res, 403, { erro: 'Pedido recusado.' })
      }

      const cabecalhos = {}
      for (const [nome, valor] of Object.entries(req.headers)) {
        if (DE_UMA_CONEXAO.includes(nome) || nome.startsWith('tailscale-') || nome.startsWith('x-forwarded-')) continue
        cabecalhos[nome] = valor
      }
      cabecalhos.host = destino.host
      if (cabecalhos.origin) cabecalhos.origin = destino.origin
      if (cabecalhos.referer) delete cabecalhos.referer

      const pedido = http.request(
        { hostname: destino.hostname, port: destino.port, method: req.method, path: `${url.pathname.slice(PREFIXO.length)}${url.search}`, headers: cabecalhos },
        (resposta) => {
          const volta = {}
          for (const [nome, valor] of Object.entries(resposta.headers)) if (!DE_UMA_CONEXAO.includes(nome)) volta[nome] = valor
          res.writeHead(resposta.statusCode ?? 502, volta)
          resposta.pipe(res)
        },
      )
      pedido.on('error', () => {
        if (!res.headersSent) json(res, 502, { erro: 'O assistente pessoal não respondeu. Ele está no ar neste PC?' })
        else res.end()
      })
      // Quem pediu desistiu (aba fechada): não deixa o assistente trabalhando à toa.
      res.on('close', () => { if (!res.writableFinished) pedido.destroy() })
      req.pipe(pedido)
    },
  }
}
