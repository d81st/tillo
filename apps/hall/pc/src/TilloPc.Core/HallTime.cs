namespace TilloPc.Core;

/**
 * Время зала для экрана блокировки: часы кассы плюс сдвиг пояса зала. Часы Windows на ПК не нужны —
 * гость видит то же время, что у администратора, даже если на компьютере оно сбито.
 */
public static class HallTime
{
  private static readonly string[] Days = ["воскресенье", "понедельник", "вторник", "среда", "четверг", "пятница", "суббота"];
  private static readonly string[] Months = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

  /** Местное время зала по часам кассы (мс с 1970, UTC) и сдвигу пояса */
  public static DateTime Local(long serverNowMs, int tzOffsetMin) =>
    DateTimeOffset.FromUnixTimeMilliseconds(serverNowMs).UtcDateTime.AddMinutes(tzOffsetMin);

  /** «21:05» */
  public static string Clock(DateTime local) => $"{local.Hour:00}:{local.Minute:00}";

  /** «суббота, 6 декабря» */
  public static string Date(DateTime local) => $"{Days[(int)local.DayOfWeek]}, {local.Day} {Months[local.Month - 1]}";
}
