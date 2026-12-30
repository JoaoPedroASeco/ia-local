# Abre o chat local no navegador, ligando o servidor do chat se ele não estiver de pé.
#
#   powershell -ExecutionPolicy Bypass -File .\abrir.ps1          abre (e liga, se preciso)
#   powershell -ExecutionPolicy Bypass -File .\abrir.ps1 -Parar   encerra o servidor do chat
#
# Com o chat instalado como serviço (..\servicos\servico.ps1 instalar chat-local), quem liga e
# encerra é o serviço: o chat fica de pé sozinho, e -Parar o deixa parado até ligar de novo.
# Sem o serviço, este script abre o chat direto e -Parar só encerra o que ele abriu.
#
# O modelo é servido pela plataforma (..\plataforma), outro serviço: se ela estiver instalada e parada,
# este script a liga também. O modelo carrega sozinho na primeira mensagem.

param([switch] $Parar)

$porta = 4400
$url = "http://127.0.0.1:$porta"
$node = 'C:\Program Files\nodejs\node.exe'
$servico = Join-Path $PSScriptRoot '..\servicos\servico.ps1'
$comoServico = [bool](Get-ScheduledTask -TaskPath '\Locais\' -TaskName 'chat-local' -ErrorAction SilentlyContinue)

function Test-Chat {
  try { Invoke-WebRequest "$url/api/estado" -UseBasicParsing -TimeoutSec 2 | Out-Null; return $true } catch { return $false }
}

if ($Parar) {
  if ($comoServico) { & $servico parar chat-local; exit 0 }
  # O Start-Process abaixo gera exatamente esta linha de comando; o chat aberto de outro jeito não é tocado.
  $meus = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine.Trim() -eq "`"$node`" servidor.mjs" }
  if (-not $meus) { Write-Host 'Nenhum servidor do chat aberto por este script.'; exit 0 }
  foreach ($p in $meus) { Stop-Process -Id $p.ProcessId; Write-Host "Servidor do chat encerrado (processo $($p.ProcessId))." }
  exit 0
}

# A plataforma do modelo, se estiver instalada como serviço e parada.
if (Get-ScheduledTask -TaskPath '\Locais\' -TaskName 'plataforma' -ErrorAction SilentlyContinue) {
  try { Invoke-WebRequest 'http://127.0.0.1:8080/vivo' -UseBasicParsing -TimeoutSec 2 | Out-Null } catch { & $servico iniciar plataforma }
}

if (-not (Test-Chat)) {
  if ($comoServico) {
    & $servico iniciar chat-local
  } else {
    Start-Process -FilePath $node -ArgumentList 'servidor.mjs' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
  }
  for ($i = 0; $i -lt 20 -and -not (Test-Chat); $i++) { Start-Sleep -Milliseconds 500 }
  if (-not (Test-Chat)) { throw "O chat não subiu na porta $porta." }
}
Start-Process $url
Write-Host "Chat local em $url"
