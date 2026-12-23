using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/**
 * Программа ПК против настоящей кассы: поднимается живой зал из apps/hall/ (пустая касса на временной базе),
 * программа подключается кодом, касса продаёт время, ставит паузу, пишет сообщение, гость входит сам.
 * Нужен Node.js 22 и установленные пакеты hall (npm install). Без них проверка пропускается,
 * а при HALL_E2E=1 (так в сборке на GitHub) — падает: там она обязана пройти.
 */
public sealed class HallE2eTests : IAsyncLifetime
{
  private Process? _hall;
  private string? _home;
  private HttpClient _http = null!;
  private int _port;
  private int _udpPort;
  private readonly List<HallConnection> _links = [];

  public async ValueTask InitializeAsync()
  {
    var dir = FindHallDir();
    if (dir is null)
    {
      if (Environment.GetEnvironmentVariable("HALL_E2E") == "1") throw new InvalidOperationException("Не найден apps/hall/ с установленными пакетами");
      Assert.Skip("Нет apps/hall/node_modules — выполните npm install в apps/hall/");
    }
    _port = FreePort();
    _udpPort = FreeUdpPort();
    // HALL_EXE — касса на Rust вместо кассы на Node.js: те же проверки, та же программа ПК
    var exe = Environment.GetEnvironmentVariable("HALL_EXE");
    var psi = new ProcessStartInfo(exe ?? "node", exe is null ? ["--disable-warning=ExperimentalWarning", "--import", "tsx", "src/playground.ts"] : [])
    {
      WorkingDirectory = dir,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
      UseShellExecute = false,
    };
    psi.Environment["PLAY_EMPTY"] = "1";
    psi.Environment["PLAY_BRAND"] = "#a974ff";
    if (exe is not null)
    {
      _home = Directory.CreateTempSubdirectory("tillo-e2e-").FullName;
      psi.Environment["HALL_DB"] = Path.Combine(_home, "hall.db");
      // Проверка не трогает настоящий сайт
      psi.Environment["HALL_CLOUD_URL"] = "off";
    }
    psi.Environment["HALL_PORT"] = _port.ToString();
    psi.Environment["HALL_DISCOVERY_PORT"] = _udpPort.ToString();
    _hall = Process.Start(psi)!;
    _hall.OutputDataReceived += (_, _) => { };
    _hall.ErrorDataReceived += (_, e) => { if (e.Data is not null) Console.Error.WriteLine("[hall] " + e.Data); };
    _hall.BeginOutputReadLine();
    _hall.BeginErrorReadLine();
    _http = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{_port}") };
    await Until(async () =>
    {
      try { return (await _http.GetAsync("/api/status")).IsSuccessStatusCode; }
      catch (HttpRequestException) { return false; }
    }, TimeSpan.FromSeconds(30));
  }

  public async ValueTask DisposeAsync()
  {
    foreach (var l in _links) await l.DisposeAsync();
    StopHall();
    _http?.Dispose();
    if (_home is not null) Directory.Delete(_home, recursive: true);
  }

  [Fact]
  public async Task Pc_program_follows_the_hall()
  {
    var setup = await Call("POST", "/api/setup", new { clubName = "Arena e2e", login = "admin", name = "Админ", password = "admin-123" });
    _http.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", setup["token"]!.GetValue<string>());
    await Call("PUT", "/api/tariffs", new { hourlyRate = 12_000 });
    await Call("POST", "/api/shift/open", new { cashStart = 0 });

    // Программа ПК находит кассу в сети сама: адрес и название клуба
    var found = await HallDiscovery.FindAsync(TimeSpan.FromSeconds(1.5), _udpPort, TestContext.Current.CancellationToken);
    // Касса отвечает с каждой своей сети, но в списке она одна — с адресом, до которого ПК достучится
    Assert.Single(found, f => f.Club == "Arena e2e");
    Assert.EndsWith($":{_port}", found.Single(f => f.Club == "Arena e2e").Address);

    // Подключение кодом
    var pc = await Call("POST", "/api/pcs", new { name = "ПК 1" });
    var pcId = pc["id"]!.GetValue<int>();
    var store = new MemorySettingsStore();
    var agent = new PcAgent(store, machine: "E2E-1", version: "e2e");
    var messages = new List<string>();
    agent.MessageReceived += m => { lock (messages) messages.Add(m); };
    Link(agent);
    agent.BeginPairing($"127.0.0.1:{_port}", pc["code"]!.GetValue<string>());
    await Until(() => agent.Online);
    Assert.NotNull(store.Current.Key);
    var v = agent.View;
    Assert.Equal(ScreenMode.Free, v.Mode);
    Assert.Equal("ПК 1", v.PcName);
    Assert.Equal("Arena e2e", v.Club);

    // Фирменный стиль: цвет — в состоянии, логотип — файлом с кассы по ключу и отпечатку (живой зал есть только у кассы на Node.js)
    if (_home is null)
    {
      Assert.Equal("#a974ff", v.Brand?.Accent);
      var dir = Directory.CreateTempSubdirectory("tillo-logo-").FullName;
      var logo = await new BrandLogo(dir, agent.OpenLogo).Get(v.Brand!.Logo, TestContext.Current.CancellationToken);
      Assert.Equal(await File.ReadAllBytesAsync(Path.Combine(FindHallDir()!, "pc", "scripts", "club-logo.png"), TestContext.Current.CancellationToken), logo);
      // Второй раз — с диска, касса не нужна
      Assert.NotNull(await new BrandLogo(dir, (_, _) => throw new HttpRequestException()).Get(v.Brand.Logo, TestContext.Current.CancellationToken));
      await Assert.ThrowsAsync<HttpRequestException>(() => agent.OpenLogo(new string('0', 16), TestContext.Current.CancellationToken));
      Directory.Delete(dir, recursive: true);
    }

    // Железо и показания доходят до кассы; вынули планку памяти — касса это видит
    agent.Hardware = new PcHardware("i5-12400F", "RTX 3060", 16384, [new DiskInfo("SSD", 1000)]);
    agent.Sensors = new PcSensors(64, 41, [new VolumeInfo("C:", 100, 900)]);
    agent.SendStatus();
    await Until(async () => (await PcOnHall(pcId))["reported"]?["sensors"]?["gpu"]?.GetValue<int>() == 64);
    agent.Hardware = agent.Hardware with { RamMb = 8192 };
    agent.SendStatus();
    await Until(async () => (await PcOnHall(pcId))["hardwareChanged"]!.GetValue<bool>());
    var hardware = (await Call("GET", "/api/hardware")).AsArray()[0]!;
    Assert.Equal((16384, 8192), (hardware["was"]!["ramMb"]!.GetValue<int>(), hardware["hardware"]!["ramMb"]!.GetValue<int>()));
    await Call("POST", $"/api/pcs/{pcId}/hardware/check");
    Assert.False((await PcOnHall(pcId))["hardwareChanged"]!.GetValue<bool>());

    // ПИН выхода задаётся в кассе — программа получает проверочную запись и проверяет ПИН сама (Node ↔ C#)
    Assert.False(agent.HasExitPin);
    await Call("PUT", "/api/exit-pin", new { pin = "246810" });
    await Until(() => agent.HasExitPin);
    Assert.False(agent.TryExit("135790").Ok);
    Assert.True(agent.TryExit("246810").Ok);

    // Касса продаёт час — экран открывается, остаток около часа
    await Call("POST", "/api/sessions", new { pcId, purchase = new { mode = "time", minutes = 60 }, payment = new { cash = 12_000 } });
    await Until(() => agent.View.Mode == ScreenMode.Session);
    Assert.InRange(agent.View.RemainingMs!.Value, 59 * 60_000, 60 * 60_000);
    // Касса видит, что экран действительно открыт
    await Until(async () => (await PcOnHall(pcId))["reported"]?["locked"]?.GetValue<bool>() == false);
    var sessionId = (await PcOnHall(pcId))["session"]!["id"]!.GetValue<int>();

    // Сообщение на экран
    var sent = await Call("POST", $"/api/pcs/{pcId}/message", new { text = "Привет из кассы" });
    Assert.True(sent["delivered"]!.GetValue<bool>());
    await Until(() => { lock (messages) return messages.Contains("Привет из кассы"); });

    // Снимок экрана: включают в кассе; большой ответ (как настоящий JPEG) доходит до кассы целиком (C# → Node → экран кассы)
    var picture = Convert.ToBase64String(new byte[200_000]);
    agent.ShotRequested += id => agent.SendShot(id, "image/jpeg", picture, 1280, 720);
    await Call("PUT", "/api/screenshots", new { enabled = true });
    await Until(async () => (await Call("GET", "/api/hall", null))["screenshots"]!.GetValue<bool>());
    await Task.Delay(300, TestContext.Current.CancellationToken);
    var shot = await Call("POST", $"/api/pcs/{pcId}/screenshot", new { });
    Assert.Equal("image/jpeg", shot["mime"]!.GetValue<string>());
    Assert.Equal(picture, shot["data"]!.GetValue<string>());
    await Call("PUT", "/api/screenshots", new { enabled = false });

    // Звук: касса выключает до конца сессии и ставит громкость; что на ПК — видно в кассе (C# → Node)
    var sound = new TestSound();
    agent.Sound = sound;
    await Call("POST", $"/api/pcs/{pcId}/sound", new { muted = true });
    await Until(() => { agent.Tick(); return sound.Now!.Muted; });
    await Until(async () => (await PcOnHall(pcId))["reported"]?["sound"]?["muted"]?.GetValue<bool>() == true);
    await Call("POST", $"/api/pcs/{pcId}/sound", new { muted = false });
    await Until(() => { agent.Tick(); return !sound.Now!.Muted; });
    var vol = await Call("POST", $"/api/pcs/{pcId}/volume", new { level = 25 });
    Assert.True(vol["delivered"]!.GetValue<bool>());
    await Until(async () => (await PcOnHall(pcId))["reported"]?["sound"]?["volume"]?.GetValue<int>() == 25);

    // Пауза и продолжение
    await Call("POST", $"/api/sessions/{sessionId}/pause", new { });
    await Until(() => agent.View.Mode == ScreenMode.Paused);
    Assert.True(agent.View.Locked);
    await Call("POST", $"/api/sessions/{sessionId}/resume", new { });
    await Until(() => agent.View.Mode == ScreenMode.Session);

    // Досрочный стоп — экран закрыт
    await Call("POST", $"/api/sessions/{sessionId}/stop", new { refundTo = "cash" });
    await Until(() => agent.View.Mode == ScreenMode.Free);

    // Гость с аккаунтом садится сам и сам заканчивает
    var guest = await Call("POST", "/api/guests", new { name = "Азиз", login = "aziz", pin = "1234" });
    await Call("POST", $"/api/guests/{guest["id"]!.GetValue<int>()}/topup", new { payment = new { cash = 24_000 } });
    var bad = await agent.Login("aziz", "0000");
    Assert.False(bad.Ok);
    Assert.False(string.IsNullOrEmpty(bad.Message));
    var ok = await agent.Login("aziz", "1234");
    Assert.True(ok.Ok, ok.Message);
    await Until(() => agent.View.Mode == ScreenMode.Session);
    Assert.True(agent.View.Account);
    Assert.Equal("Азиз", agent.View.Guest);
    Assert.InRange(agent.View.RemainingMs!.Value, 119 * 60_000, 120 * 60_000);
    var bye = await agent.Logout();
    Assert.True(bye.Ok, bye.Message);
    await Until(() => agent.View.Mode == ScreenMode.Free);

    // Онлайн-пополнения у пустой кассы без сайта нет — гость получает понятный ответ
    var topup = await agent.Topup("aziz", "1234", 50_000);
    Assert.False(topup.Ok);
    Assert.Equal("ONLINE_OFF", topup.Code);

    // Компьютер убрали из зала — программа просит новый код
    var pc2 = await Call("POST", "/api/pcs", new { name = "ПК 2" });
    var agent2 = new PcAgent(new MemorySettingsStore(), machine: "E2E-2", version: "e2e");
    Link(agent2);
    agent2.BeginPairing($"127.0.0.1:{_port}", pc2["code"]!.GetValue<string>());
    await Until(() => agent2.Online);
    await Call("DELETE", $"/api/pcs/{pc2["id"]!.GetValue<int>()}", null);
    await Until(() => agent2.View.Mode == ScreenMode.NotPaired);
    Assert.False(agent2.Paired);

    // Неверный код — пояснение на экране, повторно с тем же кодом не стучится
    var agent3 = new PcAgent(new MemorySettingsStore(), machine: "E2E-3", version: "e2e");
    Link(agent3);
    agent3.BeginPairing($"127.0.0.1:{_port}", "000000");
    await Until(() => agent3.View.Notice is not null);
    Assert.False(agent3.WantsConnection);

    // Касса пропала посреди сессии — оплаченное время доигрывается
    await Call("POST", "/api/sessions", new { pcId, purchase = new { mode = "time", minutes = 30 }, payment = new { cash = 6_000 } });
    await Until(() => agent.View.Mode == ScreenMode.Session);
    StopHall();
    await Until(() => !agent.Online);
    Assert.Equal(ScreenMode.Session, agent.View.Mode);
    Assert.False(agent.View.Online);
  }

  /* ---------- Помощники ---------- */

  private void Link(PcAgent agent)
  {
    var link = new HallConnection(agent) { StatusEvery = TimeSpan.FromMilliseconds(300) };
    _links.Add(link);
    link.Start();
  }

  private async Task<JsonNode> PcOnHall(int pcId)
  {
    var hall = await Call("GET", "/api/hall", null);
    return hall["pcs"]!.AsArray().First(p => p!["id"]!.GetValue<int>() == pcId)!;
  }

  private async Task<JsonNode> Call(string method, string path, object? body = null)
  {
    using var req = new HttpRequestMessage(new HttpMethod(method), path);
    if (body is not null) req.Content = JsonContent.Create(body);
    using var res = await _http.SendAsync(req);
    var text = await res.Content.ReadAsStringAsync();
    Assert.True(res.StatusCode == HttpStatusCode.OK, $"{method} {path} → {(int)res.StatusCode} {text}");
    return JsonNode.Parse(text) ?? new JsonObject();
  }

  private static Task Until(Func<bool> cond, TimeSpan? timeout = null) => Until(() => Task.FromResult(cond()), timeout);

  private static async Task Until(Func<Task<bool>> cond, TimeSpan? timeout = null)
  {
    var deadline = DateTime.UtcNow + (timeout ?? TimeSpan.FromSeconds(10));
    while (!await cond())
    {
      if (DateTime.UtcNow > deadline) throw new TimeoutException("Не дождались условия");
      await Task.Delay(50);
    }
  }

  private void StopHall()
  {
    if (_hall is { HasExited: false }) _hall.Kill(entireProcessTree: true);
    _hall?.WaitForExit(5000);
  }

  private static int FreeUdpPort()
  {
    using var u = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
    return ((IPEndPoint)u.Client.LocalEndPoint!).Port;
  }

  private static int FreePort()
  {
    var l = new TcpListener(IPAddress.Loopback, 0);
    l.Start();
    var port = ((IPEndPoint)l.LocalEndpoint).Port;
    l.Stop();
    return port;
  }

  /** Каталог apps/hall/ рядом с программой ПК (apps/hall/pc/…) — с установленными пакетами */
  private static string? FindHallDir()
  {
    for (var d = new DirectoryInfo(AppContext.BaseDirectory); d is not null; d = d.Parent)
    {
      if (File.Exists(Path.Combine(d.FullName, "src", "playground.ts")) && Directory.Exists(Path.Combine(d.FullName, "node_modules", "tsx"))) return d.FullName;
    }
    return null;
  }
}
