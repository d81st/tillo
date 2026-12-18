; Установщик кассы Tillo для ПК-клуба (компьютер администратора) — один файл Tillo-Kassa-Setup.exe.
; Собирает сборка на Windows (build-kassa.ps1): TilloKassa.exe — один файл: движок Node.js, касса и экран кассы внутри.
; Ставить ничего заранее не нужно.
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
UninstallDisplayIcon={app}\TilloKassa.exe
CloseApplications=no
SetupLogging=yes

[Languages]
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"

[Tasks]
Name: "desktopicon"; Description: "Ярлык «Касса Tillo» на рабочем столе"
Name: "privatenet"; Description: "Сделать сеть клуба «Частной» (иначе компьютеры зала могут не увидеть кассу)"

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
; Экран кассы — отдельным окном приложения (Edge есть в Windows 10 и 11): без вкладок и адресной строки. Нет Edge — обычный ярлык-ссылка
Name: "{commondesktop}\Касса Tillo"; Filename: "{code:EdgePath}"; Parameters: "--app=http://localhost:4780 --window-size=1440,900"; IconFilename: "{app}\TilloKassa.exe"; Tasks: desktopicon; Check: HasEdge
Name: "{commonprograms}\Касса Tillo"; Filename: "{code:EdgePath}"; Parameters: "--app=http://localhost:4780 --window-size=1440,900"; IconFilename: "{app}\TilloKassa.exe"; Check: HasEdge

[INI]
Filename: "{commondesktop}\Касса Tillo.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:4780"; Tasks: desktopicon; Check: not HasEdge
Filename: "{commonprograms}\Касса Tillo.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:4780"; Check: not HasEdge

[InstallDelete]
; Прежняя ссылка-ярлык: вместо неё теперь окно приложения
Type: files; Name: "{commondesktop}\Касса Tillo.url"; Check: HasEdge
Type: files; Name: "{commonprograms}\Касса Tillo.url"; Check: HasEdge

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

function EdgePath(Param: String): String;
begin
  Result := ExpandConstant('{commonpf32}\Microsoft\Edge\Application\msedge.exe');
  if not FileExists(Result) then Result := ExpandConstant('{commonpf64}\Microsoft\Edge\Application\msedge.exe');
end;

function HasEdge: Boolean;
begin
  Result := FileExists(EdgePath(''));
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
