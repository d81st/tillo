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
  /** Название клуба и его фирменный стиль — экран верен с первой секунды, ещё без связи */
  public string Club { get; init; } = "";
  public BrandState? Brand { get; init; }
  /**
   * Отпечаток сертификата кассы (SHA-256, 64 знака): запоминается при подключении кодом. Дальше программа соединяется
   * только с кассой, предъявившей этот сертификат, — подставная касса в сети ключ компьютера не получит
   */
  public string HallPin { get; init; } = "";
  /** Постоянный номер кассы: если её адрес сменился, программа ищет в сети именно эту кассу */
  public string HallId { get; init; } = "";
  /** ПИН выхода из программы (проверочная запись) — чтобы выйти можно было и без связи с кассой */
  public ExitPinState? ExitPin { get; init; }
  /** Очистка после гостя: выходить из игровых аккаунтов (настройка кассы — чтобы работало и без связи) */
  public bool CleanupAccounts { get; init; } = true;
  /** После сессии закрывать игры и программы гостя (настройка кассы) */
  public bool CleanupApps { get; init; } = true;
  /**
   * С какого момента за компьютером гость, после которого ещё не убрано (мс, часы Windows). null — убрано.
   * Хранится в файле: выключили свет посреди сессии — очистка пройдёт после включения
   */
  public long? GuestSince { get; init; }

  /**
   * Адрес кассы → адрес подключения компьютеров: wss://host:port/agent (связь с кассой всегда шифрованная).
   * Принимает «192.168.1.10», «192.168.1.10:4780», «https://…» (и старые «ws://», «http://» — они читаются как шифрованные).
   * Без порта — 4780 (порт кассы по умолчанию).
   */
  public static Uri? AgentUri(string address)
  {
    var a = address.Trim();
    if (a.Length == 0) return null;
    if (!a.Contains("://", StringComparison.Ordinal)) a = "ws://" + a;
    if (!Uri.TryCreate(a, UriKind.Absolute, out var u) || string.IsNullOrEmpty(u.Host)) return null;
    if (u.Scheme is not ("ws" or "http" or "wss" or "https")) return null;
    var port = u.IsDefaultPort && !address.Contains(":" + u.Port, StringComparison.Ordinal) ? 4780 : u.Port;
    return new UriBuilder("wss", u.Host, port, "/agent").Uri;
  }
}

/** Где хранятся настройки */
public interface ISettingsStore
{
  PcSettings Load();
  void Save(PcSettings settings);
}

/**
 * Настройки в JSON-файле. На игровом ПК — %ProgramData%\Tillo\pc.json.
 * Ключ компьютера и проверочная запись ПИН в рабочем режиме закрываются сейфом Windows:
 * программа на этом компьютере их читает, копия файла на другом — нет.
 * Старый файл без шифра читается как раньше и при следующем сохранении закрывается.
 */
public sealed class FileSettingsStore(string path, ISecretBox? secrets = null) : ISettingsStore
{
  private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web) { WriteIndented = true };

  public string Path { get; } = path;

  public PcSettings Load()
  {
    try
    {
      if (!File.Exists(Path)) return new PcSettings();
      var raw = JsonSerializer.Deserialize<PcSettings>(File.ReadAllText(Path), Options) ?? new PcSettings();
      return raw with { Key = SecretBox.Open(raw.Key, secrets), ExitPin = OpenPin(raw.ExitPin) };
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
    var stored = settings with { Key = SecretBox.Seal(settings.Key, secrets), ExitPin = SealPin(settings.ExitPin) };
    // Сначала во временный файл, потом подмена: выключение посреди записи не испортит настройки
    var tmp = Path + ".tmp";
    File.WriteAllText(tmp, JsonSerializer.Serialize(stored, Options));
    File.Move(tmp, Path, overwrite: true);
  }

  private ExitPinState? OpenPin(ExitPinState? pin)
  {
    if (pin is null) return null;
    var salt = SecretBox.Open(pin.Salt, secrets);
    var hash = SecretBox.Open(pin.Hash, secrets);
    if (salt is null || hash is null) return null;
    return pin with { Salt = salt, Hash = hash };
  }

  private ExitPinState? SealPin(ExitPinState? pin)
  {
    if (pin is null) return null;
    return pin with { Salt = SecretBox.Seal(pin.Salt, secrets) ?? "", Hash = SecretBox.Seal(pin.Hash, secrets) ?? "" };
  }
}

/**
 * Сейф для строк в файле настроек. На Windows — DPAPI текущего пользователя.
 * В проверках — свой ящик. Без сейфа строки пишутся как есть (учебный режим).
 */
public interface ISecretBox
{
  string Seal(string plain);
  /** null — ящик не открылся (другой компьютер, другой пользователь, порча) */
  string? Open(string sealedText);
}

public static class SecretBox
{
  public const string Prefix = "win:";

  public static string? Open(string? stored, ISecretBox? box)
  {
    if (string.IsNullOrEmpty(stored)) return stored;
    if (!stored.StartsWith(Prefix, StringComparison.Ordinal)) return stored;
    return box?.Open(stored[Prefix.Length..]);
  }

  public static string? Seal(string? plain, ISecretBox? box)
  {
    if (string.IsNullOrEmpty(plain) || box is null) return plain;
    if (plain.StartsWith(Prefix, StringComparison.Ordinal)) return plain;
    return Prefix + box.Seal(plain);
  }
}

/** Настройки в памяти — для проверок */
public sealed class MemorySettingsStore(PcSettings? initial = null) : ISettingsStore
{
  public PcSettings Current { get; private set; } = initial ?? new PcSettings();
  public PcSettings Load() => Current;
  public void Save(PcSettings settings) => Current = settings;
}
