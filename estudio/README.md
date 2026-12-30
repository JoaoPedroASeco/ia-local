# Estúdio local: imagem, vídeo, edição e música em 8 GB

O Estúdio é uma aba do chat local (http://127.0.0.1:4400/#/estudio). Ele gera e edita imagens, gera vídeos, edita vídeos por comando, legenda, corta trechos sozinho e gera música, tudo com modelos abertos numa RTX 3060 de 8 GB. Nada sai do PC. O motor é o ComfyUI, um programa aberto que executa fluxos de geração.

Feito em 17/12/2026; o ambiente foi desmontado em 30/12. A pesquisa, a escolha dos modelos e as lições estão em [ia-local-imagem-e-video](https://github.com/JoaoPedroASeco/ia-local-imagem-e-video). Os arquivos de medição que ficaram estão em `medicoes/`.

## Como usar

1. Abra o chat (`..\chat\abrir.ps1`).
2. Clique em **Estúdio** no menu.
3. Escolha a aba (Imagem, Editar imagem, Vídeo, Editar vídeo, Ferramentas, Música), escreva o pedido e clique no botão.

O motor liga sozinho no primeiro pedido e desliga depois de 10 minutos parado. Cada resultado tem botões para baixar, repetir com outra semente e levar para outra aba (editar, animar, ampliar).

Depois de enviar, o formulário se limpa (texto, arquivos, semente e tempos de corte) e avisa que o pedido entrou; **Reaproveitar o pedido** traz tudo de volta.

### Escolher o modelo: ficha, comparação e tempo

Embaixo de cada seletor de modelo a tela mostra a **ficha** do escolhido: o tipo (texto → imagem, imagem → vídeo...), o método, a nota de qualidade com a base dela, o tempo, o pico na placa, o tamanho em disco, a licença, para que serve melhor e o limite conhecido. **Comparar os modelos desta aba** abre a tabela com todos lado a lado; clicar no nome troca o modelo.

- **Qualidade** é uma nota de 1 a 5 dentro da aba, tirada das amostras geradas aqui (poucas, julgadas a olho) e de rankings públicos. Onde não houve comparação, o item fica sem nota.
- **Tempo estimado** aparece ao lado do botão e muda na hora com o tamanho, a duração e o modo. Vem da medição de 17/12 até existir trabalho feito com o mesmo modelo; depois passa a ser a mediana do ritmo dos cinco últimos.
- A linha do botão soma o tempo de carregar o modelo (quando ele ainda não está na placa) e a fila. A ficha e a tabela comparam os modelos já carregados.
- Fora do que foi medido (vídeo diferente de 5 s em 480p, música acima de 40 s), a tela avisa que a conta é extrapolação. O que ninguém mediu (o Wan sem os 4 passos, as operações do FFmpeg antes do primeiro uso) aparece como "sem medição", sem número inventado.
- Cada trabalho em andamento mostra quanto falta, e cada um na fila, quando começa.
- **O Wan 14B gera no máximo 8 segundos por vez** (a receita corta acima disso). A tela limita o campo a 8, recusa número fora da faixa em qualquer campo e estima pelo que será gerado. Até 17/12 ela aceitava 10 e o vídeo saía com 8, sem aviso.
- **O que a estimativa ainda erra:** a edição de imagem está na ficha como tempo fixo, medido com 1 megapixel, mas o tempo cresce com o tamanho (cerca de 190 s com 2,2 megapixels). E trabalho apagado some da lista, então deixa de contar para a mediana.

Os dados ficam em `../chat/web/estudio-fichas.js`. **Receita nova precisa de ficha nova:** o teste `teste/fichas.test.mjs` falha sem ela.

## A placa é uma só

O modelo de texto (Qwen 35B) e o motor de imagem não cabem juntos em 8 GB. A fila do Estúdio cuida disso:

| Situação | O que o Estúdio faz |
|---|---|
| O modelo de texto foi ligado pelo chat | Desliga o modelo e segue. Para conversar de novo, ligue em Andamento. |
| O modelo de texto foi ligado por outro programa (prova, terminal) | Espera. |
| Jogo aberto ou prova de agentes rodando | Espera fechar ou terminar. |
| O Ollama de outro programa (o assistente pessoal) carregou um modelo | Espera sair (até 12 minutos) e segue. |
| Alguém liga o modelo de texto em Andamento | O motor de imagem sai da placa antes. Se houver trabalho rodando, o chat avisa. |

Um trabalho por vez, na ordem. Cancelar interrompe o que está rodando.

## O que foi medido (17/12/2026)

De ponta a ponta, pela mesma API da tela (`node medir.mjs`), com o modelo de texto desligado, na RTX 3060 de 8 GB com 32 GB de RAM. Outros programas usavam a placa e havia downloads em andamento, então os tempos são um pouco pessimistas. Só as medições de cinco receitas ficaram gravadas em `medicoes/`; as outras estão só nesta tabela.

| O quê | Receita | Tempo | Pico da placa |
|---|---|---|---|
| Imagem de 1 megapixel, foto realista | Z-Image Turbo | 14–17 s (69 s na primeira, com o motor frio) | 7,3 GB |
| Imagem de 1 megapixel, texto e cenas complexas | Qwen Image 2.1 Turbo | 15–21 s (42 s a frio) | 7,5 GB |
| Imagem de 1 megapixel, cara de filme | Krea 2 Turbo | 43–47 s | 7,2 GB |
| Imagem de 1 megapixel, 25 passos | MOSS-Image | 67–71 s | 7,4 GB |
| Imagem de 1 megapixel, 25 passos, com prompt negativo | Z-Image (completo) | 77 s | 7,4 GB |
| Imagem de 2 megapixels (1280×1712) | Z-Image Turbo ou Qwen 2.1 Turbo | 38 s | 7,0–7,6 GB |
| Editar imagem por instrução, 8 passos | Qwen Image 2.1 Turbo | 46 s | 7,5 GB |
| Editar imagem por instrução, 25 passos | Qwen Image 2.1 | 78 s | 7,5 GB |
| Editar imagem por instrução, 30 passos (**trocou a pessoa no teste**) | MOSS-Image | 97 s | 7,4 GB |
| **Vídeo de 5 s, 848×480, 16 q/s, de texto** | **Wan 2.2 14B (4 passos)** | 359 s | 7,4 GB |
| **Vídeo de 5 s, 848×480, 16 q/s, animando uma imagem** | **Wan 2.2 14B (4 passos)** | 386 s | 7,6 GB |
| Vídeo de 5 s, 832×480, 24 q/s, de texto ou de imagem | Wan 2.2 5B | 350 s | 7,4 GB |
| Dobrar os quadros de um vídeo de 5 s | FILM | 42 s | 2,3 GB |
| Ampliar 2× um vídeo de 5 s (para 1664×960) | RelayVSR | 24 s | 7,2 GB |
| Restaurar e ampliar 2× um vídeo de 5 s | SeedVR2 3B | 400 s (transborda 8 GB para a memória compartilhada) | 7,2 GB |
| Ampliar 2× uma imagem (para 1760×2368) | SeedVR2 7B | 15 s | 7,0 GB |
| Remover o fundo de uma imagem | BiRefNet v2 | 4,5 s | — |
| Música de 30–40 s, com ou sem voz | ACE Music Flash | 35–36 s | 7,5 GB |
| Legendar um vídeo de 150 s (transcrição mais gravação) | Whisper large-v3 + FFmpeg | 25 s | 4,0 GB |
| Cortes automáticos de um vídeo de 150 s (2 cortes verticais legendados) | Whisper + Qwen 35B + FFmpeg | 84 s | 4,4 GB |

O que as amostras mostraram:

- **Os quatro modelos de imagem escreveram o texto do cartaz sem erro e desenharam mãos sem defeito** nos quatro pedidos de teste. É uma amostra pequena, julgada a olho.
- **Para foto realista, comece pelo Z-Image Turbo.** Para texto dentro da imagem e para editar, o Qwen Image 2.1.
- **Foto grande na edição do Qwen Image 2.1 é reduzida para ~2 megapixels** (lado 1440, `resolucaoDaEdicao` em `receitas.mjs`). O fluxo oficial edita no tamanho em que a foto chega: uma imagem de 18 MP transbordou a placa e levou 20 min por passo (~8 h no total, estimado); reduzida, 4,8 s por passo e 197 s no total. Foto de até 2 MP fica no seu tamanho. O resultado sai com ~2 MP: para mais, use Ampliar depois. As edições do MOSS e do Qwen 2511 já reduziam para ~1 MP.
- **A edição com o Qwen Image 2.1 preserva a pessoa:** trocar o fundo, pôr óculos e trocar a blusa mantiveram rosto e cabelo, com instrução em português ou em inglês.
- **A edição com o MOSS-Image trocou a pessoa:** no pedido "dia de chuva, mantenha a mulher igual", a senhora de 70 anos virou uma mulher jovem. Um teste só, mas basta para não usar em retrato.
- **Vídeo é o ponto fraco desta placa:** uns 6 minutos para 5 segundos em 480p. **Use o Wan 2.2 14B:** no mesmo tempo do 5B, ele seguiu o pedido à risca (o cachorro levanta a cabeça e abana o rabo; a pessoa de guarda-chuva na rua molhada), e o 5B não.
- **Com modelos de 14 GB o motor fica mudo por mais de um minuto** enquanto lê do disco. A fila tomava isso por queda; corrigido em 17/12 (só é queda se o processo sumir), com teste.
- **Para ampliar vídeo, use o RelayVSR.** O SeedVR2 fica para imagem.

## Peças

| Arquivo | O que é |
|---|---|
| `config.mjs` | Pastas e portas. Tudo pesado fica em `%LLM_RAIZ%\estudio\` (fora do git). |
| `modelos.json` | Catálogo dos arquivos de modelo: endereço oficial no Hugging Face, tamanho e sha256. |
| `baixar.mjs` | Baixa o que falta de uma receita e confere o sha256. `node baixar.mjs --listar` mostra o estado. |
| `receitas.mjs` | As 17 receitas. Cada uma encaixa o pedido num fluxo oficial do ComfyUI (pasta `fluxos/`). |
| `motor.mjs` | Liga, desliga e conversa com o ComfyUI (só em 127.0.0.1:8188, sem nós de terceiros, sem nuvem). |
| `trabalhos.mjs` | A fila: a vez da placa, o progresso, o tempo, o pico de memória e os arquivos de cada trabalho (SQLite). |
| `edicao.mjs` | Edição de vídeo com o FFmpeg 9.1: cortar, juntar, vertical, velocidade, estabilizar, trilha, título, quadro. |
| `fala.mjs` | Transcrição (Whisper embutido no FFmpeg), legendas e cortes automáticos. |
| `rotas.mjs` | As rotas `/api/estudio/*` que o chat serve. |
| `medir.mjs` | Mede as receitas de ponta a ponta, pela mesma API da tela. |
| `../chat/web/estudio-fichas.js` | Fichas dos modelos e a conta do tempo estimado (funções puras, usadas pela tela e pelo teste). |
| `teste/` | `node --test teste/` (39 testes, sem placa) e `node teste/servico.mjs` (20, com um motor falso). |

## O que está instalado

| O quê | Versão | De onde | Onde |
|---|---|---|---|
| ComfyUI portátil | 0.49.0 (15/12/2026), Python 3.13.14, PyTorch 2.14.1 + CUDA 13.0 | github.com/Comfy-Org/ComfyUI, sha256 conferido | `%LLM_RAIZ%\estudio\ComfyUI_windows_portable\` |
| FFmpeg | 9.1, build completa do gyan.dev | github.com/GyanD/codexffmpeg, sha256 conferido | `...\estudio\ferramentas\ffmpeg\` |
| Whisper large-v3 e large-v3-turbo | ggml | huggingface.co/ggerganov/whisper.cpp, sha256 conferido | `...\estudio\ferramentas\whisper\` |
| Modelos de imagem, vídeo e música | 36 arquivos, 189 GB | Comfy-Org e lightx2v no Hugging Face, sha256 conferido | `...\ComfyUI\models\` |

Nenhum Python foi instalado no sistema: o do ComfyUI vem embutido na pasta dele. Nenhum nó de terceiros foi instalado, e o gerenciador de nós fica desligado (é por ele que entraram os casos de malware conhecidos).

## Segurança

- O ComfyUI escuta só em 127.0.0.1 e roda com `--offline` e `--disable-all-custom-nodes`.
- A página do chat nunca fala direto com o ComfyUI: tudo passa pelo servidor do chat, que só atende o próprio endereço.
- Envio de arquivo: só imagem, vídeo e áudio; o nome é refeito; outra origem é recusada.
- Só modelos em safetensors (e o ggml do Whisper), dos repositórios oficiais, com sha256 conferido.

## Licenças dos modelos

| Modelo | Licença | Uso comercial |
|---|---|---|
| Z-Image Turbo, Z-Image, MOSS-Image, Wan 2.2, SeedVR2 | Apache-2.0 | Sim |
| Qwen Image 2.1 | Qwen Research License | **Não**: só pesquisa e avaliação |
| Krea 2, RelayVSR, ACE Music Flash, BiRefNet v2 | Não conferidas | Confira antes de usar em trabalho pago |

## O que ficou de fora

- **FLUX 3 Klein e LTX-2.5:** os repositórios oficiais pedem conta no Hugging Face e aceite de licença. Não foram baixados nem testados.
- **MiniMax H3 (o líder aberto em vídeo, com áudio):** 21 GB de modelo mais 16 GB de codificador de texto. Não cabe em 32 GB de RAM com folga.
- **Narração em português:** o ComfyUI não traz um modelo aberto de voz em português. Kokoro e Qwen3-TTS eram os candidatos; nenhum foi testado para isso.
- **Vídeo em 720p e música julgada de ouvido:** não medidos.
