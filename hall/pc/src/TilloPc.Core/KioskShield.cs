namespace TilloPc.Core;

/**
 * Что гость не должен нажать в рабочем режиме. Окно и перехват клавиш только спрашивают сюда —
 * поэтому правила проверяются без Windows.
 * Ctrl+Alt+Del до программы не доходит: это экран Windows, его кнопки гасит политика пользователя.
 */
public readonly record struct KioskChord(int VirtualKey, bool Alt, bool Control, bool Shift, bool Win);

public static class KioskShield
{
  public const int VkTab = 0x09;
  public const int VkEscape = 0x1B;
  public const int VkSpace = 0x20;
  public const int VkDelete = 0x2E;
  public const int VkLWin = 0x5B;
  public const int VkRWin = 0x5C;
  public const int VkApps = 0x5D;
  public const int VkQ = 0x51;
  public const int VkF4 = 0x73;

  /** Администратор: спросить ПИН и выйти. Это нажатие программе нужно, глотать его нельзя */
  public static bool IsAdminExit(KioskChord c) =>
    c.Control && c.Alt && c.Shift && !c.Win && c.VirtualKey == VkQ;

  /** true — нажатие не доходит ни до рабочего стола, ни до игры */
  public static bool Swallow(KioskChord c)
  {
    if (IsAdminExit(c)) return false;
    // Клавиша Windows, меню и сочетания, которые открывают пуск, диспетчер или соседнее окно
    if (c.Win || c.VirtualKey is VkLWin or VkRWin or VkApps) return true;
    if (c.Alt && c.VirtualKey is VkTab or VkEscape or VkF4 or VkSpace) return true;
    if (c.Control && c.VirtualKey == VkEscape) return true;
    if (c.Control && c.Alt && c.VirtualKey == VkDelete) return true;
    return false;
  }

  /** Код выхода, после которого сторож не поднимает программу снова: администратор вышел по ПИН */
  public const int AdminExitCode = 0;

  public static bool RestartAfter(int exitCode) => exitCode != AdminExitCode;
}
