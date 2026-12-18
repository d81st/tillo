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
  public void Call_admin_is_sent_once_in_thirty_seconds_and_the_answer_reaches_the_screen()
  {
    var h = new AgentHarness();
    // Нет связи — позвать нельзя
    Assert.False(h.Agent.CallAdmin());
    h.Connect();
    h.Welcome(AgentHarness.State());
    Assert.True(h.Agent.CallAdmin());
    Assert.Single(h.SentOf("call"));
    // Заспамить кнопку нельзя: в течение 30 секунд второй вызов не уходит
    Assert.False(h.Agent.CallAdmin());
    h.Time.Advance(TimeSpan.FromSeconds(31));
    Assert.True(h.Agent.CallAdmin());
    Assert.Equal(2, h.SentOf("call").Count());
    // Касса отвечает через состояние: «зовём» → «администратор идёт»
    var wait = AgentHarness.State();
    wait["call"] = "wait";
    h.Agent.Receive(new System.Text.Json.Nodes.JsonObject { ["t"] = "state", ["id"] = 5, ["serverTime"] = h.ServerNow, ["state"] = wait }.ToJsonString());
    Assert.Equal("wait", h.Agent.View.Call);
    var coming = AgentHarness.State();
    coming["call"] = "coming";
    h.Agent.Receive(new System.Text.Json.Nodes.JsonObject { ["t"] = "state", ["id"] = 6, ["serverTime"] = h.ServerNow, ["state"] = coming }.ToJsonString());
    Assert.Equal("coming", h.Agent.View.Call);
  }

  [Fact]
  public void Reservation_reaches_the_screen_only_when_the_kassa_sends_it()
  {
    var h = new AgentHarness();
    h.Connect();
    var state = AgentHarness.State();
    state["reservation"] = new System.Text.Json.Nodes.JsonObject { ["guest"] = "Азиз", ["from"] = 1_800_000_000_000, ["to"] = 1_800_003_600_000 };
    h.Welcome(state);
    var r = h.Agent.View.Reservation;
    Assert.Equal(("Азиз", 1_800_000_000_000, 1_800_003_600_000), (r!.Guest, r.From, r.To));
    // Бронь снята — экран о ней забывает
    h.Agent.Receive(new System.Text.Json.Nodes.JsonObject { ["t"] = "state", ["id"] = 9, ["serverTime"] = h.ServerNow, ["state"] = AgentHarness.State() }.ToJsonString());
    Assert.Null(h.Agent.View.Reservation);
  }
}
