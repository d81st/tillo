using System.Runtime.InteropServices;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Звук Windows через системный микшер (Core Audio): устройство вывода по умолчанию — громкость и «без звука»,
 * как ползунок на панели задач. Каждый вызов берёт устройство заново: гость мог переключить наушники и колонки.
 * Нет устройства вывода — Read возвращает null, остальное — InvalidOperationException.
 */
internal sealed class WindowsSound : ISoundControl
{
  private static readonly Guid Context = Guid.Empty;

  public SoundState? Read()
  {
    var volume = Endpoint();
    if (volume is null) return null;
    try
    {
      Check(volume.GetMute(out var muted));
      Check(volume.GetMasterVolumeLevelScalar(out var level));
      return new SoundState(muted, (int)Math.Round(level * 100));
    }
    finally
    {
      Marshal.ReleaseComObject(volume);
    }
  }

  public void SetMute(bool muted) => With(v =>
  {
    var ctx = Context;
    Check(v.SetMute(muted, ref ctx));
  });

  public void SetVolume(int level) => With(v =>
  {
    var ctx = Context;
    Check(v.SetMasterVolumeLevelScalar(Math.Clamp(level, 0, 100) / 100f, ref ctx));
    // Громкость из кассы включает звук, если он был выключен гостем
    Check(v.SetMute(false, ref ctx));
  });

  private static void With(Action<IAudioEndpointVolume> act)
  {
    var volume = Endpoint() ?? throw new InvalidOperationException("Нет звукового устройства");
    try
    {
      act(volume);
    }
    finally
    {
      Marshal.ReleaseComObject(volume);
    }
  }

  /** Микшер устройства вывода по умолчанию; null — устройства нет */
  private static IAudioEndpointVolume? Endpoint()
  {
    if (!OperatingSystem.IsWindows()) return null;
    IMMDeviceEnumerator enumerator;
    try
    {
      enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
    }
    catch (COMException)
    {
      // Служба звука Windows выключена
      return null;
    }
    try
    {
      // eRender = 0, eMultimedia = 1
      if (enumerator.GetDefaultAudioEndpoint(0, 1, out var device) != 0 || device is null) return null;
      try
      {
        var iid = typeof(IAudioEndpointVolume).GUID;
        // CLSCTX_ALL = 23
        if (device.Activate(ref iid, 23, IntPtr.Zero, out var o) != 0) return null;
        return (IAudioEndpointVolume)o;
      }
      finally
      {
        Marshal.ReleaseComObject(device);
      }
    }
    finally
    {
      Marshal.ReleaseComObject(enumerator);
    }
  }

  private static void Check(int hr)
  {
    if (hr != 0) throw new InvalidOperationException($"Звук Windows: ошибка 0x{hr:X8}");
  }

  [ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
  private class MMDeviceEnumerator;

  [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDeviceEnumerator
  {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice? endpoint);
  }

  [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IMMDevice
  {
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
  }

  [ComImport, Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  private interface IAudioEndpointVolume
  {
    [PreserveSig] int RegisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int UnregisterControlChangeNotify(IntPtr notify);
    [PreserveSig] int GetChannelCount(out uint count);
    [PreserveSig] int SetMasterVolumeLevel(float levelDb, ref Guid context);
    [PreserveSig] int SetMasterVolumeLevelScalar(float level, ref Guid context);
    [PreserveSig] int GetMasterVolumeLevel(out float levelDb);
    [PreserveSig] int GetMasterVolumeLevelScalar(out float level);
    [PreserveSig] int SetChannelVolumeLevel(uint channel, float levelDb, ref Guid context);
    [PreserveSig] int SetChannelVolumeLevelScalar(uint channel, float level, ref Guid context);
    [PreserveSig] int GetChannelVolumeLevel(uint channel, out float levelDb);
    [PreserveSig] int GetChannelVolumeLevelScalar(uint channel, out float level);
    [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, ref Guid context);
    [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool mute);
  }
}
