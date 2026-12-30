'use strict'
// Plano de estudos de engenharia de IA: 15 semanas, 5 aulas por semana, cerca de 45 minutos cada.
// Os módulos entram pelos arquivos estudos-m1.js a estudos-m5.js. Cada aula tem:
//   id         m<módulo>s<semana>a<aula>, só letras minúsculas e números (é a chave do progresso)
//   objetivo   o que a pessoa sabe fazer no fim
//   conceitos  o que o tutor explica
//   pratica    passos feitos neste PC, contra o modelo local
//   entrega    o que fica no repositório de portfólio
//   perguntas  conferência no fim da aula
//   caso       onde este projeto (ia-local e vizinhos) mostra o assunto na prática
// O tutor recebe a aula inteira mais o bloco "ambiente" como instrução da conversa.
// Nomes de campo de API mudam entre versões: as práticas mandam conferir na documentação, de propósito.

const PLANO = {
  titulo: 'Engenharia de IA: do uso à produção',
  meta: 'Terminar com quatro projetos de engenharia de IA publicados, medidos e explicados.',
  ritmo: '5 aulas por semana, cerca de 45 minutos cada. A quinta aula da semana fecha um projeto e um item de carreira.',
  portfolio: 'Um repositório público seu (sugestão de nome: ia-engenharia-lab), com uma pasta por semana e um README que mostra o que foi medido.',
  ambiente: [
    'Windows 11, RTX 3060 de 8 GB, Ryzen 5 7600X, 32 GB de RAM. Node.js 26, que roda TypeScript direto, sem build. Não há Python instalado no sistema.',
    'As práticas supõem quem já programa em JavaScript ou TypeScript. São em Node, com fetch, sem framework de IA.',
    'Modelo de texto local: Qwen3.6-35B-A3B pelo llama-server em http://127.0.0.1:8080, ligado pela tela Andamento do chat. Atende a API no formato da OpenAI (/v1/chat/completions) e no da Anthropic (/v1/messages). Contexto de 64 mil tokens; lê a cerca de 1.000 tokens por segundo e escreve a 23–31.',
    'Há também o Qwen 3.5 9B (mais rápido, 47% na prova de código contra 83% do 35B), pelo Ollama.',
    'Estúdio local (imagem, vídeo, legenda, música) com API em http://127.0.0.1:4400/api/estudio, fila de um trabalho por vez e Whisper no FFmpeg.',
    'Tudo isso está no repositório ia-local, com medições e provas de agentes (Pi, Qwen Code, OpenCode), e a documentação por tema está nos repositórios ia-local-*. Cada aula aponta um deles como caso real.',
    'API paga custa dinheiro: usar só quando a aula pedir comparação com um modelo de fronteira.',
  ],
  modulos: [],
}
