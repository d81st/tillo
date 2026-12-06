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

# Шаблон новых пользователей (C:\Users\Default\NTUSER.DAT): подгрузить, прочитать или записать значение, выгрузить
function DefaultHive([string]$name, [string]$value, [string]$set) {
  reg load HKU\CheckDefault "$env:SystemDrive\Users\Default\NTUSER.DAT" | Out-Null
  try {
    $k = 'Registry::HKEY_USERS\CheckDefault\Control Panel\Mouse'
    if ($PSBoundParameters.ContainsKey('set')) {
      if ($set -eq '<delete>') { Remove-ItemProperty -Path $k -Name $name -ErrorAction SilentlyContinue }
      else { New-Item -Path $k -Force | Out-Null; Set-ItemProperty -Path $k -Name $name -Value $set -Type String }
      return $null
    }
    return (Get-ItemProperty -Path $k -ErrorAction SilentlyContinue).$name
  } finally {
    [GC]::Collect(); [GC]::WaitForPendingFinalizers()
    for ($i = 0; $i -lt 5; $i++) { reg unload HKU\CheckDefault 2>$null | Out-Null; if ($LASTEXITCODE -eq 0) { break }; Start-Sleep -Milliseconds 500 }
  }
}
function TaskState([string]$path, [string]$name) { $t = Get-ScheduledTask -TaskPath $path -TaskName $name -ErrorAction SilentlyContinue; if ($t) { [string]$t.State } else { 'Missing' } }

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
# Настройка пользователя: в шаблоне новых пользователей «ускорение мыши» включено (1), значения порога — нет вовсе
DefaultHive 'MouseSpeed' $null '1' | Out-Null
DefaultHive 'MouseThreshold1' $null '<delete>' | Out-Null
# Фоновая задача планировщика, которую профиль должен выключить и вернуть: включаем её сами (на ранере она может быть уже выключена)
$taskPath = '\Microsoft\Windows\Application Experience\'
$taskName = 'Microsoft Compatibility Appraiser'
$taskExisted = (TaskState $taskPath $taskName) -ne 'Missing'
if ($taskExisted) { Enable-ScheduledTask -TaskPath $taskPath -TaskName $taskName | Out-Null }
# Обновления: прежнее значение «ставить само каждую ночь»
$au = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU'
New-Item -Path $au -Force | Out-Null
Set-ItemProperty -Path $au -Name AUOptions -Value 4 -Type DWord

# 3. До установки профиль не стоит
if ((Tillo @('--profile', 'check') 'check-before') -ne 1) { Fail 'до установки проверка должна показывать расхождения (код 1)' }

# 4. Установка и проверка
if ((Tillo @('--profile', 'apply') 'apply') -ne 0) { Fail 'после установки все пункты должны быть как нужно' }
if ((Tillo @('--profile', 'check') 'check-after') -ne 0) { Fail 'проверка после установки должна проходить' }
if ((Get-ItemProperty -Path $wu).ActiveHoursStart -ne 10) { Fail 'ActiveHoursStart должен стать 10' }
if (-not ((powercfg /getactivescheme) -join ' ').ToLower().Contains('8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c')) { Fail 'план питания должен стать «Высокая производительность»' }
Write-Host '✓ профиль установлен и проверка проходит'
# Новое в 1.1: настройки гостя в шаблоне пользователей, задача планировщика, обновления только в окне
if ((DefaultHive 'MouseSpeed') -ne '0') { Fail 'MouseSpeed в шаблоне новых пользователей должен стать 0' }
if ((DefaultHive 'MouseThreshold1') -ne '0') { Fail 'MouseThreshold1 в шаблоне новых пользователей должен стать 0' }
if ($taskExisted -and (TaskState $taskPath $taskName) -ne 'Disabled') { Fail "задача «$taskName» должна быть отключена: $(TaskState $taskPath $taskName)" }
if ((Get-ItemProperty -Path $au).AUOptions -ne 2) { Fail 'после профиля Windows не должен ставить обновления сам (AUOptions = 2)' }
Write-Host '✓ настройки гостя в шаблоне пользователей, задача планировщика отключена, обновления не ставятся сами'
if ((Tillo @('--updates', 'window') 'updates-window') -ne 0 -or (Get-ItemProperty -Path $au).AUOptions -ne 4) { Fail 'окно обновления должно открыться (AUOptions = 4)' }
$null = Tillo @('--updates', 'status') 'updates-status'
if ((Tillo @('--updates', 'hold') 'updates-hold') -ne 0 -or (Get-ItemProperty -Path $au).AUOptions -ne 2) { Fail 'окно обновления должно закрыться (AUOptions = 2)' }
Write-Host '✓ окно обновления открывается и закрывается'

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
if ((DefaultHive 'MouseSpeed') -ne '1') { Fail 'после отката MouseSpeed в шаблоне должен вернуться к 1' }
if ($null -ne (DefaultHive 'MouseThreshold1')) { Fail 'после отката MouseThreshold1 в шаблоне должен быть удалён' }
if ($taskExisted -and (TaskState $taskPath $taskName) -eq 'Disabled') { Fail "после отката задача «$taskName» должна снова быть включена" }
if ((Get-ItemProperty -Path $au).AUOptions -ne 4) { Fail 'после отката AUOptions должен вернуться к 4' }
Write-Host '✓ откат вернул и настройки гостя, и задачу планировщика, и политику обновлений'

# Необязательное: Защитник выключен вместо включённого (вариант B владельца) — ставится, проверяется, откатывается
$def = 'HKLM:\SOFTWARE\Policies\Microsoft\Windows Defender'
if ((Tillo @('--profile', 'apply', '--optional', 'sec.defender.off') 'apply-defender-off') -ne 0) { Fail 'установка с выключенным Защитником должна проходить' }
if ((Get-ItemProperty -Path $def).DisableAntiSpyware -ne 1) { Fail 'DisableAntiSpyware должен стать 1' }
if ((Tillo @('--profile', 'check', '--optional', 'sec.defender.off') 'check-defender-off') -ne 0) { Fail 'проверка с выключенным Защитником должна проходить' }
$null = Tillo @('--profile', 'revert') 'revert-defender-off'
if ($null -ne (Get-ItemProperty -Path $def -ErrorAction SilentlyContinue).DisableAntiSpyware) { Fail 'после отката политика DisableAntiSpyware должна быть удалена' }
Write-Host '✓ вариант «Защитник выключен»: установка, проверка и откат прошли'
Write-Host '✓ профиль Windows: установка, проверка, откат — прошли'
