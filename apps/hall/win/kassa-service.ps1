# Касса Tillo на компьютере администратора: автозапуск, брандмауэр, часы. Запускает установщик
# (Tillo-Kassa-Setup.exe) от имени администратора; вручную его запускать не нужно.
#   -Install   касса запускается планировщиком Windows при включении компьютера — от имени системы, без окна,
#              ещё до входа в Windows; правило брандмауэра для сети клуба; синхронизация времени Windows
#   -Stop      остановить кассу (перед обновлением: файлы программы освобождаются)
#   -Uninstall остановить и убрать автозапуск и правило брандмауэра. База и копии остаются в -DataDir
param(
  [switch]$Install, [switch]$Stop, [switch]$Uninstall,
  # Папка данных: $HOME в PowerShell занято, поэтому -DataDir
  [string]$DataDir = (Join-Path $env:ProgramData 'Tillo\Kassa'),
  [string]$BackupDir = '',
  # Папка программы: установщик зовёт сценарий и из временной папки
  [string]$App = $PSScriptRoot,
  [switch]$PrivateNetwork
)
$ErrorActionPreference = 'Stop'
$exe = Join-Path $app 'TilloKassa.exe'
# Прежняя установка (до TilloKassa.exe): касса запускалась своим node.exe — при обновлении её тоже останавливаем и файлы убираем
$oldNode = Join-Path $app 'node\node.exe'
$task = 'Tillo Kassa'
$rule = 'Tillo Kassa'
$log = Join-Path $DataDir 'install.log'
# Касса на Rust работает службой Windows: вернулись с неё на эту — служба не нужна
$service = 'TilloKassa'

function Note([string]$text) {
  New-Item -ItemType Directory -Force $DataDir | Out-Null
  Add-Content -Path $log -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $text" -Encoding UTF8
}

function StopKassa {
  Stop-Service -Name $service -Force -ErrorAction SilentlyContinue
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  # Сторож и сама касса — процессы TilloKassa.exe из папки программы (или старый node.exe оттуда же); чужие процессы не трогаем
  for ($i = 0; $i -lt 3; $i++) {
    Get-CimInstance Win32_Process -Filter "Name = 'TilloKassa.exe' OR Name = 'node.exe'" |
      Where-Object { $_.ExecutablePath -and (($_.ExecutablePath -ieq $exe) -or ($_.ExecutablePath -ieq $oldNode)) } |
      ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }
    Start-Sleep -Milliseconds 500
  }
}

if ($Stop -or $Uninstall) {
  StopKassa
  Note 'Касса остановлена'
}

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
  Remove-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue
  Note 'Автозапуск и правило брандмауэра убраны; база и копии остались'
  return
}

if ($Install) {
  New-Item -ItemType Directory -Force $DataDir | Out-Null
  # Куда класть копии базы — выбрано при установке (лучше второй диск); касса читает kassa.json
  $cfg = @{}
  if ($BackupDir.Trim()) { $cfg.backupDir = $BackupDir.Trim(); New-Item -ItemType Directory -Force $cfg.backupDir | Out-Null }
  [IO.File]::WriteAllText((Join-Path $DataDir 'kassa.json'), ($cfg | ConvertTo-Json -Compress), (New-Object Text.UTF8Encoding $false))

  # Автозапуск: при включении компьютера, от имени системы (без окна и без входа в Windows).
  # Без ограничения времени работы (по умолчанию Windows останавливает задачу через 3 дня) и с перезапуском при сбое
  StopKassa
  & sc.exe delete $service | Out-Null
  # Прежние файлы (node\, app\, ui\) больше не нужны: касса и экран — внутри TilloKassa.exe
  foreach ($old in 'node', 'app', 'ui') { Remove-Item -Recurse -Force (Join-Path $app $old) -ErrorAction SilentlyContinue }
  $args_ = "--watch --home `"$DataDir`""
  $action = New-ScheduledTaskAction -Execute $exe -Argument $args_ -WorkingDirectory $app
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
    -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -MultipleInstances IgnoreNew
  Register-ScheduledTask -TaskName $task -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null

  # Брандмауэр: компьютеры зала подключаются к кассе (порт 4780) и ищут её в сети (UDP 4791)
  Remove-NetFirewallRule -DisplayName $rule -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName $rule -Description 'Касса Tillo: компьютеры зала и экран кассы в сети клуба' `
    -Direction Inbound -Program $exe -Action Allow -Profile Private, Domain | Out-Null
  if ($PrivateNetwork) {
    # Сеть клуба «Общедоступная» — правило выше в ней не действует, компьютеры зала кассу не увидят
    try {
      Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Public' } |
        ForEach-Object { Set-NetConnectionProfile -InterfaceIndex $_.InterfaceIndex -NetworkCategory Private; Note "Сеть «$($_.Name)» стала частной" }
    } catch { Note "Сеть не удалось сделать частной: $($_.Exception.Message)" }
  }

  # Часы: время сессий считается по ним, сайт не принимает сессии «из будущего»
  try {
    Set-Service -Name w32time -StartupType Automatic
    Start-Service -Name w32time -ErrorAction SilentlyContinue
    & w32tm.exe /resync /nowait | Out-Null
  } catch { Note "Синхронизация времени: $($_.Exception.Message)" }

  Start-ScheduledTask -TaskName $task
  Note "Касса установлена: $app, данные: $DataDir$(if ($cfg.backupDir) { ", копии: $($cfg.backupDir)" })"
}
