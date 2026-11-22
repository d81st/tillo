# Установка рабочего режима на игровой ПК. Запускать от имени администратора:
# политики пишутся на весь компьютер, а не на одного пользователя. Выход по ПИН их не снимает —
# иначе гость со второй учётной записи Windows открывает диспетчер задач.
# Снять запреты: этот же скрипт с -Uninstall.
# Ctrl+Alt+Del Windows не отдаёт программе. После установки на этом экране нечего нажать, кроме отмены.

param([switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Error 'Запустите от имени администратора: запрет диспетчера задач ставится на весь компьютер' }

$policy = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Policies\System'
$run = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'
$names = @('DisableTaskMgr', 'DisableLockWorkstation', 'DisableChangePassword', 'HideFastUserSwitching', 'NoLogoff')

if ($Uninstall) {
  foreach ($name in $names) { Remove-ItemProperty -Path $policy -Name $name -ErrorAction SilentlyContinue }
  Remove-ItemProperty -Path $run -Name 'TilloPc' -ErrorAction SilentlyContinue
  # Программа сама пишет автозапуск текущему пользователю. У других учётных записей он останется.
  Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'TilloPc' -ErrorAction SilentlyContinue
  Write-Output 'Запреты на весь компьютер сняты. Автозапуск снят у этой учётной записи и у всех входов.'
  return
}

$exe = Join-Path $PSScriptRoot '..\out\TilloPc.exe'
if (-not (Test-Path $exe)) {
  Write-Error "Сначала соберите: dotnet publish src/TilloPc.App -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -o out"
}
$exe = (Resolve-Path $exe).Path
New-Item -Path $policy -Force | Out-Null
foreach ($name in $names) { Set-ItemProperty -Path $policy -Name $name -Type DWord -Value 1 }
New-Item -Path $run -Force | Out-Null
Set-ItemProperty -Path $run -Name 'TilloPc' -Value "`"$exe`" --kiosk --watch"
Write-Output 'Запреты на весь компьютер и автозапуск записаны. Первый запуск — сейчас.'
Start-Process -FilePath $exe -ArgumentList '--kiosk','--watch'
