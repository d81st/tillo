using TilloPc.Core;

namespace TilloPc.Tests;

/** «Профиль Tillo» и проверка готовности Windows: логика без Windows (подставные реестр и powercfg) */
public sealed class ProfileTests
{
  private sealed class FakeRegistry : IRegistryStore
  {
    public readonly Dictionary<string, object> Values = new(StringComparer.OrdinalIgnoreCase);
    private static string K(string key, string name) => $"{key}|{name}";
    public object? Get(string key, string name) => Values.TryGetValue(K(key, name), out var v) ? v : null;
    public void Set(string key, string name, RegKind kind, object value) => Values[K(key, name)] = kind == RegKind.DWord ? Convert.ToInt32(value) : value;
    public void Delete(string key, string name) => Values.Remove(K(key, name));
  }

  private sealed class FakeRunner : IProcessRunner
  {
    public string Active = "381b4222-f694-41f0-9685-ff5bb260df2e";
    public readonly List<string> Calls = [];
    public string? Run(string file, string args)
    {
      Calls.Add($"{file} {args}");
      if (args.StartsWith("/getactivescheme", StringComparison.Ordinal)) return $"GUID схемы питания: {Active}  (Сбалансированная)";
      if (args.StartsWith("/setactive ", StringComparison.Ordinal)) Active = args["/setactive ".Length..];
      return "";
    }
  }

  private static (ProfileHost host, FakeRegistry reg, FakeRunner run) Host()
  {
    var reg = new FakeRegistry();
    var run = new FakeRunner();
    return (new ProfileHost(reg, run), reg, run);
  }

  private const string WU = @"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate";

  [Fact]
  public void Profile_items_are_documented_and_unique()
  {
    var ids = WindowsProfile.Items.Select(i => i.Id).ToList();
    Assert.Equal(ids.Count, ids.Distinct().Count());
    Assert.All(WindowsProfile.Items, i =>
    {
      Assert.False(string.IsNullOrWhiteSpace(i.Title));
      Assert.False(string.IsNullOrWhiteSpace(i.Why));
      Assert.False(string.IsNullOrWhiteSpace(i.Rollback));
      if (i is RegistryItem r) Assert.All(r.Values, v => Assert.True(v.Key.StartsWith("SYSTEM", StringComparison.Ordinal) || v.Key.StartsWith("SOFTWARE", StringComparison.Ordinal), v.Key));
    });
    // Необязательное — только то, что клуб выбирает сам
    Assert.Equal(["sec.usb"], WindowsProfile.Items.Where(i => i.Optional).Select(i => i.Id));
  }

  [Fact]
  public void Apply_sets_everything_but_optional_and_check_agrees()
  {
    var (host, reg, run) = Host();
    var state = new ProfileState();
    Assert.All(WindowsProfile.Check(host), r => Assert.False(r.Ok, r.Title));
    var results = WindowsProfile.Apply(host, state);
    Assert.All(results, r => Assert.True(r.Ok, $"{r.Title}: {r.Detail}"));
    Assert.Equal(1, reg.Get(@"SOFTWARE\Policies\Microsoft\Windows\WindowsUpdate\AU", "NoAutoRebootWithLoggedOnUsers"));
    Assert.Equal("25H2", reg.Get(WU, "TargetReleaseVersionInfo"));
    Assert.Null(reg.Get(@"SYSTEM\CurrentControlSet\Services\USBSTOR", "Start")); // необязательное не ставится
    Assert.Equal(PowerPlanItem.HighPerformance, run.Active);
    Assert.Equal("1.0", state.Version);

    // Необязательный пункт — только если клуб выбрал
    WindowsProfile.Apply(host, state, ["sec.usb"]);
    Assert.Equal(4, reg.Get(@"SYSTEM\CurrentControlSet\Services\USBSTOR", "Start"));
    Assert.Contains(WindowsProfile.Check(host, ["sec.usb"]), r => r.Id == "sec.usb" && r.Ok);
  }

  [Fact]
  public void Revert_restores_exact_originals_and_removes_what_was_absent()
  {
    var (host, reg, run) = Host();
    // До профиля: одно значение другое, другого не было, план питания — сбалансированный
    reg.Set(WU, "ActiveHoursStart", RegKind.DWord, 8);
    reg.Set(WU, "ProductVersion", RegKind.String, "Windows 10");
    var before = new Dictionary<string, object>(reg.Values);
    var state = new ProfileState();
    WindowsProfile.Apply(host, state);
    Assert.Equal(10, reg.Get(WU, "ActiveHoursStart"));
    WindowsProfile.Revert(host, state);
    Assert.Equal(before.Count, reg.Values.Count);
    foreach (var (k, v) in before) Assert.Equal(v, reg.Values[k]);
    Assert.Equal("381b4222-f694-41f0-9685-ff5bb260df2e", run.Active);
    Assert.Empty(state.Saved);
    Assert.Equal("", state.Version);
  }

  [Fact]
  public void Applying_twice_keeps_the_real_originals()
  {
    var (host, reg, _) = Host();
    reg.Set(WU, "ActiveHoursStart", RegKind.DWord, 8);
    var state = new ProfileState();
    WindowsProfile.Apply(host, state);
    WindowsProfile.Apply(host, state); // повтор не должен принять «10» за оригинал
    WindowsProfile.Revert(host, state);
    Assert.Equal(8, reg.Get(WU, "ActiveHoursStart"));
    Assert.Null(reg.Get(WU, "ActiveHoursEnd"));
  }

  [Fact]
  public void Check_notices_when_someone_changes_a_setting()
  {
    var (host, reg, _) = Host();
    WindowsProfile.Apply(host, new ProfileState());
    reg.Set(WU, "ExcludeWUDriversInQualityUpdate", RegKind.DWord, 0);
    var bad = WindowsProfile.Check(host).Where(r => !r.Ok).ToList();
    Assert.Single(bad);
    Assert.Equal("upd.drivers", bad[0].Id);
    Assert.Contains("ExcludeWUDriversInQualityUpdate", bad[0].Detail);
  }

  [Fact]
  public void State_survives_a_restart_of_the_program()
  {
    var dir = Directory.CreateTempSubdirectory("tillo-profile-").FullName;
    try
    {
      var path = Path.Combine(dir, "profile.json");
      var (host, reg, _) = Host();
      reg.Set(WU, "ActiveHoursStart", RegKind.DWord, 8);
      reg.Set(WU, "ProductVersion", RegKind.String, "Windows 10");
      var state = new ProfileState();
      WindowsProfile.Apply(host, state);
      state.Save(path);
      var loaded = ProfileState.Load(path);
      Assert.Equal("1.0", loaded.Version);
      WindowsProfile.Revert(host, loaded);
      Assert.Equal(8, reg.Get(WU, "ActiveHoursStart"));
      Assert.Equal("Windows 10", reg.Get(WU, "ProductVersion"));
      Assert.Null(reg.Get(WU, "ActiveHoursEnd"));
    }
    finally { Directory.Delete(dir, true); }
  }

  [Fact]
  public void Corrupted_state_file_is_treated_as_empty()
  {
    var dir = Directory.CreateTempSubdirectory("tillo-profile-").FullName;
    try
    {
      var path = Path.Combine(dir, "profile.json");
      File.WriteAllText(path, "{мусор");
      Assert.Empty(ProfileState.Load(path).Saved);
    }
    finally { Directory.Delete(dir, true); }
  }

  [Theory]
  [InlineData("GUID схемы питания: 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c  (Высокая производительность)", "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c")]
  [InlineData("Power Scheme GUID: 381B4222-F694-41F0-9685-FF5BB260DF2E  (Balanced)", "381b4222-f694-41f0-9685-ff5bb260df2e")]
  [InlineData("ошибка", null)]
  [InlineData(null, null)]
  public void Active_power_plan_is_parsed_in_any_language(string? output, string? guid) => Assert.Equal(guid, PowerPlanItem.ParseActive(output));

  private static WindowsFacts Good() => new()
  {
    ProductName = "Windows 11 Pro", EditionId = "Professional", Build = 26200, DisplayVersion = "25H2", Is64Bit = true,
    Uefi = true, SecureBoot = true, TpmSpec = "2.0, 0, 1.38", Activated = true,
  };

  [Fact]
  public void Good_windows_11_pro_is_ready()
  {
    var items = WindowsReadiness.Evaluate(Good());
    Assert.Equal(ReadinessLevel.Ok, WindowsReadiness.Verdict(items));
    Assert.All(items, i => Assert.Equal(ReadinessLevel.Ok, i.Level));
  }

  [Fact]
  public void Windows_10_fails_and_says_what_to_do()
  {
    var items = WindowsReadiness.Evaluate(Good() with { ProductName = "Windows 10 Pro", Build = 19045, DisplayVersion = "22H2" });
    Assert.Equal(ReadinessLevel.Fail, WindowsReadiness.Verdict(items));
    Assert.Contains("Windows 11", WindowsReadiness.Text(items));
  }

  [Theory]
  [InlineData("Core", ReadinessLevel.Warn)]
  [InlineData("Enterprise", ReadinessLevel.Ok)]
  [InlineData("IoTEnterprise", ReadinessLevel.Ok)]
  public void Edition_rules(string edition, ReadinessLevel level) =>
    Assert.Equal(level, WindowsReadiness.Evaluate(Good() with { EditionId = edition }).Single(i => i.Id == "edition").Level);

  [Fact]
  public void Anti_cheat_requirements_are_hard_failures()
  {
    Assert.Equal(ReadinessLevel.Fail, WindowsReadiness.Evaluate(Good() with { SecureBoot = false }).Single(i => i.Id == "secureboot").Level);
    Assert.Equal(ReadinessLevel.Fail, WindowsReadiness.Evaluate(Good() with { TpmSpec = "1.2, 0, 1.0" }).Single(i => i.Id == "tpm").Level);
    Assert.Equal(ReadinessLevel.Fail, WindowsReadiness.Evaluate(Good() with { TpmSpec = "" }).Single(i => i.Id == "tpm").Level);
    Assert.Equal(ReadinessLevel.Fail, WindowsReadiness.Evaluate(Good() with { Uefi = false }).Single(i => i.Id == "uefi").Level);
    Assert.Equal(ReadinessLevel.Fail, WindowsReadiness.Evaluate(Good() with { Activated = false }).Single(i => i.Id == "activation").Level);
    Assert.Equal(ReadinessLevel.Fail, WindowsReadiness.Evaluate(Good() with { Is64Bit = false }).Single(i => i.Id == "x64").Level);
  }

  [Fact]
  public void Unknown_facts_warn_but_do_not_fail()
  {
    var items = WindowsReadiness.Evaluate(Good() with { SecureBoot = null, Uefi = null, Activated = null });
    Assert.Equal(ReadinessLevel.Warn, WindowsReadiness.Verdict(items));
  }

  [Fact]
  public void Old_windows_11_version_is_a_warning()
  {
    var items = WindowsReadiness.Evaluate(Good() with { Build = 22631, DisplayVersion = "23H2" });
    Assert.Equal(ReadinessLevel.Warn, items.Single(i => i.Id == "os").Level);
  }
}
