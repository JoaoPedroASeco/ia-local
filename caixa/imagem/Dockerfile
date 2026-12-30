# Imagem da caixa de areia dos agentes de código locais (llm-caixa).
#
# Construa com `node caixa.mjs construir` (na pasta ia-local/caixa): o contexto é a pasta caixa/,
# e o .dockerignore de lá só deixa passar este diretório e o porteiro.mjs.
#
# Base oficial do Node em Debian 13 (trixie) slim, com tag e digest fixos, anotados em 17/12/2026.
# É o mesmo Node do Windows deste PC (26.14.0): as tarefas da prova rodam TypeScript direto nele.
# Para trocar a base: mude a tag, rode `docker pull` e copie o digest que ele mostrar.
FROM node:26.14.0-trixie-slim@sha256:0266f6c9d930c7e62881a56f737231ea23fc02b0e96703da0784a09032f71389

# Ferramentas que os agentes usam no terminal. Nada de compilador, curl, ssh ou sudo.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates git ripgrep fd-find patch less procps tzdata \
 && ln -s /usr/bin/fdfind /usr/local/bin/fd \
 && rm -rf /var/lib/apt/lists/*

# Usuário sem root. A imagem oficial já traz o "node" com uid 1000; aqui ele vira "agente".
# /deps é onde o volume de bibliotecas é montado na hora de instalar (dependenciasLinux, no caixa.mjs):
# um volume novo herda o dono desta pasta, e o npm roda sem root.
RUN groupmod --new-name agente node \
 && usermod --login agente --home /home/agente --move-home --shell /bin/bash node \
 && mkdir -p /trabalho /caixa/config /deps \
 && chown agente:agente /trabalho /deps

# Os agentes, nas mesmas versões de %LLM_RAIZ%\harness. O package-lock.json é uma cópia do de
# lá: o `npm ci` confere a integridade de cada pacote e não resolve versão nova.
# O OpenCode traz quatro binários de Linux (~270 MB cada) e usa um só, que o postinstall dele liga
# em bin/opencode.exe; as quatro pastas saem depois da instalação.
WORKDIR /opt/agentes
COPY imagem/package.json imagem/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && rm -rf node_modules/@opencode/cli-linux-* \
 && npm cache clean --force \
 && rm -rf /root/.npm \
 && find /tmp -mindepth 1 -delete
ENV PATH=/opt/agentes/node_modules/.bin:$PATH

# Git: a pasta de trabalho vem do Windows (dono e permissões não batem), por isso o safe.directory.
COPY imagem/gitconfig /etc/gitconfig
# Entrada: copia a configuração do agente para a pasta do usuário e executa o comando.
COPY imagem/entrada.sh /usr/local/bin/caixa-entrada
# O porteiro roda desta mesma imagem, em outro contêiner.
COPY porteiro.mjs /caixa/porteiro.mjs
RUN sed -i 's/\r$//' /usr/local/bin/caixa-entrada /etc/gitconfig \
 && chmod 755 /usr/local/bin/caixa-entrada \
 && chmod 644 /etc/gitconfig /caixa/porteiro.mjs

# Confere, como o usuário sem root, que os três agentes respondem nas versões esperadas.
# (O OpenCode é um binário do Bun: ele extrai uma biblioteca em /tmp e a carrega de lá. Por isso o
# /tmp da caixa não pode ser noexec, e por isso a limpeza do /tmp no fim de cada passo.)
USER agente
RUN export HOME=/tmp/conferir && mkdir -p "$HOME" \
 && test "$(pi --version 2>&1 | tail -1)" = "1.10.0" \
 && test "$(qwen --version 2>&1 | tail -1)" = "0.30.0" \
 && opencode --version 2>&1 | grep -q "2\.5\.1" \
 && find /tmp -mindepth 1 -delete

ENV HOME=/home/agente \
    LANG=C.UTF-8 \
    NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false
WORKDIR /trabalho
ENTRYPOINT ["/usr/local/bin/caixa-entrada"]
CMD ["bash"]
