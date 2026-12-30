// Progresso do plano de estudos: um arquivo JSON pequeno ao lado do banco do chat.
// O plano em si (aulas, práticas) é dado estático da página (web/estudos-*.js); aqui fica só o que é do dono:
// quando começou, quais aulas fez, a anotação de cada uma e a conversa de tutor ligada a ela.

import fs from 'node:fs'

const ID_DE_AULA = /^[a-z0-9]{2,12}$/
const MAX_AULAS = 400
const MAX_NOTA = 4000

const texto = (v, max) => String(v ?? '').slice(0, max)
const data = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null)

/** Guarda só o que o formato conhece; o resto do corpo é descartado. */
export function limparProgresso(bruto) {
  const b = bruto && typeof bruto === 'object' && !Array.isArray(bruto) ? bruto : {}
  const limpo = { versao: 1, inicio: data(b.inicio), feitas: {}, notas: {}, conversas: {} }
  const entradas = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? Object.entries(o).filter(([k]) => ID_DE_AULA.test(k)).slice(0, MAX_AULAS) : [])
  for (const [id, quando] of entradas(b.feitas)) { const d = data(quando); if (d) limpo.feitas[id] = d }
  for (const [id, nota] of entradas(b.notas)) { const t = texto(nota, MAX_NOTA); if (t.trim()) limpo.notas[id] = t }
  for (const [id, conversa] of entradas(b.conversas)) { const n = Number(conversa); if (Number.isInteger(n) && n > 0) limpo.conversas[id] = n }
  return limpo
}

export function criarEstudos(arquivo) {
  return {
    ler() {
      try { return limparProgresso(JSON.parse(fs.readFileSync(arquivo, 'utf8'))) } catch { return limparProgresso(null) }
    },
    /** Grava por troca de arquivo, para uma queda no meio não deixar o JSON pela metade. */
    gravar(bruto) {
      const limpo = limparProgresso(bruto)
      const temporario = `${arquivo}.novo`
      fs.writeFileSync(temporario, JSON.stringify(limpo, null, 1))
      fs.renameSync(temporario, arquivo)
      return limpo
    },
  }
}
