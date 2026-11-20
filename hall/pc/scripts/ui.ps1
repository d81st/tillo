# Помощник для снимков экрана: нажимает кнопки и вводит текст в окнах программы ПК через UI Automation
# (как это делает экранный диктор). Запускается в Windows PowerShell 5.1 — там UI Automation есть из коробки.
#   ui.ps1 -ProcessId 123 -Click "Войти"              нажать видимую кнопку с таким текстом (все такие — с -All)
#   ui.ps1 -ProcessId 123 -Type "aziz","0000"          ввести текст в видимые поля по порядку сверху вниз
param([Parameter(Mandatory)][int]$ProcessId, [string]$Click, [string[]]$Type, [switch]$All)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
$A = [System.Windows.Automation.AutomationElement]
$root = $A::RootElement
$byPid = New-Object System.Windows.Automation.PropertyCondition($A::ProcessIdProperty, $ProcessId)
$windows = @($root.FindAll([System.Windows.Automation.TreeScope]::Children, $byPid))
if (-not $windows.Count) { throw "Окон программы ПК не нашлось" }

function Visible($type) {
  $cond = New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $type)
  foreach ($w in $windows) {
    foreach ($e in $w.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {
      if (-not $e.Current.IsOffscreen -and $e.Current.BoundingRectangle.Width -gt 0) { $e }
    }
  }
}

if ($Click) {
  $buttons = @(Visible ([System.Windows.Automation.ControlType]::Button) | Where-Object { $_.Current.Name -eq $Click })
  if (-not $buttons.Count) { throw "Кнопка «$Click» не нашлась" }
  if (-not $All) { $buttons = @($buttons[0]) }
  foreach ($b in $buttons) { $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
}

# Из pwsh тексты приходят одной строкой через запятую; пустой текст — поле не трогать
if ($Type.Count -eq 1 -and $Type[0].Contains(',')) { $Type = $Type[0].Split(',') }
if ($Type) {
  $edits = @(Visible ([System.Windows.Automation.ControlType]::Edit) | Sort-Object { $_.Current.BoundingRectangle.Top })
  if ($edits.Count -lt $Type.Count) { throw "Полей ввода $($edits.Count), а текстов $($Type.Count)" }
  for ($i = 0; $i -lt $Type.Count; $i++) {
    if ($Type[$i] -eq '') { continue }
    $e = $edits[$i]
    $e.SetFocus()
    try { $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($Type[$i]) }
    catch {
      # Поле пароля может не принимать SetValue — печатаем с клавиатуры
      [System.Windows.Forms.SendKeys]::SendWait('^a{DEL}')
      [System.Windows.Forms.SendKeys]::SendWait($Type[$i])
    }
  }
}
