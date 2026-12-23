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
  /** Касса не приняла: связь по Wi-Fi, а Wi-Fi компьютерам в кассе выключен. Программа пробует снова — вдруг вставят кабель */
  private bool _wifiRefused;
  private long _seq;
  /** Какие предупреждения уже показаны — для текущего конца времени */
  private (string? session, long? endsAt, TimeWarning shown) _warned;
  private bool _timeUpRaised;
  /** Гость прошлой сессии — с аккаунтом: «время вышло» ему подсказывает пополнить баланс */
  private bool _lastAccount;
  /** Сессия пропала не раньше чем за 2 секунды до конца — закрыта по времени (часы кассы и ПК чуть расходятся) */
  private const long EndedByTimeSlackMs = 2_000;

  public PcAgent(ISettingsStore store, TimeProvider? time = null, string machine = "", string version = "")
  {
    _store = store;
    _time = time ?? TimeProvider.System;
    _settings = store.Load();
    Clock = new HallClock(_time);
    _startedTs = _time.GetTimestamp();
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
  /** Купленное время вышло — экран закрыт (true — у гостя аккаунт: подсказать пополнить баланс) */
  public event Action<bool>? TimeUp;
  /** Касса просит снимок экрана (включено в кассе). Ответ — SendShot или SendShotFailed с тем же номером */
  public event Action<long>? ShotRequested;

  public void SendShot(long id, string mime, string base64, int width, int height) => Send(Wire.Shot(id, mime, base64, width, height));

  public void SendShotFailed(long id, string error) => Send(Wire.ShotFailed(id, error));

  /** Гость ушёл — пора убрать за ним (браузеры, загрузки…). По окончании — CleanupDone */
  public event Action<CleanupRequest>? CleanupDue;
  /** Изменилось состояние или связь — окну стоит перерисоваться */
  public event Action? Changed;

  public PcSettings Settings
  {
    get { lock (_gate) return _settings; }
  }

  public bool Paired => !string.IsNullOrEmpty(Settings.Key);
  public bool Online { get; private set; }

  /** Отпечаток сертификата, который касса предъявила в текущем соединении (запоминаем после кода или первого входа) */
  private string? _seenPin;
  /** Касса предъявила не тот сертификат, что запомнен */
  private bool _pinMismatch;

  /**
   * Касса предъявила сертификат с таким отпечатком — доверять ли ей. Подключение кодом: берём любой (код вводит человек
   * у кассы) и запоминаем после ответа «paired». Запомненный отпечаток — только он. Ключ есть, а отпечатка нет
   * (программа обновилась со старой версии) — запоминаем первый предъявленный.
   */
  public bool AcceptCertificate(string pin)
  {
    lock (_gate)
    {
      _seenPin = pin;
      if (_pairCode is not null || string.IsNullOrEmpty(_settings.HallPin))
      {
        _pinMismatch = false;
        return true;
      }
      var same = string.Equals(_settings.HallPin, pin, StringComparison.OrdinalIgnoreCase);
      if (!same && !_pinMismatch)
      {
        _pinMismatch = true;
        _notice = "Сертификат кассы не совпал с тем, что запомнен при подключении. Если кассу переустанавливали или это не ваша касса — подключите компьютер заново кодом";
      }
      else if (same && _pinMismatch)
      {
        _pinMismatch = false;
        _notice = null;
      }
      if (!same) Task.Run(() => Changed?.Invoke());
      return same;
    }
  }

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
        var v = ScreenView.From(_state, Clock.Now, Online, !string.IsNullOrEmpty(_settings.Key), _notice) with { WifiRefused = _wifiRefused && !Online };
        // До первой связи с кассой показываем имя, клуб и его вид из настроек; отключённый компьютер ничей — вид обычный
        if (_state is null && v.Mode != ScreenMode.NotPaired) v = v with { Club = _settings.Club, Brand = _settings.Brand };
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

  /* ============================== Выход из программы ============================== */

  private int _exitFails;
  private DateTimeOffset _exitLockedUntil;

  /** В кассе задан ПИН выхода — без него из программы не выйти */
  public bool HasExitPin
  {
    get
    {
      lock (_gate) return _settings.ExitPin is { Hash.Length: > 0, Salt.Length: > 0 };
    }
  }

  /**
   * Проверить ПИН выхода. Проверка на самом ПК — работает и без связи с кассой. После 5 неверных подряд —
   * минута ожидания: подбирать ПИН с клавиатуры бессмысленно.
   */
  public RequestResult TryExit(string pin)
  {
    ExitPinState? p;
    lock (_gate)
    {
      p = _settings.ExitPin;
      var now = _time.GetUtcNow();
      if (now < _exitLockedUntil) return new RequestResult { Ok = false, Code = "LOCKED", Message = "Слишком много неверных ПИНов — подождите минуту" };
    }
    if (p is null) return new RequestResult { Ok = true };
    bool ok;
    try
    {
      var salt = Convert.FromBase64String(p.Salt);
      var want = Convert.FromBase64String(p.Hash);
      var iter = Math.Clamp(p.Iter, 10_000, 2_000_000);
      var got = System.Security.Cryptography.Rfc2898DeriveBytes.Pbkdf2(pin.Trim(), salt, iter, System.Security.Cryptography.HashAlgorithmName.SHA256, want.Length);
      ok = want.Length > 0 && System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(got, want);
    }
    catch (FormatException)
    {
      ok = false;
    }
    lock (_gate)
    {
      if (ok)
      {
        _exitFails = 0;
        return new RequestResult { Ok = true };
      }
      if (++_exitFails >= 5)
      {
        _exitFails = 0;
        _exitLockedUntil = _time.GetUtcNow().AddMinutes(1);
      }
    }
    return new RequestResult { Ok = false, Code = "BAD_PIN", Message = "Неверный ПИН" };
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

  /** Первое сообщение после подключения: код (pair) или ключ (hello) и через что связь (кабель, Wi-Fi) */
  public string? Greeting(NetKind net = NetKind.Unknown)
  {
    lock (_gate)
    {
      if (_pairCode is not null) return Wire.Pair(_pairCode, Machine, Version, NetProbe.Wire(net));
      if (!string.IsNullOrEmpty(_settings.Key)) return Wire.Hello(_settings.Key, Machine, Version, NetProbe.Wire(net));
      return null;
    }
  }

  /** Соединение открыто; send — как отправить сообщение кассе */
  public void Connected(Action<string> send)
  {
    lock (_gate)
    {
      _send = send;
      // Новое соединение — касса снова должна узнать, что установлено
      _gamesReport = null;
    }
  }

  /** Соединение закрыто. code — код закрытия от кассы, если был */
  public void Disconnected(int? code)
  {
    var wasOnline = Online;
    lock (_gate)
    {
      _send = null;
      Online = false;
      _hardwareTold = null;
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
          _settings = _settings with { Key = m!["key"]!.GetValue<string>(), PcName = m["pcName"]?.GetValue<string>() ?? "", HallPin = _seenPin ?? _settings.HallPin };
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
        // Обновились со старой версии (ключ есть, отпечатка нет): запоминаем сертификат первой же кассы, принявшей ключ
        if (string.IsNullOrEmpty(_settings.HallPin) && _seenPin is not null)
        {
          lock (_gate)
          {
            _settings = _settings with { HallPin = _seenPin };
            _store.Save(_settings);
          }
        }
        Clock.Sync(m!["serverTime"]!.GetValue<long>());
        Apply(Wire.Read<PcState>(m["state"]));
        List<string> queued;
        lock (_gate)
        {
          Online = true;
          _wifiRefused = false;
          queued = [.. _launches];
          _launches.Clear();
        }
        SendStatus();
        // Запуски игр, пока не было связи
        foreach (var q in queued) Send(q);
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

      case "spent":
      {
        // Наигранное в сессии без лимита. Опоздавшее сообщение прошлой сессии не должно попасть к новому гостю
        var id = m!["sessionId"]?.GetValue<string>() ?? "";
        var spent = new SpentState { Minutes = m["minutes"]?.GetValue<int>() ?? 0, Sum = m["sum"]?.GetValue<long>() ?? 0 };
        lock (_gate)
        {
          if (_state?.Session is not { } s || s.Id != id) break;
          _state = _state with { Session = s with { Spent = spent } };
        }
        Changed?.Invoke();
        break;
      }

      case "volume":
      {
        // Громкость из кассы — один раз, дальше гость меняет сам
        var id = m!["id"]!.GetValue<long>();
        var level = Math.Clamp(m["level"]?.GetValue<int>() ?? 50, 0, 100);
        var sound = Sound;
        if (sound is null)
        {
          Send(Wire.Ack(id, false, "Звук на этом компьютере не управляется"));
          break;
        }
        try
        {
          sound.SetVolume(level);
          Send(Wire.Ack(id));
        }
        catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
          Send(Wire.Ack(id, false, "Нет звукового устройства"));
        }
        SendStatus();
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

      case "shot":
      {
        // Снимок экрана — только если касса его включила; само снятие — в окне программы (ShotRequested)
        var id = m!["id"]!.GetValue<long>();
        bool allowed;
        lock (_gate) allowed = _state?.Screenshots == true;
        if (!allowed || ShotRequested is null) Send(Wire.ShotFailed(id, "Снимки экрана выключены в кассе"));
        else ShotRequested(id);
        break;
      }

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
        else if (code == "WIFI_OFF")
        {
          // Подключение кодом по Wi-Fi — объясняем на форме подключения; подключённый ключом ПК — на экране блокировки
          lock (_gate)
          {
            if (_pairCode is not null)
            {
              _pairCode = null;
              _notice = message;
            }
            else _wifiRefused = true;
          }
          Changed?.Invoke();
        }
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
    var sessionId = v.Mode == ScreenMode.Session ? v.SessionId : null;
    var sound = Sound;
    var update = UpdateReport;
    if (sound is null) return update is null ? Wire.Status(v.Locked, sessionId) : Wire.Status(v.Locked, sessionId, null, update);
    SoundState? now;
    try
    {
      now = sound.Read();
    }
    catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException)
    {
      now = null;
    }
    return Wire.Status(v.Locked, sessionId, now, update);
  }

  /** Железо — кассе один раз за подключение и когда изменилось; показания — каждые новые. Со следующим же статусом */
  public PcHardware? Hardware { get; set; }
  public PcSensors? Sensors { get; set; }
  private string? _hardwareTold;

  public void SendStatus()
  {
    var status = StatusMessage();
    // Старые кассы лишних полей не замечают — отдельное сообщение они сочли бы непонятным и закрыли связь
    lock (_gate)
    {
      if (_send is null) return;
      var hardware = Hardware?.Json();
      var text = hardware?.ToJsonString();
      if (text == _hardwareTold) hardware = null;
      var sensors = Sensors?.Json();
      if (hardware is not null || sensors is not null)
      {
        var o = JsonNode.Parse(status)!.AsObject();
        if (hardware is not null) o["hardware"] = hardware;
        if (sensors is not null) o["sensors"] = sensors;
        status = o.ToJsonString();
        (_hardwareTold, Sensors) = (text, null);
      }
    }
    Send(status);
  }

  /** Выпуск, который касса просит поставить; null — не просит */
  public UpdateOffer? UpdateOffer
  {
    get { lock (_gate) return _state?.Update; }
  }

  /** Что программа сообщает кассе об обновлении (скачано, не получилось); null — нечего сообщать */
  public UpdateReport? UpdateReport { get; set; }

  /** Адрес файла выпуска на кассе: тот же порт и шифрованная связь, что и у программы */
  public Uri? UpdateUri(string version) => ProgramUpdate.ValidVersion(version) ? HallFile("/api/pc-update/" + version) : null;

  private Uri? HallFile(string path) => HallUri is { } u ? new UriBuilder("https", u.Host, u.Port, path).Uri : null;

  public Task<Stream> OpenUpdate(UpdateOffer offer, CancellationToken ct) => OpenFile(UpdateUri(offer.Version), TimeSpan.FromMinutes(10), ct);

  /** Логотип клуба; отпечаток проверяет BrandLogo */
  public Task<Stream> OpenLogo(string hash, CancellationToken ct) => OpenFile(BrandLogo.ValidHash(hash) ? HallFile("/api/pc-logo/" + hash) : null, TimeSpan.FromSeconds(30), ct);

  /** Скачать файл с кассы: по ключу компьютера, с проверкой сертификата кассы по запомненному отпечатку */
  private async Task<Stream> OpenFile(Uri? uri, TimeSpan timeout, CancellationToken ct)
  {
    if (uri is null) throw new HttpRequestException("Нет адреса кассы");
    string key;
    lock (_gate) key = _settings.Key ?? "";
    if (key.Length == 0) throw new HttpRequestException("Компьютер не подключён к кассе");
    var handler = new HttpClientHandler
    {
      Proxy = null,
      UseProxy = false,
      ServerCertificateCustomValidationCallback = (_, cert, _, _) => cert is not null && AcceptCertificate(Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(cert.GetRawCertData()))),
    };
    var http = new HttpClient(handler, disposeHandler: true) { Timeout = timeout };
    try
    {
      using var req = new HttpRequestMessage(HttpMethod.Get, uri);
      req.Headers.Add("X-Pc-Key", key);
      var res = await http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct);
      if (!res.IsSuccessStatusCode)
      {
        res.Dispose();
        throw new HttpRequestException($"Касса не отдала файл ({(int)res.StatusCode})");
      }
      return new DisposeWith(await res.Content.ReadAsStreamAsync(ct), res, http);
    }
    catch
    {
      http.Dispose();
      throw;
    }
  }

  /** Поток ответа, который при закрытии закрывает и сам ответ, и клиент */
  private sealed class DisposeWith(Stream inner, params IDisposable[] others) : Stream
  {
    public override bool CanRead => true;
    public override bool CanSeek => false;
    public override bool CanWrite => false;
    public override long Length => throw new NotSupportedException();
    public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
    public override void Flush() { }
    public override int Read(byte[] buffer, int offset, int count) => inner.Read(buffer, offset, count);
    public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken ct = default) => inner.ReadAsync(buffer, ct);
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();
    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();
    protected override void Dispose(bool disposing)
    {
      if (disposing)
      {
        inner.Dispose();
        foreach (var o in others) o.Dispose();
      }
      base.Dispose(disposing);
    }
  }

  /**
   * Раз в секунду: предупреждения и окончание времени. Компьютер закрывается сам, не дожидаясь кассы,
   * и сразу сообщает ей, что экран закрыт.
   */
  public void Tick()
  {
    var v = View;
    TimeWarning raise = TimeWarning.None;
    var timeUp = false;
    var timeUpAccount = false;
    lock (_gate)
    {
      var endsAt = _state?.Session?.EndsAt;
      // Касса закрывает сессию по времени через секунду после конца — раньше, чем экран успел сказать «время вышло».
      // Сессия пропала, а её время к этому моменту вышло (не закрыта кассиром раньше) — время вышло и для гостя
      if (_warned.session is not null && v.SessionId is null && !_timeUpRaised
          && _warned.endsAt is { } lastEnd && Clock.Now >= lastEnd - EndedByTimeSlackMs)
      {
        _timeUpRaised = true;
        timeUp = true;
        timeUpAccount = _lastAccount;
      }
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
        timeUpAccount = v.Account;
      }
      if (v.SessionId is not null) _lastAccount = v.Account;
    }
    bool games;
    lock (_gate) games = _gamesDirty || (_gamesReport is null && _send is not null && _state is not null);
    if (games) RefreshGames();
    var cleanup = CheckCleanup(v);
    var forced = HoldMute(v);
    if (raise != TimeWarning.None) WarningRaised?.Invoke(raise);
    if (timeUp)
    {
      SendStatus();
      TimeUp?.Invoke(timeUpAccount);
      Changed?.Invoke();
    }
    if (cleanup is not null) CleanupDue?.Invoke(cleanup);
    if (forced) SoundForced?.Invoke();
  }

  /* ============================== Игры ============================== */

  /** Игры на этом компьютере (Steam, Epic, программы); null — не проверяем (проверки без файлов) */
  public GameLibrary? Library { get; set; }

  private IReadOnlyList<GameEntry> _available = [];
  /** Запуски, которые не ушли (не было связи): уйдут при подключении, со своим временем */
  private readonly List<string> _launches = [];
  private string? _gamesReport;
  private bool _gamesDirty;

  /** Гость запустил игру из окна «Игры» — для отчёта кассы «какие игры запускают» */
  public void GameLaunched(int gameId)
  {
    var msg = Wire.Launch(gameId, Clock.Now);
    lock (_gate)
    {
      if (_send is null || !Online)
      {
        if (_launches.Count < 200) _launches.Add(msg);
        return;
      }
    }
    Send(msg);
  }

  /** Запуск только из списка включён в кассе */
  public bool AllowOnly
  {
    get { lock (_gate) return _state?.AllowOnly == true; }
  }

  /** Начало сессии этого гостя (часы Windows): закрываем только запущенное после него */
  public DateTimeOffset? GuestSince
  {
    get { lock (_gate) return _settings.GuestSince is { } ms ? DateTimeOffset.FromUnixTimeMilliseconds(ms) : null; }
  }

  /** Правила «запуск только из списка» для этого компьютера — пересчитываются вместе со списком игр */
  public AppGuard? Guard { get; private set; }

  private readonly Dictionary<string, DateTimeOffset> _blockedSent = new(StringComparer.OrdinalIgnoreCase);

  /** Закрыли запрещённую программу — сказать кассе (не чаще раза в 30 секунд на программу). true — сказали */
  public bool ProgramBlocked(string name, string path)
  {
    var now = _time.GetUtcNow();
    lock (_gate)
    {
      if (_blockedSent.TryGetValue(path, out var last) && now - last < TimeSpan.FromSeconds(30)) return false;
      _blockedSent[path] = now;
    }
    Send(Wire.Blocked(name, path));
    return true;
  }

  /** Игры из списка кассы, установленные на этом компьютере — их видит гость */
  public IReadOnlyList<GameEntry> AvailableGames
  {
    get { lock (_gate) return _available; }
  }

  /**
   * Пересчитать, что установлено, и сообщить кассе, если изменилось (и что найдено в Steam и Epic).
   * Вызывается после нового списка от кассы и перед открытием окна «Игры»: игру могли поставить только что
   */
  public void RefreshGames()
  {
    var lib = Library;
    List<GameEntry> games;
    lock (_gate)
    {
      games = _state?.Games ?? [];
      _gamesDirty = false;
    }
    IReadOnlyList<int> installed = [];
    IReadOnlyList<FoundGame> found = [];
    if (lib is not null)
    {
      try
      {
        installed = lib.Installed(games);
        found = lib.Detect();
      }
      catch (Exception e) when (e is IOException or UnauthorizedAccessException)
      {
      }
    }
    var report = Wire.Games(installed, found);
    bool send;
    List<string> allowedApps;
    lock (_gate) allowedApps = _state?.AllowedApps ?? [];
    Guard = AppGuard.For(games, allowedApps, lib, lib?.Roots ?? new GameRoots(null, null));
    lock (_gate)
    {
      _available = games.Where(g => installed.Contains(g.Id)).ToList();
      send = report != _gamesReport && _send is not null;
      if (send) _gamesReport = report;
    }
    if (send) Send(report);
  }

  /* ============================== Звук ============================== */

  /** Управление звуком Windows; null — не управляем (учебный режим, проверки) */
  public ISoundControl? Sound { get; set; }

  /** Звук выключил администратор: показать гостю (не чаще раза в 10 секунд) */
  public event Action? SoundForced;

  private bool _muteHeld;
  private long _lastForcedTs = long.MinValue;

  /**
   * Касса выключила звук: держим выключенным, пока идёт сессия (гость включил сам — выключаем снова и говорим ему).
   * Касса включила или сессия закончилась — включаем обратно (если выключали мы). Возвращает: показать гостю
   */
  private bool HoldMute(ScreenView v)
  {
    var sound = Sound;
    if (sound is null) return false;
    bool want;
    lock (_gate) want = _state?.Muted == true && v.SessionId is not null;
    try
    {
      if (!want)
      {
        if (_muteHeld) sound.SetMute(false);
        _muteHeld = false;
        return false;
      }
      var now = sound.Read();
      if (now is null) return false;
      _muteHeld = true;
      if (now.Muted) return false;
      sound.SetMute(true);
      SendStatus();
      var due = _lastForcedTs == long.MinValue || _time.GetElapsedTime(_lastForcedTs) >= TimeSpan.FromSeconds(10);
      if (due) _lastForcedTs = _time.GetTimestamp();
      return due;
    }
    catch (Exception e) when (e is InvalidOperationException or System.Runtime.InteropServices.COMException)
    {
      return false;
    }
  }

  /* ============================== Очистка после гостя ============================== */

  private bool _cleaning;
  private string? _guestSession;
  private long _guestStart;
  private readonly long _startedTs;

  /**
   * Сел гость — запоминаем, с какого момента (в файле настроек). Стол закрыт и не на паузе (время вышло, сессию
   * закрыли, гость вышел сам) — пора убирать. После запуска программы ждём связи с кассой (или 2 минуты без неё):
   * ПК могли перезагрузить посреди сессии, и гость вернётся к своей игре.
   */
  private CleanupRequest? CheckCleanup(ScreenView v)
  {
    lock (_gate)
    {
      var nowMs = _time.GetUtcNow().ToUnixTimeMilliseconds();
      if (v.Mode == ScreenMode.Session && v.SessionId != _guestSession)
      {
        _guestSession = v.SessionId;
        _guestStart = nowMs;
      }
      if (v.Mode == ScreenMode.Session && _settings.GuestSince is null)
      {
        _settings = _settings with { GuestSince = nowMs };
        _store.Save(_settings);
      }
      if (_settings.GuestSince is not { } since || _cleaning || v.Mode is ScreenMode.Session or ScreenMode.Paused) return null;
      if (_state is null && _time.GetElapsedTime(_startedTs) < TimeSpan.FromMinutes(2)) return null;
      _cleaning = true;
      _guestSession = null;
      return new CleanupRequest(DateTimeOffset.FromUnixTimeMilliseconds(since), _settings.CleanupAccounts, _settings.CleanupApps);
    }
  }

  /** Очистка закончилась. ok=false — не доделана (сел новый гость): повторится после него */
  public void CleanupDone(bool ok)
  {
    lock (_gate)
    {
      _cleaning = false;
      if (!ok) return;
      // Пока шла очистка, мог сесть новый гость — его файлы считаем с начала его сессии
      var next = View.Mode == ScreenMode.Session && _guestSession is not null ? _guestStart : (long?)null;
      _settings = _settings with { GuestSince = next };
      _store.Save(_settings);
    }
  }

  /* ============================== Гость ============================== */

  private long _lastCall = long.MinValue;

  /** Гость зовёт администратора. Не чаще раза в 30 секунд (чтобы кнопку нельзя было «заспамить»); false — только что звали или нет связи */
  public bool CallAdmin()
  {
    Action<string>? send;
    lock (_gate)
    {
      send = Online ? _send : null;
      var now = _time.GetTimestamp();
      if (send is null || (_lastCall != long.MinValue && _time.GetElapsedTime(_lastCall, now) < TimeSpan.FromSeconds(30))) return false;
      _lastCall = now;
    }
    send(Wire.Call());
    return true;
  }

  /** Гость садится сам: логин и ПИН своего аккаунта */
  public Task<RequestResult> Login(string login, string pin, bool acceptRules = false) => Ask(id => Wire.Login(id, login.Trim(), pin, acceptRules));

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
      if (state.Club != _settings.Club || state.Brand != _settings.Brand)
      {
        _settings = _settings with { Club = state.Club, Brand = state.Brand };
        _store.Save(_settings);
      }
      if (state.ExitPin != _settings.ExitPin)
      {
        _settings = _settings with { ExitPin = state.ExitPin };
        _store.Save(_settings);
      }
      _gamesDirty = true;
      if (state.Cleanup.Accounts != _settings.CleanupAccounts || state.Cleanup.Apps != _settings.CleanupApps)
      {
        _settings = _settings with { CleanupAccounts = state.Cleanup.Accounts, CleanupApps = state.Cleanup.Apps };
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
