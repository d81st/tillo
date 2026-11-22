using Microsoft.Win32;

namespace TilloPc.App;

/**
 * Политики текущего пользователя Windows на время работы клуба.
 * Диспетчер задач, блокировка экрана, смена пароля и выход из системы — с экрана Ctrl+Alt+Del.
 * Сам этот экран Windows не отдаёт программе; кнопки на нём для гостя пустые.
 * Снимаются, когда администратор вышел по ПИН: компьютер можно починить. Если программу сняли силой,
 * политики остаются — гость по-прежнему не откроет диспетчер.
 */
internal static class GuestPolicies
{
  private const string Path = @"Software\Microsoft\Windows\CurrentVersion\Policies\System";
  private static readonly string[] Names = ["DisableTaskMgr", "DisableLockWorkstation", "DisableChangePassword", "HideFastUserSwitching", "NoLogoff"];

  public static void Apply() => Set(1);

  public static void Restore() => Set(null);

  private static void Set(int? value)
  {
    if (!OperatingSystem.IsWindows()) return;
    try
    {
      using var key = Registry.CurrentUser.CreateSubKey(Path);
      if (key is null) return;
      foreach (var name in Names)
      {
        if (value is int v) key.SetValue(name, v, RegistryValueKind.DWord);
        else key.DeleteValue(name, throwOnMissingValue: false);
      }
    }
    catch (Exception e) when (e is UnauthorizedAccessException or System.Security.SecurityException or IOException)
    {
      // Нет прав на запись — перехват клавиш всё равно работает
    }
  }
}

/**
 * Запуск вместе со входом в Windows: сторож поднимает рабочий режим и поднимает его снова после сбоя.
 * Запись не снимается при выходе по ПИН — следующий вход гостя снова откроет программу.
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
