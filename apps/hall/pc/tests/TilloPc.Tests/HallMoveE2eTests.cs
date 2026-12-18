using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/**
 * Касса «переехала» на другой адрес (роутер выдал компьютеру кассы другой IP): программа ПК не отвечающий старый
 * адрес бросает, находит в сети кассу с тем же постоянным номером и подключается к ней прежним ключом.
 * Чужая касса (другой номер) в той же сети её не переманит. Нужны Node.js 22 и пакеты hall (как у HallE2eTests).
 */
public sealed class HallMoveE2eTests : IAsyncLifetime
{
  private readonly List<Process> _halls = [];
  private readonly List<HallConnection> _links = [];
  private string _dir = null!;
  private string? _hallDir;
  private int _udpPort;

  public ValueTask InitializeAsync()
  {
    _hallDir = FindHallDir();
    if (_hallDir is null)
    {
      if (Environment.GetEnvironmentVariable("HALL_E2E") == "1") throw new InvalidOperationException("Не найден apps/hall/ с установленными пакетами");
      Assert.Skip("Нет apps/hall/node_modules — выполните npm install в apps/hall/");
    }
    _dir = Directory.CreateTempSubdirectory("tillo-move-").FullName;
    _udpPort = FreeUdpPort();
    return ValueTask.CompletedTask;
  }

  public async ValueTask DisposeAsync()
  {
    foreach (var l in _links) await l.DisposeAsync();
    foreach (var h in _halls) Stop(h);
    try { Directory.Delete(_dir, true); } catch (IOException) { } catch (UnauthorizedAccessException) { }
  }

  [Fact]
  public async Task Pc_follows_its_hall_to_a_new_address_but_not_to_a_stranger()
  {
    var db = Path.Combine(_dir, "hall.db");
    var portA = FreePort();
    var a = await StartHall(portA, db);
    var http = Client(portA);
    var setup = await Call(http, "POST", "/api/setup", new { clubName = "Arena", login = "admin", name = "Админ", password = "admin-123" });
    var pc = await Call(http, "POST", "/api/pcs", new { name = "ПК 1" }, setup["token"]!.GetValue<string>());

    var store = new MemorySettingsStore();
    var agent = new PcAgent(store, machine: "MOVE-1", version: "e2e");
    var link = new HallConnection(agent) { StatusEvery = TimeSpan.FromMilliseconds(300), DiscoveryPort = _udpPort, SearchAfterFailures = 2, SearchEvery = TimeSpan.FromSeconds(1) };
    _links.Add(link);
    link.Start();
    agent.BeginPairing($"127.0.0.1:{portA}", pc["code"]!.GetValue<string>());
    await Until(() => agent.Online);
    var hallId = store.Current.HallId;
    Assert.False(string.IsNullOrEmpty(hallId), "программа запомнила номер кассы");

    // Касса переехала: тот же компьютер кассы (та же база), другой адрес
    Stop(a);
    await Until(() => !agent.Online);
    var portB = FreePort();
    var b = await StartHall(portB, db);
    await Until(() => agent.Online, TimeSpan.FromSeconds(40));
    Assert.EndsWith($":{portB}", store.Current.HallAddress);
    Assert.Equal(hallId, store.Current.HallId);
    Assert.False(string.IsNullOrEmpty(store.Current.Key), "ключ прежний — подключать заново кодом не пришлось");

    // Своя касса выключена, в сети — чужая (другая база, другой номер): к ней не уходим и ключ не теряем
    Stop(b);
    await Until(() => !agent.Online);
    var portC = FreePort();
    await StartHall(portC, Path.Combine(_dir, "other.db"));
    await Task.Delay(TimeSpan.FromSeconds(8), TestContext.Current.CancellationToken);
    Assert.False(agent.Online);
    Assert.EndsWith($":{portB}", store.Current.HallAddress);
    Assert.True(agent.Paired);
  }

  [Fact]
  public async Task Pc_does_not_trust_a_hall_with_another_certificate_on_the_same_address()
  {
    var db = Path.Combine(_dir, "hall.db");
    var port = FreePort();
    var a = await StartHall(port, db);
    var http = Client(port);
    var setup = await Call(http, "POST", "/api/setup", new { clubName = "Arena", login = "admin", name = "Админ", password = "admin-123" });
    var pc = await Call(http, "POST", "/api/pcs", new { name = "ПК 1" }, setup["token"]!.GetValue<string>());

    var store = new MemorySettingsStore();
    var agent = new PcAgent(store, machine: "PIN-1", version: "e2e");
    var link = new HallConnection(agent) { StatusEvery = TimeSpan.FromMilliseconds(300), DiscoveryPort = _udpPort, SearchAfterFailures = 100 };
    _links.Add(link);
    link.Start();
    agent.BeginPairing($"127.0.0.1:{port}", pc["code"]!.GetValue<string>());
    await Until(() => agent.Online);
    Assert.Equal(64, store.Current.HallPin.Length);

    // На том же адресе поднялась другая касса (другая база — другой сертификат): ключ ей не отдаётся, связи нет
    Stop(a);
    await Until(() => !agent.Online);
    var stranger = await StartHall(port, Path.Combine(_dir, "stranger.db"));
    await Task.Delay(TimeSpan.FromSeconds(6), TestContext.Current.CancellationToken);
    Assert.False(agent.Online);
    Assert.True(agent.Paired, "ключ не потерян");
    Assert.Contains("Сертификат кассы не совпал", agent.View.Notice);

    // Своя касса вернулась на тот же адрес — компьютер подключается сам
    Stop(stranger);
    await StartHall(port, db);
    await Until(() => agent.Online, TimeSpan.FromSeconds(40));
    Assert.Null(agent.View.Notice);
  }

  /* ---------- Помощники ---------- */

  private async Task<Process> StartHall(int port, string db)
  {
    var psi = new ProcessStartInfo("node", ["--disable-warning=ExperimentalWarning", "--import", "tsx", "src/playground.ts"])
    {
      WorkingDirectory = _hallDir!,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
      UseShellExecute = false,
    };
    psi.Environment["PLAY_EMPTY"] = "1";
    psi.Environment["HALL_PORT"] = port.ToString();
    psi.Environment["HALL_DB"] = db;
    psi.Environment["HALL_DISCOVERY_PORT"] = _udpPort.ToString();
    var p = Process.Start(psi)!;
    p.OutputDataReceived += (_, _) => { };
    p.ErrorDataReceived += (_, e) => { if (e.Data is not null) Console.Error.WriteLine("[hall] " + e.Data); };
    p.BeginOutputReadLine();
    p.BeginErrorReadLine();
    _halls.Add(p);
    using var http = Client(port);
    await Until(async () =>
    {
      try { return (await http.GetAsync("/api/status")).IsSuccessStatusCode; }
      catch (HttpRequestException) { return false; }
    }, TimeSpan.FromSeconds(30));
    return p;
  }

  private static void Stop(Process p)
  {
    if (!p.HasExited) p.Kill(entireProcessTree: true);
    p.WaitForExit(5000);
  }

  private static HttpClient Client(int port) => new() { BaseAddress = new Uri($"http://127.0.0.1:{port}") };

  private static async Task<JsonNode> Call(HttpClient http, string method, string path, object? body, string? token = null)
  {
    using var req = new HttpRequestMessage(new HttpMethod(method), path);
    if (body is not null) req.Content = JsonContent.Create(body);
    if (token is not null) req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
    using var res = await http.SendAsync(req);
    var text = await res.Content.ReadAsStringAsync();
    Assert.True(res.StatusCode == HttpStatusCode.OK, $"{method} {path} → {(int)res.StatusCode} {text}");
    return JsonNode.Parse(text) ?? new JsonObject();
  }

  private static Task Until(Func<bool> cond, TimeSpan? timeout = null) => Until(() => Task.FromResult(cond()), timeout);

  private static async Task Until(Func<Task<bool>> cond, TimeSpan? timeout = null)
  {
    var deadline = DateTime.UtcNow + (timeout ?? TimeSpan.FromSeconds(15));
    while (!await cond())
    {
      if (DateTime.UtcNow > deadline) throw new TimeoutException("Не дождались условия");
      await Task.Delay(100);
    }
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

  private static string? FindHallDir()
  {
    for (var d = new DirectoryInfo(AppContext.BaseDirectory); d is not null; d = d.Parent)
    {
      if (File.Exists(Path.Combine(d.FullName, "src", "playground.ts")) && Directory.Exists(Path.Combine(d.FullName, "node_modules", "tsx"))) return d.FullName;
    }
    return null;
  }
}
