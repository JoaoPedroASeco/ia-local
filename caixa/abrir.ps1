<#
  Abre um agente de código dentro da caixa de areia (contêiner Docker), numa pasta, para uso manual.

  Uso (o modelo tem de estar de pé: ..\servidor.ps1 -Modelo 35b, ou pelo chat em Andamento):
    powershell -ExecutionPolicy Bypass -File .\ia-local\caixa\abrir.ps1 -Agente pi -Pasta C:\caminho\do\projeto

  -Agente        pi | qwen | opencode | terminal   (padrão: qwen; "terminal" abre só um bash na caixa)
  -Pasta         a pasta que o agente vai ver e alterar (padrão: a pasta atual). Só ela entra na caixa.
  -Modelo        35b | 9b      (padrão: 35b; tem de ser o que o servidor subiu)
  -Porta         porta do modelo no Windows (padrão: 8080)
  -PortaBusca    porta do serviço de busca no Windows (padrão: 4410; 0 desliga)
  -ChaveArquivo  arquivo com a chave do modelo, se o serviço exigir. Só o porteiro lê; o agente não vê.
  -Automatico    Qwen Code sem perguntar antes de editar ou rodar comandos (o Pi nunca pergunta)
  -DepsLinux     instala as bibliotecas do projeto (npm ci) para Linux, num volume, e usa essas na caixa.
                 Baixa da internet na primeira vez. Sem isso vale o node_modules do Windows: mais lento,
                 e o que tem binário do Windows (o tsc do TypeScript 7, por exemplo) não roda.
  -Pedido        em vez da sessão interativa, roda um pedido só e sai (texto simples, sem aspas)

  O que a caixa garante: o agente só enxerga a pasta dada, não tem internet e não alcança o Windows,
  a não ser o modelo e a busca, pelo porteiro. O que ela não garante está no README.md desta pasta.
  Dentro da pasta o agente pode tudo: use uma pasta com git e sem nada que você não possa perder.
#>
param(
  [ValidateSet('pi', 'qwen', 'opencode', 'terminal')] [string] $Agente = 'qwen',
  [string] $Pasta = (Get-Location).Path,
  [ValidateSet('35b', '9b')] [string] $Modelo = '35b',
  [int] $Porta = 8080,
  [int] $PortaBusca = 4410,
  [string] $ChaveArquivo = '',
  [switch] $Automatico,
  [switch] $DepsLinux,
  [string] $Pedido = ''
)

$ErrorActionPreference = 'Stop'
$caixa = Join-Path $PSScriptRoot 'caixa.mjs'
$node = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $node)) { $node = 'node' }

if (-not (Test-Path -LiteralPath $Pasta -PathType Container)) { throw "Pasta não encontrada: $Pasta" }
$Pasta = (Resolve-Path -LiteralPath $Pasta).Path

# O modelo responde? (O /health não pede chave.) O terminal abre mesmo sem modelo.
if ($Agente -ne 'terminal') {
  try { $saude = Invoke-RestMethod "http://127.0.0.1:$Porta/health" -TimeoutSec 3 } catch { $saude = $null }
  if (-not $saude -or $saude.status -ne 'ok') {
    throw "O modelo local não respondeu em http://127.0.0.1:$Porta. Suba antes: powershell -ExecutionPolicy Bypass -File .\ia-local\servidor.ps1 -Modelo $Modelo"
  }
}

# A imagem existe e está em dia? Se não, constrói (cerca de um minuto, precisa de internet).
& $node $caixa pronta | Out-Null
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Construindo a imagem da caixa (só na primeira vez ou quando ela muda)...'
  & $node $caixa construir
  if ($LASTEXITCODE -ne 0) { throw 'Não consegui construir a imagem da caixa. O Docker Desktop está aberto?' }
}

$opcoes = @('abrir', '--agente', $Agente, '--pasta', $Pasta, '--modelo', $Modelo, '--porta', "$Porta", '--porta-busca', "$PortaBusca")
if ($ChaveArquivo) { $opcoes += @('--chave-arquivo', $ChaveArquivo) }
if ($Automatico) { $opcoes += '--automatico' }
if ($DepsLinux) { $opcoes += '--deps-linux' }
if ($Pedido) { $opcoes += @('--pedido', $Pedido) }

& $node $caixa @opcoes
exit $LASTEXITCODE
