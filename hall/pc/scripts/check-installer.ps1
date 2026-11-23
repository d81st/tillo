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

# Учётная запись гостя (--guest): пароль автовхода лежит в сейфе Windows (секрет LSA), проверяем, что он подходит
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TilloLsa {
  [StructLayout(LayoutKind.Sequential)] public struct UStr { public ushort Length; public ushort MaximumLength; public IntPtr Buffer; }
  [StructLayout(LayoutKind.Sequential)] public struct Attrs { public int Length; public IntPtr RootDirectory; public IntPtr ObjectName; public uint Attributes; public IntPtr SecurityDescriptor; public IntPtr SecurityQualityOfService; }
  [DllImport("advapi32.dll")] static extern uint LsaOpenPolicy(IntPtr system, ref Attrs attrs, uint access, out IntPtr policy);
  [DllImport("advapi32.dll")] static extern uint LsaRetrievePrivateData(IntPtr policy, ref UStr key, out IntPtr data);
  [DllImport("advapi32.dll")] static extern uint LsaClose(IntPtr policy);
  [DllImport("advapi32.dll")] static extern uint LsaFreeMemory(IntPtr p);
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool LogonUser(string user, string domain, string password, int type, int provider, out IntPtr token);
  public static string Secret() {
    Attrs a = new Attrs(); a.Length = Marshal.SizeOf(a);
    IntPtr policy; uint st = LsaOpenPolicy(IntPtr.Zero, ref a, 0x4, out policy);
    if (st != 0) throw new Exception("LsaOpenPolicy " + st.ToString("X"));
    string name = "DefaultPassword";
    UStr key = new UStr(); key.Buffer = Marshal.StringToHGlobalUni(name); key.Length = (ushort)(name.Length * 2); key.MaximumLength = (ushort)(name.Length * 2 + 2);
    try {
      IntPtr p; st = LsaRetrievePrivateData(policy, ref key, out p);
      if (st == 0xC0000034) return null;
      if (st != 0) throw new Exception("LsaRetrievePrivateData " + st.ToString("X"));
      UStr v = (UStr)Marshal.PtrToStructure(p, typeof(UStr));
      string text = Marshal.PtrToStringUni(v.Buffer, v.Length / 2);
      LsaFreeMemory(p);
      return text;
    } finally { Marshal.FreeHGlobal(key.Buffer); LsaClose(policy); }
  }
  public static System.Security.Principal.WindowsIdentity Logon(string user, string password) {
    IntPtr token;
    if (!LogonUser(user, ".", password, 3, 0, out token)) throw new Exception("вход не удался, код " + Marshal.GetLastWin32Error());
    return new System.Security.Principal.WindowsIdentity(token);
  }
}
'@
$guest = 'TilloGuest'
$winlogon = 'HKLM:\Software\Microsoft\Windows NT\CurrentVersion\Winlogon'
function Admins {
  $name = (New-Object System.Security.Principal.SecurityIdentifier 'S-1-5-32-544').Translate([System.Security.Principal.NTAccount]).Value.Split('\')[-1]
  @(([ADSI]"WinNT://$env:COMPUTERNAME/$name,group").psbase.Invoke('Members') | ForEach-Object { ([ADSI]$_).InvokeGet('Name') })
}
function GuestReady([string]$when) {
  $u = Get-LocalUser -Name $guest -ErrorAction SilentlyContinue
  if (-not $u) { throw "Учётная запись гостя не создана ($when)" }
  if (-not $u.Enabled) { throw "Учётная запись гостя выключена ($when)" }
  if ($u.FullName -ne 'Гость клуба') { throw "Имя гостя: $($u.FullName)" }
  if ($u.PasswordExpires) { throw "Пароль гостя истекает $($u.PasswordExpires) — автовход однажды перестанет работать" }
  if ($u.UserMayChangePassword) { throw 'Гость может сменить пароль — автовход сломается' }
  if ((Admins) -contains $guest) { throw 'Гость — администратор компьютера' }
  $w = Get-ItemProperty $winlogon
  if ($w.AutoAdminLogon -ne '1' -or $w.DefaultUserName -ne $guest -or $w.DefaultDomainName -ne $env:COMPUTERNAME) { throw "Автовход не настроен ($when): $($w.AutoAdminLogon) $($w.DefaultUserName) $($w.DefaultDomainName)" }
  if ($null -ne $w.DefaultPassword) { throw 'Пароль автовхода лежит в реестре открытым текстом' }
  $secret = [TilloLsa]::Secret()
  if (-not $secret) { throw "Пароль автовхода не сохранён в сейфе Windows ($when)" }
  $id = [TilloLsa]::Logon($guest, $secret)
  if (-not ($id.Groups | Where-Object { $_.Value -eq 'S-1-5-32-545' })) { throw 'Гость не в группе «Пользователи»' }
  # Ставится, только если значения не было: чужую настройку установщик не меняет
  if ($null -eq (Get-ItemProperty $policy).EnableFirstLogonAnimation) { throw 'Экран первого входа не выключен — при автовходе на нём некому отвечать' }
  if ($null -eq (Get-ItemProperty 'HKLM:\Software\Policies\Microsoft\Edge' -ErrorAction SilentlyContinue).HideFirstRunExperience) { throw 'Мастер первого запуска Edge не выключен' }
  $secret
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
if (Get-LocalUser -Name $guest -ErrorAction SilentlyContinue) { throw 'Учётная запись гостя создана без --guest' }

# Учётная запись гостя и автовход; повторная установка (обновление) меняет пароль, автовход продолжает работать
Tillo $Exe '--install --guest'
$first = GuestReady 'после установки'
Tillo $Exe '--install --guest'
if ((GuestReady 'после обновления') -eq $first) { throw 'Пароль гостя не сменился при обновлении' }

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
# Автовход выключен, пароль из сейфа убран, учётная запись гостя осталась (в ней сохранения игр)
if ((Get-ItemProperty $winlogon).AutoAdminLogon -ne '0') { throw 'Удаление не выключило автовход гостя' }
if ([TilloLsa]::Secret()) { throw 'Пароль автовхода остался в сейфе Windows' }
if (-not (Get-LocalUser -Name $guest -ErrorAction SilentlyContinue)) { throw 'Удаление стёрло учётную запись гостя — в ней сохранения игр' }

# Чужая учётная запись с тем же именем (без нашей пометки): установщик её не трогает и говорит об этом
Remove-LocalUser -Name $guest
$foreignPwd = 'Foreign-Pass-12345!'
New-LocalUser -Name $guest -Password (ConvertTo-SecureString $foreignPwd -AsPlainText -Force) -Description 'чужая' | Out-Null
$p = Start-Process -FilePath $Exe -ArgumentList '--install --guest' -Wait -PassThru
if ($p.ExitCode -ne 3) { throw "Установка поверх чужой учётной записи: код $($p.ExitCode), ожидали 3" }
$last = Get-Content (Join-Path $data 'install.log') -Tail 1 -Encoding UTF8
if ($last -notmatch 'создана не установщиком') { throw "В журнале не сказано, почему не создана учётная запись гостя: $last" }
[TilloLsa]::Logon($guest, $foreignPwd) | Out-Null
if ((Get-ItemProperty $winlogon).AutoAdminLogon -eq '1') { throw 'Автовход включён в чужую учётную запись' }
Tillo $installed '--uninstall'
Remove-LocalUser -Name $guest
Remove-ItemProperty -Path $run -Name $probe
Write-Output 'Установщик TilloPc.exe: установка, учётная запись гостя с автовходом, права папки, обновление на ходу, сброс подключения, удаление — в порядке'
