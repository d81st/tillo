using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

public class ScreenRulesTests
{
  private static PcState S(SessionState? session = null, bool locked = true, bool service = false) =>
    new() { Club = "Arena", PcName = "ПК 1", Locked = locked, Service = service, Session = session };

  [Fact]
  public void Not_paired_shows_pairing_form()
  {
    Assert.Equal(ScreenMode.NotPaired, ScreenView.From(S(), 0, online: true, paired: false).Mode);
  }

  [Fact]
  public void No_state_yet_is_locked()
  {
    var v = ScreenView.From(null, 0, online: false, paired: true);
    Assert.Equal(ScreenMode.Free, v.Mode);
    Assert.True(v.Locked);
  }

  [Fact]
  public void Service_wins_over_everything()
  {
    var v = ScreenView.From(S(new SessionState { Id = "1", EndsAt = 10_000 }, locked: false, service: true), 0, true, true);
    Assert.Equal(ScreenMode.Service, v.Mode);
  }

  [Fact]
  public void Session_counts_down_and_closes_by_itself()
  {
    var s = S(new SessionState { Id = "1", Guest = "Азиз", EndsAt = 10 * 60_000 }, locked: false);
    var v = ScreenView.From(s, 0, true, true);
    Assert.Equal(ScreenMode.Session, v.Mode);
    Assert.False(v.Locked);
    Assert.Equal(10 * 60_000, v.RemainingMs);
    Assert.Equal(TimeWarning.None, v.Warning);
    Assert.Equal(TimeWarning.FiveMinutes, ScreenView.From(s, 6 * 60_000, true, true).Warning);
    Assert.Equal(TimeWarning.OneMinute, ScreenView.From(s, 9 * 60_000 + 1, true, true).Warning);
    var up = ScreenView.From(s, 10 * 60_000, false, true);
    Assert.Equal(ScreenMode.TimeUp, up.Mode);
    Assert.True(up.Locked);
  }

  [Fact]
  public void Spent_updates_only_its_own_session()
  {
    var h = new AgentHarness();
    h.Welcome(AgentHarness.State(session: new { id = "s-1", guest = "Азиз", endsAt = (long?)null, paused = false, spent = new { minutes = 1, sum = 300 } }, locked: false));
    Assert.Equal(300, h.Agent.View.Spent!.Sum);
    h.Agent.Receive("{\"t\":\"spent\",\"sessionId\":\"s-1\",\"minutes\":10,\"sum\":2500}");
    Assert.Equal(new SpentState { Minutes = 10, Sum = 2500 }, h.Agent.View.Spent);
    // Опоздало от прошлого гостя — не показываем
    h.Agent.Receive("{\"t\":\"spent\",\"sessionId\":\"s-0\",\"minutes\":99,\"sum\":99000}");
    Assert.Equal(2500, h.Agent.View.Spent!.Sum);
    h.Push(2, AgentHarness.State());
    Assert.Null(h.Agent.View.Spent);
    h.Agent.Receive("{\"t\":\"spent\",\"sessionId\":\"s-1\",\"minutes\":11,\"sum\":2800}");
    Assert.Null(h.Agent.View.Spent);
  }

  [Fact]
  public void Unlimited_and_paused()
  {
    Assert.Equal(ScreenMode.Session, ScreenView.From(S(new SessionState { Id = "1", EndsAt = null }, locked: false), 999_999_999, true, true).Mode);
    var p = ScreenView.From(S(new SessionState { Id = "1", Paused = true, RemainingMs = 42 * 60_000 }), 0, true, true);
    Assert.Equal(ScreenMode.Paused, p.Mode);
    Assert.Equal(42 * 60_000, p.RemainingMs);
    Assert.True(p.Locked);
    // Без лимита гость видит наигранное; у купленного времени его нет
    var u = ScreenView.From(S(new SessionState { Id = "1", Spent = new SpentState { Minutes = 61, Sum = 15_300 } }, locked: false), 0, true, true);
    Assert.Equal(15_300, u.Spent!.Sum);
    Assert.Null(p.Spent);
  }

  [Theory]
  [InlineData("192.168.1.10", "wss://192.168.1.10:4780/agent")]
  [InlineData("192.168.1.10:4790", "wss://192.168.1.10:4790/agent")]
  [InlineData("http://kassa.local:4780/", "wss://kassa.local:4780/agent")]
  [InlineData("ws://10.0.0.5:80", "wss://10.0.0.5:80/agent")]
  [InlineData("https://hall.example", "wss://hall.example:4780/agent")]
  public void Hall_address_to_agent_uri(string address, string expected)
  {
    Assert.Equal(expected, PcSettings.AgentUri(address)!.ToString());
  }

  [Theory]
  [InlineData("")]
  [InlineData("   ")]
  [InlineData("ftp://x")]
  public void Bad_hall_address(string address) => Assert.Null(PcSettings.AgentUri(address));
}

public class AgentTests
{
  [Fact]
  public void Greeting_is_hello_with_key_or_pair_with_code()
  {
    var h = new AgentHarness();
    var hello = JsonNode.Parse(h.Agent.Greeting()!)!;
    Assert.Equal("hello", hello["t"]!.GetValue<string>());
    Assert.Equal("TEST-PC", hello["machine"]!.GetValue<string>());

    var fresh = new AgentHarness(key: null);
    Assert.Null(fresh.Agent.Greeting());
    Assert.False(fresh.Agent.WantsConnection);
    fresh.Agent.BeginPairing("192.168.1.10", "123456");
    Assert.True(fresh.Agent.WantsConnection);
    var pair = JsonNode.Parse(fresh.Agent.Greeting()!)!;
    Assert.Equal("pair", pair["t"]!.GetValue<string>());
    Assert.Equal("123456", pair["code"]!.GetValue<string>());
  }

  [Fact]
  public void Pairing_saves_key_and_bad_code_explains()
  {
    var h = new AgentHarness(key: null);
    h.Agent.BeginPairing("192.168.1.10", "000000");
    h.Connect();
    h.Agent.Receive("""{"t":"error","code":"BAD_CODE","message":"Код не подошёл или устарел"}""");
    Assert.False(h.Agent.WantsConnection);
    Assert.Equal(ScreenMode.NotPaired, h.Agent.View.Mode);
    Assert.Equal("Код не подошёл или устарел", h.Agent.View.Notice);

    h.Agent.BeginPairing("192.168.1.10", "654321");
    Assert.Null(h.Agent.View.Notice);
    h.Agent.Receive("""{"t":"paired","key":"new-key-0123456789abcdef","pcName":"ПК 3"}""");
    Assert.Equal("new-key-0123456789abcdef", h.Store.Current.Key);
    Assert.Equal("ПК 3", h.Store.Current.PcName);
    Assert.Equal("192.168.1.10", h.Store.Current.HallAddress);
    Assert.Equal("hello", JsonNode.Parse(h.Agent.Greeting()!)!["t"]!.GetValue<string>());
  }

  [Fact]
  public void Hall_certificate_is_pinned_at_pairing_and_a_different_one_is_refused()
  {
    const string pinA = "AAAA00000000000000000000000000000000000000000000000000000000AAAA";
    const string pinB = "BBBB00000000000000000000000000000000000000000000000000000000BBBB";
    var h = new AgentHarness(key: null);
    // Подключение кодом: любой сертификат принимается (код вводит человек у кассы), после «paired» отпечаток запомнен
    h.Agent.BeginPairing("192.168.1.10", "654321");
    Assert.True(h.Agent.AcceptCertificate(pinA));
    h.Agent.Receive("""{"t":"paired","key":"new-key-0123456789abcdef","pcName":"ПК 3"}""");
    Assert.Equal(pinA, h.Store.Current.HallPin);

    // Дальше — только эта касса; другая не получит ни ключа, ни связи, а на экране — объяснение
    Assert.True(h.Agent.AcceptCertificate(pinA.ToLowerInvariant())); // регистр не важен
    Assert.False(h.Agent.AcceptCertificate(pinB));
    Assert.Contains("Сертификат кассы не совпал", h.Agent.View.Notice);
    Assert.Equal(pinA, h.Store.Current.HallPin); // чужой отпечаток не запоминается
    Assert.True(h.Agent.AcceptCertificate(pinA));
    Assert.Null(h.Agent.View.Notice);

    // Кассу переустановили: компьютер подключают заново кодом — новый сертификат принимается и запоминается
    h.Agent.Forget();
    h.Agent.BeginPairing("192.168.1.10", "111111");
    Assert.True(h.Agent.AcceptCertificate(pinB));
    h.Agent.Receive("""{"t":"paired","key":"other-key-0123456789abcdef","pcName":"ПК 3"}""");
    Assert.Equal(pinB, h.Store.Current.HallPin);
  }

  [Fact]
  public void Old_install_without_pin_remembers_the_first_hall_that_accepts_its_key()
  {
    var h = new AgentHarness();
    Assert.Equal("", h.Store.Current.HallPin);
    Assert.True(h.Agent.AcceptCertificate("CCCC"));
    h.Connect();
    h.Welcome(AgentHarness.State());
    Assert.Equal("CCCC", h.Store.Current.HallPin);
    Assert.False(h.Agent.AcceptCertificate("DDDD"));
  }

  [Fact]
  public void Session_runs_acks_warns_and_closes_on_time()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State());
    Assert.True(h.Agent.Online);
    Assert.Equal(ScreenMode.Free, h.Agent.View.Mode);
    Assert.Equal("Arena", h.Agent.View.Club);
    Assert.True(h.SentOf("status").Last()["locked"]!.GetValue<bool>());

    h.Push(5, AgentHarness.State(session: h.Session("s-1", 10), locked: false));
    var ack = h.SentOf("ack").Single();
    Assert.Equal(5, ack["id"]!.GetValue<long>());
    Assert.True(ack["ok"]!.GetValue<bool>());
    var status = h.SentOf("status").Last();
    Assert.False(status["locked"]!.GetValue<bool>());
    Assert.Equal("s-1", status["sessionId"]!.GetValue<string>());
    Assert.Equal(ScreenMode.Session, h.Agent.View.Mode);
    Assert.Equal("Азиз", h.Agent.View.Guest);

    h.Agent.Tick();
    Assert.Empty(h.Warnings);
    h.Time.Advance(TimeSpan.FromMinutes(5) + TimeSpan.FromSeconds(1));
    h.Agent.Tick();
    h.Agent.Tick();
    Assert.Equal([TimeWarning.FiveMinutes], h.Warnings);
    h.Time.Advance(TimeSpan.FromMinutes(4));
    h.Agent.Tick();
    Assert.Equal([TimeWarning.FiveMinutes, TimeWarning.OneMinute], h.Warnings);

    // Время вышло — компьютер закрывается сам и сразу сообщает кассе
    h.Time.Advance(TimeSpan.FromMinutes(1));
    h.Agent.Tick();
    h.Agent.Tick();
    Assert.Equal(1, h.TimeUps);
    Assert.Equal(ScreenMode.TimeUp, h.Agent.View.Mode);
    var closed = h.SentOf("status").Last();
    Assert.True(closed["locked"]!.GetValue<bool>());
    Assert.Null(closed["sessionId"]);
  }

  [Fact]
  public void Hall_closing_the_session_by_time_still_tells_the_guest_time_is_up()
  {
    // Касса закрыла сессию по времени раньше, чем ПК сам заметил конец: «время вышло» всё равно звучит — один раз
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State(session: h.Session("s-1", 2, account: true), locked: false));
    h.Agent.Tick();
    h.Time.Advance(TimeSpan.FromMinutes(2) - TimeSpan.FromMilliseconds(500));
    h.Push(1, AgentHarness.State(session: null, locked: true));
    h.Agent.Tick();
    h.Agent.Tick();
    Assert.Equal(1, h.TimeUps);
    Assert.True(h.TimeUpAccount);
    Assert.Equal(ScreenMode.Free, h.Agent.View.Mode);

    // ПК заметил сам, потом касса закрыла — второй раз не звучит
    h.Push(2, AgentHarness.State(session: h.Session("s-2", 1), locked: false));
    h.Agent.Tick();
    h.Time.Advance(TimeSpan.FromMinutes(1) + TimeSpan.FromSeconds(1));
    h.Agent.Tick();
    Assert.Equal(2, h.TimeUps);
    Assert.False(h.TimeUpAccount);
    h.Push(3, AgentHarness.State(session: null, locked: true));
    h.Agent.Tick();
    Assert.Equal(2, h.TimeUps);
  }

  [Fact]
  public void Session_ended_early_by_the_cashier_is_not_time_up()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State(session: h.Session("s-1", 60), locked: false));
    h.Agent.Tick();
    h.Time.Advance(TimeSpan.FromMinutes(10));
    h.Push(1, AgentHarness.State(session: null, locked: true));
    h.Agent.Tick();
    Assert.Equal(0, h.TimeUps);
  }

  [Fact]
  public void Screenshot_only_when_the_kassa_allows_it()
  {
    var h = new AgentHarness();
    var asked = new List<long>();
    h.Agent.ShotRequested += asked.Add;
    h.Connect();
    h.Welcome(AgentHarness.State());
    h.Agent.Receive("""{"t":"shot","id":5}""");
    Assert.Empty(asked);
    var refused = h.SentOf("shot").Last();
    Assert.False(refused["ok"]!.GetValue<bool>());
    Assert.Equal(5, refused["id"]!.GetValue<long>());

    var on = AgentHarness.State();
    on["screenshots"] = true;
    h.Push(1, on);
    h.Agent.Receive("""{"t":"shot","id":6}""");
    Assert.Equal([6L], asked);
    h.Agent.SendShot(6, "image/jpeg", "AAAA", 1280, 720);
    var sent = h.SentOf("shot").Last();
    Assert.True(sent["ok"]!.GetValue<bool>());
    Assert.Equal("AAAA", sent["data"]!.GetValue<string>());
    Assert.Equal(1280, sent["width"]!.GetValue<int>());

    // Выключили в кассе — снова отказ, даже если касса попросит
    h.Push(2, AgentHarness.State());
    h.Agent.Receive("""{"t":"shot","id":7}""");
    Assert.Equal([6L], asked);
    Assert.False(h.SentOf("shot").Last()["ok"]!.GetValue<bool>());
  }

  [Fact]
  public void Extension_resets_warnings()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State(session: h.Session("s-1", 6), locked: false));
    h.Agent.Tick();
    h.Time.Advance(TimeSpan.FromMinutes(2));
    h.Agent.Tick();
    Assert.Equal([TimeWarning.FiveMinutes], h.Warnings);
    // Продлили на час — новые предупреждения будут перед новым концом
    h.Push(1, AgentHarness.State(session: h.Session("s-1", 64), locked: false));
    h.Agent.Tick();
    Assert.Equal([TimeWarning.FiveMinutes], h.Warnings);
    h.Time.Advance(TimeSpan.FromMinutes(59) + TimeSpan.FromSeconds(30));
    h.Agent.Tick();
    Assert.Equal([TimeWarning.FiveMinutes, TimeWarning.FiveMinutes], h.Warnings);
  }

  [Fact]
  public void Short_purchase_warns_only_at_one_minute()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State(session: h.Session("s-1", 3), locked: false));
    h.Agent.Tick();
    Assert.Empty(h.Warnings);
    h.Time.Advance(TimeSpan.FromMinutes(2) + TimeSpan.FromSeconds(1));
    h.Agent.Tick();
    Assert.Equal([TimeWarning.OneMinute], h.Warnings);
  }

  [Fact]
  public void Changing_windows_clock_gives_no_extra_time()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State(session: h.Session("s-1", 30), locked: false));
    h.Time.SetWall(h.Time.GetUtcNow().AddHours(-5));
    Assert.Equal(30 * 60_000, h.Agent.View.RemainingMs);
    h.Time.Advance(TimeSpan.FromMinutes(31));
    h.Time.SetWall(h.Time.GetUtcNow().AddDays(-1));
    Assert.Equal(ScreenMode.TimeUp, h.Agent.View.Mode);
  }

  [Fact]
  public void Without_connection_paid_session_plays_out_and_then_locks()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State(session: h.Session("s-1", 20), locked: false));
    h.Agent.Disconnected(null);
    Assert.False(h.Agent.Online);
    var v = h.Agent.View;
    Assert.Equal(ScreenMode.Session, v.Mode);
    Assert.False(v.Online);
    h.Time.Advance(TimeSpan.FromMinutes(21));
    h.Agent.Tick();
    Assert.Equal(ScreenMode.TimeUp, h.Agent.View.Mode);
    Assert.Equal(1, h.TimeUps);
  }

  [Fact]
  public void Revoked_key_asks_for_new_code()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State(session: h.Session("s-1", 20), locked: false));
    h.Agent.Disconnected(CloseCodes.Revoked);
    Assert.Null(h.Store.Current.Key);
    Assert.Equal(ScreenMode.NotPaired, h.Agent.View.Mode);
    Assert.Contains("заново", h.Agent.View.Notice);
    Assert.False(h.Agent.WantsConnection);
  }

  [Fact]
  public void Message_and_power_are_acknowledged()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State());
    h.Agent.Receive("""{"t":"message","id":7,"text":"Через 10 минут закрываемся"}""");
    h.Agent.Receive("""{"t":"power","id":8,"action":"reboot"}""");
    Assert.Equal(["Через 10 минут закрываемся"], h.Messages);
    Assert.Equal(["reboot"], h.Power);
    Assert.Equal([7L, 8L], h.SentOf("ack").Select(a => a["id"]!.GetValue<long>()));
  }

  [Fact]
  public void Garbage_from_hall_is_ignored()
  {
    var h = new AgentHarness();
    h.Agent.Receive("not json");
    h.Agent.Receive("""{"t":"whatever"}""");
    Assert.Equal(ScreenMode.Free, h.Agent.View.Mode);
  }

  [Fact]
  public async Task Login_without_connection_answers_at_once()
  {
    var h = new AgentHarness();
    var r = await h.Agent.Login("aziz", "1234");
    Assert.False(r.Ok);
    Assert.Equal("OFFLINE", r.Code);
  }

  [Fact]
  public async Task Login_result_and_timeout()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State());
    var pending = h.Agent.Login(" aziz ", "1234");
    var sent = h.SentOf("login").Single();
    Assert.Equal("aziz", sent["login"]!.GetValue<string>());
    var id = sent["id"]!.GetValue<long>();
    h.Agent.Receive($$"""{"t":"result","id":{{id}},"ok":false,"code":"BAD_PIN","message":"Неверный логин или ПИН"}""");
    var r = await pending;
    Assert.False(r.Ok);
    Assert.Equal("Неверный логин или ПИН", r.Message);

    var topup = h.Agent.Topup("aziz", "1234", 50_000);
    var tid = h.SentOf("topup").Single()["id"]!.GetValue<long>();
    h.Agent.Receive($$"""{"t":"result","id":{{tid}},"ok":true,"payUrl":"https://pay.example/1","amount":50000,"expiresAt":null}""");
    var tr = await topup;
    Assert.True(tr.Ok);
    Assert.Equal("https://pay.example/1", tr.PayUrl);

    h.Agent.RequestTimeout = TimeSpan.FromMilliseconds(50);
    var slow = await h.Agent.Logout();
    Assert.Equal("TIMEOUT", slow.Code);
  }

  [Fact]
  public async Task Hall_error_fails_waiting_request()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State());
    var pending = h.Agent.Topup("aziz", "1234", 5);
    h.Agent.Receive("""{"t":"error","code":"BAD_MESSAGE","message":"Непонятное сообщение"}""");
    var r = await pending;
    Assert.Equal("BAD_MESSAGE", r.Code);
  }

  [Fact]
  public void File_store_survives_restart_and_corruption()
  {
    var dir = Directory.CreateTempSubdirectory("tillo-pc-");
    try
    {
      var path = Path.Combine(dir.FullName, "sub", "pc.json");
      var store = new FileSettingsStore(path);
      Assert.Null(store.Load().Key);
      store.Save(new PcSettings { HallAddress = "10.0.0.2", Key = "abc", PcName = "ПК 9" });
      Assert.Equal("ПК 9", new FileSettingsStore(path).Load().PcName);
      File.WriteAllText(path, "{oops");
      Assert.Null(new FileSettingsStore(path).Load().Key);
    }
    finally
    {
      dir.Delete(recursive: true);
    }
  }
}
