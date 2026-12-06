using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/** Экран блокировки: зона, цены и часы зала доходят до окна как есть */
public sealed class LockScreenTests
{
  [Fact]
  public void Zone_prices_and_zone_offset_reach_the_screen()
  {
    var h = new AgentHarness();
    h.Connect();
    var state = AgentHarness.State();
    state["zone"] = "VIP-1";
    state["tzOffsetMin"] = 300;
    state["prices"] = new JsonArray(
      new JsonObject { ["title"] = "1 час", ["price"] = "15 000 сум" },
      new JsonObject { ["title"] = "Ночь 23:00–07:00", ["price"] = "60 000 сум" });
    h.Welcome(state);
    var v = h.Agent.View;
    Assert.Equal("VIP-1", v.Zone);
    Assert.Equal(300, v.TzOffsetMin);
    Assert.Equal(["1 час", "Ночь 23:00–07:00"], v.Prices.Select(p => p.Title));
    Assert.Equal("15 000 сум", v.Prices[0].Price);
  }

  [Fact]
  public void Old_kassa_without_prices_gives_empty_list()
  {
    var v = ScreenView.From(new PcState { Club = "A", PcName = "ПК 1" }, 0, true, true);
    Assert.Empty(v.Prices);
    Assert.Equal("", v.Zone);
  }

  [Fact]
  public void Hall_time_follows_the_kassa_clock_and_zone()
  {
    // 2026-12-06 16:05 UTC — в Ташкенте (+5) уже 21:05, воскресенье
    var ms = new DateTimeOffset(2026, 12, 6, 16, 5, 0, TimeSpan.Zero).ToUnixTimeMilliseconds();
    var local = HallTime.Local(ms, 300);
    Assert.Equal("21:05", HallTime.Clock(local));
    Assert.Equal("воскресенье, 6 декабря", HallTime.Date(local));
    // Перевалили за полночь: дата меняется вместе с часами
    var late = HallTime.Local(ms + 3 * 3_600_000, 300);
    Assert.Equal("00:05", HallTime.Clock(late));
    Assert.Equal("понедельник, 7 декабря", HallTime.Date(late));
  }

  [Fact]
  public async Task Windows_version_and_last_update_are_reported_after_connecting()
  {
    var h = new AgentHarness();
    h.Agent.WindowsInfoSource = () => new WindowsInfo("25H2", 26200, 1_790_000_000_000);
    h.Connect();
    h.Welcome(AgentHarness.State());
    // Чтение идёт в фоне — ждём сообщение
    for (var i = 0; i < 50 && h.SentOf("winfo").Count() == 0; i++) await Task.Delay(50, TestContext.Current.CancellationToken);
    var m = h.SentOf("winfo").Single();
    Assert.Equal(("25H2", 26200, 1_790_000_000_000), (m["version"]!.GetValue<string>(), m["build"]!.GetValue<int>(), m["lastUpdate"]!.GetValue<long>()));
  }

  [Fact]
  public void Without_a_source_nothing_is_reported()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Welcome(AgentHarness.State());
    Assert.Empty(h.SentOf("winfo"));
  }
}
