#!/bin/sh
# Entrada do contêiner da caixa.
#
# A pasta do usuário é um tmpfs vazio a cada execução. A configuração do agente (modelos de
# ia-local/agentes/config, já apontando para http://porteiro:8080) chega montada, só para leitura,
# em /caixa/config, e é copiada para a pasta do usuário, onde o agente pode escrever à vontade.
set -eu

if [ -d /caixa/config ] && [ -n "$(ls -A /caixa/config 2>/dev/null)" ]; then
  cp -R /caixa/config/. "$HOME"/
  # O que vem do Windows chega com permissão 777; aqui fica só do usuário.
  chmod -R u+rwX,go-rwx "$HOME" 2>/dev/null || true
fi

exec "$@"
