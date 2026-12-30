// Tabela de endereços que o leitor nunca acessa (proteção contra SSRF).
//
// Uma página da internet, ou um modelo enganado por ela, não pode usar o leitor para alcançar o
// que só este PC alcança: serviços em 127.0.0.1 (chat, modelos, gerenciador), a rede de casa,
// a rede Tailscale do dono (100.64.0.0/10 e *.ts.net) e os endereços de metadados de nuvem.
//
// Três conferências, todas aqui:
//   conferirUrl(texto)        esquema, credenciais, nome do host e IP escrito na própria URL;
//   motivoDaRecusaNome(host)  nomes que só existem em rede interna;
//   motivoDaRecusaIp(ip)      o endereço em que a conexão é feita de verdade (o leitor chama
//                             depois de resolver o DNS, dentro do lookup da conexão).
//
// A regra do IP é "só passa o que é endereço público": tudo o que a IANA marca como de uso
// especial é recusado, e no IPv6 só passa 2000::/3 (o bloco global), menos os pedaços especiais.

import net from 'node:net'

export class ErroEndereco extends Error {
  constructor(mensagem, codigo = 'endereco_recusado') {
    super(mensagem)
    this.name = 'ErroEndereco'
    this.codigo = codigo
  }
}

// ---------- IPv4 ----------

/** "192.168.0.1" -> [192, 168, 0, 1]. Só a forma comum: quatro números decimais sem zero à esquerda. */
export function analisarIPv4(texto) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(texto))
  if (!m) return null
  const partes = m.slice(1)
  if (partes.some((p) => p.length > 1 && p.startsWith('0'))) return null
  const n = partes.map(Number)
  return n.every((v) => v <= 255) ? n : null
}

function motivoIPv4([a, b, c]) {
  if (a === 0) return 'rede "este host" (0.0.0.0/8)'
  if (a === 10) return 'rede privada (10.0.0.0/8)'
  if (a === 100 && (b & 0xc0) === 64) return 'rede compartilhada/CGNAT (100.64.0.0/10), usada pelo Tailscale'
  if (a === 127) return 'endereço deste PC (127.0.0.0/8)'
  if (a === 169 && b === 254) return 'link-local (169.254.0.0/16)'
  if (a === 172 && (b & 0xf0) === 16) return 'rede privada (172.16.0.0/12)'
  if (a === 192 && b === 0 && c === 0) return 'uso especial (192.0.0.0/24)'
  if (a === 192 && b === 0 && c === 2) return 'endereço de documentação (192.0.2.0/24)'
  if (a === 192 && b === 88 && c === 99) return 'uso especial (192.88.99.0/24)'
  if (a === 192 && b === 168) return 'rede privada (192.168.0.0/16)'
  if (a === 198 && (b & 0xfe) === 18) return 'rede de testes (198.18.0.0/15)'
  if (a === 198 && b === 51 && c === 100) return 'endereço de documentação (198.51.100.0/24)'
  if (a === 203 && b === 0 && c === 113) return 'endereço de documentação (203.0.113.0/24)'
  if (a >= 224 && a <= 239) return 'multicast (224.0.0.0/4)'
  if (a >= 240) return 'reservado ou broadcast (240.0.0.0/4)'
  return null
}

// ---------- IPv6 ----------

/** Endereço IPv6 em 16 bytes, ou null. Não aceita zona ("%eth0"). */
export function analisarIPv6(texto) {
  let t = String(texto)
  if (t.startsWith('[') && t.endsWith(']')) t = t.slice(1, -1)
  if (t.includes('%') || !net.isIPv6(t)) return null
  // Final em IPv4 ("::ffff:1.2.3.4") vira dois grupos em hexa.
  const final4 = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(t)
  if (final4) {
    const o = final4.slice(2).map(Number)
    if (o.some((v) => v > 255)) return null
    t = `${final4[1]}${((o[0] << 8) | o[1]).toString(16)}:${((o[2] << 8) | o[3]).toString(16)}`
  }
  const lados = t.split('::')
  if (lados.length > 2) return null
  const esquerda = lados[0] ? lados[0].split(':') : []
  const direita = lados.length === 2 ? (lados[1] ? lados[1].split(':') : []) : null
  let grupos = esquerda
  if (direita) {
    const faltam = 8 - esquerda.length - direita.length
    if (faltam < 0) return null
    grupos = [...esquerda, ...Array(faltam).fill('0'), ...direita]
  }
  if (grupos.length !== 8) return null
  const bytes = new Uint8Array(16)
  for (let i = 0; i < 8; i++) {
    if (!/^[0-9a-f]{1,4}$/i.test(grupos[i])) return null
    const v = parseInt(grupos[i], 16)
    bytes[i * 2] = v >> 8
    bytes[i * 2 + 1] = v & 0xff
  }
  return bytes
}

function motivoIPv6(b) {
  const zeros = (de, ate) => { for (let i = de; i < ate; i++) if (b[i] !== 0) return false; return true }
  if (zeros(0, 16)) return 'endereço não especificado (::)'
  if (zeros(0, 15) && b[15] === 1) return 'endereço deste PC (::1)'
  if (zeros(0, 10) && b[10] === 0xff && b[11] === 0xff) return 'IPv4 mapeado em IPv6 (::ffff:0:0/96)'
  if (zeros(0, 12)) return 'IPv4 embutido em IPv6 (::/96)'
  if (b[0] === 0 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return 'tradução IPv6-IPv4 (64:ff9b::/32)'
  if ((b[0] & 0xfe) === 0xfc) return 'rede privada IPv6 (fc00::/7)'
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return 'link-local IPv6 (fe80::/10)'
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return 'rede local IPv6 antiga (fec0::/10)'
  if (b[0] === 0xff) return 'multicast IPv6 (ff00::/8)'
  if ((b[0] & 0xe0) !== 0x20) return 'fora do bloco público do IPv6 (2000::/3)'
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] < 0x02) return 'uso especial (2001::/23, inclui Teredo)'
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return 'endereço de documentação (2001:db8::/32)'
  if (b[0] === 0x20 && b[1] === 0x02) return 'túnel 6to4 (2002::/16)'
  if (b[0] === 0x3f && b[1] === 0xff && b[2] < 0x10) return 'endereço de documentação (3fff::/20)'
  return null
}

/**
 * Diz por que um endereço IP não pode ser acessado, ou null se é um endereço público.
 * Texto que não é IP válido também é recusado.
 */
export function motivoDaRecusaIp(ip) {
  const texto = String(ip ?? '')
  const v4 = analisarIPv4(texto)
  if (v4) return motivoIPv4(v4)
  const v6 = analisarIPv6(texto)
  if (v6) return motivoIPv6(v6)
  return 'não é um endereço IP válido'
}

// ---------- nomes ----------

// Sufixos que só resolvem dentro de uma rede (ou que nunca deveriam sair para a internet).
const SUFIXOS_INTERNOS = [
  'localhost', 'local', 'internal', 'ts.net', 'lan', 'home', 'home.arpa', 'corp', 'intranet',
  'localdomain', 'test', 'invalid', 'onion',
]

/** Diz por que um nome de host é recusado, ou null. Recebe o host já normalizado pela URL. */
export function motivoDaRecusaNome(host) {
  const nome = String(host ?? '').toLowerCase().replace(/\.+$/, '')
  if (!nome) return 'falta o nome do site'
  for (const s of SUFIXOS_INTERNOS) {
    if (nome === s || nome.endsWith(`.${s}`)) return `nome de rede interna (${s === nome ? nome : `*.${s}`})`
  }
  if (!nome.includes('.')) return 'nome sem domínio (só existe em rede interna)'
  return null
}

// ---------- URL ----------

/**
 * Confere uma URL antes de qualquer conexão e devolve o objeto URL.
 * `permitirEndereco(ip)` existe só para os testes (libera 127.0.0.1 dos servidores falsos).
 */
export function conferirUrl(texto, { permitirEndereco } = {}) {
  const bruto = String(texto ?? '').trim()
  if (!bruto) throw new ErroEndereco('Falta a URL.', 'url_invalida')
  if (bruto.length > 2000) throw new ErroEndereco('URL longa demais (mais de 2000 caracteres).', 'url_invalida')
  let url
  try { url = new URL(bruto) } catch { throw new ErroEndereco('URL inválida. Use o endereço completo, começando por https://', 'url_invalida') }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new ErroEndereco(`Só leio endereços http e https (recebi "${url.protocol}").`, 'esquema')
  }
  if (url.username || url.password) throw new ErroEndereco('URL com usuário ou senha não é aceita.', 'credenciais')

  const host = url.hostname
  const ipv6 = host.startsWith('[')
  if (ipv6 || net.isIPv4(host)) {
    // O analisador de URL aceita IP em decimal, octal e hexa ("http://2130706433/", "0x7f.1") e
    // devolve a forma comum. Quem escreve assim está escondendo o endereço: recuso a notação.
    if (!ipv6 && !bruto.toLowerCase().includes(`//${host}`)) {
      throw new ErroEndereco(`Endereço IP escrito de forma disfarçada (equivale a ${host}).`)
    }
    const ip = ipv6 ? host.slice(1, -1) : host
    const motivo = motivoDaRecusaIp(ip)
    if (motivo && !permitirEndereco?.(ip)) throw new ErroEndereco(`Endereço recusado: ${ip} é ${motivo}.`)
    return url
  }
  const motivo = motivoDaRecusaNome(host)
  if (motivo) throw new ErroEndereco(`Endereço recusado: "${host}" é ${motivo}.`)
  return url
}
