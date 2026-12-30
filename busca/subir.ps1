# Sobe, para e mostra a situação do SearXNG local: contêiner searxng-local, só em 127.0.0.1:8888.
#
#   subir.ps1             sobe (gera o settings.yml se faltar) e espera responder
#   subir.ps1 parar       encerra e remove o contêiner (a configuração e o cache ficam)
#   subir.ps1 situacao    contêiner, porta, saúde e versão
#
# Rodar: powershell -ExecutionPolicy Bypass -File .\subir.ps1 [subir|parar|situacao]
#
# O settings.yml fica em C:\Users\<você>\llm\busca\searxng\, fora do git, e sai do modelo
# searxng\settings.modelo.yml. A chave (secret_key) é sorteada aqui, nunca aparece na tela e é
# mantida quando o arquivo é refeito. Este script só mexe no contêiner searxng-local.

param(
    [Parameter(Position = 0)]
    [ValidateSet('subir', 'parar', 'situacao')]
    [string]$Acao = 'subir',
    [string]$Estado = (Join-Path $(if ($env:LLM_RAIZ) { $env:LLM_RAIZ } else { Join-Path $env:USERPROFILE 'llm' }) 'busca'),
    [int]$EsperaSegundos = 90
)

$ErrorActionPreference = 'Stop'
# No Windows PowerShell 5.1, $PSScriptRoot vem vazio nos valores padrão do param com -File;
# por isso os caminhos são montados aqui.
$Aqui = $PSScriptRoot
if (-not $Aqui) { $Aqui = Split-Path -Parent $MyInvocation.MyCommand.Path }
$Compose = Join-Path $Aqui 'compose.yml'
$Modelo = Join-Path $Aqui 'searxng\settings.modelo.yml'
$Pasta = Join-Path $Estado 'searxng'
$Settings = Join-Path $Pasta 'settings.yml'
$Conteiner = 'searxng-local'
$Porta = 8888
$Url = "http://127.0.0.1:$Porta"

# O docker escreve o andamento no stderr. No PowerShell 5.1, com 'Stop', isso viraria erro.
function Invoke-Docker {
    param([string[]]$Argumentos, [switch]$Calado)
    $antes = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($Calado) { $saida = & docker @Argumentos 2>$null } else { $saida = & docker @Argumentos }
        return [pscustomobject]@{ Codigo = $LASTEXITCODE; Saida = $saida }
    } finally {
        $ErrorActionPreference = $antes
    }
}

function Test-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { return $false }
    $r = Invoke-Docker @('version', '--format', '{{.Server.Version}}') -Calado
    return ($r.Codigo -eq 0)
}

# running, exited, created... ou $null se o contêiner não existe.
function Get-EstadoConteiner {
    $r = Invoke-Docker @('inspect', '--format', '{{.State.Status}}', $Conteiner) -Calado
    if ($r.Codigo -ne 0) { return $null }
    return ("$($r.Saida)").Trim()
}

function New-Chave {
    $bytes = New-Object byte[] 32
    $sorteio = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $sorteio.GetBytes($bytes) } finally { $sorteio.Dispose() }
    return (($bytes | ForEach-Object { $_.ToString('x2') }) -join '')
}

# Gera o settings.yml a partir do modelo, mantendo a chave que já existir. Devolve $true se mudou.
function Update-Settings {
    if (-not (Test-Path $Modelo)) { throw "Não achei o modelo do settings: $Modelo" }
    New-Item -ItemType Directory -Force $Pasta | Out-Null
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $modeloTexto = [System.IO.File]::ReadAllText($Modelo, $utf8)
    if (-not $modeloTexto.Contains('__CHAVE__')) { throw 'O modelo do settings não tem a marca __CHAVE__.' }
    $atual = $null
    $chave = $null
    if (Test-Path $Settings) {
        $atual = [System.IO.File]::ReadAllText($Settings, $utf8)
        $achado = [regex]::Match($atual, '(?m)^\s*secret_key:\s*"([0-9a-f]{64})"')
        if ($achado.Success) { $chave = $achado.Groups[1].Value }
    }
    if (-not $chave) { $chave = New-Chave }
    $novo = "# GERADO pelo busca\subir.ps1. Não edite aqui: mude o searxng\settings.modelo.yml e rode o subir.ps1.`n" + $modeloTexto.Replace('__CHAVE__', $chave)
    if ($novo -ceq $atual) { return $false }
    [System.IO.File]::WriteAllText($Settings, $novo, $utf8)
    return $true
}

function Test-Saude {
    try {
        $r = Invoke-WebRequest -UseBasicParsing -Uri "$Url/healthz" -TimeoutSec 3
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Show-Situacao {
    $situacao = Get-EstadoConteiner
    if (-not $situacao) {
        Write-Host "Contêiner : não existe ($Conteiner). Suba com: subir.ps1"
        return $false
    }
    $imagem = ("$((Invoke-Docker @('inspect', '--format', '{{.Config.Image}}', $Conteiner) -Calado).Saida)").Trim()
    Write-Host "Contêiner : $situacao ($Conteiner)"
    Write-Host "Imagem    : $imagem"
    if ($situacao -ne 'running') { return $false }
    $publicada = ("$((Invoke-Docker @('port', $Conteiner, '8080/tcp') -Calado).Saida)").Trim()
    Write-Host "Porta     : $publicada"
    if ($publicada -and -not $publicada.StartsWith('127.0.0.1:')) {
        Write-Host 'ATENÇÃO   : a porta não está presa em 127.0.0.1. Confira o compose.yml.'
    }
    $ok = Test-Saude
    if ($ok) { Write-Host "Saúde     : ok ($Url/healthz)" } else { Write-Host "Saúde     : sem resposta em $Url/healthz" }
    if ($ok) {
        try {
            # /config não faz busca nenhuma: só descreve a instância.
            $config = Invoke-RestMethod -Uri "$Url/config" -TimeoutSec 5
            $ligados = @($config.engines | Where-Object { $_.enabled }).Count
            Write-Host "Versão    : $($config.version)"
            Write-Host "Motores   : $ligados ligados"
        } catch {
            Write-Host "Versão    : não consegui ler $Url/config"
        }
    }
    Write-Host "Settings  : $Settings"
    return $ok
}

function Start-Busca {
    if (-not (Test-Docker)) { throw 'O Docker não respondeu. Abra o Docker Desktop e tente de novo.' }
    # Cuidado com os nomes: no PowerShell $estado e $Estado (o parâmetro) são a mesma variável.
    $situacao = Get-EstadoConteiner
    if ($situacao -ne 'running') {
        $ocupada = Get-NetTCPConnection -LocalPort $Porta -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($ocupada) { throw "A porta $Porta já está em uso por outro programa (PID $($ocupada.OwningProcess)). Não mexi em nada." }
    }
    if (Update-Settings) { Write-Host 'settings.yml gerado a partir do modelo.' }
    $env:BUSCA_ESTADO = ($Estado -replace '\\', '/')
    $r = Invoke-Docker @('compose', '-f', $Compose, 'up', '-d')
    if ($r.Codigo -ne 0) { throw "O docker compose up falhou (código $($r.Codigo))." }
    # O SearXNG só lê o settings.yml ao iniciar: se o arquivo é mais novo que o contêiner, reinicia.
    $iniciado = ("$((Invoke-Docker @('inspect', '--format', '{{.State.StartedAt}}', $Conteiner) -Calado).Saida)").Trim()
    $quando = [datetime]::MinValue
    if ([datetime]::TryParse($iniciado, [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::AdjustToUniversal, [ref]$quando)) {
        if ((Get-Item $Settings).LastWriteTimeUtc -gt $quando) {
            Write-Host 'O settings.yml mudou depois que o contêiner subiu: reiniciando.'
            $r = Invoke-Docker @('compose', '-f', $Compose, 'restart')
            if ($r.Codigo -ne 0) { throw "O docker compose restart falhou (código $($r.Codigo))." }
        }
    }
    $fim = (Get-Date).AddSeconds($EsperaSegundos)
    while (-not (Test-Saude)) {
        if ((Get-Date) -gt $fim) {
            Write-Host "O SearXNG não respondeu em $EsperaSegundos s. Últimas linhas do contêiner:"
            (Invoke-Docker @('logs', '--tail', '30', $Conteiner)).Saida | ForEach-Object { Write-Host "  $_" }
            throw 'O SearXNG subiu mas não respondeu.'
        }
        Start-Sleep -Milliseconds 700
    }
    Show-Situacao | Out-Null
}

function Stop-Busca {
    if (-not (Test-Docker)) { throw 'O Docker não respondeu. Abra o Docker Desktop e tente de novo.' }
    if (-not (Get-EstadoConteiner)) {
        Write-Host "O contêiner $Conteiner não existe: nada a parar."
        return
    }
    $env:BUSCA_ESTADO = ($Estado -replace '\\', '/')
    $r = Invoke-Docker @('compose', '-f', $Compose, 'down')
    if ($r.Codigo -ne 0) { throw "O docker compose down falhou (código $($r.Codigo))." }
    Write-Host "Parado. A configuração ($Settings) e o volume de cache ficaram."
}

try {
    switch ($Acao) {
        'subir' { Start-Busca }
        'parar' { Stop-Busca }
        'situacao' {
            if (-not (Test-Docker)) { throw 'O Docker não respondeu. Abra o Docker Desktop e tente de novo.' }
            if (-not (Show-Situacao)) { exit 1 }
        }
    }
} catch {
    Write-Host "ERRO: $($_.Exception.Message)"
    exit 1
}
