namespace TilloPc.Core;

/** Что сейчас на экране компьютера */
public enum ScreenMode
{
  /** Компьютер ещё не подключён к кассе: форма «адрес кассы и код» */
  NotPaired,
  /** Свободен: экран блокировки, вход гостя */
  Free,
  /** На обслуживании: экран блокировки с пометкой, сесть нельзя */
  Service,
  /** Идёт сессия: экран открыт, в углу — остаток времени */
  Session,
  /** Пауза: время стоит, экран закрыт */
  Paused,
  /** Купленное время вышло: экран закрыт сразу, не дожидаясь кассы */
  TimeUp,
}

/** Предупреждение о скором конце времени */
public enum TimeWarning
{
  None,
  FiveMinutes,
  OneMinute,
}

/**
 * Снимок экрана: всё, что нужно окну, чтобы нарисовать себя. Окно ничего не решает само —
 * только показывает этот снимок, поэтому вся логика проверяется без Windows.
 */
public sealed record ScreenView
{
  public ScreenMode Mode { get; init; }
  public string Club { get; init; } = "";
  /** Фирменный стиль клуба; null — обычный вид */
  public BrandState? Brand { get; init; }
  public string PcName { get; init; } = "";
  public string Zone { get; init; } = "";
  public IReadOnlyList<PriceLine> Prices { get; init; } = [];
  /** Сдвиг местного времени зала от UTC, минут */
  public int TzOffsetMin { get; init; }
  /** Бронь, которая держит этот компьютер; null — не держит */
  public ReservationState? Reservation { get; init; }
  /** «Позвать администратора»: "", "wait" или "coming" */
  public string Call { get; init; } = "";
  public string RulesText { get; init; } = "";
  public int LoginIdleSec { get; init; } = 60;
  public int MonitorOffMin { get; init; }
  /** Есть связь с кассой прямо сейчас */
  public bool Online { get; init; }
  public string? SessionId { get; init; }
  public string Guest { get; init; } = "";
  /** Сколько осталось, мс. null — без лимита (или сессии нет) */
  public long? RemainingMs { get; init; }
  /** Без лимита: сколько наиграно по кассе; null — время куплено заранее */
  public SpentState? Spent { get; init; }
  /** Гость с аккаунтом — может закончить сам */
  public bool Account { get; init; }
  public TimeWarning Warning { get; init; }
  /** Пояснение для экрана подключения: почему код не подошёл, почему ключ отозван */
  public string? Notice { get; init; }
  /** Касса не принимает: связь по Wi-Fi, а Wi-Fi компьютерам выключен — на экране «подключите кабель» */
  public bool WifiRefused { get; init; }

  /** Экран закрыт — это касса видит в status */
  public bool Locked => Mode != ScreenMode.Session;

  public static readonly long FiveMinutesMs = 5 * 60_000;
  public static readonly long OneMinuteMs = 60_000;

  /**
   * Правила экрана. Касса присылает желаемое состояние; компьютер сам добавляет только одно —
   * закрывается, когда купленное время вышло, даже если касса молчит (нет связи).
   */
  public static ScreenView From(PcState? state, long now, bool online, bool paired, string? notice = null)
  {
    if (!paired) return new ScreenView { Mode = ScreenMode.NotPaired, Notice = notice };
    // Подключён, но кассу ещё не видел (запуск без связи): закрыто
    if (state is null) return new ScreenView { Mode = ScreenMode.Free, Online = online, Notice = notice };

    var view = new ScreenView { Club = state.Club, Brand = state.Brand, PcName = state.PcName, Zone = state.Zone, Prices = state.Prices, TzOffsetMin = state.TzOffsetMin, Reservation = state.Reservation, Call = state.Call, RulesText = state.RulesText, LoginIdleSec = state.LoginIdleSec, MonitorOffMin = state.MonitorOffMin, Online = online, Notice = notice };
    if (state.Service) return view with { Mode = ScreenMode.Service };
    var s = state.Session;
    if (s is null) return view with { Mode = ScreenMode.Free };
    view = view with { SessionId = s.Id, Guest = s.Guest, Account = s.Account, Spent = s.Spent };
    if (s.Paused) return view with { Mode = ScreenMode.Paused, RemainingMs = s.RemainingMs };
    // Сессия есть, но касса закрыла экран (например, ждёт подтверждения) — закрыто
    if (state.Locked) return view with { Mode = ScreenMode.Free };
    if (s.EndsAt is null) return view with { Mode = ScreenMode.Session };
    var left = s.EndsAt.Value - now;
    if (left <= 0) return view with { Mode = ScreenMode.TimeUp, RemainingMs = 0 };
    var warning = left <= OneMinuteMs ? TimeWarning.OneMinute : left <= FiveMinutesMs ? TimeWarning.FiveMinutes : TimeWarning.None;
    return view with { Mode = ScreenMode.Session, RemainingMs = left, Warning = warning };
  }
}
