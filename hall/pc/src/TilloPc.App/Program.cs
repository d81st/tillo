namespace TilloPc.App;

internal static class Program
{
  [STAThread]
  private static int Main(string[] args)
  {
    var o = Options.Parse(args);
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
    return 0;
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
