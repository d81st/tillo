using System.Security.Cryptography;
using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/** Фирменный стиль клуба: цвет и логотип с кассы, верны и без связи; файлу на диске не верим */
public sealed class BrandTests : IDisposable
{
  private readonly string _dir = Directory.CreateTempSubdirectory("tillo-brand-").FullName;
  public void Dispose() => Directory.Delete(_dir, recursive: true);

  private static CancellationToken Ct => TestContext.Current.CancellationToken;
  private static string Hash(byte[] b) => Convert.ToHexStringLower(SHA256.HashData(b))[..16];

  /** Начало PNG со сторонами w×h и хвост нужной длины */
  private static byte[] Png(int w, int h, int tail = 50)
  {
    byte[] head = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, (byte)'I', (byte)'H', (byte)'D', (byte)'R'];
    return [.. head, 0, 0, (byte)(w >> 8), (byte)w, 0, 0, (byte)(h >> 8), (byte)h, .. new byte[tail]];
  }

  private static JsonObject Branded(string accent, string logo)
  {
    var st = AgentHarness.State();
    st["brand"] = new JsonObject { ["accent"] = accent, ["logo"] = logo };
    return st;
  }

  [Fact]
  public void Look_comes_with_the_state_and_is_remembered_without_the_hall()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State());
    Assert.Null(h.Agent.View.Brand);
    h.Push(1, Branded("#1fa3a3", "0123456789abcdef"));
    Assert.Equal(("#1fa3a3", "0123456789abcdef"), (h.Agent.View.Brand?.Accent, h.Agent.View.Brand?.Logo));

    // Компьютер включили, кассы ещё нет: клуб и его вид — из настроек
    var later = new AgentHarness(store: h.Store).Agent;
    Assert.Equal(("Arena", "#1fa3a3", ScreenMode.Free), (later.View.Club, later.View.Brand?.Accent, later.View.Mode));
    // Отключили от кассы — компьютер ничей, вид обычный
    later.Forget();
    Assert.Equal(("", null), (later.View.Club, later.View.Brand));

    h.Push(2, AgentHarness.State());
    Assert.Null(h.Agent.View.Brand);
    Assert.Null(h.Store.Current.Brand);
  }

  [Fact]
  public async Task Logo_is_taken_once_and_checked_every_time()
  {
    var (first, second) = (Png(400, 100), Png(64, 64));
    var asked = 0;
    BrandLogo Store(byte[]? answer) => new(_dir, (_, _) => ++asked > 0 && answer is not null ? Task.FromResult<Stream>(new MemoryStream(answer)) : throw new HttpRequestException("нет связи"));
    Assert.Equal(first, await Store(first).Get(Hash(first), Ct));
    Assert.Equal(first, await Store(null).Get(Hash(first), Ct));
    Assert.Equal(1, asked);

    // Гость подменил файл — качаем заново
    var file = Directory.GetFiles(_dir).Single();
    await File.WriteAllBytesAsync(file, second, Ct);
    Assert.Null(Store(null).Read(Hash(first)));
    await Assert.ThrowsAsync<HttpRequestException>(() => Store(null).Get(Hash(first), Ct));
    Assert.Equal(first, await Store(first).Get(Hash(first), Ct));

    // Логотип сменили — прежний файл не копится
    Assert.Equal(second, await Store(second).Get(Hash(second), Ct));
    Assert.Single(Directory.GetFiles(_dir));
  }

  [Fact]
  public async Task Wrong_files_are_not_shown()
  {
    byte[] text = [.. "<svg onload=alert(1)>"u8];
    byte[] jpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 1, 2, 0xFF, 0xC0, 0, 11, 8, 1, 0, 2, 0, 3, 0, 0, 0, 0];
    async Task<byte[]?> Take(byte[] b, string? hash = null) => await new BrandLogo(_dir, (_, _) => Task.FromResult<Stream>(new MemoryStream(b))).Get(hash ?? Hash(b), Ct);
    Assert.NotNull(await Take(jpeg));
    Assert.Null(await Take(text));
    Assert.Null(await Take(Png(10, 10), new string('0', 16)));
    Assert.Null(await Take(Png(30_000, 30_000)));
    Assert.Null(await Take(Png(10, 10, BrandLogo.MaxBytes)));
    Assert.Null(await Take(jpeg[..9]));
    foreach (var bad in new[] { "", "../pc.json", "0123456789ABCDEF", "0123456789abcde/" }) Assert.Null(await Take(jpeg, bad));
  }
}
