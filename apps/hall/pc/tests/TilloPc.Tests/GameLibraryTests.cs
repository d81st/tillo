using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/** Игры на компьютере: библиотеки Steam (и на втором диске), установки Epic, программы; обложки; отчёт кассе */
public sealed class GameLibraryTests : IDisposable
{
  private readonly string _root = Path.Combine(Path.GetTempPath(), "tillo-games-" + Guid.NewGuid().ToString("N"));
  private readonly GameRoots _roots;
  private readonly string _exe;

  public GameLibraryTests()
  {
    var steam = Dir("Steam");
    var lib2 = Dir("D", "SteamLibrary");
    File.WriteAllText(Path.Combine(Dir("Steam", "steamapps"), "libraryfolders.vdf"),
      $"\"libraryfolders\"\n{{\n\t\"0\"\n\t{{\n\t\t\"path\"\t\t\"{steam.Replace(@"\", @"\\")}\"\n\t}}\n\t\"1\"\n\t{{\n\t\t\"path\"\t\t\"{lib2.Replace(@"\", @"\\")}\"\n\t}}\n}}\n");
    Acf(steam, "730", "Counter-Strike 2");
    Acf(lib2, "570", "Dota 2");
    Acf(steam, "228980", "Steamworks Common Redistributables");
    File.WriteAllText(Path.Combine(Dir("Steam", "appcache", "librarycache"), "730_library_600x900.jpg"), "jpg");
    File.WriteAllText(Path.Combine(Dir("Steam", "appcache", "librarycache", "570", "a1b2"), "header.jpg"), "jpg");

    var manifests = Dir("ProgramData", "Epic", "Manifests");
    var fortnite = Dir("Epic Games", "Fortnite");
    Item(manifests, "f.item", new JsonObject { ["DisplayName"] = "Fortnite", ["AppName"] = "Fortnite", ["InstallLocation"] = fortnite, ["LaunchExecutable"] = "FortniteLauncher.exe", ["AppCategories"] = new JsonArray("public", "games") });
    Item(manifests, "half.item", new JsonObject { ["DisplayName"] = "Недокачанная", ["AppName"] = "Half", ["InstallLocation"] = fortnite, ["bIsIncompleteInstall"] = true });
    Item(manifests, "ue.item", new JsonObject { ["DisplayName"] = "Unreal Engine", ["AppName"] = "UE_5", ["InstallLocation"] = fortnite, ["AppCategories"] = new JsonArray("engines") });
    File.WriteAllText(Path.Combine(manifests, "broken.item"), "{не json");
    _exe = Path.Combine(Dir("Games", "Minecraft"), "Minecraft.exe");
    File.WriteAllText(_exe, "exe");
    _roots = new GameRoots(steam, manifests);
  }

  public void Dispose()
  {
    try { Directory.Delete(_root, recursive: true); } catch (IOException) { }
  }

  private string Dir(params string[] parts)
  {
    var d = Path.Combine([_root, .. parts]);
    Directory.CreateDirectory(d);
    return d;
  }

  private static void Acf(string lib, string id, string name)
  {
    var apps = Path.Combine(lib, "steamapps");
    Directory.CreateDirectory(apps);
    File.WriteAllText(Path.Combine(apps, $"appmanifest_{id}.acf"), $"\"AppState\"\n{{\n\t\"appid\"\t\t\"{id}\"\n\t\"name\"\t\t\"{name}\"\n}}\n");
  }

  private static void Item(string dir, string file, JsonObject o) => File.WriteAllText(Path.Combine(dir, file), o.ToJsonString());

  private GameEntry G(int id, string kind, string launch, string name = "Игра") => new() { Id = id, Name = name, Kind = kind, Launch = launch };

  [Fact]
  public void Finds_steam_on_every_library_and_epic_games_only()
  {
    var lib = new GameLibrary(_roots);
    Assert.Equal(2, lib.SteamLibraries().Count);
    var found = lib.Detect();
    Assert.Equal(["Counter-Strike 2", "Dota 2", "Fortnite"], found.Select(f => f.Name));
    Assert.Contains(found, f => f is { Kind: "epic", Launch: "Fortnite" });
    Assert.DoesNotContain(found, f => f.Launch == "228980");
  }

  [Fact]
  public void Installed_games_covers_and_how_to_launch()
  {
    var lib = new GameLibrary(_roots);
    GameEntry[] list = [G(1, "steam", "730"), G(2, "steam", "570"), G(3, "steam", "578080"), G(4, "epic", "Fortnite"), G(5, "epic", "Half"), G(6, "exe", _exe), G(7, "exe", Path.Combine(_root, "нет.exe"))];
    Assert.Equal([1, 2, 4, 6], lib.Installed(list));
    Assert.EndsWith("730_library_600x900.jpg", lib.Cover(list[0]));
    Assert.EndsWith("header.jpg", lib.Cover(list[1]));
    Assert.Null(lib.Cover(list[5]));
    Assert.Equal(_exe, lib.IconSource(list[5]));
    Assert.Equal("steam://rungameid/730", GameLibrary.LaunchOf(list[0]).Target);
    Assert.StartsWith("com.epicgames.launcher://apps/Fortnite", GameLibrary.LaunchOf(list[3]).Target);
    Assert.Equal(Path.GetDirectoryName(_exe), GameLibrary.LaunchOf(list[5]).WorkDir);
    // Ни Steam, ни Epic на компьютере — ничего не падает
    var none = new GameLibrary(new GameRoots(null, null));
    Assert.Empty(none.Detect());
    Assert.Equal([6], none.Installed(list));
  }

  [Fact]
  public void Agent_tells_the_kassa_what_is_installed_once_and_again_after_reconnect()
  {
    var h = new AgentHarness();
    h.Agent.Library = new GameLibrary(_roots);
    h.Connect();
    var state = AgentHarness.State();
    state["games"] = new JsonArray(
      new JsonObject { ["id"] = 1, ["name"] = "Counter-Strike 2", ["category"] = "Шутеры", ["kind"] = "steam", ["launch"] = "730", ["args"] = "" },
      new JsonObject { ["id"] = 3, ["name"] = "PUBG", ["category"] = "Шутеры", ["kind"] = "steam", ["launch"] = "578080", ["args"] = "" });
    h.Welcome(state);
    h.Agent.Tick();
    h.Agent.Tick();
    var sent = Assert.Single(h.SentOf("games"));
    Assert.Equal([1], sent["installed"]!.AsArray().Select(n => n!.GetValue<int>()));
    Assert.Equal(3, sent["found"]!.AsArray().Count);
    Assert.Equal(["Counter-Strike 2"], h.Agent.AvailableGames.Select(g => g.Name));

    h.Push(1, state.DeepClone().AsObject());
    h.Agent.Tick();
    Assert.Single(h.SentOf("games"));

    h.Agent.Disconnected(null);
    h.Connect();
    h.Welcome(state.DeepClone().AsObject());
    h.Agent.Tick();
    Assert.Equal(2, h.SentOf("games").Length);
  }

  [Fact]
  public void Launch_is_reported_now_or_after_reconnect_with_its_own_time()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State());
    h.Agent.GameLaunched(7);
    var first = Assert.Single(h.SentOf("launch"));
    Assert.Equal(7, first["gameId"]!.GetValue<int>());
    var at = first["at"]!.GetValue<long>();
    Assert.InRange(at, h.ServerNow - 1000, h.ServerNow + 1000);

    // Без связи — запуск запоминается и уходит при подключении, со временем запуска
    h.Agent.Disconnected(null);
    h.Agent.GameLaunched(8);
    h.Time.Advance(TimeSpan.FromMinutes(5));
    h.Connect();
    h.Welcome(AgentHarness.State());
    var late = h.SentOf("launch").Last();
    Assert.Equal(8, late["gameId"]!.GetValue<int>());
    Assert.True(h.ServerNow - late["at"]!.GetValue<long>() >= 5 * 60_000 - 1000, "время запуска, а не время отправки");
  }
}
