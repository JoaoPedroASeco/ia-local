# Liga, acompanha e encerra programas deste PC sem depender do app do Claude.
#
# Cada serviço vira uma tarefa do Agendador de Tarefas do Windows (pasta \Locais\), só do seu
# usuário e sem administrador. Quem abre o programa é o Agendador: ele continua de pé se o app do
# Claude fechar, travar ou ficar sem internet. Serviço com "manter" volta sozinho em até 1 minuto
# se cair e sobe quando você entra no Windows.
#
#   servico.ps1                        situação de tudo
#   servico.ps1 instalar chat-local    cria a tarefa e liga
#   servico.ps1 parar chat-local       encerra e não deixa voltar
#   servico.ps1 iniciar chat-local     liga de novo
#   servico.ps1 reiniciar chat-local
#   servico.ps1 log chat-local         últimas linhas do registro
#   servico.ps1 remover chat-local     encerra e tira a tarefa (o registro fica)
#   servico.ps1 rodar prova -Pasta C:\x -Comando "node bancada.mjs"
#                                      roda uma vez, solto da sessão, com registro
#
# Rodar: powershell -ExecutionPolicy Bypass -File .\servico.ps1 ...
# Os serviços fixos ficam em servicos.json. Estado e registros: C:\Users\<você>\llm\servicos\.
# Nunca derruba um programa que não foi aberto por ele: se a porta já está em uso, para e avisa.
# Nada aqui guarda senha nem muda configuração de segurança.

param(
    [Parameter(Position = 0)]
    [ValidateSet('situacao', 'instalar', 'iniciar', 'parar', 'reiniciar', 'remover', 'rodar', 'log')]
    [string]$Acao = 'situacao',
    [Parameter(Position = 1)]
    [string]$Nome,
    [string]$Pasta,
    [string]$Comando,
    [string]$Config,
    [string]$Estado = (Join-Path $(if ($env:LLM_RAIZ) { $env:LLM_RAIZ } else { Join-Path $env:USERPROFILE 'llm' }) 'servicos'),
    [string]$Grupo = 'Locais',
    [int]$Linhas = 40
)

$ErrorActionPreference = 'Stop'
# No Windows PowerShell 5.1, $PSScriptRoot vem vazio nos valores padrão do param quando o script é
# chamado com -File; por isso o padrão do -Config é resolvido aqui.
if (-not $Config) { $Config = Join-Path $PSScriptRoot 'servicos.json' }
$caminho = "\$Grupo\"
if (-not (Test-Path $Estado)) { New-Item -ItemType Directory -Force $Estado | Out-Null }
$Estado = (Resolve-Path $Estado).Path
$semBom = New-Object Text.UTF8Encoding $false

# ---------- definições ----------

function Read-Json([string]$arquivo) { Get-Content $arquivo -Raw -Encoding UTF8 | ConvertFrom-Json }

function Get-Fixos {
    if (-not (Test-Path $Config)) { return }
    $base = Split-Path (Resolve-Path $Config).Path -Parent
    foreach ($s in @((Read-Json $Config).servicos)) {
        if (-not $s) { continue }
        $pasta = [string]$s.pasta
        if (-not [IO.Path]::IsPathRooted($pasta)) { $pasta = [IO.Path]::GetFullPath((Join-Path $base $pasta)) }
        [pscustomobject]@{
            nome = [string]$s.nome; titulo = [string]$s.titulo; pasta = $pasta; comando = [string]$s.comando
            saude = [string]$s.saude; porta = [int]$s.porta; manter = [bool]$s.manter; avulso = $false
        }
    }
}

function Get-Avulsos {
    foreach ($a in @(Get-ChildItem $Estado -Filter '*.avulso.json' -ErrorAction SilentlyContinue)) {
        $s = Read-Json $a.FullName
        [pscustomobject]@{
            nome = [string]$s.nome; titulo = 'rodada avulsa'; pasta = [string]$s.pasta; comando = [string]$s.comando
            saude = ''; porta = 0; manter = $false; avulso = $true
        }
    }
}

function Get-Observados {
    if (-not (Test-Path $Config)) { return }
    foreach ($o in @((Read-Json $Config).observados)) {
        if ($o) { [pscustomobject]@{ nome = [string]$o.nome; titulo = [string]$o.titulo; saude = [string]$o.saude } }
    }
}

function Get-Todos { @(Get-Fixos) + @(Get-Avulsos) }

function Get-Servico([string]$n) {
    if (-not $n) { throw 'Diga o nome do serviço. Rode sem argumentos para ver a lista.' }
    $s = Get-Todos | Where-Object { $_.nome -eq $n } | Select-Object -First 1
    if (-not $s) { throw "Não conheço o serviço `"$n`". Os fixos estão em $Config." }
    $s
}

function Get-Lancador($s) { Join-Path $Estado "$($s.nome).cmd" }
function Get-Registro($s) { Join-Path $Estado "$($s.nome).log" }

# ---------- processos ----------

# O Agendador abre "conhost --headless cmd /c <lançador>". O cmd com o caminho do lançador na linha
# de comando é a raiz do serviço: é por ele que se sabe o que é nosso.
function Get-Raizes($s) {
    $lancador = Get-Lancador $s
    @(Get-CimInstance Win32_Process -Filter "Name = 'cmd.exe'" | Where-Object {
            $_.CommandLine -and $_.CommandLine.IndexOf($lancador, [StringComparison]::OrdinalIgnoreCase) -ge 0
        })
}

function Get-Ancestrais([int]$id) {
    $nomes = @()
    $atual = Get-CimInstance Win32_Process -Filter "ProcessId = $id" -ErrorAction SilentlyContinue
    for ($i = 0; $i -lt 6 -and $atual; $i++) {
        $pai = Get-CimInstance Win32_Process -Filter "ProcessId = $($atual.ParentProcessId)" -ErrorAction SilentlyContinue
        # Um "pai" mais novo que o filho é só um número de processo reaproveitado.
        if (-not $pai -or $pai.CreationDate -gt $atual.CreationDate) { break }
        $nomes += $pai.Name
        $atual = $pai
    }
    $nomes
}

function Get-DonoDaPorta([int]$porta) {
    if ($porta -le 0) { return 0 }
    $c = Get-NetTCPConnection -State Listen -LocalPort $porta -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { return [int]$c.OwningProcess }
    return 0
}

function Test-Nosso($s, [int]$id) {
    if ($id -le 0) { return $false }
    $raizes = @(Get-Raizes $s | ForEach-Object { [int]$_.ProcessId })
    $atual = Get-CimInstance Win32_Process -Filter "ProcessId = $id" -ErrorAction SilentlyContinue
    for ($i = 0; $i -lt 8 -and $atual; $i++) {
        if ($raizes -contains [int]$atual.ProcessId) { return $true }
        $atual = Get-CimInstance Win32_Process -Filter "ProcessId = $($atual.ParentProcessId)" -ErrorAction SilentlyContinue
    }
    return $false
}

function Test-Saude([string]$url) {
    if (-not $url) { return $null }
    try {
        $r = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3
        return ($r.StatusCode -lt 500)
    } catch { return $false }
}

function Assert-PortaLivre($s) {
    $dono = Get-DonoDaPorta $s.porta
    if ($dono -gt 0 -and -not (Test-Nosso $s $dono)) {
        $quem = (Get-Ancestrais $dono) -join ' < '
        throw "A porta $($s.porta) já está em uso por outro programa (processo $dono, aberto por $quem). Não vou derrubá-lo: encerre-o antes e rode de novo."
    }
}

# ---------- tarefa do Agendador ----------

function Get-Tarefa($s) { Get-ScheduledTask -TaskPath $caminho -TaskName $s.nome -ErrorAction SilentlyContinue }

function Write-Lancador($s) {
    $registro = Get-Registro $s
    # O comando roda numa sub-rotina para o registro pegar a saída inteira, mesmo com "a & b".
    $linhas = @(
        '@echo off',
        'chcp 65001 >nul',
        ('cd /d "{0}"' -f $s.pasta),
        ('echo [%date% %time%] iniciando >> "{0}"' -f $registro),
        ('call :rodar >> "{0}" 2>&1' -f $registro),
        'set codigo=%errorlevel%',
        ('echo [%date% %time%] terminou com codigo %codigo% >> "{0}"' -f $registro),
        'exit /b %codigo%',
        ':rodar',
        $s.comando,
        'exit /b %errorlevel%'
    )
    $texto = ($linhas -join "`r`n") + "`r`n"
    $arquivo = Get-Lancador $s
    if ((Test-Path $arquivo) -and ([IO.File]::ReadAllText($arquivo) -eq $texto)) { return }
    # O cmd lê o .cmd aos poucos: trocar o arquivo com o serviço rodando faria o cmd continuar no
    # meio de outro texto. Com ele de pé, o lançador novo fica para a próxima vez que ligar.
    if (@(Get-Raizes $s).Count) { return }
    [IO.File]::WriteAllText($arquivo, $texto, $semBom)
}

function Add-Registro($s, [string]$texto) {
    [IO.File]::AppendAllText((Get-Registro $s), ("[{0}] {1}`r`n" -f (Get-Date -Format 'dd/MM/yyyy HH:mm:ss'), $texto), $semBom)
}

function Register-Tarefa($s) {
    if (-not (Test-Path $s.pasta)) { throw "A pasta do serviço não existe: $($s.pasta)" }
    Write-Lancador $s
    $conhost = Join-Path $env:SystemRoot 'System32\conhost.exe'
    # conhost --headless roda o programa sem abrir janela nenhuma.
    $acao = New-ScheduledTaskAction -Execute $conhost -Argument ('--headless cmd.exe /d /c "{0}"' -f (Get-Lancador $s)) -WorkingDirectory $s.pasta
    $ajustes = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
    $quem = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
    $p = @{
        TaskPath = $caminho; TaskName = $s.nome; Action = $acao; Settings = $ajustes; Principal = $quem; Force = $true
        Description = "Serviço local `"$($s.nome)`", aberto pelo Agendador para não depender do app do Claude. Controle: servico.ps1."
    }
    # A cada minuto, para sempre: com o serviço de pé o Agendador ignora a chamada (IgnoreNew);
    # se ele caiu ou o PC acabou de ligar, abre de novo.
    if ($s.manter) { $p.Trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 1) }
    Register-ScheduledTask @p | Out-Null
}

function Start-Servico($s) {
    $t = Get-Tarefa $s
    if (-not $t) { throw "O serviço `"$($s.nome)`" ainda não foi instalado. Use: servico.ps1 instalar $($s.nome)" }
    if (@(Get-Raizes $s).Count) { "$($s.nome): já estava rodando."; return }
    Assert-PortaLivre $s
    $registro = Get-Registro $s
    if ((Test-Path $registro) -and (Get-Item $registro).Length -gt 10MB) { Move-Item $registro "$registro.1" -Force }
    Write-Lancador $s
    if ($t.State -eq 'Disabled') { Enable-ScheduledTask -TaskPath $caminho -TaskName $s.nome | Out-Null }
    Start-ScheduledTask -TaskPath $caminho -TaskName $s.nome

    $subiu = $false
    for ($i = 0; $i -lt 80 -and -not $subiu; $i++) {
        Start-Sleep -Milliseconds 500
        if ($s.saude) { $subiu = [bool](Test-Saude $s.saude) } else { $subiu = @(Get-Raizes $s).Count -gt 0 }
        # Rodada avulsa curta pode começar e terminar antes da primeira conferência.
        if (-not $subiu -and $s.avulso -and $i -ge 4) { $subiu = $true }
        # Com "IgnoreNew", um pedido de início feito enquanto o Agendador ainda conta a instância anterior como
        # rodando é ignorado sem erro (visto em 19/12, num reinício com o motor do Estúdio pesado na memória):
        # sem processo nosso depois de 10 s, pede de novo.
        if (-not $subiu -and ($i -eq 20 -or $i -eq 50) -and -not @(Get-Raizes $s).Count) {
            if ((Get-Tarefa $s).State -eq 'Running') { Stop-ScheduledTask -TaskPath $caminho -TaskName $s.nome -ErrorAction SilentlyContinue; Start-Sleep -Milliseconds 500 }
            Start-ScheduledTask -TaskPath $caminho -TaskName $s.nome
        }
    }
    if ($subiu) { "$($s.nome): ligado." }
    else { throw "O serviço `"$($s.nome)`" não respondeu em 40 s. Veja o registro: $registro" }
}

function Stop-Servico($s, [switch]$Calado) {
    $t = Get-Tarefa $s
    if ($t -and $t.State -ne 'Disabled') { Disable-ScheduledTask -TaskPath $caminho -TaskName $s.nome | Out-Null }
    $raizes = @(Get-Raizes $s)
    foreach ($r in $raizes) { cmd.exe /d /c "taskkill /PID $($r.ProcessId) /T /F >nul 2>&1" }
    for ($i = 0; $i -lt 40 -and @(Get-Raizes $s).Count; $i++) { Start-Sleep -Milliseconds 250 }
    if (@(Get-Raizes $s).Count) { throw "Não consegui encerrar `"$($s.nome)`"." }
    # O que sobrou da instância (o lançador) sai também, para um "iniciar" logo em seguida não ser ignorado.
    # (Com a tarefa desativada, o State mostra 'Disabled' mesmo com instância viva: pede sem conferir.)
    if ($t) { Stop-ScheduledTask -TaskPath $caminho -TaskName $s.nome -ErrorAction SilentlyContinue }
    if ($raizes.Count) { Add-Registro $s 'encerrado por comando (servico.ps1 parar)' }
    if (-not $Calado) {
        if ($raizes.Count) { "$($s.nome): encerrado. Não volta até você rodar: servico.ps1 iniciar $($s.nome)" }
        else { "$($s.nome): já estava parado." }
    }
}

# ---------- situação ----------

function Show-Servico($s) {
    $t = Get-Tarefa $s
    $raizes = @(Get-Raizes $s)
    $dono = Get-DonoDaPorta $s.porta
    $estado = ''; $detalhe = ''
    if ($raizes.Count) {
        $desde = ($raizes | Sort-Object CreationDate | Select-Object -First 1).CreationDate.ToString('dd/MM HH:mm')
        $saude = Test-Saude $s.saude
        if ($saude -eq $false) { $estado = 'rodando, sem responder' } else { $estado = 'no ar' }
        $detalhe = "desde $desde, aberto pelo Agendador"
        if ($s.saude -and $saude) { $detalhe += ", responde em $($s.saude)" }
        if ($s.manter) { $detalhe += ', volta sozinho se cair' }
    } elseif (-not $t) {
        $estado = 'não instalado'
        if ($dono -gt 0) {
            $quem = (Get-Ancestrais $dono | Select-Object -First 2) -join ' < '
            $detalhe = "a porta $($s.porta) está em uso por outro processo ($dono, aberto por $quem)"
            if ($quem -match 'claude') { $detalhe += ': esse depende do app do Claude' }
        }
    } elseif ($t.State -eq 'Disabled') {
        $estado = 'parado por comando'
        $detalhe = "para ligar: servico.ps1 iniciar $($s.nome)"
    } elseif ($s.avulso) {
        $estado = 'terminou'
        $registro = Get-Registro $s
        if (Test-Path $registro) { $detalhe = [string](Get-Content $registro -Tail 1 -Encoding UTF8) }
    } elseif ($s.manter) {
        $estado = 'caído'
        $detalhe = 'o Agendador religa em até 1 minuto'
    } else {
        $estado = 'parado'
    }
    "{0,-18} {1,-24} {2}" -f $s.nome, $estado, $detalhe
}

function Show-Situacao {
    $todos = @(Get-Todos)
    if (-not $todos.Count) { 'Nenhum serviço declarado.' }
    foreach ($s in $todos) { Show-Servico $s }
    foreach ($o in @(Get-Observados)) {
        if (Test-Saude $o.saude) { $estado = 'no ar' } else { $estado = 'sem resposta' }
        "{0,-18} {1,-24} {2}" -f $o.nome, $estado, "$($o.titulo) (cuidado por outro programa; aqui só se olha)"
    }
}

# ---------- ações ----------

switch ($Acao) {
    'situacao' { Show-Situacao }
    'instalar' {
        $s = Get-Servico $Nome
        if ($s.avulso) { throw 'Rodada avulsa não se instala: use "rodar".' }
        Assert-PortaLivre $s
        Register-Tarefa $s
        "$($s.nome): tarefa `"$caminho$($s.nome)`" criada no Agendador."
        Start-Servico $s
        Show-Servico $s
    }
    'iniciar' { $s = Get-Servico $Nome; Start-Servico $s; Show-Servico $s }
    'parar' { Stop-Servico (Get-Servico $Nome) }
    'reiniciar' {
        $s = Get-Servico $Nome
        Stop-Servico $s -Calado
        Start-Servico $s
        Show-Servico $s
    }
    'remover' {
        $s = Get-Servico $Nome
        Stop-Servico $s -Calado
        if (Get-Tarefa $s) { Unregister-ScheduledTask -TaskPath $caminho -TaskName $s.nome -Confirm:$false }
        Remove-Item (Get-Lancador $s) -Force -ErrorAction SilentlyContinue
        if ($s.avulso) { Remove-Item (Join-Path $Estado "$($s.nome).avulso.json") -Force -ErrorAction SilentlyContinue }
        "$($s.nome): removido. O registro ficou em $(Get-Registro $s)"
    }
    'log' {
        $s = Get-Servico $Nome
        $registro = Get-Registro $s
        if (Test-Path $registro) { Get-Content $registro -Tail $Linhas -Encoding UTF8 } else { "Ainda não há registro em $registro" }
    }
    'rodar' {
        if ($Nome -notmatch '^[a-z0-9][a-z0-9-]{1,39}$') { throw 'Dê um nome curto à rodada: letras minúsculas, números e hífen (ex.: prova-dificil).' }
        if (-not $Comando) { throw 'Diga o que rodar com -Comando "..."' }
        if (@(Get-Fixos | Where-Object { $_.nome -eq $Nome }).Count) { throw "`"$Nome`" é o nome de um serviço fixo. Escolha outro." }
        if (-not $Pasta) { $Pasta = (Get-Location).Path }
        $Pasta = (Resolve-Path $Pasta).Path
        $s = [pscustomobject]@{ nome = $Nome; titulo = 'rodada avulsa'; pasta = $Pasta; comando = $Comando; saude = ''; porta = 0; manter = $false; avulso = $true }
        if (@(Get-Raizes $s).Count) { throw "A rodada `"$Nome`" ainda está rodando. Pare antes: servico.ps1 parar $Nome" }
        $definicao = [ordered]@{ nome = $Nome; pasta = $Pasta; comando = $Comando } | ConvertTo-Json
        [IO.File]::WriteAllText((Join-Path $Estado "$Nome.avulso.json"), $definicao, $semBom)
        Register-Tarefa $s
        Start-Servico $s
        "Registro: $(Get-Registro $s)"
        "Acompanhar: servico.ps1 log $Nome    Encerrar: servico.ps1 parar $Nome"
    }
}
