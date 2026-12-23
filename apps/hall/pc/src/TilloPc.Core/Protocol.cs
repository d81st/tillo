using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace TilloPc.Core;

/*
 * Сообщения между программой ПК и кассой (сервером зала). Образец — apps/hall/src/protocol.ts:
 * названия полей и типы должны совпадать с ним один в один.
 */

/** Что должно быть на экране компьютера — касса присылает это состояние целиком */
public sealed record PcState
{
  /** Клуб — для экрана блокировки */
  public string Club { get; init; } = "";
  /** Имя компьютера в зале: «ПК 7» */
  public string PcName { get; init; } = "";
  /** Экран заблокирован. Во время идущей сессии — false */
  public bool Locked { get; init; } = true;
  /** На обслуживании: экран блокировки с пометкой, гость сесть не может */
  public bool Service { get; init; }
  public SessionState? Session { get; init; }
  /** ПИН выхода из программы — проверочная запись (сам ПИН касса не присылает); null — ПИН не задан */
  public ExitPinState? ExitPin { get; init; }
  /** Очистка после гостя: Accounts — выходить ли из игровых аккаунтов. Старая касса не присылает — выходить */
  public CleanupState Cleanup { get; init; } = new();
  /** Касса может попросить снимок экрана (включает администратор). Выключено — снимков не отдаём */
  public bool Screenshots { get; init; }
  /** Звук выключен из кассы: держим выключенным до конца сессии или пока касса не включит */
  public bool Muted { get; init; }
  /** Зона этого компьютера («VIP-1»); пусто — без зоны */
  public string Zone { get; init; } = "";
  /** Цены для экрана блокировки: что гость увидит, пока компьютер свободен */
  public List<PriceLine> Prices { get; init; } = [];
  /** Сдвиг местного времени зала от UTC, минут (Ташкент — 300): часы на экране показывают время зала, а не Windows */
  public int TzOffsetMin { get; init; }
  /** Бронь, которая держит свободный компьютер: кто и на какое время; null — компьютер никто не ждёт */
  public ReservationState? Reservation { get; init; }
  /** «Позвать администратора»: пусто — не звали, "wait" — позвали и ждём ответа, "coming" — администратор идёт */
  public string Call { get; init; } = "";
  /** Фирменный стиль клуба; null — обычный вид. Старая касса не присылает */
  public BrandState? Brand { get; init; }
  /** Правила клуба: показываются гостю при первом входе с аккаунтом; пусто — экран правил не нужен */
  public string RulesText { get; init; } = "";
  /** Экран входа очищается, если гость ничего не делает столько секунд; 0 — не очищается. Старая касса не присылает — минута */
  public int LoginIdleSec { get; init; } = 60;
  /** Выпуск программы, который касса просит поставить (раздача включена в кассе); null — ничего не просит */
  public UpdateOffer? Update { get; init; }
  /** Свободный ПК гасит монитор после столько минут простоя; 0 — не гасит */
  public int MonitorOffMin { get; init; }
  /** Список игр для экрана (игры зоны этого ПК); показываем только установленные */
  public List<GameEntry> Games { get; init; } = [];
  /** Запуск только из списка: игры, их лаунчеры и разрешённые программы (пути к программам или папкам) */
  public bool AllowOnly { get; init; }
  public List<string> AllowedApps { get; init; } = [];
}

/** Фирменный стиль: цвет «#rrggbb» (под белую надпись) и отпечаток логотипа — пусто, если его нет. Сам файл — BrandLogo */
public sealed record BrandState
{
  public string Accent { get; init; } = "";
  public string Logo { get; init; } = "";
}

/** Строка цен на экране: «1 час» — «15 000 сум» */
public sealed record PriceLine
{
  public string Title { get; init; } = "";
  public string Price { get; init; } = "";
}

/** Бронь на экране: на кого и с какого по какой час (мс, часы кассы) */
public sealed record ReservationState
{
  public string Guest { get; init; } = "";
  public long From { get; init; }
  public long To { get; init; }
}

public sealed record CleanupState
{
  public bool Accounts { get; init; } = true;
  /** Закрывать игры и программы, запущенные за сессию. Старая касса не присылает — закрывать */
  public bool Apps { get; init; } = true;
}

/** Проверочная запись ПИНа выхода: PBKDF2-SHA256 с солью — ПИН проверяется на самом ПК, даже без связи */
public sealed record ExitPinState
{
  public string Salt { get; init; } = "";
  public string Hash { get; init; } = "";
  public int Iter { get; init; }
}

public sealed record SessionState
{
  /** Номер сессии в зале */
  public string Id { get; init; } = "";
  public string Guest { get; init; } = "";
  /** Когда время закончится (мс, часы сервера зала). null — без лимита */
  public long? EndsAt { get; init; }
  /** Пауза: время стоит, экран закрыт. RemainingMs — сколько останется после продолжения */
  public bool Paused { get; init; }
  public long? RemainingMs { get; init; }
  /** Гость с аккаунтом: может закончить сам — несыгранное вернётся на баланс */
  public bool Account { get; init; }
  /** Без лимита: сколько наиграно — считает касса. null — время куплено заранее (или касса старая) */
  public SpentState? Spent { get; init; }
}

/** Наигранное в сессии без лимита на последний ответ кассы */
public sealed record SpentState
{
  public int Minutes { get; init; }
  public long Sum { get; init; }
}

/** Ответ кассы на login, logout и topup */
public sealed record RequestResult
{
  public bool Ok { get; init; }
  public string? Code { get; init; }
  public string? Message { get; init; }
  /** У topup: ссылка на оплату — показать QR-кодом */
  public string? PayUrl { get; init; }
  public long? Amount { get; init; }
  public long? ExpiresAt { get; init; }

  public static RequestResult Fail(string code, string message) => new() { Ok = false, Code = code, Message = message };
}

/** Коды закрытия соединения со стороны кассы */
public static class CloseCodes
{
  /** Этот же компьютер подключился ещё раз — старое соединение закрыто */
  public const int Replaced = 4001;
  /** Ключ отозван или компьютер убрали из зала */
  public const int Revoked = 4003;
  /** Неверный код или ключ, непонятное сообщение */
  public const int Rejected = 4004;
}

internal static class Wire
{
  public const int ProtocolVersion = 1;

  public static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
  {
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
  };

  public static string Write(object message) => JsonSerializer.Serialize(message, Json);

  public static T? Read<T>(JsonNode? node) => node is null ? default : node.Deserialize<T>(Json);

  /* Компьютер → касса */
  // net: «cable» / «wifi» / «other» — через что связь с кассой; null не отправляется (касса примет как старую версию)
  public static string Pair(string code, string machine, string version, string? net = null) => Write(new { t = "pair", code, machine, version, net });
  public static string Hello(string key, string machine, string version, string? net = null) => Write(new { t = "hello", key, machine, version, net });
  public static string Status(bool locked, string? sessionId) => Write(new StatusMsg(locked, sessionId));

  /** Статус со звуком: sound null — звукового устройства нет (касса так и покажет) */
  public static string Status(bool locked, string? sessionId, SoundState? sound, UpdateReport? update = null)
  {
    var o = new JsonObject { ["t"] = "status", ["locked"] = locked, ["sessionId"] = sessionId };
    o["sound"] = sound is null ? null : new JsonObject { ["muted"] = sound.Muted, ["volume"] = Math.Clamp(sound.Volume, 0, 100) };
    if (update is not null) o["update"] = new JsonObject { ["state"] = update.State, ["version"] = update.Version, ["error"] = update.Error };
    return o.ToJsonString();
  }
  public static string Ack(long id, bool ok = true, string? error = null) => Write(new AckMsg(id, ok, error));
  public static string Login(long id, string login, string pin, bool acceptRules = false) =>
    acceptRules ? Write(new { t = "login", id, login, pin, acceptRules = true }) : Write(new { t = "login", id, login, pin });
  /** Гость нажал «Позвать администратора» */
  public static string Call() => Write(new { t = "call" });
  public static string Logout(long id) => Write(new { t = "logout", id });
  public static string Topup(long id, string login, string pin, long amount) => Write(new { t = "topup", id, login, pin, amount });
  public static string Shot(long id, string mime, string data, int width, int height) => Write(new { t = "shot", id, ok = true, mime, data, width, height });
  public static string ShotFailed(long id, string error) => Write(new { t = "shot", id, ok = false, error });
  public static string Blocked(string name, string path) => Write(new { t = "blocked", name, path });
  public static string Launch(int gameId, long at) => Write(new { t = "launch", gameId, at });
  public static string Games(IEnumerable<int> installed, IEnumerable<FoundGame> found) =>
    Write(new { t = "games", installed, found = found.Select(f => new { kind = f.Kind, launch = f.Launch, name = f.Name, args = f.Args }) });

  // sessionId: null касса ждёт явно — поэтому отдельная запись без пропуска null
  private sealed record StatusMsg(
    [property: JsonPropertyName("locked")] bool Locked,
    [property: JsonPropertyName("sessionId"), JsonIgnore(Condition = JsonIgnoreCondition.Never)] string? SessionId)
  {
    [JsonPropertyName("t")] public string T => "status";
  }

  private sealed record AckMsg([property: JsonPropertyName("id")] long Id, [property: JsonPropertyName("ok")] bool Ok, [property: JsonPropertyName("error")] string? Error)
  {
    [JsonPropertyName("t")] public string T => "ack";
  }
}
