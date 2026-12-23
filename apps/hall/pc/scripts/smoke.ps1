# Проверка на настоящей Windows: живой зал из apps/hall/ (пустая касса) + собранная программа ПК (TilloPc.exe).
# Касса добавляет компьютер, программа подключается кодом (--pair), касса продаёт время и пишет сообщение,
# программа сообщает кассе, что экран открыт и закрыт. Снимки экрана — в smoke/ (артефакт сборки).
param([Parameter(Mandatory)][string]$Exe, [int]$Port = 4790)
$ErrorActionPreference = "Stop"
$Exe = (Resolve-Path $Exe).Path
$root = Split-Path $PSScriptRoot -Parent
$hallDir = Split-Path $root -Parent
$out = Join-Path $root 'smoke'
New-Item -ItemType Directory -Force $out | Out-Null
$base = "http://127.0.0.1:$Port"
$headers = @{}

function Api($method, $path, $body) {
  $p = @{ Method = $method; Uri = "$base$path"; Headers = $headers; ContentType = 'application/json; charset=utf-8' }
  if ($null -ne $body) { $p.Body = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 5 -Compress)) }
  Invoke-RestMethod @p
}
function Until([scriptblock]$cond, [string]$what, [int]$seconds = 20) {
  $deadline = (Get-Date).AddSeconds($seconds)
  while (-not (& $cond)) {
    if ((Get-Date) -gt $deadline) { throw "Не дождались: $what" }
    Start-Sleep -Milliseconds 250
  }
  Write-Host "✓ $what"
}
function Shot($name) {
  try {
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
    $bmp.Save((Join-Path $out "$name.png"), [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
  } catch { Write-Host "Снимок экрана $name не получился: $_" }
}
function Pc($id) { (Api GET '/api/hall' $null).pcs | Where-Object { $_.id -eq $id } }

$env:PLAY_EMPTY = '1'; $env:HALL_PORT = "$Port"
$hall = Start-Process node -ArgumentList '--disable-warning=ExperimentalWarning', '--import', 'tsx', 'src/playground.ts' `
  -WorkingDirectory $hallDir -PassThru -NoNewWindow -RedirectStandardOutput (Join-Path $out 'hall.log') -RedirectStandardError (Join-Path $out 'hall-err.log')
$pc = $null
try {
  Until { try { (Invoke-WebRequest "$base/api/status" -UseBasicParsing).StatusCode -eq 200 } catch { $false } } 'касса запустилась' 60
  $setup = Api POST '/api/setup' @{ clubName = 'Arena'; login = 'admin'; name = 'Админ'; password = 'admin-123' }
  $headers.Authorization = "Bearer $($setup.token)"
  Api PUT '/api/tariffs' @{ hourlyRate = 12000 } | Out-Null
  Api POST '/api/shift/open' @{ cashStart = 0 } | Out-Null
  $added = Api POST '/api/pcs' @{ name = 'ПК 1' }

  $data = Join-Path $env:RUNNER_TEMP 'tillo-pc'
  $pc = Start-Process $Exe -ArgumentList '--hall', "127.0.0.1:$Port", '--pair', $added.code, '--data', $data -PassThru
  Until { (Pc $added.id).online -and $null -ne (Pc $added.id).reported } 'программа ПК подключилась кодом и сообщает статус'
  Until { (Pc $added.id).reported.locked -eq $true } 'экран закрыт, пока сессии нет'
  Start-Sleep -Seconds 2; Shot '1-lock'

  # Железо настоящего компьютера: процессор и память есть всегда; видеокарты и датчиков на машине сборки нет
  Until { $h = @(Api GET '/api/hardware' $null)[0]; $h.hardware.cpu -and $h.hardware.ramMb -gt 1000 } 'программа ПК назвала железо'
  Until { @((Pc $added.id).reported.sensors.volumes).Count -ge 1 } 'программа ПК сообщила место на дисках'
  Write-Host (@(Api GET '/api/hardware' $null)[0].hardware | ConvertTo-Json -Depth 4 -Compress)
  Write-Host ((Pc $added.id).reported.sensors | ConvertTo-Json -Depth 4 -Compress)

  Api POST '/api/sessions' @{ pcId = $added.id; purchase = @{ mode = 'time'; minutes = 60 }; payment = @{ cash = 12000 } } | Out-Null
  Until { (Pc $added.id).reported.locked -eq $false } 'касса продала час — экран открыт'
  Start-Sleep -Seconds 2; Shot '2-session'

  $msg = Api POST "/api/pcs/$($added.id)/message" @{ text = 'Проверка: сообщение из кассы' }
  if (-not $msg.delivered) { throw 'Сообщение не доставлено' }
  Write-Host '✓ сообщение доставлено'
  Start-Sleep -Seconds 1; Shot '3-message'

  $sid = (Pc $added.id).session.id
  Api POST "/api/sessions/$sid/stop" @{ refundTo = 'cash' } | Out-Null
  Until { (Pc $added.id).reported.locked -eq $true } 'сессию завершили — экран снова закрыт'
  Start-Sleep -Seconds 1; Shot '4-locked-again'

  if (-not $pc.HasExited) { Write-Host '✓ программа работает без сбоев' } else { throw "Программа ПК завершилась с кодом $($pc.ExitCode)" }
  Write-Host 'Проверка на Windows прошла'
}
finally {
  if ($pc -and -not $pc.HasExited) { Stop-Process -Id $pc.Id -Force }
  if (-not $hall.HasExited) { Stop-Process -Id $hall.Id -Force }
  $log = Join-Path $env:RUNNER_TEMP 'tillo-pc\pc.log'
  if (Test-Path $log) { Copy-Item $log (Join-Path $out 'pc.log') }
}
