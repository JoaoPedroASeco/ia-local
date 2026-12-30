// Índice dos documentos dos especialistas: SQLite embutido no Node (node:sqlite) com busca por palavras (FTS5, BM25).
// Sem embeddings e sem placa de vídeo: quem escreve a consulta é o próprio modelo, com palavras-chave.
// Cada perfil tem a sua tabela de busca, para a raridade de uma palavra ser contada só dentro da coleção dele.
//
// A tabela de busca guarda o texto junto (FTS5 comum). A versão sem o texto (contentless_delete) ocuparia menos,
// mas ao apagar ela grava páginas internas com número de linha acima de 2^53, e daí em diante o run() do
// node:sqlite lança RangeError em qualquer comando da conexão. Visto em 17/12/2026 ao reindexar um arquivo de
// vários pedaços; há teste para isso.

import { DatabaseSync } from 'node:sqlite'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { extrair, tipoDe, limiteDe, temLeitorDePdf, EXTENSOES, LIMITE_PDF } from './extrair.mjs'
import { dividirEmPedacos, colar } from './pedacos.mjs'
import { extrairTermos, expressaoFts } from './termos.mjs'
import { listarCandidatos, candidatoDe, chaveDe } from './varrer.mjs'
import { ID_DE_PERFIL, LIB } from './perfis.mjs'

const VERSAO = 2
/** Jeito de extrair e de cortar. Mudar este número faz todos os arquivos serem indexados de novo. */
export const FORMATO = 1
/** Peso de cada coluna na ordenação (BM25): a palavra no título da seção vale mais que no corpo. */
export const PESOS = { secao: 4, texto: 1, nome: 2 }
export const LIMITE_DE_ENVIO = LIMITE_PDF
const MAX_COLADOS = 3

/** Pedido recusado por regra (nome, extensão, tamanho, perfil): o chat responde com erro do usuário, não do servidor. */
export class Recusa extends Error {
  constructor(mensagem) { super(mensagem); this.name = 'Recusa' }
}

const agora = () => new Date().toISOString()
const megas = (bytes) => `${Math.round(bytes / 1024 / 1024)} MB`

/** Só o nome do arquivo, sem pasta nem unidade, sem o que o Windows não aceita. null = não dá para usar. */
export function sanearNome(nome) {
  let s = String(nome ?? '').normalize('NFC').split(/[\\/]/).pop() ?? ''
  s = s.replace(/\s+/g, ' ').replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').trim().replace(/[. ]+$/, '')
  if (!s || s.startsWith('.') || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)) return null
  const ext = path.extname(s)
  return s.length > 120 ? s.slice(0, 120 - ext.length).trim() + ext : s
}

function dentroDe(pasta, alvo) {
  const rel = path.relative(pasta, alvo)
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel)
}

export function abrirIndice(arquivoDb, { pastaDocs = path.join(path.dirname(arquivoDb), 'docs'), pastaLib = LIB } = {}) {
  fs.mkdirSync(path.dirname(arquivoDb), { recursive: true })
  const db = new DatabaseSync(arquivoDb)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  if (db.prepare('PRAGMA user_version').get().user_version !== VERSAO) {
    // O índice é descartável (tudo nele sai dos arquivos do disco): formato de outra versão é apagado,
    // e a próxima indexação refaz. A 1 usava a tabela de busca sem texto; ver o comentário do topo.
    const velhas = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'busca!_%' ESCAPE '!' AND sql LIKE 'CREATE VIRTUAL TABLE%'").all()
    for (const { name } of velhas) db.exec(`DROP TABLE "${name.replaceAll('"', '""')}"`)
    db.exec(`
      DROP TABLE IF EXISTS pedacos;
      DROP TABLE IF EXISTS arquivos;
      DROP TABLE IF EXISTS perfis;
      CREATE TABLE arquivos (
        id INTEGER PRIMARY KEY,
        perfil TEXT NOT NULL,
        caminho TEXT NOT NULL,
        nome TEXT NOT NULL,
        origem TEXT NOT NULL CHECK (origem IN ('docs', 'pasta')),
        tipo TEXT NOT NULL,
        tamanho INTEGER NOT NULL,
        modificado INTEGER NOT NULL,
        hash TEXT NOT NULL,
        formato INTEGER NOT NULL,
        pedacos INTEGER NOT NULL,
        indexado TEXT NOT NULL,
        UNIQUE (perfil, caminho)
      );
      CREATE TABLE pedacos (
        id INTEGER PRIMARY KEY,
        arquivo_id INTEGER NOT NULL REFERENCES arquivos(id) ON DELETE CASCADE,
        posicao INTEGER NOT NULL,
        inicio INTEGER NOT NULL,
        fim INTEGER NOT NULL
      );
      CREATE INDEX pedacos_arquivo ON pedacos(arquivo_id, posicao);
      CREATE TABLE perfis (id TEXT PRIMARY KEY, indexado TEXT NOT NULL, ms INTEGER NOT NULL, ignorados TEXT NOT NULL);
      PRAGMA user_version = ${VERSAO};
    `)
  }

  const q = (sql) => db.prepare(sql)
  // Comando de escrita devolve os contadores como BigInt: nenhum número de linha estranho do SQLite derruba o run().
  const w = (sql) => { const s = db.prepare(sql); s.setReadBigInts(true); return s }
  const sel = {
    arquivos: q('SELECT * FROM arquivos WHERE perfil = ?'),
    lista: q('SELECT nome, tamanho, pedacos, origem, caminho AS arquivo, indexado FROM arquivos WHERE perfil = ? ORDER BY origem, nome'),
    idsDosPedacos: q('SELECT id FROM pedacos WHERE arquivo_id = ?'),
    meta: q('SELECT * FROM perfis WHERE id = ?'),
    tabela: q("SELECT 1 AS tem FROM sqlite_master WHERE type = 'table' AND name = ?"),
  }
  const mud = {
    arquivo: w(`INSERT INTO arquivos (perfil, caminho, nome, origem, tipo, tamanho, modificado, hash, formato, pedacos, indexado)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    pedaco: w('INSERT INTO pedacos (arquivo_id, posicao, inicio, fim) VALUES (?, ?, ?, ?)'),
    tocar: w('UPDATE arquivos SET tamanho = ?, modificado = ? WHERE id = ?'),
    apagarPedacos: w('DELETE FROM pedacos WHERE arquivo_id = ?'),
    apagarArquivo: w('DELETE FROM arquivos WHERE id = ?'),
    meta: w(`INSERT INTO perfis (id, indexado, ms, ignorados) VALUES (?, ?, ?, ?)
             ON CONFLICT (id) DO UPDATE SET indexado = excluded.indexado, ms = excluded.ms, ignorados = excluded.ignorados`),
  }

  const conferir = (perfilId) => {
    if (!ID_DE_PERFIL.test(String(perfilId ?? ''))) throw new Recusa(`perfil inválido: ${JSON.stringify(perfilId)}`)
    return perfilId
  }
  const pastaDo = (perfilId) => path.join(pastaDocs, conferir(perfilId))

  // Uma tabela de busca por perfil (o id já foi conferido: só letras minúsculas, números e _).
  // O texto e a seção de cada pedaço ficam nela; `pedacos` guarda de que arquivo e de que posição ele veio.
  const buscas = new Map()
  const temBusca = (perfilId) => buscas.has(perfilId) || Boolean(sel.tabela.get(`busca_${perfilId}`))
  function buscaDe(perfilId) {
    if (buscas.has(perfilId)) return buscas.get(perfilId)
    const t = `busca_${conferir(perfilId)}`
    db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS ${t} USING fts5(secao, texto, nome, tokenize='unicode61 remove_diacritics 2')`)
    const b = {
      inserir: w(`INSERT INTO ${t} (rowid, secao, texto, nome) VALUES (?, ?, ?, ?)`),
      apagar: w(`DELETE FROM ${t} WHERE rowid = ?`),
      consultar: q(`SELECT p.id, p.arquivo_id, p.posicao, p.inicio, p.fim, ${t}.secao AS secao, ${t}.texto AS texto, a.caminho, a.nome,
                           -bm25(${t}, ?, ?, ?) AS pontos
                    FROM ${t} JOIN pedacos p ON p.id = ${t}.rowid JOIN arquivos a ON a.id = p.arquivo_id
                    WHERE ${t} MATCH ? ORDER BY pontos DESC, p.id LIMIT ?`),
    }
    buscas.set(perfilId, b)
    return b
  }

  function transacao(f) {
    db.exec('BEGIN IMMEDIATE')
    try { const r = f(); db.exec('COMMIT'); return r } catch (e) { db.exec('ROLLBACK'); throw e }
  }

  function tirarDoIndice(perfilId, arquivoId) {
    const b = buscaDe(perfilId)
    for (const { id } of sel.idsDosPedacos.all(arquivoId)) b.apagar.run(id)
    mud.apagarPedacos.run(arquivoId)
    mud.apagarArquivo.run(arquivoId)
  }

  /** Indexa um arquivo. Devolve { estado: 'novo' | 'alterado' | 'inalterado' | 'ignorado', pedacos, motivo }. */
  async function indexarUm(perfilId, c, existente) {
    const igual = (e) => e && e.formato === FORMATO && e.nome === c.nome
    if (igual(existente) && existente.tamanho === c.tamanho && existente.modificado === c.modificado) return { estado: 'inalterado', pedacos: existente.pedacos }
    const sair = (motivo) => {
      if (existente) transacao(() => tirarDoIndice(perfilId, existente.id))
      return { estado: 'ignorado', motivo, saiu: Boolean(existente), pedacos: 0 }
    }
    let buffer
    try { buffer = fs.readFileSync(c.caminho) } catch (e) { return sair(`não foi possível ler (${e.code ?? 'erro'})`) }
    if (buffer.length > limiteDe(c.tipo)) return sair(`acima de ${megas(limiteDe(c.tipo))}`)
    const hash = crypto.createHash('sha256').update(buffer).digest('hex')
    if (igual(existente) && existente.hash === hash) {
      mud.tocar.run(buffer.length, c.modificado, existente.id)
      return { estado: 'inalterado', pedacos: existente.pedacos }
    }
    // Um arquivo que o extrator não aguenta fica de fora; os outros seguem.
    const extraido = await extrair(c.tipo, buffer, { pastaLib }).catch((e) => ({ ignorado: `não foi possível extrair o texto (${e?.name ?? 'erro'})` }))
    if (extraido.ignorado) return sair(extraido.ignorado)
    const pedacos = dividirEmPedacos(extraido.texto, { titulos: extraido.titulos })
    if (!pedacos.length) return sair('arquivo vazio')
    transacao(() => {
      if (existente) tirarDoIndice(perfilId, existente.id)
      const b = buscaDe(perfilId)
      const id = Number(mud.arquivo.run(perfilId, c.caminho, c.nome, c.origem, c.tipo, buffer.length, c.modificado, hash, FORMATO, pedacos.length, agora()).lastInsertRowid)
      for (const p of pedacos) {
        const pid = Number(mud.pedaco.run(id, p.posicao, p.inicio, p.fim).lastInsertRowid)
        b.inserir.run(pid, p.secao, p.texto, c.nome)
      }
    })
    return { estado: existente ? 'alterado' : 'novo', pedacos: pedacos.length }
  }

  // Uma operação de escrita por vez: duas indexações juntas brigariam pelos mesmos arquivos.
  let fila = Promise.resolve()
  const naFila = (f) => {
    const vez = fila.then(f, f)
    fila = vez.catch(() => {})
    return vez
  }
  // No Windows, maiúsculas e minúsculas no caminho não fazem diferença.
  const noIndice = (perfilId, caminho) => sel.arquivos.all(perfilId).find((a) => chaveDe(a.caminho) === chaveDe(caminho))
  const contar = (perfilId) => {
    const lista = sel.lista.all(perfilId)
    return { arquivos: lista.length, pedacos: lista.reduce((s, a) => s + a.pedacos, 0), lista }
  }

  return {
    pastaDeDocumentos: pastaDo,

    /**
     * Percorre docs\<id>\ e as pastas do perfil, indexa o que é novo ou mudou e tira o que sumiu do disco.
     * Devolve { perfil, arquivos, pedacos, novos, alterados, removidos, inalterados, ignorados: [{ arquivo, motivo }], ms }.
     * `aoProgresso({ feito, total, arquivo })` é chamado depois de cada arquivo.
     */
    indexar(perfil, { aoProgresso } = {}) {
      return naFila(async () => {
        const inicio = performance.now()
        const id = conferir(perfil?.id)
        const r = { perfil: id, arquivos: 0, pedacos: 0, novos: 0, alterados: 0, removidos: 0, inalterados: 0, ignorados: [], ms: 0 }
        let candidatos = []
        if (perfil.documentos !== false) {
          fs.mkdirSync(pastaDo(id), { recursive: true })
          const achados = listarCandidatos(perfil, pastaDo(id))
          candidatos = achados.candidatos
          r.ignorados = achados.ignorados
        }
        const existentes = new Map(sel.arquivos.all(id).map((a) => [chaveDe(a.caminho), a]))
        let feito = 0
        for (const c of candidatos) {
          const chave = chaveDe(c.caminho)
          const um = await indexarUm(id, c, existentes.get(chave))
          existentes.delete(chave)
          if (um.estado === 'novo') r.novos++
          else if (um.estado === 'alterado') r.alterados++
          else if (um.estado === 'inalterado') r.inalterados++
          else {
            r.ignorados.push({ arquivo: c.nome, motivo: um.motivo })
            if (um.saiu) r.removidos++
          }
          feito++
          try { aoProgresso?.({ feito, total: candidatos.length, arquivo: c.nome }) } catch { /* a tela que se vire */ }
          // Devolve a vez: o chat continua atendendo enquanto uma pasta grande é indexada.
          await new Promise((ok) => setImmediate(ok))
        }
        if (existentes.size) {
          transacao(() => { for (const a of existentes.values()) tirarDoIndice(id, a.id) })
          r.removidos += existentes.size
        }
        const total = contar(id)
        r.arquivos = total.arquivos
        r.pedacos = total.pedacos
        r.ms = Math.round(performance.now() - inicio)
        mud.meta.run(id, agora(), r.ms, JSON.stringify(r.ignorados))
        return r
      })
    },

    /**
     * Busca por palavras nos documentos de um perfil. Devolve até `k` trechos, do melhor para o pior:
     * [{ arquivo, nome, secao, texto, pontos }]. Pedaços vizinhos do mesmo arquivo voltam colados num trecho só.
     */
    consultar(perfilId, consulta, opcoes) {
      const { k = 6, plural = true, pesos = PESOS } = opcoes ?? {}
      if (!ID_DE_PERFIL.test(String(perfilId ?? '')) || !temBusca(perfilId)) return []
      const termos = extrairTermos(consulta, { plural })
      if (!termos.length) return []
      const quantos = Math.max(1, Math.min(50, Math.floor(Number(k)) || 6))
      const linhas = buscaDe(perfilId).consultar.all(pesos.secao, pesos.texto, pesos.nome, expressaoFts(termos), Math.max(quantos * 3, 18))

      const porArquivo = new Map()
      for (const l of linhas) {
        if (!porArquivo.has(l.arquivo_id)) porArquivo.set(l.arquivo_id, [])
        porArquivo.get(l.arquivo_id).push(l)
      }
      const trechos = []
      for (const lista of porArquivo.values()) {
        lista.sort((a, b) => a.posicao - b.posicao)
        let grupo = []
        const fechar = () => {
          if (!grupo.length) return
          const melhor = grupo.reduce((a, b) => (b.pontos > a.pontos ? b : a))
          // Dois vizinhos que casam valem mais que um, mas não o dobro.
          const pontos = melhor.pontos + 0.25 * (grupo.reduce((s, l) => s + l.pontos, 0) - melhor.pontos)
          // O trecho colado começa na seção do primeiro pedaço; se o melhor está em outra, as duas aparecem.
          const secao = grupo[0].secao === melhor.secao ? melhor.secao : [grupo[0].secao, melhor.secao.split(' › ').pop()].filter(Boolean).join(' … ')
          trechos.push({ arquivo: melhor.caminho, nome: melhor.nome, secao, texto: colar(grupo), pontos })
          grupo = []
        }
        for (const l of lista) {
          if (grupo.length && (l.posicao !== grupo.at(-1).posicao + 1 || grupo.length >= MAX_COLADOS)) fechar()
          grupo.push(l)
        }
        fechar()
      }
      // Palavra que está em mais da metade dos pedaços quase não pontua (é o BM25 dizendo que ela não distingue nada).
      return trechos.sort((a, b) => b.pontos - a.pontos).slice(0, quantos).map((t) => ({ ...t, pontos: Number(t.pontos.toPrecision(4)) }))
    },

    /** O que há no índice de um perfil: contagens, última indexação, lista de arquivos e o que ficou de fora. */
    situacao(perfilId) {
      const id = conferir(perfilId)
      const meta = sel.meta.get(id)
      const { arquivos, pedacos, lista } = contar(id)
      return {
        perfil: id,
        arquivos,
        pedacos,
        indexado: meta?.indexado ?? null,
        ms: meta?.ms ?? null,
        lista,
        ignorados: meta ? JSON.parse(meta.ignorados) : [],
        pastaDeDocumentos: pastaDo(id),
        leitorDePdf: temLeitorDePdf(pastaLib),
      }
    },

    /**
     * Grava um arquivo em docs\<id>\ e já o põe no índice. O nome é saneado (só o nome, sem pasta).
     * Recusa (lança Recusa) extensão não suportada, arquivo vazio e arquivo grande demais.
     * Devolve { nome, tamanho, pedacos, substituiu } e, se o arquivo ficou fora do índice, `ignorado` com o motivo.
     */
    adicionarArquivo(perfilId, nome, conteudo) {
      return naFila(async () => {
        const pasta = pastaDo(perfilId)
        const limpo = sanearNome(nome)
        if (!limpo) throw new Recusa('nome de arquivo inválido')
        const tipo = tipoDe(limpo)
        if (!tipo) throw new Recusa(`extensão não suportada (aceitas: ${EXTENSOES.join(' ')})`)
        const buffer = Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo ?? '')
        if (!buffer.length) throw new Recusa('arquivo vazio')
        if (buffer.length > LIMITE_DE_ENVIO) throw new Recusa(`arquivo acima de ${megas(LIMITE_DE_ENVIO)}`)
        if (buffer.length > limiteDe(tipo)) throw new Recusa(`arquivo de texto acima de ${megas(limiteDe(tipo))} não entra no índice`)
        const destino = path.join(pasta, limpo)
        if (!dentroDe(pasta, destino)) throw new Recusa('nome de arquivo inválido')
        fs.mkdirSync(pasta, { recursive: true })
        const jaHavia = fs.lstatSync(destino, { throwIfNoEntry: false })
        if (jaHavia && !jaHavia.isFile()) throw new Recusa('já existe uma pasta ou um atalho com esse nome')
        // Troca de arquivo, para uma queda no meio não deixar o documento pela metade.
        const temporario = `${destino}.novo`
        fs.writeFileSync(temporario, buffer)
        fs.renameSync(temporario, destino)
        const c = candidatoDe(destino, limpo, 'docs')
        const um = c.ignorado ? { estado: 'ignorado', motivo: c.ignorado, pedacos: 0 } : await indexarUm(perfilId, c, noIndice(perfilId, destino))
        return { nome: limpo, tamanho: buffer.length, pedacos: um.pedacos, substituiu: Boolean(jaHavia), ...(um.estado === 'ignorado' ? { ignorado: um.motivo } : {}) }
      })
    },

    /** Apaga um arquivo de docs\<id>\ (e só de lá) e tira do índice. Devolve true se havia o que apagar. */
    removerArquivo(perfilId, nome) {
      return naFila(async () => {
        const pasta = pastaDo(perfilId)
        const partes = String(nome ?? '').normalize('NFC').split(/[\\/]+/).filter(Boolean)
        if (!partes.length || partes.some((p) => p === '.' || p === '..' || /[\u0000-\u001f<>:"|?*]/.test(p))) throw new Recusa('nome de arquivo inválido')
        const alvo = path.join(pasta, ...partes)
        if (!dentroDe(pasta, alvo)) throw new Recusa('nome de arquivo inválido')
        let apagou = false
        const st = fs.lstatSync(alvo, { throwIfNoEntry: false })
        if (st?.isFile()) {
          // Uma junção no meio do caminho poderia levar para fora da pasta: confere o caminho de verdade.
          if (!dentroDe(fs.realpathSync(pasta), fs.realpathSync(alvo))) throw new Recusa('nome de arquivo inválido')
          fs.rmSync(alvo)
          apagou = true
        }
        const indexado = noIndice(perfilId, alvo)
        if (indexado) transacao(() => tirarDoIndice(perfilId, indexado.id))
        return apagou || Boolean(indexado)
      })
    },

    fechar: () => db.close(),
  }
}
