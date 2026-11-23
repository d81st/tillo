using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/**
 * Очистка после гостя: что стирается (браузеры, мессенджеры, новое на рабочем столе и в загрузках, игровые аккаунты —
 * по настройке), что никогда (сохранения игр, «Документы», бывшее до сессии, сами программы) и когда она запускается.
 */
public sealed class CleanupTests : IDisposable
{
  private readonly string _root = Path.Combine(Path.GetTempPath(), "tillo-clean-" + Guid.NewGuid().ToString("N"));
  private readonly CleanupRoots _r;

  public CleanupTests()
  {
    var profile = Path.Combine(_root, "Users", "TilloGuest");
    _r = new CleanupRoots(profile, Path.Combine(profile, "AppData", "Local"), Path.Combine(profile, "AppData", "Roaming"),
      Path.Combine(profile, "AppData", "Local", "Temp"), Path.Combine(_root, "Steam"));
  }

  public void Dispose()
  {
    try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
  }

  private string Put(params string[] parts)
  {
    var path = Path.Combine(parts);
    Directory.CreateDirectory(Path.GetDirectoryName(path)!);
    File.WriteAllText(path, "x");
    return path;
  }

  [Fact]
  public void Only_inside_the_guest_profile_and_never_saves_or_documents()
  {
    Assert.False(CleanupPlan.IsSafe(_r.Profile, _r));
    Assert.False(CleanupPlan.IsSafe(Path.Combine(_r.Profile, "Documents"), _r));
    Assert.False(CleanupPlan.IsSafe(Path.Combine(_r.Profile, "Documents", "My Games", "save.dat"), _r));
    Assert.False(CleanupPlan.IsSafe(Path.Combine(_r.Profile, "Saved Games", "Game", "slot1"), _r));
    Assert.False(CleanupPlan.IsSafe(_r.LocalAppData, _r));
    Assert.False(CleanupPlan.IsSafe(_r.Desktop, _r));
    Assert.False(CleanupPlan.IsSafe(Path.Combine(_root, "Users", "Admin", "Downloads", "x"), _r));
    Assert.False(CleanupPlan.IsSafe(Path.Combine(_r.Profile, "..", "Admin", "x"), _r));
    Assert.False(CleanupPlan.IsSafe(Path.Combine(_root, "Steam", "steamapps", "common", "Game"), _r));
    Assert.True(CleanupPlan.IsSafe(Path.Combine(_root, "Steam", "config", "loginusers.vdf"), _r));
    Assert.True(CleanupPlan.IsSafe(Path.Combine(_r.Desktop, "new.txt"), _r));
    // Всё, что в плане, — безопасно
    foreach (var t in CleanupPlan.For(_r, accounts: true))
      foreach (var p in t.Dirs.Concat(t.Files)) Assert.True(CleanupPlan.IsSafe(p, _r), p);
    // Без «выходить из игровых аккаунтов» — Steam и лаунчеры не трогаем, браузеры и мессенджеры — да
    var apps = CleanupPlan.For(_r, accounts: false).Select(t => t.App).ToList();
    Assert.Contains("Google Chrome", apps);
    Assert.Contains("Telegram", apps);
    Assert.DoesNotContain("Steam", apps);
    Assert.DoesNotContain("Epic Games", apps);
  }

  [Fact]
  public void Wipes_what_the_guest_left_and_keeps_what_was_there_before()
  {
    // До гостя: ярлык игры на рабочем столе, установщик в загрузках, сохранения игр, сам Telegram, распакованная .NET
    var oldShortcut = Put(_r.Desktop, "CS2.lnk");
    var oldDownload = Put(_r.Downloads, "driver.exe");
    var save = Put(_r.Profile, "Documents", "My Games", "Game", "save.dat");
    var savedGame = Put(_r.Profile, "Saved Games", "Game", "slot1");
    var telegramApp = Put(_r.RoamingAppData, "Telegram Desktop", "Telegram.exe");
    var games = Put(_root, "Steam", "steamapps", "common", "Game", "game.exe");
    Thread.Sleep(100);
    var since = DateTimeOffset.UtcNow;
    Thread.Sleep(100);
    // Гость: вошёл в браузеры, Telegram, Discord, Steam, скачал и положил файлы
    var chrome = Put(_r.LocalAppData, "Google", "Chrome", "User Data", "Default", "Cookies");
    var firefox = Put(_r.RoamingAppData, "Mozilla", "Firefox", "Profiles", "a.default", "logins.json");
    var tdata = Put(_r.RoamingAppData, "Telegram Desktop", "tdata", "key_datas");
    var discord = Put(_r.RoamingAppData, "discord", "Local Storage", "leveldb", "000003.log");
    var steamToken = Put(_r.LocalAppData, "Steam", "local.vdf");
    var steamUsers = Put(_root, "Steam", "config", "loginusers.vdf");
    var newFile = Put(_r.Desktop, "photo.jpg");
    var newFolder = Put(_r.Downloads, "mods", "mod.zip");
    var tmp = Put(_r.Temp, "setup.tmp");
    var dotnet = Put(_r.Temp, ".net", "TilloPc", "native.dll");
    var recent = Put(_r.Recent, "photo.lnk");
    var newSave = Put(_r.Profile, "Documents", "My Games", "Game", "save2.dat");

    var report = new GuestCleaner(_r, system: false, slack: TimeSpan.Zero).Run(new CleanupRequest(since, Accounts: true), () => true);
    Assert.True(report.Ok);
    foreach (var gone in new[] { chrome, firefox, tdata, discord, steamToken, steamUsers, newFile, newFolder, tmp, recent })
      Assert.False(File.Exists(gone), gone);
    foreach (var kept in new[] { oldShortcut, oldDownload, save, savedGame, telegramApp, games, dotnet, newSave })
      Assert.True(File.Exists(kept), kept);
    Assert.Contains("Google Chrome", report.Apps);
    Assert.Contains("Steam", report.Apps);
  }

  [Fact]
  public void Club_accounts_stay_when_the_kassa_says_so()
  {
    var since = DateTimeOffset.UtcNow;
    Thread.Sleep(50);
    var steamToken = Put(_r.LocalAppData, "Steam", "local.vdf");
    var epic = Put(_r.LocalAppData, "EpicGamesLauncher", "Saved", "Config", "Windows", "GameUserSettings.ini");
    var edge = Put(_r.LocalAppData, "Microsoft", "Edge", "User Data", "Default", "Login Data");
    new GuestCleaner(_r, system: false, slack: TimeSpan.Zero).Run(new CleanupRequest(since, Accounts: false), () => true);
    Assert.True(File.Exists(steamToken));
    Assert.True(File.Exists(epic));
    Assert.False(File.Exists(edge));
  }

  [Fact]
  public void Cleanup_runs_when_the_guest_leaves_not_on_pause_and_survives_a_restart()
  {
    var h = new AgentHarness();
    var due = new List<CleanupRequest>();
    h.Agent.CleanupDue += due.Add;
    h.Connect();
    h.Welcome(AgentHarness.State(session: h.Session("s-1", 60), locked: false));
    h.Agent.Tick();
    Assert.NotNull(h.Store.Current.GuestSince);
    Assert.Empty(due);

    // Пауза — гость вернётся, не убираем
    h.Push(1, AgentHarness.State(session: new { id = "s-1", guest = "Азиз", endsAt = (long?)null, paused = true, remainingMs = 1_800_000L, account = false }, locked: true));
    h.Agent.Tick();
    Assert.Empty(due);

    // Сессию закрыли — пора убирать; один раз, пока идёт очистка
    var cleanup = AgentHarness.State(session: null, locked: true);
    cleanup["cleanup"] = new JsonObject { ["accounts"] = false };
    h.Push(2, cleanup);
    h.Agent.Tick();
    h.Agent.Tick();
    Assert.Single(due);
    Assert.False(due[0].Accounts, "настройка кассы: игровые аккаунты не трогать");
    Assert.False(h.Store.Current.CleanupAccounts);

    // Не доделали (сел новый гость) — после него ещё раз
    h.Agent.CleanupDone(false);
    h.Agent.Tick();
    Assert.Equal(2, due.Count);
    h.Agent.CleanupDone(true);
    Assert.Null(h.Store.Current.GuestSince);
    h.Agent.Tick();
    Assert.Equal(2, due.Count);

    // Выключили свет посреди сессии: после включения программа убирает — но сначала ждёт кассу (гость мог вернуться)
    h.Push(3, AgentHarness.State(session: h.Session("s-2", 60), locked: false));
    h.Agent.Tick();
    var stored = h.Store.Current;
    Assert.NotNull(stored.GuestSince);
    var after = new AgentHarness(store: new MemorySettingsStore(stored));
    var dueAfter = new List<CleanupRequest>();
    after.Agent.CleanupDue += dueAfter.Add;
    after.Agent.Tick();
    Assert.Empty(dueAfter);
    after.Connect();
    after.Welcome(AgentHarness.State(session: null, locked: true));
    after.Agent.Tick();
    Assert.Single(dueAfter);
    Assert.Equal(stored.GuestSince, dueAfter[0].Since.ToUnixTimeMilliseconds());
  }
}
