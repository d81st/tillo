# Проверка установщика на Windows (сборка GitHub Actions; машина временная, её не жалко).
# Установщик — сам TilloPc.exe: --install, --reset-pairing, --uninstall (то же делают кнопки окна установки).
# Запуск из папки hall от имени администратора стандартным PowerShell Windows 5.1 — тем, что есть у клуба.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
$Exe = (Resolve-Path $Exe).Path

# Скрипты открывает стандартный PowerShell Windows: без отметки UTF-8 русские «Г» и «Д» он читает как кавычки.
# Разбор ниже читает файл как UTF-8 и сам этого не заметит, поэтому отметку проверяем отдельно
foreach ($f in Get-ChildItem scripts/*.ps1, pc/scripts/*.ps1, win/*.ps1) {
  $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
  $bom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
  if (-not $bom -and ($bytes | Where-Object { $_ -ge 0x80 } | Select-Object -First 1)) { throw "$($f.Name): русский текст без отметки UTF-8 — PowerShell 5.1 прочитает его неверно" }
  $errs = $null
  [void][System.Management.Automation.Language.Parser]::ParseFile($f.FullName, [ref]$null, [ref]$errs)
  if ($errs) { throw "$($f.Name): $($errs[0].Message)" }
}

$data = Join-Path $env:ProgramData 'Tillo'
$installed = Join-Path $env:ProgramFiles 'Tillo\TilloPc.exe'
$policy = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Policies\System'
$run = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Run'
$entry = 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\TilloPc'
function Tillo([string]$exe, [string]$arg) {
  $p = Start-Process -FilePath $exe -ArgumentList $arg -Wait -PassThru
  if ($p.ExitCode -ne 0) { throw "TilloPc.exe $arg — код $($p.ExitCode); журнал: $(Get-Content (Join-Path $data 'install.log') -Tail 3 -ErrorAction SilentlyContinue)" }
}
function UsersCanWrite([string]$path) {
  [bool]((Get-Acl $path).Access | Where-Object {
    $_.IdentityReference.Translate([System.Security.Principal.SecurityIdentifier]).Value -eq 'S-1-5-32-545' -and
    ($_.FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::Modify) -eq [System.Security.AccessControl.FileSystemRights]::Modify
  })
}

# Чужие значения в разделах реестра установщик трогать не должен
$probe = 'TilloCheckForeign'
Set-ItemProperty -Path $run -Name $probe -Value 'foreign.exe'
$policyBefore = (Get-Item $policy).Property.Count
# Ловушка прежних версий: папку настроек создал администратор — гостю она была только на чтение
New-Item -ItemType Directory -Force $data | Out-Null
Set-Content (Join-Path $data 'pc.json') '{}'

Tillo $Exe '--install'
if (-not (Test-Path $installed)) { throw "Программа не скопирована в $installed" }
if (Get-Process -Name TilloPc -ErrorAction SilentlyContinue) { throw 'Установщик не должен запускать программу от администратора' }
if ((Get-ItemProperty $policy).DisableTaskMgr -ne 1) { throw 'Диспетчер задач не выключен' }
if ((Get-ItemProperty $run).TilloPc -ne "`"$installed`" --kiosk --watch") { throw "Автозапуск не тот: $((Get-ItemProperty $run).TilloPc)" }
if ((Get-ItemProperty $entry).UninstallString -ne "`"$installed`" --uninstall") { throw 'Нет записи в «Программах» Windows' }
if ((Get-ItemProperty $run).$probe -ne 'foreign.exe') { throw 'Установщик стёр чужой автозапуск' }
if ((Get-Item $policy).Property.Count -lt $policyBefore) { throw 'Установщик стёр чужие системные политики' }
if (-not (UsersCanWrite $data)) { throw "Папка $data не открыта на запись пользователям" }
if (-not (UsersCanWrite (Join-Path $data 'pc.json'))) { throw 'Файл настроек, созданный администратором, гостю не на запись' }

# Обновление поверх установленной (в том числе пока она работает у гостя — работающий exe переименовывается)
$running = Start-Process -FilePath $installed -ArgumentList '--training', '--data', (Join-Path $env:RUNNER_TEMP 'tillo-update') -PassThru
Start-Sleep -Seconds 3
Tillo $Exe '--install'
# Второе обновление до перезагрузки: прошлая версия всё ещё работает под другим именем
Tillo $Exe '--install'
if ($running.HasExited) { throw 'Обновление закрыло работающую программу' }
Stop-Process -Id $running.Id -Force; $running.WaitForExit(5000) | Out-Null

Tillo $installed '--reset-pairing'
if (Test-Path (Join-Path $data 'pc.json')) { throw '--reset-pairing не забыл подключение' }

# Удаление — как из «Программ» Windows: запускается установленная копия, её папка удаляется после выхода
Set-Content (Join-Path $data 'pc.json') '{}'
Tillo $installed '--uninstall'
$deadline = (Get-Date).AddSeconds(40)
while ((Test-Path (Split-Path $installed)) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 1 }
if (Test-Path (Split-Path $installed)) { throw 'Папка программы не удалилась' }
if ((Get-ItemProperty $policy).DisableTaskMgr) { throw 'Запреты не сняты' }
if ((Get-ItemProperty $run).TilloPc) { throw 'Автозапуск не снят' }
if (Test-Path $entry) { throw 'Запись в «Программах» Windows осталась' }
if ((Get-ItemProperty $run).$probe -ne 'foreign.exe') { throw 'Удаление стёрло чужой автозапуск' }
if (-not (Test-Path (Join-Path $data 'pc.json'))) { throw 'Удаление стёрло подключение к кассе — оно должно остаться' }
Remove-ItemProperty -Path $run -Name $probe
Write-Output 'Установщик TilloPc.exe: установка, права папки, обновление на ходу, сброс подключения, удаление — в порядке'
