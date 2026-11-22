using System.Runtime.InteropServices;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Перехват клавиш рабочего режима: пуск, диспетчер задач, Alt+Tab и Alt+F4 не доходят до рабочего стола.
 * Ставится на поток окна. Учебный режим его не включает — там несколько «ПК» в обычных окнах.
 */
internal sealed class KioskHook : IDisposable
{
  private delegate IntPtr HookProc(int nCode, IntPtr wParam, IntPtr lParam);

  private const int WhKeyboardLl = 13;
  private const int WmKeyDown = 0x0100;
  private const int WmSysKeyDown = 0x0104;

  private readonly HookProc _proc;
  private IntPtr _hook;

  public KioskHook() => _proc = Callback;

  /** Администратор нажал выход — спросить ПИН (приходит не с потока окна) */
  public event Action? AdminExit;

  public void Install()
  {
    if (!OperatingSystem.IsWindows() || _hook != IntPtr.Zero) return;
    _hook = SetWindowsHookEx(WhKeyboardLl, _proc, GetModuleHandle(null), 0);
  }

  public void Dispose()
  {
    if (_hook == IntPtr.Zero) return;
    UnhookWindowsHookEx(_hook);
    _hook = IntPtr.Zero;
  }

  private IntPtr Callback(int nCode, IntPtr wParam, IntPtr lParam)
  {
    if (nCode >= 0 && (wParam == WmKeyDown || wParam == WmSysKeyDown))
    {
      var vk = Marshal.ReadInt32(lParam);
      var chord = new KioskChord(vk, Down(0x12), Down(0x11), Down(0x10), Down(KioskShield.VkLWin) || Down(KioskShield.VkRWin));
      if (KioskShield.IsAdminExit(chord))
      {
        AdminExit?.Invoke();
        return (IntPtr)1;
      }
      if (KioskShield.Swallow(chord)) return (IntPtr)1;
    }
    return CallNextHookEx(_hook, nCode, wParam, lParam);
  }

  private static bool Down(int vk) => (GetAsyncKeyState(vk) & 0x8000) != 0;

  [DllImport("user32.dll", SetLastError = true)]
  private static extern IntPtr SetWindowsHookEx(int idHook, HookProc lpfn, IntPtr hMod, uint dwThreadId);

  [DllImport("user32.dll")]
  private static extern bool UnhookWindowsHookEx(IntPtr hhk);

  [DllImport("user32.dll")]
  private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  private static extern short GetAsyncKeyState(int vKey);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  private static extern IntPtr GetModuleHandle(string? lpModuleName);
}
