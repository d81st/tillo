using System.Runtime.InteropServices;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Перехват клавиш, пока стол закрыт: пуск, диспетчер, Alt+Tab и Alt+F4 не доходят до рабочего стола.
 * Во время игры перехват снят целиком — иначе зависшую игру не закрыть, а античит видит чужой перехват.
 * Если Windows сняла его молча, ставим новый. Учебный режим его не включает.
 */
internal sealed class KioskHook : IDisposable
{
  private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

  private const int WhKeyboardLl = 13;
  private const int WhMouseLl = 14;
  private const int WmKeyDown = 0x0100;
  private const int WmSysKeyDown = 0x0104;

  private readonly HookProc _keys;
  private readonly HookProc _mouse;
  private IntPtr _keyboard;
  private IntPtr _mouseHook;
  private uint _lastHookMs;
  private volatile bool _deskClosed = true;

  public KioskHook()
  {
    _keys = OnKey;
    _mouse = OnMouse;
  }

  /** Администратор нажал выход — спросить ПИН (приходит не с потока окна) */
  public event Action? AdminExit;

  /** Пока стол закрыт — перехват стоит. Сессия началась — снимаем, чтобы клавиши ушли в игру */
  public void SetActive(bool deskClosed)
  {
    _deskClosed = deskClosed;
    if (!OperatingSystem.IsWindows()) return;
    if (!deskClosed)
    {
      Dispose();
      return;
    }
    if (_keyboard == IntPtr.Zero) Install();
  }

  public void Install()
  {
    if (!OperatingSystem.IsWindows()) return;
    // Сначала новый, потом снимаем старый: дырки, в которую проходит Alt+Tab, нет
    var previousKeys = _keyboard;
    var previousMouse = _mouseHook;
    _keyboard = SetWindowsHookEx(WhKeyboardLl, _keys, GetModuleHandle(null), 0);
    _mouseHook = SetWindowsHookEx(WhMouseLl, _mouse, GetModuleHandle(null), 0);
    if (previousKeys != IntPtr.Zero) UnhookWindowsHookEx(previousKeys);
    if (previousMouse != IntPtr.Zero) UnhookWindowsHookEx(previousMouse);
    _lastHookMs = (uint)Environment.TickCount64;
  }

  /** Система видела ввод, а перехват нет — Windows его сняла. Время — как у GetLastInputInfo */
  public void EnsureAlive(uint lastSystemMs)
  {
    if (!OperatingSystem.IsWindows() || _keyboard == IntPtr.Zero) return;
    if (!KioskShield.HookDropped(_lastHookMs, lastSystemMs)) return;
    Install();
  }

  public void Dispose()
  {
    if (_keyboard != IntPtr.Zero) UnhookWindowsHookEx(_keyboard);
    if (_mouseHook != IntPtr.Zero) UnhookWindowsHookEx(_mouseHook);
    _keyboard = IntPtr.Zero;
    _mouseHook = IntPtr.Zero;
  }

  private IntPtr OnKey(int nCode, IntPtr wParam, IntPtr lParam)
  {
    if (nCode >= 0)
    {
      // Отпускание тоже отмечаем: иначе долгая клавиша выглядит так, будто перехват сняли
      _lastHookMs = (uint)Environment.TickCount64;
      if (wParam != WmKeyDown && wParam != WmSysKeyDown) return CallNextHookEx(_keyboard, nCode, wParam, lParam);
      var vk = Marshal.ReadInt32(lParam);
      var chord = new KioskChord(vk, Down(0x12), Down(0x11), Down(0x10), Down(KioskShield.VkLWin) || Down(KioskShield.VkRWin));
      if (_deskClosed && KioskShield.IsAdminExit(chord))
      {
        AdminExit?.Invoke();
        return (IntPtr)1;
      }
      if (KioskShield.Swallow(chord, _deskClosed)) return (IntPtr)1;
    }
    return CallNextHookEx(_keyboard, nCode, wParam, lParam);
  }

  /** Мышь не глотаем: только отмечаем, что перехват ещё жив. Иначе движение мыши кажется «перехват снят» */
  private IntPtr OnMouse(int nCode, IntPtr wParam, IntPtr lParam)
  {
    if (nCode >= 0) _lastHookMs = (uint)Environment.TickCount64;
    return CallNextHookEx(_mouseHook, nCode, wParam, lParam);
  }

  private static bool Down(int vk) => (GetAsyncKeyState(vk) & 0x8000) != 0;

  /** Когда система в последний раз видела клавишу или мышь. 0 — вне Windows или ввода ещё не было */
  public static uint LastSystemInputMs()
  {
    if (!OperatingSystem.IsWindows()) return 0;
    var info = new LastInput { Size = (uint)Marshal.SizeOf<LastInput>() };
    return GetLastInputInfo(ref info) ? info.Time : 0;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct LastInput
  {
    public uint Size;
    public uint Time;
  }

  [DllImport("user32.dll", SetLastError = true)]
  private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

  [DllImport("user32.dll")]
  private static extern bool UnhookWindowsHookEx(IntPtr hhk);

  [DllImport("user32.dll")]
  private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  private static extern short GetAsyncKeyState(int vKey);

  [DllImport("user32.dll")]
  private static extern bool GetLastInputInfo(ref LastInput plii);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  private static extern IntPtr GetModuleHandle(string? lpModuleName);
}
