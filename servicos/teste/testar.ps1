# Testa o servico.ps1 de verdade, com o Agendador do Windows, sem tocar em serviço nenhum em uso:
# pasta de tarefas \Locais-teste\, estado próprio e serviços de mentira nas portas 4498 e 4499.
#
#   powershell -ExecutionPolicy Bypass -File .\teste\testar.ps1
#
# Leva uns 2 minutos: espera o Agendador religar o serviço derrubado.

$ErrorActionPreference = 'Stop'
$servico = (Resolve-Path (Join-Path $PSScriptRoot '..\servico.ps1')).Path
$grupo = 'Locais-teste'
$id = [guid]::NewGuid().ToString('N').Substring(0, 8)
# Fora de AppData de propósito: o Agendador precisa enxergar a mesma pasta que este teste.
$estado = Join-Path $env:USERPROFILE "llm\servicos-teste\$id"
New-Item -ItemType Directory -Force $estado | Out-Null
$config = Join-Path $estado 'servicos.json'
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
$porta = 4499
$url = "http://127.0.0.1:$porta/saude"
$alheio = $null

@{
    servicos   = @(@{ nome = 'falso'; titulo = 'Serviço de mentira'; pasta = $PSScriptRoot; comando = "`"$node`" falso.mjs $porta"; porta = $porta; saude = $url; manter = $true })
    observados = @()
} | ConvertTo-Json -Depth 5 | Set-Content $config -Encoding UTF8

$passou = 0; $falhou = 0
function Confere([string]$nome, [bool]$ok, [string]$detalhe = '') {
    if ($ok) { $script:passou++; Write-Host "  ok    $nome" }
    else { $script:falhou++; Write-Host "  FALHA $nome  $detalhe" }
}
function Rodar([string]$acao, [string]$nome = '', [hashtable]$mais = @{}) {
    $saida = ''; $erro = ''
    try { $saida = (& $servico $acao $nome -Config $config -Estado $estado -Grupo $grupo @mais | Out-String) } catch { $erro = $_.Exception.Message }
    [pscustomobject]@{ saida = $saida; erro = $erro }
}
function Dono([int]$p) {
    $c = Get-NetTCPConnection -State Listen -LocalPort $p -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { [int]$c.OwningProcess } else { 0 }
}
function Responde([string]$u) { try { (Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false } }
function Espera([scriptblock]$condicao, [int]$segundos) {
    $fim = (Get-Date).AddSeconds($segundos)
    while ((Get-Date) -lt $fim) { if (& $condicao) { return $true }; Start-Sleep -Milliseconds 500 }
    return [bool](& $condicao)
}
function Ancestrais([int]$processo) {
    $nomes = @()
    $atual = Get-CimInstance Win32_Process -Filter "ProcessId = $processo" -ErrorAction SilentlyContinue
    for ($i = 0; $i -lt 6 -and $atual; $i++) {
        $pai = Get-CimInstance Win32_Process -Filter "ProcessId = $($atual.ParentProcessId)" -ErrorAction SilentlyContinue
        if (-not $pai -or $pai.CreationDate -gt $atual.CreationDate) { break }
        $nomes += $pai.Name
        $atual = $pai
    }
    $nomes
}
function Tarefa([string]$nome) { Get-ScheduledTask -TaskPath "\$grupo\" -TaskName $nome -ErrorAction SilentlyContinue }

try {
    Write-Host "Estado de teste: $estado"

    Write-Host 'Instalar e conferir de quem o serviço depende'
    $r = Rodar 'situacao'
    Confere 'situação antes de instalar diz "não instalado"' ($r.saida -match 'falso\s+não instalado') $r.saida
    $r = Rodar 'iniciar' 'falso'
    Confere 'iniciar sem instalar é recusado' ($r.erro -match 'ainda não foi instalado') $r.erro
    $r = Rodar 'instalar' 'falso'
    Confere 'instalar liga o serviço' (-not $r.erro -and (Responde $url)) "$($r.erro) $($r.saida)"
    $primeiro = Dono $porta
    $linhagem = (Ancestrais $primeiro) -join ' < '
    Confere 'o serviço não descende do app do Claude nem deste teste' ($linhagem -notmatch 'claude|powershell') $linhagem
    Confere 'o serviço descende do conhost aberto pelo Agendador' ($linhagem -match 'conhost') $linhagem
    Write-Host "        linhagem: node.exe < $linhagem"
    $r = Rodar 'situacao'
    Confere 'situação diz "no ar"' ($r.saida -match 'falso\s+no ar') $r.saida
    Confere 'a tarefa roda sem administrador' ((Tarefa 'falso').Principal.RunLevel -eq 'Limited')

    Write-Host 'Cair e voltar sozinho'
    Stop-Process -Id $primeiro -Force
    Confere 'derrubado, a porta fica livre' (Espera { (Dono $porta) -eq 0 } 10)
    $relogio = [Diagnostics.Stopwatch]::StartNew()
    $voltou = Espera { Responde $url } 100
    $segundo = Dono $porta
    Confere "derrubado, volta sozinho (levou $([int]$relogio.Elapsed.TotalSeconds) s)" ($voltou -and $segundo -ne $primeiro)

    Write-Host 'Parar por comando'
    $r = Rodar 'parar' 'falso'
    Confere 'parar encerra' (-not $r.erro -and (Dono $porta) -eq 0) $r.erro
    Confere 'parado, a tarefa fica desativada (não volta)' ((Tarefa 'falso').State -eq 'Disabled')
    $r = Rodar 'situacao'
    Confere 'situação diz "parado por comando"' ($r.saida -match 'falso\s+parado por comando') $r.saida
    $r = Rodar 'parar' 'falso'
    Confere 'parar de novo não dá erro' (-not $r.erro -and $r.saida -match 'já estava parado') "$($r.erro)$($r.saida)"

    Write-Host 'Porta ocupada por um programa que não é nosso'
    $alheio = Start-Process -FilePath $node -ArgumentList 'falso.mjs', $porta -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -PassThru
    [void](Espera { Responde $url } 10)
    $r = Rodar 'iniciar' 'falso'
    Confere 'recusa ligar por cima' ($r.erro -match 'já está em uso por outro programa') "$($r.erro)$($r.saida)"
    Confere 'o programa alheio continua de pé' ((Dono $porta) -eq $alheio.Id)
    $r = Rodar 'situacao'
    Confere 'situação não chama o programa alheio de nosso' ($r.saida -notmatch 'falso\s+no ar') $r.saida
    Stop-Process -Id $alheio.Id -Force
    [void](Espera { (Dono $porta) -eq 0 } 10)

    Write-Host 'Iniciar e reiniciar'
    $r = Rodar 'iniciar' 'falso'
    Confere 'iniciar liga de novo' (-not $r.erro -and (Responde $url)) $r.erro
    $terceiro = Dono $porta
    $r = Rodar 'reiniciar' 'falso'
    Confere 'reiniciar troca o processo' (-not $r.erro -and (Responde $url) -and (Dono $porta) -ne $terceiro) $r.erro
    $lancador = Join-Path $estado 'falso.cmd'
    $quando = (Get-Item $lancador).LastWriteTimeUtc
    $quarto = Dono $porta
    $r = Rodar 'instalar' 'falso'
    Confere 'instalar de novo com o serviço de pé não o derruba nem mexe no lançador' (-not $r.erro -and (Dono $porta) -eq $quarto -and (Get-Item $lancador).LastWriteTimeUtc -eq $quando) "$($r.erro)$($r.saida)"
    $r = Rodar 'log' 'falso'
    Confere 'o registro guarda a saída e os encerramentos' ($r.saida -match 'falso de pé' -and $r.saida -match 'encerrado por comando') $r.saida

    Write-Host 'Rodada avulsa'
    $saidaAvulsa = Join-Path $estado 'avulso.txt'
    $r = Rodar 'rodar' 'rodada-curta' @{ Pasta = $PSScriptRoot; Comando = "`"$node`" avulso.mjs `"$saidaAvulsa`" 1500" }
    Confere 'rodar aceita a rodada' (-not $r.erro) $r.erro
    Confere 'a rodada termina o trabalho' (Espera { Test-Path $saidaAvulsa } 20)
    Confere 'o registro mostra o fim e o código de saída' (Espera { (Rodar 'log' 'rodada-curta').saida -match 'terminou com codigo 0' } 10)
    $r = Rodar 'situacao'
    Confere 'situação mostra a rodada terminada' ($r.saida -match 'rodada-curta\s+terminou') $r.saida
    $r = Rodar 'rodar' 'rodada-dupla' @{ Pasta = $PSScriptRoot; Comando = 'echo primeira-parte & echo segunda-parte & exit /b 7' }
    Confere 'comando com "&" tem a saída inteira no registro, com o código de saída' (Espera {
            $l = (Rodar 'log' 'rodada-dupla').saida
            $l -match 'primeira-parte' -and $l -match 'segunda-parte' -and $l -match 'terminou com codigo 7'
        } 10) (Rodar 'log' 'rodada-dupla').saida
    $r = Rodar 'rodar' 'rodada-longa' @{ Pasta = $PSScriptRoot; Comando = "`"$node`" falso.mjs 4498" }
    Confere 'rodada longa fica rodando' ((Espera { (Dono 4498) -ne 0 } 15)) $r.erro
    Confere 'a rodada longa também não descende do Claude' (((Ancestrais (Dono 4498)) -join ' ') -notmatch 'claude|powershell')
    $r = Rodar 'parar' 'rodada-longa'
    Confere 'parar encerra a rodada longa' (-not $r.erro -and (Dono 4498) -eq 0) $r.erro

    Write-Host 'Recusas'
    $r = Rodar 'rodar' 'falso' @{ Comando = 'x' }
    Confere 'rodada com nome de serviço fixo é recusada' ($r.erro -match 'serviço fixo') $r.erro
    $r = Rodar 'rodar' 'Nome Ruim' @{ Comando = 'x' }
    Confere 'nome inválido é recusado' ($r.erro -match 'nome curto') $r.erro
    $r = Rodar 'parar' 'nao-existe'
    Confere 'serviço desconhecido é recusado' ($r.erro -match 'Não conheço') $r.erro

    Write-Host 'Chamada pela linha de comando, sem -Config'
    # Só leitura: mostra a situação dos serviços declarados de verdade, com o estado e o grupo de teste.
    $linhas = & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $servico situacao -Estado $estado -Grupo $grupo | Out-String
    Confere 'acha o servicos.json ao lado do script' ($LASTEXITCODE -eq 0 -and $linhas -match 'chat-local') $linhas

    Write-Host 'Remover'
    foreach ($n in 'falso', 'rodada-curta', 'rodada-dupla', 'rodada-longa') { [void](Rodar 'remover' $n) }
    Confere 'remover tira as tarefas' (@(Get-ScheduledTask -TaskPath "\$grupo\" -ErrorAction SilentlyContinue).Count -eq 0)
    Confere 'remover encerra o serviço' ((Dono $porta) -eq 0)
    Confere 'o registro fica depois de remover' (Test-Path (Join-Path $estado 'falso.log'))
}
finally {
    # Limpa tudo o que o teste criou, mesmo se ele parou no meio.
    try {
        foreach ($t in @(Get-ScheduledTask -TaskPath "\$grupo\" -ErrorAction SilentlyContinue)) {
            Unregister-ScheduledTask -TaskPath $t.TaskPath -TaskName $t.TaskName -Confirm:$false -ErrorAction SilentlyContinue
        }
        Get-CimInstance Win32_Process -Filter "Name = 'cmd.exe'" |
            Where-Object { $_.CommandLine -and $_.CommandLine.Contains($estado) } |
            ForEach-Object { cmd.exe /d /c "taskkill /PID $($_.ProcessId) /T /F >nul 2>&1" }
        if ($alheio -and -not $alheio.HasExited) { Stop-Process -Id $alheio.Id -Force -ErrorAction SilentlyContinue }
        $agendador = New-Object -ComObject Schedule.Service
        $agendador.Connect()
        $agendador.GetFolder('\').DeleteFolder($grupo, 0)
    } catch { }
    Remove-Item $estado -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
Write-Host "$passou passaram, $falhou falharam."
if ($falhou) { exit 1 }
