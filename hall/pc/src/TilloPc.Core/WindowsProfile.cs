using System.Text.Json;

namespace TilloPc.Core;

/**
 * «Профиль Tillo» — набор настроек Windows для игрового ПК клуба (план — docs/NEXT_STAGE.md, часть Б).
 * Настройки ставятся официальными средствами Windows (политики и реестр, план электропитания), образ Windows не меняется.
 * У каждого пункта есть: что меняет, зачем, как проверить и как откатить. Прежнее значение запоминается в файле состояния,
 * откат возвращает ровно его (или удаляет значение, которого не было). Здесь — всё, что не зависит от Windows и проверяется на любой
 * системе; чтение и запись реестра делает App (TilloPc.App/ProfileCli.cs), а на настоящей Windows её проверяет scripts/check-profile.ps1.
 */
public enum RegKind
{
  DWord,
  String,
}

/** Значение в HKEY_LOCAL_MACHINE: подраздел, имя, вид, нужное значение */
public sealed record RegValue(string Key, string Name, RegKind Kind, object Value);

/**
 * Реестр Windows (в проверках — подставной). Подраздел, начинающийся с «@users\», — настройки пользователя (HKEY_CURRENT_USER гостя):
 * Get читает из шаблона новых пользователей, Set и Delete пишут и в шаблон (его получат новые профили), и в профиль «Гостя клуба»,
 * если он уже есть. Остальные подразделы — HKEY_LOCAL_MACHINE.
 */
public interface IRegistryStore
{
  /** null — значения нет */
  object? Get(string key, string name);
  void Set(string key, string name, RegKind kind, object value);
  void Delete(string key, string name);
}

/** Запуск программ Windows (powercfg) — в проверках подставной */
public interface IProcessRunner
{
  /** Вывод программы; null — не получилось запустить */
  string? Run(string file, string args);
}

public sealed record ProfileHost(IRegistryStore Registry, IProcessRunner Runner);

public static class Users
{
  public const string Prefix = @"@users\";
}

public sealed record ProfileResult(string Id, string Title, bool Ok, string Detail);

/** Один пункт профиля */
public abstract class ProfileItem
{
  public required string Id { get; init; }
  public required string Group { get; init; }
  public required string Title { get; init; }
  /** Зачем */
  public required string Why { get; init; }
  /** Как откатывается (человеческим языком) */
  public required string Rollback { get; init; }
  /** Не входит в набор по умолчанию: ставится, только если клуб выбрал его сам */
  public bool Optional { get; init; }
  /** Что ещё проверить руками, прежде чем включать на всём зале */
  public string Watch { get; init; } = "";
  /** Пункты, которые этот заменяет, когда он выбран (Защитник «включён» ↔ «выключен»): они не ставятся и не проверяются */
  public string[] Replaces { get; init; } = [];

  public abstract ProfileResult Check(ProfileHost host);
  public abstract void Apply(ProfileHost host, ProfileState state);
  public abstract void Revert(ProfileHost host, ProfileState state);
}

/** Пункт из значений реестра */
public sealed class RegistryItem : ProfileItem
{
  public required RegValue[] Values { get; init; }

  private static string Slot(RegValue v) => $"{v.Key}|{v.Name}";

  public override ProfileResult Check(ProfileHost host)
  {
    var bad = new List<string>();
    foreach (var v in Values)
    {
      var cur = host.Registry.Get(v.Key, v.Name);
      if (!Same(cur, v.Value)) bad.Add($"{v.Name}: {(cur is null ? "нет" : cur)} вместо {v.Value}");
    }
    return new ProfileResult(Id, Title, bad.Count == 0, bad.Count == 0 ? "как нужно" : string.Join("; ", bad));
  }

  public override void Apply(ProfileHost host, ProfileState state)
  {
    foreach (var v in Values)
    {
      // Прежнее значение запоминаем один раз: повторная установка профиля не должна потерять настоящий оригинал
      if (!state.Saved.ContainsKey(Slot(v))) state.Saved[Slot(v)] = Describe(host.Registry.Get(v.Key, v.Name));
      host.Registry.Set(v.Key, v.Name, v.Kind, v.Value);
    }
  }

  public override void Revert(ProfileHost host, ProfileState state)
  {
    foreach (var v in Values)
    {
      if (!state.Saved.TryGetValue(Slot(v), out var was)) continue;
      if (was is null) host.Registry.Delete(v.Key, v.Name);
      else host.Registry.Set(v.Key, v.Name, was.Kind, was.Kind == RegKind.DWord ? Convert.ToInt32(was.Value) : was.Value!);
      state.Saved.Remove(Slot(v));
    }
  }

  private static SavedValue? Describe(object? cur) => cur switch
  {
    null => null,
    int i => new SavedValue { Kind = RegKind.DWord, Value = i },
    uint u => new SavedValue { Kind = RegKind.DWord, Value = (int)u },
    string s => new SavedValue { Kind = RegKind.String, Value = s },
    _ => new SavedValue { Kind = RegKind.String, Value = cur.ToString() },
  };

  private static bool Same(object? cur, object want) => cur switch
  {
    null => false,
    int i => want is int w && w == i,
    uint u => want is int w2 && w2 == (int)u,
    string s => want is string ws && string.Equals(ws, s, StringComparison.OrdinalIgnoreCase),
    _ => false,
  };
}

/** Пункт «план электропитания» (powercfg): включить нужный, запомнить прежний */
public sealed class PowerPlanItem : ProfileItem
{
  /** «Высокая производительность» */
  public const string HighPerformance = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
  public const string StateKey = "powerplan";

  /** Из вывода `powercfg /getactivescheme`: «GUID схемы питания: 381b…  (Сбалансированная)» */
  public static string? ParseActive(string? output)
  {
    if (output is null) return null;
    var m = System.Text.RegularExpressions.Regex.Match(output, @"[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
    return m.Success ? m.Value.ToLowerInvariant() : null;
  }

  public override ProfileResult Check(ProfileHost host)
  {
    var cur = ParseActive(host.Runner.Run("powercfg", "/getactivescheme"));
    var ok = cur == HighPerformance;
    return new ProfileResult(Id, Title, ok, ok ? "высокая производительность" : $"сейчас {cur ?? "не удалось прочитать"}");
  }

  public override void Apply(ProfileHost host, ProfileState state)
  {
    var cur = ParseActive(host.Runner.Run("powercfg", "/getactivescheme"));
    if (cur is not null && !state.Saved.ContainsKey(StateKey)) state.Saved[StateKey] = new SavedValue { Kind = RegKind.String, Value = cur };
    host.Runner.Run("powercfg", $"/setactive {HighPerformance}");
  }

  public override void Revert(ProfileHost host, ProfileState state)
  {
    if (!state.Saved.TryGetValue(StateKey, out var was) || was?.Value is not string guid) return;
    host.Runner.Run("powercfg", $"/setactive {guid}");
    state.Saved.Remove(StateKey);
  }
}

/** Пункт «задачи планировщика Windows»: отключить сбор данных и отчёты, запомнить, какие были включены */
public sealed class TaskItem : ProfileItem
{
  /** Задачи: путь в планировщике и имя */
  public required (string Path, string Name)[] Tasks { get; init; }

  private static string Slot((string Path, string Name) t) => $"task|{t.Path}{t.Name}";

  private static string Quote(string s) => "'" + s.Replace("'", "''") + "'";

  /** Один вызов PowerShell на все задачи; состояния называются по-английски в любой локали Windows */
  private static string Ps(string body) => "-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command \"" + body.Replace("\"", "\\\"") + "\"";

  /** Состояние каждой задачи: Ready, Disabled, Running, Missing (на этой версии Windows задачи нет) */
  public Dictionary<string, string> States(ProfileHost host)
  {
    var list = string.Join(",", Tasks.Select(t => $"@({Quote(t.Path)},{Quote(t.Name)})"));
    var body = $"$ErrorActionPreference='SilentlyContinue'; foreach($t in @({list})){{ $x=Get-ScheduledTask -TaskPath $t[0] -TaskName $t[1]; if($x){{ $s=[string]$x.State }} else {{ $s='Missing' }}; Write-Output ($t[0]+$t[1]+'='+$s) }}";
    var states = new Dictionary<string, string>();
    foreach (var line in (host.Runner.Run("powershell.exe", Ps(body)) ?? "").Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
    {
      var i = line.LastIndexOf('=');
      if (i > 0) states[line[..i]] = line[(i + 1)..];
    }
    return states;
  }

  private static string Full((string Path, string Name) t) => t.Path + t.Name;

  public override ProfileResult Check(ProfileHost host)
  {
    var states = States(host);
    var bad = Tasks.Where(t => states.TryGetValue(Full(t), out var st) ? st is not ("Disabled" or "Missing") : true).Select(t => t.Name).ToList();
    return new ProfileResult(Id, Title, bad.Count == 0, bad.Count == 0 ? "отключены (или их нет в этой Windows)" : "включены: " + string.Join(", ", bad));
  }

  public override void Apply(ProfileHost host, ProfileState state)
  {
    var states = States(host);
    var toDisable = new List<string>();
    foreach (var t in Tasks)
    {
      if (!states.TryGetValue(Full(t), out var st) || st is "Disabled" or "Missing") continue;
      // Была включена — запоминаем (один раз) и отключаем
      if (!state.Saved.ContainsKey(Slot(t))) state.Saved[Slot(t)] = new SavedValue { Kind = RegKind.String, Value = "enabled" };
      toDisable.Add(Full(t));
    }
    Run(host, "Disable-ScheduledTask", Tasks.Where(t => toDisable.Contains(Full(t))));
  }

  public override void Revert(ProfileHost host, ProfileState state)
  {
    var was = Tasks.Where(t => state.Saved.ContainsKey(Slot(t))).ToList();
    Run(host, "Enable-ScheduledTask", was);
    foreach (var t in was) state.Saved.Remove(Slot(t));
  }

  private static void Run(ProfileHost host, string cmdlet, IEnumerable<(string Path, string Name)> tasks)
  {
    var list = tasks.Select(t => $"@({Quote(t.Path)},{Quote(t.Name)})").ToList();
    if (list.Count == 0) return;
    host.Runner.Run("powershell.exe", Ps($"$ErrorActionPreference='SilentlyContinue'; foreach($t in @({string.Join(",", list)})){{ {cmdlet} -TaskPath $t[0] -TaskName $t[1] | Out-Null }}"));
  }
}

/** Что было до профиля: по ключу «подраздел|имя» (null — значения не было) */
public sealed class SavedValue
{
  public RegKind Kind { get; set; }
  public object? Value { get; set; }
}

public sealed class ProfileState
{
  public string Version { get; set; } = "";
  public long AppliedAt { get; set; }
  public Dictionary<string, SavedValue?> Saved { get; set; } = [];

  private static readonly JsonSerializerOptions Json = new() { WriteIndented = true };

  public static ProfileState Load(string path)
  {
    try
    {
      if (!File.Exists(path)) return new ProfileState();
      var s = JsonSerializer.Deserialize<ProfileState>(File.ReadAllText(path), Json) ?? new ProfileState();
      // Числа после чтения из файла приходят как JsonElement — приводим к простым значениям
      foreach (var (k, v) in s.Saved.ToArray())
      {
        if (v?.Value is JsonElement e) s.Saved[k] = new SavedValue { Kind = v.Kind, Value = v.Kind == RegKind.DWord ? e.GetInt32() : e.GetString() };
      }
      return s;
    }
    catch (JsonException)
    {
      return new ProfileState();
    }
  }

  public void Save(string path)
  {
    var dir = Path.GetDirectoryName(path);
    if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
    var tmp = path + ".tmp";
    File.WriteAllText(tmp, JsonSerializer.Serialize(this, Json));
    File.Move(tmp, path, overwrite: true);
  }
}

public static class WindowsProfile
{
  public const string Version = "1.1";

  private const string WU = @"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate";
  private const string AU = @"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU";
  private const string Cloud = @"SOFTWARE\Policies\Microsoft\Windows\CloudContent";

  private static RegValue D(string key, string name, int value) => new(key, name, RegKind.DWord, value);
  private static RegValue S(string key, string name, string value) => new(key, name, RegKind.String, value);

  /** Пункты профиля 1.1 */
  public static IReadOnlyList<ProfileItem> Items { get; } =
  [
    // ---- Обновления: только ночью, без перезагрузки посреди игры ----
    new RegistryItem
    {
      Id = "upd.noreboot", Group = "Обновления", Title = "Не перезагружаться, пока на компьютере есть вошедший пользователь",
      Why = "Перезагрузка посреди сессии гостя — потерянная игра и скандал", Rollback = "Возвращается прежнее значение политики",
      Values = [D(AU, "NoAutoRebootWithLoggedOnUsers", 1)],
    },
    new RegistryItem
    {
      Id = "upd.hold", Group = "Обновления", Title = "Windows не ставит обновления сам: раз в 2–3 месяца — в окне обновления ночью, когда администратор его откроет",
      Why = "Обновление посреди недели может сломать античит или игру; клуб обновляется по графику и после проверки на одном ПК",
      Rollback = "Возвращаются прежние значения политик обновления",
      Values = [D(AU, "NoAutoUpdate", 0), D(AU, "AUOptions", 2), D(AU, "ScheduledInstallDay", 0), D(AU, "ScheduledInstallTime", 4)],
      Watch = "Окно обновления: --updates window (в 04:00 ставятся накопленные обновления и компьютер перезагружается), потом --updates hold; напоминание — в кассе, если ПК не обновлялся больше 75 дней",
    },
    new RegistryItem
    {
      Id = "upd.hours", Group = "Обновления", Title = "Часы активности 10:00–03:00: в них Windows не перезагружается",
      Why = "Ещё одна защита от перезагрузки в рабочее время", Rollback = "Возвращается прежнее значение политики",
      Values = [D(WU, "SetActiveHours", 1), D(WU, "ActiveHoursStart", 10), D(WU, "ActiveHoursEnd", 3)],
    },
    new RegistryItem
    {
      Id = "upd.drivers", Group = "Обновления", Title = "Не менять драйверы через Центр обновления Windows",
      Why = "Драйвер видеокарты — одна проверенная версия на весь зал; Windows не должен подменять его сам", Rollback = "Возвращается прежнее значение политики",
      Values = [D(WU, "ExcludeWUDriversInQualityUpdate", 1)],
    },
    new RegistryItem
    {
      Id = "upd.pin", Group = "Обновления", Title = "Оставаться на проверенной версии Windows 11 (25H2), пока мы не проверим следующую",
      Why = "Большое обновление версии может сломать античит или игру — ставим только после проверки на одном ПК", Rollback = "Возвращается прежнее значение политики; чтобы перейти на новую версию, значение меняют в профиле",
      Values = [D(WU, "TargetReleaseVersion", 1), S(WU, "ProductVersion", "Windows 11"), S(WU, "TargetReleaseVersionInfo", "25H2")],
      Watch = "Раз в квартал проверять новую версию на одном ПК с играми и античитом",
    },

    // ---- Телеметрия, реклама, лишнее ----
    new RegistryItem
    {
      Id = "tel.min", Group = "Телеметрия и реклама", Title = "Диагностические данные — минимум, который разрешает Windows 11 Pro",
      Why = "Меньше фоновых отправок и процессов", Rollback = "Возвращается прежнее значение политики",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Windows\DataCollection", "AllowTelemetry", 1), D(@"SOFTWARE\Policies\Microsoft\Windows\DataCollection", "DoNotShowFeedbackNotifications", 1)],
    },
    new RegistryItem
    {
      Id = "ads.off", Group = "Телеметрия и реклама", Title = "Реклама, «рекомендации» и советы Windows выключены",
      Why = "Гость не видит рекламу и предложения в «Пуске», меньше фонового трафика", Rollback = "Возвращаются прежние значения политик",
      Values =
      [
        D(@"SOFTWARE\Policies\Microsoft\Windows\AdvertisingInfo", "DisabledByGroupPolicy", 1),
        D(Cloud, "DisableWindowsSpotlightFeatures", 1),
        D(Cloud, "DisableSoftLanding", 1),
        D(Cloud, "DisableCloudOptimizedContent", 1),
        D(Cloud, "DisableTailoredExperiencesWithDiagnosticData", 1),
      ],
      Watch = "Часть политик «потребительского содержимого» действует только в Windows 11 Enterprise/Education; в Pro остальные пункты всё равно работают",
    },
    new RegistryItem
    {
      Id = "ai.off", Group = "Телеметрия и реклама", Title = "Copilot и Recall выключены",
      Why = "Фоновая нагрузка и сбор данных с экрана на клубных компьютерах не нужны", Rollback = "Возвращаются прежние значения политик",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Windows\WindowsCopilot", "TurnOffWindowsCopilot", 1), D(@"SOFTWARE\Policies\Microsoft\Windows\WindowsAI", "DisableAIDataAnalysis", 1)],
    },
    new RegistryItem
    {
      Id = "widgets.off", Group = "Телеметрия и реклама", Title = "Виджеты, новости и интересы выключены; поиск в «Пуске» без подсказок из интернета",
      Why = "Меньше фоновых процессов и лишнего на экране гостя", Rollback = "Возвращаются прежние значения политик",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Dsh", "AllowNewsAndInterests", 0), D(@"SOFTWARE\Policies\Microsoft\Windows\Windows Feeds", "EnableFeeds", 0), D(@"SOFTWARE\Policies\Microsoft\Windows\Explorer", "DisableSearchBoxSuggestions", 1)],
    },

    // ---- Игры и питание ----
    new PowerPlanItem
    {
      Id = "power.plan", Group = "Игры и питание", Title = "План электропитания «Высокая производительность»",
      Why = "Процессор не снижает частоту посреди игры", Rollback = "Включается прежний план питания",
    },
    new RegistryItem
    {
      Id = "power.fast", Group = "Игры и питание", Title = "Быстрый запуск Windows (гибридное выключение) выключен",
      Why = "Полное выключение и чистое состояние после каждой перезагрузки; без него включение по сети и перезагрузка кассой надёжнее", Rollback = "Возвращается прежнее значение",
      Values = [D(@"SYSTEM\CurrentControlSet\Control\Session Manager\Power", "HiberbootEnabled", 0)],
    },
    new RegistryItem
    {
      Id = "game.hags", Group = "Игры и питание", Title = "Аппаратное планирование видеопамяти включено",
      Why = "Стабильнее кадры на RTX 20/30 серий", Rollback = "Возвращается прежнее значение; вступает в силу после перезагрузки",
      Values = [D(@"SYSTEM\CurrentControlSet\Control\GraphicsDrivers", "HwSchMode", 2)],
      Watch = "Проверить на ПК с каждой моделью видеокарты в CS2 и Dota 2: если кадры хуже — выключить пункт",
    },
    new RegistryItem
    {
      Id = "game.dvr", Group = "Игры и питание", Title = "Запись игрового процесса и оверлей Xbox Game Bar выключены",
      Why = "Оверлей ловит клавиши и нагружает видеокарту; в клубе запись не нужна", Rollback = "Возвращается прежнее значение политики",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Windows\GameDVR", "AllowGameDVR", 0)],
      Watch = "Если клуб даёт игры из Game Pass, оверлей может понадобиться",
    },

    // ---- Фон и производительность: лишнее, что ест процессор, диск и сеть во время игры ----
    new RegistryItem
    {
      Id = "perf.do", Group = "Фон и производительность", Title = "Обмен обновлениями между компьютерами (Delivery Optimization) выключен",
      Why = "Компьютеры зала не раздают друг другу и в интернет куски обновлений: меньше нагрузки на сеть и диск", Rollback = "Возвращается прежнее значение политики",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Windows\DeliveryOptimization", "DODownloadMode", 0)],
    },
    new RegistryItem
    {
      Id = "perf.store", Group = "Фон и производительность", Title = "Автообновление приложений Microsoft Store выключено",
      Why = "Магазин не скачивает обновления посреди игры", Rollback = "Возвращается прежнее значение политики",
      Values = [D(@"SOFTWARE\Policies\Microsoft\WindowsStore", "AutoDownload", 2)],
    },
    new RegistryItem
    {
      Id = "perf.onedrive", Group = "Фон и производительность", Title = "OneDrive выключен",
      Why = "Синхронизация файлов в облако на клубных компьютерах не нужна", Rollback = "Возвращается прежнее значение политики",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Windows\OneDrive", "DisableFileSyncNGSC", 1)],
    },
    new RegistryItem
    {
      Id = "perf.edge", Group = "Фон и производительность", Title = "Edge не работает в фоне и не запускается заранее",
      Why = "Фоновые процессы браузера занимают память и процессор", Rollback = "Возвращаются прежние значения политик",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Edge", "BackgroundModeEnabled", 0), D(@"SOFTWARE\Policies\Microsoft\Edge", "StartupBoostEnabled", 0)],
    },
    new RegistryItem
    {
      Id = "perf.diag", Group = "Фон и производительность", Title = "Служба диагностики (DiagTrack) и отправка отчётов об ошибках выключены",
      Why = "Фоновая отправка данных в Microsoft и сбор отчётов не нужны; меньше нагрузки на диск", Rollback = "Возвращаются прежние значения; служба — после перезагрузки",
      Values = [D(@"SYSTEM\CurrentControlSet\Services\DiagTrack", "Start", 4), D(@"SOFTWARE\Policies\Microsoft\Windows\Windows Error Reporting", "Disabled", 1)],
    },
    new RegistryItem
    {
      Id = "perf.sync", Group = "Фон и производительность", Title = "Синхронизация настроек и облачный буфер обмена выключены; геолокация и загрузка карт выключены",
      Why = "Гость не должен синхронизировать данные с чужой учётной записью Microsoft; меньше фоновых запросов", Rollback = "Возвращаются прежние значения политик",
      Values =
      [
        D(@"SOFTWARE\Policies\Microsoft\Windows\System", "AllowCrossDeviceClipboard", 0),
        D(@"SOFTWARE\Policies\Microsoft\Windows\System", "AllowClipboardHistory", 0),
        D(@"SOFTWARE\Policies\Microsoft\Windows\SettingSync", "DisableSettingSync", 2),
        D(@"SOFTWARE\Policies\Microsoft\Windows\SettingSync", "DisableSettingSyncUserOverride", 1),
        D(@"SOFTWARE\Policies\Microsoft\Windows\LocationAndSensors", "DisableLocation", 1),
        D(@"SOFTWARE\Policies\Microsoft\Windows\Maps", "AutoDownloadAndUpdateMapData", 0),
      ],
    },
    new TaskItem
    {
      Id = "perf.tasks", Group = "Фон и производительность", Title = "Фоновые задачи сбора данных Windows отключены (оценка совместимости, программа улучшения, диагностика диска, карты, отзывы)",
      Why = "Эти задачи запускаются сами, читают диск и грузят процессор в самый неподходящий момент", Rollback = "Включаются те задачи, что были включены до профиля",
      Tasks =
      [
        (@"\Microsoft\Windows\Application Experience\", "Microsoft Compatibility Appraiser"),
        (@"\Microsoft\Windows\Application Experience\", "ProgramDataUpdater"),
        (@"\Microsoft\Windows\Customer Experience Improvement Program\", "Consolidator"),
        (@"\Microsoft\Windows\Customer Experience Improvement Program\", "UsbCeip"),
        (@"\Microsoft\Windows\DiskDiagnostic\", "Microsoft-Windows-DiskDiagnosticDataCollector"),
        (@"\Microsoft\Windows\Maps\", "MapsToastTask"),
        (@"\Microsoft\Windows\Maps\", "MapsUpdateTask"),
        (@"\Microsoft\Windows\Feedback\Siuf\", "DmClient"),
        (@"\Microsoft\Windows\Feedback\Siuf\", "DmClientOnScenarioDownload"),
      ],
    },
    new RegistryItem
    {
      Id = "ui.toast", Group = "Фон и производительность", Title = "Всплывающие уведомления Windows выключены",
      Why = "Окно уведомления поверх игры сворачивает её или перехватывает клавиши", Rollback = "Возвращается прежнее значение политики",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Windows\CurrentVersion\PushNotifications", "NoToastApplicationNotification", 1)],
    },

    // Необязательные: ставятся, только если клуб выбрал, после проверки на играх клуба (см. «Watch» у каждого)
    new RegistryItem
    {
      Id = "perf.search", Group = "Фон и производительность", Title = "Индексирование поиска Windows (служба WSearch) выключено", Optional = true,
      Why = "Индексатор читает диски с играми и грузит процессор после установки и обновления игр", Rollback = "Возвращается прежнее значение; служба — после перезагрузки",
      Values = [D(@"SYSTEM\CurrentControlSet\Services\WSearch", "Start", 4)],
      Watch = "Поиск в «Пуске» и в «Параметрах» перестанет находить файлы; гостям он не нужен, администратору — иногда",
    },
    new RegistryItem
    {
      Id = "perf.sysmain", Group = "Фон и производительность", Title = "SysMain (Superfetch) выключен", Optional = true,
      Why = "Подкачка программ в память не даёт выигрыша на SSD и лишний раз читает диск", Rollback = "Возвращается прежнее значение; служба — после перезагрузки",
      Values = [D(@"SYSTEM\CurrentControlSet\Services\SysMain", "Start", 4)],
      Watch = "Только на SSD: на обычном жёстком диске программы будут открываться медленнее",
    },
    new RegistryItem
    {
      Id = "perf.xbox", Group = "Фон и производительность", Title = "Службы Xbox (вход, сохранения, сеть, устройства) выключены", Optional = true,
      Why = "Если клуб не даёт игры из Game Pass и Microsoft Store, эти службы только едят память", Rollback = "Возвращаются прежние значения; службы — после перезагрузки",
      Values =
      [
        D(@"SYSTEM\CurrentControlSet\Services\XblAuthManager", "Start", 4),
        D(@"SYSTEM\CurrentControlSet\Services\XblGameSave", "Start", 4),
        D(@"SYSTEM\CurrentControlSet\Services\XboxNetApiSvc", "Start", 4),
        D(@"SYSTEM\CurrentControlSet\Services\XboxGipSvc", "Start", 4),
      ],
      Watch = "Не включать, если есть игры из Game Pass / Microsoft Store или геймпады Xbox через службу устройств",
    },
    new RegistryItem
    {
      Id = "perf.smartscreen", Group = "Фон и производительность", Title = "Фильтр SmartScreen выключен", Optional = true,
      Why = "Каждый запуск программы не проверяется в интернете; при запуске только из списка проверка не нужна", Rollback = "Возвращается прежнее значение политики",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Windows\System", "EnableSmartScreen", 0)],
      Watch = "Снижает защиту: включать только вместе с запретом посторонних программ («Запуск только из списка»)",
    },
    new RegistryItem
    {
      Id = "game.hvci", Group = "Игры и питание", Title = "Целостность памяти (VBS/HVCI) выключена", Optional = true,
      Why = "Виртуализация защиты ядра отнимает несколько процентов кадров в играх", Rollback = "Возвращается прежнее значение; вступает в силу после перезагрузки",
      Values = [D(@"SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity", "Enabled", 0)],
      Watch = "Решаем после замера FPS (scripts/fps-measure.ps1) и проверки античитов: часть античитов (FACEIT, Vanguard) требует её включённой — тогда выключать нельзя",
    },

    // ---- Защита ----
    new RegistryItem
    {
      Id = "sec.autoplay", Group = "Защита", Title = "Автозапуск с флешек и дисков выключен",
      Why = "Гость вставил флешку — ничего не запускается само", Rollback = "Возвращаются прежние значения",
      Values = [D(@"SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\Explorer", "NoDriveTypeAutoRun", 255), D(@"SOFTWARE\Policies\Microsoft\Windows\Explorer", "NoAutoplayfornonVolume", 1)],
    },
    new RegistryItem
    {
      Id = "sec.remote", Group = "Защита", Title = "Удалённый рабочий стол Windows (RDP) и удалённый помощник выключены",
      Why = "Удалённая работа в клубе — через AnyDesk с паролем и подтверждением входа, а не через встроенные каналы Windows", Rollback = "Возвращаются прежние значения",
      Values = [D(@"SYSTEM\CurrentControlSet\Control\Terminal Server", "fDenyTSConnections", 1), D(@"SOFTWARE\Policies\Microsoft\Windows NT\Terminal Services", "fAllowToGetHelp", 0)],
    },
    new RegistryItem
    {
      Id = "sec.defender", Group = "Защита", Title = "Защитник Windows включён: политики, которые его отключают, убираются",
      Why = "Античиты и наша защита рассчитывают на включённый Защитник", Rollback = "Возвращаются прежние значения (если они были)",
      Values = [D(@"SOFTWARE\Policies\Microsoft\Windows Defender", "DisableAntiSpyware", 0), D(@"SOFTWARE\Policies\Microsoft\Windows Defender\Real-Time Protection", "DisableRealtimeMonitoring", 0)],
    },
    new RegistryItem
    {
      Id = "sec.defender.off", Group = "Защита", Title = "Защитник Windows выключен полностью (защиту держат наши слои: гость без прав администратора, запуск только из списка, очистка после гостя)", Optional = true,
      Replaces = ["sec.defender"],
      Why = "Защитник даёт нагрузку на диск и процессор при запуске игр и обновлении; решение владельца (06.12) — вариант B, но только после проверки",
      Rollback = "Возвращаются прежние значения политик; Защитник включается после перезагрузки",
      Values =
      [
        D(@"SOFTWARE\Policies\Microsoft\Windows Defender", "DisableAntiSpyware", 1),
        D(@"SOFTWARE\Policies\Microsoft\Windows Defender\Real-Time Protection", "DisableRealtimeMonitoring", 1),
        D(@"SOFTWARE\Policies\Microsoft\Windows Defender\Real-Time Protection", "DisableBehaviorMonitoring", 1),
        D(@"SOFTWARE\Policies\Microsoft\Windows Defender\Real-Time Protection", "DisableOnAccessProtection", 1),
        D(@"SOFTWARE\Policies\Microsoft\Windows Defender\Real-Time Protection", "DisableIOAVProtection", 1),
      ],
      Watch = "Не включать, пока не проверены iCup (Dota 1 / Warcraft III), Dota 2 и CS2 на одном ПК: запуск, античиты, лаунчеры. В Windows 11 политика не действует, пока включена «Защита от подделки» (Безопасность Windows → Защита от вирусов → Параметры) — на ПК её выключают один раз руками",
    },
    new RegistryItem
    {
      Id = "sec.usb", Group = "Защита", Title = "Запрет USB-накопителей (флешек); мыши, клавиатуры и зарядка телефонов работают",
      Why = "Гость не принесёт и не унесёт файлы на флешке (решение владельца, 06.12)", Rollback = "Возвращается прежнее значение; вступает в силу после перезагрузки",
      Values = [D(@"SYSTEM\CurrentControlSet\Services\USBSTOR", "Start", 4)],
      Watch = "Гости иногда приносят флешки с картами и сохранениями — им отдаёт файлы администратор; на отдельном ПК пункт можно не ставить",
    },

    // ---- Настройки «Гостя клуба» (пользователь): ставятся в шаблон новых пользователей и в профиль гостя, если он уже есть ----
    new RegistryItem
    {
      Id = "user.access", Group = "Гость клуба", Title = "Залипание клавиш, фильтрация ввода и озвучка переключателей: окна-предложения выключены",
      Why = "Пять нажатий Shift в игре вызывают окно «Залипание клавиш» и сворачивают игру", Rollback = "Возвращаются прежние значения",
      Values =
      [
        S(Users.Prefix + @"Control Panel\Accessibility\StickyKeys", "Flags", "506"),
        S(Users.Prefix + @"Control Panel\Accessibility\ToggleKeys", "Flags", "58"),
        S(Users.Prefix + @"Control Panel\Accessibility\Keyboard Response", "Flags", "122"),
      ],
    },
    new RegistryItem
    {
      Id = "user.mouse", Group = "Гость клуба", Title = "Ускорение указателя мыши («повышенная точность») выключено",
      Why = "В шутерах нужна одинаковая реакция мыши на одно и то же движение", Rollback = "Возвращаются прежние значения",
      Values = [S(Users.Prefix + @"Control Panel\Mouse", "MouseSpeed", "0"), S(Users.Prefix + @"Control Panel\Mouse", "MouseThreshold1", "0"), S(Users.Prefix + @"Control Panel\Mouse", "MouseThreshold2", "0")],
      Watch = "Игры с собственной настройкой мыши (CS2, Valorant) это значение не трогают; в Dota и на рабочем столе гости заметят, что мышь «стала медленнее»",
    },
    new RegistryItem
    {
      Id = "user.gamemode", Group = "Гость клуба", Title = "Игровой режим Windows включён, запись игры (DVR) выключена",
      Why = "Игре отдаётся приоритет, фоновые задачи не мешают", Rollback = "Возвращаются прежние значения",
      Values =
      [
        D(Users.Prefix + @"Software\Microsoft\GameBar", "AutoGameModeEnabled", 1),
        D(Users.Prefix + @"Software\Microsoft\GameBar", "AllowAutoGameMode", 1),
        D(Users.Prefix + @"System\GameConfigStore", "GameDVR_Enabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\GameDVR", "AppCaptureEnabled", 0),
      ],
    },
    new RegistryItem
    {
      Id = "user.noise", Group = "Гость клуба", Title = "Уведомления, «рекомендуемые» приложения и подсказки Windows выключены",
      Why = "Windows не ставит рекламные программы гостю и не показывает всплывающие окна поверх игры", Rollback = "Возвращаются прежние значения",
      Values =
      [
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\PushNotifications", "ToastEnabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "SystemPaneSuggestionsEnabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "SilentInstalledAppsEnabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "PreInstalledAppsEnabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "OemPreInstalledAppsEnabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "SoftLandingEnabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "RotatingLockScreenEnabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "SubscribedContent-338388Enabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "SubscribedContent-338389Enabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "SubscribedContent-353694Enabled", 0),
        D(Users.Prefix + @"Software\Microsoft\Windows\CurrentVersion\ContentDeliveryManager", "SubscribedContent-353696Enabled", 0),
      ],
    },
  ];

  /** Пункты, которые ставятся: все, кроме необязательных, плюс выбранные клубом необязательные */
  public static IEnumerable<ProfileItem> Selected(IEnumerable<string>? optional = null)
  {
    var chosen = new HashSet<string>(optional ?? [], StringComparer.OrdinalIgnoreCase);
    var picked = Items.Where(i => !i.Optional || chosen.Contains(i.Id)).ToList();
    var replaced = picked.SelectMany(i => i.Replaces).ToHashSet(StringComparer.OrdinalIgnoreCase);
    return picked.Where(i => !replaced.Contains(i.Id));
  }

  /** Окно обновления открыто: Windows сам скачает и поставит накопленные обновления ночью (AUOptions = 4) */
  public static bool UpdateWindowOpen(ProfileHost host) => host.Registry.Get(AU, "AUOptions") is int and 4;

  /**
   * Открыть или закрыть окно обновления. Открыто — в 04:00 Windows ставит накопленные обновления; закрыто — снова ничего не ставит само.
   * Прежние значения политик запоминаются, как при установке профиля.
   */
  public static void SetUpdateWindow(ProfileHost host, ProfileState state, bool open)
  {
    Items.OfType<RegistryItem>().First(i => i.Id == "upd.hold").Apply(host, state);
    if (open) host.Registry.Set(AU, "AUOptions", RegKind.DWord, 4);
  }

  /** Поставить профиль. Прежние значения сохраняются в state (файл рядом с настройками программы) */
  public static List<ProfileResult> Apply(ProfileHost host, ProfileState state, IEnumerable<string>? optional = null)
  {
    var items = Selected(optional).ToList();
    foreach (var item in items) item.Apply(host, state);
    state.Version = Version;
    state.AppliedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    return items.Select(i => i.Check(host)).ToList();
  }

  /** Проверить: что из профиля стоит, а что нет (необязательные пункты — только если выбраны) */
  public static List<ProfileResult> Check(ProfileHost host, IEnumerable<string>? optional = null) => Selected(optional).Select(i => i.Check(host)).ToList();

  /** Откатить всё, что профиль менял, к значениям до него */
  public static void Revert(ProfileHost host, ProfileState state)
  {
    foreach (var item in Items) item.Revert(host, state);
    state.Version = "";
    state.AppliedAt = 0;
  }
}
