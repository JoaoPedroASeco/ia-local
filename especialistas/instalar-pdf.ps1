# Instala o leitor de PDF dos especialistas: pdfjs-dist, da Mozilla (Apache-2.0, github.com/mozilla/pdf.js).
#
#   powershell -ExecutionPolicy Bypass -File .\instalar-pdf.ps1            instala (ou confere, se já estiver lá)
#   powershell -ExecutionPolicy Bypass -File .\instalar-pdf.ps1 -Remover   tira o leitor; os PDFs voltam a ser ignorados
#
# O repositório não tem dependência nenhuma do npm. Esta fica fora dele, na pasta de estado
# (%LLM_RAIZ%\especialistas\lib), e o índice só a carrega se ela existir. Sem ela, PDF é
# ignorado com o motivo "leitor de PDF não instalado" e todo o resto funciona igual.
#
# A versão é fixa e o pacote baixado é conferido contra o sha512 anotado aqui (o mesmo que o registro
# do npm publica). Para trocar de versão: mude as duas linhas, rode de novo e rode `node --test teste/`.
# Instala sem a dependência opcional (@napi-rs/canvas, que só serve para desenhar páginas) e sem rodar
# script de instalação de pacote nenhum.

param(
  [string] $Pasta = (Join-Path $(if ($env:LLM_RAIZ) { $env:LLM_RAIZ } else { Join-Path $env:USERPROFILE 'llm' }) 'especialistas\lib'),
  [switch] $Remover
)

$ErrorActionPreference = 'Stop'
$versao = '6.5.438'
$integridade = 'sha512-vg8Pw1x+AFKy4AMDvhuWl5cOYV8d698UoEANoFFhc79hqXDnZQqnOXoxw3HG907WHOg1JYOvLhP756boddFxpA=='

$modulos = Join-Path $Pasta 'node_modules'
$trava = Join-Path $Pasta 'package-lock.json'

if ($Remover) {
  if (Test-Path $modulos) { Remove-Item -Recurse -Force -Confirm:$false $modulos }
  if (Test-Path $trava) { Remove-Item -Force -Confirm:$false $trava }
  Write-Host "Leitor de PDF removido de $Pasta. Os PDFs voltam a ser ignorados na próxima indexação."
  exit 0
}

$npm = 'C:\Program Files\nodejs\npm.cmd'
if (-not (Test-Path $npm)) { $npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source }
$node = 'C:\Program Files\nodejs\node.exe'
if (-not (Test-Path $node)) { $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source }
if (-not $npm -or -not $node) { Write-Host 'Node.js e npm não encontrados. Instale o Node.js LTS e rode de novo.'; exit 1 }

New-Item -ItemType Directory -Force $Pasta | Out-Null
$pacote = Join-Path $Pasta 'package.json'
if (-not (Test-Path $pacote)) {
  # Um package.json próprio prende a instalação a esta pasta (sem ele o npm sobe até achar outro). Sem BOM.
  $json = '{ "name": "especialistas-lib", "private": true, "description": "Leitor de PDF opcional dos especialistas (ia-local/especialistas/instalar-pdf.ps1)" }'
  [IO.File]::WriteAllText($pacote, $json, (New-Object Text.UTF8Encoding $false))
}

Write-Host "Instalando pdfjs-dist $versao em $Pasta ..."
# O npm escreve avisos na saída de erro; no PowerShell 5.1 isso não pode derrubar o script.
$ErrorActionPreference = 'Continue'
& $npm install "pdfjs-dist@$versao" --prefix $Pasta --save-exact --omit=optional --ignore-scripts --no-audit --no-fund --loglevel=error
$codigo = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($codigo -ne 0) { Write-Host "O npm terminou com erro ($codigo). Nada foi ligado."; exit 1 }

# Quem lê o package-lock.json é o Node: o ConvertFrom-Json do PowerShell 5.1 recusa a chave vazia que ele tem.
$env:TRAVA_PDF = $trava
$instalado = & $node -e "const p = require(process.env.TRAVA_PDF).packages['node_modules/pdfjs-dist'] || {}; console.log(p.version + ' ' + p.integrity)"
Remove-Item Env:\TRAVA_PDF
if ("$instalado".Trim() -cne "$versao $integridade") {
  Remove-Item -Recurse -Force -Confirm:$false $modulos
  Write-Host "O pacote baixado não confere com o esperado ($instalado). Removido."
  exit 1
}

# Confere que o Node deste PC abre o leitor. Sem a biblioteca de desenho ele avisa que não desenha páginas;
# aqui só o texto é lido, então esses avisos são calados.
$entrada = Join-Path $modulos 'pdfjs-dist\legacy\build\pdf.mjs'
$env:LEITOR_PDF = $entrada
$lido = & $node -e "console.warn = () => {}; import(require('node:url').pathToFileURL(process.env.LEITOR_PDF).href).then((p) => console.log('versao=' + p.version), (e) => { console.error(e.message); process.exit(1) })"
$codigo = $LASTEXITCODE
Remove-Item Env:\LEITOR_PDF
if ($codigo -ne 0 -or "$lido" -notmatch [regex]::Escape("versao=$versao")) { Write-Host "O leitor foi instalado, mas o Node não conseguiu abri-lo ($lido)."; exit 1 }

Write-Host "Leitor de PDF pronto: pdfjs-dist $versao, sha512 conferido. Rode 'node cli.mjs indexar' para ler os PDFs das pastas."
