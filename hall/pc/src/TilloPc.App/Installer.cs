using System.Diagnostics;
using System.Security.AccessControl;
using System.Security.Principal;
using Microsoft.Win32;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Установка, обновление и удаление на игровом ПК (команды --install, --uninstall, --reset-pairing; что они значат —
 * TilloPc.Core/KioskInstall.cs). Запускается от имени администратора: окно установки просит права у Windows само.
 *
 * Программу после установки НЕ запускаем: ключ компьютера закрыт сейфом Windows той учётной записи, под которой
 * ПК подключили к кассе. Подключи его здесь, от администратора, — у гостя ключ не откроется и связь слетит.
 * Разделы реестра только открываем (CreateSubKey не стирает чужие значения) и меняем лишь свои значения.
 */
internal static class Installer
{
  private static string ProgramFiles => Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
  public static string InstalledExe => KioskInstall.InstalledExe(ProgramFiles);
  public static string DataDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Tillo");
  private static string LogPath => Path.Combine(DataDir, "install.log");

  /** Установлена ли программа: запись в «Программах» Windows (читается и без прав администратора) */
  public static string? InstalledVersion()
  {
    if (!OperatingSystem.IsWindows()) return null;
    using var key = Registry.LocalMachine.OpenSubKey(KioskInstall.UninstallKey);
    return key is null ? null : key.GetValue("DisplayVersion") as string ?? "";
  }

  public static bool IsAdmin() =>
    OperatingSystem.IsWindows() && new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator);

  /** Выполнить команду и вернуть код завершения (KioskInstall.Exit*) */
  public static int Run(SetupCommand command, string[] args)
  {
    if (!OperatingSystem.IsWindows()) return KioskInstall.ExitNotWindows;
    if (!IsAdmin()) return Fail(command, KioskInstall.ExitNeedsAdmin, "нужны права администратора");
    try
    {
      switch (command)
      {
        case SetupCommand.Install: Install(KioskInstall.WantsGuest(args)); break;
        case SetupCommand.Uninstall: Uninstall(KioskInstall.ParentPid(args)); break;
        case SetupCommand.ResetPairing: ResetPairing(); break;
        case SetupCommand.ApplyUpdate: ApplyUpdate(); break;
        default: return KioskInstall.ExitFailed;
      }
      Write($"{command}: готово");
      return KioskInstall.ExitOk;
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException or InvalidOperationException
      or IdentityNotMappedException or System.ComponentModel.Win32Exception)
    {
      return Fail(command, KioskInstall.ExitFailed, e.Message);
    }
  }

  private static void Install(bool guest)
  {
    var self = Environment.ProcessPath ?? throw new InvalidOperationException("не найден путь к программе");
    var target = InstalledExe;
    var version = typeof(Installer).Assembly.GetName().Version?.ToString(3) ?? "";
    Directory.CreateDirectory(Path.GetDirectoryName(target)!);
    if (!KioskInstall.SameFile(self, target))
    {
      // Обновление: работающий exe не перезаписать, но переименовать можно — гость доигрывает старой версией
      // Переименованная прошлым обновлением версия ещё работает (второе обновление до перезагрузки) — другое имя
      var old = KioskInstall.OldExe(target);
      TryDelete(old);
      if (File.Exists(old)) old = Path.Combine(Path.GetDirectoryName(target)!, $"TilloPc.old-{DateTime.UtcNow.Ticks}.exe");
      if (File.Exists(target)) File.Move(target, old, overwrite: true);
      File.Copy(self, target, overwrite: true);
      CleanupOldExe(target);
    }
    OpenDataDirForUsers();
    using (var policy = Registry.LocalMachine.CreateSubKey(KioskInstall.PolicyKey, writable: true))
    {
      foreach (var name in KioskInstall.Policies) policy.SetValue(name, 1, RegistryValueKind.DWord);
    }
    using (var run = Registry.LocalMachine.CreateSubKey(KioskInstall.RunKey, writable: true))
    {
      run.SetValue(KioskInstall.ValueName, KioskInstall.RunCommand(target), RegistryValueKind.String);
    }
    using (var entry = Registry.LocalMachine.CreateSubKey(KioskInstall.UninstallKey, writable: true))
    {
      entry.SetValue("DisplayName", KioskInstall.DisplayName);
      entry.SetValue("DisplayVersion", version);
      entry.SetValue("Publisher", KioskInstall.Publisher);
      entry.SetValue("InstallLocation", Path.GetDirectoryName(target)!);
      entry.SetValue("DisplayIcon", target);
      entry.SetValue("UninstallString", KioskInstall.UninstallCommand(target));
      entry.SetValue("NoModify", 1, RegistryValueKind.DWord);
      entry.SetValue("NoRepair", 1, RegistryValueKind.DWord);
      entry.SetValue("EstimatedSize", (int)(new FileInfo(target).Length / 1024), RegistryValueKind.DWord);
    }
    EnsureUpdateTask(target);
    // Учётная запись гостя — после программы: если с ней что-то не так, программа уже стоит, окно скажет, что именно
    if (guest) GuestAccount.Setup(Write);
    Write($"Установлено: {target}, версия {version}");
  }

  private static void Uninstall(int? parent)
  {
    using (var policy = Registry.LocalMachine.OpenSubKey(KioskInstall.PolicyKey, writable: true))
    {
      if (policy is not null) foreach (var name in KioskInstall.Policies) policy.DeleteValue(name, throwOnMissingValue: false);
    }
    using (var run = Registry.LocalMachine.OpenSubKey(KioskInstall.RunKey, writable: true)) run?.DeleteValue(KioskInstall.ValueName, false);
    using (var mine = Registry.CurrentUser.OpenSubKey(KioskInstall.RunKey, writable: true)) mine?.DeleteValue(KioskInstall.ValueName, false);
    Registry.LocalMachine.DeleteSubKeyTree(KioskInstall.UninstallKey, throwOnMissingSubKey: false);
    RunTool("schtasks.exe", ["/Delete", "/TN", KioskInstall.UpdateTask, "/F"]);
    GuestAccount.Remove(Write);
    StopOthers(parent);
    var dir = Path.GetDirectoryName(InstalledExe)!;
    if (!Directory.Exists(dir)) return;
    var self = Environment.ProcessPath ?? "";
    var inside = !string.IsNullOrEmpty(self) && KioskInstall.SameFile(Path.GetDirectoryName(self)!, dir);
    if (!inside)
    {
      try
      {
        Directory.Delete(dir, recursive: true);
        return;
      }
      catch (Exception e) when (e is IOException or UnauthorizedAccessException)
      {
        Write($"Папка программы занята, удалим чуть позже: {e.Message}");
      }
    }
    DeleteLater(dir);
  }

  /** Задание «при включении»: ставит выпуск, который программа скачала и проверила (по кнопке в кассе). Само ничего не скачивает */
  private static void EnsureUpdateTask(string exe)
  {
    var code = RunTool("schtasks.exe", ["/Create", "/TN", KioskInstall.UpdateTask, "/SC", "ONSTART", "/RU", "SYSTEM", "/RL", "HIGHEST", "/F", "/TR", KioskInstall.ApplyUpdateCommand(exe)]);
    if (code != 0) Write($"Задание обновления не создано (код {code}): обновление по сети работать не будет");
  }

  private static string UpdateDir => KioskInstall.UpdateDir(DataDir);

  /**
   * При включении компьютера (от имени системы): если программа скачала выпуск и касса его раздаёт — ставим.
   * Файл лежит в папке, куда пишет обычный пользователь, поэтому: берём копию в папку, куда гостю писать нельзя,
   * проверяем подпись, размер и SHA-256 уже у копии — и только её запускаем (--install ставит как обычное обновление).
   */
  private static void ApplyUpdate()
  {
    var current = InstalledVersion() ?? "";
    var stager = new UpdateStager(UpdateDir, ReleaseKey.Pem, current, (_, _) => throw new InvalidOperationException("Скачивание не здесь"));
    var offer = stager.Staged();
    if (offer is null)
    {
      Write("Обновление: ставить нечего");
      return;
    }
    if (offer.Version == current)
    {
      stager.Clear();
      return;
    }
    var work = Path.Combine(Path.GetDirectoryName(InstalledExe)!, "apply");
    Directory.CreateDirectory(work);
    var copy = Path.Combine(work, "TilloPc-new.exe");
    try
    {
      File.Copy(stager.StagedPath, copy, overwrite: true);
      if (new FileInfo(copy).Length != offer.Size || !UpdateStager.HashOf(copy).Equals(offer.Sha256, StringComparison.OrdinalIgnoreCase) || !ProgramUpdate.Verify(ReleaseKey.Pem, offer))
      {
        WriteUpdateResult(offer.Version, false, "выпуск не прошёл проверку перед установкой");
        stager.Clear();
        return;
      }
      using var p = Process.Start(new ProcessStartInfo(copy, "--install") { UseShellExecute = false, CreateNoWindow = true }) ?? throw new InvalidOperationException("не запустился установщик выпуска");
      if (!p.WaitForExit(TimeSpan.FromMinutes(2))) throw new InvalidOperationException("установка выпуска не закончилась за 2 минуты");
      var ok = p.ExitCode == KioskInstall.ExitOk;
      WriteUpdateResult(offer.Version, ok, ok ? "" : $"установщик выпуска вернул код {p.ExitCode}");
      Write($"Обновление до {offer.Version}: {(ok ? "поставлено" : "не получилось")}");
      stager.Clear();
    }
    finally
    {
      TryDelete(copy);
    }
  }

  /** Чем кончилось обновление при включении: программа покажет кассе, если не вышло. Только сообщение — решений по нему не принимается */
  private static void WriteUpdateResult(string version, bool ok, string error)
  {
    try
    {
      Directory.CreateDirectory(UpdateDir);
      File.WriteAllText(Path.Combine(UpdateDir, "result.json"), System.Text.Json.JsonSerializer.Serialize(new { version, ok, error }));
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
    }
  }

  private static int RunTool(string file, string[] args)
  {
    try
    {
      using var p = Process.Start(new ProcessStartInfo(file, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true });
      if (p is null) return -1;
      p.StandardOutput.ReadToEnd();
      p.StandardError.ReadToEnd();
      p.WaitForExit(15_000);
      return p.HasExited ? p.ExitCode : -1;
    }
    catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
    {
      return -1;
    }
  }

  private static void ResetPairing()
  {
    TryDelete(Path.Combine(DataDir, "pc.json"));
    TryDelete(Path.Combine(DataDir, "pc.json.tmp"));
  }

  /**
   * Папка настроек — на запись всем пользователям компьютера (группа «Пользователи» по номеру: в русской и английской
   * Windows она называется по-разному). Иначе папка, созданная администратором, у гостя только на чтение.
   * Правило — и на уже лежащие там файлы.
   */
  private static void OpenDataDirForUsers()
  {
    var users = new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null);
    var dir = Directory.CreateDirectory(DataDir);
    var acl = dir.GetAccessControl();
    acl.AddAccessRule(new FileSystemAccessRule(users, FileSystemRights.Modify, InheritanceFlags.ContainerInherit | InheritanceFlags.ObjectInherit, PropagationFlags.None, AccessControlType.Allow));
    dir.SetAccessControl(acl);
    foreach (var file in dir.EnumerateFiles("*", SearchOption.AllDirectories))
    {
      var fa = file.GetAccessControl();
      fa.AddAccessRule(new FileSystemAccessRule(users, FileSystemRights.Modify, AccessControlType.Allow));
      file.SetAccessControl(fa);
    }
  }

  /** Удаление: остальные копии программы закрываем (сторож — дважды: он успевает поднять программу). Себя и окно установки — нет */
  private static void StopOthers(int? parent)
  {
    var me = Environment.ProcessId;
    for (var round = 0; round < 3; round++)
    {
      // И переименованные при обновлении копии (TilloPc.old…): они держат папку программы
      foreach (var p in Process.GetProcesses())
      {
        using (p)
        {
          if (p.Id == me || p.Id == parent || !p.ProcessName.StartsWith("TilloPc", StringComparison.OrdinalIgnoreCase)) continue;
          try
          {
            p.Kill(entireProcessTree: true);
            p.WaitForExit(3000);
          }
          catch (Exception e) when (e is InvalidOperationException or System.ComponentModel.Win32Exception)
          {
          }
        }
      }
      Thread.Sleep(300);
    }
  }

  /** Папку, из которой запущены мы сами (или занятую), удаляет маленький скрипт, когда мы закроемся */
  private static void DeleteLater(string dir)
  {
    var script = Path.Combine(Path.GetTempPath(), $"tillo-remove-{Guid.NewGuid():N}.cmd");
    File.WriteAllText(script, string.Join("\r\n",
      "@echo off",
      "for /l %%i in (1,1,30) do (",
      $"  rmdir /s /q \"{dir}\" 2>nul",
      $"  if not exist \"{dir}\" goto done",
      "  ping -n 3 127.0.0.1 >nul",
      ")",
      ":done",
      "del \"%~f0\""));
    Process.Start(new ProcessStartInfo("cmd.exe", ["/c", script]) { UseShellExecute = false, CreateNoWindow = true })?.Dispose();
  }

  private static void TryDelete(string path)
  {
    try
    {
      if (File.Exists(path)) File.Delete(path);
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
    }
  }

  private static int Fail(SetupCommand command, int code, string why)
  {
    Write($"{command}: не получилось — {why}");
    return code;
  }

  private static void Write(string line)
  {
    try
    {
      Directory.CreateDirectory(DataDir);
      File.AppendAllText(LogPath, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {line}{Environment.NewLine}");
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
    }
  }

  /** Последняя строка журнала установки — для окна, если что-то пошло не так */
  public static string? LastLogLine()
  {
    try
    {
      return File.Exists(LogPath) ? File.ReadLines(LogPath).LastOrDefault() : null;
    }
    catch (IOException)
    {
      return null;
    }
  }

  /** При запуске программы и после обновления: прежние версии больше не нужны (работающую не удалить — останется до следующего раза) */
  public static void CleanupOldExe(string? exe = null)
  {
    exe ??= Environment.ProcessPath;
    var dir = string.IsNullOrEmpty(exe) ? null : Path.GetDirectoryName(exe);
    if (dir is null || !Directory.Exists(dir)) return;
    foreach (var old in Directory.EnumerateFiles(dir, "TilloPc.old*.exe")) TryDelete(old);
  }
}
