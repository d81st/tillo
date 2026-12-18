using System.Net.Sockets;
using System.Security.Cryptography;
using System.Net.WebSockets;
using System.Text;
using System.Threading.Channels;

namespace TilloPc.Core;

/**
 * Связь с кассой: держит WebSocket, после обрыва подключается снова (через 1, 2, 5, 10 секунд),
 * раз в несколько секунд сообщает кассе, что на экране. Сама ничего не решает — всё передаёт PcAgent.
 */
public sealed class HallConnection : IAsyncDisposable
{
  private static readonly TimeSpan[] Backoff = [TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(2), TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(10)];

  private readonly PcAgent _agent;
  private readonly CancellationTokenSource _stop = new();
  private readonly SemaphoreSlim _wake = new(0);
  private Task? _loop;

  public HallConnection(PcAgent agent)
  {
    _agent = agent;
    // Ввели код или забыли кассу — не ждать конца паузы между попытками
    agent.Changed += () => Wake();
  }

  /** Как часто сообщать кассе, что на экране */
  public TimeSpan StatusEvery { get; init; } = TimeSpan.FromSeconds(3);
  /** Порт поиска кассы в сети (в проверках — свой) */
  public int DiscoveryPort { get; init; } = HallDiscovery.Port;
  /** После скольких неудачных подключений подряд искать кассу на новом адресе и как часто */
  public int SearchAfterFailures { get; init; } = 3;
  public TimeSpan SearchEvery { get; init; } = TimeSpan.FromSeconds(30);
  /** Что пошло не так — для журнала программы */
  public event Action<string>? Log;

  public void Start() => _loop ??= Task.Run(() => RunAsync(_stop.Token));

  /** Попробовать подключиться сейчас, не дожидаясь паузы */
  public void Wake()
  {
    if (_wake.CurrentCount == 0) _wake.Release();
  }

  public async ValueTask DisposeAsync()
  {
    await _stop.CancelAsync();
    if (_loop is not null)
    {
      try { await _loop; } catch (OperationCanceledException) { }
    }
    _stop.Dispose();
  }

  /**
   * Касса не отвечает по старому адресу (роутер выдал ей другой) — ищем в сети кассу с тем же постоянным номером
   * и переходим на её новый адрес. Чужую кассу (другой зал в той же сети) не трогаем: номер не совпадёт.
   */
  private async Task<bool> SearchHallAsync(CancellationToken ct)
  {
    if (!_agent.CanSearchHall) return false;
    var wanted = _agent.Settings.HallId;
    var current = _agent.Settings.HallAddress;
    IReadOnlyList<FoundHall> found;
    try { found = await HallDiscovery.FindAsync(TimeSpan.FromSeconds(2), DiscoveryPort, ct); }
    catch (SocketException) { return false; }
    var mine = found.FirstOrDefault(f => f.HallId == wanted);
    if (mine is null || string.Equals(mine.Address, current, StringComparison.OrdinalIgnoreCase)) return false;
    Log?.Invoke($"Касса нашлась на новом адресе: {mine.Address} (был {current})");
    _agent.MoveHall(mine.Address);
    return true;
  }

  private async Task RunAsync(CancellationToken ct)
  {
    var attempt = 0;
    var failures = 0;
    var lastSearch = DateTime.MinValue;
    while (!ct.IsCancellationRequested)
    {
      if (!_agent.WantsConnection)
      {
        await _wake.WaitAsync(ct);
        continue;
      }
      var welcomed = false;
      int? closeCode = null;
      try
      {
        (welcomed, closeCode) = await SessionAsync(ct);
      }
      catch (OperationCanceledException) when (ct.IsCancellationRequested)
      {
        return;
      }
      catch (Exception e) when (e is WebSocketException or IOException or InvalidOperationException or HttpRequestException)
      {
        Log?.Invoke($"Нет связи с кассой: {e.Message}{(e.InnerException is { } inner ? $" ({inner.Message}{(inner.InnerException is { } deep ? $" / {deep.GetType().Name}: {deep.Message}" : "")})" : "")}");
      }
      finally
      {
        _agent.Disconnected(closeCode);
      }
      attempt = welcomed ? 0 : Math.Min(attempt + 1, Backoff.Length - 1);
      failures = welcomed ? 0 : failures + 1;
      if (failures >= SearchAfterFailures && DateTime.UtcNow - lastSearch >= SearchEvery)
      {
        lastSearch = DateTime.UtcNow;
        if (await SearchHallAsync(ct))
        {
          attempt = 0;
          failures = 0;
          continue;
        }
      }
      // Тот же компьютер уже подключён (вторая копия программы) — не перебивать его каждую секунду
      var pause = closeCode == CloseCodes.Replaced ? TimeSpan.FromSeconds(30) : Backoff[attempt];
      await _wake.WaitAsync(pause, ct);
    }
  }

  /** Одно соединение: от подключения до обрыва. Возвращает, дошло ли до welcome, и код закрытия */
  private async Task<(bool welcomed, int? closeCode)> SessionAsync(CancellationToken ct)
  {
    var uri = _agent.HallUri ?? throw new InvalidOperationException("Нет адреса кассы");
    // Через какой адаптер пойдёт связь: по Wi-Fi касса может не принять (Настройки → «Сеть зала»)
    var greeting = _agent.Greeting(NetProbe.For(uri)) ?? throw new InvalidOperationException("Нет ни ключа, ни кода");
    using var ws = new ClientWebSocket();
    ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(10);
    // Касса — в локальной сети клуба: системный прокси (если он настроен) к ней отношения не имеет
    ws.Options.Proxy = null;
    // Связь шифрованная; касса — со своим сертификатом, поэтому доверяем не центру сертификации, а отпечатку,
    // запомненному при подключении кодом (PcAgent.AcceptCertificate). Ключ компьютера уходит только после этой проверки
    ws.Options.RemoteCertificateValidationCallback = (_, cert, _, _) =>
      cert is not null && _agent.AcceptCertificate(Convert.ToHexString(SHA256.HashData(cert.GetRawCertData())));
    using var connectCt = CancellationTokenSource.CreateLinkedTokenSource(ct);
    connectCt.CancelAfter(TimeSpan.FromSeconds(5));
    await ws.ConnectAsync(uri, connectCt.Token);

    // Отправлять можно только по одному сообщению за раз — всё исходящее идёт через очередь
    var outbox = Channel.CreateUnbounded<string>(new UnboundedChannelOptions { SingleReader = true });
    using var sessionCt = CancellationTokenSource.CreateLinkedTokenSource(ct);
    var sender = Task.Run(async () =>
    {
      await foreach (var text in outbox.Reader.ReadAllAsync(sessionCt.Token))
      {
        await ws.SendAsync(Encoding.UTF8.GetBytes(text), WebSocketMessageType.Text, true, sessionCt.Token);
      }
    }, sessionCt.Token);
    var welcomed = false;
    _agent.Connected(text => outbox.Writer.TryWrite(text));
    outbox.Writer.TryWrite(greeting);
    var status = Task.Run(async () =>
    {
      using var timer = new PeriodicTimer(StatusEvery);
      while (await timer.WaitForNextTickAsync(sessionCt.Token))
      {
        if (_agent.Online) outbox.Writer.TryWrite(_agent.StatusMessage());
      }
    }, sessionCt.Token);

    try
    {
      var buffer = new byte[16 * 1024];
      using var message = new MemoryStream();
      while (ws.State == WebSocketState.Open)
      {
        var r = await ws.ReceiveAsync(buffer, ct);
        if (r.MessageType == WebSocketMessageType.Close) break;
        message.Write(buffer, 0, r.Count);
        if (!r.EndOfMessage) continue;
        var text = Encoding.UTF8.GetString(message.GetBuffer(), 0, (int)message.Length);
        message.SetLength(0);
        _agent.Receive(text);
        if (_agent.Online) welcomed = true;
        // Код не подошёл или ключ отозван — подключаться больше не с чем, ждём новый код
        if (!_agent.WantsConnection)
        {
          await ws.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "no key", ct);
          break;
        }
      }
      return (welcomed, ws.CloseStatus is { } c ? (int)c : null);
    }
    catch (WebSocketException) when (welcomed)
    {
      // Обрыв посреди работы («выдернули кабель», касса перезапустилась) — просто подключимся снова
      Log?.Invoke("Связь с кассой оборвалась");
      return (true, ws.CloseStatus is { } c ? (int)c : null);
    }
    finally
    {
      outbox.Writer.TryComplete();
      await sessionCt.CancelAsync();
      try { await Task.WhenAll(sender, status); } catch (Exception e) when (e is OperationCanceledException or WebSocketException or ObjectDisposedException) { }
    }
  }
}
