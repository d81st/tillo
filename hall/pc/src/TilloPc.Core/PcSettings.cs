using System.Text.Json;

namespace TilloPc.Core;

/** Что программа помнит между запусками */
public sealed record PcSettings
{
  /** Адрес кассы в сети клуба: «192.168.1.10:4780» */
  public string HallAddress { get; init; } = "";
  /** Постоянный ключ компьютера — выдаёт касса при подключении кодом */
  public string? Key { get; init; }
  /** Имя компьютера в зале — чтобы показать его даже до связи с кассой */
  public string PcName { get; init; } = "";
  /** Постоянный номер кассы: если её адрес сменился, программа ищет в сети именно эту кассу */
  public string HallId { get; init; } = "";
  /** ПИН выхода из программы (проверочная запись) — чтобы выйти можно было и без связи с кассой */
  public ExitPinState? ExitPin { get; init; }

  /**
   * Адрес кассы → адрес подключения компьютеров: ws://host:port/agent.
   * Принимает «192.168.1.10», «192.168.1.10:4780», «http://…». Без порта — 4780 (порт кассы по умолчанию).
   */
  public static Uri? AgentUri(string address)
  {
    var a = address.Trim();
    if (a.Length == 0) return null;
    if (!a.Contains("://", StringComparison.Ordinal)) a = "ws://" + a;
    if (!Uri.TryCreate(a, UriKind.Absolute, out var u) || string.IsNullOrEmpty(u.Host)) return null;
    var scheme = u.Scheme switch
    {
      "ws" or "http" => "ws",
      "wss" or "https" => "wss",
      _ => null,
    };
    if (scheme is null) return null;
    var port = u.IsDefaultPort && !address.Contains(":" + u.Port, StringComparison.Ordinal) ? 4780 : u.Port;
    return new UriBuilder(scheme, u.Host, port, "/agent").Uri;
  }
}

/** Где хранятся настройки */
public interface ISettingsStore
{
  PcSettings Load();
  void Save(PcSettings settings);
}

/**
 * Настройки в JSON-файле. На игровом ПК — %ProgramData%\Tillo\pc.json; закрыть файл от гостя
 * (права доступа, шифрование ключа) — этап 6, установщик.
 */
public sealed class FileSettingsStore(string path) : ISettingsStore
{
  private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web) { WriteIndented = true };

  public string Path { get; } = path;

  public PcSettings Load()
  {
    try
    {
      return File.Exists(Path) ? JsonSerializer.Deserialize<PcSettings>(File.ReadAllText(Path), Options) ?? new PcSettings() : new PcSettings();
    }
    catch (JsonException)
    {
      // Испорченный файл — как будто его нет: компьютер попросит подключить его заново
      return new PcSettings();
    }
  }

  public void Save(PcSettings settings)
  {
    var dir = System.IO.Path.GetDirectoryName(Path);
    if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
    // Сначала во временный файл, потом подмена: выключение посреди записи не испортит настройки
    var tmp = Path + ".tmp";
    File.WriteAllText(tmp, JsonSerializer.Serialize(settings, Options));
    File.Move(tmp, Path, overwrite: true);
  }
}

/** Настройки в памяти — для проверок */
public sealed class MemorySettingsStore(PcSettings? initial = null) : ISettingsStore
{
  public PcSettings Current { get; private set; } = initial ?? new PcSettings();
  public PcSettings Load() => Current;
  public void Save(PcSettings settings) => Current = settings;
}
