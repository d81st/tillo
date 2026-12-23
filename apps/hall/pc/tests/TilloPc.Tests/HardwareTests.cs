using System.Buffers.Binary;
using System.Text;
using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

public class HardwareTests
{
  private static readonly PcHardware Full = new("Intel(R) Core(TM) i5-12400F", "NVIDIA GeForce RTX 3060", 16384, [new DiskInfo("Samsung SSD 980 1TB", 1000)]);

  /** Сообщения — ровно те, что записаны в договоре: по ним касса и проверяет, что понимает программу */
  [Fact]
  public void Messages_match_the_contract()
  {
    var dir = new DirectoryInfo(AppContext.BaseDirectory);
    while (dir is not null && !File.Exists(Path.Combine(dir.FullName, "contracts", "hall-pc.json"))) dir = dir.Parent;
    var contract = JsonNode.Parse(File.ReadAllText(Path.Combine(dir!.FullName, "contracts", "hall-pc.json")))!["fromPc"]!;
    Assert.True(JsonNode.DeepEquals(contract["status с железом"]!["hardware"], Full.Json()));
    Assert.True(JsonNode.DeepEquals(contract["status с показаниями"]!["sensors"], new PcSensors(71, null, [new VolumeInfo("C:", 120, 931)]).Json()));
  }

  [Fact]
  public void Hardware_is_told_once_per_connection_and_when_it_changes()
  {
    var h = new AgentHarness();
    h.Agent.Hardware = Full;
    h.Agent.SendStatus();
    h.Connect();
    h.Welcome(AgentHarness.State());
    h.Agent.SendStatus();
    int Told() => h.SentOf("status").Count(s => s["hardware"] is not null);
    Assert.Equal(1, Told());
    // Перечитали — то же самое
    h.Agent.Hardware = Full with { Disks = [new DiskInfo("Samsung SSD 980 1TB", 1000)] };
    h.Agent.SendStatus();
    Assert.Equal(1, Told());
    h.Agent.Hardware = Full with { RamMb = 8192 };
    h.Agent.SendStatus();
    Assert.Equal(2, Told());
    // Касса перезапустилась — рассказать заново
    h.Agent.Disconnected(null);
    h.Connect();
    h.Welcome(AgentHarness.State());
    Assert.Equal(3, Told());
  }

  [Fact]
  public void Sensors_go_out_once_each()
  {
    var h = new AgentHarness();
    // Нет связи — показания ждут подключения
    h.Agent.Sensors = new PcSensors(70, 40, []);
    h.Agent.SendStatus();
    h.Connect();
    h.Welcome(AgentHarness.State());
    h.Agent.SendStatus();
    Assert.Equal([70], h.SentOf("status").Where(s => s["sensors"] is not null).Select(s => s["sensors"]!["gpu"]!.GetValue<int>()));
  }

  [Fact]
  public void Odd_names_never_break_the_message()
  {
    var o = new PcHardware("  CPU\0  с\tпробелами ", new string('я', 500), -5, [.. Enumerable.Range(0, 40).Select(i => new DiskInfo(new string('x', 200), -i))]).Json();
    Assert.Equal("CPU с пробелами", o["cpu"]!.GetValue<string>());
    Assert.Equal(200, o["gpu"]!.GetValue<string>().Length);
    Assert.Equal(0, o["ramMb"]!.GetValue<int>());
    Assert.Equal(16, o["disks"]!.AsArray().Count);
    Assert.All(o["disks"]!.AsArray(), d => Assert.True(d!["name"]!.GetValue<string>().Length <= 100 && d["gb"]!.GetValue<int>() == 0));
  }

  [Fact]
  public void A_short_spike_is_not_overheating()
  {
    var t = new RecentTemperature();
    foreach (var x in new int?[] { 95, 70, null, 71, 72, 73 }) t.Add(x);
    Assert.Equal(71, t.Take());
    Assert.Null(t.Take());
  }

  private static byte[] Device(uint bus, byte removable, string vendor, string product)
  {
    var b = new byte[256];
    b[10] = removable;
    BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(28), bus);
    Encoding.ASCII.GetBytes(vendor).CopyTo(b, 40);
    Encoding.ASCII.GetBytes(product).CopyTo(b, 80);
    BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(12), vendor.Length > 0 ? 40u : 0);
    BinaryPrimitives.WriteUInt32LittleEndian(b.AsSpan(16), 80);
    return b;
  }

  [Fact]
  public void Only_internal_disks_count()
  {
    Assert.Equal("Samsung SSD 980 1TB", StorageAnswer.InternalDisk(Device(17, 0, "", "Samsung SSD 980 1TB  ")));
    Assert.Equal("ATA KINGSTON", StorageAnswer.InternalDisk(Device(11, 0, "ATA     ", "KINGSTON")));
    Assert.Null(StorageAnswer.InternalDisk(Device(7, 0, "", "Flash Disk")));
    Assert.Null(StorageAnswer.InternalDisk(Device(11, 1, "", "Card reader")));
    Assert.Null(StorageAnswer.InternalDisk([]));
    // Адрес названия за пределами ответа
    var broken = Device(17, 0, "", "x");
    BinaryPrimitives.WriteUInt32LittleEndian(broken.AsSpan(16), 9999);
    Assert.Equal("Диск", StorageAnswer.InternalDisk(broken));
  }

  [Fact]
  public void Hottest_sensor_of_the_disk()
  {
    static byte[] Of(ushort count, params short[] temps)
    {
      var b = new byte[24 + temps.Length * 16];
      BinaryPrimitives.WriteUInt16LittleEndian(b.AsSpan(12), count);
      for (var i = 0; i < temps.Length; i++) BinaryPrimitives.WriteInt16LittleEndian(b.AsSpan(24 + i * 16 + 2), temps[i]);
      return b;
    }
    Assert.Equal(52, StorageAnswer.Hottest(Of(3, 41, 52, 47)));
    // Датчик не подключён, ответ короче обещанного
    Assert.Equal(41, StorageAnswer.Hottest(Of(9, 41, -273, short.MaxValue)));
    Assert.Null(StorageAnswer.Hottest(Of(0)));
    Assert.Null(StorageAnswer.Hottest([]));
  }
}
