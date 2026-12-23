# Проверка установщика кассы на Rust на Windows (сборка GitHub Actions; машина временная). Стандартный PowerShell 5.1.
# Стоит нынешняя касса (Node.js) с настроенным клубом → поверх ставится касса на Rust: служба под своей учётной записью, база та же →
# упала — Windows поднимает → копия базы ставится с перезапуском → показ рядом → обновление → назад на Node.js → снова Rust → удаление.
param([Parameter(Mandatory)][string]$Node, [Parameter(Mandatory)][string]$Rust, [switch]$WithApp)
$ErrorActionPreference = 'Stop'
$Node = (Resolve-Path $Node).Path
$Rust = (Resolve-Path $Rust).Path
$app = Join-Path $env:ProgramFiles 'Tillo\Kassa'
$exe = Join-Path $app 'TilloKassa.exe'
$data = Join-Path $env:ProgramData 'Tillo\Kassa'
$base = 'http://127.0.0.1:4780'
$programs = Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs'

function Journal { Get-ChildItem (Join-Path $data 'logs') -Filter 'kassa.*.log' -ErrorAction SilentlyContinue | Sort-Object Name | Select-Object -Last 1 }
function Fail([string]$what) {
  $log = Journal
  if ($log) { Write-Host (Get-Content $log.FullName -Tail 30 -Encoding UTF8 | Out-String) }
  & sc.exe queryex TilloKassa | Out-Host
  throw $what
}
function Install([string]$setup, [string]$what) {
  $p = Start-Process -FilePath $setup -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', "/LOG=$env:RUNNER_TEMP\kassa-$what.log" -Wait -PassThru
  if ($p.ExitCode -ne 0) { Fail "$what — установщик вернул $($p.ExitCode)" }
}
function Status([int]$port = 4780) { try { Invoke-RestMethod "http://127.0.0.1:$port/api/status" -TimeoutSec 3 } catch { $null } }
function Until([scriptblock]$cond, [string]$what, [int]$seconds = 60) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while (-not (& $cond)) {
    if ((Get-Date) -gt $deadline) { Fail "Не дождались: $what" }
    Start-Sleep -Milliseconds 300
  }
  Write-Host "✓ $what"
}
function OurClub { $s = Status; $s -and $s.club -eq 'CI Rust' -and -not $s.setup }
function Service { Get-CimInstance Win32_Service -Filter "Name = 'TilloKassa'" }

# База от прежней проверки остаётся после удаления кассы — так и задумано. Начинаем с чистой, но только на временной машине GitHub:
# на настоящем компьютере это база клуба
if (Test-Path $data) {
  if ($env:GITHUB_ACTIONS -ne 'true') { throw "В $data уже есть база кассы — эта проверка только для временной машины" }
  Remove-Item -Recurse -Force $data
}

# Нынешняя касса с настроенным клубом
Install $Node 'node'
Until { Status } 'нынешняя касса работает'
$body = [Text.Encoding]::UTF8.GetBytes((@{ clubName = 'CI Rust'; login = 'admin'; name = 'Admin'; password = 'admin-123' } | ConvertTo-Json -Compress))
Invoke-RestMethod -Method Post "$base/api/setup" -Body $body -ContentType 'application/json; charset=utf-8' | Out-Null

# Поверх — касса на Rust
Install $Rust 'rust'
Until { OurClub } 'касса на Rust открыла базу прежней кассы'
$s = Service
if (-not $s) { Fail 'Службы нет' }
if ($s.State -ne 'Running' -or $s.StartMode -ne 'Auto') { Fail "Служба: $($s.State), запуск $($s.StartMode)" }
if ($s.StartName -ne 'NT SERVICE\TilloKassa') { Fail "Служба работает под чужой учётной записью: $($s.StartName)" }
$owner = Invoke-CimMethod -InputObject (Get-CimInstance Win32_Process -Filter "ProcessId = $($s.ProcessId)") -MethodName GetOwner
Write-Host "✓ служба работает: $($owner.Domain)\$($owner.User), процесс $($s.ProcessId)"
if (Get-ScheduledTask -TaskName 'Tillo Kassa' -ErrorAction SilentlyContinue) { Fail 'Прежний автозапуск остался — касс стало бы две' }
if (Test-Path (Join-Path $app 'kassa-service.ps1')) { Fail 'Остался сценарий прежней кассы' }
$rules = @(Get-NetFirewallRule -DisplayName 'Tillo Kassa' -ErrorAction SilentlyContinue)
if ($rules.Count -ne 2) { Fail "Правил брандмауэра: $($rules.Count), а нужно два" }
$public = $rules | Where-Object { $_.Profile -match 'Public' }
if (($public | Get-NetFirewallAddressFilter).RemoteAddress -ne 'LocalSubnet') { Fail 'В общедоступной сети касса открыта не только своей подсети' }
if ((Get-Service w32time).StartType -ne 'Automatic') { Fail 'Синхронизация времени Windows не включена' }
if ((Invoke-WebRequest "$base/" -UseBasicParsing).Content -notmatch 'id="root"') { Fail 'Экран кассы не открывается' }
Until { Get-ChildItem (Join-Path $data 'backups') -Filter '*.db' } 'копия базы за сегодня есть'
if (-not (Journal)) { Fail 'Журнала нет' }
# База — только кассе и администраторам: ни у «Пользователей», ни у «Прошедших проверку» прав на неё нет
foreach ($f in $data, (Join-Path $data 'hall.db'), (Join-Path $data 'kassa.secret')) {
  $open = (Get-Acl $f).Access | Where-Object { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -in 'S-1-5-32-545', 'S-1-5-11', 'S-1-1-0' }
  if ($open) { Fail "$f открыт всем: $($open.IdentityReference)" }
}
$shortcut = Join-Path $programs 'Касса Tillo — показ.lnk'
if (-not (Test-Path $shortcut)) { Fail 'Нет ярлыка показа' }
Write-Host '✓ прежний автозапуск убран, брандмауэр, часы, экран, журнал и права на папку — в порядке'

# Упала — Windows поднимает
$was = (Service).ProcessId
Stop-Process -Id $was -Force
Until { $s = Service; $s.State -eq 'Running' -and $s.ProcessId -ne $was -and (OurClub) } 'Windows подняла кассу после сбоя' 40

# Копия базы: касса перезапускается с ней сама, тем же процессом
$token = (Invoke-RestMethod -Method Post "$base/api/login" -Body '{"login":"admin","password":"admin-123"}' -ContentType 'application/json').token
$h = @{ Authorization = "Bearer $token" }
$copy = ((Invoke-RestMethod -Method Post "$base/api/backups" -Headers $h).items | Where-Object { $_.name -match 'manual' } | Select-Object -First 1).name
if (-not $copy) { Fail 'Копия базы не сделалась' }
Invoke-RestMethod -Method Put "$base/api/club" -Headers $h -Body '{"clubName":"Admin 2"}' -ContentType 'application/json' | Out-Null
if ((Status).club -ne 'Admin 2') { Fail 'Название клуба не сменилось' }
$was = (Service).ProcessId
$answer = Invoke-RestMethod -Method Post "$base/api/backups/restore" -Headers $h -Body (@{ name = $copy } | ConvertTo-Json -Compress) -ContentType 'application/json'
if (-not $answer.restarting) { Fail 'Касса не собирается перезапускаться' }
Until { OurClub } 'копия базы поставлена, касса снова работает' 40
if ((Service).ProcessId -ne $was) { Fail 'Касса перезапустилась другим процессом' }

# Показ рядом с настоящей кассой; второй щелчок по ярлыку просто открывает его экран
$env:HALL_NO_OPEN = '1'
$show = Start-Process -FilePath $exe -ArgumentList '--demo' -PassThru -WindowStyle Minimized
Until { $s = Status 4790; $s -and $s.demo } 'показ запустился рядом с кассой' 30
$login = Invoke-RestMethod -Method Post 'http://127.0.0.1:4790/api/login' -Body '{"login":"admin","password":"admin-123"}' -ContentType 'application/json'
$hall = Invoke-RestMethod 'http://127.0.0.1:4790/api/hall' -Headers @{ Authorization = "Bearer $($login.token)" }
if ($hall.pcs.Count -ne 40 -or -not $hall.shift) { Fail "В показе не полный зал: компьютеров $($hall.pcs.Count)" }
$second = Start-Process -FilePath $exe -ArgumentList '--demo' -PassThru -Wait -WindowStyle Minimized
if ($second.ExitCode -ne 0) { Fail "Второй запуск показа вернул $($second.ExitCode)" }
Stop-Process -Id $show.Id -Force
if (-not (Status)) { Fail 'Показ задел настоящую кассу' }
Write-Host '✓ показ: 40 компьютеров, смена открыта, настоящая касса работает'

# Обновление поверх, потом назад на Node.js и снова на Rust — база одна
$club = (Status).club
Install $Rust 'rust-upgrade'
Until { $s = Status; $s -and $s.club -eq $club -and -not $s.setup } 'обновление: касса с прежней базой'
if ($WithApp) {
  $window = Start-Process -FilePath (Join-Path $app 'TilloKassaApp.exe') -PassThru
  Start-Sleep -Seconds 5
  if ($window.HasExited) { Fail "Окно программы закрылось сразу (код $($window.ExitCode))" }
  Stop-Process -Id $window.Id -Force
  Write-Host '✓ окно программы запускается'
}
Install $Node 'node-again'
Until { $s = Status; $s -and $s.club -eq $club -and -not $s.setup } 'назад на Node.js — база та же'
if (Service) { Fail 'Служба осталась — касс стало бы две' }
if (-not (Get-ScheduledTask -TaskName 'Tillo Kassa' -ErrorAction SilentlyContinue)) { Fail 'Автозапуск прежней кассы не вернулся' }
Install $Rust 'rust-again'
Until { $s = Status; $s -and $s.club -eq $club -and (Service) } 'и снова на Rust'

$p = Start-Process -FilePath (Join-Path $app 'unins000.exe') -ArgumentList '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART' -Wait -PassThru
if ($p.ExitCode -ne 0) { Fail "Удаление вернуло $($p.ExitCode)" }
Until { -not (Status) -and -not (Service) -and -not (Test-Path $exe) } 'касса удалена' 30
if (Get-NetFirewallRule -DisplayName 'Tillo Kassa' -ErrorAction SilentlyContinue) { Fail 'Правило брандмауэра осталось' }
if (-not (Test-Path (Join-Path $data 'hall.db'))) { Fail 'Удаление стёрло базу кассы — она должна остаться' }
Write-Output 'Касса на Rust: установка поверх нынешней, служба, сбой, копия базы, показ, обновление, возврат и удаление — в порядке'
