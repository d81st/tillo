; Установщик кассы Tillo для ПК-клуба (компьютер администратора) — один файл Tillo-Kassa-Setup.exe.
; Собирает сборка на Windows (build-kassa.ps1): внутри своя копия Node.js, касса одним файлом (app\kassa.mjs)
; и экран кассы (ui\dist). Ставить ничего заранее не нужно.
; После установки касса работает в фоне: планировщик Windows запускает её при включении компьютера (kassa-service.ps1).
; База, копии и журнал — в C:\ProgramData\Tillo\Kassa; удаление и обновление их не трогают.

#ifndef AppVersion
  #define AppVersion "0.1.0"
#endif
#ifndef Stage
  #define Stage "stage"
#endif

[Setup]
AppId={{6F1C4E1A-6E2B-4C8B-9B57-3B1E7D0C9A41}
AppName=Tillo Касса
AppVersion={#AppVersion}
AppVerName=Tillo Касса {#AppVersion}
AppPublisher=Tillo
DefaultDirName={autopf}\Tillo\Kassa
DisableProgramGroupPage=yes
DisableDirPage=auto
PrivilegesRequired=admin
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
OutputBaseFilename=Tillo-Kassa-Setup
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
UninstallDisplayName=Tillo Касса
UninstallDisplayIcon={app}\node\node.exe
CloseApplications=no
SetupLogging=yes

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "Ярлык «Касса Tillo» на рабочем столе"
Name: "privatenet"; Description: "Сделать сеть клуба «Частной» (иначе компьютеры зала могут не увидеть кассу)"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[INI]
Filename: "{commondesktop}\Касса Tillo.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:4780"; Tasks: desktopicon
Filename: "{commonprograms}\Касса Tillo.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:4780"

[UninstallDelete]
Type: files; Name: "{commondesktop}\Касса Tillo.url"
Type: files; Name: "{commonprograms}\Касса Tillo.url"

[Run]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\kassa-service.ps1"" -Install -BackupDir ""{code:BackupDir}"" {code:PrivateArg}"; StatusMsg: "Запускаем кассу…"; Flags: runhidden waituntilterminated
Filename: "http://localhost:4780"; Description: "Открыть экран кассы"; Flags: postinstall shellexec nowait skipifsilent

[UninstallRun]
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\kassa-service.ps1"" -Uninstall"; RunOnceId: "TilloKassaUninstall"; Flags: runhidden waituntilterminated

[Code]
var
  BackupPage: TInputDirWizardPage;

procedure InitializeWizard;
begin
  BackupPage := CreateInputDirPage(wpSelectTasks,
    'Копии базы кассы',
    'Куда касса будет каждый день сохранять копию базы',
    'Лучше выбрать второй диск или флешку, которая всегда в компьютере: если сломается основной диск, ' +
    'копия уцелеет. Хранятся последние 14 копий. Можно оставить как есть.',
    False, '');
  BackupPage.Add('');
  BackupPage.Values[0] := GetPreviousData('BackupDir', ExpandConstant('{commonappdata}\Tillo\Kassa\backups'));
end;

procedure RegisterPreviousData(PreviousDataKey: Integer);
begin
  SetPreviousData(PreviousDataKey, 'BackupDir', BackupPage.Values[0]);
end;

{ В кавычках командной строки \" — это кавычка, поэтому «D:\» передаём как «D:\.» }
function BackupDir(Param: String): String;
begin
  Result := RemoveBackslashUnlessRoot(Trim(BackupPage.Values[0]));
  if (Length(Result) > 0) and (Result[Length(Result)] = '\') then Result := Result + '.';
end;

function PrivateArg(Param: String): String;
begin
  if WizardIsTaskSelected('privatenet') then Result := '-PrivateNetwork' else Result := '';
end;

{ Обновление: работающая касса держит свои файлы — сначала её останавливаем }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Script: String;
  Code: Integer;
begin
  Script := ExpandConstant('{app}\kassa-service.ps1');
  if FileExists(Script) then
    Exec('powershell.exe', '-NoProfile -ExecutionPolicy Bypass -File "' + Script + '" -Stop', '', SW_HIDE, ewWaitUntilTerminated, Code);
  Result := '';
end;
