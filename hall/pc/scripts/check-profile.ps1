# Проверка «профиля Tillo» на настоящей Windows: готовность, установка, проверка, откат к прежнему состоянию.
# Профиль меняет реестр (политики) и план электропитания; откат должен вернуть ровно прежнее: значение, которое было, — на месте,
# которого не было, — удалено, прежний план питания — снова активный. Запуск от имени администратора (на ранере GitHub — так).
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
$Exe = (Resolve-Path $Exe).Path
$out = Join-Path (Split-Path $PSScriptRoot -Parent) 'profile'
Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $out | Out-Null

function Tillo([string[]]$a, [string]$name) {
  $report = Join-Path $out "$name.txt"
  $p = Start-Process $Exe -ArgumentList ($a + @('--data', $out, '--out', $report)) -Wait -PassThru
  Write-Host "--- $name (код $($p.ExitCode))"
  if (Test-Path $report) { Get-Content $report -Encoding UTF8 | ForEach-Object { Write-Host $_ } }
  return $p.ExitCode
}
function Fail($m) { Write-Host "✗ $m"; exit 1 }

# 1. Готовность компьютера (на ранере GitHub это Windows Server: часть пунктов будет красной — это не ошибка проверки)
$null = Tillo @('--readiness') 'readiness'

# 2. Заранее ставим «оригиналы»: одно значение — другое, другого значения нет вовсе
$wu = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate'
New-Item -Path $wu -Force | Out-Null
Set-ItemProperty -Path $wu -Name ActiveHoursStart -Value 8 -Type DWord
Remove-ItemProperty -Path $wu -Name ActiveHoursEnd -ErrorAction SilentlyContinue
# План питания «Сбалансированная» (на ранере по умолчанию уже «Высокая производительность», и откат нечем было бы проверить)
powercfg /setactive 381b4222-f694-41f0-9685-ff5bb260df2e | Out-Null
$planBefore = (powercfg /getactivescheme) -join ' '
if (-not $planBefore.ToLower().Contains('381b4222')) { Fail "не удалось включить исходный план питания: $planBefore" }
Write-Host "План питания до: $planBefore"

# 3. До установки профиль не стоит
if ((Tillo @('--profile', 'check') 'check-before') -ne 1) { Fail 'до установки проверка должна показывать расхождения (код 1)' }

# 4. Установка и проверка
if ((Tillo @('--profile', 'apply') 'apply') -ne 0) { Fail 'после установки все пункты должны быть как нужно' }
if ((Tillo @('--profile', 'check') 'check-after') -ne 0) { Fail 'проверка после установки должна проходить' }
if ((Get-ItemProperty -Path $wu).ActiveHoursStart -ne 10) { Fail 'ActiveHoursStart должен стать 10' }
if (-not ((powercfg /getactivescheme) -join ' ').ToLower().Contains('8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c')) { Fail 'план питания должен стать «Высокая производительность»' }
Write-Host '✓ профиль установлен и проверка проходит'

# 5. Повторная установка не теряет оригиналы
if ((Tillo @('--profile', 'apply') 'apply-again') -ne 0) { Fail 'повторная установка должна проходить' }

# 6. Откат
$null = Tillo @('--profile', 'revert') 'revert'
$now = Get-ItemProperty -Path $wu
if ($now.ActiveHoursStart -ne 8) { Fail "после отката ActiveHoursStart = $($now.ActiveHoursStart), ждали 8" }
if ($null -ne $now.PSObject.Properties['ActiveHoursEnd']) { Fail 'после отката ActiveHoursEnd должен быть удалён' }
$planAfter = (powercfg /getactivescheme) -join ' '
if ($planAfter -ne $planBefore) { Fail "после отката план питания: $planAfter, ждали: $planBefore" }
Write-Host '✓ откат вернул прежнее: значение 8 на месте, лишнее удалено, план питания прежний'
if ((Tillo @('--profile', 'check') 'check-reverted') -ne 1) { Fail 'после отката проверка должна снова показывать расхождения' }
Write-Host '✓ профиль Windows: установка, проверка, откат — прошли'
