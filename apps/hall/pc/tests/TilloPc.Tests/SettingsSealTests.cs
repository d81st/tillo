using TilloPc.Core;

namespace TilloPc.Tests;

/** Ключ компьютера в файле: на диске закрыт, в памяти — открыт. Старый файл без шифра читается */
public sealed class SettingsSealTests
{
  private sealed class XorBox : ISecretBox
  {
    public string Seal(string plain) => Convert.ToBase64String(plain.Select(c => (byte)(c ^ 0x5A)).ToArray());

    public string? Open(string sealedText)
    {
      try
      {
        return new string(Convert.FromBase64String(sealedText).Select(b => (char)(b ^ 0x5A)).ToArray());
      }
      catch (FormatException)
      {
        return null;
      }
    }
  }

  [Fact]
  public void Sealed_key_is_not_in_the_file_and_a_copy_without_the_box_loses_it()
  {
    var dir = Directory.CreateTempSubdirectory("tillo-seal-");
    try
    {
      var path = Path.Combine(dir.FullName, "pc.json");
      var pin = new ExitPinState { Salt = "salt-1", Hash = "hash-1", Iter = 20_000 };
      new FileSettingsStore(path, new XorBox()).Save(new PcSettings
      {
        HallAddress = "10.0.0.2:4780",
        Key = "secret-key",
        PcName = "ПК 9",
        ExitPin = pin,
      });
      var text = File.ReadAllText(path);
      Assert.DoesNotContain("secret-key", text);
      Assert.DoesNotContain("hash-1", text);
      Assert.Contains("10.0.0.2:4780", text);

      var back = new FileSettingsStore(path, new XorBox()).Load();
      Assert.Equal("secret-key", back.Key);
      Assert.Equal("hash-1", back.ExitPin?.Hash);
      Assert.Equal(20_000, back.ExitPin?.Iter);

      var stolen = new FileSettingsStore(path).Load();
      Assert.Null(stolen.Key);
      Assert.Null(stolen.ExitPin);
      Assert.Equal("ПК 9", stolen.PcName);
      Assert.Equal("10.0.0.2:4780", stolen.HallAddress);
    }
    finally
    {
      dir.Delete(recursive: true);
    }
  }

  [Fact]
  public void Old_plain_file_still_loads_and_the_next_save_seals_it()
  {
    var dir = Directory.CreateTempSubdirectory("tillo-seal-");
    try
    {
      var path = Path.Combine(dir.FullName, "pc.json");
      new FileSettingsStore(path).Save(new PcSettings { Key = "plain-key", PcName = "ПК 1" });
      var loaded = new FileSettingsStore(path, new XorBox()).Load();
      Assert.Equal("plain-key", loaded.Key);
      new FileSettingsStore(path, new XorBox()).Save(loaded);
      Assert.DoesNotContain("plain-key", File.ReadAllText(path));
    }
    finally
    {
      dir.Delete(recursive: true);
    }
  }
}
