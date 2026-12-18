using System.Security.Cryptography;
using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/** ПИН выхода из программы: проверка на самом ПК (и без связи), после 5 неверных — минута ожидания */
public sealed class ExitPinTests
{
  private static JsonObject Pin(string pin)
  {
    var salt = RandomNumberGenerator.GetBytes(16);
    var hash = Rfc2898DeriveBytes.Pbkdf2(pin, salt, 20_000, HashAlgorithmName.SHA256, 32);
    return new JsonObject { ["salt"] = Convert.ToBase64String(salt), ["hash"] = Convert.ToBase64String(hash), ["iter"] = 20_000 };
  }

  [Fact]
  public void Pin_from_the_hall_is_checked_offline_and_guessing_is_slowed_down()
  {
    var h = new AgentHarness();
    h.Connect();
    Assert.False(h.Agent.HasExitPin);
    var state = AgentHarness.State();
    state["exitPin"] = Pin("246810");
    h.Agent.Receive(new JsonObject { ["t"] = "welcome", ["protocol"] = 1, ["serverTime"] = h.ServerNow, ["state"] = state }.ToJsonString());
    Assert.True(h.Agent.HasExitPin);
    Assert.NotNull(h.Store.Current.ExitPin);
    // Связь пропала — ПИН всё равно проверяется
    h.Agent.Disconnected(null);
    Assert.False(h.Agent.TryExit("000000").Ok);
    Assert.True(h.Agent.TryExit("246810").Ok);
    // Подбор: 5 неверных — минута ожидания, даже верный ПИН не проходит
    for (var i = 0; i < 5; i++) Assert.Equal("BAD_PIN", h.Agent.TryExit("11111" + i).Code);
    Assert.Equal("LOCKED", h.Agent.TryExit("246810").Code);
    h.Time.Advance(TimeSpan.FromSeconds(61));
    Assert.True(h.Agent.TryExit("246810").Ok);
  }

  [Fact]
  public void Removed_pin_is_forgotten()
  {
    var h = new AgentHarness();
    h.Connect();
    var state = AgentHarness.State();
    state["exitPin"] = Pin("246810");
    h.Agent.Receive(new JsonObject { ["t"] = "welcome", ["protocol"] = 1, ["serverTime"] = h.ServerNow, ["state"] = state }.ToJsonString());
    var plain = AgentHarness.State();
    plain["exitPin"] = null;
    h.Agent.Receive(new JsonObject { ["t"] = "state", ["id"] = 1, ["serverTime"] = h.ServerNow, ["state"] = plain }.ToJsonString());
    Assert.False(h.Agent.HasExitPin);
    Assert.Null(h.Store.Current.ExitPin);
  }
}
