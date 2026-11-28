using System.Diagnostics;
using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace TilloPc.Core;

/** Когда сессия закончилась и с какого момента считать файлы гостя новыми */
public sealed record CleanupRequest(DateTimeOffset Since, bool Accounts, bool CloseApps = true);

/** Что получилось: сколько удалено и сколько не удалось (файл занят и т. п.); Aborted — сел новый гость, остальное — после него */
public sealed record CleanupReport(int Removed, int Failed, bool Aborted, IReadOnlyList<string> Apps)
{
  public bool Ok => !Aborted;
}

/** Папки учётной записи, в которой идёт очистка */
public sealed record CleanupRoots(string Profile, string LocalAppData, string RoamingAppData, string Temp, string? SteamDir)
{
  public string Desktop => Path.Combine(Profile, "Desktop");
  public string Downloads => Path.Combine(Profile, "Downloads");
  public string Recent => Path.Combine(RoamingAppData, "Microsoft", "Windows", "Recent");

  /** Папки текущего пользователя Windows */
  public static CleanupRoots Current()
  {
    string? steam = null;
    if (OperatingSystem.IsWindows())
    {
      using var key = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam");
      if (key?.GetValue("SteamPath") is string p && p.Length > 0) steam = Path.GetFullPath(p.Replace('/', '\\'));
    }
    return new CleanupRoots(
      Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
      Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
      Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
      Path.GetTempPath(),
      steam);
  }
}

/** Приложение, за которым стираем: что закрыть, какие папки и файлы удалить, какие значения реестра (HKCU) убрать */
public sealed record CleanupTarget(string App, string[] Processes, string[] Dirs, string[] Files, (string Key, string Value)[] Registry)
{
  public CleanupTarget(string app, string[] processes, params string[] dirs) : this(app, processes, dirs, [], []) { }
}

/**
 * Очистка после гостя — в учётной записи «Гость клуба» (её создаёт установщик), после каждой сессии.
 * Всегда: браузеры (вход на сайты, пароли, история), Telegram, Discord, WhatsApp, новые файлы на рабочем столе,
 * в загрузках и во временной папке, недавние файлы, корзина. С настройкой кассы «выходить из игровых аккаунтов» —
 * ещё Steam, Epic, Battle.net, Riot, EA и сохранённые учётные данные Windows.
 * Никогда: «Документы», «Сохранённые игры» (сохранения игр), сами программы и игры, файлы, бывшие до сессии.
 * Всё удаляемое — только внутри профиля гостя (и один файл со списком аккаунтов в папке Steam).
 */
public static class CleanupPlan
{
  public static IReadOnlyList<CleanupTarget> For(CleanupRoots r, bool accounts)
  {
    string L(params string[] p) => Path.Combine([r.LocalAppData, .. p]);
    string R(params string[] p) => Path.Combine([r.RoamingAppData, .. p]);
    var list = new List<CleanupTarget>
    {
      new("Google Chrome", ["chrome"], L("Google", "Chrome", "User Data")),
      new("Microsoft Edge", ["msedge"], L("Microsoft", "Edge", "User Data")),
      new("Яндекс Браузер", ["browser"], L("Yandex", "YandexBrowser", "User Data")),
      new("Opera", ["opera"], R("Opera Software", "Opera Stable"), R("Opera Software", "Opera GX Stable"),
        L("Opera Software", "Opera Stable"), L("Opera Software", "Opera GX Stable")),
      new("Firefox", ["firefox"], R("Mozilla", "Firefox"), L("Mozilla", "Firefox")),
      new("Brave", ["brave"], L("BraveSoftware", "Brave-Browser", "User Data")),
      // Telegram установлен в эту же папку — удаляем только данные входа (tdata), не саму программу
      new("Telegram", ["Telegram"], R("Telegram Desktop", "tdata")),
      new("Discord", ["Discord"], R("discord")),
      new("WhatsApp", ["WhatsApp"], L("Packages", "5319275A.WhatsAppDesktop_cv1g1gvanyjgm", "LocalState")),
    };
    if (!accounts) return list;
    list.Add(new CleanupTarget("Steam", ["steam", "steamwebhelper"],
      [L("Steam", "htmlcache")],
      [L("Steam", "local.vdf"), .. r.SteamDir is { } steam ? new[] { Path.Combine(steam, "config", "loginusers.vdf") } : []],
      [(@"Software\Valve\Steam", "AutoLoginUser"), (@"Software\Valve\Steam", "RememberPassword")]));
    list.Add(new CleanupTarget("Epic Games", ["EpicGamesLauncher", "EpicWebHelper"], L("EpicGamesLauncher", "Saved")));
    list.Add(new CleanupTarget("Battle.net", ["Battle.net"], R("Battle.net"), L("Battle.net")));
    list.Add(new CleanupTarget("Riot", ["RiotClientServices", "RiotClientUx", "RiotClientUxRender"], L("Riot Games", "Riot Client", "Data")));
    list.Add(new CleanupTarget("EA", ["EADesktop"], L("Electronic Arts", "EA Desktop")));
    return list;
  }

  /**
   * Можно ли это удалять: только внутри профиля гостя, и не сами «Документы», «Сохранённые игры», корни AppData
   * или профиль целиком. Исключение — файл со списком аккаунтов Steam (loginusers.vdf) в папке Steam.
   */
  public static bool IsSafe(string path, CleanupRoots r)
  {
    var full = Norm(path);
    if (r.SteamDir is { } steam && full.Equals(Norm(Path.Combine(steam, "config", "loginusers.vdf")), StringComparison.OrdinalIgnoreCase)) return true;
    var profile = Norm(r.Profile);
    if (!full.StartsWith(profile + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) return false;
    string[] never = [r.Profile, r.LocalAppData, r.RoamingAppData, r.Desktop, r.Downloads, r.Temp,
      Path.Combine(r.Profile, "Documents"), Path.Combine(r.Profile, "Saved Games"), Path.Combine(r.Profile, "AppData")];
    if (never.Any(n => full.Equals(Norm(n), StringComparison.OrdinalIgnoreCase))) return false;
    string[] inside = [Path.Combine(r.Profile, "Documents"), Path.Combine(r.Profile, "Saved Games")];
    return !inside.Any(n => full.StartsWith(Norm(n) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase));
  }

  private static string Norm(string p) => Path.GetFullPath(p).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
}

/**
 * Сама очистка. system: закрывать программы, реестр, учётные данные и корзину Windows (в проверках — без этого).
 * slack — запас для «появилось за сессию» на расхождение часов файловой системы (по умолчанию минута)
 */
public sealed class GuestCleaner(CleanupRoots roots, bool system, Action<string>? log = null, TimeSpan? slack = null)
{
  private readonly TimeSpan _slack = slack ?? TimeSpan.FromMinutes(1);

  private int _removed;
  private int _failed;

  /** stillFree: компьютер всё ещё свободен (не сел новый гость) — иначе программы не закрываем, очистка — после него */
  public CleanupReport Run(CleanupRequest req, Func<bool> stillFree)
  {
    var targets = CleanupPlan.For(roots, req.Accounts);
    var apps = new List<string>();
    if (system)
    {
      if (!stillFree()) return new CleanupReport(0, 0, true, []);
      foreach (var t in targets) Close(t.Processes);
    }
    foreach (var t in targets)
    {
      var before = _removed;
      foreach (var d in t.Dirs) DeleteDir(d);
      foreach (var f in t.Files) DeleteFile(f);
      if (system && OperatingSystem.IsWindows())
      {
        foreach (var (key, value) in t.Registry)
        {
          using var k = Registry.CurrentUser.OpenSubKey(key, writable: true);
          if (k?.GetValue(value) is null) continue;
          k.DeleteValue(value, throwOnMissingValue: false);
          _removed++;
        }
      }
      if (_removed > before) apps.Add(t.App);
    }
    // Новое за сессию: рабочий стол, загрузки, временная папка. Что было до гостя (ярлыки игр и т. п.) — остаётся
    var since = req.Since.UtcDateTime - _slack;
    foreach (var dir in new[] { roots.Desktop, roots.Downloads, roots.Temp }) DeleteNewIn(dir, since);
    ClearRecent();
    if (system && OperatingSystem.IsWindows())
    {
      if (req.Accounts) _removed += WindowsCredentials.DeleteAll();
      EmptyRecycleBin();
    }
    log?.Invoke($"Очистка после гостя: удалено {_removed}, не удалось {_failed}{(apps.Count > 0 ? $"; {string.Join(", ", apps)}" : "")}");
    return new CleanupReport(_removed, _failed, false, apps);
  }

  private static void Close(string[] names)
  {
    var mine = Process.GetCurrentProcess().SessionId;
    foreach (var name in names)
    {
      foreach (var p in Process.GetProcessesByName(name))
      {
        using (p)
        {
          try
          {
            if (p.SessionId != mine) continue;
            p.Kill(entireProcessTree: true);
            p.WaitForExit(5000);
          }
          catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception or NotSupportedException)
          {
          }
        }
      }
    }
  }

  private void DeleteDir(string dir)
  {
    if (!Directory.Exists(dir) || !CleanupPlan.IsSafe(dir, roots)) return;
    // Два захода: только что закрытая программа может ещё держать файлы долю секунды
    for (var attempt = 0; attempt < 2; attempt++)
    {
      try
      {
        Directory.Delete(dir, recursive: true);
        _removed++;
        return;
      }
      catch (Exception e) when (e is IOException or UnauthorizedAccessException)
      {
        if (attempt == 0) Thread.Sleep(500);
      }
    }
    // Не удалилось целиком (что-то занято) — удаляем всё, что можно, по одному
    DeleteContents(dir);
  }

  private void DeleteContents(string dir)
  {
    try
    {
      foreach (var f in Directory.EnumerateFiles(dir, "*", SearchOption.AllDirectories)) DeleteFile(f, count: false);
      foreach (var d in Directory.EnumerateDirectories(dir, "*", SearchOption.AllDirectories).OrderByDescending(x => x.Length))
      {
        try { Directory.Delete(d); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
      }
      _removed++;
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
      _failed++;
    }
  }

  private void DeleteFile(string file) => DeleteFile(file, count: true);

  private void DeleteFile(string file, bool count)
  {
    if (!File.Exists(file) || !CleanupPlan.IsSafe(file, roots)) return;
    try
    {
      File.SetAttributes(file, FileAttributes.Normal);
      File.Delete(file);
      if (count) _removed++;
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
      _failed++;
    }
  }

  /** Папки и файлы верхнего уровня, созданные после since. Во временной папке — не трогаем распакованную .NET (сама программа) */
  private void DeleteNewIn(string dir, DateTime sinceUtc)
  {
    if (!Directory.Exists(dir)) return;
    IEnumerable<FileSystemInfo> entries;
    try
    {
      entries = new DirectoryInfo(dir).EnumerateFileSystemInfos().ToList();
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
      return;
    }
    foreach (var e in entries)
    {
      if (e.Name.Equals(".net", StringComparison.OrdinalIgnoreCase) || e.Name.Equals("desktop.ini", StringComparison.OrdinalIgnoreCase)) continue;
      if (e.CreationTimeUtc < sinceUtc) continue;
      if (e is DirectoryInfo d) DeleteDir(d.FullName);
      else DeleteFile(e.FullName);
    }
  }

  /** Недавние файлы и списки переходов на панели задач */
  private void ClearRecent()
  {
    if (!Directory.Exists(roots.Recent)) return;
    try
    {
      foreach (var f in Directory.EnumerateFiles(roots.Recent, "*", SearchOption.AllDirectories))
      {
        if (!Path.GetFileName(f).Equals("desktop.ini", StringComparison.OrdinalIgnoreCase)) DeleteFile(f);
      }
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
    }
  }

  private static void EmptyRecycleBin()
  {
    // Без вопросов, без окна прогресса и без звука; пустая корзина — не ошибка
    try { SHEmptyRecycleBin(IntPtr.Zero, null, 0x1 | 0x2 | 0x4); } catch (DllNotFoundException) { }
  }

  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  private static extern int SHEmptyRecycleBin(IntPtr hwnd, string? root, uint flags);
}

/** Сохранённые учётные данные Windows этого пользователя (Диспетчер учётных данных): там токены входа многих программ */
internal static class WindowsCredentials
{
  public static int DeleteAll()
  {
    if (!CredEnumerate(null, 0, out var count, out var list)) return 0;
    var removed = 0;
    try
    {
      for (var i = 0; i < count; i++)
      {
        var cred = Marshal.PtrToStructure<CREDENTIAL>(Marshal.ReadIntPtr(list, i * IntPtr.Size));
        if (cred.TargetName is { } target && CredDelete(target, cred.Type, 0)) removed++;
      }
    }
    finally
    {
      CredFree(list);
    }
    return removed;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct CREDENTIAL
  {
    public uint Flags;
    public uint Type;
    public string? TargetName;
    public string? Comment;
    public long LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public string? TargetAlias;
    public string? UserName;
  }

  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredEnumerate(string? filter, uint flags, out int count, out IntPtr credentials);

  [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CredDelete(string target, uint type, uint flags);

  [DllImport("advapi32.dll")]
  private static extern void CredFree(IntPtr buffer);
}
