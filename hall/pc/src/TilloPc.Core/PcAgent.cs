using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace TilloPc.Core;

/**
 * Программа игрового компьютера без окна и без сети: принимает сообщения кассы, держит желаемое состояние,
 * отвечает подтверждениями, считает остаток времени и предупреждения. Связь (HallConnection) и окно (TilloPc.App)
 * только передают ей сообщения и показывают ScreenView — поэтому всё поведение проверяется тестами.
 */
public sealed class PcAgent
{
  private readonly object _gate = new();
  private readonly ISettingsStore _store;
  private readonly TimeProvider _time;
  private readonly ConcurrentDictionary<long, TaskCompletionSource<RequestResult>> _pending = new();
  private PcSettings _settings;
  private PcState? _state;
  private Action<string>? _send;
  private string? _pairCode;
  private string? _notice;
  private long _seq;
  /** Какие предупреждения уже показаны — для текущего конца времени */
  private (string? session, long? endsAt, TimeWarning shown) _warned;
  private bool _timeUpRaised;

  public PcAgent(ISettingsStore store, TimeProvider? time = null, string machine = "", string version = "")
  {
    _store = store;
    _time = time ?? TimeProvider.System;
    _settings = store.Load();
    Clock = new HallClock(_time);
    Machine = machine;
    Version = version;
  }

  public HallClock Clock { get; }
  public string Machine { get; }
  public string Version { get; }
  /** Сколько ждать ответа кассы на вход и пополнение */
  public TimeSpan RequestTimeout { get; set; } = TimeSpan.FromSeconds(10);

  /** Сообщение администратора на экран */
  public event Action<string>? MessageReceived;
  /** Касса просит перезагрузить или выключить компьютер: «reboot» или «shutdown» */
  public event Action<string>? PowerRequested;
  /** Пора предупредить: осталось 5 минут или 1 минута */
  public event Action<TimeWarning>? WarningRaised;
  /** Купленное время вышло — экран закрыт */
  public event Action? TimeUp;
  /** Изменилось состояние или связь — окну стоит перерисоваться */
  public event Action? Changed;

  public PcSettings Settings
  {
    get { lock (_gate) return _settings; }
  }

  public bool Paired => !string.IsNullOrEmpty(Settings.Key);
  public bool Online { get; private set; }

  /** Адрес подключения к кассе; null — адреса нет */
  public Uri? HallUri => PcSettings.AgentUri(Settings.HallAddress);

  /** Есть с чем подключаться: адрес и ключ или введённый код */
  public bool WantsConnection
  {
    get
    {
      lock (_gate) return HallUri is not null && (!string.IsNullOrEmpty(_settings.Key) || _pairCode is not null);
    }
  }

  /** Что на экране сейчас */
  public ScreenView View
  {
    get
    {
      lock (_gate)
      {
        var v = ScreenView.From(_state, Clock.Now, Online, !string.IsNullOrEmpty(_settings.Key), _notice);
        // До первой связи с кассой показываем имя из настроек
        return v.PcName.Length == 0 ? v with { PcName = _settings.PcName } : v;
      }
    }
  }

  /* ============================== Подключение кодом ============================== */

  /** Администратор ввёл на компьютере адрес кассы и код из неё */
  public void BeginPairing(string hallAddress, string code)
  {
    lock (_gate)
    {
      _settings = _settings with { HallAddress = hallAddress.Trim() };
      _store.Save(_settings);
      _pairCode = code.Trim();
      _notice = null;
    }
    Changed?.Invoke();
  }

  /** Может ли компьютер искать свою кассу на новом адресе: подключён ключом и знает номер кассы */
  public bool CanSearchHall
  {
    get
    {
      lock (_gate) return !string.IsNullOrEmpty(_settings.Key) && _pairCode is null && _settings.HallId.Length > 0;
    }
  }

  /** Касса нашлась на новом адресе (тот же номер) — подключаться туда; ключ остаётся прежним */
  public void MoveHall(string address)
  {
    lock (_gate)
    {
      _settings = _settings with { HallAddress = address.Trim() };
      _store.Save(_settings);
    }
    Changed?.Invoke();
  }

  /** Забыть кассу: компьютер снова попросит код */
  public void Forget(string? notice = null)
  {
    lock (_gate)
    {
      _settings = _settings with { Key = null };
      _store.Save(_settings);
      _state = null;
      _pairCode = null;
      _notice = notice;
    }
    Changed?.Invoke();
  }

  /* ============================== Для связи ============================== */

  /** Первое сообщение после подключения: код (pair) или ключ (hello) */
  public string? Greeting()
  {
    lock (_gate)
    {
      if (_pairCode is not null) return Wire.Pair(_pairCode, Machine, Version);
      if (!string.IsNullOrEmpty(_settings.Key)) return Wire.Hello(_settings.Key, Machine, Version);
      return null;
    }
  }

  /** Соединение открыто; send — как отправить сообщение кассе */
  public void Connected(Action<string> send)
  {
    lock (_gate) _send = send;
  }

  /** Соединение закрыто. code — код закрытия от кассы, если был */
  public void Disconnected(int? code)
  {
    var wasOnline = Online;
    lock (_gate)
    {
      _send = null;
      Online = false;
    }
    foreach (var (id, tcs) in _pending)
    {
      if (_pending.TryRemove(id, out _)) tcs.TrySetResult(RequestResult.Fail("OFFLINE", "Нет связи с кассой — подойдите к администратору"));
    }
    // Ключ отозван или компьютер убрали из зала — дальше только новым кодом
    if (code == CloseCodes.Revoked) Forget("Компьютер отключён от кассы — подключите его заново кодом");
    else if (wasOnline) Changed?.Invoke();
  }

  /** Сообщение от кассы */
  public void Receive(string json)
  {
    JsonNode? m;
    try
    {
      m = JsonNode.Parse(json);
    }
    catch (JsonException)
    {
      return;
    }
    var t = m?["t"]?.GetValue<string>();
    switch (t)
    {
      case "paired":
        lock (_gate)
        {
          _settings = _settings with { Key = m!["key"]!.GetValue<string>(), PcName = m["pcName"]?.GetValue<string>() ?? "" };
          _store.Save(_settings);
          _pairCode = null;
          _notice = null;
        }
        break;

      case "welcome":
        // Постоянный номер кассы — запоминаем: по нему найдём её, если сменится адрес
        if (m!["hallId"]?.GetValue<string>() is { Length: > 0 and <= 64 } hallId && hallId != _settings.HallId)
        {
          lock (_gate)
          {
            _settings = _settings with { HallId = hallId };
            _store.Save(_settings);
          }
        }
        Clock.Sync(m!["serverTime"]!.GetValue<long>());
        Apply(Wire.Read<PcState>(m["state"]));
        lock (_gate) Online = true;
        SendStatus();
        Changed?.Invoke();
        break;

      case "state":
      {
        var id = m!["id"]!.GetValue<long>();
        Clock.Sync(m["serverTime"]!.GetValue<long>());
        Apply(Wire.Read<PcState>(m["state"]));
        Send(Wire.Ack(id));
        SendStatus();
        Changed?.Invoke();
        break;
      }

      case "message":
        Send(Wire.Ack(m!["id"]!.GetValue<long>()));
        MessageReceived?.Invoke(m["text"]?.GetValue<string>() ?? "");
        break;

      case "power":
        // Подтверждаем до выполнения: после перезагрузки ответить будет некому
        Send(Wire.Ack(m!["id"]!.GetValue<long>()));
        PowerRequested?.Invoke(m["action"]?.GetValue<string>() ?? "");
        break;

      case "result":
      {
        var id = m!["id"]!.GetValue<long>();
        if (_pending.TryRemove(id, out var tcs)) tcs.TrySetResult(Wire.Read<RequestResult>(m) ?? RequestResult.Fail("INTERNAL", "Непонятный ответ кассы"));
        break;
      }

      case "error":
      {
        var code = m!["code"]?.GetValue<string>() ?? "";
        var message = m["message"]?.GetValue<string>() ?? "";
        if (code == "BAD_CODE")
        {
          lock (_gate)
          {
            _pairCode = null;
            _notice = message;
          }
          Changed?.Invoke();
        }
        else if (code == "BAD_KEY") Forget(message);
        // Касса не поняла запрос — ждущие ответа узнают это сразу, а не по таймауту
        foreach (var (rid, tcs) in _pending)
        {
          if (_pending.TryRemove(rid, out _)) tcs.TrySetResult(RequestResult.Fail(code, message));
        }
        break;
      }
    }
  }

  /** Что на компьютере на самом деле — касса сверяет с желаемым */
  public string StatusMessage()
  {
    var v = View;
    return Wire.Status(v.Locked, v.Mode == ScreenMode.Session ? v.SessionId : null);
  }

  public void SendStatus() => Send(StatusMessage());

  /**
   * Раз в секунду: предупреждения и окончание времени. Компьютер закрывается сам, не дожидаясь кассы,
   * и сразу сообщает ей, что экран закрыт.
   */
  public void Tick()
  {
    var v = View;
    TimeWarning raise = TimeWarning.None;
    var timeUp = false;
    lock (_gate)
    {
      var endsAt = _state?.Session?.EndsAt;
      if (_warned.session != v.SessionId || _warned.endsAt != endsAt)
      {
        // Новая сессия или продление: предупреждения заново, но без уже прошедших порогов
        _warned = (v.SessionId, endsAt, v.Warning);
        _timeUpRaised = false;
      }
      else if (v.Warning > _warned.shown)
      {
        _warned.shown = v.Warning;
        raise = v.Warning;
      }
      if (v.Mode == ScreenMode.TimeUp && !_timeUpRaised)
      {
        _timeUpRaised = true;
        timeUp = true;
      }
    }
    if (raise != TimeWarning.None) WarningRaised?.Invoke(raise);
    if (timeUp)
    {
      SendStatus();
      TimeUp?.Invoke();
      Changed?.Invoke();
    }
  }

  /* ============================== Гость ============================== */

  /** Гость садится сам: логин и ПИН своего аккаунта */
  public Task<RequestResult> Login(string login, string pin) => Ask(id => Wire.Login(id, login.Trim(), pin));

  /** Гость с аккаунтом заканчивает сам */
  public Task<RequestResult> Logout() => Ask(Wire.Logout);

  /** Гость пополняет баланс с экрана: в ответ — ссылка на оплату для QR */
  public Task<RequestResult> Topup(string login, string pin, long amount) => Ask(id => Wire.Topup(id, login.Trim(), pin, amount));

  private async Task<RequestResult> Ask(Func<long, string> build)
  {
    Action<string>? send;
    lock (_gate) send = Online ? _send : null;
    if (send is null) return RequestResult.Fail("OFFLINE", "Нет связи с кассой — подойдите к администратору");
    var id = Interlocked.Increment(ref _seq);
    var tcs = new TaskCompletionSource<RequestResult>(TaskCreationOptions.RunContinuationsAsynchronously);
    _pending[id] = tcs;
    send(build(id));
    var done = await Task.WhenAny(tcs.Task, Task.Delay(RequestTimeout, _time));
    if (done == tcs.Task) return await tcs.Task;
    _pending.TryRemove(id, out _);
    return RequestResult.Fail("TIMEOUT", "Касса не ответила — попробуйте ещё раз");
  }

  /* ============================== Внутреннее ============================== */

  private void Apply(PcState? state)
  {
    if (state is null) return;
    lock (_gate)
    {
      _state = state;
      if (state.PcName.Length > 0 && state.PcName != _settings.PcName)
      {
        _settings = _settings with { PcName = state.PcName };
        _store.Save(_settings);
      }
    }
  }

  private void Send(string json)
  {
    Action<string>? send;
    lock (_gate) send = _send;
    send?.Invoke(json);
  }
}
