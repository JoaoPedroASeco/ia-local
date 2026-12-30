# Biblioteca visual compartilhada

O chat local e o [assistente pessoal](https://github.com/JoaoPedroASeco/ia-local-assistente) usam a
mesma aparência e a mesma navegação. Esta pasta é a **fonte única**; cada app recebe uma cópia em
`<pasta web>/ui/`. Não edite as cópias. As decisões de desenho estão em
[ia-local-ux](https://github.com/JoaoPedroASeco/ia-local-ux).

| Arquivo | O que tem |
|---|---|
| `tokens.css` | Variáveis `--ui-*`: cores de sistema do iOS (claro e escuro), destaque verde-azulado, tipografia na escala do Dynamic Type, raios, alturas de toque (44 px no celular), áreas seguras do iPhone, materiais translúcidos e a curva de animação das folhas. |
| `componentes.css` | Classes `ui-*`: navegação global (abas embaixo no celular, trilho à esquerda a partir de 900 px), barra do topo e voltar, título grande, botões, listas agrupadas no estilo dos Ajustes (`ui-secao`, `ui-lista`, `ui-celula`, `ui-tile`), cartões, campos, busca, chave (switch), controle segmentado, pílulas, selos, etiquetas, folha que sobe de baixo, menu, avisos, faixa, vazio e progresso. |
| `ui.js` | Script comum (não é módulo) que cria `window.UI`: `navegacao`, `marcarAba`, `selo`, `aviso` (com `acao: { rotulo, aoTocar }` vira o aviso com "Desfazer", que fica 8 s), `folha`, `menu`, `icone`, `celular` e os ícones `UI.ICONES`. Ao carregar, passa a acompanhar o teclado do celular: `--ui-altura-visivel` tem a altura que o teclado deixa livre (o app usa no contêiner da tela) e `html.ui-digitando` esconde a barra de abas enquanto se digita. |
| `marca.svg` | Ícone dos dois apps (aba do navegador, tela de início do iPhone, trilho). |
| `sincronizar.mjs` | Copia para um app e confere se a cópia é igual à fonte. |

## Navegação global

`UI.navegacao({ atual, chat, assistente })` põe as cinco abas: **Chat**, **Assistente**, **Estúdio**,
**Aprender** (Estudos e Inglês) e **Mais** (Central, Andamento, Lixeira). Os endereços mudam com quem
serve a página:

| Onde a página está | `chat` | `assistente` |
|---|---|---|
| Chat (4400, ou pelo Tailscale) | `''` | `'/assistente/'` |
| Assistente aberto pela ponte do chat (`/assistente/...`) | `''` | `'/assistente/'` |
| Assistente aberto direto (4300) | `http://<mesmo host>:4400` | `'./'` |

## Como atualizar

1. Edite os arquivos desta pasta.
2. Copie para a cópia de teste do chat (`chat/web-copia/`, fora do git) e para o assistente, que o
   atalho `assistente-dev` procura em `../ia-local-assistente/web`:
   `node ui/sincronizar.mjs --para copia assistente-dev`
3. Confira as telas na cópia do chat (`node chat/teste/servir-copia.mjs`, porta 4403).
4. Ao publicar no chat, `node ui/sincronizar.mjs --para chat` (a pasta `chat/web/` é servida ao vivo).
   No assistente, a cópia entra pelo git do próprio app.
5. `node ui/sincronizar.mjs --conferir chat assistente-dev` diz se alguma cópia ficou para trás.
   `node --test chat/teste/interface.test.mjs` também falha se a cópia do chat não for igual à fonte.

## Regras de desenho

- Celular primeiro: abaixo de 900 px vale o desenho do iPhone; a partir daí, o do Mac (trilho e barra lateral).
- Área de toque de 44 px no celular; campos com 16 px ou mais (abaixo disso o iPhone dá zoom ao tocar).
- Cores só pelos tokens; claro e escuro vêm juntos (`prefers-color-scheme`).
- Listas e configurações em lista agrupada; escolha entre poucas opções em controle segmentado; ações de um item em menu ou folha.
- Movimento curto e com a curva das folhas; `prefers-reduced-motion` desliga.
