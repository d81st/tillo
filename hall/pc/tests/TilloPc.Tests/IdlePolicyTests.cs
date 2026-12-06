using TilloPc.Core;

namespace TilloPc.Tests;

/** Простой у свободного ПК: когда стирать вход и гасить монитор */
public sealed class IdlePolicyTests
{
  [Fact]
  public void Login_is_cleared_after_the_configured_idle_time_only()
  {
    Assert.False(IdlePolicy.LoginExpired(59_999, 60));
    Assert.True(IdlePolicy.LoginExpired(60_000, 60));
    Assert.False(IdlePolicy.LoginExpired(10 * 60_000, 0));
  }

  [Fact]
  public void Monitor_sleeps_only_when_free_or_service_and_idle_long_enough()
  {
    var free = new ScreenView { Mode = ScreenMode.Free, MonitorOffMin = 10 };
    Assert.False(IdlePolicy.MonitorShouldSleep(free, 9 * 60_000));
    Assert.True(IdlePolicy.MonitorShouldSleep(free, 10 * 60_000));
    Assert.True(IdlePolicy.MonitorShouldSleep(free with { Mode = ScreenMode.Service }, 10 * 60_000));
    foreach (var mode in new[] { ScreenMode.Session, ScreenMode.Paused, ScreenMode.TimeUp, ScreenMode.NotPaired })
      Assert.False(IdlePolicy.MonitorShouldSleep(free with { Mode = mode }, 99 * 60_000), mode.ToString());
    Assert.False(IdlePolicy.MonitorShouldSleep(free with { MonitorOffMin = 0 }, 99 * 60_000));
  }

  [Fact]
  public void Sleeping_monitor_wakes_when_a_guest_is_seated_or_the_setting_is_off()
  {
    var free = new ScreenView { Mode = ScreenMode.Free, MonitorOffMin = 10 };
    Assert.False(IdlePolicy.MonitorMustWake(free));
    Assert.True(IdlePolicy.MonitorMustWake(free with { Mode = ScreenMode.Session }));
    Assert.True(IdlePolicy.MonitorMustWake(free with { MonitorOffMin = 0 }));
  }

  [Fact]
  public void Rules_and_idle_settings_reach_the_screen_and_login_carries_the_consent()
  {
    var v = ScreenView.From(new PcState { Club = "A", PcName = "ПК 1", RulesText = "1. Не курить.", LoginIdleSec = 30, MonitorOffMin = 15 }, 0, true, true);
    Assert.Equal(("1. Не курить.", 30, 15), (v.RulesText, v.LoginIdleSec, v.MonitorOffMin));
    // Старая касса ничего не присылает: правил нет, вход очищается через минуту, монитор не гасится
    var old = ScreenView.From(new PcState { Club = "A" }, 0, true, true);
    Assert.Equal(("", 60, 0), (old.RulesText, old.LoginIdleSec, old.MonitorOffMin));
    Assert.DoesNotContain("acceptRules", Wire.Login(1, "aziz", "1234"));
    Assert.Contains("\"acceptRules\":true", Wire.Login(1, "aziz", "1234", acceptRules: true));
  }
}
