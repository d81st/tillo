using System.Diagnostics;
using TilloPc.Core;

namespace TilloPc.App;

internal static class Program
{
  [STAThread]
  private static int Main(string[] args)
  {
    // Профиль Windows и проверка готовности — командами, отчёт в файл (ProfileCli)
    if (ProfileCli.Wants(args)) return ProfileCli.Run(args);
    // Установка одним файлом: двойной щелчок — окно установки; команды — сама работа от имени администратора
    switch (KioskInstall.Parse(args))
    {
      case SetupCommand.Setup:
        ApplicationConfiguration.Initialize();
        Application.Run(new SetupForm());
        return 0;
      case SetupCommand.Install or SetupCommand.Uninstall or SetupCommand.ResetPairing or SetupCommand.ApplyUpdate:
        return Installer.Run(KioskInstall.Parse(args), args);
    }
    if (args.Any(a => a.Equals("--watch", StringComparison.OrdinalIgnoreCase))) return Watch(args);
    var o = Options.Parse(args);
    if (o.Kiosk) Installer.CleanupOldExe();
    var log = new Log(Path.Combine(o.DataPath(), "pc.log"));
    // В рабочем режиме программа одна на компьютер
    using var single = new Mutex(true, o.Kiosk ? @"Global\TilloPc" : $@"Local\TilloPcTraining", out var first);
    if (!first) return 1;

    Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
    Application.ThreadException += (_, e) => log.Write($"Ошибка: {e.Exception}");
    AppDomain.CurrentDomain.UnhandledException += (_, e) => log.Write($"Сбой: {e.ExceptionObject}");
    ApplicationConfiguration.Initialize();
    log.Write($"Запуск {(o.Kiosk ? "в рабочем режиме" : $"в учебном режиме, ПК: {o.Count}")}");
    Application.Run(new HallContext(o, log));
    if (o.Kiosk && SignOut.Requested)
    {
      log.Write("Выход из учётной записи Windows по ПИНу администратора");
      SignOut.Now();
    }
    return KioskShield.AdminExitCode;
  }

  /**
   * Сторож рабочего режима: программа упала или её сняли — через две секунды она снова на экране.
   * Выход по ПИН (код 0) сторож не поднимает: администратор чинит компьютер до следующего входа в Windows.
   */
  private static int Watch(string[] args)
  {
    var childArgs = args.Where(a => !a.Equals("--watch", StringComparison.OrdinalIgnoreCase)).ToList();
    if (!childArgs.Any(a => a.Equals("--kiosk", StringComparison.OrdinalIgnoreCase))) childArgs.Add("--kiosk");
    var log = new Log(Path.Combine(Options.Parse(childArgs.ToArray()).DataPath(), "pc.log"));
    using var single = new Mutex(true, @"Global\TilloPcWatch", out var first);
    if (!first) return 1;
    var exe = Environment.ProcessPath;
    if (string.IsNullOrEmpty(exe)) return 1;
    while (true)
    {
      int code;
      try
      {
        using var child = Process.Start(new ProcessStartInfo(exe, childArgs) { UseShellExecute = false });
        if (child is null) return 1;
        child.WaitForExit();
        code = child.ExitCode;
      }
      catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception)
      {
        log.Write($"Сторож не запустил программу: {e.Message}");
        return 1;
      }
      log.Write($"Программа завершилась с кодом {code}");
      if (!KioskShield.RestartAfter(code)) return KioskShield.AdminExitCode;
      Thread.Sleep(TimeSpan.FromSeconds(2));
    }
  }
}

/** Все «ПК» программы. Учебный режим заканчивается, когда закрыты все окна */
internal sealed class HallContext : ApplicationContext
{
  private readonly List<PcHost> _hosts = [];
  private int _open;

  public HallContext(Options o, Log log)
  {
    for (var i = 1; i <= o.Count; i++)
    {
      var host = new PcHost(o, i, log);
      host.Closed += () =>
      {
        if (--_open == 0) ExitThread();
      };
      _hosts.Add(host);
      _open++;
      host.Start();
    }
  }

  protected override void ExitThreadCore()
  {
    foreach (var h in _hosts) h.DisposeAsync().AsTask().Wait(TimeSpan.FromSeconds(2));
    base.ExitThreadCore();
  }
}

/** Журнал программы — рядом с настройками; больше 1 МБ — начинается заново */
internal sealed class Log(string path)
{
  private readonly object _gate = new();

  public void Write(string text)
  {
    try
    {
      lock (_gate)
      {
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        if (File.Exists(path) && new FileInfo(path).Length > 1_000_000) File.Move(path, path + ".old", overwrite: true);
        File.AppendAllText(path, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {text}{Environment.NewLine}");
      }
    }
    catch (IOException)
    {
      // Журнал не должен ронять программу
    }
  }
}

/**
 * Выход из учётной записи Windows (администратор выбрал «Выйти и сменить пользователя»): Windows показывает
 * экран входа, администратор входит своей учётной записью. Автовход в гостя при этом не срабатывает —
 * он только при включении компьютера.
 */
internal static class SignOut
{
  public static bool Requested { get; set; }

  public static void Now()
  {
    if (!OperatingSystem.IsWindows()) return;
    // EWX_LOGOFF, причина — «плановое, приложение: обслуживание»
    ExitWindowsEx(0, 0x80000000 | 0x00040000 | 0x00000001);
  }

  [System.Runtime.InteropServices.DllImport("user32.dll")]
  private static extern bool ExitWindowsEx(uint flags, uint reason);
}
