<#
  Sobe o llama-server com um dos modelos medidos neste PC.
  Escuta só em 127.0.0.1 (nada fica exposto na rede).

  Uso:
    powershell -ExecutionPolicy Bypass -File .\ia-local\servidor.ps1 -Modelo 9b
    powershell -ExecutionPolicy Bypass -File .\ia-local\servidor.ps1 -Modelo 35b -Contexto 65536

  Endpoints:
    http://127.0.0.1:<porta>/v1/chat/completions  (OpenAI)
    http://127.0.0.1:<porta>/v1/messages          (Anthropic)
    http://127.0.0.1:<porta>/                     (interface web do llama.cpp)

  Atenção: a GPU tem 8 GB e é dividida com o Ollama do assistente pessoal.
  Com este servidor de pé, o Ollama carrega o modelo dele parte na CPU (fica mais lento, mas funciona).
  Para encerrar: Ctrl+C na janela, ou Stop-Process no PID mostrado.
#>
param(
  [ValidateSet('9b', '35b', '27b')] [string] $Modelo = '9b',
  [int] $Contexto = 0,
  [int] $Porta = 8080,
  [int] $CpuMoe = -1,
  # Lote físico (-ub) do 35B; 0 = 2048. 4096 lê 17-32% mais rápido, mas quase não muda o tempo de um agente.
  [int] $Ub = 0,
  # Cache de especialistas na placa (--moe-cache-mib); 0 = sem cache. O ajuste de 16/12 escolheu 1536
  # (+1,5 GB de placa; com agentes, geração +5-7%). 768 não rende nada.
  [int] $MoeCacheMiB = 0,
  # Raciocínio (thinking) padrão quando o cliente não pede nada: off é mais rápido;
  # on acerta mais em tarefas difíceis, mas gasta muito mais tempo (ver README).
  [ValidateSet('on', 'off', 'auto')] [string] $Raciocinio = 'off',
  # Pasta do build em %LLM_RAIZ%\llama.cpp. b13361 (16/12) fixa na RAM os especialistas
  # usados pelo cache (PR #33612): só muda algo com -MoeCacheMiB.
  [ValidatePattern('^b\d+$')] [string] $Build = 'b12977',
  # Opções a mais para o llama-server, por exemplo -Extra '--metrics'.
  [string[]] $Extra = @()
)

$ErrorActionPreference = 'Stop'
$raiz = $(if ($env:LLM_RAIZ) { $env:LLM_RAIZ } else { Join-Path $env:USERPROFILE 'llm' })
$bin = "$raiz\llama.cpp\$Build\llama-server.exe"
$blobs = "$env:USERPROFILE\.ollama\models\blobs"

switch ($Modelo) {
  '9b' {
    # qwen3.5:9b do Ollama (Q4_K_M), inteiro na GPU.
    $arquivo = "$blobs\sha256-02d45dc1cf451ba2475ac33b301c2dd8f985abe4c182ce04a1f2f5bf0260278d"
    if ($Contexto -le 0) { $Contexto = 65536 }
    $porModelo = @('-ngl', '99')
  }
  '35b' {
    # Qwen3.6-35B-A3B UD-Q3_K_M (Unsloth). Medido em 15/12/2026:
    #   todos os 40 blocos de especialistas na RAM (--n-cpu-moe 40) e lote de 2048
    #   = pico de 5.794 MiB na placa inteira com 64k de contexto, 23-31 t/s gerando, 950-1.500 t/s lendo.
    #   Com -CpuMoe 33 gera até 12% mais rápido, mas a placa lota (7.931 de 8.192 MiB).
    $arquivo = "$raiz\models\qwen3.6-35b-a3b\Qwen3.6-35B-A3B-UD-Q3_K_M.gguf"
    if ($Contexto -le 0) { $Contexto = 65536 }
    if ($CpuMoe -lt 0) { $CpuMoe = 40 }
    if ($Ub -le 0) { $Ub = 2048 }
    $porModelo = @('-ngl', '99', '--n-cpu-moe', "$CpuMoe", '-b', "$([Math]::Max(4096, $Ub))", '-ub', "$Ub")
    if ($MoeCacheMiB -gt 0) { $porModelo += @('--moe-cache-mib', "$MoeCacheMiB") }
  }
  '27b' {
    # qwen3.8:27b do Ollama (Q4_K_M), denso: só serve para lote noturno neste PC.
    # Medido em 15/12/2026: 26 camadas na placa = 4,6 t/s gerando, ~380 t/s lendo.
    $arquivo = "$blobs\sha256-f5f1dd8920d417aac2718b0bda3403da274301efdd6760b4f0f4b864ff2ad57d"
    if ($Contexto -le 0) { $Contexto = 16384 }
    $porModelo = @('-ngl', '26', '-b', '2048', '-ub', '2048')
  }
}

if (-not (Test-Path $bin)) { throw "llama-server não encontrado em $bin" }
if (-not (Test-Path $arquivo)) { throw "Modelo não encontrado: $arquivo" }

$argumentos = @(
  '-m', $arquivo,
  '--host', '127.0.0.1', '--port', "$Porta",
  '-c', "$Contexto",
  '-fa', 'on',
  '-ctk', 'q8_0', '-ctv', 'q8_0',
  '--jinja',
  '--reasoning', $Raciocinio,
  '-np', '1',
  '--alias', "qwen-local-$Modelo"
) + $porModelo + $Extra

Write-Host "Subindo $Modelo com contexto $Contexto na porta $Porta..."
Write-Host "$bin $($argumentos -join ' ')"
& $bin @argumentos
