using System.Runtime.InteropServices;
using Microsoft.Win32;
using Microsoft.Win32.SafeHandles;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Железо и температуры — только тем, что уже есть в Windows и в драйвере видеокарты. Своего драйвера ядра нет намеренно: античиты
 * (FACEIT) блокируют и WinRing0, и PawnIO, а Защитник Windows считает первый уязвимым. Поэтому температуры процессора нет:
 * без такого драйвера её честно не узнать.
 * Ничего не бросает: не узнали — значит «неизвестно».
 */
internal static class HardwareProbe
{
  public static PcHardware Read() => new(Cpu(), Gpu(), RamMb(), [.. Disks().Select(d => new DiskInfo(d.Name, d.Gb))]);

  public static (int? Gpu, int? Disk) Temperatures() => (Nvidia.Hottest(), Disks().Select(d => d.Celsius).Max());

  public static IReadOnlyList<VolumeInfo> Volumes()
  {
    var list = new List<VolumeInfo>();
    foreach (var d in DriveInfo.GetDrives())
    {
      try
      {
        if (d.DriveType == DriveType.Fixed && d.IsReady) list.Add(new VolumeInfo(d.Name.TrimEnd('\\'), Gib(d.AvailableFreeSpace), Gib(d.TotalSize)));
      }
      catch (Exception e) when (e is IOException or UnauthorizedAccessException)
      {
        // Диск отключился между вопросами
      }
    }
    return list;
  }

  private static int Gib(long bytes) => (int)(bytes >> 30);

  private static string Cpu()
  {
    try
    {
      using var key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
      return key?.GetValue("ProcessorNameString") as string ?? "";
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException or System.Security.SecurityException)
    {
      return "";
    }
  }

  private static int RamMb() => GetPhysicallyInstalledSystemMemory(out var kb) ? (int)Math.Min(kb / 1024, int.MaxValue) : 0;

  /** Настоящие видеокарты. Пока драйвер ставится, Windows показывает свою «базовую» — это не видеокарта, а «неизвестно» */
  private static string Gpu()
  {
    var names = new SortedSet<string>(StringComparer.Ordinal);
    var d = new DisplayDevice { Size = Marshal.SizeOf<DisplayDevice>() };
    for (uint i = 0; i < 64 && EnumDisplayDevices(null, i, ref d, 0); i++)
    {
      if (d.Id.StartsWith(@"PCI\", StringComparison.OrdinalIgnoreCase) && !d.Text.Contains("Microsoft", StringComparison.OrdinalIgnoreCase)) names.Add(PcHardware.Clean(d.Text, 100));
      d.Size = Marshal.SizeOf<DisplayDevice>();
    }
    return string.Join(" + ", names);
  }

  private static List<(string Name, int Gb, int? Celsius)> Disks()
  {
    var list = new List<(string, int, int?)>();
    for (var i = 0; i < 16; i++)
    {
      // Доступ 0 — только спросить о диске: прав администратора не нужно
      using var disk = CreateFile($@"\\.\PhysicalDrive{i}", 0, 3, 0, 3, 0, 0);
      if (disk.IsInvalid) continue;
      if (StorageAnswer.InternalDisk(Ask(disk, 0)) is not { } name) continue;
      var geometry = new byte[256];
      var bytes = DeviceIoControl(disk, 0x700A0, null, 0, geometry, geometry.Length, out var n, 0) && n >= 32 ? BitConverter.ToInt64(geometry, 24) : 0;
      list.Add((name, (int)Math.Round(bytes / 1e9), StorageAnswer.Hottest(Ask(disk, 52))));
    }
    return list;
  }

  /** property: 0 — описание диска, 52 — его температура */
  private static ReadOnlySpan<byte> Ask(SafeFileHandle disk, int property)
  {
    var query = new byte[12];
    BitConverter.TryWriteBytes(query, property);
    var answer = new byte[1024];
    return DeviceIoControl(disk, 0x2D1400, query, query.Length, answer, answer.Length, out var n, 0) ? answer.AsSpan(0, Math.Min(n, answer.Length)) : [];
  }

  /** Библиотека из драйвера NVIDIA; у других видеокарт её нет — температура неизвестна */
  private static class Nvidia
  {
    private static bool _ready;

    public static int? Hottest()
    {
      try
      {
        if (!_ready)
        {
          if (nvmlInit_v2() != 0) return null;
          _ready = true;
        }
        if (nvmlDeviceGetCount_v2(out var count) != 0) return Lost();
        int? hot = null;
        for (uint i = 0; i < count; i++)
        {
          if (nvmlDeviceGetHandleByIndex_v2(i, out var card) != 0 || nvmlDeviceGetTemperature(card, 0, out var t) != 0) continue;
          if (StorageAnswer.Sane(t) is { } x && !(hot >= x)) hot = x;
        }
        return hot;
      }
      catch (Exception e) when (e is DllNotFoundException or EntryPointNotFoundException or BadImageFormatException)
      {
        return null;
      }
    }

    /** Драйвер обновили на ходу — начать знакомство заново в следующий раз */
    private static int? Lost()
    {
      _ready = false;
      _ = nvmlShutdown();
      return null;
    }

    [DllImport("nvml.dll", ExactSpelling = true), DefaultDllImportSearchPaths(DllImportSearchPath.System32)] private static extern int nvmlInit_v2();
    [DllImport("nvml.dll", ExactSpelling = true), DefaultDllImportSearchPaths(DllImportSearchPath.System32)] private static extern int nvmlShutdown();
    [DllImport("nvml.dll", ExactSpelling = true), DefaultDllImportSearchPaths(DllImportSearchPath.System32)] private static extern int nvmlDeviceGetCount_v2(out uint count);
    [DllImport("nvml.dll", ExactSpelling = true), DefaultDllImportSearchPaths(DllImportSearchPath.System32)] private static extern int nvmlDeviceGetHandleByIndex_v2(uint index, out nint card);
    [DllImport("nvml.dll", ExactSpelling = true), DefaultDllImportSearchPaths(DllImportSearchPath.System32)] private static extern int nvmlDeviceGetTemperature(nint card, int sensor, out uint celsius);
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct DisplayDevice
  {
    public int Size;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string Name;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Text;
    public int Flags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Id;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string Key;
  }

  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "EnumDisplayDevicesW")]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool EnumDisplayDevices(string? device, uint index, ref DisplayDevice info, uint flags);

  [DllImport("kernel32.dll")]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool GetPhysicallyInstalledSystemMemory(out long kilobytes);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, EntryPoint = "CreateFileW", SetLastError = true)]
  private static extern SafeFileHandle CreateFile(string name, uint access, uint share, nint security, uint disposition, uint flags, nint template);

  [DllImport("kernel32.dll", SetLastError = true)]
  [return: MarshalAs(UnmanagedType.Bool)]
  private static extern bool DeviceIoControl(SafeFileHandle device, uint code, byte[]? input, int inputSize, byte[] output, int outputSize, out int returned, nint overlapped);
}
