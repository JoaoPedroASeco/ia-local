// Como abrir cada agente apontando para o llama-server local, com configuração numa pasta própria
// (nada em ~/.pi, ~/.qwen ou ~/.config) e sem nenhuma chave de API no ambiente.
//
// Os agentes são chamados direto (node + arquivo JS, ou o .exe), sem os atalhos .cmd do npm:
// o cmd.exe estraga argumentos com aspas, parênteses e crases.

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { RAIZ } from '../raiz.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
export const HARNESS = path.join(RAIZ, 'harness')
const NM = path.join(HARNESS, 'node_modules')
export const CONFIG = path.join(HARNESS, 'config')
const NODE = process.execPath

export const AGENTES = {
  pi: { nome: 'Pi', versao: '1.10.0', entrada: path.join(NM, '@earendil-works', 'pi-coding-agent', 'dist', 'bundle', 'cli.js') },
  qwen: { nome: 'Qwen Code', versao: '0.30.0', entrada: path.join(NM, '@qwen-code', 'qwen-code', 'cli-entry.js') },
  opencode: { nome: 'OpenCode', versao: '2.5.1', exe: path.join(NM, '@opencode', 'cli', 'bin', 'opencode.exe') },
}

// Variáveis que nunca vão para o processo do agente (chaves, tokens, senhas e a configuração do gerenciador).
const PROIBIDAS = /(API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|^ANTHROPIC|^OPENAI|^GH_|^GITHUB_|^HF_|^GP_|^WAHA|^AWS_|^AZURE_|^GOOGLE_)/i

function ambienteLimpo() {
  const env = {}
  for (const [k, v] of Object.entries(process.env)) if (!PROIBIDAS.test(k)) env[k] = v
  // Git e Node no PATH, como num terminal novo.
  env.Path = ['C:\\Program Files\\Git\\cmd', 'C:\\Program Files\\Git\\usr\\bin', 'C:\\Program Files\\nodejs', env.Path ?? env.PATH ?? ''].join(';')
  delete env.PATH
  return env
}

// Busca na web para os agentes: o servidor MCP de ../busca, que só fala com o serviço da porta 4410
// (o serviço busca, lê e aplica a política de só abrir URL que apareceu na busca). Desligada por
// padrão: a prova dos agentes é sem internet, e com a busca um texto malicioso lido na web vira uma
// saída para fora. Liga com web: true (abrir.ps1 -Web).
export const BUSCA_MCP = path.join(AQUI, '..', 'busca', 'mcp.mjs')
export const BUSCA_URL = 'http://127.0.0.1:4410'
export const NOME_MCP = 'busca-local'
const DESCRICAO_MCP = 'Busca na web e leitura de páginas por um serviço deste PC'

/** Entradas de configuração do MCP da busca, no formato de cada agente (conferido nos três em 19/12/2026). */
export function mcpDaBusca({ node = NODE, mcp = BUSCA_MCP, buscaUrl = BUSCA_URL } = {}) {
  return {
    // pi mcp add --exposure direct: as duas ferramentas vão direto ao modelo (o padrão "codemode"
    // pede que o modelo escreva código para chamá-las).
    pi: { mcpServers: { [NOME_MCP]: { command: node, args: [mcp], env: { BUSCA_URL: buscaUrl }, exposure: 'direct', description: DESCRICAO_MCP } } },
    qwen: { [NOME_MCP]: { command: node, args: [mcp], env: { BUSCA_URL: buscaUrl }, timeout: 60_000 } },
    // opencode mcp add --global escreve assim (2.5.1): mcp.servers.<nome> com type local.
    opencode: { servers: { [NOME_MCP]: { type: 'local', command: [node, mcp], environment: { BUSCA_URL: buscaUrl } } } },
  }
}

/**
 * Copia os modelos de configuração (ia-local/agentes/config) para a pasta de cada agente.
 * web: true acrescenta o MCP da busca nos três; false (padrão) tira, para a prova continuar sem internet.
 */
export function instalarConfig({ url, modelo, web = false, buscaUrl = BUSCA_URL, config = CONFIG }) {
  const trocar = (texto) => texto.replaceAll('{{URL}}', url).replaceAll('{{MODELO}}', modelo)
  const ler = (origem) => trocar(fs.readFileSync(path.join(AQUI, 'config', origem), 'utf8'))
  const gravar = (destino, texto) => { fs.mkdirSync(path.dirname(destino), { recursive: true }); fs.writeFileSync(destino, texto) }
  const mcp = mcpDaBusca({ buscaUrl })
  gravar(path.join(config, 'pi', 'models.json'), ler('pi/models.json'))
  gravar(path.join(config, 'pi', 'settings.json'), ler('pi/settings.json'))
  const piMcp = path.join(config, 'pi', 'mcp.json')
  if (web) gravar(piMcp, JSON.stringify(mcp.pi, null, 2) + '\n')
  else fs.rmSync(piMcp, { force: true })
  const qwen = JSON.parse(ler('qwen/settings.json'))
  if (web) qwen.mcpServers = mcp.qwen
  gravar(path.join(config, 'qwen', 'settings.json'), JSON.stringify(qwen, null, 2) + '\n')
  // O modelo do OpenCode é JSONC (tem comentário): a linha "// {{MCP}}" vira a entrada do MCP.
  const linhaMcp = web ? `"mcp": ${JSON.stringify(mcp.opencode)},` : '// sem busca na web (abrir.ps1 -Web liga)'
  gravar(path.join(config, 'opencode', 'config', 'opencode', 'opencode.jsonc'), ler('opencode/opencode.jsonc').replace('// {{MCP}}', linhaMcp))
}

/**
 * Comando para rodar um pedido sem interface (o agente aprova as próprias ações).
 * Use só numa pasta de trabalho descartável: nenhum dos três isola o sistema de arquivos no Windows.
 */
export function comando(agente, { url, modelo, pedido, web = false }) {
  const env = ambienteLimpo()
  if (agente === 'pi') {
    env.PI_CODING_AGENT_DIR = path.join(CONFIG, 'pi')
    env.PI_OFFLINE = '1'
    return { cmd: NODE, args: [AGENTES.pi.entrada, '--mode', 'json', '--no-session', '--no-skills', '--no-extensions', ...(web ? [] : ['--no-mcp']), '--provider', 'local', '--model', modelo, pedido], env }
  }
  if (agente === 'qwen') {
    env.QWEN_HOME = path.join(CONFIG, 'qwen')
    env.OPENAI_BASE_URL = `${url}/v1`
    env.OPENAI_API_KEY = 'local'
    env.OPENAI_MODEL = modelo
    return { cmd: NODE, args: [AGENTES.qwen.entrada, '--approval-mode', 'yolo', '--output-format', 'stream-json', '--openai-base-url', `${url}/v1`, '--openai-api-key', 'local', '--model', modelo, '--advisor', 'off', pedido], env }
  }
  if (agente === 'opencode') {
    const base = path.join(CONFIG, 'opencode')
    env.XDG_CONFIG_HOME = path.join(base, 'config')
    env.XDG_DATA_HOME = path.join(base, 'data')
    env.XDG_CACHE_HOME = path.join(base, 'cache')
    env.XDG_STATE_HOME = path.join(base, 'state')
    return { cmd: AGENTES.opencode.exe, args: ['run', '--standalone', '--auto', '--format', 'json', '--model', `llamacpp/${modelo}`, pedido], env }
  }
  throw new Error(`agente desconhecido: ${agente}`)
}
