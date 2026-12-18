# Замер кадров в игре — до и после профиля Windows (или любой другой настройки), на одном и том же ПК.
# Берёт PresentMon (Intel, свободная программа: https://github.com/GameTechDev/PresentMon, консольная версия) и считает по его записи:
# средний FPS, «1% low» (средний FPS худших 1% кадров), «0.1% low» и самый длинный кадр.
#
# Порядок замера (одна и та же сцена, одна и та же игра, настройки графики не менять):
#   1. Профиль не стоит:   .\fps-measure.ps1 -Process cs2.exe -Label before   (во время замера — один и тот же проход по карте 60 секунд)
#   2. Ставим профиль, перезагружаем ПК:  TilloPc.exe --profile apply
#   3. Профиль стоит:      .\fps-measure.ps1 -Process cs2.exe -Label after
#   4. Сравнение печатается само, когда есть оба замера; повторите по 3 раза и берите середину — разброс между запусками 1–3%.
# Для CS2 удобна карта «CS2 FPS Benchmark» из мастерской Steam; для Dota 2 — демо-запись (dota_demo) одного и того же отрезка.
param(
  [string]$Process = 'cs2.exe',
  [ValidateSet('before', 'after', 'other')][string]$Label = 'other',
  [int]$Seconds = 60,
  [string]$PresentMon = 'PresentMon.exe',
  [string]$Out = (Join-Path $PSScriptRoot 'fps-results'),
  # Только расчёт по готовой записи PresentMon (проверка самого расчёта без игры)
  [string]$FromCsv = ''
)
$ErrorActionPreference = 'Stop'

# Кадры в миллисекундах → показатели. Принимает список времён кадра (мс)
function Get-FpsStats([double[]]$frameMs) {
  $n = $frameMs.Count
  if ($n -lt 10) { throw "Слишком мало кадров для расчёта: $n (нужно хотя бы 10)" }
  $sorted = $frameMs | Sort-Object -Descending            # самые долгие кадры первыми
  $total = ($frameMs | Measure-Object -Sum).Sum
  $worst = { param($share) $k = [Math]::Max(1, [int][Math]::Ceiling($n * $share)); $avg = ($sorted | Select-Object -First $k | Measure-Object -Average).Average; [Math]::Round(1000 / $avg, 1) }
  [pscustomobject]@{
    Frames   = $n
    AvgFps   = [Math]::Round(1000 * $n / $total, 1)
    Low1     = & $worst 0.01
    Low01    = & $worst 0.001
    MaxMs    = [Math]::Round($sorted[0], 1)
  }
}

# Записи PresentMon: в версии 2 время кадра — столбец FrameTime, в версии 1 — MsBetweenPresents
function Read-FrameTimes([string]$csv) {
  $rows = Import-Csv -Path $csv
  if (-not $rows) { throw "В файле $csv нет кадров" }
  $col = if ($rows[0].PSObject.Properties['FrameTime']) { 'FrameTime' } elseif ($rows[0].PSObject.Properties['MsBetweenPresents']) { 'MsBetweenPresents' } else { throw 'В записи нет столбца FrameTime или MsBetweenPresents' }
  $inv = [Globalization.CultureInfo]::InvariantCulture
  $rows | ForEach-Object { [double]::Parse($_.$col, $inv) } | Where-Object { $_ -gt 0 }
}

if ($FromCsv) {
  Get-FpsStats (Read-FrameTimes $FromCsv) | Format-List | Out-String | Write-Host
  Get-FpsStats (Read-FrameTimes $FromCsv)
  return
}

New-Item -ItemType Directory -Force $Out | Out-Null
$csv = Join-Path $Out "$Label-$(Get-Date -Format 'yyyyMMdd-HHmmss').csv"
if (-not (Get-Command $PresentMon -ErrorAction SilentlyContinue)) { throw "Не найден ${PresentMon}: скачайте консольную версию PresentMon и положите рядом или укажите -PresentMon <путь>" }
Write-Host "Запустите игру и начните один и тот же проход; запись идёт $Seconds секунд для процесса $Process…"
& $PresentMon --process_name $Process --output_file $csv --timed $Seconds --terminate_after_timed --no_console_stats
if ($LASTEXITCODE -ne 0 -or -not (Test-Path $csv)) { throw "PresentMon не записал кадры (код $LASTEXITCODE). Игра запущена? Имя процесса $Process верное?" }
$stats = Get-FpsStats (Read-FrameTimes $csv)
$stats | Add-Member -NotePropertyName Label -NotePropertyValue $Label -PassThru | Add-Member -NotePropertyName Process -NotePropertyValue $Process -PassThru |
  ConvertTo-Json | Set-Content -Path (Join-Path $Out "$Label.json") -Encoding UTF8
Write-Host ("{0}: средний {1} FPS, 1% low {2}, 0.1% low {3}, самый долгий кадр {4} мс ({5} кадров)" -f $Label, $stats.AvgFps, $stats.Low1, $stats.Low01, $stats.MaxMs, $stats.Frames)

$b = Join-Path $Out 'before.json'; $a = Join-Path $Out 'after.json'
if ((Test-Path $b) -and (Test-Path $a)) {
  $x = Get-Content $b -Raw | ConvertFrom-Json; $y = Get-Content $a -Raw | ConvertFrom-Json
  $d = { param($p, $q) if ($p -eq 0) { 'n/a' } else { '{0:+0.0;-0.0}%' -f (($q - $p) / $p * 100) } }
  Write-Host ''
  Write-Host 'Сравнение (после относительно до):'
  Write-Host ("  средний FPS: {0} → {1} ({2})" -f $x.AvgFps, $y.AvgFps, (& $d $x.AvgFps $y.AvgFps))
  Write-Host ("  1% low:      {0} → {1} ({2})" -f $x.Low1, $y.Low1, (& $d $x.Low1 $y.Low1))
  Write-Host ("  0.1% low:    {0} → {1} ({2})" -f $x.Low01, $y.Low01, (& $d $x.Low01 $y.Low01))
  Write-Host '  Разница меньше 3% — в пределах разброса между запусками.'
}
