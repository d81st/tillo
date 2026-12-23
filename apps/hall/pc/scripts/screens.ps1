# Снимки всех экранов программы ПК на настоящей Windows — в рабочем режиме (--kiosk, на весь экран), как на
# игровом ПК клуба. Сначала — окно установки (двойной щелчок по exe). Касса (apps/hall/) поднимается пустой, программа проходит по всем состояниям: подключение к кассе,
# свободен, обслуживание, вход гостя с ошибкой, сессия, сообщение, «осталось 5 минут», пауза, время вышло, гость
# с аккаунтом, пополнение баланса, нет связи; в конце — учебный режим. Снимки — в screens/, подписи — в screens.md.
# Это не проверка «прошло / не прошло»: если какой-то шаг не удался, это видно в журнале и на снимках.
param([Parameter(Mandatory)][string]$Exe, [int]$Port = 4790)
$ErrorActionPreference = 'Stop'
$Exe = (Resolve-Path $Exe).Path
$root = Split-Path $PSScriptRoot -Parent
$hallDir = Split-Path $root -Parent
$out = Join-Path $root 'screens'
Remove-Item -Recurse -Force $out -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $out | Out-Null
$base = "http://127.0.0.1:$Port"
$headers = @{}
$notes = [System.Collections.Generic.List[string]]::new()
$ui = Join-Path $PSScriptRoot 'ui.ps1'

function Api($method, $path, $body) {
  $p = @{ Method = $method; Uri = "$base$path"; Headers = $headers; ContentType = 'application/json; charset=utf-8' }
  if ($null -ne $body) { $p.Body = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 5 -Compress)) }
  Invoke-RestMethod @p
}
function Until([scriptblock]$cond, [string]$what, [int]$seconds = 20) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while (-not (& $cond)) {
    if ((Get-Date) -gt $deadline) { Write-Host "✗ не дождались: $what"; return $false }
    Start-Sleep -Milliseconds 250
  }
  Write-Host "✓ $what"; return $true
}
function Shot($name, $caption) {
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
    $bmp.Save((Join-Path $out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    $notes.Add("- $name.png — $caption")
    Write-Host "📷 $name — $caption"
  } catch { Write-Host "Снимок $name не получился: $_" }
}
function Ui($pid_, [string]$click, [string[]]$type, [switch]$all) {
  $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $ui, '-ProcessId', $pid_)
  if ($click) { $a += @('-Click', $click) }
  if ($type) { $a += '-Type'; $a += ($type -join ',') }
  if ($all) { $a += '-All' }
  & powershell.exe @a
  if ($LASTEXITCODE -ne 0) { Write-Host "✗ действие на экране не удалось: $click $type" }
}
# Шаги не обрывают весь прогон: ошибка одного видна в журнале и в screens.md, остальные снимки всё равно делаются
function Fail([string]$name, $err) { Write-Host "✗ шаг «$name» не удался: $err"; $notes.Add("- ✗ шаг «$name» не удался: $($err.Exception.Message)") }
# Перед шагом — ПК свободен: идущую с прошлого шага сессию (если шаг оборвался) закрываем
function FreePc() {
  try {
    $s = (Pc $script:id).session
    if ($s) { Api POST "/api/sessions/$($s.id)/stop" @{ refundTo = 'cash' } | Out-Null; Start-Sleep -Seconds 2 }
  } catch {}
}
function Pc($id) { (Api GET '/api/hall' $null).pcs | Where-Object { $_.id -eq $id } }
function StartPc([string[]]$args_) { Start-Process $Exe -ArgumentList $args_ -PassThru }
function StopPc($p) { if ($p -and -not $p.HasExited) { Stop-Process -Id $p.Id -Force; $p.WaitForExit(5000) | Out-Null } }
function StartHall($empty) {
  $env:PLAY_EMPTY = $empty; $env:HALL_PORT = "$Port"
  Start-Process node -ArgumentList '--disable-warning=ExperimentalWarning', '--import', 'tsx', 'src/playground.ts' `
    -WorkingDirectory $hallDir -PassThru -NoNewWindow -RedirectStandardOutput (Join-Path $out 'hall.log') -RedirectStandardError (Join-Path $out 'hall-err.log')
}

# Экран как у игрового ПК. На серверной Windows разрешение можно поменять; не вышло — снимаем как есть
try { powershell.exe -NoProfile -Command 'Set-DisplayResolution -Width 1920 -Height 1080 -Force' 2>&1 | Out-Null } catch {}
Add-Type -AssemblyName System.Windows.Forms
$screen = [System.Windows.Forms.SystemInformation]::VirtualScreen
$notes.Add("Экран: $($screen.Width)×$($screen.Height)")
Write-Host "Экран: $($screen.Width)×$($screen.Height)"

# 0. Окно установки — двойной щелчок по TilloPc.exe на ещё не настроенном компьютере
try {
  $setupWin = Start-Process $Exe -PassThru
  Start-Sleep -Seconds 4
  Shot '00-setup' 'Двойной щелчок по TilloPc.exe: окно установки (программа на этом компьютере ещё не установлена)'
  StopPc $setupWin
} catch { Fail '0' $_ }

$hall = StartHall '1'
$pc = $null
try {
  Until { try { (Invoke-WebRequest "$base/api/status" -UseBasicParsing).StatusCode -eq 200 } catch { $false } } 'касса запустилась' 60 | Out-Null
  $setup = Api POST '/api/setup' @{ clubName = 'Arena Cyber'; login = 'admin'; name = 'Админ'; password = 'admin-123' }
  $headers.Authorization = "Bearer $($setup.token)"
  # Цены для экрана блокировки: общий тариф с ночным, цена VIP и пакеты
  Api PUT '/api/tariffs' @{ hourlyRate = 10000; bands = @(@{ from = 1380; to = 480; hourlyRate = 7000 }) } | Out-Null
  Api PUT '/api/tariffs' @{ zone = 'VIP'; hourlyRate = 12000 } | Out-Null
  Api POST '/api/packages' @{ name = '3 часа'; zone = 'VIP'; minutes = 180; untilMinute = $null; price = 33000 } | Out-Null
  Api POST '/api/packages' @{ name = 'Ночь до 08:00'; zone = 'VIP'; minutes = $null; untilMinute = 480; price = 70000; saleFrom = 1320; saleTo = 120 } | Out-Null
  Api POST '/api/shift/open' @{ cashStart = 0 } | Out-Null
  $added = Api POST '/api/pcs' @{ name = 'ПК 7'; zone = 'VIP' }
  $script:id = $added.id
  $id = $added.id

  # 1. Новый компьютер: адреса нет — программа сама ищет кассу в сети
  try {
    $fresh = Join-Path $env:RUNNER_TEMP 'tillo-screens-fresh'
    $pc = StartPc @('--kiosk', '--data', $fresh)
    Start-Sleep -Seconds 6
    Shot '01-pairing' 'Новый ПК: подключение к кассе (касса найдена в сети сама, осталось ввести код)'
    Ui $pc.Id -type @('', '000000')
    Ui $pc.Id -click 'Подключить'
    Start-Sleep -Seconds 3
    Shot '02-pairing-bad-code' 'Неверный код подключения'
    StopPc $pc

  } catch { Fail '1' $_ }
  # 2. Подключение кодом при установке
  try {
    $data = Join-Path $env:RUNNER_TEMP 'tillo-screens'
    $pc = StartPc @('--kiosk', '--hall', "127.0.0.1:$Port", '--pair', $added.code, '--data', $data)
    Until { (Pc $id).online -and (Pc $id).reported.locked -eq $true } 'ПК подключился, экран закрыт' | Out-Null
    Start-Sleep -Seconds 2
    Shot '03-free' 'Свободен: экран блокировки, вход гостя со своим логином (ПИН выхода ещё не задан — предупреждение внизу)'
    # ПИН выхода из программы — касса рассылает проверочную запись, ПК проверяет сам
    Api PUT '/api/exit-pin' @{ pin = '246810' } | Out-Null
    Start-Sleep -Seconds 2
    Shot '03b-free-protected' 'ПИН выхода задан в кассе — предупреждения внизу больше нет'

    Api POST "/api/pcs/$id/service" @{ on = $true } | Out-Null
    Start-Sleep -Seconds 3
    Shot '04-service' 'На обслуживании'
    Api POST "/api/pcs/$id/service" @{ on = $false } | Out-Null
    Start-Sleep -Seconds 2

  } catch { Fail '2' $_ }
  # 3. Гость с аккаунтом ошибся ПИНом
  try {
    $guest = Api POST '/api/guests' @{ name = 'Азиз'; login = 'aziz'; pin = '1234' }
    Api POST "/api/guests/$($guest.id)/topup" @{ payment = @{ cash = 24000 } } | Out-Null
    Ui $pc.Id -type @('aziz', '0000')
    Ui $pc.Id -click 'Войти'
    Start-Sleep -Seconds 2
    Shot '05-login-error' 'Гость ввёл неверный ПИН'

  } catch { Fail '3' $_ }
  # 4. Касса продала час. В списке игр кассы — две программы Windows (есть на любом ПК) и игра Steam, которой тут нет
  try {
    FreePc
    foreach ($g in @(
        @{ name = 'Блокнот'; category = 'Программы'; kind = 'exe'; launch = (Join-Path $env:WINDIR 'System32\notepad.exe') },
        @{ name = 'Таблица символов'; category = 'Программы'; kind = 'exe'; launch = (Join-Path $env:WINDIR 'System32\charmap.exe') },
        @{ name = 'Counter-Strike 2'; category = 'Шутеры'; kind = 'steam'; launch = '730' })) {
      try { Api POST '/api/games' $g | Out-Null } catch { Write-Host "Игра $($g.name): $_" }
    }
    Start-Sleep -Seconds 2
    Api POST '/api/sessions' @{ pcId = $id; guestName = 'Тимур'; purchase = @{ mode = 'time'; minutes = 60 }; payment = @{ cash = 12000 } } | Out-Null
    Until { (Pc $id).reported.locked -eq $false } 'касса продала час — экран открыт' | Out-Null
    Start-Sleep -Seconds 3
    Shot '06a-games' 'Сессия началась — окно «Игры»: установленные на этом ПК игры из списка кассы (CS2 здесь нет — не показана)'
    $games = Api GET '/api/games'
    $notes.Add("- касса: Блокнот установлен на $(($games.games | Where-Object name -eq 'Блокнот').installedOn) ПК, CS2 — на $(($games.games | Where-Object name -eq 'Counter-Strike 2').installedOn)")
    Ui $pc.Id -click 'Свернуть'
    Start-Sleep -Seconds 1
    Shot '06-session' 'Идёт сессия: рабочий стол, в углу остаток времени и кнопка «Игры»'
    # Снимок экрана из кассы (включает администратор): касса просит, программа снимает и присылает JPEG
    try {
      Api PUT '/api/screenshots' @{ enabled = $true } | Out-Null
      Start-Sleep -Seconds 1
      $s = Api POST "/api/pcs/$id/screenshot" @{}
      [IO.File]::WriteAllBytes((Join-Path $out '06b-kassa-shot.jpg'), [Convert]::FromBase64String($s.data))
      $notes.Add("- 06b-kassa-shot.jpg — снимок экрана, который касса получила от ПК ($($s.width)×$($s.height))")
      Write-Host "✓ касса получила снимок экрана $($s.width)×$($s.height)"
      Api PUT '/api/screenshots' @{ enabled = $false } | Out-Null
    } catch { Fail 'снимок экрана из кассы' $_ }
    # Запуск только из списка: посторонняя программа (копия из временной папки) и командная строка закрываются сразу
    try {
      Api PUT '/api/apps-control' @{ allowOnly = $true } | Out-Null
      Start-Sleep -Seconds 2
      $cheatExe = Join-Path $env:RUNNER_TEMP 'tillo-cheat.exe'
      Copy-Item (Join-Path $env:WINDIR 'System32\ping.exe') $cheatExe -Force
      $cheat = Start-Process -FilePath $cheatExe -ArgumentList '-n', '300', '127.0.0.1' -WindowStyle Hidden -PassThru
      $shell = Start-Process -FilePath (Join-Path $env:WINDIR 'System32\cmd.exe') -ArgumentList '/c', 'ping -n 300 127.0.0.1' -WindowStyle Hidden -PassThru
      $okCheat = Until { $cheat.HasExited } 'запуск только из списка: посторонняя программа закрыта' 10
      $okShell = Until { $shell.HasExited } 'запуск только из списка: командная строка закрыта' 10
      Start-Sleep -Milliseconds 500
      Shot '06c-blocked' 'Запуск только из списка: гость запустил постороннюю программу — закрыта, подсказка гостю'
      $blocked = (Api GET '/api/apps-control').blocked
      $notes.Add("- запуск только из списка: посторонняя программа $(if ($okCheat) { 'закрыта ✓' } else { 'НЕ закрыта ✗' }), командная строка $(if ($okShell) { 'закрыта ✓' } else { 'НЕ закрыта ✗' }); касса видит: $(($blocked | ForEach-Object name) -join ', ')")
      if (-not $okCheat) { Stop-Process -Id $cheat.Id -Force -ErrorAction SilentlyContinue }
      if (-not $okShell) { Stop-Process -Id $shell.Id -Force -ErrorAction SilentlyContinue }
      Api PUT '/api/apps-control' @{ allowOnly = $false } | Out-Null
      if (-not ($okCheat -and $okShell)) { throw 'запуск только из списка не закрыл программу' }
    } catch { Fail 'запуск только из списка' $_ }

    Api POST "/api/pcs/$id/message" @{ text = 'Тимур, через 10 минут турнир в VIP-зале — подходи к администратору!' } | Out-Null
    Start-Sleep -Seconds 2
    Shot '07-message' 'Сообщение администратора'
    Ui $pc.Id -click 'Понятно' -all

    $sid = (Pc $id).session.id
    Api POST "/api/sessions/$sid/pause" @{} | Out-Null
    Until { (Pc $id).reported.locked -eq $true } 'пауза — экран закрыт' | Out-Null
    Start-Sleep -Seconds 2
    Shot '08-paused' 'Пауза'
    Api POST "/api/sessions/$sid/resume" @{} | Out-Null
    Until { (Pc $id).reported.locked -eq $false } 'продолжили' | Out-Null
    # «Игра» гостя: программа не из папки Windows, запущена во время сессии — после сессии её закроют
    $gameExe = Join-Path $env:RUNNER_TEMP 'tillo-game.exe'
    Copy-Item (Join-Path $env:WINDIR 'System32\ping.exe') $gameExe -Force
    $game = Start-Process -FilePath $gameExe -ArgumentList '-n', '300', '127.0.0.1' -WindowStyle Hidden -PassThru
    Api POST "/api/sessions/$sid/stop" @{ refundTo = 'cash' } | Out-Null
    Until { (Pc $id).reported.locked -eq $true } 'сессию завершили' | Out-Null
    if (Until { $game.HasExited } 'игру гостя закрыли после сессии' 20) { $notes.Add('- ✓ игра гостя закрыта после сессии') }
    else { $notes.Add('- ✗ игра гостя после сессии не закрыта'); Stop-Process -Id $game.Id -Force -ErrorAction SilentlyContinue; throw 'игра гостя после сессии не закрыта' }

  } catch { Fail '4' $_ }
  # 4b. Без лимита: гость видит, на сколько наиграл, — сумму присылает касса
  try {
    FreePc
    $u = Api POST '/api/sessions' @{ pcId = $id; guestName = 'Камол' }
    Until { (Pc $id).reported.locked -eq $false } 'сессия без лимита' | Out-Null
    Start-Sleep -Seconds 9
    Ui $pc.Id -click 'Свернуть'
    Start-Sleep -Seconds 1
    Shot '08b-unlimited' 'Без лимита: в окошке наигранная сумма и сколько гость играет'
    Api POST "/api/sessions/$($u.id)/pause" @{} | Out-Null
    Start-Sleep -Seconds 2
    Shot '08c-unlimited-paused' 'Без лимита, пауза: на закрытом экране — наигранное'
    $sum = (Api GET "/api/sessions/$($u.id)/stop" $null).toPay
    Api POST "/api/sessions/$($u.id)/stop" @{ payment = @{ cash = $sum } } | Out-Null
    Start-Sleep -Seconds 2
  } catch { Fail '4b' $_ }
  # 5. Последние минуты: 5 минут — жёлтое окошко и предупреждение, потом «время вышло»
  try {
    FreePc
    Api POST '/api/sessions' @{ pcId = $id; guestName = 'Бек'; purchase = @{ mode = 'time'; minutes = 2 }; payment = @{ cash = 400 } } | Out-Null
    Until { (Pc $id).reported.locked -eq $false } 'сессия на 2 минуты' | Out-Null
    Start-Sleep -Seconds 2
    $started = Get-Date
    Shot '09-last-minutes' 'Осталось меньше 5 минут: окошко жёлтое (сессия короче 5 минут — предупреждение «5 минут» не всплывает)'
    # Через минуту — порог «осталась 1 минута»: окошко красное и всплывает предупреждение
    $wait = 61 - ((Get-Date) - $started).TotalSeconds
    if ($wait -gt 0) { Start-Sleep -Seconds $wait }
    Shot '09b-one-minute' 'Осталась 1 минута: окошко красное, предупреждение сверху'
    Until { (Pc $id).reported.locked -eq $true } 'время вышло — экран закрылся сам' 150 | Out-Null
    Start-Sleep -Seconds 2
    Shot '10-time-up' 'Время вышло'
    Ui $pc.Id -click 'Понятно' -all
    Start-Sleep -Seconds 4

  } catch { Fail '5' $_ }
  # 5b. Правила клуба: при первом входе с аккаунтом — экран с согласием
  try {
    FreePc
    Api PUT '/api/guest-rules' @{ rulesText = "1. В зале не курить и не приносить алкоголь.`n2. Технику беречь: за повреждение отвечает гость.`n3. Администратор вправе остановить игру при нарушении правил.`n4. Деньги на балансе возвращаются по окончании игры." } | Out-Null
    Start-Sleep -Seconds 2
    Ui $pc.Id -type @('aziz', '1234')
    Ui $pc.Id -click 'Войти'
    Start-Sleep -Seconds 2
    Shot '10-rules' 'Первый вход с аккаунтом: правила клуба, кнопка «Согласен, войти»'
    Ui $pc.Id -click 'Согласен, войти'
    Until { (Pc $id).reported.locked -eq $false } 'гость согласился с правилами и вошёл' | Out-Null
    Start-Sleep -Seconds 2
    FreePc
    Api PUT '/api/guest-rules' @{ rulesText = '' } | Out-Null
    Start-Sleep -Seconds 2
  } catch { Fail '5b' $_ }
  # 6. Гость входит сам: время с баланса, кнопка «Закончить»
  try {
    FreePc
    Ui $pc.Id -type @('aziz', '1234')
    Ui $pc.Id -click 'Войти'
    Until { (Pc $id).reported.locked -eq $false } 'гость вошёл сам' | Out-Null
    Start-Sleep -Seconds 2
    Shot '11-guest-session' 'Гость с аккаунтом вошёл сам: время с баланса, кнопка «Закончить»'
    Ui $pc.Id -click 'Закончить'
    Start-Sleep -Seconds 2
    Shot '12-guest-finish' 'Гость нажал «Закончить» — вопрос'
    Ui $pc.Id -click 'Да, закончить'
    Until { (Pc $id).reported.locked -eq $true } 'гость закончил' | Out-Null
    Start-Sleep -Seconds 2

  } catch { Fail '6' $_ }
  # 7. Пополнение баланса с ПК: без онлайн-оплаты на сайте — понятный ответ
  try {
    FreePc
    Ui $pc.Id -type @('aziz', '1234')
    Ui $pc.Id -click 'Пополнить баланс'
    Start-Sleep -Seconds 2
    Shot '13-topup' 'Гость пополняет баланс: сумма и «Получить QR»'
    Ui $pc.Id -click 'Получить QR для оплаты'
    Start-Sleep -Seconds 3
    Shot '14-topup-off' 'Онлайн-оплата не подключена — ответ гостю'
    Ui $pc.Id -click 'Отмена' -all
    Start-Sleep -Seconds 1

  } catch { Fail '7' $_ }
  # 8. Касса пропала посреди сессии: время доигрывается, в окошке «нет связи»
  try {
    FreePc
    Api POST '/api/sessions' @{ pcId = $id; guestName = 'Тимур'; purchase = @{ mode = 'time'; minutes = 30 }; payment = @{ cash = 6000 } } | Out-Null
    Until { (Pc $id).reported.locked -eq $false } 'сессия на 30 минут' | Out-Null
    Stop-Process -Id $hall.Id -Force
    Start-Sleep -Seconds 8
    Shot '15-offline' 'Касса пропала посреди сессии: время идёт, в окошке «нет связи с кассой»'
    StopPc $pc
    $pc = $null

  } catch { Fail '8' $_ }
  # 9. Без кассы после включения ПК
  try {
    $pc = StartPc @('--kiosk', '--data', $data)
    Start-Sleep -Seconds 6
    Shot '16-no-hall' 'ПК включили, а касса не отвечает'
    # Выход для администратора — по ПИНу, и без связи с кассой
    [System.Windows.Forms.SendKeys]::SendWait('^%+q')
    Start-Sleep -Seconds 2
    Shot '16b-exit' 'Ctrl+Alt+Shift+Q — окно ПИНа выхода'
    Ui $pc.Id -type @('000000')
    Ui $pc.Id -click 'Выйти из программы'
    Start-Sleep -Seconds 2
    Shot '16c-exit-bad' 'Неверный ПИН — программа не закрывается'
    Ui $pc.Id -type @('246810')
    Ui $pc.Id -click 'Выйти из программы'
    Start-Sleep -Seconds 3
    $notes.Add("- верный ПИН без связи с кассой: программа $(if ($pc.HasExited) { 'закрылась ✓' } else { 'НЕ закрылась ✗' })")
    StopPc $pc
    $pc = $null

  } catch { Fail '9' $_ }
  # 9b. Клуб с фирменным стилем: свой цвет и логотип; потом то же без кассы — вид помнит сам компьютер
  try {
    $env:PLAY_BRAND = '#a974ff'
    $hall = StartHall '1'
    $env:PLAY_BRAND = ''
    Until { try { (Invoke-WebRequest "$base/api/status" -UseBasicParsing).StatusCode -eq 200 } catch { $false } } 'касса с фирменным стилем запустилась' 60 | Out-Null
    $headers.Remove('Authorization')
    $setup = Api POST '/api/setup' @{ clubName = 'Arena Cyber'; login = 'admin'; name = 'Админ'; password = 'admin-123' }
    $headers.Authorization = "Bearer $($setup.token)"
    Api PUT '/api/tariffs' @{ zone = 'VIP'; hourlyRate = 12000 } | Out-Null
    Api PUT '/api/exit-pin' @{ pin = '246810' } | Out-Null
    $own = Api POST '/api/pcs' @{ name = 'ПК 7'; zone = 'VIP' }
    $brandData = Join-Path $env:RUNNER_TEMP 'tillo-screens-brand'
    $pc = StartPc @('--kiosk', '--hall', "127.0.0.1:$Port", '--pair', $own.code, '--data', $brandData)
    Until { (Pc $own.id).online -and (Pc $own.id).reported.locked -eq $true } 'ПК с фирменным стилем подключился' | Out-Null
    Start-Sleep -Seconds 4
    Shot '18-brand' 'Фирменный стиль клуба: свой логотип и цвет кнопок'
    StopPc $pc
    Stop-Process -Id $hall.Id -Force
    $pc = StartPc @('--kiosk', '--data', $brandData)
    Start-Sleep -Seconds 6
    Shot '18b-brand-no-hall' 'Тот же ПК включили без кассы: логотип, цвет и название клуба на месте'
    StopPc $pc
    $pc = $null
  } catch { Fail '9b' $_ }
  # 10. Учебный режим: обычные окна «ПК 1», «ПК 2» — для знакомства на любом компьютере
  try {
    $hall = StartHall '1'
    Until { try { (Invoke-WebRequest "$base/api/status" -UseBasicParsing).StatusCode -eq 200 } catch { $false } } 'касса снова запустилась' 60 | Out-Null
    $pc = StartPc @('--count', '2', '--data', (Join-Path $env:RUNNER_TEMP 'tillo-screens-training'))
    Start-Sleep -Seconds 10
    Shot '17-training' 'Учебный режим: два «ПК» в обычных окнах, ждут подключения к кассе'
  } catch { Fail '10' $_ }
}
finally {
  StopPc $pc
  if ($hall -and -not $hall.HasExited) { Stop-Process -Id $hall.Id -Force }
  $header = "# Экраны программы ПК`n`nСборка $env:GITHUB_SHA, $(Get-Date -Format 'yyyy-MM-dd HH:mm') UTC`n"
  Set-Content -Path (Join-Path $out 'screens.md') -Value ($header + ($notes -join "`n")) -Encoding utf8
}
