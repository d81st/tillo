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
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkLWin)));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkRWin)));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkTab, alt: true)));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkF4, alt: true)));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkEscape, control: true)));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkEscape, control: true, shift: true)));
    Assert.True(KioskShield.Swallow(Key(KioskShield.VkDelete, control: true, alt: true)));
    // Обычные клавиши игры проходят
    Assert.False(KioskShield.Swallow(Key(0x57)));
    Assert.False(KioskShield.Swallow(Key(KioskShield.VkF4)));
    // Выход администратора программа должна увидеть
    var exit = Key(KioskShield.VkQ, alt: true, control: true, shift: true);
    Assert.True(KioskShield.IsAdminExit(exit));
    Assert.False(KioskShield.Swallow(exit));
  }

  [Fact]
  public void Watch_restarts_a_crash_and_stops_after_the_admin_pin()
  {
    Assert.True(KioskShield.RestartAfter(1));
    Assert.True(KioskShield.RestartAfter(-1));
    Assert.False(KioskShield.RestartAfter(KioskShield.AdminExitCode));
  }
}
