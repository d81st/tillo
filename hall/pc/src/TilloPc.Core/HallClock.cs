namespace TilloPc.Core;

/**
 * Часы сервера зала на этом компьютере. Время сессии считает касса; компьютер лишь знает, сколько показывают
 * её часы, и дальше отсчитывает по монотонному счётчику системы. Поэтому перевод часов Windows ничего не даёт:
 * купленное время от этого не прибавится.
 */
public sealed class HallClock(TimeProvider time)
{
  private readonly object _gate = new();
  private long? _serverMs;
  private long _stamp;

  /** Сверка: касса прислала свои часы */
  public void Sync(long serverTime)
  {
    lock (_gate)
    {
      _serverMs = serverTime;
      _stamp = time.GetTimestamp();
    }
  }

  public bool Synced
  {
    get { lock (_gate) return _serverMs is not null; }
  }

  /** Сейчас по часам кассы, мс. До первой сверки — по своим часам (ничего по ним не решается) */
  public long Now
  {
    get
    {
      lock (_gate)
      {
        if (_serverMs is null) return time.GetUtcNow().ToUnixTimeMilliseconds();
        return _serverMs.Value + (long)time.GetElapsedTime(_stamp).TotalMilliseconds;
      }
    }
  }
}
