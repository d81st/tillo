namespace TilloPc.Core;

/**
 * Установка программы на игровой ПК — одним файлом TilloPc.exe, без PowerShell.
 * Здесь всё, что не зависит от Windows: что разобрать в аргументах, какие значения реестра писать и как сказать
 * о результате. Сами записи в реестр и файлы делает окно установки (TilloPc.App/Installer.cs) — и проверяет
 * сборка на Windows (scripts/check-installer.ps1).
 *
 *   TilloPc.exe                    окно установки: «Установить», «Забыть подключение», «Удалить», учебный режим
 *   TilloPc.exe --install          установить или обновить (от имени администратора)
 *   TilloPc.exe --uninstall        удалить: запреты, автозапуск, папку программы; подключение к кассе остаётся
 *   TilloPc.exe --reset-pairing    забыть подключение к кассе (в кассе потом — «Новый код»)
 *   --parent <pid>                 окно установки, которое попросило права администратора: его не закрывать
 */
public enum SetupCommand
{
  /** Обычный запуск: рабочий или учебный режим по остальным аргументам */
  Run,
  /** Без аргументов — окно установки */
  Setup,
  Install,
  Uninstall,
  ResetPairing,
}

public static class KioskInstall
{
  public const string PolicyKey = @"Software\Microsoft\Windows\CurrentVersion\Policies\System";
  public const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
  public const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\TilloPc";
  public const string ValueName = "TilloPc";
  public const string DisplayName = "Tillo PC — программа игрового компьютера";
  public const string Publisher = "Tillo";

  /**
   * Запреты на весь компьютер (значение 1): диспетчер задач, блокировка, смена пароля, смена пользователя, выход.
   * На весь компьютер, а не одному пользователю: иначе гость со второй учётной записи открывает диспетчер задач.
   */
  public static readonly string[] Policies = ["DisableTaskMgr", "DisableLockWorkstation", "DisableChangePassword", "HideFastUserSwitching", "NoLogoff"];

  public const int ExitOk = 0;
  public const int ExitNeedsAdmin = 2;
  public const int ExitFailed = 3;
  public const int ExitNotWindows = 4;
  /** Пользователь отказался в окне Windows «Разрешить изменения?» */
  public const int ExitCancelled = 1223;

  public static SetupCommand Parse(string[] args)
  {
    if (args.Length == 0) return SetupCommand.Setup;
    foreach (var a in args)
    {
      switch (a.ToLowerInvariant())
      {
        case "--install": return SetupCommand.Install;
        case "--uninstall": return SetupCommand.Uninstall;
        case "--reset-pairing": return SetupCommand.ResetPairing;
      }
    }
    return SetupCommand.Run;
  }

  /** --parent <pid>: окно установки, которое ждёт результата */
  public static int? ParentPid(string[] args)
  {
    var i = Array.FindIndex(args, a => a.Equals("--parent", StringComparison.OrdinalIgnoreCase));
    return i >= 0 && i + 1 < args.Length && int.TryParse(args[i + 1], out var pid) ? pid : null;
  }

  /** Автозапуск при входе в Windows: рабочий режим со сторожем */
  public static string RunCommand(string exe) => $"\"{exe}\" --kiosk --watch";

  /** «Удалить» в «Программах» Windows */
  public static string UninstallCommand(string exe) => $"\"{exe}\" --uninstall";

  /** Куда ставится программа: C:\Program Files\Tillo\TilloPc.exe */
  public static string InstalledExe(string programFiles) => Path.Combine(programFiles, "Tillo", "TilloPc.exe");

  /**
   * Прежняя версия при обновлении: работающий exe не перезаписать, но переименовать можно — программа у гостя
   * доигрывает старой версией, после перезагрузки запускается новая. Старый файл удаляется при следующем запуске.
   */
  public static string OldExe(string exe) => Path.Combine(Path.GetDirectoryName(exe) ?? "", "TilloPc.old.exe");

  public static bool SameFile(string a, string b) =>
    string.Equals(Path.GetFullPath(a).TrimEnd('\\', '/'), Path.GetFullPath(b).TrimEnd('\\', '/'), StringComparison.OrdinalIgnoreCase);

  /** Что сказать в окне установки по коду завершения */
  public static string Describe(SetupCommand command, int exitCode) => (command, exitCode) switch
  {
    (_, ExitCancelled) => "Отменено: Windows не получила разрешение администратора.",
    (_, ExitNeedsAdmin) => "Нужны права администратора компьютера.",
    (_, ExitNotWindows) => "Установка — только на Windows.",
    (SetupCommand.Install, ExitOk) =>
      "Установлено. Перезагрузите компьютер и войдите учётной записью гостя: программа откроется сама, код из кассы вводите там.",
    (SetupCommand.Uninstall, ExitOk) =>
      "Удалено: запреты и автозапуск сняты. Подключение к кассе сохранено — пригодится при переустановке.",
    (SetupCommand.ResetPairing, ExitOk) =>
      "Подключение забыто. В кассе для этого компьютера нажмите «Новый код» и введите его на экране программы.",
    _ => "Не получилось — подробности в журнале C:\\ProgramData\\Tillo\\install.log.",
  };
}
