using TilloPc.Core;

namespace TilloPc.Tests;

/** Рабочий режим: какие клавиши гость не должен нажать и когда сторож поднимает программу снова */
public sealed class KioskShieldTests
{
  private static KioskChord Key(int vk, bool alt = false, bool control = false, bool shift = false, bool win = false) =>
    new(vk, alt, control, shift, win);

  [Fact]
  public void Shell_keys_are_swallowed_and_the_admin_exit_is_not()
  {
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkLWin), deskClosed: true));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkRWin), true));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkTab, alt: true), true));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkF4, alt: true), true));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkEscape, control: true), true));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkEscape, control: true, shift: true), true));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkDelete, control: true, alt: true), true));
    // Обычные клавиши игры проходят
    Assert.False(KioskShield.Swallow(Key(0x57), true));
    Assert.False(KioskShield.Swallow(Key(KioskShield.VkF4), true));
    // Во время сессии стол открыт: Alt+F4 и Alt+Tab уходят в игру, зависший CS2 можно закрыть
    Assert.False(KioskShield.Swallow(Key(KioskShield.VkF4, alt: true), deskClosed: false));
    Assert.False(KioskShield.Swallow(Key(KioskShield.VkTab, alt: true), false));
    Assert.False(KioskShield.DeskClosed(ScreenMode.Session));
    Assert.True(KioskShield.DeskClosed(ScreenMode.Free));
    Assert.True(KioskShield.DeskClosed(ScreenMode.TimeUp));
    // Выход администратора программа должна увидеть
    var exit = Key(KioskShield.VkQ, alt: true, control: true, shift: true);
    Assert.True(KioskShield.IsAdminExit(exit));
    Assert.False(KioskShield.Swallow(exit, true));
  }

  [Fact]
  public void Windows_dropping_the_hook_is_visible_as_input_the_hook_missed()
  {
    Assert.False(KioskShield.HookDropped(0, 5_000), "ввода ещё не было");
    Assert.False(KioskShield.HookDropped(10_000, 11_000), "перехват видел клавишу");
    Assert.True(KioskShield.HookDropped(10_000, 13_000), "система видела ввод, перехват — нет");
    Assert.False(KioskShield.HookDropped(uint.MaxValue - 500, 500), "оборот счётчика короче допуска — это не пропажа");
    Assert.False(KioskShield.HookDropped(10_000, 8_000), "перехват новее системы — его только что поставили");
  }

  [Fact]
  public void Watch_restarts_a_crash_and_stops_after_the_admin_pin()
  {
    Assert.True(KioskShield.RestartAfter(1));
    Assert.True(KioskShield.RestartAfter(-1));
    Assert.False(KioskShield.RestartAfter(KioskShield.AdminExitCode));
  }
}
