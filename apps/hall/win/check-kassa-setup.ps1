# Проверка установщика кассы на Windows (сборка GitHub Actions; машина временная). Стандартный PowerShell 5.1.
# Тихая установка → касса отвечает и держит базу в C:\ProgramData\Tillo\Kassa → обновление поверх (база цела) →
# касса упала — сторож поднимает → удаление (автозапуск и брандмауэр убраны, база осталась).
# -WithApp — установщик с окном программы «Касса Tillo» (TilloKassaApp.exe): ярлык ведёт в окно, Edge — запасной ярлык
param([Parameter(Mandatory)][string]$Setup, [switch]$WithApp)
$ErrorActionPreference = 'Stop'
$Setup = (Resolve-Path $Setup).Path
$app = Join-Path $env:ProgramFiles 'Tillo\Kassa'
$exe = Join-Path $app 'TilloKassa.exe'
$data = Join-Path $env:ProgramData 'Tillo\Kassa'
$base = 'http://127.0.0.1:4780'

function Install([string]$what) {
  $p = Start-Process -FilePath $Setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$env:RUNNER_TEMP\kassa-$what.log" -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "$what — установщик вернул $($p.ExitCode)" }
}
function Status { try { Invoke-RestMethod "$base/api/status" -TimeoutSec 3 } catch { $null } }
function Until([scriptblock]$cond, [string]$what, [int]$seconds = 60) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while (-not (& $cond)) {
    if ((Get-Date) -gt $deadline) {
      Write-Host (Get-Content (Join-Path $data 'kassa.log') -Tail 20 -ErrorAction SilentlyContinue | Out-String)
      throw "Не дождались: $what"
    }
    Start-Sleep -Milliseconds 500
  }
  Write-Host "✓ $what"
}

Install 'install'
foreach ($f in 'TilloKassa.exe', 'kassa-service.ps1') {
  if (-not (Test-Path (Join-Path $app $f))) { throw "Нет файла $f" }
}
$task = Get-ScheduledTask -TaskName 'Tillo Kassa'
if ($task.Principal.UserId -notmatch 'SYSTEM') { throw "Касса запускается не от имени системы: $($task.Principal.UserId)" }
if ($task.Settings.ExecutionTimeLimit -ne 'PT0S') { throw "У автозапуска ограничено время работы: $($task.Settings.ExecutionTimeLimit)" }
if (-not ($task.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskBootTrigger' })) { throw 'Автозапуск не при включении компьютера' }
if (-not (Get-NetFirewallRule -DisplayName 'Tillo Kassa' -ErrorAction SilentlyContinue)) { throw 'Нет правила брандмауэра' }
if ((Get-Service w32time).StartType -ne 'Automatic') { throw 'Синхронизация времени Windows не включена' }
if (-not ((Test-Path (Join-Path $env:PUBLIC 'Desktop\Касса Tillo.url')) -or (Test-Path (Join-Path $env:PUBLIC 'Desktop\Касса Tillo.lnk')))) { throw 'Нет ярлыка на рабочем столе' }
if ((Test-Path (Join-Path $app 'node')) -or (Test-Path (Join-Path $app 'app'))) { throw 'Остались файлы прежней установки (node, app)' }
if ($WithApp) {
  # Окно программы рядом со службой; ярлык «Касса Tillo» — на него, экран в Edge — запасной ярлык в меню «Пуск»
  $window = Join-Path $app 'TilloKassaApp.exe'
  if (-not (Test-Path $window)) { throw 'Нет окна программы TilloKassaApp.exe' }
  # Куда ведёт ярлык — по самому файлу .lnk (путь в нём записан и обычными буквами, и в UTF-16): WScript.Shell
  # на машине сборки отдаёт пустой TargetPath для ярлыка с русским именем
  $bytes = [IO.File]::ReadAllBytes((Join-Path $env:PUBLIC 'Desktop\Касса Tillo.lnk'))
  $target = [Text.Encoding]::Unicode.GetString($bytes) + [Text.Encoding]::Default.GetString($bytes)
  if ($target -notmatch 'TilloKassaApp\.exe' -or $target -match 'msedge\.exe') {
    # Что поставилось и что нашлось: ярлыки рабочего стола и «Пуска», Edge и WebView2
    Get-ChildItem (Join-Path $env:PUBLIC 'Desktop'), (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs') -Filter 'Касса*' -ErrorAction SilentlyContinue | Format-Table FullName | Out-Host
    foreach ($d in "${env:ProgramFiles(x86)}\Microsoft\EdgeWebView\Application", "$env:ProgramFiles\Microsoft\EdgeWebView\Application", "${env:ProgramFiles(x86)}\Microsoft\Edge\Application") { Write-Host "$d — $(Test-Path $d)" }
    throw 'Ярлык «Касса Tillo» на рабочем столе ведёт не в окно программы TilloKassaApp.exe'
  }
  $spare = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\Касса Tillo (в браузере).lnk'
  if (-not (Test-Path $spare)) { throw 'Нет запасного ярлыка «Касса Tillo (в браузере)»' }
  Write-Host '✓ окно программы и ярлыки: «Касса Tillo» — окно, «(в браузере)» — запасной'
}
Until { Status } 'касса отвечает после установки'
if ((Invoke-WebRequest "$base/" -UseBasicParsing).Content -notmatch 'id="root"') { throw 'Экран кассы не открывается' }
if (-not (Test-Path (Join-Path $data 'hall.db'))) { throw "База не в $data" }
if (-not (Get-ChildItem (Join-Path $data 'backups') -Filter '*.db' -ErrorAction SilentlyContinue)) { throw 'Нет копии базы за сегодня' }
if (-not (Select-String -Path (Join-Path $data 'kassa.log') -Pattern 'Касса' -Quiet)) { throw 'Журнал кассы пуст' }

# Показ (ярлык «Касса Tillo — показ»): живой зал рядом с настоящей кассой — свой порт, настоящая касса остаётся ненастроенной
if (-not (Test-Path (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\Касса Tillo — показ.lnk'))) { throw 'Нет ярлыка «Касса Tillo — показ»' }
$env:HALL_NO_OPEN = '1'
$show = Start-Process -FilePath $exe -ArgumentList '--demo' -PassThru -WindowStyle Minimized
function ShowStatus { try { Invoke-RestMethod 'http://127.0.0.1:4790/api/status' -TimeoutSec 3 } catch { $null } }
Until { $s = ShowStatus; $s -and $s.demo } 'показ запустился рядом с кассой' 60
$login = Invoke-RestMethod -Method Post 'http://127.0.0.1:4790/api/login' -Body '{"login":"admin","password":"admin-123"}' -ContentType 'application/json'
$hall = Invoke-RestMethod 'http://127.0.0.1:4790/api/hall' -Headers @{ Authorization = "Bearer $($login.token)" }
if ($hall.pcs.Count -ne 40 -or -not $hall.shift) { throw "В показе не полный зал: компьютеров $($hall.pcs.Count)" }
if (-not (Status).setup) { throw 'Показ задел настоящую кассу' }
Stop-Process -Id $show.Id -Force
Write-Host '✓ показ: 40 компьютеров, смена открыта, настоящая касса не тронута'

# Первая настройка — только с самого компьютера кассы
$body = [Text.Encoding]::UTF8.GetBytes((@{ clubName = 'CI Kassa'; login = 'admin'; name = 'Admin'; password = 'admin-123' } | ConvertTo-Json -Compress))
Invoke-RestMethod -Method Post "$base/api/setup" -Body $body -ContentType 'application/json; charset=utf-8' | Out-Null

# Обновление поверх: касса останавливается, файлы меняются, касса снова работает с той же базой
Install 'upgrade'
if ($WithApp) {
  # Окно запускается из установленной папки и не падает сразу (вход и экраны проверяет smoke.mjs в hall-app.yml)
  $win = Start-Process -FilePath (Join-Path $app 'TilloKassaApp.exe') -PassThru
  Start-Sleep -Seconds 6
  if ($win.HasExited) { throw "Окно программы закрылось сразу (код $($win.ExitCode))" }
  Stop-Process -Id $win.Id -Force
  Write-Host '✓ окно программы запускается после обновления'
}
Until { $s = Status; $s -and $s.club -eq 'CI Kassa' -and -not $s.setup } 'после обновления касса работает с прежней базой'

# Касса упала — сторож поднимает её снова (сам сторож — процесс с --watch)
$child = Get-CimInstance Win32_Process -Filter "Name = 'TilloKassa.exe'" | Where-Object { $_.ExecutablePath -ieq $exe -and $_.CommandLine -notmatch '--watch' }
if (-not $child) { throw 'Не нашли процесс кассы' }
$child | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }
Start-Sleep -Seconds 1
Until { Status } 'сторож поднял кассу после сбоя' 30

# Удаление: автозапуск и брандмауэр убраны, касса остановлена, база и копии на месте
$uninstaller = Join-Path $app 'unins000.exe'
$p = Start-Process -FilePath $uninstaller -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru
if ($p.ExitCode -ne 0) { throw "Удаление вернуло $($p.ExitCode)" }
Until { -not (Status) } 'касса остановлена' 30
if (Get-ScheduledTask -TaskName 'Tillo Kassa' -ErrorAction SilentlyContinue) { throw 'Автозапуск остался' }
if (Get-NetFirewallRule -DisplayName 'Tillo Kassa' -ErrorAction SilentlyContinue) { throw 'Правило брандмауэра осталось' }
Until { -not (Test-Path $exe) } 'файлы программы удалены' 30
if ((Test-Path (Join-Path $env:PUBLIC 'Desktop\Касса Tillo.url')) -or (Test-Path (Join-Path $env:PUBLIC 'Desktop\Касса Tillo.lnk'))) { throw 'Ярлык остался' }
if ($WithApp -and (Test-Path (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs\Касса Tillo (в браузере).lnk'))) { throw 'Запасной ярлык остался' }
if (-not (Test-Path (Join-Path $data 'hall.db'))) { throw 'Удаление стёрло базу кассы — она должна остаться' }
Write-Output 'Установщик кассы: установка, автозапуск от системы, брандмауэр, часы, обновление с базой, сторож, удаление — в порядке'
