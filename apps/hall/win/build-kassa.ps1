# Сборка установщика кассы Tillo-Kassa-Setup.exe на Windows (сборка GitHub Actions).
# Касса одним файлом TilloKassa.exe (внутри: движок Node.js, касса и экран кассы — scripts/build-kassa-exe.mjs) и kassa-service.ps1
# складываются в stage\, Inno Setup (ставится, если его нет) собирает из них один exe в out\.
# -AppExe — окно программы «Касса Tillo» (TilloKassaApp.exe, сборка hall-app.yml): ставится рядом, ярлык открывает его
# -Rust — касса на Rust (apps/hall/core) вместо Node.js: установщик Tillo-Kassa-Rust-Setup.exe рядом с обычным
param([string]$Version = '0.1.0', [string]$AppExe = '', [switch]$Rust)
$ErrorActionPreference = 'Stop'
$win = $PSScriptRoot
$hall = Split-Path $win -Parent
$stage = Join-Path $win 'stage'
$out = Join-Path $win 'out'
Remove-Item -Recurse -Force $stage -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $stage, $out | Out-Null

Push-Location $hall
try {
  if (-not (Test-Path 'app/node_modules')) {
    npm --prefix app ci
    if ($LASTEXITCODE -ne 0) { throw 'Пакеты экрана кассы не поставились' }
  }
  npm run ui:build
  if ($LASTEXITCODE -ne 0) { throw 'Экран кассы не собрался' }
  if ($Rust) {
    # Экран вшивается в программу при сборке: он уже собран выше
    $env:TILLO_VERSION = $Version
    cargo build --release --locked --bin tillo-hall --manifest-path core/Cargo.toml
    if ($LASTEXITCODE -ne 0) { throw 'Касса на Rust не собралась' }
    Copy-Item core/target/release/tillo-hall.exe (Join-Path $stage 'TilloKassa.exe')
  } else {
    node scripts/build-kassa-exe.mjs --out (Join-Path $stage 'TilloKassa.exe')
    if ($LASTEXITCODE -ne 0) { throw 'Касса одним файлом не собралась' }
  }
} finally { Pop-Location }

$options = @()
$name = 'Tillo-Kassa-Setup'
if ($Rust) {
  $options += '/DRust=1'
  $name = 'Tillo-Kassa-Rust-Setup'
} else {
  Copy-Item (Join-Path $win 'kassa-service.ps1') $stage
  Write-Host "Node.js внутри TilloKassa.exe: $(& node --version)"
}
if ($AppExe) {
  if (-not (Test-Path $AppExe)) { throw "Нет окна программы: $AppExe" }
  Copy-Item $AppExe (Join-Path $stage 'TilloKassaApp.exe')
  $options += '/DWithApp=1'
  Write-Host "Окно программы — в установщике: $((Get-Item $AppExe).Length) байт"
}

$iscc = Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'
if (-not (Test-Path $iscc)) {
  choco install innosetup -y --no-progress | Out-Host
  if (-not (Test-Path $iscc)) { throw 'Inno Setup не поставился' }
}
& $iscc "/DAppVersion=$Version" "/DStage=$stage" @options "/O$out" "/F$name" (Join-Path $win 'kassa.iss')
if ($LASTEXITCODE -ne 0) { throw 'Inno Setup не собрал установщик' }
Get-Item (Join-Path $out "$name.exe") | Select-Object Name, Length | Out-Host
