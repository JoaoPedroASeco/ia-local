// Caixa de areia: roda um agente de código (Pi, Qwen Code ou OpenCode) dentro de um contêiner Docker.
//
// Cada execução tem três peças, com nomes únicos (caixa-<id>...), criadas no preparar() e removidas
// no limpar():
//   - uma rede Docker interna (sem internet e sem rota para o Windows);
//   - o porteiro (porteiro.mjs), ligado à rede interna e à rede comum, que só repassa
//     porteiro:8080 -> modelo do Windows e porteiro:4410 -> serviço de busca do Windows;
//   - o contêiner do agente, só na rede interna, com a pasta de trabalho montada em /trabalho.
//
// Como biblioteca (a prova chama spawn(cmd, args, { env, cwd })):
//   const c = comandoNaCaixa('pi', { url: 'http://127.0.0.1:8080', modelo: 'qwen-local-35b', pedido, pasta })
//   await c.preparar()
//   try { spawn(c.cmd, c.args, { env: c.env }) ... } finally { await c.limpar() }
//
// Pela linha de comando:
//   node caixa.mjs construir [--sem-cache]     constrói a imagem llm-caixa
//   node caixa.mjs pronta                      diz se a imagem existe e está em dia
//   node caixa.mjs abrir --agente pi|qwen|opencode|terminal --pasta C:\x [--modelo 35b] [--porta 8080]
//        [--porta-busca 4410] [--chave-arquivo arq] [--automatico] [--deps-linux] [--pedido "..."]
//   node caixa.mjs deps --pasta C:\x [--refazer]   instala as bibliotecas do projeto para Linux, num volume
//   node caixa.mjs listar                      contêineres, redes e volumes de caixas que existem agora
//   node caixa.mjs faxina [--deps]             remove TODAS as caixas (não use com uma caixa em uso)
//
// Sem dependências: só o Node e o Docker Desktop.

import { execFile, spawn, spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RAIZ } from '../raiz.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const MODELOS_DE_CONFIG = path.join(AQUI, '..', 'agentes', 'config')

export const IMAGEM = 'llm-caixa'
/** Estado fora do git: configuração de cada execução (exec/<id>) e registros dos porteiros. */
export const ESTADO = process.env.LLM_CAIXA_ESTADO || path.join(RAIZ, 'caixa')

/** Agentes instalados na imagem (as mesmas versões de %LLM_RAIZ%\harness). */
export const AGENTES = {
  pi: { nome: 'Pi', versao: '1.10.0' },
  qwen: { nome: 'Qwen Code', versao: '0.30.0' },
  opencode: { nome: 'OpenCode', versao: '2.5.1' },
}

/** Limites padrão do contêiner do agente. */
export const LIMITES = {
  memoria: '4g', // RAM, sem swap
  cpus: 4, // de 12 neste PC
  processos: 512, // processos e threads somados (pids)
  tmp: '512m', // tmpfs de /tmp
  casa: '1g', // tmpfs da pasta do usuário (conta na memória)
  minutos: 0, // tempo máximo do comando, contado dentro do contêiner (0 = sem limite)
}

// Dentro da caixa os endereços são sempre estes, seja qual for a porta do Windows.
const PORTA_MODELO_DENTRO = 8080
const PORTA_BUSCA_DENTRO = 4410
const CASA = '/home/agente'
const ROTULO = 'llm-caixa'

// ---------- docker ----------

let dockerAchado = null
function acharDocker() {
  if (dockerAchado) return dockerAchado
  const exe = process.platform === 'win32' ? 'docker.exe' : 'docker'
  const pastas = [...String(process.env.Path ?? process.env.PATH ?? '').split(path.delimiter), 'C:\\Program Files\\Docker\\Docker\\resources\\bin']
  for (const p of pastas) {
    if (p && fs.existsSync(path.join(p, exe))) return (dockerAchado = path.join(p, exe))
  }
  throw new Error('docker não encontrado (o Docker Desktop está instalado?)')
}

// Só o que o cliente do Docker precisa para achar a configuração dele. Nada do resto do ambiente do
// Windows (chaves, tokens, variáveis do gerenciador) chega nem ao docker.exe, muito menos ao contêiner:
// o que entra no contêiner é só o que vai escrito em "-e NOME=valor".
const DO_WINDOWS = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'TEMP', 'TMP', 'USERNAME', 'HOME', 'DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_CONFIG']
export function ambienteDoDocker() {
  const env = {}
  for (const nome of DO_WINDOWS) if (process.env[nome] !== undefined) env[nome] = process.env[nome]
  const sistema = process.env.SystemRoot ? [path.join(process.env.SystemRoot, 'System32'), process.env.SystemRoot] : ['/usr/local/bin', '/usr/bin', '/bin']
  env[process.platform === 'win32' ? 'Path' : 'PATH'] = [path.dirname(acharDocker()), ...sistema].join(path.delimiter)
  return env
}

/** Roda o docker e devolve { codigo, saida }. Só rejeita se o docker nem abrir. */
function docker(args, { limiteMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(acharDocker(), args, { env: ambienteDoDocker(), encoding: 'utf8', windowsHide: true, timeout: limiteMs, maxBuffer: 32 * 1024 * 1024 }, (erro, stdout, stderr) => {
      if (erro && typeof erro.code !== 'number') return reject(new Error(`docker ${args[0]}: ${erro.message}`))
      resolve({ codigo: erro ? erro.code : 0, saida: `${stdout}${stderr}`.trim(), stdout: stdout.trim() })
    })
  })
}
async function dockerOk(args, op) {
  const r = await docker(args, op)
  if (r.codigo !== 0) throw new Error(`docker ${args.slice(0, 3).join(' ')} falhou (${r.codigo}): ${r.saida.slice(-600)}`)
  return r.stdout
}
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

// ---------- imagem ----------

const ARQUIVOS_DA_IMAGEM = ['imagem/Dockerfile', 'imagem/package.json', 'imagem/package-lock.json', 'imagem/entrada.sh', 'imagem/gitconfig', 'porteiro.mjs']

/** Resumo do que entra na imagem. Vai num rótulo dela: se um arquivo muda, a imagem deixa de estar "pronta". */
export function assinatura() {
  const h = crypto.createHash('sha256')
  for (const a of ARQUIVOS_DA_IMAGEM) h.update(`${a}\n`).update(fs.readFileSync(path.join(AQUI, a), 'utf8').replaceAll('\r\n', '\n')).update('\n--\n')
  return h.digest('hex').slice(0, 24)
}

/** A base (tag e digest) como está no Dockerfile. */
export function baseDaImagem() {
  const linha = fs.readFileSync(path.join(AQUI, 'imagem', 'Dockerfile'), 'utf8').split(/\r?\n/).find((l) => l.startsWith('FROM '))
  const [nome, digest] = linha.slice(5).trim().split('@')
  return { nome, digest }
}

let prontaAte = 0
/** A imagem existe e foi construída com os arquivos como estão agora? */
export async function imagemPronta() {
  if (Date.now() < prontaAte) return true
  const r = await docker(['image', 'inspect', `${IMAGEM}:latest`, '--format', `{{index .Config.Labels "${ROTULO}.assinatura"}}`])
  if (r.codigo !== 0 && /error during connect|cannot connect to the docker daemon|docker_engine|dockerDesktopLinuxEngine/i.test(r.saida)) {
    throw new Error('o Docker não está respondendo (o Docker Desktop está aberto?)')
  }
  const ok = r.codigo === 0 && r.stdout === assinatura()
  if (ok) prontaAte = Date.now() + 60_000
  return ok
}

/** Constrói a imagem (com o cache do Docker, leva segundos quando nada mudou). */
export function construirImagem({ semCache = false, aoLinha = null } = {}) {
  const t0 = Date.now()
  prontaAte = 0
  const base = baseDaImagem()
  const args = ['build', '--file', 'imagem/Dockerfile', '--tag', `${IMAGEM}:latest`, '--label', `${ROTULO}.assinatura=${assinatura()}`, '--label', `${ROTULO}.base=${base.nome}@${base.digest}`, '--progress', 'plain', ...(semCache ? ['--no-cache'] : []), '.']
  return new Promise((resolve, reject) => {
    const p = spawn(acharDocker(), args, { cwd: AQUI, env: ambienteDoDocker(), windowsHide: true })
    let fim = ''
    const ouvir = (pedaco) => {
      const texto = pedaco.toString('utf8')
      fim = (fim + texto).slice(-6000)
      if (aoLinha) for (const l of texto.split(/\r?\n/)) if (l.trim()) aoLinha(l)
    }
    p.stdout.on('data', ouvir)
    p.stderr.on('data', ouvir)
    p.on('error', (e) => reject(new Error(`docker build: ${e.message}`)))
    p.on('exit', async (codigo) => {
      if (codigo !== 0) return reject(new Error(`docker build falhou (${codigo}):\n${fim}`))
      try {
        const [id, tamanho] = (await dockerOk(['image', 'inspect', `${IMAGEM}:latest`, '--format', '{{.Id}} {{.Size}}'])).split(' ')
        resolve({ imagem: `${IMAGEM}:latest`, id, bytes: Number(tamanho), segundos: Math.round((Date.now() - t0) / 100) / 10, base })
      } catch (e) { reject(e) }
    })
  })
}

// ---------- pasta de trabalho ----------

/** Recusa pastas que dariam ao agente muito mais do que um projeto (C:\, a pasta do usuário, o Windows...). */
function conferirPasta(pasta, permitirPastaAmpla) {
  if (!pasta) throw new Error('falta a pasta de trabalho')
  if (!fs.existsSync(pasta) || !fs.statSync(pasta).isDirectory()) throw new Error(`pasta de trabalho não encontrada: ${pasta}`)
  const real = fs.realpathSync.native(path.resolve(pasta))
  if (real.includes(',')) throw new Error(`a pasta de trabalho não pode ter vírgula no caminho (o Docker usa a vírgula para separar as opções da montagem): ${real}`)
  if (permitirPastaAmpla) return real
  const igualOuAcima = (a, b) => { const r = path.relative(a, b); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)) }
  const minus = (p) => p.toLowerCase()
  const ampla = [os.homedir(), process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData]
    .filter(Boolean)
    .some((sensivel) => igualOuAcima(minus(real), minus(sensivel)))
  const dentroDoSistema = [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).some((s) => igualOuAcima(minus(s), minus(real)))
  if (ampla || dentroDoSistema || path.parse(real).root === real) {
    throw new Error(`pasta ampla demais para a caixa: ${real}. Aponte para a pasta de um projeto (ou passe permitirPastaAmpla: true, sabendo o que está entregando).`)
  }
  return real
}

/** Onde um caminho do Windows aparece dentro do contêiner quando uma junção aponta para ele. */
export function caminhoDaJuncao(caminhoWindows) {
  const p = path.parse(caminhoWindows)
  const unidade = /^([a-zA-Z]):/.exec(p.root)
  if (!unidade) throw new Error(`caminho sem letra de unidade: ${caminhoWindows}`)
  return `/mnt/host/${unidade[1].toLowerCase()}/${caminhoWindows.slice(p.root.length).replaceAll('\\', '/')}`.replace(/\/$/, '')
}

/**
 * Junções do primeiro nível da pasta que apontam para fora dela (o node_modules das cópias da prova).
 * Dentro do contêiner uma junção vira um link para /mnt/host/c/..., que não existe; para as que a caixa
 * segue (opção juncoes), o alvo é montado nesse lugar, só para leitura, e a junção passa a funcionar.
 * Só o Windows cria junção: um link feito dentro de uma caixa é de outro tipo, que o Windows não segue
 * (medido: realpath dá EACCES), então um agente não consegue plantar uma para a execução seguinte.
 */
function juncoesDaPasta(real) {
  const achadas = []
  for (const item of fs.readdirSync(real, { withFileTypes: true })) {
    if (!item.isSymbolicLink()) continue
    let alvo
    try { alvo = fs.realpathSync.native(path.join(real, item.name)) } catch { continue } // link feito dentro de uma caixa: o Windows não segue
    if (!fs.statSync(alvo).isDirectory() || alvo.includes(',')) continue
    const r = path.relative(real, alvo)
    if (r === '' || (!r.startsWith('..') && !path.isAbsolute(r))) continue // aponta para dentro da própria pasta
    achadas.push({ nome: item.name, origem: alvo, destino: caminhoDaJuncao(alvo) })
  }
  return achadas
}

/** O core.autocrlf que o git do Windows usa nessa pasta (o padrão do Git for Windows é true). */
function autocrlfDoWindows(real) {
  const git = ['C:\\Program Files\\Git\\cmd\\git.exe', 'git'].find((g) => g === 'git' || fs.existsSync(g))
  try {
    const r = spawnSync(git, ['-C', real, 'config', '--get', 'core.autocrlf'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 })
    const v = String(r.stdout ?? '').trim().toLowerCase()
    return ['true', 'false', 'input'].includes(v) ? v : 'false'
  } catch { return 'false' }
}

// ---------- a caixa ----------

/**
 * Uma caixa: rede interna + porteiro, e os comandos que rodam dentro dela.
 *
 * pasta          pasta do Windows que vira /trabalho (leitura e escrita). É a única coisa do disco que o agente vê.
 * portaModelo    porta do modelo no Windows (127.0.0.1), padrão 8080
 * portaBusca     porta do serviço de busca no Windows, padrão 4410; null desliga
 * limites        { memoria, cpus, processos, tmp, casa, minutos } (veja LIMITES)
 * chaveArquivo   arquivo com a chave do modelo (só o porteiro lê); ou chave, em texto
 * arquivos       { 'caminho/na/casa': 'conteúdo' } copiados para a pasta do usuário ao abrir
 * montagens      extras, só para leitura (salvo escrita: true):
 *                  { origem, destino }   pasta do Windows; sem destino, entra onde uma junção para ela apontaria
 *                  { volume, subcaminho, destino }   volume do Docker (as bibliotecas de dependenciasLinux)
 * juncoes        nomes das junções do primeiro nível da pasta cujo alvo a caixa monta sozinha, só para
 *                leitura (padrão ['node_modules']; false = nenhuma). Outra junção para fora da pasta fica
 *                quebrada lá dentro, a não ser que o alvo venha em montagens. Uma montagem explícita no
 *                mesmo destino vale no lugar da automática.
 * git            { autocrlf: 'espelhar' | 'true' | 'false' | 'input' } (padrão: o que o git do Windows usa na pasta)
 * registro       guarda o registro do porteiro em ESTADO\registros ao limpar (padrão true)
 */
export function criarCaixa({ pasta, portaModelo = 8080, portaBusca = 4410, limites = {}, chave = null, chaveArquivo = null, arquivos = {}, montagens = [], juncoes = ['node_modules'], git = {}, registro = true, permitirPastaAmpla = false } = {}) {
  const real = conferirPasta(pasta, permitirPastaAmpla)
  for (const [nome, p] of [['portaModelo', portaModelo], ...(portaBusca ? [['portaBusca', portaBusca]] : [])]) {
    if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error(`${nome} inválida: ${p}`)
  }
  if (chaveArquivo && !fs.existsSync(chaveArquivo)) throw new Error(`arquivo de chave não encontrado: ${chaveArquivo}`)
  const lim = { ...LIMITES, ...limites }
  const id = crypto.randomBytes(4).toString('hex')
  const nomes = { rede: `caixa-${id}`, porteiro: `caixa-${id}-porteiro`, agente: `caixa-${id}-agente` }
  const dir = path.join(ESTADO, 'exec', id)
  const rotulos = ['--label', `${ROTULO}=1`, '--label', `${ROTULO}.exec=${id}`]
  const pedidas = montagens.map((m) => {
    if (m.volume) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/.test(m.volume)) throw new Error(`nome de volume inválido: ${m.volume}`)
      if (!m.destino) throw new Error(`a montagem do volume ${m.volume} precisa de destino`)
      return { volume: m.volume, subcaminho: m.subcaminho ?? null, destino: m.destino, escrita: Boolean(m.escrita) }
    }
    const origem = fs.realpathSync.native(m.origem)
    return { origem, destino: m.destino ?? caminhoDaJuncao(origem), escrita: Boolean(m.escrita) }
  })
  const achadas = juncoesDaPasta(real)
  const seguidas = juncoes === true ? ['node_modules'] : Array.isArray(juncoes) ? juncoes : []
  const extras = [...achadas.filter((j) => seguidas.includes(j.nome) && !pedidas.some((m) => m.destino === j.destino)), ...pedidas]
  // Dentro da caixa uma junção aparece como link, e não como pasta: o "node_modules/" do .gitignore
  // deixa de valer e um "git add -A" levaria o link para o commit. A caixa manda o git ignorar esses nomes.
  const ignorados = achadas.map((j) => j.nome)
  for (const m of extras) if (`${m.origem ?? ''}${m.subcaminho ?? ''}${m.destino}`.includes(',')) throw new Error(`montagem com vírgula no caminho: ${m.origem ?? m.volume}`)
  const montar = (m) => (m.volume
    ? `type=volume,source=${m.volume},target=${m.destino}${m.subcaminho ? `,volume-subpath=${m.subcaminho}` : ''}${m.escrita ? '' : ',readonly'}`
    : `type=bind,source=${m.origem},target=${m.destino}${m.escrita ? '' : ',readonly'}`)
  const autocrlf = !git.autocrlf || git.autocrlf === 'espelhar' ? autocrlfDoWindows(real) : String(git.autocrlf)
  const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const dentro = { modelo: `http://porteiro:${PORTA_MODELO_DENTRO}`, busca: portaBusca ? `http://porteiro:${PORTA_BUSCA_DENTRO}` : null }
  const tempos = {}
  let rodadas = 0
  let preparado = false

  /** Comando do Docker que roda argv dentro da caixa. Mesmo formato do comando() de agentes.mjs. */
  function comando(argv, { env = {}, interativo = false, tty = false, nome = null } = {}) {
    rodadas += 1
    const ambiente = {
      CAIXA: '1',
      CAIXA_MODELO_URL: `${dentro.modelo}/v1`,
      ...(dentro.busca ? { CAIXA_BUSCA_URL: dentro.busca } : {}),
      TZ: fuso,
      ...(tty ? { TERM: 'xterm-256color' } : {}),
      // Valem por cima da configuração do repositório: a pasta é do Windows, onde o bit de execução
      // não existe (tudo aparece 777) e o fim de linha segue a configuração de lá.
      GIT_CONFIG_COUNT: '2',
      GIT_CONFIG_KEY_0: 'core.filemode',
      GIT_CONFIG_VALUE_0: 'false',
      GIT_CONFIG_KEY_1: 'core.autocrlf',
      GIT_CONFIG_VALUE_1: autocrlf,
      ...env,
    }
    const args = [
      'run', '--rm', '--init',
      '--name', nome ?? (rodadas === 1 ? nomes.agente : `${nomes.agente}-${rodadas}`),
      '--hostname', 'caixa',
      '--network', nomes.rede, // só a rede interna: sem internet, sem Windows
      '--user', '1000:1000',
      '--read-only',
      '--tmpfs', `/tmp:rw,exec,nosuid,nodev,size=${lim.tmp},mode=1777`,
      '--tmpfs', `${CASA}:rw,exec,nosuid,nodev,size=${lim.casa},uid=1000,gid=1000,mode=0700`,
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      '--pids-limit', String(lim.processos),
      '--memory', String(lim.memoria), '--memory-swap', String(lim.memoria),
      '--cpus', String(lim.cpus),
      '--mount', `type=bind,source=${real},target=/trabalho`,
      '--mount', `type=bind,source=${path.join(dir, 'config')},target=/caixa/config,readonly`,
      ...extras.flatMap((m) => ['--mount', montar(m)]),
      '--workdir', '/trabalho',
      ...rotulos,
      ...Object.entries(ambiente).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
      ...(interativo ? ['-i'] : []),
      ...(tty ? ['-t'] : []),
      `${IMAGEM}:latest`,
      // Com limite de tempo, o próprio contêiner encerra o comando (saída 124), mesmo que quem o abriu
      // tenha morrido e ninguém chame o limpar().
      ...(Number(lim.minutos) > 0 ? ['timeout', ...(interativo ? ['--foreground'] : []), '--kill-after=10', `${Number(lim.minutos)}m`] : []),
      ...argv,
    ]
    return { cmd: acharDocker(), args, env: ambienteDoDocker() }
  }

  /** Cria a rede e o porteiro. Se algo falhar, desfaz o que criou. */
  async function preparar() {
    const t0 = Date.now()
    try {
      if (!(await imagemPronta())) throw new Error(`a imagem ${IMAGEM} não existe ou está desatualizada: rode "node caixa.mjs construir" em ${AQUI}`)
      fs.mkdirSync(path.join(dir, 'config'), { recursive: true })
      const paraCopiar = { ...(ignorados.length ? { '.config/git/ignore': `${ignorados.join('\n')}\n` } : {}), ...arquivos }
      for (const [relativo, conteudo] of Object.entries(paraCopiar)) {
        const destino = path.join(dir, 'config', relativo)
        if (path.relative(path.join(dir, 'config'), destino).startsWith('..')) throw new Error(`arquivo fora da pasta do usuário: ${relativo}`)
        fs.mkdirSync(path.dirname(destino), { recursive: true })
        fs.writeFileSync(destino, conteudo)
      }
      let arquivoDaChave = chaveArquivo ? fs.realpathSync.native(chaveArquivo) : null
      if (chave) {
        arquivoDaChave = path.join(dir, 'chave')
        fs.writeFileSync(arquivoDaChave, `${chave}\n`, { mode: 0o600 })
      }
      if (arquivoDaChave?.includes(',')) throw new Error('o arquivo de chave não pode ter vírgula no caminho')

      // Rede interna. Com o gateway "isolated" a ponte não ganha endereço na máquina do Docker: do
      // contêiner não dá para alcançar nem ela. Docker antigo não conhece a opção: cai na interna comum.
      const base = ['network', 'create', '--driver', 'bridge', '--internal', ...rotulos]
      let r = await docker([...base, '-o', 'com.docker.network.bridge.gateway_mode_ipv4=isolated', nomes.rede])
      if (r.codigo !== 0) r = await docker([...base, nomes.rede])
      if (r.codigo !== 0) throw new Error(`não consegui criar a rede ${nomes.rede}: ${r.saida.slice(-400)}`)
      const subrede = await dockerOk(['network', 'inspect', nomes.rede, '--format', '{{(index .IPAM.Config 0).Subnet}}'])

      // Porteiro: nas duas redes, sem privilégio nenhum, sem repassar pacotes (ip_forward=0).
      await dockerOk([
        'run', '--detach', '--name', nomes.porteiro, '--hostname', 'porteiro',
        '--network', `name=${nomes.rede},alias=porteiro`, '--network', 'bridge',
        '--add-host', 'host.docker.internal:host-gateway',
        '--sysctl', 'net.ipv4.ip_forward=0',
        '--user', '1000:1000', '--read-only', '--tmpfs', '/tmp:rw,noexec,nosuid,nodev,size=8m',
        '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
        '--pids-limit', '64', '--memory', '256m', '--memory-swap', '256m', '--cpus', '1',
        ...rotulos,
        '-e', `PORTEIRO_MODELO=host.docker.internal:${portaModelo}`,
        '-e', `PORTEIRO_PORTA_MODELO=${PORTA_MODELO_DENTRO}`,
        ...(portaBusca ? ['-e', `PORTEIRO_BUSCA=host.docker.internal:${portaBusca}`, '-e', `PORTEIRO_PORTA_BUSCA=${PORTA_BUSCA_DENTRO}`] : []),
        '-e', `PORTEIRO_REDE=${subrede}`,
        ...(arquivoDaChave ? ['--mount', `type=bind,source=${arquivoDaChave},target=/run/porteiro/chave,readonly`, '-e', 'PORTEIRO_CHAVE_ARQUIVO=/run/porteiro/chave'] : []),
        '--entrypoint', 'node', `${IMAGEM}:latest`, '/caixa/porteiro.mjs',
      ])
      // Espera o porteiro avisar que está escutando.
      const limite = Date.now() + 20_000
      for (;;) {
        const log = await docker(['logs', nomes.porteiro])
        if (log.saida.includes('"evento":"pronto"')) break
        const vivo = await docker(['inspect', nomes.porteiro, '--format', '{{.State.Running}}'])
        if (vivo.stdout !== 'true') throw new Error(`o porteiro não subiu: ${log.saida.slice(-600)}`)
        if (Date.now() > limite) throw new Error(`o porteiro não ficou pronto em 20 s: ${log.saida.slice(-600)}`)
        await dormir(100)
      }
      preparado = true
      tempos.prepararMs = Date.now() - t0
      return { id, nomes, subrede, ms: tempos.prepararMs }
    } catch (e) {
      await limpar().catch(() => {})
      throw e
    }
  }

  /** Remove contêineres (do agente também, se ainda estiver rodando), a rede e a pasta da execução. Pode ser chamada mais de uma vez. */
  async function limpar() {
    const t0 = Date.now()
    let arquivoDoRegistro = null
    if (registro && preparado) {
      const log = await docker(['logs', nomes.porteiro]).catch(() => null)
      if (log?.codigo === 0 && log.saida) {
        const pasta = path.join(ESTADO, 'registros')
        fs.mkdirSync(pasta, { recursive: true })
        arquivoDoRegistro = path.join(pasta, `${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}-${id}.jsonl`)
        fs.writeFileSync(arquivoDoRegistro, `${log.saida}\n`)
      }
    }
    preparado = false
    const filtro = ['--filter', `label=${ROTULO}.exec=${id}`]
    const conteineres = (await docker(['ps', '--all', '--quiet', ...filtro])).stdout.split(/\s+/).filter(Boolean)
    if (conteineres.length) await docker(['rm', '--force', '--volumes', ...conteineres])
    for (let i = 0; i < 10; i++) {
      const redes = (await docker(['network', 'ls', '--quiet', ...filtro])).stdout.split(/\s+/).filter(Boolean)
      if (!redes.length) break
      const r = await docker(['network', 'rm', ...redes])
      if (r.codigo === 0) break
      await dormir(300) // um contêiner ainda saindo segura a rede por um instante
    }
    fs.rmSync(dir, { recursive: true, force: true })
    tempos.limparMs = Date.now() - t0
    return { ms: tempos.limparMs, registro: arquivoDoRegistro }
  }

  return { id, nomes, pasta: real, dentro, limites: lim, montagens: extras, autocrlf, tempos, comando, preparar, limpar }
}

// ---------- agentes ----------

/** Arquivos de configuração do agente (os modelos de ia-local/agentes/config), já com o endereço de dentro da caixa. */
function configDoAgente(agente, { url, modelo }) {
  const ler = (relativo) => fs.readFileSync(path.join(MODELOS_DE_CONFIG, relativo), 'utf8').replaceAll('{{URL}}', url).replaceAll('{{MODELO}}', modelo)
  if (agente === 'pi') return { '.pi/agent/models.json': ler('pi/models.json'), '.pi/agent/settings.json': ler('pi/settings.json') }
  if (agente === 'qwen') return { '.qwen/settings.json': ler('qwen/settings.json') }
  if (agente === 'opencode') return { '.config/opencode/opencode.jsonc': ler('opencode/opencode.jsonc') }
  return {}
}

/** Linha de comando e variáveis do agente dentro da caixa. Sem pedido = sessão interativa. */
function linhaDoAgente(agente, { url, modelo, pedido, automatico }) {
  const umPedido = pedido !== undefined && pedido !== null
  if (agente === 'pi') {
    return {
      env: { PI_CODING_AGENT_DIR: `${CASA}/.pi/agent`, PI_OFFLINE: '1' },
      argv: umPedido
        ? ['pi', '--mode', 'json', '--no-session', '--no-skills', '--no-extensions', '--provider', 'local', '--model', modelo, pedido]
        : ['pi', '--provider', 'local', '--model', modelo],
    }
  }
  if (agente === 'qwen') {
    const comuns = ['--openai-base-url', `${url}/v1`, '--openai-api-key', 'local', '--model', modelo, '--advisor', 'off']
    return {
      env: { QWEN_HOME: `${CASA}/.qwen`, OPENAI_BASE_URL: `${url}/v1`, OPENAI_API_KEY: 'local', OPENAI_MODEL: modelo },
      argv: umPedido
        ? ['qwen', '--approval-mode', 'yolo', '--output-format', 'stream-json', ...comuns, pedido]
        : ['qwen', ...(automatico ? ['--approval-mode', 'yolo'] : []), ...comuns],
    }
  }
  if (agente === 'opencode') {
    return {
      env: { XDG_CONFIG_HOME: `${CASA}/.config`, XDG_DATA_HOME: `${CASA}/.local/share`, XDG_CACHE_HOME: `${CASA}/.cache`, XDG_STATE_HOME: `${CASA}/.local/state` },
      argv: umPedido
        ? ['opencode', 'run', '--standalone', '--auto', '--format', 'json', '--model', `llamacpp/${modelo}`, pedido]
        : ['opencode', '--standalone', '/trabalho'],
    }
  }
  throw new Error(`agente desconhecido: ${agente} (use ${Object.keys(AGENTES).join(', ')})`)
}

/**
 * Comando para rodar um agente dentro da caixa. Devolve { cmd, args, env, preparar(), limpar() }:
 * cmd, args e env no formato do comando() de ia-local/agentes/agentes.mjs.
 *
 * url           endereço do modelo no Windows (http://127.0.0.1:8080); só a porta é usada
 * modelo        nome do modelo (ex.: qwen-local-35b)
 * pedido        o pedido, para rodar sem interface; sem ele, a sessão é interativa
 * pasta         pasta de trabalho no Windows (vira /trabalho)
 * portaModelo   porta do modelo no Windows (padrão: a da url, ou 8080)
 * portaBusca    porta do serviço de busca no Windows (padrão 4410; null desliga)
 * limites       { memoria, cpus, processos, tmp, casa, minutos }
 * e o que mais criarCaixa aceita: chaveArquivo, chave, montagens, juncoes, git, registro, automatico (Qwen interativo sem perguntar)
 */
export function comandoNaCaixa(agente, { url, modelo, pedido, pasta, portaModelo, portaBusca = 4410, limites = {}, automatico = false, tty = false, ...resto } = {}) {
  if (!AGENTES[agente]) throw new Error(`agente desconhecido: ${agente} (use ${Object.keys(AGENTES).join(', ')})`)
  if (!modelo) throw new Error('falta o nome do modelo')
  let porta = portaModelo
  if (url) {
    const u = new URL(url)
    if (!['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error(`a caixa só fala com o modelo deste PC (127.0.0.1); recebi ${u.hostname}`)
    porta ??= Number(u.port || 80)
  }
  porta ??= 8080
  const dentro = `http://porteiro:${PORTA_MODELO_DENTRO}`
  const caixa = criarCaixa({ pasta, portaModelo: porta, portaBusca, limites, arquivos: configDoAgente(agente, { url: dentro, modelo }), ...resto })
  const { argv, env } = linhaDoAgente(agente, { url: dentro, modelo, pedido, automatico })
  const interativo = pedido === undefined || pedido === null
  const { cmd, args, env: ambiente } = caixa.comando(argv, { env, interativo, tty: interativo && tty })
  return { cmd, args, env: ambiente, preparar: caixa.preparar, limpar: caixa.limpar, id: caixa.id, caixa }
}

// ---------- bibliotecas do projeto para Linux ----------

/**
 * Instala as bibliotecas (node_modules) de um projeto para Linux, num volume do Docker, e diz como montá-las.
 *
 * Por quê: o node_modules instalado no Windows traz os binários do Windows (o tsc do TypeScript 7, o
 * sharp...), que não rodam na caixa, e lido pela pasta do Windows é lento (medido: os testes do
 * gerenciador levam ~22 s com as bibliotecas do Windows e ~4 s com elas num volume).
 *
 * Roda `npm ci` com o package.json e o package-lock.json da pasta, num contêiner à parte, COM internet
 * (é o único momento em que algo desta pasta baixa coisa de fora), sem root e só com esses dois arquivos
 * montados. O volume leva no nome o resumo dos dois arquivos: se eles mudam, é outro volume.
 *
 * Devolve { volume, subcaminho, criado, segundos }. Para usar:
 *   montagens: [{ volume, subcaminho, destino: '/trabalho/node_modules' }]           projeto sem junção
 *   montagens: [{ volume, subcaminho, destino: caminhoDaJuncao(alvoDaJuncao) }]      node_modules por junção
 */
export async function dependenciasLinux({ pasta, refazer = false, aoLinha = null } = {}) {
  const t0 = Date.now()
  const pacote = path.join(pasta, 'package.json')
  const trava = path.join(pasta, 'package-lock.json')
  for (const a of [pacote, trava]) if (!fs.existsSync(a)) throw new Error(`não achei ${a} (o npm ci precisa do package.json e do package-lock.json)`)
  if (`${pacote}${trava}`.includes(',')) throw new Error('a pasta do projeto não pode ter vírgula no caminho')
  if (!(await imagemPronta())) throw new Error(`a imagem ${IMAGEM} não existe ou está desatualizada: rode "node caixa.mjs construir" em ${AQUI}`)
  const resumo = crypto.createHash('sha256').update(fs.readFileSync(pacote)).update(fs.readFileSync(trava)).update(baseDaImagem().digest).digest('hex').slice(0, 16)
  const volume = `caixa-deps-${resumo}`
  const comum = ['run', '--rm', '--user', '1000:1000', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges', '--mount', `type=volume,source=${volume},target=/deps`, '--entrypoint', 'sh']
  if (refazer) await docker(['volume', 'rm', '--force', volume])
  const existe = (await docker(['volume', 'inspect', volume])).codigo === 0
  if (existe && (await docker([...comum, '--network', 'none', `${IMAGEM}:latest`, '-c', 'test -f /deps/node_modules/.caixa-pronto'])).codigo === 0) {
    return { volume, subcaminho: 'node_modules', criado: false, segundos: Math.round((Date.now() - t0) / 100) / 10 }
  }
  await docker(['volume', 'rm', '--force', volume]) // instalação pela metade: começa de novo
  await dockerOk(['volume', 'create', '--label', `${ROTULO}.deps=1`, '--label', `${ROTULO}.deps.pasta=${pasta}`, volume])
  const args = [
    ...comum, '--memory', '4g', '--pids-limit', '1024', '--workdir', '/deps', '--tmpfs', '/home/agente:rw,exec,size=1g,uid=1000,gid=1000,mode=0700',
    '--mount', `type=bind,source=${pacote},target=/origem/package.json,readonly`,
    '--mount', `type=bind,source=${trava},target=/origem/package-lock.json,readonly`,
    `${IMAGEM}:latest`, '-c', 'cp /origem/package.json /origem/package-lock.json . && npm ci --no-audit --no-fund && mkdir -p node_modules && touch node_modules/.caixa-pronto',
  ]
  const codigo = await new Promise((resolve, reject) => {
    const p = spawn(acharDocker(), args, { env: ambienteDoDocker(), windowsHide: true })
    let fim = ''
    const ouvir = (pedaco) => { const texto = pedaco.toString('utf8'); fim = (fim + texto).slice(-4000); if (aoLinha) for (const l of texto.split(/\r?\n/)) if (l.trim()) aoLinha(l) }
    p.stdout.on('data', ouvir)
    p.stderr.on('data', ouvir)
    p.on('error', reject)
    p.on('exit', (c) => (c === 0 ? resolve(0) : reject(new Error(`npm ci falhou (${c}):\n${fim}`))))
  }).catch(async (e) => { await docker(['volume', 'rm', '--force', volume]); throw e })
  return { volume, subcaminho: 'node_modules', criado: codigo === 0, segundos: Math.round((Date.now() - t0) / 100) / 10 }
}

// ---------- arrumação ----------

/** Contêineres e redes de caixas que existem agora (de qualquer execução). */
export async function listar() {
  const filtro = ['--filter', `label=${ROTULO}=1`]
  const linhas = (t) => t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return {
    conteineres: linhas((await docker(['ps', '--all', ...filtro, '--format', '{{.Names}}\t{{.Status}}'])).stdout),
    redes: linhas((await docker(['network', 'ls', ...filtro, '--format', '{{.Name}}'])).stdout),
    volumes: linhas((await docker(['volume', 'ls', '--filter', `label=${ROTULO}.deps=1`, '--format', '{{.Name}}'])).stdout),
  }
}

/**
 * Remove TODAS as caixas (contêineres, redes e pastas de execução). Só para depois de uma queda: derruba
 * caixas em uso. Com { deps: true } apaga também os volumes de bibliotecas (refazê-los baixa tudo de novo).
 */
export async function faxina({ deps = false } = {}) {
  const antes = await listar()
  const filtro = ['--filter', `label=${ROTULO}=1`]
  const ids = (await docker(['ps', '--all', '--quiet', ...filtro])).stdout.split(/\s+/).filter(Boolean)
  if (ids.length) await docker(['rm', '--force', '--volumes', ...ids])
  const redes = (await docker(['network', 'ls', '--quiet', ...filtro])).stdout.split(/\s+/).filter(Boolean)
  if (redes.length) await docker(['network', 'rm', ...redes])
  if (deps && antes.volumes.length) await docker(['volume', 'rm', '--force', ...antes.volumes])
  fs.rmSync(path.join(ESTADO, 'exec'), { recursive: true, force: true })
  return { ...antes, volumes: deps ? antes.volumes : [] }
}

// ---------- linha de comando ----------

async function principal(a) {
  const valor = (nome, padrao) => { const i = a.indexOf(nome); return i >= 0 ? a[i + 1] : padrao }
  const acao = a[0]
  if (acao === 'construir') {
    const r = await construirImagem({ semCache: a.includes('--sem-cache'), aoLinha: (l) => console.log(l) })
    console.log(`\nImagem ${r.imagem} pronta em ${r.segundos} s (${(r.bytes / 1e6).toFixed(0)} MB, base ${r.base.nome}).`)
    return 0
  }
  if (acao === 'pronta') {
    const ok = await imagemPronta()
    console.log(ok ? 'A imagem está construída e em dia.' : 'A imagem não existe ou está desatualizada: node caixa.mjs construir')
    return ok ? 0 : 1
  }
  if (acao === 'listar') {
    const l = await listar()
    console.log(l.conteineres.length || l.redes.length ? `Contêineres:\n  ${l.conteineres.join('\n  ') || '(nenhum)'}\nRedes:\n  ${l.redes.join('\n  ') || '(nenhuma)'}` : 'Nenhuma caixa aberta.')
    if (l.volumes.length) console.log(`Volumes de bibliotecas:\n  ${l.volumes.join('\n  ')}`)
    return 0
  }
  if (acao === 'faxina') {
    const l = await faxina({ deps: a.includes('--deps') })
    console.log(`Removidos ${l.conteineres.length} contêiner(es), ${l.redes.length} rede(s) e ${l.volumes.length} volume(s) de bibliotecas.`)
    return 0
  }
  if (acao === 'deps') {
    const d = await dependenciasLinux({ pasta: path.resolve(valor('--pasta', process.cwd())), refazer: a.includes('--refazer'), aoLinha: (l) => console.log(l) })
    console.log(`Bibliotecas para Linux no volume ${d.volume} (${d.criado ? 'instaladas agora' : 'já estavam prontas'}, ${d.segundos} s).`)
    return 0
  }
  if (acao === 'abrir') {
    const agente = valor('--agente', 'qwen')
    const pasta = valor('--pasta', process.cwd())
    const porta = Number(valor('--porta', '8080'))
    const busca = Number(valor('--porta-busca', '4410'))
    const modelo = `qwen-local-${valor('--modelo', '35b')}`
    const pedido = valor('--pedido', undefined)
    const comum = { pasta, portaBusca: busca || null, chaveArquivo: valor('--chave-arquivo', null), montagens: [] }
    if (a.includes('--deps-linux')) {
      // As bibliotecas para Linux entram no lugar do node_modules do Windows (ou do alvo da junção, se for uma).
      const d = await dependenciasLinux({ pasta: path.resolve(pasta), aoLinha: (l) => console.error(l) })
      const nm = path.join(path.resolve(pasta), 'node_modules')
      const juncao = fs.existsSync(nm) && fs.lstatSync(nm).isSymbolicLink()
      comum.montagens.push({ volume: d.volume, subcaminho: d.subcaminho, destino: juncao ? caminhoDaJuncao(fs.realpathSync.native(nm)) : '/trabalho/node_modules' })
    }
    const terminal = Boolean(process.stdin.isTTY && process.stdout.isTTY)
    let c
    if (agente === 'terminal') {
      const caixa = criarCaixa({ ...comum, portaModelo: porta })
      c = { ...caixa.comando(['bash'], { interativo: true, tty: terminal }), preparar: caixa.preparar, limpar: caixa.limpar, id: caixa.id }
    } else {
      c = comandoNaCaixa(agente, { ...comum, url: `http://127.0.0.1:${porta}`, modelo, pedido, automatico: a.includes('--automatico'), tty: terminal })
    }
    console.error(`Abrindo a caixa ${c.id} (${agente}) em ${pasta}...`)
    await c.preparar()
    let filho = null
    let limpando = null
    const fechar = () => (limpando ??= c.limpar())
    const interromper = () => { filho?.kill(); fechar().finally(() => process.exit(130)) }
    process.on('SIGINT', interromper)
    process.on('SIGTERM', interromper)
    process.on('SIGHUP', interromper)
    try {
      return await new Promise((resolve, reject) => {
        filho = spawn(c.cmd, c.args, { env: c.env, stdio: 'inherit' })
        filho.on('error', reject)
        filho.on('exit', (codigo) => resolve(codigo ?? 1))
      })
    } finally {
      await fechar()
      console.error(`Caixa ${c.id} fechada.`)
    }
  }
  console.log('Uso: node caixa.mjs construir | pronta | abrir --agente pi|qwen|opencode|terminal --pasta C:\\x | deps --pasta C:\\x | listar | faxina')
  return 2
}

if (process.argv[1] && path.resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  principal(process.argv.slice(2)).then((codigo) => { process.exitCode = codigo }, (e) => { console.error(`Erro: ${e.message}`); process.exitCode = 1 })
}
