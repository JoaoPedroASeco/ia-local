// Chat de teste: plataforma de verdade com modelos falsos, busca de mentira e banco próprio.
// Não toca na placa, na internet nem no histórico de verdade.
//   node teste/demo.mjs    (http://127.0.0.1:4401)

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { criarServico } from '../../plataforma/servico.mjs'

const AQUI = path.dirname(fileURLToPath(import.meta.url))
const PORTA_PLATAFORMA = 8086 // 8097 a 8099 são dos testes e das medições
const dir = path.join(os.tmpdir(), 'chat-local-demo')
fs.mkdirSync(dir, { recursive: true })

// A plataforma sobe o modelo falso como se fosse o llama-server: dá para ver a carga, a troca de modelo e as pausas.
const plataforma = criarServico({
  cfg: { estado: dir, porta: PORTA_PLATAFORMA, portaRoteador: PORTA_PLATAFORMA + 1, modeloPadrao: 'qwen-35b', jogos: { intervaloSegundos: 3600 }, seguranca: {}, ocioso: { dormirSegundos: 600 } },
  estadoDir: dir,
  catalogo: [{ id: 'qwen-35b', nome: 'Qwen 35B', apelidos: ['qwen-local-35b'] }, { id: 'qwen-9b', nome: 'Qwen 9B', apelidos: ['qwen-local-9b'] }],
  comandoModelo: ({ modelo, porta }) => [process.execPath, [path.join(AQUI, 'modelo-falso.mjs'), '--port', String(porta), '--alias', modelo.id]],
  prepararConfigs: () => ({ 'qwen-35b': { config: { ctx: 65536 } }, 'qwen-9b': { config: { ctx: 65536 } } }),
  limparOrfaos: () => [],
  jogoAberto: async () => null,
})
await plataforma.iniciar()
for (const sinal of ['SIGINT', 'SIGTERM']) process.on(sinal, async () => { await plataforma.parar(); process.exit(0) })

process.env.CHAT_PORTA ??= '4401'
process.env.CHAT_DB ??= path.join(os.tmpdir(), 'chat-local-demo.db')
process.env.LLAMA_URL = `http://127.0.0.1:${PORTA_PLATAFORMA}`
delete process.env.CHAT_SEM_LIGAR // os botões de carregar e tirar da placa mexem só na plataforma de mentira
// O Estúdio da demonstração usa um motor falso e pastas temporárias: nada de placa nem de modelos de verdade.
const RAIZ_ESTUDIO = path.join(os.tmpdir(), 'estudio-demo')
const { iniciarMotorFalso } = await import('../../estudio/teste/motor-falso.mjs')
await iniciarMotorFalso(8187, path.join(RAIZ_ESTUDIO, 'saidas'), { demoraMs: 2500 })
Object.assign(process.env, {
  ESTUDIO_RAIZ: RAIZ_ESTUDIO, ESTUDIO_MOTOR_URL: 'http://127.0.0.1:8187', ESTUDIO_SEM_CONFERIR_MODELOS: '1', ESTUDIO_IGNORAR_PLACA: '1',
  // O motor falso está sempre "ligado": sem isto, o chat pausaria a plataforma de mentira o tempo todo.
  CHAT_SEM_VIGIA_DO_ESTUDIO: '1',
  // A central da demonstração olha os serviços de verdade (só leitura), mas não opera nenhum e guarda o estado numa pasta temporária.
  CENTRAL_SEM_OPERAR: '1',
  // A instância de demonstração nunca mostra o assistente pessoal de verdade.
  CHAT_ASSISTENTE: 'off',
  CENTRAL_DIR: path.join(dir, 'central'),
  // Busca de mentira (nada sai para a internet) e documentos dos especialistas numa pasta temporária.
  CHAT_FERRAMENTAS_TESTE: pathToFileURL(path.join(AQUI, 'ferramentas-falsas.mjs')).href,
  CHAT_ESPECIALISTAS_DB: path.join(dir, 'indice.db'),
  CHAT_ESPECIALISTAS_DOCS: path.join(dir, 'docs'),
})
fs.mkdirSync(path.join(dir, 'docs', 'musica'), { recursive: true })
fs.writeFileSync(path.join(dir, 'docs', 'musica', 'compressao.md'), '# Compressão paralela\n\nMisture o sinal comprimido com o original para manter os transientes da bateria.\n')
await import('../servidor.mjs')
