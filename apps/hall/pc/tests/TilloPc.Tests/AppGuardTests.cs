using System.Diagnostics;
using TilloPc.Core;

namespace TilloPc.Tests;

/** Запуск только из списка: что можно гостю и что закрывается сразу */
public sealed class AppGuardTests : IDisposable
{
  private readonly string _root = Path.Combine(Path.GetTempPath(), "tillo-guard-" + Guid.NewGuid().ToString("N"));
  private readonly List<Process> _started = [];

  public void Dispose()
  {
    foreach (var p in _started)
    {
      try { if (!p.HasExited) p.Kill(true); } catch (InvalidOperationException) { }
      p.Dispose();
    }
    try { Directory.Delete(_root, recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
  }

  private string P(params string[] parts) => Path.Combine([_root, .. parts]);

  [Fact]
  public void Games_from_the_list_launchers_and_allowed_apps_only()
  {
    var steam = P("Steam");
    Directory.CreateDirectory(Path.Combine(steam, "steamapps"));
    File.WriteAllText(Path.Combine(steam, "steamapps", "appmanifest_730.acf"), "\"AppState\"\n{\n\t\"appid\"\t\t\"730\"\n\t\"installdir\"\t\t\"Counter-Strike Global Offensive\"\n}\n");
    var lib = new GameLibrary(new GameRoots(steam, null));
    GameEntry[] games = [new() { Id = 1, Kind = "steam", Launch = "730" }, new() { Id = 2, Kind = "exe", Launch = P("Games", "Minecraft", "Minecraft.exe") }];
    var dirs = lib.AllowedDirs(games).Concat([P("Program Files", "Discord")]);
    var guard = new AppGuard(P("Windows"), dirs, [P("Program Files", "Google", "Chrome", "chrome.exe")], steam);

    Assert.True(guard.IsAllowed(P("Steam", "steamapps", "common", "Counter-Strike Global Offensive", "game", "bin", "win64", "cs2.exe")), "игра из списка");
    Assert.False(guard.IsAllowed(P("Steam", "steamapps", "common", "PUBG", "TslGame.exe")), "игра Steam не из списка");
    Assert.True(guard.IsAllowed(P("Steam", "steam.exe")), "сам Steam");
    Assert.True(guard.IsAllowed(P("Steam", "bin", "cef", "cef.win7x64", "steamwebhelper.exe")));
    Assert.True(guard.IsAllowed(P("Games", "Minecraft", "runtime", "javaw.exe")), "помощник игры из её папки");
    Assert.True(guard.IsAllowed(P("Program Files", "Discord", "app-1.0", "Discord.exe")), "разрешённая папка");
    Assert.True(guard.IsAllowed(P("Program Files", "Google", "Chrome", "chrome.exe")), "разрешённая программа");
    Assert.False(guard.IsAllowed(P("Program Files", "Google", "Chrome", "elevation_service.exe")), "файл разрешает только сам себя");
    Assert.True(guard.IsAllowed(P("Windows", "System32", "notepad.exe")));
    Assert.False(guard.IsAllowed(P("Windows", "System32", "cmd.exe")), "командная строка — нельзя даже из Windows");
    Assert.False(guard.IsAllowed(P("Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe")));
    Assert.False(guard.IsAllowed(P("Users", "TilloGuest", "Downloads", "cheat.exe")), "с флешки и из загрузок — нельзя");
    Assert.False(guard.IsAllowed(P("Program Files", "DiscordPTB", "Discord.exe")), "похожее имя папки — не та папка");
  }

  [Fact]
  public void Not_allowed_program_started_during_the_session_is_closed_right_away()
  {
    Directory.CreateDirectory(_root);
    var since = DateTimeOffset.UtcNow;
    var bad = Start("bad");
    var good = Start("good");
    var ids = new HashSet<int> { bad.Id, good.Id };
    var closed = GuestApps.Enforce(since, path => Path.GetFileNameWithoutExtension(path).StartsWith("good"), p => ids.Contains(p.Id));
    Assert.Single(closed);
    Assert.True(bad.WaitForExit(5000));
    Assert.False(good.HasExited);
  }

  private Process Start(string name)
  {
    var exe = P(OperatingSystem.IsWindows() ? $"{name}.exe" : name);
    ProcessStartInfo psi;
    if (OperatingSystem.IsWindows())
    {
      File.Copy(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "ping.exe"), exe);
      psi = new ProcessStartInfo(exe, "-n 120 127.0.0.1");
    }
    else
    {
      File.Copy(File.Exists("/usr/bin/sleep") ? "/usr/bin/sleep" : "/bin/sleep", exe);
      File.SetUnixFileMode(exe, UnixFileMode.UserRead | UnixFileMode.UserExecute | UnixFileMode.UserWrite);
      psi = new ProcessStartInfo(exe, "120");
    }
    psi.UseShellExecute = false;
    psi.CreateNoWindow = true;
    psi.RedirectStandardOutput = true;
    var p = Process.Start(psi)!;
    _started.Add(p);
    return p;
  }
}
