using System.Security.Cryptography;
using System.Text;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Сейф Windows для ключа компьютера: открывается только у того же пользователя на этом компьютере.
 * Учебный режим его не ставит — там файл читают при проверках.
 */
internal static class DpapiSecretBox
{
  public static ISecretBox? TryCreate() => OperatingSystem.IsWindows() ? new Box() : null;

  private sealed class Box : ISecretBox
  {
    public string Seal(string plain) =>
      Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(plain), null, DataProtectionScope.CurrentUser));

    public string? Open(string sealedText)
    {
      try
      {
        var bytes = ProtectedData.Unprotect(Convert.FromBase64String(sealedText), null, DataProtectionScope.CurrentUser);
        return Encoding.UTF8.GetString(bytes);
      }
      catch (Exception e) when (e is CryptographicException or FormatException)
      {
        return null;
      }
    }
  }
}
