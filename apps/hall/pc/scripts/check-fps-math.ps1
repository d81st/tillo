# Проверка расчёта в fps-measure.ps1 на готовой записи: 990 кадров по 10 мс (100 FPS) и 10 кадров по 50 мс (20 FPS).
$ErrorActionPreference = 'Stop'
$tmp = Join-Path ([IO.Path]::GetTempPath()) 'tillo-fps-sample.csv'
$lines = @('Application,FrameTime')
1..990 | ForEach-Object { $lines += 'game.exe,10.0' }
1..10 | ForEach-Object { $lines += 'game.exe,50.0' }
$lines | Set-Content -Path $tmp -Encoding UTF8
$s = & (Join-Path $PSScriptRoot 'fps-measure.ps1') -FromCsv $tmp | Select-Object -Last 1
# Всего 1000 кадров, сумма 990*10 + 10*50 = 10 400 мс → средний 1000*1000/10400 = 96,2 FPS; худший 1% (10 кадров) — все по 50 мс → 20 FPS
if ($s.Frames -ne 1000) { Write-Host "✗ кадров $($s.Frames), ждали 1000"; exit 1 }
if ([Math]::Abs($s.AvgFps - 96.2) -gt 0.1) { Write-Host "✗ средний FPS $($s.AvgFps), ждали 96,2"; exit 1 }
if ([Math]::Abs($s.Low1 - 20.0) -gt 0.1) { Write-Host "✗ 1% low $($s.Low1), ждали 20"; exit 1 }
if ([Math]::Abs($s.MaxMs - 50.0) -gt 0.1) { Write-Host "✗ самый долгий кадр $($s.MaxMs), ждали 50"; exit 1 }
Write-Host '✓ расчёт FPS: средний 96,2, 1% low 20, самый долгий кадр 50 мс — верно'
