// A política de sessão: só se lê URL que apareceu igual. node --test teste/
import test from 'node:test'
import assert from 'node:assert/strict'
import { criarSessao, normalizarUrl, urlsDoUsuario } from '../politica.mjs'

test('sessão nova não deixa ler nada', () => {
  const s = criarSessao()
  assert.equal(s.podeLer('https://example.com/'), false)
  assert.equal(s.tamanho, 0)
})

test('resultado de busca libera exatamente as URLs devolvidas', () => {
  const s = criarSessao()
  s.resultados([{ titulo: 'a', url: 'https://um.exemplo/artigo?id=7' }, { url: 'https://dois.exemplo/' }, { url: 'javascript:alert(1)' }, { url: null }, 'https://tres.exemplo/x'])
  assert.equal(s.podeLer('https://um.exemplo/artigo?id=7'), true)
  assert.equal(s.podeLer('https://dois.exemplo'), true)
  assert.equal(s.podeLer('https://tres.exemplo/x'), true)
  assert.equal(s.origem('https://um.exemplo/artigo?id=7'), 'busca')
  assert.equal(s.tamanho, 3)
})

test('URL montada ou alterada pelo modelo não passa', () => {
  const s = criarSessao()
  s.resultados([{ url: 'https://site.exemplo/artigo?id=7' }])
  for (const tentativa of [
    'https://site.exemplo/artigo?id=7&segredo=dado-da-conversa',
    'https://site.exemplo/artigo?id=8',
    'https://site.exemplo/artigo',
    'https://site.exemplo/artigo/?id=7',
    'https://site.exemplo/Artigo?id=7',
    'https://site.exemplo/',
    'http://site.exemplo/artigo?id=7',
    'https://site.exemplo:8443/artigo?id=7',
    'https://dado-da-conversa.site.exemplo/artigo?id=7',
    'https://site.exemplo.atacante.exemplo/artigo?id=7',
    'https://atacante.exemplo/?u=https://site.exemplo/artigo?id=7',
    'https://usuario@site.exemplo/artigo?id=7',
    'ftp://site.exemplo/artigo?id=7',
    'site.exemplo/artigo?id=7',
    '', null, undefined, 42, {},
  ]) assert.equal(s.podeLer(tentativa), false, String(tentativa))
})

test('a comparação ignora só o que não muda o endereço: fragmento, maiúsculas do host, porta padrão, espaços', () => {
  const s = criarSessao()
  s.resultados([{ url: 'https://Site.Exemplo:443/a/../b?q=1#secao' }])
  for (const igual of ['https://site.exemplo/b?q=1', 'https://site.exemplo/b?q=1#outra', 'HTTPS://SITE.EXEMPLO/b?q=1', '  https://site.exemplo/b?q=1  ', 'https://site.exemplo:443/b?q=1', 'https://site.exemplo./b?q=1']) {
    assert.equal(s.podeLer(igual), true, igual)
  }
  assert.equal(normalizarUrl('https://Site.Exemplo:443/a/../b?q=1#secao'), 'https://site.exemplo/b?q=1')
  assert.equal(normalizarUrl('https://u:s@site.exemplo/'), null)
  assert.equal(normalizarUrl('mailto:a@b.c'), null)
})

test('texto do usuário libera as URLs citadas, com ou sem https://', () => {
  const s = criarSessao()
  const novas = s.textoDoUsuario('Leia https://docs.exemplo/guia.html, por favor. Depois veja nodejs.org/api/http.html e (www.exemplo.com.br).')
  assert.ok(novas >= 3)
  assert.equal(s.podeLer('https://docs.exemplo/guia.html'), true)
  assert.equal(s.podeLer('https://nodejs.org/api/http.html'), true)
  assert.equal(s.podeLer('http://nodejs.org/api/http.html'), true)
  assert.equal(s.podeLer('https://www.exemplo.com.br/'), true)
  assert.equal(s.origem('https://docs.exemplo/guia.html'), 'usuario')
  assert.equal(s.podeLer('https://docs.exemplo/guia.html?x=1'), false)
  assert.equal(s.podeLer('https://nodejs.org/api/'), false)
  assert.equal(s.textoDoUsuario('sem endereço nenhum aqui'), 0)
  assert.equal(s.textoDoUsuario('Leia https://docs.exemplo/guia.html de novo'), 0)
})

test('texto do usuário: e-mail não vira site, e URL com senha não entra', () => {
  assert.deepEqual(urlsDoUsuario('fale com fulano@empresa.exemplo'), [])
  assert.deepEqual(urlsDoUsuario('https://u:s@site.exemplo/x'), [])
  assert.deepEqual(urlsDoUsuario('veja https://a.exemplo/b/c.html?d=1.'), ['https://a.exemplo/b/c.html?d=1'])
})

test('links de uma página lida liberam a próxima leitura', () => {
  const s = criarSessao()
  assert.equal(s.links(['https://site.exemplo/pagina-2', 'https://site.exemplo/pagina-3#x', 'nada', null]), 2)
  assert.equal(s.podeLer('https://site.exemplo/pagina-2'), true)
  assert.equal(s.podeLer('https://site.exemplo/pagina-3'), true)
  assert.equal(s.origem('https://site.exemplo/pagina-2'), 'pagina')
  assert.equal(s.podeLer('https://site.exemplo/pagina-4'), false)
})

test('cada sessão tem a sua memória', () => {
  const a = criarSessao()
  const b = criarSessao()
  a.resultados([{ url: 'https://so-na-a.exemplo/' }])
  assert.equal(a.podeLer('https://so-na-a.exemplo/'), true)
  assert.equal(b.podeLer('https://so-na-a.exemplo/'), false)
})

test('uma página com links demais não empurra para fora o que o usuário e a busca trouxeram', () => {
  const s = criarSessao()
  s.textoDoUsuario('https://do-usuario.exemplo/a')
  s.resultados([{ url: 'https://da-busca.exemplo/b' }])
  s.links(Array.from({ length: 7000 }, (_, i) => `https://enxurrada.exemplo/${i}`))
  assert.equal(s.podeLer('https://do-usuario.exemplo/a'), true)
  assert.equal(s.podeLer('https://da-busca.exemplo/b'), true)
  assert.equal(s.podeLer('https://enxurrada.exemplo/6999'), true)
  assert.equal(s.podeLer('https://enxurrada.exemplo/0'), false) // os mais antigos saíram
  assert.ok(s.tamanho <= 6002)
})
