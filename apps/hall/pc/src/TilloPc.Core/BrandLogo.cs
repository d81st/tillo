using System.Security.Cryptography;

namespace TilloPc.Core;

/**
 * Логотип клуба на диске компьютера: экран верен и до первой связи с кассой. Папку может менять и гость, поэтому файлу не верим:
 * отпечаток (начало SHA-256) сверяется при каждом чтении. Не сошлось или не картинка — как будто логотипа нет.
 */
public sealed class BrandLogo(string dir, Func<string, CancellationToken, Task<Stream>> open)
{
  public const int MaxBytes = 400_000;
  private const string Prefix = "logo-";

  /** Логотип с диска; нет или испорчен — с кассы. null — показывать нечего; связи нет — исключение: попробовать позже */
  public async Task<byte[]?> Get(string hash, CancellationToken ct)
  {
    if (!ValidHash(hash)) return null;
    if (Read(hash) is { } saved) return saved;
    byte[] bytes;
    await using (var s = await open(hash, ct)) bytes = await ReadLimited(s, ct);
    if (!Fits(bytes, hash)) return null;
    Save(hash, bytes);
    return bytes;
  }

  /** Только с диска */
  public byte[]? Read(string hash)
  {
    try
    {
      var f = new FileInfo(PathOf(hash));
      if (!ValidHash(hash) || !f.Exists || f.Length > MaxBytes) return null;
      var bytes = File.ReadAllBytes(f.FullName);
      return Fits(bytes, hash) ? bytes : null;
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
      return null;
    }
  }

  public static bool ValidHash(string hash) => hash.Length == 16 && hash.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

  private string PathOf(string hash) => Path.Combine(dir, $"{Prefix}{hash}.img");

  /** Не сохранился — покажем и так, скачаем в следующий раз. Прежние логотипы убираем */
  private void Save(string hash, byte[] bytes)
  {
    try
    {
      Directory.CreateDirectory(dir);
      foreach (var old in Directory.EnumerateFiles(dir, $"{Prefix}*")) File.Delete(old);
      File.WriteAllBytes(PathOf(hash), bytes);
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
    }
  }

  private static async Task<byte[]> ReadLimited(Stream s, CancellationToken ct)
  {
    using var m = new MemoryStream();
    var part = new byte[16 * 1024];
    int n;
    // На байт больше предела — уже не наш файл, дальше не читаем
    while (m.Length <= MaxBytes && (n = await s.ReadAsync(part, ct)) > 0) m.Write(part, 0, n);
    return m.ToArray();
  }

  /** Тот самый файл, PNG или JPEG, и стороны не больше 2048: маленький файл может развернуться в гигабайты точек */
  private static bool Fits(byte[] b, string hash) =>
    b.Length <= MaxBytes && Convert.ToHexString(SHA256.HashData(b)).StartsWith(hash, StringComparison.OrdinalIgnoreCase) && Side(b) is > 0 and <= 2048;

  /** Большая сторона картинки в точках по её заголовку; 0 — не PNG и не JPEG */
  private static int Side(byte[] b)
  {
    if (b.Length >= 24 && b.AsSpan(0, 8).SequenceEqual<byte>([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))
      return (int)Math.Min(int.MaxValue, Math.Max(Big(b, 16), Big(b, 20)));
    if (b.Length < 4 || b[0] != 0xFF || b[1] != 0xD8) return 0;
    for (var i = 2; i + 9 < b.Length && b[i] == 0xFF;)
    {
      // Кадр с размерами: C0–CF, кроме таблиц C4, C8, CC
      if (b[i + 1] is >= 0xC0 and <= 0xCF and not (0xC4 or 0xC8 or 0xCC)) return Math.Max((b[i + 5] << 8) | b[i + 6], (b[i + 7] << 8) | b[i + 8]);
      i += 2 + ((b[i + 2] << 8) | b[i + 3]);
    }
    return 0;
  }

  private static uint Big(byte[] b, int at) => System.Buffers.Binary.BinaryPrimitives.ReadUInt32BigEndian(b.AsSpan(at, 4));
}
