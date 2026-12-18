using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;

namespace TilloPc.Core;

/** Через что компьютер связан с кассой */
public enum NetKind
{
  /** Не удалось узнать — касса принимает как старую версию программы */
  Unknown,
  Cable,
  Wifi,
  /** Другое: та же машина (проверки), VPN, мобильный модем */
  Other,
}

/**
 * Каким адаптером идёт связь с кассой: кабель или Wi-Fi. Компьютеры — по кабелю: по Wi-Fi касса их
 * не принимает, пока администратор не разрешит. Если у ПК есть и кабель, и Wi-Fi, считается тот адаптер,
 * через который Windows на самом деле ведёт связь с кассой (а не любой, который есть в системе).
 */
public static class NetProbe
{
  /** Как это слово уходит кассе в pair / hello; Unknown — не присылаем (касса примет как старую версию) */
  public static string? Wire(NetKind kind) => kind switch
  {
    NetKind.Cable => "cable",
    NetKind.Wifi => "wifi",
    NetKind.Other => "other",
    _ => null,
  };

  public static NetKind For(Uri hall)
  {
    try
    {
      var target = hall.HostNameType is UriHostNameType.IPv4 or UriHostNameType.IPv6
        ? IPAddress.Parse(hall.Host)
        : Dns.GetHostAddresses(hall.DnsSafeHost).OrderBy(a => a.AddressFamily == AddressFamily.InterNetwork ? 0 : 1).FirstOrDefault();
      if (target is null) return NetKind.Unknown;
      if (IPAddress.IsLoopback(target)) return NetKind.Other;
      // UDP-«подключение» ничего не отправляет: система только выбирает маршрут — по нему и адрес этого ПК
      using var s = new Socket(target.AddressFamily, SocketType.Dgram, ProtocolType.Udp);
      s.Connect(target, hall.Port > 0 ? hall.Port : 4780);
      var local = ((IPEndPoint)s.LocalEndPoint!).Address;
      return KindOf(local, NetworkInterface.GetAllNetworkInterfaces().Select(n => (n.NetworkInterfaceType, n.GetIPProperties().UnicastAddresses.Select(u => u.Address))));
    }
    catch (Exception e) when (e is SocketException or NetworkInformationException or ArgumentException or FormatException)
    {
      return NetKind.Unknown;
    }
  }

  /** Адаптер, у которого этот адрес, — и что он такое */
  internal static NetKind KindOf(IPAddress local, IEnumerable<(NetworkInterfaceType Type, IEnumerable<IPAddress> Addresses)> adapters)
  {
    foreach (var (type, addresses) in adapters)
    {
      if (!addresses.Any(a => a.Equals(local))) continue;
      return type switch
      {
        NetworkInterfaceType.Wireless80211 => NetKind.Wifi,
        NetworkInterfaceType.Ethernet or NetworkInterfaceType.GigabitEthernet or NetworkInterfaceType.FastEthernetT
          or NetworkInterfaceType.FastEthernetFx or NetworkInterfaceType.Ethernet3Megabit => NetKind.Cable,
        _ => NetKind.Other,
      };
    }
    return NetKind.Unknown;
  }
}
