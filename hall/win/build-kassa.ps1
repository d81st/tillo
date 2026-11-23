# Сборка установщика кассы Tillo-Kassa-Setup.exe на Windows (сборка GitHub Actions).
# Касса одним файлом (esbuild), экран кассы, своя копия Node.js (та, что стоит в сборке — Node 22) и kassa-service.ps1
# складываются в stage\, Inno Setup (ставится, если его нет) собирает из них один exe в out\.
param([string]$Version = '0.1.0')
$ErrorActionPreference = 'Stop'
$win = $PSScriptRoot
$hall = Split-Path $win -Parent
$stage = Join-Path $win 'stage'
$out = Join-Path $win 'out'
Remove-Item -Recurse -Force $stage, $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force (Join-Path $stage 'app'), (Join-Path $stage 'node'), (Join-Path $stage 'ui') | Out-Null

Push-Location $hall
try {
  npm run bundle
  if ($LASTEXITCODE -ne 0) { throw 'Сборка кассы в один файл не удалась' }
  npm --prefix ui ci
  if ($LASTEXITCODE -ne 0) { throw 'Пакеты экрана кассы не поставились' }
  npm run ui:build
  if ($LASTEXITCODE -ne 0) { throw 'Экран кассы не собрался' }
} finally { Pop-Location }

Copy-Item (Join-Path $hall 'dist\kassa.mjs') (Join-Path $stage 'app\kassa.mjs')
Copy-Item -Recurse (Join-Path $hall 'ui\dist') (Join-Path $stage 'ui\dist')
Copy-Item (Join-Path $win 'kassa-service.ps1') $stage
$node = (Get-Command node).Source
Copy-Item $node (Join-Path $stage 'node\node.exe')
$license = Join-Path (Split-Path $node) 'LICENSE'
if (Test-Path $license) { Copy-Item $license (Join-Path $stage 'node\LICENSE') }
Write-Host "Node.js в установщике: $(& $node --version)"

$iscc = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'
if (-not (Test-Path $iscc)) {
  choco install innosetup -y --no-progress | Out-Host
  if (-not (Test-Path $iscc)) { throw 'Inno Setup не поставился' }
}
& $iscc "/DAppVersion=$Version" "/DStage=$stage" "/O$out" (Join-Path $win 'kassa.iss')
if ($LASTEXITCODE -ne 0) { throw 'Inno Setup не собрал установщик' }
Get-Item (Join-Path $out 'Tillo-Kassa-Setup.exe') | Select-Object Name, Length | Out-Host
