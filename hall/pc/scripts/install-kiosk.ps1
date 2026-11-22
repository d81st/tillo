# Установка рабочего режима на игровой ПК (запускать вошедшим гостевым пользователем Windows).
# Кладёт автозапуск: при входе в Windows сторож открывает программу и поднимает её снова, если её сняли.
# Выход по ПИН администратора программу не поднимает до следующего входа в Windows.
# Политики диспетчера задач программа включает сама, пока работает.
# Ctrl+Alt+Del — экран самой Windows. Кнопки на нём для этого пользователя пустые, пока программа хотя бы раз запустилась.
# Полностью убрать этот экран может только администратор компьютера отдельной политикой машины — на живом ПК.

$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot '..\out\TilloPc.exe'
if (-not (Test-Path $exe)) {
  Write-Error "Сначала соберите: dotnet publish src/TilloPc.App -c Release -r win-x64 --self-contained -p:PublishSingleFile=true -o out"
}
$exe = (Resolve-Path $exe).Path
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
New-Item -Path $run -Force | Out-Null
Set-ItemProperty -Path $run -Name 'TilloPc' -Value "`"$exe`" --kiosk --watch"
Write-Output "Автозапуск записан. Первый запуск — сейчас."
Start-Process -FilePath $exe -ArgumentList '--kiosk','--watch'
