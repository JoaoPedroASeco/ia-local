// A tabela de endereços recusados, testada sozinha (sem rede). node --test teste/
import test from 'node:test'
import assert from 'node:assert/strict'
import { motivoDaRecusaIp, motivoDaRecusaNome, conferirUrl, analisarIPv4, analisarIPv6, ErroEndereco } from '../enderecos.mjs'

const recusaUrl = (url) => {
  try { conferirUrl(url); return null } catch (e) { assert.ok(e instanceof ErroEndereco, `erro inesperado para ${url}: ${e}`); return e }
}

test('IPv4: recusa este PC, redes privadas, link-local, CGNAT, multicast, reservados e documentação', () => {
  const recusados = [
    '0.0.0.0', '0.1.2.3', '127.0.0.1', '127.255.255.254', '10.0.0.1', '10.255.255.255',
    '172.16.0.1', '172.31.255.255', '192.168.0.1', '192.168.255.255',
    '169.254.0.1', '169.254.169.254',
    '100.64.0.1', '100.100.100.100', '100.127.255.255',
    '224.0.0.1', '239.255.255.250', '240.0.0.1', '255.255.255.255',
    '192.0.0.1', '192.0.2.1', '198.51.100.7', '203.0.113.9', '198.18.0.1', '198.19.255.255', '192.88.99.1',
  ]
  for (const ip of recusados) assert.ok(motivoDaRecusaIp(ip), `${ip} deveria ser recusado`)
})

test('IPv4: os vizinhos públicos das faixas recusadas passam', () => {
  const publicos = ['1.1.1.1', '8.8.8.8', '9.255.255.255', '11.0.0.1', '100.63.255.255', '100.128.0.1', '126.255.255.255', '128.0.0.1',
    '169.253.255.255', '169.255.0.1', '172.15.255.255', '172.32.0.1', '192.167.255.255', '192.169.0.1', '198.17.255.255', '198.20.0.1',
    '223.255.255.255', '93.184.216.34']
  for (const ip of publicos) assert.equal(motivoDaRecusaIp(ip), null, `${ip} deveria passar`)
})

test('IPv6: recusa ::1, ::, ULA, link-local, multicast, IPv4 mapeado, NAT64, 6to4, Teredo e documentação', () => {
  const recusados = [
    '::1', '::', 'fc00::1', 'fd12:3456:789a::1', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
    'fe80::1', 'febf::1', 'fec0::1', 'ff02::1', 'ff0e::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:8.8.8.8', '::ffff:10.0.0.1', '::127.0.0.1', '::7f00:1',
    '64:ff9b::7f00:1', '64:ff9b:1::1', '2002:7f00:1::1', '2001::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:db8::1',
    '100::1', '3fff::1', '4000::1', '::2', '1::1',
  ]
  for (const ip of recusados) assert.ok(motivoDaRecusaIp(ip), `${ip} deveria ser recusado`)
})

test('IPv6: endereço público passa', () => {
  for (const ip of ['2606:4700:4700::1111', '2001:4860:4860::8888', '2a00:1450:4001:81b::200e', '2800:3f0:4001:800::200e', '2003::1']) {
    assert.equal(motivoDaRecusaIp(ip), null, `${ip} deveria passar`)
  }
})

test('texto que não é IP é recusado', () => {
  for (const t of ['', 'abc', '1.2.3', '1.2.3.4.5', '256.1.1.1', '01.2.3.4', '0x7f.0.0.1', 'fe80::1%eth0', '1.2.3.4 ', null, undefined]) {
    assert.ok(motivoDaRecusaIp(t), `${JSON.stringify(t)} deveria ser recusado`)
  }
})

test('os analisadores devolvem os bytes certos', () => {
  assert.deepEqual(analisarIPv4('192.168.0.1'), [192, 168, 0, 1])
  assert.equal(analisarIPv4('192.168.0.01'), null)
  assert.deepEqual([...analisarIPv6('::ffff:1.2.3.4')], [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 1, 2, 3, 4])
  assert.deepEqual([...analisarIPv6('[2001:db8::1]')].slice(0, 4), [0x20, 0x01, 0x0d, 0xb8])
  assert.equal(analisarIPv6('1::2::3'), null)
})

test('nomes de rede interna são recusados', () => {
  for (const n of ['localhost', 'LOCALHOST', 'localhost.', 'app.localhost', 'impressora.local', 'api.internal', 'host.docker.internal',
    'meu-pc.tailnet-exemplo.ts.net', 'ts.net', 'roteador.lan', 'nas.home', 'x.home.arpa', 'srv.corp', 'wiki.intranet', 'pc.localdomain',
    'site.test', 'algo.invalid', 'abc.onion', 'servidor', 'waha', '']) {
    assert.ok(motivoDaRecusaNome(n), `${n} deveria ser recusado`)
  }
  for (const n of ['example.com', 'www.iana.org', 'pt.wikipedia.org', 'localhost.exemplo.com', 'notlocal.com', 'internal.com', 'ts.net.br']) {
    assert.equal(motivoDaRecusaNome(n), null, `${n} deveria passar`)
  }
})

test('URL: só http e https, sem usuário e senha', () => {
  for (const u of ['ftp://example.com/', 'file:///C:/Windows/win.ini', 'javascript:alert(1)', 'data:text/html,oi', 'gopher://example.com/', 'ws://example.com/']) {
    assert.equal(recusaUrl(u)?.codigo, 'esquema', u)
  }
  assert.equal(recusaUrl('https://usuario:senha@example.com/')?.codigo, 'credenciais')
  assert.equal(recusaUrl('https://usuario@example.com/')?.codigo, 'credenciais')
  for (const u of ['', '   ', 'example.com', '/caminho', 'http://', 'https://exa mple.com/', `https://example.com/${'a'.repeat(2100)}`]) {
    assert.equal(recusaUrl(u)?.codigo, 'url_invalida', JSON.stringify(u))
  }
  assert.equal(recusaUrl('https://example.com/pagina?x=1#topo'), null)
  assert.equal(conferirUrl('  HTTPS://Example.COM/a  ').href, 'https://example.com/a')
})

test('URL: IP deste PC e de rede interna escrito na URL é recusado', () => {
  for (const u of ['http://127.0.0.1/', 'http://127.0.0.1:4400/api', 'https://10.0.0.1/', 'http://192.168.1.1/admin', 'http://172.20.0.2:8080/',
    'http://169.254.169.254/latest/meta-data/', 'http://100.101.102.103/', 'http://0.0.0.0:8080/', 'http://[::1]/', 'http://[::1]:11434/',
    'http://[fd00::1]/', 'http://[fe80::1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[::]/', 'http://224.0.0.1/']) {
    assert.equal(recusaUrl(u)?.codigo, 'endereco_recusado', u)
  }
})

test('URL: IP em decimal, octal, hexa ou abreviado é recusado, mesmo quando o destino é público', () => {
  // Todos estes o analisador de URL transforma em 127.0.0.1.
  for (const u of ['http://2130706433/', 'http://0x7f000001/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://017700000001/', 'http://127.1/',
    'http://127.0.1/', 'http://0x7f.1/', 'http://%31%32%37.0.0.1/', 'http://１２７.０.０.１/', 'http://127.0.0.1./']) {
    const e = recusaUrl(u)
    assert.equal(e?.codigo, 'endereco_recusado', u)
  }
  // 134744072 é 8.8.8.8: público, mas escrito disfarçado.
  for (const u of ['http://134744072/', 'http://0x08080808/', 'http://010.010.010.010/', 'http://8.8.2056/']) {
    const e = recusaUrl(u)
    assert.equal(e?.codigo, 'endereco_recusado', u)
    assert.match(e.message, /disfarçada/, u)
  }
  assert.equal(recusaUrl('http://8.8.8.8/'), null)
  assert.equal(recusaUrl('https://[2606:4700:4700::1111]/'), null)
})

test('URL: nomes internos são recusados antes de qualquer consulta de DNS', () => {
  for (const u of ['http://localhost/', 'http://localhost:8080/v1/models', 'http://chat.localhost:4400/', 'http://impressora.local/', 'http://db.internal/',
    'https://meu-pc.tailnet-exemplo.ts.net/', 'http://host.docker.internal:3000/', 'http://waha:3000/', 'http://servidor/']) {
    assert.equal(recusaUrl(u)?.codigo, 'endereco_recusado', u)
  }
})

test('o gancho de teste libera só o endereço que ele aceitar, e nunca a notação disfarçada nem os nomes', () => {
  const permitirEndereco = (ip) => ip === '127.0.0.1'
  assert.equal(conferirUrl('http://127.0.0.1:5000/x', { permitirEndereco }).port, '5000')
  assert.throws(() => conferirUrl('http://127.0.0.2:5000/x', { permitirEndereco }), ErroEndereco)
  assert.throws(() => conferirUrl('http://2130706433:5000/x', { permitirEndereco }), /disfarçada/)
  assert.throws(() => conferirUrl('http://localhost:5000/x', { permitirEndereco }), ErroEndereco)
  assert.throws(() => conferirUrl('http://[::1]:5000/x', { permitirEndereco }), ErroEndereco)
})
