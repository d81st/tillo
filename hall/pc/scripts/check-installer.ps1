# Проверка установщиков на Windows (сборка GitHub Actions; ПК — временный, его не жалко).
# Запуск из папки hall от имени администратора стандартным PowerShell Windows 5.1 — тем, что откроет клуб.
$ErrorActionPreference = 'Stop'
# Скрипты открывает стандартный PowerShell Windows: без отметки UTF-8 русские «Г» и «Д» он читает как кавычки
# Разбор ниже читает файл как UTF-8 и сам этого не заметит, поэтому отметку проверяем отдельно
foreach ($f in Get-ChildItem scripts/*.ps1, pc/scripts/*.ps1) {
  $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
  $bom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
  if (-not $bom -and ($bytes | Where-Object { $_ -ge 0x80 } | Select-Object -First 1)) { throw "$($f.Name): русский текст без отметки UTF-8 — PowerShell 5.1 прочитает его неверно" }
  $errs = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$null, [ref]$errs)
  if ($errs) { throw "$($f.Name): $($errs[0].Message)" }
}
$data = Join-Path $env:ProgramData 'Tillo'
$policy = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Policies\System'
$run = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'
# Чужие значения в разделах реестра установщик трогать не должен
$probe = 'TilloCheckForeign'
Set-ItemProperty -Path $run -Name $probe -Value 'foreign.exe'
$policyBefore = (Get-Item $policy).Property.Count
& ./pc/scripts/install-kiosk.ps1
if ((Get-ItemProperty $run).$probe -ne 'foreign.exe') { throw 'Установщик стёр чужой автозапуск' }
if ((Get-Item $policy).Property.Count -lt $policyBefore) { throw 'Установщик стёр чужие системные политики' }
if (Get-Process -Name TilloPc -ErrorAction SilentlyContinue) { throw 'Установщик не должен запускать программу от администратора' }
if ((Get-ItemProperty $policy).DisableTaskMgr -ne 1) { throw 'Диспетчер задач не выключен' }
if (-not ((Get-ItemProperty $run).TilloPc -like '*--kiosk --watch')) { throw 'Нет автозапуска' }
$users = (Get-Acl $data).Access | Where-Object {
  $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -eq 'S-1-5-32-545' -and
  ($_.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::Modify) -eq [System.Security.AccessControl.FileSystemRights]::Modify
}
if (-not $users) { throw "Папка $data не открыта на запись пользователям" }
Set-Content (Join-Path $data 'pc.json') '{}'
& ./pc/scripts/install-kiosk.ps1 -ResetPairing
if (Test-Path (Join-Path $data 'pc.json')) { throw '-ResetPairing не забыл подключение' }
& ./pc/scripts/install-kiosk.ps1 -Uninstall
if ((Get-ItemProperty $policy).DisableTaskMgr) { throw 'Запреты не сняты' }
if ((Get-ItemProperty $run).TilloPc) { throw 'Автозапуск не снят' }
if ((Get-ItemProperty $run).$probe -ne 'foreign.exe') { throw 'Снятие стёрло чужой автозапуск' }
Remove-ItemProperty -Path $run -Name $probe
Write-Output 'Установщик: запреты, автозапуск, папка для гостя, сброс подключения и снятие — в порядке'
