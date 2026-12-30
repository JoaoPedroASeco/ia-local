<#
  Abre um dos agentes de código, de forma interativa, ligado ao modelo local.

  Uso (a plataforma do modelo tem de estar no ar na porta 8080: ..\servicos\servico.ps1):
    powershell -ExecutionPolicy Bypass -File .\ia-local\agentes\abrir.ps1 -Agente qwen -Pasta C:\caminho\do\projeto

  -Agente  pi | qwen | opencode   (padrão: qwen)
  -Modelo  35b | 9b               (padrão: 35b; a plataforma carrega o que for pedido)
  -Web                            liga a busca na web (ferramentas buscar_na_web e ler_pagina, pelo
                                  serviço de busca da porta 4410). Sem -Web o agente fica sem internet.
                                  Com -Web, um texto malicioso lido numa página pode tentar mandar o
                                  agente fazer coisas: prefira o Qwen Code, que pergunta antes de agir.

  Para o agente trabalhar sozinho, sem enxergar o resto do disco, use a caixa de areia: ..\caixa\abrir.ps1.

  Configuração e sessões ficam em %LLM_RAIZ%\harness\config (nada em ~/.pi, ~/.qwen ou ~/.config).
  Nenhuma chave de API vai para o agente: este script tira do ambiente tudo que pareça chave ou token.

  Cuidado: o Pi não pede confirmação para nada (roda comandos e edita arquivos direto). O Qwen Code
  pergunta antes de editar ou rodar comandos. Use o Pi só em pasta com git e sem nada que não possa perder.
#>
param(
  [ValidateSet('pi', 'qwen', 'opencode')] [string] $Agente = 'qwen',
  [string] $Pasta = (Get-Location).Path,
  [ValidateSet('35b', '9b')] [string] $Modelo = '35b',
  [int] $Porta = 8080,
  [switch] $Web
)

$ErrorActionPreference = 'Stop'
$url = "http://127.0.0.1:$Porta"
$modeloId = "qwen-local-$Modelo"
$harness = Join-Path $(if ($env:LLM_RAIZ) { $env:LLM_RAIZ } else { Join-Path $env:USERPROFILE 'llm' }) 'harness'
$config = Join-Path $harness 'config'
$nm = Join-Path $harness 'node_modules'
$node = 'C:\Program Files\nodejs\node.exe'

# /health responde 503 quando o modelo está pausado (jogo, Estúdio, medição); /vivo diz se a plataforma está de pé.
try { $vivo = Invoke-RestMethod "$url/vivo" -TimeoutSec 3 } catch { $vivo = $null }
try { $saude = Invoke-RestMethod "$url/health" -TimeoutSec 3 } catch { $saude = $null }
if (-not $saude -or $saude.status -ne 'ok') {
  if ($vivo) { throw 'O modelo está pausado agora (jogo aberto, Estúdio ou medição usando a placa). O motivo aparece na tela Andamento do chat.' }
  throw "O modelo local não respondeu em $url. Veja a situação: powershell -ExecutionPolicy Bypass -File .\ia-local\servicos\servico.ps1"
}
if (-not (Test-Path $Pasta)) { throw "Pasta não encontrada: $Pasta" }
if ($Web) {
  try { $busca = Invoke-RestMethod 'http://127.0.0.1:4410/saude' -TimeoutSec 3 } catch { $busca = $null }
  if (-not $busca -or -not $busca.ok) { throw 'O serviço de busca (porta 4410) não respondeu. Veja: powershell -ExecutionPolicy Bypass -File .\ia-local\servicos\servico.ps1' }
  if (-not $busca.searxng.ok) { Write-Warning 'O serviço de busca está no ar, mas o SearXNG não respondeu: as buscas vão falhar até ele voltar (ia-local\busca\subir.ps1).' }
}

# Copia os modelos de configuração (os mesmos da prova) para a pasta de cada agente.
$agentesMjs = (Join-Path $PSScriptRoot 'agentes.mjs') -replace '\\', '/'
$webJs = if ($Web) { 'true' } else { 'false' }
& $node -e "import('file:///$agentesMjs').then(m => m.instalarConfig({ url: '$url', modelo: '$modeloId', web: $webJs }))"
if ($LASTEXITCODE -ne 0) { throw 'Falha ao copiar a configuração dos agentes.' }

# Tira chaves e tokens do ambiente deste processo (o agente herda daqui).
Get-ChildItem env: | Where-Object { $_.Name -match '(API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|^ANTHROPIC|^OPENAI|^GH_|^GITHUB_|^HF_|^GP_|^WAHA|^AWS_|^AZURE_|^GOOGLE_)' } |
  ForEach-Object { Remove-Item "env:$($_.Name)" }
$env:Path = "C:\Program Files\Git\cmd;C:\Program Files\nodejs;" + $env:Path

Set-Location $Pasta
switch ($Agente) {
  'pi' {
    $env:PI_CODING_AGENT_DIR = Join-Path $config 'pi'
    $env:PI_OFFLINE = '1'
    & $node (Join-Path $nm '@earendil-works\pi-coding-agent\dist\bundle\cli.js') --provider local --model $modeloId
  }
  'qwen' {
    $env:QWEN_HOME = Join-Path $config 'qwen'
    $env:OPENAI_BASE_URL = "$url/v1"
    $env:OPENAI_API_KEY = 'local'
    $env:OPENAI_MODEL = $modeloId
    & $node (Join-Path $nm '@qwen-code\qwen-code\cli-entry.js') --openai-base-url "$url/v1" --openai-api-key local --model $modeloId --advisor off
  }
  'opencode' {
    $base = Join-Path $config 'opencode'
    $env:XDG_CONFIG_HOME = Join-Path $base 'config'
    $env:XDG_DATA_HOME = Join-Path $base 'data'
    $env:XDG_CACHE_HOME = Join-Path $base 'cache'
    $env:XDG_STATE_HOME = Join-Path $base 'state'
    & (Join-Path $nm '@opencode\cli\bin\opencode.exe') --standalone $Pasta
  }
}
