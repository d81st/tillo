using System.Runtime.InteropServices;

namespace TilloPc.App;

/** Время простоя пользователя и питание монитора — системные вызовы Windows */
internal static class SystemIdle
{
  [StructLayout(LayoutKind.Sequential)]
  private struct LastInputInfo
  {
    public uint Size;
    public uint Time;
  }

  [DllImport("user32.dll")]
  private static extern bool GetLastInputInfo(ref LastInputInfo info);

  [DllImport("user32.dll", CharSet = CharSet.Auto)]
  private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  private static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);

  private const int WM_SYSCOMMAND = 0x0112;
  private const int SC_MONITORPOWER = 0xF170;
  private static readonly IntPtr HwndBroadcast = new(0xFFFF);
  private const uint MOUSEEVENTF_MOVE = 0x0001;

  /** Сколько мс никто не трогал мышь и клавиатуру. Не получилось узнать — 0 (считаем, что кто-то рядом) */
  public static long IdleMs()
  {
    var info = new LastInputInfo { Size = (uint)Marshal.SizeOf<LastInputInfo>() };
    if (!GetLastInputInfo(ref info)) return 0;
    // Тики системы — 32 бита и переворачиваются раз в 49 суток; разность без знака это переживает
    var now = unchecked((uint)Environment.TickCount);
    return unchecked(now - info.Time);
  }

  /** Погасить монитор (спящий режим экрана). Включается любым движением мыши или клавишей */
  public static void MonitorOff() => SendMessage(HwndBroadcast, WM_SYSCOMMAND, new IntPtr(SC_MONITORPOWER), new IntPtr(2));

  /** Включить монитор без участия гостя: касса посадила гостя или сменила настройку */
  public static void MonitorOn()
  {
    SendMessage(HwndBroadcast, WM_SYSCOMMAND, new IntPtr(SC_MONITORPOWER), new IntPtr(-1));
    // Для части мониторов одного сообщения мало: микросдвиг мыши «будит» их
    mouse_event(MOUSEEVENTF_MOVE, 0, 0, 0, UIntPtr.Zero);
  }
}
