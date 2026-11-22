namespace TilloPc.Core;

/**
 * Что гость не должен нажать, пока стол закрыт. Во время игры клавиши уходят в игру:
 * иначе зависший CS2 не закрыть. Окно и перехват только спрашивают сюда — правила проверяются без Windows.
 * Ctrl+Alt+Del до программы не доходит: кнопки этого экрана гасит политика на весь компьютер при установке.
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

  /** Идёт сессия — стол открыт, перехват снят. В остальных режимах экран закрыт */
  public static bool DeskClosed(ScreenMode mode) => mode != ScreenMode.Session;

  /**
   * true — нажатие не доходит до рабочего стола. deskClosed = false: игра и Alt+F4 получают клавишу.
   * Выход администратора не глотаем и на закрытом столе: окно само спросит ПИН.
   */
  public static bool Swallow(KioskChord c, bool deskClosed)
  {
    if (!deskClosed || IsAdminExit(c)) return false;
    // Клавиша Windows, меню и сочетания, которые открывают пуск, диспетчер или соседнее окно
    if (c.Win || c.VirtualKey is VkLWin or VkRWin or VkApps) return true;
    if (c.Alt && c.VirtualKey is VkTab or VkEscape or VkF4 or VkSpace) return true;
    if (c.Control && c.VirtualKey == VkEscape) return true;
    if (c.Control && c.Alt && c.VirtualKey == VkDelete) return true;
    return false;
  }

  /**
   * Windows снимает перехват молча, если тот ответил слишком долго, и не пишет об этом.
   * Оба времени — миллисекунды с загрузки, как у GetLastInputInfo (32 бита, оборот каждые 49 суток).
   * 0 — ввода ещё не было, судить рано.
   */
  public static bool HookDropped(uint lastHookMs, uint lastSystemMs, uint slackMs = 2_000)
  {
    if (lastHookMs == 0 || lastSystemMs == 0) return false;
    // Разница без знака: система впереди — пропажа. Перехват впереди (его только что поставили) — нет.
    // Больше половины оборота — это не «система ушла вперёд», а счётчик моложе.
    var gap = lastSystemMs - lastHookMs;
    return gap > slackMs && gap < 0x8000_0000;
  }

  /** Код выхода, после которого сторож не поднимает программу снова: администратор вышел по ПИН */
  public const int AdminExitCode = 0;

  public static bool RestartAfter(int exitCode) => exitCode != AdminExitCode;
}
