using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace TilloPc.Core;

/** Предложение кассы: какой выпуск поставить. Всё, кроме подписи, проверяется ещё раз самим компьютером */
public sealed record UpdateOffer
{
  public string Version { get; init; } = "";
  public long Size { get; init; }
  public string Sha256 { get; init; } = "";
  public string Signature { get; init; } = "";
  /** Поставить сразу, когда компьютер свободен (иначе — при следующем включении) */
  public bool Auto { get; init; }
}

/** Что компьютер сообщает кассе: staged — скачано и проверено, ждёт перезапуска; failed — не получилось; current — стоит эта версия */
public sealed record UpdateReport(string State, string Version, string? Error = null);

public static partial class ProgramUpdate
{
  [GeneratedRegex(@"^\d{1,4}\.\d{1,4}\.\d{1,4}(\.\d{1,4})?$")]
  private static partial Regex VersionRe();

  public static bool ValidVersion(string v) => VersionRe().IsMatch(v);

  /** Строка для подписи: та же, что у кассы и у сборки (apps/hall/src/updates.ts → releaseText) */
  public static string ReleaseText(string version, string sha256, long size) => $"tillo-release|pc|{version}|{sha256}|{size}";

  /** Подпись выпуска верна? Пустой ключ — нет: без ключа в программе обновление выключено */
  public static bool Verify(string publicKeyPem, UpdateOffer o)
  {
    if (string.IsNullOrWhiteSpace(publicKeyPem) || !ValidVersion(o.Version)) return false;
    try
    {
      using var ec = ECDsa.Create();
      ec.ImportFromPem(publicKeyPem);
      // Подпись — IEEE P1363 (r‖s), как её делает Node
      return ec.VerifyData(Encoding.UTF8.GetBytes(ReleaseText(o.Version, o.Sha256, o.Size)), Convert.FromBase64String(o.Signature), HashAlgorithmName.SHA256);
    }
    catch (Exception e) when (e is CryptographicException or FormatException or ArgumentException)
    {
      return false;
    }
  }

  /** Версии сравниваются по числам: «1.10.0» новее «1.9.0» */
  public static int Compare(string a, string b)
  {
    var pa = a.Split('.').Select(s => int.TryParse(s, out var n) ? n : 0).ToArray();
    var pb = b.Split('.').Select(s => int.TryParse(s, out var n) ? n : 0).ToArray();
    for (var i = 0; i < Math.Max(pa.Length, pb.Length); i++)
    {
      var d = (i < pa.Length ? pa[i] : 0) - (i < pb.Length ? pb[i] : 0);
      if (d != 0) return d;
    }
    return 0;
  }
}

/**
 * Скачивание и проверка выпуска. Порядок: подпись предложения → скачивание ровно заявленного размера → SHA-256 → файл
 * на месте под своим именем. Что не прошло проверку, не остаётся на диске. Кладётся в папку обновлений; ставит выпуск
 * отдельное задание Windows при включении (TilloPc.App/Installer.cs, --apply-update) — оно ПЕРЕПРОВЕРЯЕТ файл перед установкой.
 */
public sealed class UpdateStager(string dir, string publicKeyPem, string currentVersion, Func<UpdateOffer, CancellationToken, Task<Stream>> open)
{
  public const string StagedName = "staged.exe";
  public const string MarkerName = "staged.json";
  public string Dir { get; } = dir;
  public string StagedPath => Path.Combine(Dir, StagedName);
  private string MarkerPath => Path.Combine(Dir, MarkerName);

  private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

  /** Уже скачанный и целый выпуск (подпись, размер и хеш сверяются заново — файл мог измениться на диске) */
  public UpdateOffer? Staged()
  {
    try
    {
      if (!File.Exists(StagedPath) || !File.Exists(MarkerPath)) return null;
      var o = JsonSerializer.Deserialize<UpdateOffer>(File.ReadAllText(MarkerPath), Json);
      if (o is null || !ProgramUpdate.Verify(publicKeyPem, o)) return null;
      if (new FileInfo(StagedPath).Length != o.Size || !HashOf(StagedPath).Equals(o.Sha256, StringComparison.OrdinalIgnoreCase)) return null;
      return o;
    }
    catch (Exception e) when (e is IOException or JsonException or UnauthorizedAccessException)
    {
      return null;
    }
  }

  /** Привести к состоянию «выпуск скачан и проверен». Возвращает отчёт для кассы */
  public async Task<UpdateReport> EnsureAsync(UpdateOffer offer, CancellationToken ct)
  {
    if (offer.Version == currentVersion) return new UpdateReport("current", currentVersion);
    if (string.IsNullOrWhiteSpace(publicKeyPem)) return new UpdateReport("failed", offer.Version, "В программе нет ключа проверки выпусков");
    if (offer.Size < 1 || offer.Size > MaxSize || offer.Sha256.Length != 64 || !ProgramUpdate.Verify(publicKeyPem, offer))
      return new UpdateReport("failed", offer.Version, "Подпись выпуска не сошлась");
    var have = Staged();
    if (have is not null && have.Version == offer.Version && have.Sha256 == offer.Sha256) return new UpdateReport("staged", offer.Version);
    Directory.CreateDirectory(Dir);
    var tmp = Path.Combine(Dir, "download.tmp");
    try
    {
      await using (var src = await open(offer, ct))
      await using (var dst = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
      using (var sha = IncrementalHash.CreateHash(HashAlgorithmName.SHA256))
      {
        var buf = new byte[81920];
        long total = 0;
        int n;
        while ((n = await src.ReadAsync(buf, ct)) > 0)
        {
          total += n;
          // Больше заявленного — сразу обрываем: подставной сервер не забьёт диск
          if (total > offer.Size) throw new InvalidDataException("Файл больше, чем заявлено");
          sha.AppendData(buf, 0, n);
          await dst.WriteAsync(buf.AsMemory(0, n), ct);
        }
        if (total != offer.Size) throw new InvalidDataException("Файл скачан не целиком");
        if (!Convert.ToHexString(sha.GetHashAndReset()).Equals(offer.Sha256, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException("Контрольная сумма не совпала");
      }
      // Сначала файл, потом метка: метка без файла не бывает; прежний выпуск заменяется целиком
      File.Move(tmp, StagedPath, overwrite: true);
      File.WriteAllText(MarkerPath, JsonSerializer.Serialize(offer, Json));
      return new UpdateReport("staged", offer.Version);
    }
    catch (Exception e) when (e is InvalidDataException or IOException or HttpRequestException or UnauthorizedAccessException)
    {
      TryDelete(tmp);
      return new UpdateReport("failed", offer.Version, e.Message);
    }
  }

  /** Убрать скачанное (раздачу остановили или выпуск поставлен) */
  public void Clear()
  {
    TryDelete(StagedPath);
    TryDelete(MarkerPath);
    TryDelete(Path.Combine(Dir, "download.tmp"));
  }

  /** Потолок размера выпуска: программа весит десятки мегабайт */
  public const long MaxSize = 500L * 1024 * 1024;

  public static string HashOf(string path)
  {
    using var f = File.OpenRead(path);
    return Convert.ToHexString(SHA256.HashData(f)).ToLowerInvariant();
  }

  private static void TryDelete(string path)
  {
    try { File.Delete(path); } catch (Exception e) when (e is IOException or UnauthorizedAccessException) { }
  }
}
