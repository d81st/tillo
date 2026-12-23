; Установщик кассы Tillo для ПК-клуба (компьютер администратора) — один файл Tillo-Kassa-Setup.exe.
; Собирает сборка на Windows (build-kassa.ps1): TilloKassa.exe — один файл: движок Node.js, касса и экран кассы внутри.
; Ставить ничего заранее не нужно.
; После установки касса работает в фоне: планировщик Windows запускает её при включении компьютера (kassa-service.ps1).
; База, копии и журнал — в C:\ProgramData\Tillo\Kassa; удаление и обновление их не трогают.
;
; /DRust=1 — касса на Rust: TilloKassa.exe ставит себя службой Windows сама (install, stop, remove), kassa-service.ps1 не нужен.
; Обе ставятся друг поверх друга на той же базе: перешли на Rust — можно вернуться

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
#ifndef Rust
Name: "privatenet"; Description: "Сделать сеть клуба «Частной» (иначе компьютеры зала могут не увидеть кассу)"
#endif

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
; Чем остановить прежнюю кассу: та, что стоит, может быть и другой — на Node.js или на Rust
#ifdef Rust
Source: "{#Stage}\TilloKassa.exe"; DestName: "kassa-stop.exe"; Flags: dontcopy
#else
Source: "{#Stage}\kassa-service.ps1"; Flags: dontcopy
#endif

[Icons]
; Экран кассы. С окном программы (TilloKassaApp.exe, сборка с /DWithApp, нужен WebView2 — он есть в Windows 11 и в
; обновлённой Windows 10) ярлык «Касса Tillo» открывает его, а «(в браузере)» — запасной ярлык на тот же экран в Edge:
; если окно не открывается (сломан WebView2), зал всё равно можно вести. Без окна — как раньше: Edge отдельным окном без вкладок; нет Edge — обычная ссылка
Name: "{commondesktop}\Касса Tillo"; Filename: "{app}\TilloKassaApp.exe"; Tasks: desktopicon; Check: UseApp
Name: "{commonprograms}\Касса Tillo"; Filename: "{app}\TilloKassaApp.exe"; Check: UseApp
Name: "{commonprograms}\Касса Tillo (в браузере)"; Filename: "{code:EdgePath}"; Parameters: "--app=http://localhost:4780 --window-size=1440,900"; IconFilename: "{app}\TilloKassa.exe"; Check: EdgeSpare
Name: "{commondesktop}\Касса Tillo"; Filename: "{code:EdgePath}"; Parameters: "--app=http://localhost:4780 --window-size=1440,900"; IconFilename: "{app}\TilloKassa.exe"; Tasks: desktopicon; Check: EdgeOnly
Name: "{commonprograms}\Касса Tillo"; Filename: "{code:EdgePath}"; Parameters: "--app=http://localhost:4780 --window-size=1440,900"; IconFilename: "{app}\TilloKassa.exe"; Check: EdgeOnly
; Показ владельцу клуба: живой зал с придуманными гостями (TilloKassa.exe --demo). Настоящую кассу не трогает: своя база в памяти, свой порт
Name: "{commonprograms}\Касса Tillo — показ"; Filename: "{app}\TilloKassa.exe"; Parameters: "--demo"; Flags: runminimized

[INI]
Filename: "{commondesktop}\Касса Tillo.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:4780"; Tasks: desktopicon; Check: LinkOnly
Filename: "{commonprograms}\Касса Tillo.url"; Section: "InternetShortcut"; Key: "URL"; String: "http://localhost:4780"; Check: LinkOnly

[InstallDelete]
#ifndef WithApp
; Сборка без окна программы ставится поверх сборки с ним: окно и запасной ярлык от прежней установки убираем
Type: files; Name: "{app}\TilloKassaApp.exe"
Type: files; Name: "{commonprograms}\Касса Tillo (в браузере).lnk"
#endif
#ifdef Rust
Type: files; Name: "{app}\kassa-service.ps1"
#endif
; Прежняя ссылка-ярлык: вместо неё теперь окно приложения
Type: files; Name: "{commondesktop}\Касса Tillo.url"; Check: HasEdge
Type: files; Name: "{commonprograms}\Касса Tillo.url"; Check: HasEdge

[UninstallDelete]
Type: files; Name: "{commondesktop}\Касса Tillo.url"
Type: files; Name: "{commonprograms}\Касса Tillo.url"

[Run]
#ifndef Rust
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\kassa-service.ps1"" -Install -BackupDir ""{code:BackupDir}"" {code:PrivateArg}"; StatusMsg: "Запускаем кассу…"; Flags: runhidden waituntilterminated
#endif
Filename: "{app}\TilloKassaApp.exe"; Description: "Открыть экран кассы"; Flags: postinstall nowait skipifsilent; Check: UseApp
Filename: "http://localhost:4780"; Description: "Открыть экран кассы"; Flags: postinstall shellexec nowait skipifsilent; Check: not UseApp

[UninstallRun]
#ifdef Rust
Filename: "{app}\TilloKassa.exe"; Parameters: "remove"; RunOnceId: "TilloKassaRemove"; Flags: runhidden waituntilterminated
#else
Filename: "powershell.exe"; Parameters: "-NoProfile -ExecutionPolicy Bypass -File ""{app}\kassa-service.ps1"" -Uninstall"; RunOnceId: "TilloKassaUninstall"; Flags: runhidden waituntilterminated
#endif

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

{ WebView2 (движок окна программы): ставится вместе с Edge в Windows 11 и обновлённой Windows 10, бывает и отдельно.
  Ищем по записи Edge Update (в обеих ветках реестра) и по папке установки }
function WebView2Key(Root: Integer; Path: String): Boolean;
var
  V: String;
begin
  Result := RegQueryStringValue(Root, Path + '\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}', 'pv', V) and (V <> '') and (V <> '0.0.0.0');
end;

function HasWebView2: Boolean;
begin
  Result :=
    WebView2Key(HKLM32, 'SOFTWARE\Microsoft\EdgeUpdate\Clients') or
    WebView2Key(HKLM64, 'SOFTWARE\Microsoft\EdgeUpdate\Clients') or
    WebView2Key(HKCU, 'Software\Microsoft\EdgeUpdate\Clients') or
    DirExists(ExpandConstant('{commonpf32}\Microsoft\EdgeWebView\Application')) or
    DirExists(ExpandConstant('{commonpf64}\Microsoft\EdgeWebView\Application'));
end;

{ Окно программы: есть в этом установщике и в Windows есть WebView2 }
function UseApp: Boolean;
begin
#ifdef WithApp
  Result := HasWebView2;
#else
  Result := False;
#endif
end;

function EdgeOnly: Boolean;
begin
  Result := HasEdge and not UseApp;
end;

function EdgeSpare: Boolean;
begin
  Result := HasEdge and UseApp;
end;

function LinkOnly: Boolean;
begin
  Result := not HasEdge and not UseApp;
end;

#ifndef Rust
function PrivateArg(Param: String): String;
begin
  if WizardIsTaskSelected('privatenet') then Result := '-PrivateNetwork' else Result := '';
end;
#endif

{ Обновление: работающая касса держит свои файлы — сначала её останавливаем }
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Code: Integer;
begin
  Result := '';
#ifdef Rust
  ExtractTemporaryFile('kassa-stop.exe');
  if not Exec(ExpandConstant('{tmp}\kassa-stop.exe'), 'stop', '', SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
    Result := 'Не получилось остановить работающую кассу. Перезагрузите компьютер и запустите установку ещё раз.';
#else
  ExtractTemporaryFile('kassa-service.ps1');
  Exec('powershell.exe', '-NoProfile -ExecutionPolicy Bypass -File "' + ExpandConstant('{tmp}\kassa-service.ps1') + '" -Stop -App "' + ExpandConstant('{app}') + '"', '', SW_HIDE, ewWaitUntilTerminated, Code);
#endif
end;

#ifdef Rust
{ Служба, права на папку, брандмауэр, часы и запуск — делает сама касса. Не запустилась — говорим сразу, а не когда придут гости }
procedure CurStepChanged(CurStep: TSetupStep);
var
  Code: Integer;
begin
  if CurStep <> ssPostInstall then exit;
  WizardForm.StatusLabel.Caption := 'Запускаем кассу…';
  if not Exec(ExpandConstant('{app}\TilloKassa.exe'), 'install --backups "' + BackupDir('') + '"', '', SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then
    SuppressibleMsgBox('Программа установлена, но касса не запустилась. Причина — в журнале: ' + ExpandConstant('{commonappdata}\Tillo\Kassa\logs'), mbError, MB_OK, IDOK);
end;
#endif
