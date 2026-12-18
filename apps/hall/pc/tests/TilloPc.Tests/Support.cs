using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/**
 * Часы для проверок: стенные часы (то, что гость может перевести в Windows) и монотонный счётчик
 * двигаются отдельно — так видно, что перевод часов не прибавляет времени.
 */
internal sealed class FakeTime(DateTimeOffset start) : TimeProvider
{
  private DateTimeOffset _wall = start;
  private long _ticks;

  public override DateTimeOffset GetUtcNow() => _wall;
  public override long TimestampFrequency => TimeSpan.TicksPerSecond;
  public override long GetTimestamp() => _ticks;

  /** Прошло время на самом деле */
  public void Advance(TimeSpan by)
  {
    _wall += by;
    _ticks += by.Ticks;
  }

  /** Гость перевёл часы Windows */
  public void SetWall(DateTimeOffset wall) => _wall = wall;
}

/** Программа ПК с подставной связью: что она отправила кассе — в Sent */
internal sealed class AgentHarness
{
  public static readonly long T0 = 1_800_000_000_000;
  public readonly FakeTime Time = new(DateTimeOffset.FromUnixTimeMilliseconds(T0 - 3_600_000));
  public readonly MemorySettingsStore Store;
  public readonly PcAgent Agent;
  public readonly List<JsonNode> Sent = [];
  public readonly List<string> Messages = [];
  public readonly List<string> Power = [];
  public readonly List<TimeWarning> Warnings = [];
  public int TimeUps;
  public bool TimeUpAccount;

  public AgentHarness(string? key = "k-1234567890-1234567890", MemorySettingsStore? store = null)
  {
    Store = store ?? new MemorySettingsStore(new PcSettings { HallAddress = "127.0.0.1:4780", Key = key });
    Agent = new PcAgent(Store, Time, "TEST-PC", "test");
    Agent.MessageReceived += Messages.Add;
    Agent.PowerRequested += Power.Add;
    Agent.WarningRaised += Warnings.Add;
    Agent.TimeUp += account => { TimeUps++; TimeUpAccount = account; };
  }

  public void Connect() => Agent.Connected(json => { lock (Sent) Sent.Add(JsonNode.Parse(json)!); });

  public long ServerNow => T0 + (long)TimeSpan.FromTicks(Time.GetTimestamp()).TotalMilliseconds;

  public static JsonObject State(string pcName = "ПК 7", object? session = null, bool locked = true, bool service = false) =>
    new()
    {
      ["club"] = "Arena",
      ["pcName"] = pcName,
      ["locked"] = locked,
      ["service"] = service,
      ["session"] = session is null ? null : JsonNode.Parse(System.Text.Json.JsonSerializer.Serialize(session)),
    };

  public void Welcome(JsonObject state) =>
    Agent.Receive(new JsonObject { ["t"] = "welcome", ["protocol"] = 1, ["serverTime"] = ServerNow, ["state"] = state }.ToJsonString());

  public void Push(long id, JsonObject state) =>
    Agent.Receive(new JsonObject { ["t"] = "state", ["id"] = id, ["serverTime"] = ServerNow, ["state"] = state }.ToJsonString());

  /** Сессия на minutes минут от «сейчас» по часам кассы */
  public object Session(string id, double minutes, bool account = false, string guest = "Азиз") =>
    new { id, guest, endsAt = ServerNow + (long)(minutes * 60_000), paused = false, remainingMs = (long?)null, account };

  public JsonNode[] SentOf(string t)
  {
    lock (Sent) return Sent.Where(m => m["t"]!.GetValue<string>() == t).ToArray();
  }
}

/** Подставной звук Windows */
internal sealed class TestSound : ISoundControl
{
  public SoundState? Now = new(false, 60);
  public SoundState? Read() => Now;
  public void SetMute(bool muted) => Now = Now! with { Muted = muted };
  public void SetVolume(int level) => Now = new SoundState(false, level);
}
