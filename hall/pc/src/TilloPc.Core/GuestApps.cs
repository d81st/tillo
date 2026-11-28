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
          var path = ImagePath(p);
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

  /**
   * Путь к программе. На Windows — QueryFullProcessImageName: работает сразу после запуска (список модулей,
   * из которого берёт путь MainModule, в первые миллисекунды ещё не готов) и для программ с повышенными правами
   */
  internal static string? ImagePath(Process p)
  {
    if (OperatingSystem.IsWindows())
    {
      var h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, p.Id);
      if (h == IntPtr.Zero) return null;
      try
      {
        var buf = new char[1024];
        var len = buf.Length;
        return QueryFullProcessImageName(h, 0, buf, ref len) ? new string(buf, 0, len) : null;
      }
      finally
      {
        CloseHandle(h);
      }
    }
    try
    {
      return p.MainModule?.FileName;
    }
    catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or NotSupportedException)
    {
      return null;
    }
  }

  [System.Runtime.InteropServices.DllImport("kernel32.dll", SetLastError = true)]
  private static extern IntPtr OpenProcess(uint access, bool inherit, int pid);

  [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
  private static extern bool QueryFullProcessImageName(IntPtr process, int flags, char[] name, ref int size);

  [System.Runtime.InteropServices.DllImport("kernel32.dll")]
  private static extern bool CloseHandle(IntPtr handle);

  /**
   * Запуск только из списка: закрыть сразу то, что запущено за сессию и не разрешено (allowed — по пути к программе).
   * Возвращает закрытое: название и путь — кассе и гостю
   */
  public static IReadOnlyList<(string Name, string Path)> Enforce(DateTimeOffset since, Func<string, bool> allowed, Func<Process, bool>? only = null)
  {
    var me = Environment.ProcessId;
    var session = Process.GetCurrentProcess().SessionId;
    var sinceUtc = since.UtcDateTime - Slack;
    var closed = new List<(string, string)>();
    foreach (var p in Process.GetProcesses())
    {
      using (p)
      {
        try
        {
          if (p.Id == me || p.SessionId != session || (only is not null && !only(p))) continue;
          if (p.ProcessName.StartsWith("TilloPc", StringComparison.OrdinalIgnoreCase)) continue;
          if (p.StartTime.ToUniversalTime() < sinceUtc) continue;
          var path = ImagePath(p);
          if (path is null || allowed(path)) continue;
          p.Kill(entireProcessTree: true);
          closed.Add((p.ProcessName, path));
        }
        catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException or NotSupportedException)
        {
          // Уже завершилась или не наша
        }
      }
    }
    return closed;
  }

  private static bool Alive(Process p)
  {
    try { return !p.HasExited; } catch (InvalidOperationException) { return false; }
  }

  private static string Norm(string p) => Path.GetFullPath(p).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
}
