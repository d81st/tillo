using System.Text.Json;
using System.Text.RegularExpressions;

namespace TilloPc.Core;

/** Игра из списка кассы (apps/hall/src/games.ts): steam — номер игры, epic — имя игры в Epic, exe — путь и параметры */
public sealed record GameEntry
{
  public int Id { get; init; }
  public string Name { get; init; } = "";
  public string Category { get; init; } = "";
  public string Kind { get; init; } = "";
  public string Launch { get; init; } = "";
  public string Args { get; init; } = "";
}

/** Игра, которую компьютер нашёл сам (в Steam или Epic) — касса предложит добавить её в список */
public sealed record FoundGame(string Kind, string Launch, string Name, string Args = "");

/** Где на этом компьютере Steam и Epic Games */
public sealed record GameRoots(string? SteamDir, string? EpicManifests);

/**
 * Игры на этом компьютере: что из списка кассы установлено, что есть в Steam и Epic, как запустить и где обложка.
 * Steam: библиотеки — из steamapps/libraryfolders.vdf, игра установлена, если есть appmanifest_<номер>.acf;
 * обложки — из кэша библиотеки Steam (appcache/librarycache). Epic: файлы установки *.item в ProgramData.
 */
public sealed class GameLibrary(GameRoots roots)
{
  public GameRoots Roots => roots;

  /** Не игры: распространяемые библиотеки, среды запуска, SteamVR */
  private static readonly HashSet<string> SteamNotGames = ["228980", "250820", "1070560", "1391110", "1628350", "1493710", "1826330", "2180100"];

  public static GameRoots CurrentRoots()
  {
    string? steam = null;
    if (OperatingSystem.IsWindows())
    {
      using var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam");
      if (key?.GetValue("SteamPath") is string p && p.Length > 0) steam = Path.GetFullPath(p.Replace('/', '\\'));
      if (steam is null)
      {
        using var lm = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"SOFTWARE\WOW6432Node\Valve\Steam");
        if (lm?.GetValue("InstallPath") is string ip && ip.Length > 0) steam = ip;
      }
    }
    var epic = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Epic", "EpicGamesLauncher", "Data", "Manifests");
    return new GameRoots(steam is not null && Directory.Exists(steam) ? steam : null, Directory.Exists(epic) ? epic : null);
  }

  /** Папки библиотек Steam (сам Steam и дополнительные диски) */
  public IReadOnlyList<string> SteamLibraries()
  {
    if (roots.SteamDir is null) return [];
    var list = new List<string> { roots.SteamDir };
    var vdf = Path.Combine(roots.SteamDir, "steamapps", "libraryfolders.vdf");
    if (File.Exists(vdf))
    {
      foreach (Match m in Regex.Matches(Read(vdf), "\"path\"\\s+\"([^\"]+)\""))
      {
        var p = m.Groups[1].Value.Replace(@"\\", @"\");
        if (!list.Contains(p, StringComparer.OrdinalIgnoreCase)) list.Add(p);
      }
    }
    return list;
  }

  /** Игры Epic: имя игры → (название, папка установки, программа) */
  private Dictionary<string, (string Name, string Dir, string Exe)> EpicGames()
  {
    var map = new Dictionary<string, (string, string, string)>(StringComparer.OrdinalIgnoreCase);
    if (roots.EpicManifests is null || !Directory.Exists(roots.EpicManifests)) return map;
    foreach (var file in Directory.EnumerateFiles(roots.EpicManifests, "*.item"))
    {
      try
      {
        using var doc = JsonDocument.Parse(Read(file));
        var r = doc.RootElement;
        string S(string name) => r.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
        if (r.TryGetProperty("bIsIncompleteInstall", out var inc) && inc.ValueKind == JsonValueKind.True) continue;
        if (r.TryGetProperty("AppCategories", out var cats) && cats.ValueKind == JsonValueKind.Array && !cats.EnumerateArray().Any(c => c.GetString() == "games")) continue;
        var app = S("AppName");
        var dir = S("InstallLocation");
        if (app.Length == 0 || dir.Length == 0 || !Directory.Exists(dir)) continue;
        map[app] = (S("DisplayName") is { Length: > 0 } n ? n : app, dir, Path.Combine(dir, S("LaunchExecutable")));
      }
      catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException)
      {
      }
    }
    return map;
  }

  /** Номера установленных игр из списка кассы */
  public IReadOnlyList<int> Installed(IEnumerable<GameEntry> games)
  {
    var libs = SteamLibraries();
    var epic = EpicGames();
    return games.Where(g => g.Kind switch
    {
      "steam" => libs.Any(l => File.Exists(Path.Combine(l, "steamapps", $"appmanifest_{g.Launch}.acf"))),
      "epic" => epic.ContainsKey(g.Launch),
      "exe" => File.Exists(g.Launch),
      _ => false,
    }).Select(g => g.Id).ToList();
  }

  /** Папки игр из списка на этом компьютере — для «запуск только из списка»: игры запускают свои помощники оттуда же */
  public IReadOnlyList<string> AllowedDirs(IEnumerable<GameEntry> games)
  {
    var dirs = new List<string>();
    var libs = SteamLibraries();
    var epic = EpicGames();
    foreach (var g in games)
    {
      switch (g.Kind)
      {
        case "steam":
          foreach (var lib in libs)
          {
            var acf = Path.Combine(lib, "steamapps", $"appmanifest_{g.Launch}.acf");
            if (!File.Exists(acf)) continue;
            var dir = Regex.Match(Read(acf), "\"installdir\"\\s+\"([^\"]+)\"").Groups[1].Value;
            if (dir.Length > 0) dirs.Add(Path.Combine(lib, "steamapps", "common", dir));
          }
          break;
        case "epic":
          if (epic.TryGetValue(g.Launch, out var e)) dirs.Add(e.Dir);
          break;
        case "exe":
          if (Path.GetDirectoryName(g.Launch) is { Length: > 0 } d) dirs.Add(d);
          break;
      }
    }
    return dirs;
  }

  /** Что установлено в Steam и Epic — для «Найдено на компьютерах» в кассе */
  public IReadOnlyList<FoundGame> Detect()
  {
    var found = new List<FoundGame>();
    foreach (var lib in SteamLibraries())
    {
      var apps = Path.Combine(lib, "steamapps");
      if (!Directory.Exists(apps)) continue;
      foreach (var acf in Directory.EnumerateFiles(apps, "appmanifest_*.acf"))
      {
        var text = Read(acf);
        var id = Regex.Match(text, "\"appid\"\\s+\"(\\d+)\"").Groups[1].Value;
        var name = Regex.Match(text, "\"name\"\\s+\"([^\"]+)\"").Groups[1].Value;
        if (id.Length == 0 || name.Length == 0 || SteamNotGames.Contains(id)) continue;
        if (name.Contains("Redistributable", StringComparison.OrdinalIgnoreCase) || name.StartsWith("Proton", StringComparison.OrdinalIgnoreCase)) continue;
        if (found.All(f => f.Launch != id)) found.Add(new FoundGame("steam", id, name));
      }
    }
    foreach (var (app, g) in EpicGames()) found.Add(new FoundGame("epic", app, g.Name));
    return found.OrderBy(f => f.Name, StringComparer.CurrentCultureIgnoreCase).ToList();
  }

  /** Обложка: вертикальная из библиотеки Steam, иначе широкая; null — нет (окно покажет значок программы или буквы) */
  public string? Cover(GameEntry g)
  {
    if (g.Kind != "steam" || roots.SteamDir is null) return null;
    var cache = Path.Combine(roots.SteamDir, "appcache", "librarycache");
    if (!Directory.Exists(cache)) return null;
    foreach (var name in new[] { "library_600x900", "header" })
    {
      var flat = Path.Combine(cache, $"{g.Launch}_{name}.jpg");
      if (File.Exists(flat)) return flat;
      var dir = Path.Combine(cache, g.Launch);
      if (Directory.Exists(dir))
      {
        var inside = Directory.EnumerateFiles(dir, $"{name}*.jpg", SearchOption.AllDirectories).FirstOrDefault();
        if (inside is not null) return inside;
      }
    }
    return null;
  }

  /** Программа игры для значка: exe — сама программа, Epic — программа из файла установки */
  public string? IconSource(GameEntry g) => g.Kind switch
  {
    "exe" => g.Launch,
    "epic" => EpicGames().TryGetValue(g.Launch, out var e) && File.Exists(e.Exe) ? e.Exe : null,
    _ => null,
  };

  /** Как запустить: адрес (Steam, Epic) или программа с параметрами и рабочей папкой */
  public static (string Target, string Args, string? WorkDir) LaunchOf(GameEntry g) => g.Kind switch
  {
    "steam" => ($"steam://rungameid/{g.Launch}", "", null),
    "epic" => ($"com.epicgames.launcher://apps/{Uri.EscapeDataString(g.Launch)}?action=launch&silent=true", "", null),
    _ => (g.Launch, g.Args, Path.GetDirectoryName(g.Launch)),
  };

  private static string Read(string path)
  {
    try
    {
      return File.ReadAllText(path);
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
      return "";
    }
  }
}
