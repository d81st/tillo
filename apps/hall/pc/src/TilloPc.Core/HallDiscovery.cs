using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;

namespace TilloPc.Core;

/** Касса, ответившая на поиск: адрес для подключения и название клуба */
public sealed record FoundHall(string Address, string Club)
{
  /** Номер запуска кассы: одна касса с несколькими сетями отвечает с каждого адреса под одним номером */
  internal string Id { get; init; } = "";
  /** Постоянный номер кассы — по нему компьютер узнаёт свою кассу на новом адресе */
  public string HallId { get; init; } = "";
  internal IPAddress Host { get; init; } = IPAddress.None;
}

/**
 * Поиск кассы в сети клуба: широковещательный запрос «TILLO-HALL?» на UDP 4791, касса отвечает портом
 * и названием клуба (apps/hall/src/discovery.ts). Адрес берётся из ответа — вводить его на каждом ПК не нужно.
 */
public static class HallDiscovery
{
  public const int Port = 4791;
  private const string Ask = "TILLO-HALL?";

  public static async Task<IReadOnlyList<FoundHall>> FindAsync(TimeSpan timeout, int port = Port, CancellationToken ct = default)
  {
    using var udp = new UdpClient(new IPEndPoint(IPAddress.Any, 0)) { EnableBroadcast = true };
    var ask = Encoding.UTF8.GetBytes(Ask);
    foreach (var target in Targets())
    {
      try { await udp.SendAsync(ask, new IPEndPoint(target, port), ct); }
      catch (SocketException) { /* сеть без широковещания — пробуем остальные адреса */ }
    }
    var found = new List<FoundHall>();
    using var stop = CancellationTokenSource.CreateLinkedTokenSource(ct);
    stop.CancelAfter(timeout);
    try
    {
      while (true)
      {
        var r = await udp.ReceiveAsync(stop.Token);
        if (Parse(r.Buffer, r.RemoteEndPoint.Address) is { } hall && !found.Any(f => f.Address == hall.Address)) found.Add(hall);
      }
    }
    catch (OperationCanceledException) when (!ct.IsCancellationRequested)
    {
      // Время поиска вышло — отдаём, что нашли
    }
    return Distinct(found, LocalNets());
  }

  /**
   * Одна касса — одна строка: ответы с одним номером сводятся в один, и берётся адрес, по которому этот ПК
   * точно достучится — из его же сети; иначе любой не «127.0.0.1»; иначе какой есть.
   */
  internal static IReadOnlyList<FoundHall> Distinct(IEnumerable<FoundHall> found, IReadOnlyList<(byte[] Net, byte[] Mask)> localNets)
  {
    int Rank(FoundHall f)
    {
      if (IPAddress.IsLoopback(f.Host)) return 2;
      var ip = f.Host.GetAddressBytes();
      return ip.Length == 4 && localNets.Any(n => Enumerable.Range(0, 4).All(i => (ip[i] & n.Mask[i]) == n.Net[i])) ? 0 : 1;
    }
    return found
      .GroupBy(f => f.Id.Length > 0 ? f.Id : f.Address)
      .Select(g => g.OrderBy(Rank).First())
      .ToList();
  }

  /** Сети этого ПК: адрес сети и маска */
  private static List<(byte[] Net, byte[] Mask)> LocalNets()
  {
    var nets = new List<(byte[], byte[])>();
    foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
    {
      if (nic.OperationalStatus != OperationalStatus.Up || nic.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
      foreach (var a in nic.GetIPProperties().UnicastAddresses)
      {
        if (a.Address.AddressFamily != AddressFamily.InterNetwork || a.IPv4Mask is null) continue;
        var ip = a.Address.GetAddressBytes();
        var mask = a.IPv4Mask.GetAddressBytes();
        nets.Add((Enumerable.Range(0, 4).Select(i => (byte)(ip[i] & mask[i])).ToArray(), mask));
      }
    }
    return nets;
  }

  internal static FoundHall? Parse(byte[] data, IPAddress from)
  {
    try
    {
      using var doc = JsonDocument.Parse(data);
      var root = doc.RootElement;
      if (root.GetProperty("t").GetString() != "tillo-hall") return null;
      var hallPort = root.GetProperty("port").GetInt32();
      if (hallPort is < 1 or > 65535) return null;
      var club = root.TryGetProperty("club", out var c) ? c.GetString() ?? "" : "";
      var host = from.IsIPv4MappedToIPv6 ? from.MapToIPv4() : from;
      var id = root.TryGetProperty("id", out var i) && i.ValueKind == JsonValueKind.String ? i.GetString() ?? "" : "";
      var hall = root.TryGetProperty("hall", out var h) && h.ValueKind == JsonValueKind.String ? h.GetString() ?? "" : "";
      return new FoundHall($"{host}:{hallPort}", club) { Id = id[..Math.Min(id.Length, 64)], HallId = hall[..Math.Min(hall.Length, 64)], Host = host };
    }
    catch (Exception e) when (e is JsonException or KeyNotFoundException or InvalidOperationException)
    {
      return null;
    }
  }

  /** Куда спрашивать: общий широковещательный адрес, адрес каждой сети этого ПК и сам ПК (учебный режим) */
  private static IEnumerable<IPAddress> Targets()
  {
    yield return IPAddress.Broadcast;
    yield return IPAddress.Loopback;
    foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
    {
      if (nic.OperationalStatus != OperationalStatus.Up || nic.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
      foreach (var a in nic.GetIPProperties().UnicastAddresses)
      {
        if (a.Address.AddressFamily != AddressFamily.InterNetwork || a.IPv4Mask is null) continue;
        var ip = a.Address.GetAddressBytes();
        var mask = a.IPv4Mask.GetAddressBytes();
        var b = new byte[4];
        for (var i = 0; i < 4; i++) b[i] = (byte)(ip[i] | ~mask[i]);
        yield return new IPAddress(b);
      }
    }
  }
}
