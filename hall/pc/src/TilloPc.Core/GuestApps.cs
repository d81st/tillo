using System.Diagnostics;

namespace TilloPc.Core;

/** Что закрыли после гостя; Aborted — сел новый гость, его программы не трогаем */
public sealed record AppsReport(int Asked, int Killed, bool Aborted, IReadOnlyList<string> Names);

/**
 * После сессии закрыть игры и программы, которые гость запустил: иначе игра остаётся открытой под экраном блокировки,
 * и следующий гость попадает в неё. Закрываем только запущенное за сессию в этом сеансе Windows — драйверы,
 * Steam с автозапуском и прочее, что работало до гостя, остаётся. Системные программы Windows и сама Tillo — никогда.
 * Сначала просим закрыться (игра может сохраниться), через несколько секунд — закрываем принудительно.
 */
public static class GuestApps
{
  /** Запас на расхождение часов: программа гостя не может стартовать раньше сессии — экран был закрыт */
  private static readonly TimeSpan Slack = TimeSpan.FromSeconds(2);

  /** Папки, программы из которых не закрываем: Windows и папка самой программы */
  public static IReadOnlyList<string> Protected()
  {
    var list = new List<string>();
    var win = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
    if (win.Length > 0) list.Add(win);
    if (Path.GetDirectoryName(Environment.ProcessPath) is { Length: > 0 } own) list.Add(own);
    return list;
  }

  /** Закрывать ли эту программу */
  public static bool ShouldClose(string name, string? path, DateTime startUtc, DateTime sinceUtc, IReadOnlyList<string> protectedDirs)
  {
    if (name.StartsWith("TilloPc", StringComparison.OrdinalIgnoreCase)) return false;
    if (string.IsNullOrEmpty(path) || startUtc < sinceUtc - Slack) return false;
    var full = Norm(path);
    return !protectedDirs.Any(d => d.Length > 0 && full.StartsWith(Norm(d) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase));
  }

  /**
   * Закрыть. stillFree — компьютер всё ещё свободен (перед принудительным закрытием проверяем снова).
   * only — для проверок: какие процессы вообще рассматривать (в программе — все в этом сеансе Windows)
   */
  public static AppsReport Close(DateTimeOffset since, IReadOnlyList<string> protectedDirs, Func<bool> stillFree,
    Func<Process, bool>? only = null, TimeSpan? grace = null, Action<string>? log = null)
  {
    if (!stillFree()) return new AppsReport(0, 0, true, []);
    var me = Environment.ProcessId;
    var session = Process.GetCurrentProcess().SessionId;
    var sinceUtc = since.UtcDateTime;
    var targets = new List<Process>();
    foreach (var p in Process.GetProcesses())
    {
      var keep = false;
      try
      {
        if (p.Id != me && p.SessionId == session && (only is null || only(p)))
        {
          string? path;
          try { path = p.MainModule?.FileName; } catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or NotSupportedException) { path = null; }
          keep = ShouldClose(p.ProcessName, path, p.StartTime.ToUniversalTime(), sinceUtc, protectedDirs);
        }
      }
      catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or NotSupportedException)
      {
        // Чужой или уже завершившийся процесс — не наш
      }
      if (keep) targets.Add(p);
      else p.Dispose();
    }
    if (targets.Count == 0) return new AppsReport(0, 0, false, []);
    var names = targets.Select(p => p.ProcessName).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
    try
    {
      foreach (var p in targets)
      {
        try { p.CloseMainWindow(); } catch (InvalidOperationException) { }
      }
      var deadline = DateTime.UtcNow + (grace ?? TimeSpan.FromSeconds(3));
      while (DateTime.UtcNow < deadline && targets.Any(Alive)) Thread.Sleep(100);
      if (!stillFree())
      {
        log?.Invoke("Закрытие программ гостя прервано: сел новый гость");
        return new AppsReport(targets.Count, 0, true, names);
      }
      var killed = 0;
      foreach (var p in targets.Where(Alive))
      {
        try
        {
          p.Kill(entireProcessTree: true);
          p.WaitForExit(3000);
          killed++;
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or NotSupportedException)
        {
        }
      }
      log?.Invoke($"Закрыты программы гостя: {string.Join(", ", names)}{(killed > 0 ? $" (принудительно: {killed})" : "")}");
      return new AppsReport(targets.Count, killed, false, names);
    }
    finally
    {
      foreach (var p in targets) p.Dispose();
    }
  }

  private static bool Alive(Process p)
  {
    try { return !p.HasExited; } catch (InvalidOperationException) { return false; }
  }

  private static string Norm(string p) => Path.GetFullPath(p).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
}
