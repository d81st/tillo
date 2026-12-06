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

/** Реестр Windows (в проверках — подставной) */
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
  public const string Version = "1.0";

  private const string WU = @"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate";
  private const string AU = @"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU";
  private const string Cloud = @"SOFTWARE\Policies\Microsoft\Windows\CloudContent";

  private static RegValue D(string key, string name, int value) => new(key, name, RegKind.DWord, value);
  private static RegValue S(string key, string name, string value) => new(key, name, RegKind.String, value);

  /** Пункты профиля 1.0 */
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
      Id = "upd.schedule", Group = "Обновления", Title = "Устанавливать обновления в 04:00 (клуб закрыт с 03:00 до 10:00)",
      Why = "Обновления и перезагрузка — в нерабочее время", Rollback = "Возвращаются прежние значения политик обновления",
      Values = [D(AU, "NoAutoUpdate", 0), D(AU, "AUOptions", 4), D(AU, "ScheduledInstallDay", 0), D(AU, "ScheduledInstallTime", 4)],
      Watch = "Время 04:00 подходит клубу, который закрывается в 03:00; для другого графика поменять в профиле",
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
      Id = "sec.usb", Group = "Защита", Title = "Запрет USB-накопителей (флешек); мыши, клавиатуры и зарядка телефонов работают",
      Why = "Гость не принесёт и не унесёт файлы на флешке", Rollback = "Возвращается прежнее значение; вступает в силу после перезагрузки", Optional = true,
      Values = [D(@"SYSTEM\CurrentControlSet\Services\USBSTOR", "Start", 4)],
      Watch = "Не по умолчанию: гости часто приносят флешки с картами и сохранениями — решает клуб",
    },
  ];

  /** Пункты, которые ставятся: все, кроме необязательных, плюс выбранные клубом необязательные */
  public static IEnumerable<ProfileItem> Selected(IEnumerable<string>? optional = null)
  {
    var chosen = new HashSet<string>(optional ?? [], StringComparer.OrdinalIgnoreCase);
    return Items.Where(i => !i.Optional || chosen.Contains(i.Id));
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
