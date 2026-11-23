using Microsoft.Win32;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Запуск вместе со входом в Windows: сторож поднимает рабочий режим и поднимает его снова после сбоя.
 * Программа, поставленная установщиком (TilloPc.exe → «Установить»), запускается из записи на весь компьютер —
 * тогда своя запись пользователю не нужна и убирается (иначе после удаления программы у гостя осталась бы
 * запись на несуществующий файл). Без установщика (--kiosk вручную) — запись текущему пользователю, как раньше.
 * Запись не снимается при выходе по ПИН — следующий вход гостя снова откроет программу.
 */
internal static class KioskAutostart
{
  public static void Ensure()
  {
    if (!OperatingSystem.IsWindows()) return;
    var exe = Environment.ProcessPath;
    if (string.IsNullOrEmpty(exe)) return;
    try
    {
      using var machine = Registry.LocalMachine.OpenSubKey(KioskInstall.RunKey);
      using var key = Registry.CurrentUser.CreateSubKey(KioskInstall.RunKey);
      if (machine?.GetValue(KioskInstall.ValueName) is string) key?.DeleteValue(KioskInstall.ValueName, throwOnMissingValue: false);
      else key?.SetValue(KioskInstall.ValueName, KioskInstall.RunCommand(exe));
    }
    catch (Exception e) when (e is UnauthorizedAccessException or System.Security.SecurityException or IOException)
    {
    }
  }
}
