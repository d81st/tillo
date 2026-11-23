using System.Net;
using System.Net.NetworkInformation;
using System.Text.Json.Nodes;
using TilloPc.Core;

namespace TilloPc.Tests;

/** Кабель или Wi-Fi: программа говорит кассе, через что связь, и объясняет на экране, если по Wi-Fi не приняли */
public sealed class NetTests
{
  private static readonly IPAddress Cable = IPAddress.Parse("192.168.1.21");
  private static readonly IPAddress Wifi = IPAddress.Parse("192.168.1.55");

  private static IEnumerable<(NetworkInterfaceType, IEnumerable<IPAddress>)> Adapters() =>
  [
    (NetworkInterfaceType.Loopback, [IPAddress.Loopback]),
    (NetworkInterfaceType.Ethernet, [Cable]),
    (NetworkInterfaceType.Wireless80211, [Wifi]),
  ];

  [Fact]
  public void The_adapter_carrying_the_link_decides_not_any_adapter_present()
  {
    // У ПК есть и кабель, и Wi-Fi: важен адрес, через который система ведёт связь с кассой
    Assert.Equal(NetKind.Cable, NetProbe.KindOf(Cable, Adapters()));
    Assert.Equal(NetKind.Wifi, NetProbe.KindOf(Wifi, Adapters()));
    Assert.Equal(NetKind.Other, NetProbe.KindOf(IPAddress.Loopback, Adapters()));
    Assert.Equal(NetKind.Unknown, NetProbe.KindOf(IPAddress.Parse("10.0.0.9"), Adapters()));
    // Касса на этом же компьютере (проверки, живой зал) — «другое», не Wi-Fi
    Assert.Equal(NetKind.Other, NetProbe.For(new Uri("ws://127.0.0.1:4780/agent")));
    Assert.Equal("wifi", NetProbe.Wire(NetKind.Wifi));
    Assert.Null(NetProbe.Wire(NetKind.Unknown));
  }

  [Fact]
  public void Greeting_tells_the_hall_how_the_pc_is_connected()
  {
    var h = new AgentHarness();
    Assert.Equal("cable", JsonNode.Parse(h.Agent.Greeting(NetKind.Cable)!)!["net"]!.GetValue<string>());
    // Не удалось узнать — поля нет, касса примет как старую версию
    Assert.Null(JsonNode.Parse(h.Agent.Greeting()!)!["net"]);
    var fresh = new AgentHarness(key: null);
    fresh.Agent.BeginPairing("192.168.1.10", "123456");
    Assert.Equal("wifi", JsonNode.Parse(fresh.Agent.Greeting(NetKind.Wifi)!)!["net"]!.GetValue<string>());
  }

  [Fact]
  public void Refused_over_wifi_the_screen_asks_for_a_cable_and_the_key_stays()
  {
    var h = new AgentHarness();
    h.Connect();
    h.Agent.Receive("""{"t":"error","code":"WIFI_OFF","message":"Компьютер подключён по Wi-Fi — подключите сетевой кабель"}""");
    h.Agent.Disconnected(CloseCodes.Rejected);
    var v = h.Agent.View;
    Assert.True(v.WifiRefused);
    Assert.Equal(ScreenMode.Free, v.Mode);
    Assert.True(h.Agent.WantsConnection, "ключ не потерян — программа пробует снова, вдруг вставят кабель");
    Assert.False(string.IsNullOrEmpty(h.Store.Current.Key));

    // Кабель вставили — касса приняла, пометка ушла
    h.Connect();
    h.Welcome(AgentHarness.State());
    Assert.False(h.Agent.View.WifiRefused);
  }

  [Fact]
  public void Pairing_over_wifi_explains_on_the_pairing_form()
  {
    var h = new AgentHarness(key: null);
    h.Agent.BeginPairing("192.168.1.10", "123456");
    h.Connect();
    h.Agent.Receive("""{"t":"error","code":"WIFI_OFF","message":"Компьютер подключён по Wi-Fi — подключите сетевой кабель"}""");
    Assert.Equal(ScreenMode.NotPaired, h.Agent.View.Mode);
    Assert.Contains("подключите сетевой кабель", h.Agent.View.Notice);
    Assert.False(h.Agent.WantsConnection, "код кассы не потрачен: подключат кабель — введут его снова");
  }
}
