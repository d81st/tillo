using System.Buffers.Binary;
using System.Text;
using System.Text.Json.Nodes;

namespace TilloPc.Core;

public sealed record DiskInfo(string Name, int Gb);

/**
 * Железо компьютера — для администратора: что стоит и не подменили ли. Чего не узнали — пустая строка, 0 или пустой список:
 * касса тогда помнит прежнее.
 */
public sealed record PcHardware(string Cpu, string Gpu, int RamMb, IReadOnlyList<DiskInfo> Disks)
{
  /** Касса принимает названия не длиннее; непринятое сообщение оборвало бы связь */
  public static string Clean(string? s, int max)
  {
    var text = string.Join(' ', new string([.. (s ?? "").Where(c => !char.IsControl(c) || char.IsWhiteSpace(c))]).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
    return text.Length <= max ? text : text[..max].TrimEnd();
  }

  internal JsonObject Json() => new()
  {
    ["cpu"] = Clean(Cpu, 100),
    ["gpu"] = Clean(Gpu, 200),
    ["ramMb"] = Math.Max(0, RamMb),
    ["disks"] = new JsonArray([.. Disks.Take(16).Select(d => new JsonObject { ["name"] = Clean(d.Name, 100), ["gb"] = Math.Max(0, d.Gb) })]),
  };
}

public sealed record VolumeInfo(string Name, int FreeGb, int Gb);

/** Показания: температуры (°C; null — не измерить) и место на дисках */
public sealed record PcSensors(int? Gpu, int? Disk, IReadOnlyList<VolumeInfo> Volumes)
{
  internal JsonObject Json() => new()
  {
    ["gpu"] = Gpu,
    ["disk"] = Disk,
    ["volumes"] = new JsonArray([.. Volumes.Take(26).Select(v => new JsonObject { ["name"] = PcHardware.Clean(v.Name, 10), ["freeGb"] = Math.Max(0, v.FreeGb), ["gb"] = Math.Max(0, v.Gb) })]),
  };
}

/** Последние замеры: наружу идёт средний по величине — короткий скачок в игре не перегрев */
public sealed class RecentTemperature(int keep = 4)
{
  private readonly Queue<int> _last = new();

  public void Add(int? celsius)
  {
    if (celsius is not { } t) return;
    _last.Enqueue(t);
    while (_last.Count > keep) _last.Dequeue();
  }

  /** null — замеров не было; после чтения счёт начинается заново */
  public int? Take()
  {
    if (_last.Count == 0) return null;
    var sorted = _last.Order().ToArray();
    _last.Clear();
    return sorted[(sorted.Length - 1) / 2];
  }
}

/** Ответы Windows о дисках (IOCTL_STORAGE_QUERY_PROPERTY) — разбор байтов, без самих вызовов */
public static class StorageAnswer
{
  /** Правдоподобная температура; всё остальное — «датчика нет» */
  public static int? Sane(long celsius) => celsius is > 0 and < 130 ? (int)celsius : null;

  /** STORAGE_DEVICE_DESCRIPTOR: название внутреннего диска; null — флешка, карта памяти, образ или непонятный ответ */
  public static string? InternalDisk(ReadOnlySpan<byte> b)
  {
    if (b.Length < 36) return null;
    // BusType: 7 — USB, 12 — SD, 13 — MMC, 14 и 15 — виртуальный диск
    if (b[10] != 0 || BinaryPrimitives.ReadUInt32LittleEndian(b[28..]) is 7 or 12 or 13 or 14 or 15) return null;
    var name = PcHardware.Clean($"{Text(b, 12)} {Text(b, 16)}", 100);
    return name.Length > 0 ? name : "Диск";
  }

  private static string Text(ReadOnlySpan<byte> b, int field)
  {
    var at = BinaryPrimitives.ReadUInt32LittleEndian(b[field..]);
    if (at == 0 || at >= b.Length) return "";
    var rest = b[(int)at..];
    var end = rest.IndexOf((byte)0);
    return Encoding.ASCII.GetString(end < 0 ? rest : rest[..end]);
  }

  /** STORAGE_TEMPERATURE_DATA_DESCRIPTOR: самый горячий датчик диска */
  public static int? Hottest(ReadOnlySpan<byte> b)
  {
    const int head = 24, size = 16;
    if (b.Length < head) return null;
    int count = BinaryPrimitives.ReadUInt16LittleEndian(b[12..]);
    int? hot = null;
    for (var i = 0; i < count && head + (i + 1) * size <= b.Length; i++)
    {
      var t = Sane(BinaryPrimitives.ReadInt16LittleEndian(b[(head + i * size + 2)..]));
      if (t is { } x && !(hot >= x)) hot = x;
    }
    return hot;
  }
}
