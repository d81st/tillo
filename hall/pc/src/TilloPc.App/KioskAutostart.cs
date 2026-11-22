using Microsoft.Win32;

namespace TilloPc.App;

/**
 * Запуск вместе со входом в Windows: сторож поднимает рабочий режим и поднимает его снова после сбоя.
 * Запись не снимается при выходе по ПИН — следующий вход гостя снова откроет программу.
 * Диспетчер задач и смена пользователя — не здесь: их ставит установщик на весь компьютер и не снимает.
 */
internal static class KioskAutostart
{
  private const string Run = @"Software\Microsoft\Windows\CurrentVersion\Run";
  public const string ValueName = "TilloPc";

  public static void Ensure()
  {
    if (!OperatingSystem.IsWindows()) return;
    var exe = Environment.ProcessPath;
    if (string.IsNullOrEmpty(exe)) return;
    try
    {
      using var key = Registry.CurrentUser.CreateSubKey(Run);
      key?.SetValue(ValueName, $"\"{exe}\" --kiosk --watch");
    }
    catch (Exception e) when (e is UnauthorizedAccessException or System.Security.SecurityException or IOException)
    {
    }
  }
}
