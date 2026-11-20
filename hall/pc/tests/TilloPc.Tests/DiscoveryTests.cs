using System.Net;
using System.Text;
using TilloPc.Core;

namespace TilloPc.Tests;

/** Поиск кассы в сети: одна касса с несколькими сетями — одна строка с адресом из сети этого ПК */
public sealed class DiscoveryTests
{
  private static FoundHall Reply(string ip, string id, string club = "Arena") =>
    HallDiscovery.Parse(Encoding.UTF8.GetBytes($$"""{"t":"tillo-hall","v":1,"port":4790,"club":"{{club}}","id":"{{id}}"}"""), IPAddress.Parse(ip))!;

  [Fact]
  public void One_hall_with_several_networks_is_one_line()
  {
    // Касса ответила по loopback, по виртуальному адаптеру и по сети клуба; ПК — в сети клуба 192.168.1.0/24
    var local = new List<(byte[], byte[])> { (new byte[] { 192, 168, 1, 0 }, new byte[] { 255, 255, 255, 0 }) };
    var found = HallDiscovery.Distinct([Reply("127.0.0.1", "a"), Reply("172.19.176.1", "a"), Reply("192.168.1.10", "a")], local);
    Assert.Equal(["192.168.1.10:4790"], found.Select(f => f.Address));
  }

  [Fact]
  public void Two_halls_stay_two_and_loopback_is_the_last_choice()
  {
    var found = HallDiscovery.Distinct([Reply("127.0.0.1", "a"), Reply("10.0.0.5", "a"), Reply("10.0.0.7", "b", "VIP")], []);
    Assert.Equal(["10.0.0.5:4790", "10.0.0.7:4790"], found.Select(f => f.Address));
  }

  [Fact]
  public void Old_hall_without_id_is_kept_by_address()
  {
    var old = HallDiscovery.Parse(Encoding.UTF8.GetBytes("""{"t":"tillo-hall","v":1,"port":4790,"club":"Arena"}"""), IPAddress.Parse("10.0.0.5"))!;
    Assert.Single(HallDiscovery.Distinct([old], []));
  }
}
