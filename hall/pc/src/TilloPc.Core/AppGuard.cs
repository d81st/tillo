namespace TilloPc.Core;

/**
 * Запуск только из списка (настройка кассы): что гостю можно запускать во время сессии.
 * Можно: игры из списка кассы (их папки), Steam (сам клиент — но не чужие игры в steamapps), Epic Games Launcher,
 * WebView2 (на нём работают окна лаунчеров), программы и папки, разрешённые в кассе, программы Windows и сама Tillo.
 * Нельзя даже из папки Windows: командная строка, PowerShell, редактор реестра и подобное — через них обходят запрет.
 */
public sealed class AppGuard
{
  /** Средства Windows, через которые запускают что угодно — гостю не нужны */
  public static readonly HashSet<string> DeniedSystem = new(StringComparer.OrdinalIgnoreCase)
  {
    "cmd.exe", "powershell.exe", "pwsh.exe", "powershell_ise.exe", "wt.exe", "regedit.exe", "reg.exe", "mmc.exe",
    "wscript.exe", "cscript.exe", "mshta.exe", "msconfig.exe", "certutil.exe", "bitsadmin.exe", "wmic.exe",
    "schtasks.exe", "net.exe", "net1.exe", "sc.exe", "taskkill.exe", "control.exe",
  };

  private readonly string[] _dirs;
  private readonly HashSet<string> _files;
  private readonly string? _steam;
  private readonly string _windows;

  /**
   * windowsDir — папка Windows; allowedDirs — папки игр из списка, лаунчеров, Tillo и разрешённые в кассе;
   * allowedFiles — разрешённые в кассе программы; steamDir — Steam: клиент можно, steamapps — только игры из списка
   */
  public AppGuard(string windowsDir, IEnumerable<string> allowedDirs, IEnumerable<string> allowedFiles, string? steamDir)
  {
    _windows = Norm(windowsDir);
    _dirs = allowedDirs.Where(d => d.Length > 0).Select(Norm).Distinct(StringComparer.OrdinalIgnoreCase).ToArray();
    _files = new HashSet<string>(allowedFiles.Where(f => f.Length > 0).Select(Norm), StringComparer.OrdinalIgnoreCase);
    _steam = steamDir is { Length: > 0 } ? Norm(steamDir) : null;
  }

  /** Правила для этого компьютера: из настроек кассы и того, где здесь стоят игры */
  public static AppGuard For(IEnumerable<GameEntry> games, IEnumerable<string> allowedApps, GameLibrary? library, GameRoots roots)
  {
    var dirs = new List<string>();
    var files = new List<string>();
    foreach (var a in allowedApps)
    {
      if (a.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) files.Add(a);
      else dirs.Add(a);
    }
    if (library is not null) dirs.AddRange(library.AllowedDirs(games));
    if (Path.GetDirectoryName(Environment.ProcessPath) is { Length: > 0 } own) dirs.Add(own);
    foreach (var pf in new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles })
    {
      var root = Environment.GetFolderPath(pf);
      if (root.Length == 0) continue;
      dirs.Add(Path.Combine(root, "Epic Games", "Launcher"));
      dirs.Add(Path.Combine(root, "Epic Games", "Epic Online Services"));
      dirs.Add(Path.Combine(root, "Microsoft", "EdgeWebView"));
    }
    return new AppGuard(Environment.GetFolderPath(Environment.SpecialFolder.Windows), dirs, files, roots.SteamDir);
  }

  public bool IsAllowed(string path)
  {
    var full = Norm(path);
    if (DeniedSystem.Contains(Path.GetFileName(full))) return false;
    if (Under(full, _windows)) return true;
    if (_files.Contains(full)) return true;
    if (_dirs.Any(d => Under(full, d))) return true;
    // Steam: сам клиент и его помощники — да; игры в steamapps — только из списка (их папки — в _dirs)
    return _steam is not null && Under(full, _steam) && !Under(full, Path.Combine(_steam, "steamapps"));
  }

  private static bool Under(string full, string dir) => dir.Length > 0 && full.StartsWith(dir + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase);

  private static string Norm(string p)
  {
    try
    {
      return Path.GetFullPath(p).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
    }
    catch (Exception e) when (e is ArgumentException or NotSupportedException or PathTooLongException)
    {
      return p;
    }
  }
}
