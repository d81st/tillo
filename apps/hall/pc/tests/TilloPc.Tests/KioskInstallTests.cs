using TilloPc.Core;

namespace TilloPc.Tests;

/** Установка одним файлом: что запускает окно установки, что пишется в автозапуск и что видит администратор */
public sealed class KioskInstallTests
{
  [Fact]
  public void Double_click_opens_setup_and_commands_are_recognised()
  {
    Assert.Equal(SetupCommand.Setup, KioskInstall.Parse([]));
    Assert.Equal(SetupCommand.Install, KioskInstall.Parse(["--install"]));
    Assert.Equal(SetupCommand.Install, KioskInstall.Parse(["--INSTALL", "--parent", "42"]));
    Assert.Equal(SetupCommand.Uninstall, KioskInstall.Parse(["--uninstall"]));
    Assert.Equal(SetupCommand.ResetPairing, KioskInstall.Parse(["--reset-pairing"]));
    // Рабочий режим, сторож, учебный режим и запуски проверок — обычная работа программы, не установка
    Assert.Equal(SetupCommand.Run, KioskInstall.Parse(["--kiosk", "--watch"]));
    Assert.Equal(SetupCommand.Run, KioskInstall.Parse(["--training"]));
    Assert.Equal(SetupCommand.Run, KioskInstall.Parse(["--count", "2", "--data", "C:\\t"]));
    Assert.Equal(42, KioskInstall.ParentPid(["--uninstall", "--parent", "42"]));
    Assert.Null(KioskInstall.ParentPid(["--uninstall", "--parent"]));
  }

  [Fact]
  public void Autostart_and_uninstall_commands_quote_the_path()
  {
    var exe = KioskInstall.InstalledExe(@"C:\Program Files");
    Assert.Equal(Path.Combine(@"C:\Program Files", "Tillo", "TilloPc.exe"), exe);
    Assert.Equal($"\"{exe}\" --kiosk --watch", KioskInstall.RunCommand(exe));
    Assert.Equal($"\"{exe}\" --apply-update", KioskInstall.ApplyUpdateCommand(exe));
    Assert.Equal(SetupCommand.ApplyUpdate, KioskInstall.Parse(["--apply-update"]));
    Assert.Equal($"\"{exe}\" --uninstall", KioskInstall.UninstallCommand(exe));
    Assert.Equal(Path.Combine(Path.GetDirectoryName(exe)!, "TilloPc.old.exe"), KioskInstall.OldExe(exe));
    Assert.Contains("DisableTaskMgr", KioskInstall.Policies);
    Assert.Contains("HideFastUserSwitching", KioskInstall.Policies);
  }

  [Fact]
  public void Same_file_ignores_case_and_trailing_separator()
  {
    var dir = Path.Combine(Path.GetTempPath(), "Tillo");
    Assert.True(KioskInstall.SameFile(dir, dir + Path.DirectorySeparatorChar));
    Assert.False(KioskInstall.SameFile(Path.Combine(dir, "a.exe"), Path.Combine(dir, "b.exe")));
  }

  [Fact]
  public void Setup_window_explains_each_outcome()
  {
    Assert.Contains("войдите учётной записью гостя", KioskInstall.Describe(SetupCommand.Install, KioskInstall.ExitOk));
    Assert.Contains("Подключение к кассе сохранено", KioskInstall.Describe(SetupCommand.Uninstall, KioskInstall.ExitOk));
    Assert.Contains("Новый код", KioskInstall.Describe(SetupCommand.ResetPairing, KioskInstall.ExitOk));
    Assert.Contains("Отменено", KioskInstall.Describe(SetupCommand.Install, KioskInstall.ExitCancelled));
    Assert.Contains("администратора", KioskInstall.Describe(SetupCommand.Install, KioskInstall.ExitNeedsAdmin));
    Assert.Contains("install.log", KioskInstall.Describe(SetupCommand.Install, KioskInstall.ExitFailed));
  }

  [Fact]
  public void Guest_account_is_asked_for_and_gets_a_strong_random_password()
  {
    Assert.True(KioskInstall.WantsGuest(["--install", "--guest", "--parent", "7"]));
    Assert.False(KioskInstall.WantsGuest(["--install"]));
    Assert.Equal(SetupCommand.Install, KioskInstall.Parse(["--install", "--guest"]));
    // Имя латиницей: путь к профилю без русских букв (игры и античиты)
    Assert.Matches("^[A-Za-z]+$", KioskInstall.GuestUser);
    var seen = new HashSet<string>();
    for (var i = 0; i < 200; i++)
    {
      var p = KioskInstall.GuestPassword();
      Assert.Equal(28, p.Length);
      Assert.Contains(p, char.IsLower);
      Assert.Contains(p, char.IsUpper);
      Assert.Contains(p, char.IsDigit);
      Assert.Contains(p, c => "-_.!#".Contains(c));
      Assert.True(seen.Add(p), "пароль каждый раз новый");
    }
  }

  [Fact]
  public void After_install_with_guest_the_window_says_how_the_admin_gets_in()
  {
    var text = KioskInstall.Describe(SetupCommand.Install, KioskInstall.ExitOk, guest: true);
    Assert.Contains("сама войдёт как «Гость клуба»", text);
    Assert.Contains("Выйти и сменить пользователя", text);
    Assert.Contains("Учётная запись «Гость клуба», если была, осталась", KioskInstall.Describe(SetupCommand.Uninstall, KioskInstall.ExitOk));
  }
}
