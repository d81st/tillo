using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/** Звук из кассы: выключенный держится до конца сессии, гость включил — выключаем снова; громкость — один раз */
public sealed class SoundTests
{
  private static JsonObject State(AgentHarness h, bool muted, string? session = "s-1")
  {
    var s = AgentHarness.State(session: session is null ? null : h.Session(session, 60), locked: session is null);
    s["muted"] = muted;
    return s;
  }

  [Fact]
  public void Mute_holds_until_the_session_ends_and_the_guest_is_told()
  {
    var h = new AgentHarness();
    var sound = new TestSound();
    h.Agent.Sound = sound;
    var forced = 0;
    h.Agent.SoundForced += () => forced++;
    h.Connect();
    h.Welcome(State(h, muted: false));
    h.Agent.Tick();
    Assert.False(sound.Now!.Muted);

    h.Push(1, State(h, muted: true));
    h.Agent.Tick();
    Assert.True(sound.Now!.Muted);
    Assert.Equal(1, forced);
    var status = h.SentOf("status").Last();
    Assert.True(status["sound"]!["muted"]!.GetValue<bool>());

    // Гость включил звук сам — компьютер выключает снова; подсказка — не чаще раза в 10 секунд
    sound.Now = sound.Now with { Muted = false };
    h.Agent.Tick();
    Assert.True(sound.Now!.Muted);
    Assert.Equal(1, forced);
    h.Time.Advance(TimeSpan.FromSeconds(11));
    sound.Now = sound.Now with { Muted = false };
    h.Agent.Tick();
    Assert.True(sound.Now!.Muted);
    Assert.Equal(2, forced);

    // Сессия закончилась — звук включается обратно, у следующего гостя он есть
    h.Push(2, State(h, muted: false, session: null));
    h.Agent.Tick();
    Assert.False(sound.Now!.Muted);
  }

  [Fact]
  public void Unmuted_by_the_kassa_only_if_we_muted_it()
  {
    var h = new AgentHarness();
    var sound = new TestSound { Now = new SoundState(true, 40) };
    h.Agent.Sound = sound;
    h.Connect();
    h.Welcome(State(h, muted: false));
    h.Agent.Tick();
    // Гость выключил звук сам — касса тут ни при чём, не включаем
    Assert.True(sound.Now!.Muted);
  }

  [Fact]
  public void Volume_from_the_kassa_and_no_device_is_reported()
  {
    var h = new AgentHarness();
    var sound = new TestSound();
    h.Agent.Sound = sound;
    h.Connect();
    h.Welcome(State(h, muted: false));
    h.Agent.Receive("""{"t":"volume","id":9,"level":25}""");
    Assert.Equal(25, sound.Now!.Volume);
    Assert.True(h.SentOf("ack").Last()["ok"]!.GetValue<bool>());
    Assert.Equal(25, h.SentOf("status").Last()["sound"]!["volume"]!.GetValue<int>());

    sound.Now = null;
    Assert.Null(JsonNode.Parse(h.Agent.StatusMessage())!["sound"]);
    Assert.True(JsonNode.Parse(h.Agent.StatusMessage())!.AsObject().ContainsKey("sound"), "нет устройства — sound: null, касса так и покажет");

    // Без управления звуком (учебный режим) — отказ, и в статусе поля нет
    var training = new AgentHarness();
    training.Connect();
    training.Welcome(AgentHarness.State());
    training.Agent.Receive("""{"t":"volume","id":3,"level":50}""");
    Assert.False(training.SentOf("ack").Last()["ok"]!.GetValue<bool>());
    Assert.False(JsonNode.Parse(training.Agent.StatusMessage())!.AsObject().ContainsKey("sound"));
  }
}
