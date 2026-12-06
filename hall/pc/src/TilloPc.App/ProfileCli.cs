using System.Diagnostics;
using System.Runtime.Versioning;
using System.Text;
using System.Text.Json;
using Microsoft.Win32;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Профиль Tillo из командной строки (на Windows, от имени администратора). Программа — оконная, поэтому отчёт пишется в файл
 * (--out, по умолчанию %ProgramData%\Tillo\profile-report.txt), а результат — в коде завершения.
 *   TilloPc.exe --profile apply [--optional sec.usb,…]   поставить профиль (прежние значения — в profile.json рядом)
 *   TilloPc.exe --profile check [--optional …]           проверить, что стоит; код 0 — всё как нужно, 1 — есть расхождения
 *   TilloPc.exe --profile revert                         вернуть прежние значения
 *   TilloPc.exe --readiness                              годится ли компьютер: Windows 11, выпуск, TPM 2.0, Secure Boot, лицензия
 *   --data <папка>   где state и отчёт; --out <файл>   отчёт
 * Коды: 0 — хорошо; 1 — расхождения или предупреждения; 2 — нужны права администратора; 3 — не получилось; 5 — не Windows; 6 — есть «Fail».
 */
internal static class ProfileCli
{
  public const int ExitOk = 0;
  public const int ExitDiff = 1;
  public const int ExitNeedsAdmin = 2;
  public const int ExitFailed = 3;
  public const int ExitNotWindows = 5;
  public const int ExitReadinessFail = 6;

  public static bool Wants(string[] args) =>
    args.Any(a => a.Equals("--profile", StringComparison.OrdinalIgnoreCase) || a.Equals("--readiness", StringComparison.OrdinalIgnoreCase) || a.Equals("--updates", StringComparison.OrdinalIgnoreCase));

  private static string? Arg(string[] args, string name)
  {
    var i = Array.FindIndex(args, a => a.Equals(name, StringComparison.OrdinalIgnoreCase));
    return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
  }

  public static int Run(string[] args)
  {
    var data = Arg(args, "--data") ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "Tillo");
    var report = Arg(args, "--out") ?? Path.Combine(data, "profile-report.txt");
    var text = new StringBuilder();
    int code;
    try
    {
      Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(report))!);
      code = OperatingSystem.IsWindows() ? RunWindows(args, data, text) : ExitNotWindows;
      if (code == ExitNotWindows) text.AppendLine("Профиль Windows — только на Windows.");
    }
    catch (Exception e) when (e is UnauthorizedAccessException or System.Security.SecurityException)
    {
      text.AppendLine($"Нужны права администратора: {e.Message}");
      code = ExitNeedsAdmin;
    }
    catch (Exception e) when (e is IOException or InvalidOperationException or System.ComponentModel.Win32Exception or JsonException)
    {
      text.AppendLine($"Не получилось: {e.Message}");
      code = ExitFailed;
    }
    text.AppendLine($"код завершения: {code}");
    try { File.WriteAllText(report, text.ToString(), new UTF8Encoding(true)); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
    return code;
  }

  [SupportedOSPlatform("windows")]
  private static int RunWindows(string[] args, string data, StringBuilder text)
  {
    var optional = (Arg(args, "--optional") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
    using var registry = new WindowsRegistryStore();
    var host = new ProfileHost(registry, new WindowsProcessRunner());
    var statePath = Path.Combine(data, "profile.json");

    // Окно обновления Windows: открыть на ночь, закрыть, посмотреть
    if (args.Any(a => a.Equals("--updates", StringComparison.OrdinalIgnoreCase)))
    {
      var what = (Arg(args, "--updates") ?? "").ToLowerInvariant();
      if (what is "window" or "hold" && !Installer.IsAdmin()) { text.AppendLine("Нужны права администратора компьютера."); return ExitNeedsAdmin; }
      var st = ProfileState.Load(statePath);
      switch (what)
      {
        case "window":
          WindowsProfile.SetUpdateWindow(host, st, open: true);
          st.Save(statePath);
          text.AppendLine($"Окно обновления открыто на {Environment.MachineName}: в 04:00 Windows поставит накопленные обновления. После перезагрузки закройте окно: --updates hold.");
          break;
        case "hold":
          WindowsProfile.SetUpdateWindow(host, st, open: false);
          st.Save(statePath);
          text.AppendLine($"Окно обновления закрыто на {Environment.MachineName}: Windows сам обновления не ставит.");
          break;
        case "status":
          text.AppendLine($"Окно обновления на {Environment.MachineName}: {(WindowsProfile.UpdateWindowOpen(host) ? "ОТКРЫТО — Windows поставит обновления ночью" : "закрыто — Windows сам обновления не ставит")}");
          break;
        default:
          text.AppendLine("Команда: --updates window | hold | status");
          return ExitFailed;
      }
      return ExitOk;
    }

    if (args.Any(a => a.Equals("--readiness", StringComparison.OrdinalIgnoreCase)))
    {
      var items = WindowsReadiness.Evaluate(WindowsFactsReader.Read(host.Runner));
      text.AppendLine($"Готовность компьютера к залу ({Environment.MachineName}):");
      text.Append(WindowsReadiness.Text(items));
      return WindowsReadiness.Verdict(items) switch { ReadinessLevel.Ok => ExitOk, ReadinessLevel.Warn => ExitDiff, _ => ExitReadinessFail };
    }

    var verb = (Arg(args, "--profile") ?? "").ToLowerInvariant();
    if (verb is "apply" or "revert" && !Installer.IsAdmin()) { text.AppendLine("Нужны права администратора компьютера."); return ExitNeedsAdmin; }
    var state = ProfileState.Load(statePath);
    List<ProfileResult> results;
    switch (verb)
    {
      case "apply":
        results = WindowsProfile.Apply(host, state, optional);
        state.Save(statePath);
        text.AppendLine($"Профиль Tillo {WindowsProfile.Version} поставлен на {Environment.MachineName}. Часть настроек (аппаратное планирование видеопамяти, USB) вступает в силу после перезагрузки.");
        break;
      case "check":
        results = WindowsProfile.Check(host, optional);
        text.AppendLine($"Проверка профиля Tillo {WindowsProfile.Version} на {Environment.MachineName} (в файле состояния: {(state.Version.Length > 0 ? state.Version : "профиль не ставился")}):");
        break;
      case "revert":
        WindowsProfile.Revert(host, state);
        state.Save(statePath);
        text.AppendLine($"Прежние значения возвращены на {Environment.MachineName}.");
        results = [];
        break;
      default:
        text.AppendLine("Команда: --profile apply | check | revert, или --readiness");
        return ExitFailed;
    }
    foreach (var r in results) text.AppendLine($"{(r.Ok ? "✓" : "✗")} {r.Title}{(r.Ok ? "" : " — " + r.Detail)}");
    return results.All(r => r.Ok) ? ExitOk : ExitDiff;
  }
}

/**
 * Реестр для профиля. HKEY_LOCAL_MACHINE — как есть. Подразделы «@users\…» — настройки пользователя: шаблон новых пользователей
 * (C:\Users\Default\NTUSER.DAT) и профиль «Гостя клуба», если он уже создан (загруженный куст — напрямую, иначе его файл подгружается
 * на время работы). Куст подгружается при первом обращении и выгружается в Dispose.
 */
[SupportedOSPlatform("windows")]
internal sealed class WindowsRegistryStore : IRegistryStore, IDisposable
{
  private const string DefaultHive = "TilloProfileDefault";
  private const string GuestHive = "TilloProfileGuest";
  private readonly List<string> _loaded = [];
  private RegistryKey? _default;
  private RegistryKey? _guest;
  private bool _opened;

  private static RegistryKey Base() => RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);

  /** Корни пользовательских настроек: [0] — шаблон новых пользователей, дальше — гость клуба, если есть */
  private List<RegistryKey> UserRoots()
  {
    if (!_opened)
    {
      _opened = true;
      var drive = Environment.GetEnvironmentVariable("SystemDrive") ?? "C:";
      _default = Load(DefaultHive, Path.Combine(drive + @"\", "Users", "Default", "NTUSER.DAT"));
      _guest = OpenGuest();
    }
    return new[] { _default, _guest }.Where(k => k is not null).Select(k => k!).ToList();
  }

  /** Профиль гостя: уже загруженный куст (гость вошёл) или его файл NTUSER.DAT; нет профиля — null */
  private RegistryKey? OpenGuest()
  {
    try
    {
      var sid = new System.Security.Principal.NTAccount(KioskInstall.GuestUser).Translate(typeof(System.Security.Principal.SecurityIdentifier)).Value;
      var live = Registry.Users.OpenSubKey(sid, writable: true);
      if (live is not null) return live;
      using var b = Base();
      using var pl = b.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\" + sid);
      var dir = pl?.GetValue("ProfileImagePath") as string;
      return dir is null ? null : Load(GuestHive, Path.Combine(Environment.ExpandEnvironmentVariables(dir), "NTUSER.DAT"));
    }
    catch (Exception e) when (e is System.Security.Principal.IdentityNotMappedException or System.Security.SecurityException or UnauthorizedAccessException or ArgumentException)
    {
      return null;
    }
  }

  private RegistryKey? Load(string name, string file)
  {
    if (!File.Exists(file)) return null;
    var psi = new ProcessStartInfo("reg.exe", $"load \"HKU\\{name}\" \"{file}\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
    using var p = Process.Start(psi);
    p?.WaitForExit(30_000);
    if (p is null || p.ExitCode != 0) return null;
    _loaded.Add(name);
    return Registry.Users.OpenSubKey(name, writable: true);
  }

  private static string Rel(string key) => key[Users.Prefix.Length..];

  public object? Get(string key, string name)
  {
    if (key.StartsWith(Users.Prefix, StringComparison.Ordinal))
    {
      var root = UserRoots().FirstOrDefault();
      using var k = root?.OpenSubKey(Rel(key));
      return k?.GetValue(name);
    }
    using var b = Base();
    using var hk = b.OpenSubKey(key);
    return hk?.GetValue(name);
  }

  public void Set(string key, string name, RegKind kind, object value)
  {
    var kindWin = kind == RegKind.DWord ? RegistryValueKind.DWord : RegistryValueKind.String;
    if (key.StartsWith(Users.Prefix, StringComparison.Ordinal))
    {
      foreach (var root in UserRoots())
      {
        using var k = root.CreateSubKey(Rel(key), writable: true);
        k.SetValue(name, value, kindWin);
      }
      return;
    }
    using var b = Base();
    using var hk = b.CreateSubKey(key, writable: true);
    hk.SetValue(name, value, kindWin);
  }

  public void Delete(string key, string name)
  {
    if (key.StartsWith(Users.Prefix, StringComparison.Ordinal))
    {
      foreach (var root in UserRoots())
      {
        using var k = root.OpenSubKey(Rel(key), writable: true);
        k?.DeleteValue(name, throwOnMissingValue: false);
      }
      return;
    }
    using var b = Base();
    using var hk = b.OpenSubKey(key, writable: true);
    hk?.DeleteValue(name, throwOnMissingValue: false);
  }

  public void Dispose()
  {
    _default?.Dispose();
    _guest?.Dispose();
    _default = _guest = null;
    if (_loaded.Count == 0) return;
    // Куст выгружается только когда все ссылки на него закрыты
    GC.Collect();
    GC.WaitForPendingFinalizers();
    foreach (var name in _loaded)
    {
      for (var i = 0; i < 5; i++)
      {
        var psi = new ProcessStartInfo("reg.exe", $"unload \"HKU\\{name}\"") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true };
        using var p = Process.Start(psi);
        p?.WaitForExit(30_000);
        if (p?.ExitCode == 0) break;
        Thread.Sleep(500);
      }
    }
    _loaded.Clear();
  }
}

[SupportedOSPlatform("windows")]
internal sealed class WindowsProcessRunner : IProcessRunner
{
  public string? Run(string file, string args)
  {
    try
    {
      var psi = new ProcessStartInfo(file, args) { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true, StandardOutputEncoding = Encoding.UTF8 };
      using var p = Process.Start(psi);
      if (p is null) return null;
      var output = p.StandardOutput.ReadToEnd();
      if (!p.WaitForExit(30_000)) { p.Kill(); return null; }
      return output;
    }
    catch (System.ComponentModel.Win32Exception) { return null; }
  }
}

/** Факты о Windows этого компьютера: версия и выпуск — из реестра, остальное — одним вызовом PowerShell */
[SupportedOSPlatform("windows")]
internal static class WindowsFactsReader
{
  private const string Script =
    "$ErrorActionPreference='SilentlyContinue';" +
    "$sb=$null; try { $sb = Confirm-SecureBootUEFI } catch { $sb=$null };" +
    "$tpm=(Get-CimInstance -Namespace root/cimv2/Security/MicrosoftTpm -ClassName Win32_Tpm | Select-Object -First 1).SpecVersion;" +
    "$lic=Get-CimInstance SoftwareLicensingProduct -Filter \"ApplicationID='55c92734-d682-4d71-983e-d6ec3f16059f' AND PartialProductKey IS NOT NULL\";" +
    "$act=$null; if ($lic) { $act = (@($lic | Where-Object { $_.LicenseStatus -eq 1 }).Count -gt 0) };" +
    "$uefi=$null; if ($null -ne $sb) { $uefi=$true } elseif (Test-Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\SecureBoot\\State') { $uefi=$true } else { $uefi=$false };" +
    "[pscustomobject]@{ secureBoot=$sb; tpm=\"$tpm\"; activated=$act; uefi=$uefi } | ConvertTo-Json -Compress";

  public static WindowsFacts Read(IProcessRunner runner)
  {
    using var b = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);
    using var cv = b.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
    var build = int.TryParse(cv?.GetValue("CurrentBuildNumber") as string, out var n) ? n : 0;
    var product = cv?.GetValue("ProductName") as string ?? "";
    // В Windows 11 в реестре до сих пор «Windows 10 Pro»: по номеру сборки поправляем
    if (build >= 22000) product = product.Replace("Windows 10", "Windows 11", StringComparison.Ordinal);
    var facts = new WindowsFacts
    {
      ProductName = product,
      EditionId = cv?.GetValue("EditionID") as string ?? "",
      Build = build,
      DisplayVersion = cv?.GetValue("DisplayVersion") as string ?? "",
      Is64Bit = Environment.Is64BitOperatingSystem,
    };
    var json = runner.Run("powershell.exe", "-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command \"" + Script.Replace("\"", "\\\"") + "\"");
    if (string.IsNullOrWhiteSpace(json)) return facts;
    try
    {
      using var doc = JsonDocument.Parse(json.Trim());
      var r = doc.RootElement;
      bool? B(string name) => r.TryGetProperty(name, out var e) && e.ValueKind is JsonValueKind.True or JsonValueKind.False ? e.GetBoolean() : null;
      return facts with { SecureBoot = B("secureBoot"), Uefi = B("uefi"), Activated = B("activated"), TpmSpec = r.TryGetProperty("tpm", out var t) ? t.GetString() ?? "" : "" };
    }
    catch (JsonException)
    {
      return facts;
    }
  }
}

/** Версия Windows и дата последнего установленного обновления — для напоминания в кассе */
[SupportedOSPlatform("windows")]
internal static class WindowsInfoReader
{
  public static WindowsInfo? Read()
  {
    using var b = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64);
    using var cv = b.OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
    var version = cv?.GetValue("DisplayVersion") as string ?? "";
    var build = int.TryParse(cv?.GetValue("CurrentBuildNumber") as string, out var n) ? n : 0;
    long? last = null;
    // Самое свежее установленное исправление; на любом выпуске читается без прав администратора
    var psi = new ProcessStartInfo("powershell.exe",
      "-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command \"$d=(Get-HotFix -ErrorAction SilentlyContinue | Where-Object { $_.InstalledOn } | Sort-Object InstalledOn -Descending | Select-Object -First 1).InstalledOn; if($d){ [DateTimeOffset]::new($d.Date, [TimeSpan]::Zero).ToUnixTimeMilliseconds() }\"")
    { RedirectStandardOutput = true, RedirectStandardError = true, UseShellExecute = false, CreateNoWindow = true };
    using var p = Process.Start(psi);
    if (p is not null)
    {
      var output = p.StandardOutput.ReadToEnd();
      if (!p.WaitForExit(60_000)) p.Kill();
      else if (long.TryParse(output.Trim(), out var ms) && ms > 0) last = ms;
    }
    return new WindowsInfo(version, build, last);
  }
}
