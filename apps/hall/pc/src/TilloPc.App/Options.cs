namespace TilloPc.App;

/**
 * Как запущена программа.
 *   TilloPc.exe                       окно установки (KioskInstall): установить, обновить, удалить, учебный режим
 *   TilloPc.exe --training            учебный режим: обычное окно «ПК», без настоящей блокировки
 *   TilloPc.exe --count 3             учебный режим: три «ПК» сразу — каждый со своим подключением к кассе
 *   TilloPc.exe --kiosk               рабочий режим игрового ПК: экран блокировки на весь экран поверх всего
 *   --hall 192.168.1.10:4780          адрес кассы — подставить в форму подключения
 *   --pair 123456                     подключиться к кассе этим кодом сразу (вместе с --hall) — для установки
 *                                     и автоматической проверки; в учебном режиме код — для первого «ПК»
 *   --data C:\path                    где хранить настройки (по умолчанию — ProgramData или LocalAppData)
 *   --kiosk --watch                   сторож: после сбоя программа поднимается снова; выход по ПИН сторож не поднимает
 */
internal sealed record Options
{
  public bool Kiosk { get; init; }
  public int Count { get; init; } = 1;
  public string Hall { get; init; } = "";
  public string? Pair { get; init; }
  public string? DataDir { get; init; }

  public static Options Parse(string[] args)
  {
    var o = new Options();
    for (var i = 0; i < args.Length; i++)
    {
      string Next() => i + 1 < args.Length ? args[++i] : "";
      o = args[i].ToLowerInvariant() switch
      {
        "--kiosk" => o with { Kiosk = true },
        "--count" => o with { Count = int.TryParse(Next(), out var n) ? Math.Clamp(n, 1, 20) : 1 },
        "--hall" => o with { Hall = Next() },
        "--data" => o with { DataDir = Next() },
        "--pair" => o with { Pair = Next() },
        _ => o,
      };
    }
    // Несколько «ПК» в одной программе — только в учебном режиме
    return o.Kiosk ? o with { Count = 1 } : o;
  }

  /** Каталог настроек и журнала */
  public string DataPath() =>
    DataDir ?? (Kiosk
      ? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Tillo")
      : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Tillo", "training"));
}
