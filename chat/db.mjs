// Histórico do chat local: SQLite embutido no Node (node:sqlite), com busca de texto (FTS5).
// Apagar manda para a lixeira; só a lixeira apaga de vez.

import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

const VERSAO = 2
const agora = () => new Date().toISOString()

export function abrirBanco(arquivo) {
  fs.mkdirSync(path.dirname(arquivo), { recursive: true })
  const db = new DatabaseSync(arquivo)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  const versao = db.prepare('PRAGMA user_version').get().user_version
  if (versao < 1) {
    db.exec(`
      CREATE TABLE conversas (
        id INTEGER PRIMARY KEY,
        titulo TEXT NOT NULL,
        sistema TEXT NOT NULL DEFAULT '',
        criada TEXT NOT NULL,
        atualizada TEXT NOT NULL,
        fixada INTEGER NOT NULL DEFAULT 0,
        apagada TEXT
      );
      CREATE TABLE mensagens (
        id INTEGER PRIMARY KEY,
        conversa_id INTEGER NOT NULL REFERENCES conversas(id) ON DELETE CASCADE,
        papel TEXT NOT NULL CHECK (papel IN ('user', 'assistant')),
        texto TEXT NOT NULL,
        raciocinio TEXT NOT NULL DEFAULT '',
        modelo TEXT NOT NULL DEFAULT '',
        pensou INTEGER NOT NULL DEFAULT 0,
        estado TEXT NOT NULL DEFAULT 'ok',
        tokens_lidos INTEGER,
        tokens_gerados INTEGER,
        ms_leitura REAL,
        ms_geracao REAL,
        criada TEXT NOT NULL
      );
      CREATE INDEX mensagens_conversa ON mensagens(conversa_id, id);
      CREATE VIRTUAL TABLE busca USING fts5(texto, content='mensagens', content_rowid='id', tokenize='unicode61 remove_diacritics 2');
      CREATE TRIGGER mensagens_ai AFTER INSERT ON mensagens BEGIN
        INSERT INTO busca(rowid, texto) VALUES (new.id, new.texto);
      END;
      CREATE TRIGGER mensagens_ad AFTER DELETE ON mensagens BEGIN
        INSERT INTO busca(busca, rowid, texto) VALUES ('delete', old.id, old.texto);
      END;
      CREATE TRIGGER mensagens_au AFTER UPDATE OF texto ON mensagens BEGIN
        INSERT INTO busca(busca, rowid, texto) VALUES ('delete', old.id, old.texto);
        INSERT INTO busca(rowid, texto) VALUES (new.id, new.texto);
      END;
      PRAGMA user_version = 1;
    `)
  }
  if (versao < 2) {
    // v2 (17/12/2026): modelo e especialista por conversa; fontes, passos e anexos por mensagem.
    db.exec(`
      ALTER TABLE conversas ADD COLUMN modelo TEXT NOT NULL DEFAULT '';
      ALTER TABLE conversas ADD COLUMN especialista TEXT NOT NULL DEFAULT '';
      ALTER TABLE mensagens ADD COLUMN fontes TEXT NOT NULL DEFAULT '';
      ALTER TABLE mensagens ADD COLUMN passos TEXT NOT NULL DEFAULT '';
      ALTER TABLE mensagens ADD COLUMN anexos TEXT NOT NULL DEFAULT '';
      PRAGMA user_version = ${VERSAO};
    `)
  }
  return criarAcesso(db)
}

function criarAcesso(db) {
  const q = (sql) => db.prepare(sql)
  const sel = {
    lista: q(`SELECT c.id, c.titulo, c.atualizada, c.fixada, (SELECT count(*) FROM mensagens m WHERE m.conversa_id = c.id) AS mensagens
              FROM conversas c WHERE c.apagada IS NULL ORDER BY c.fixada DESC, c.atualizada DESC LIMIT 500`),
    lixeira: q(`SELECT c.id, c.titulo, c.atualizada, c.apagada, (SELECT count(*) FROM mensagens m WHERE m.conversa_id = c.id) AS mensagens
                FROM conversas c WHERE c.apagada IS NOT NULL ORDER BY c.apagada DESC`),
    porTitulo: q(`SELECT id FROM conversas WHERE apagada IS NULL AND titulo LIKE ? ESCAPE '\\'`),
    porTexto: q(`SELECT m.conversa_id AS id, snippet(busca, 0, char(2), char(3), '…', 12) AS trecho
                 FROM busca JOIN mensagens m ON m.id = busca.rowid JOIN conversas c ON c.id = m.conversa_id
                 WHERE busca MATCH ? AND c.apagada IS NULL ORDER BY rank LIMIT 200`),
    conversa: q('SELECT * FROM conversas WHERE id = ?'),
    mensagens: q('SELECT * FROM mensagens WHERE conversa_id = ? ORDER BY id'),
    mensagem: q('SELECT * FROM mensagens WHERE id = ?'),
    ultima: q('SELECT * FROM mensagens WHERE conversa_id = ? ORDER BY id DESC LIMIT 1'),
  }
  const mud = {
    criar: q('INSERT INTO conversas (titulo, sistema, modelo, especialista, criada, atualizada) VALUES (?, ?, ?, ?, ?, ?)'),
    tocar: q('UPDATE conversas SET atualizada = ? WHERE id = ?'),
    msg: q(`INSERT INTO mensagens (conversa_id, papel, texto, raciocinio, modelo, pensou, estado, tokens_lidos, tokens_gerados, ms_leitura, ms_geracao, fontes, passos, anexos, criada)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    apagarMsg: q('DELETE FROM mensagens WHERE id = ?'),
  }

  return {
    listar(busca) {
      const termo = (busca ?? '').trim()
      if (!termo) return sel.lista.all()
      const achadas = new Map()
      const like = `%${termo.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      for (const r of sel.porTitulo.all(like)) achadas.set(r.id, '')
      // Cada palavra vira um prefixo entre aspas: "orça"* acha "orçamento"; nada do que se digita vira operador.
      const fts = termo.split(/\s+/).filter(Boolean).map((p) => `"${p.replaceAll('"', '""')}"*`).join(' ')
      try { for (const r of sel.porTexto.all(fts)) if (!achadas.get(r.id)) achadas.set(r.id, r.trecho) } catch { /* termo que o FTS não aceita */ }
      return sel.lista.all().filter((c) => achadas.has(c.id)).map((c) => ({ ...c, trecho: achadas.get(c.id) }))
    },
    lixeira: () => sel.lixeira.all(),
    criar({ titulo = 'Nova conversa', sistema = '', modelo = '', especialista = '' } = {}) {
      const t = agora()
      return Number(mud.criar.run(titulo, sistema, modelo, especialista, t, t).lastInsertRowid)
    },
    obter(id) {
      const c = sel.conversa.get(id)
      return c ? { ...c, mensagens: sel.mensagens.all(id).map(comListas) } : null
    },
    atualizar(id, campos) {
      const permitidos = { titulo: 'titulo', sistema: 'sistema', fixada: 'fixada', modelo: 'modelo', especialista: 'especialista' }
      for (const [k, v] of Object.entries(campos)) {
        if (!permitidos[k]) continue
        q(`UPDATE conversas SET ${permitidos[k]} = ? WHERE id = ?`).run(k === 'fixada' ? (v ? 1 : 0) : String(v), id)
      }
    },
    paraLixeira: (id) => q('UPDATE conversas SET apagada = ? WHERE id = ?').run(agora(), id),
    restaurar: (id) => q('UPDATE conversas SET apagada = NULL WHERE id = ?').run(id),
    /** Só apaga de vez o que já está na lixeira. */
    apagarDeVez(id) {
      const c = sel.conversa.get(id)
      if (!c || !c.apagada) return false
      q('DELETE FROM conversas WHERE id = ?').run(id)
      return true
    },
    adicionarMensagem(conversaId, m) {
      const id = Number(mud.msg.run(conversaId, m.papel, m.texto, m.raciocinio ?? '', m.modelo ?? '', m.pensou ? 1 : 0, m.estado ?? 'ok',
        m.tokens_lidos ?? null, m.tokens_gerados ?? null, m.ms_leitura ?? null, m.ms_geracao ?? null,
        m.fontes?.length ? JSON.stringify(m.fontes) : '', m.passos?.length ? JSON.stringify(m.passos) : '', m.anexos?.length ? JSON.stringify(m.anexos) : '', agora()).lastInsertRowid)
      mud.tocar.run(agora(), conversaId)
      return comListas(sel.mensagem.get(id))
    },
    ultimaMensagem: (conversaId) => comListas(sel.ultima.get(conversaId)),
    apagarMensagem: (id) => mud.apagarMsg.run(id),
    fechar: () => db.close(),
  }
}

/** fontes, passos e anexos são guardados como JSON; quem lê recebe listas. */
function comListas(m) {
  if (!m) return m
  const lista = (t) => { if (!t) return []; try { const j = JSON.parse(t); return Array.isArray(j) ? j : [] } catch { return [] } }
  return { ...m, fontes: lista(m.fontes), passos: lista(m.passos), anexos: lista(m.anexos) }
}

/** O que o modelo recebe de uma mensagem do usuário: o texto e, depois, cada arquivo anexado. */
export function textoComAnexos(m) {
  if (!m.anexos?.length) return m.texto
  return [m.texto, ...m.anexos.map((a) => `[Arquivo anexado: ${a.nome}]\n${a.texto}\n[Fim do arquivo ${a.nome}]`)].join('\n\n')
}

export function paraMarkdown(conversa) {
  const linhas = [`# ${conversa.titulo}`, '', `Exportada em ${new Date().toLocaleString('pt-BR')}.`, '']
  if (conversa.sistema) linhas.push('**Instruções da conversa:**', '', conversa.sistema, '')
  for (const m of conversa.mensagens) {
    linhas.push(m.papel === 'user' ? '## Você' : `## Assistente${m.modelo ? ` (${m.modelo})` : ''}`, '', m.texto, '')
    if (m.anexos?.length) linhas.push(`Anexos: ${m.anexos.map((a) => a.nome).join(', ')}`, '')
    if (m.fontes?.length) linhas.push('Fontes:', '', ...m.fontes.map((f) => (f.url ? `- [${f.titulo || f.url}](${f.url})` : `- ${f.titulo || f.arquivo}`)), '')
  }
  return linhas.join('\n')
}
