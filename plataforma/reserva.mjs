// Pede a placa ao serviço da plataforma que está no ar (porta do config.json), para uma medição, um
// ajuste ou o portão de atualização subirem o llama-server deles sem disputar memória com o modelo
// de uso diário.
//
// A pausa tem prazo e é renovada a cada 30 s enquanto este processo vive; se ele cair, o serviço volta
// sozinho em dois minutos. Soltar espera 20 s antes de devolver: medições em sequência mantêm a mesma
// pausa, sem o modelo de uso diário entrar no intervalo.
//
//   const soltar = await reservarPlaca({ cfg, chave: 'medicao', motivo: 'ajuste da plataforma' })
//   try { ... } finally { soltar() }

const reservas = new Map() // chave -> { url, motivo, usos, renovacao, devolucao }

async function chamar(url, acao, parametros) {
  try {
    const r = await fetch(`${url}/_plataforma/${acao}?${new URLSearchParams(parametros)}`, { method: 'POST', signal: AbortSignal.timeout(10_000) })
    return r.ok
  } catch { return false } // o serviço não está no ar: não há o que pausar
}

export async function reservarPlaca({ cfg, chave = 'medicao', motivo = 'medição da plataforma', url } = {}) {
  url ??= `http://127.0.0.1:${cfg?.porta ?? 8080}`
  let r = reservas.get(chave)
  if (!r) {
    r = { url, motivo, usos: 0, renovacao: null, devolucao: null }
    reservas.set(chave, r)
  }
  clearTimeout(r.devolucao)
  r.devolucao = null
  r.usos += 1
  const pedir = () => chamar(r.url, 'pausar', { chave, motivo: r.motivo, validade: '120' })
  await pedir()
  if (!r.renovacao) { r.renovacao = setInterval(pedir, 30_000); r.renovacao.unref?.() }
  let solto = false
  return function soltar() {
    if (solto) return
    solto = true
    r.usos -= 1
    if (r.usos > 0) return
    r.devolucao = setTimeout(() => devolver(chave), 20_000)
    r.devolucao.unref?.()
  }
}

async function devolver(chave) {
  const r = reservas.get(chave)
  if (!r || r.usos > 0) return
  clearInterval(r.renovacao)
  clearTimeout(r.devolucao)
  reservas.delete(chave)
  await chamar(r.url, 'retomar', { chave })
}

// Ao terminar o processo, devolve o que ainda estiver reservado (sem isso, o prazo de 2 min resolve).
process.once('beforeExit', async () => { await Promise.all([...reservas.keys()].map((c) => { reservas.get(c).usos = 0; return devolver(c) })) })
