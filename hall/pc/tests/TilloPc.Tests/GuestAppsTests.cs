using System.Diagnostics;
using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/** Закрытие игр и программ гостя после сессии: только запущенное за сессию, не системное и не сама Tillo */
public sealed class GuestAppsTests : IDisposable
{
  private readonly string _dir = Path.Combine(Path.GetTempPath(), "tillo-apps-" + Guid.NewGuid().ToString("N"));
  private readonly List<Process> _started = [];

  public GuestAppsTests() => Directory.CreateDirectory(_dir);

  public void Dispose()
  {
    foreach (var p in _started)
    {
      try { if (!p.HasExited) p.Kill(true); } catch (InvalidOperationException) { }
      p.Dispose();
    }
    try { Directory.Delete(_dir, recursive: true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
  }

  [Fact]
  public void Closes_only_what_the_guest_started_outside_windows_and_tillo()
  {
    var since = new DateTime(2026, 11, 28, 15, 0, 0, DateTimeKind.Utc);
    var win = Path.Combine(Path.GetTempPath(), "Windows");
    var tillo = Path.Combine(Path.GetTempPath(), "Program Files", "Tillo");
    string[] prot = [win, tillo];
    var game = Path.Combine(Path.GetTempPath(), "Games", "cs2.exe");
    Assert.True(GuestApps.ShouldClose("cs2", game, since.AddMinutes(5), since, prot));
    Assert.False(GuestApps.ShouldClose("cs2", game, since.AddMinutes(-30), since, prot), "работала до гостя — остаётся");
    Assert.False(GuestApps.ShouldClose("explorer", Path.Combine(win, "explorer.exe"), since.AddMinutes(5), since, prot));
    Assert.False(GuestApps.ShouldClose("TilloPc", Path.Combine(tillo, "TilloPc.exe"), since.AddMinutes(5), since, prot));
    Assert.False(GuestApps.ShouldClose("TilloPc.old", game, since.AddMinutes(5), since, prot));
    Assert.False(GuestApps.ShouldClose("x", null, since.AddMinutes(5), since, prot), "путь не узнать — не трогаем");
    // Папка с похожим именем — не защищена
    Assert.True(GuestApps.ShouldClose("w", Path.Combine(Path.GetTempPath(), "WindowsGames", "w.exe"), since.AddMinutes(5), since, prot));
  }

  /** Долго работающая программа из временной папки (не из системной) — как игра гостя */
  private Process StartLongRunning()
  {
    ProcessStartInfo psi;
    if (OperatingSystem.IsWindows())
    {
      var exe = Path.Combine(_dir, $"game-{_started.Count}.exe");
      File.Copy(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "ping.exe"), exe);
      psi = new ProcessStartInfo(exe, "-n 120 127.0.0.1");
    }
    else
    {
      var exe = Path.Combine(_dir, $"game-{_started.Count}");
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

  [Fact]
  public void Real_process_started_during_the_session_is_closed_older_one_stays()
  {
    var before = StartLongRunning();
    Thread.Sleep(3500);
    var since = DateTimeOffset.UtcNow;
    var game = StartLongRunning();
    var ids = new HashSet<int> { before.Id, game.Id };

    // Сел новый гость — не трогаем
    var aborted = GuestApps.Close(since, [], () => false, p => ids.Contains(p.Id), TimeSpan.FromMilliseconds(200));
    Assert.True(aborted.Aborted);
    Assert.False(game.HasExited);

    var report = GuestApps.Close(since, [], () => true, p => ids.Contains(p.Id), TimeSpan.FromMilliseconds(300));
    Assert.False(report.Aborted);
    string info;
    try
    {
      using var probe = Process.GetProcessById(game.Id);
      info = $"путь {probe.MainModule?.FileName}, старт {probe.StartTime.ToUniversalTime():O}, сеанс {probe.SessionId}/{Process.GetCurrentProcess().SessionId}, с {since.UtcDateTime:O}";
    }
    catch (Exception e) when (e is ArgumentException or InvalidOperationException or System.ComponentModel.Win32Exception)
    {
      info = e.Message;
    }
    Assert.True(game.WaitForExit(5000), $"игра гостя закрыта; отчёт: просили {report.Asked}, принудительно {report.Killed}; {info}");
    Assert.False(before.HasExited, "запущенное до гостя осталось");
    Assert.Equal(1, report.Asked);
  }

  [Fact]
  public void Program_closed_right_after_it_started()
  {
    // Сразу после запуска Windows ещё не отдаёт список модулей — путь берётся так, что это не мешает
    var since = DateTimeOffset.UtcNow;
    for (var i = 0; i < 3; i++)
    {
      var game = StartLongRunning();
      var report = GuestApps.Close(since, [], () => true, p => p.Id == game.Id, TimeSpan.FromMilliseconds(100));
      Assert.Equal(1, report.Asked);
      Assert.True(game.WaitForExit(5000), $"заход {i + 1}: закрыта");
    }
  }

  [Fact]
  public void Kassa_setting_reaches_the_cleanup_request()
  {
    var h = new AgentHarness();
    var due = new List<CleanupRequest>();
    h.Agent.CleanupDue += due.Add;
    h.Connect();
    var start = AgentHarness.State(session: h.Session("s-1", 60), locked: false);
    start["cleanup"] = new JsonObject { ["accounts"] = true, ["apps"] = false };
    h.Welcome(start);
    h.Agent.Tick();
    var end = AgentHarness.State(session: null, locked: true);
    end["cleanup"] = new JsonObject { ["accounts"] = true, ["apps"] = false };
    h.Push(1, end);
    h.Agent.Tick();
    Assert.Single(due);
    Assert.False(due[0].CloseApps);
  }
}
