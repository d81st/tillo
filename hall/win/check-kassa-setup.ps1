# Проверка установщика кассы на Windows (сборка GitHub Actions; машина временная). Стандартный PowerShell 5.1.
# Тихая установка → касса отвечает и держит базу в C:\ProgramData\Tillo\Kassa → обновление поверх (база цела) →
# касса упала — сторож поднимает → удаление (автозапуск и брандмауэр убраны, база осталась).
param([Parameter(Mandatory)][string]$Setup)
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
Until { Status } 'касса отвечает после установки'
if ((Invoke-WebRequest "$base/" -UseBasicParsing).Content -notmatch 'id="root"') { throw 'Экран кассы не открывается' }
if (-not (Test-Path (Join-Path $data 'hall.db'))) { throw "База не в $data" }
if (-not (Get-ChildItem (Join-Path $data 'backups') -Filter '*.db' -ErrorAction SilentlyContinue)) { throw 'Нет копии базы за сегодня' }
if (-not (Select-String -Path (Join-Path $data 'kassa.log') -Pattern 'Касса' -Quiet)) { throw 'Журнал кассы пуст' }

# Первая настройка — только с самого компьютера кассы
$body = [Text.Encoding]::UTF8.GetBytes((@{ clubName = 'CI Kassa'; login = 'admin'; name = 'Admin'; password = 'admin-123' } | ConvertTo-Json -Compress))
Invoke-RestMethod -Method Post "$base/api/setup" -Body $body -ContentType 'application/json; charset=utf-8' | Out-Null

# Обновление поверх: касса останавливается, файлы меняются, касса снова работает с той же базой
Install 'upgrade'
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
if (-not (Test-Path (Join-Path $data 'hall.db'))) { throw 'Удаление стёрло базу кассы — она должна остаться' }
Write-Output 'Установщик кассы: установка, автозапуск от системы, брандмауэр, часы, обновление с базой, сторож, удаление — в порядке'
