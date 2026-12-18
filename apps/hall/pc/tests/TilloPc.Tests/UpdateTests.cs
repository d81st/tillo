using System.Security.Cryptography;
using System.Text;
using TilloPc.Core;

namespace TilloPc.Tests;

/** Обновление программы: подпись (в том числе от кассы на Node), скачивание, проверка, что осталось на диске */
public sealed class UpdateTests : IDisposable
{
  private readonly string _dir = Path.Combine(Path.GetTempPath(), "tillo-upd-" + Guid.NewGuid().ToString("N"));
  private readonly ECDsa _key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
  private readonly ECDsa _other = ECDsa.Create(ECCurve.NamedCurves.nistP256);
  private string Pem => _key.ExportSubjectPublicKeyInfoPem();

  public void Dispose()
  {
    _key.Dispose();
    _other.Dispose();
    try { Directory.Delete(_dir, true); } catch (IOException) { }
  }

  private static UpdateOffer Offer(ECDsa key, string version, byte[] body, bool auto = false)
  {
    var sha = Convert.ToHexString(SHA256.HashData(body)).ToLowerInvariant();
    var sig = key.SignData(Encoding.UTF8.GetBytes(ProgramUpdate.ReleaseText(version, sha, body.Length)), HashAlgorithmName.SHA256);
    return new UpdateOffer { Version = version, Size = body.Length, Sha256 = sha, Signature = Convert.ToBase64String(sig), Auto = auto };
  }

  private UpdateStager Stager(string current, byte[]? served, Action? onOpen = null) =>
    new(_dir, Pem, current, (_, _) =>
    {
      onOpen?.Invoke();
      return Task.FromResult<Stream>(new MemoryStream(served ?? []));
    });

  [Fact]
  public void Signature_made_by_the_hall_side_verifies()
  {
    // Подпись сделана на Node (apps/hall/src/updates.ts): один и тот же текст, IEEE-P1363
    const string pem = "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEKQ0iEiyDuv1Ts7IPz2K1NcSYG8qc\nSTHeL886QWAJ74Wy4+t8IC17lDnsxWLYCaDtssnaTLxRa5o7whOcpw7D5Q==\n-----END PUBLIC KEY-----\n";
    var o = new UpdateOffer { Version = "1.4.2", Size = 12345, Sha256 = string.Concat(Enumerable.Repeat("ab", 32)), Signature = "OFwPVAhBhrZcQKfjCiqMBHxsnlj3eC1BfZyqDT76RIoZOAsHcKqafBp1Ou0xHjwDmgH+x2xRGAY/uyQPDKLevA==" };
    Assert.True(ProgramUpdate.Verify(pem, o));
    Assert.False(ProgramUpdate.Verify(pem, o with { Version = "1.4.3" }));
    Assert.False(ProgramUpdate.Verify(pem, o with { Size = 12346 }));
    Assert.False(ProgramUpdate.Verify("", o), "без ключа в программе обновление выключено");
  }

  [Fact]
  public void Versions_compare_by_numbers()
  {
    Assert.True(ProgramUpdate.Compare("1.10.0", "1.9.0") > 0);
    Assert.Equal(0, ProgramUpdate.Compare("1.2", "1.2.0"));
    Assert.False(ProgramUpdate.ValidVersion("1.0.0/../x"));
  }

  [Fact]
  public async Task Good_release_is_staged_and_survives_a_recheck()
  {
    var body = Encoding.UTF8.GetBytes(new string('x', 50_000));
    var offer = Offer(_key, "1.5.0", body);
    var r = await Stager("1.0.0", body).EnsureAsync(offer, TestContext.Current.CancellationToken);
    Assert.Equal(new UpdateReport("staged", "1.5.0"), r);
    Assert.Equal("1.5.0", Stager("1.0.0", null).Staged()?.Version);
    // Тот же выпуск повторно не скачивается
    var opened = 0;
    r = await Stager("1.0.0", body, () => opened++).EnsureAsync(offer, TestContext.Current.CancellationToken);
    Assert.Equal("staged", r.State);
    Assert.Equal(0, opened);
    // Файл на диске подменили — проверка перед установкой это видит
    File.WriteAllBytes(Path.Combine(_dir, UpdateStager.StagedName), Encoding.UTF8.GetBytes("evil"));
    Assert.Null(Stager("1.0.0", null).Staged());
  }

  [Fact]
  public async Task Bad_releases_are_refused_and_leave_nothing()
  {
    var ct = TestContext.Current.CancellationToken;
    var body = Encoding.UTF8.GetBytes("program");
    // Чужая подпись: файл даже не скачивается
    var opened = 0;
    var r = await Stager("1.0.0", body, () => opened++).EnsureAsync(Offer(_other, "1.5.0", body), ct);
    Assert.Equal("failed", r.State);
    Assert.Equal(0, opened);
    // Подпись верна, но касса отдала другой файл
    var good = Offer(_key, "1.5.0", body);
    r = await Stager("1.0.0", Encoding.UTF8.GetBytes("PROGRAM")).EnsureAsync(good, ct);
    Assert.Equal("failed", r.State);
    // Короче и длиннее заявленного
    Assert.Equal("failed", (await Stager("1.0.0", body[..3]).EnsureAsync(good, ct)).State);
    Assert.Equal("failed", (await Stager("1.0.0", [.. body, 1, 2, 3]).EnsureAsync(good, ct)).State);
    Assert.False(File.Exists(Path.Combine(_dir, UpdateStager.StagedName)));
    Assert.False(File.Exists(Path.Combine(_dir, "download.tmp")));
    // Версия с путём вместо числа
    var evil = Offer(_key, "1.0.0", body) with { Version = "../x" };
    Assert.Equal("failed", (await Stager("1.0.0", body).EnsureAsync(evil, ct)).State);
    // Без ключа в программе — ничего
    var noKey = new UpdateStager(_dir, "", "1.0.0", (_, _) => Task.FromResult<Stream>(new MemoryStream(body)));
    Assert.Equal("failed", (await noKey.EnsureAsync(good, ct)).State);
    // Та же версия уже стоит
    Assert.Equal("current", (await Stager("1.5.0", body).EnsureAsync(good, ct)).State);
  }

  [Fact]
  public async Task Failed_download_keeps_the_previous_staged_release()
  {
    var ct = TestContext.Current.CancellationToken;
    var first = Encoding.UTF8.GetBytes("first build");
    Assert.Equal("staged", (await Stager("1.0.0", first).EnsureAsync(Offer(_key, "1.1.0", first), ct)).State);
    var second = Encoding.UTF8.GetBytes("second build");
    Assert.Equal("failed", (await Stager("1.0.0", second[..4]).EnsureAsync(Offer(_key, "1.2.0", second), ct)).State);
    Assert.Equal("1.1.0", Stager("1.0.0", null).Staged()?.Version);
  }

  [Fact]
  public void Status_carries_the_update_report()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Agent.UpdateReport = new UpdateReport("staged", "1.5.0");
    var m = System.Text.Json.Nodes.JsonNode.Parse(h.Agent.StatusMessage())!;
    Assert.Equal("staged", m["update"]!["state"]!.GetValue<string>());
    Assert.Equal("1.5.0", m["update"]!["version"]!.GetValue<string>());
    h.Agent.UpdateReport = null;
    Assert.Null(System.Text.Json.Nodes.JsonNode.Parse(h.Agent.StatusMessage())!["update"]);
  }

  [Fact]
  public void Offer_from_the_hall_state_reaches_the_agent()
  {
    var h = new AgentHarness();
    h.Connect();
    var st = AgentHarness.State();
    Assert.Null(h.Agent.UpdateOffer);
    st["update"] = new System.Text.Json.Nodes.JsonObject { ["version"] = "1.5.0", ["size"] = 123, ["sha256"] = new string('a', 64), ["signature"] = "c2ln", ["auto"] = true };
    h.Welcome(st);
    var o = h.Agent.UpdateOffer;
    Assert.Equal(("1.5.0", 123L, true), (o?.Version, o?.Size, o?.Auto));
    Assert.Equal(new Uri("https://hall.local:4780/api/pc-update/1.5.0"), h.Agent.UpdateUri("1.5.0") is { } u ? new UriBuilder(u) { Host = "hall.local", Port = 4780 }.Uri : null);
  }
}
