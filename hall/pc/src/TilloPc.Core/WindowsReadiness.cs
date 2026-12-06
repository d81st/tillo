namespace TilloPc.Core;

/**
 * Годится ли этот компьютер для зала: какая Windows, выпуск, версия, UEFI, безопасная загрузка, TPM 2.0, лицензия.
 * Факты собирает App (реестр и PowerShell на самом ПК), оценка — здесь, чтобы правила проверялись на любой системе.
 * Правила — из docs/NEXT_STAGE.md, часть Б: Windows 11 Pro 64-бит, версия 24H2/25H2, TPM 2.0 и Secure Boot включены, лицензия.
 */
public sealed record WindowsFacts
{
  public string ProductName { get; init; } = "";
  /** Professional, Core (Домашняя), Enterprise, IoTEnterprise, Education… */
  public string EditionId { get; init; } = "";
  public int Build { get; init; }
  public string DisplayVersion { get; init; } = "";
  public bool Is64Bit { get; init; }
  /** Загрузка в режиме UEFI (не «Устаревший»); null — не удалось определить */
  public bool? Uefi { get; init; }
  public bool? SecureBoot { get; init; }
  /** Версия спецификации TPM, например «2.0, 0, 1.38»; пусто — модуля нет */
  public string TpmSpec { get; init; } = "";
  /** Windows активирована лицензией */
  public bool? Activated { get; init; }
}

public enum ReadinessLevel
{
  Ok,
  Warn,
  Fail,
}

public sealed record ReadinessItem(string Id, string Title, ReadinessLevel Level, string Detail, string Fix);

public static class WindowsReadiness
{
  public static IReadOnlyList<ReadinessItem> Evaluate(WindowsFacts f)
  {
    var list = new List<ReadinessItem>();
    void Add(string id, string title, ReadinessLevel level, string detail, string fix = "") => list.Add(new ReadinessItem(id, title, level, detail, fix));

    // Версия Windows
    var name = string.IsNullOrWhiteSpace(f.ProductName) ? "Windows" : f.ProductName;
    if (f.Build >= 26100) Add("os", "Версия Windows", ReadinessLevel.Ok, $"{name} {f.DisplayVersion} (сборка {f.Build})");
    else if (f.Build >= 22000)
      Add("os", "Версия Windows", ReadinessLevel.Warn, $"{name} {f.DisplayVersion} (сборка {f.Build}) — старая версия 11 (до 24H2)", "Обновить до 24H2 или 25H2: новые версии игр и драйверов рассчитывают на них");
    else if (f.Build > 0)
      Add("os", "Версия Windows", ReadinessLevel.Fail, $"{name} (сборка {f.Build}) — Windows 10 для игрового клуба тупик", "Обновить до Windows 11 (если не позволяет железо — компьютер помечается на замену)");
    else Add("os", "Версия Windows", ReadinessLevel.Warn, "версию определить не удалось");

    // Выпуск
    var edition = f.EditionId.ToLowerInvariant();
    if (edition is "professional" or "professionalworkstation" or "enterprise" or "education" or "iotenterprise" or "enterprises")
      Add("edition", "Выпуск", ReadinessLevel.Ok, f.EditionId);
    else if (edition == "core" || edition == "coresinglelanguage")
      Add("edition", "Выпуск", ReadinessLevel.Warn, "Домашняя: часть политик профиля (обновления, службы) не действует", "Windows 11 Pro на каждый ПК");
    else Add("edition", "Выпуск", ReadinessLevel.Warn, string.IsNullOrEmpty(f.EditionId) ? "не определён" : f.EditionId);

    Add("x64", "Разрядность", f.Is64Bit ? ReadinessLevel.Ok : ReadinessLevel.Fail, f.Is64Bit ? "64-бит" : "32-бит", f.Is64Bit ? "" : "Нужна 64-битная Windows: Steam и античиты 32-бит не поддерживают");

    Add("uefi", "Режим загрузки BIOS", f.Uefi switch { true => ReadinessLevel.Ok, false => ReadinessLevel.Fail, _ => ReadinessLevel.Warn },
      f.Uefi switch { true => "UEFI", false => "устаревший (Legacy/CSM)", _ => "не удалось определить" },
      f.Uefi == false ? "Перейти на UEFI (нужен диск GPT) — без этого безопасная загрузка недоступна" : "");

    Add("secureboot", "Безопасная загрузка (Secure Boot)", f.SecureBoot switch { true => ReadinessLevel.Ok, false => ReadinessLevel.Fail, _ => ReadinessLevel.Warn },
      f.SecureBoot switch { true => "включена", false => "выключена", _ => "не удалось определить (Windows не в режиме UEFI?)" },
      f.SecureBoot == false ? "Включить в BIOS (раздел Boot / Secure Boot): Valorant, Battlefield 6 и другие античиты без неё не запускаются" : "");

    var tpm2 = f.TpmSpec.StartsWith("2.0", StringComparison.Ordinal);
    Add("tpm", "TPM 2.0", tpm2 ? ReadinessLevel.Ok : ReadinessLevel.Fail, tpm2 ? $"есть ({f.TpmSpec})" : string.IsNullOrEmpty(f.TpmSpec) ? "модуля нет или он выключен" : $"версия {f.TpmSpec}",
      tpm2 ? "" : "Включить в BIOS: у Intel он называется PTT, у AMD — fTPM (раздел Security / Advanced)");

    Add("activation", "Лицензия Windows", f.Activated switch { true => ReadinessLevel.Ok, false => ReadinessLevel.Fail, _ => ReadinessLevel.Warn },
      f.Activated switch { true => "активирована", false => "не активирована", _ => "не удалось определить" },
      f.Activated == false ? "Нужна лицензионная Windows на каждый ПК (иначе нет обновлений безопасности и законных оснований)" : "");
    return list;
  }

  /** Общий итог: самый тяжёлый уровень из пунктов */
  public static ReadinessLevel Verdict(IEnumerable<ReadinessItem> items) => items.Select(i => i.Level).DefaultIfEmpty(ReadinessLevel.Ok).Max();

  public static string Text(IEnumerable<ReadinessItem> items)
  {
    var sb = new System.Text.StringBuilder();
    foreach (var i in items)
    {
      var mark = i.Level switch { ReadinessLevel.Ok => "✓", ReadinessLevel.Warn => "!", _ => "✗" };
      sb.AppendLine($"{mark} {i.Title}: {i.Detail}");
      if (i.Fix.Length > 0 && i.Level != ReadinessLevel.Ok) sb.AppendLine($"    что сделать: {i.Fix}");
    }
    return sb.ToString();
  }
}

/** Что ПК сообщает кассе о своей Windows: версия («25H2»), номер сборки и когда ставились обновления */
public sealed record WindowsInfo(string Version, int Build, long? LastUpdateAt);
