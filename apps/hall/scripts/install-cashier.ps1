# Сторож кассы на компьютере администратора (запускать вошедшим пользователем Windows).
# При входе в Windows касса поднимается сама. Упала или закрылась — сторож поднимает её снова.
# Экран — ярлык «Касса Tillo» на рабочем столе: это страница http://localhost:4780, сервер живёт отдельно.
# Нужны Node.js и один раз выполненный в папке hall: npm install, npm run ui:install и npm run ui:build.

$ErrorActionPreference = 'Stop'
$hall = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Error 'Сначала поставьте Node.js 22' }
if (-not (Test-Path (Join-Path $hall 'node_modules'))) { Write-Error 'В папке кассы выполните: npm install' }

$node = (Get-Command node).Source
$arg = "--disable-warning=ExperimentalWarning --import tsx src/main.ts --watch"
$action = New-ScheduledTaskAction -Execute $node -Argument $arg -WorkingDirectory $hall
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName 'Tillo Hall' -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null

$desk = [Environment]::GetFolderPath('Desktop')
@"
[InternetShortcut]
URL=http://localhost:4780
"@ | Set-Content -Encoding ASCII (Join-Path $desk 'Касса Tillo.url')

Write-Output 'Автозапуск записан. Касса запускается сейчас, ярлык — на рабочем столе.'
Start-Process -FilePath $node -ArgumentList $arg -WorkingDirectory $hall
Start-Process 'http://localhost:4780'
