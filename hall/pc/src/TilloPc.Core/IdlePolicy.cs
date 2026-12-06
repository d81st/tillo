namespace TilloPc.Core;

/**
 * Простой гостя у свободного компьютера: когда стереть недописанный вход и когда погасить монитор.
 * Только решения — сами системные вызовы (время простоя, питание монитора) в программе ПК.
 */
public static class IdlePolicy
{
  /** Недописанный вход (логин, ПИН, правила клуба, пополнение) пора стереть: гость ушёл, не закончив */
  public static bool LoginExpired(long idleMs, int loginIdleSec) => loginIdleSec > 0 && idleMs >= loginIdleSec * 1000L;

  /**
   * Монитор можно гасить: компьютер свободен или на обслуживании, и никто не трогал мышь и клавиатуру
   * дольше заданного. Во время сессии, паузы и «время вышло» монитор не гасится — гость рядом.
   */
  public static bool MonitorShouldSleep(ScreenView v, long idleMs) =>
    v.MonitorOffMin > 0 && v.Mode is ScreenMode.Free or ScreenMode.Service && idleMs >= v.MonitorOffMin * 60_000L;

  /** Монитор нужен включённым: экран перешёл в состояние, где гасить нельзя (посадили гостя, настройку выключили) */
  public static bool MonitorMustWake(ScreenView v) => v.MonitorOffMin <= 0 || v.Mode is not (ScreenMode.Free or ScreenMode.Service);
}
