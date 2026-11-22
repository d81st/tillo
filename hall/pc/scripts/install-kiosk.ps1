# Установка рабочего режима на игровой ПК. Запускать от имени администратора:
# политики пишутся на весь компьютер, а не на одного пользователя. Выход по ПИН их не снимает —
# иначе гость со второй учётной записи Windows открывает диспетчер задач.
# Снять запреты: этот же скрипт с -Uninstall.
# Ctrl+Alt+Del Windows не отдаёт программе. После установки на этом экране нечего нажать, кроме отмены.
#
# Программу скрипт НЕ запускает. Ключ компьютера закрыт сейфом Windows той учётной записи, под которой ПК
# подключили к кассе: подключи его здесь, от администратора, — у гостя ключ не откроется и связь слетит.
# Поэтому после скрипта — перезагрузка, вход учётной записью гостя, программа открывается сама, код вводится там.
# Папку настроек скрипт создаёт заранее и открывает на запись всем пользователям этого компьютера:
# иначе папка, созданная администратором, для гостя только на чтение.
#
#   -ResetPairing  забыть прежнее подключение (например, ПК подключили от администратора старым скриптом):
#                  в кассе потом — «Новый код» для этого компьютера

param([switch]$Uninstall, [switch]$ResetPairing)

$ErrorActionPreference = 'Stop'
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Write-Error 'Запустите от имени администратора: запрет диспетчера задач ставится на весь компьютер' }

$policy = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Policies\System'
$run = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'
$names = @('DisableTaskMgr', 'DisableLockWorkstation', 'DisableChangePassword', 'HideFastUserSwitching', 'NoLogoff')
$data = Join-Path $env:ProgramData 'Tillo'

if ($Uninstall) {
  foreach ($name in $names) { Remove-ItemProperty -Path $policy -Name $name -ErrorAction SilentlyContinue }
  Remove-ItemProperty -Path $run -Name 'TilloPc' -ErrorAction SilentlyContinue
  # Программа сама пишет автозапуск текущему пользователю. У других учётных записей он останется.
  Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'TilloPc' -ErrorAction SilentlyContinue
  Write-Output 'Запреты на весь компьютер сняты. Автозапуск снят у этой учётной записи и у всех входов.'
  Write-Output "Настройки и журнал программы остались в $data — подключение к кассе не потеряно."
  return
}

$exe = Join-Path $PSScriptRoot '..\out\TilloPc.exe'
if (-not (Test-Path $exe)) {
  Write-Error "Сначала соберите: dotnet publish src/TilloPc.App -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -o out"
}
$exe = (Resolve-Path $exe).Path

# Программа уже открыта (например, от прежнего запуска скрипта от администратора) — закрываем: подключать её здесь нельзя
Get-Process -Name 'TilloPc' -ErrorAction SilentlyContinue | Stop-Process -Force

# Папка настроек: гость пишет в неё сам. Группа «Пользователи» — по номеру S-1-5-32-545: в русской Windows
# она называется «Пользователи», в английской — Users. Права наследуются и на уже лежащие там файлы
New-Item -ItemType Directory -Path $data -Force | Out-Null
& icacls.exe $data /grant '*S-1-5-32-545:(OI)(CI)M' /T /Q | Out-Null
if ($LASTEXITCODE -ne 0) { Write-Error "Не удалось открыть папку $data на запись пользователям (icacls: $LASTEXITCODE)" }

if ($ResetPairing) {
  Remove-Item -Path (Join-Path $data 'pc.json') -Force -ErrorAction SilentlyContinue
  Write-Output 'Прежнее подключение забыто. В кассе для этого компьютера — «Новый код».'
}

# Только создать, если раздела нет: New-Item -Force пересоздал бы его и стёр чужие значения
# (в System — настройки контроля учётных записей, в Run — автозапуск антивируса и драйверов)
if (-not (Test-Path $policy)) { New-Item -Path $policy | Out-Null }
foreach ($name in $names) { Set-ItemProperty -Path $policy -Name $name -Type DWord -Value 1 }
if (-not (Test-Path $run)) { New-Item -Path $run | Out-Null }
Set-ItemProperty -Path $run -Name 'TilloPc' -Value "`"$exe`" --kiosk --watch"

Write-Output 'Запреты на весь компьютер и автозапуск записаны.'
Write-Output 'Дальше: перезагрузите компьютер и войдите учётной записью гостя — программа откроется сама.'
Write-Output 'Код из кассы вводите уже там. Здесь, от администратора, компьютер не подключайте.'
Write-Output 'Автозапуск — для всех учётных записей этого компьютера; администратор выходит из программы по Ctrl+Alt+Shift+Q и ПИН.'
