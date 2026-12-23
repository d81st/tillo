using System.Diagnostics;
using System.Media;
using System.Runtime.InteropServices;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Один «компьютер» программы: логика (PcAgent), связь с кассой и окна. В рабочем режиме он один;
 * в учебном их может быть несколько в одной программе — каждый подключён к кассе как отдельный ПК.
 */
internal sealed class PcHost : IAsyncDisposable
{
  private readonly PcAgent _agent;
  private readonly HallConnection _link;
  private readonly LockForm _lock;
  private readonly TimerForm _timer = new();
  private readonly GamesForm _games = new();
  private bool _wasPlaying;
  /** Запуск только из списка: проверка раз в секунду во время сессии */
  private readonly System.Windows.Forms.Timer _guard = new() { Interval = 1000 };
  private int _guarding;
  private readonly Dictionary<string, DateTime> _blockedShown = new(StringComparer.OrdinalIgnoreCase);
  private readonly System.Windows.Forms.Timer _tick = new() { Interval = 500 };
  private readonly SynchronizationContext _ui;
  private readonly bool _kiosk;
  private readonly Log _log;
  private readonly string? _pairCode;
  private readonly string _hall;
  private readonly KioskHook? _hook;
  private readonly UpdateStager? _updates;
  private readonly string _version;
  private readonly string _dataDir;
  private readonly BrandLogo _logos;
  /** Вид, который уже на экране; логотип, который ещё качается, — не раньше этого времени */
  private BrandState? _look;
  private bool _logoShown = true;
  private DateTime _logoRetry = DateTime.MinValue;
  private int _logoLoading;
  private string _updateDone = "";
  private DateTime _updateRetry = DateTime.MinValue;
  private int _updating;
  private readonly CancellationTokenSource _stop = new();

  public PcHost(Options o, int index, Log log)
  {
    _ui = SynchronizationContext.Current ?? throw new InvalidOperationException("Нужен поток окна");
    _kiosk = o.Kiosk;
    _log = log;
    _pairCode = index == 1 ? o.Pair : null;
    _hall = o.Hall;
    var file = o.Kiosk ? "pc.json" : $"pc-{index}.json";
    // Рабочий режим закрывает ключ сейфом Windows. Учебный оставляет файл открытым — так его читают проверки
    var store = new FileSettingsStore(Path.Combine(o.DataPath(), file), o.Kiosk ? DpapiSecretBox.TryCreate() : null);
    var version = typeof(PcHost).Assembly.GetName().Version?.ToString(3) ?? "";
    _version = version;
    _dataDir = o.DataPath();
    var machine = o.Kiosk ? Environment.MachineName : $"{Environment.MachineName} · учебный {index}";
    _agent = new PcAgent(store, machine: machine, version: version);
    // Обновление по сети — только в рабочем режиме и только если в программу зашит ключ проверки выпусков
    if (o.Kiosk && ReleaseKey.Pem.Length > 0) _updates = new UpdateStager(KioskInstall.UpdateDir(_dataDir), ReleaseKey.Pem, version, _agent.OpenUpdate);
    _logos = new BrandLogo(_dataDir, _agent.OpenLogo);
    _link = new HallConnection(_agent);
    _link.Log += m => _log.Write(m);
    _lock = new LockForm(_agent, o.Kiosk, o.Hall, index);
    _lock.TopupRequested += (login, pin) => new TopupForm(_agent, login, pin, _agent.View.LoginIdleSec).Show(_lock.Visible ? _lock : null);
    if (o.Kiosk)
    {
      _hook = new KioskHook();
      _hook.AdminExit += () => Post(() => _lock.RequestAdminExit());
    }
    _lock.FormClosed += (_, _) => Closed?.Invoke();
    _timer.FinishRequested += () => _ = FinishAsync();
    _timer.CallRequested += () => _agent.CallAdmin();
    _lock.CallRequested += () => _agent.CallAdmin();
    _timer.GamesRequested += () => _games.ShowGames(_agent.AvailableGames, _agent.Library);
    _games.Launched += id => _agent.GameLaunched(id);
    if (o.Kiosk)
    {
      _guard.Tick += (_, _) => Guard();
      _guard.Start();
    }
    // Игры этого компьютера: Steam, Epic, программы — для окна «Игры» и для кассы («установлена на N ПК»)
    _agent.Library = new GameLibrary(GameLibrary.CurrentRoots());

    // События логики приходят из потока связи — в окна их передаём через поток окна
    _agent.MessageReceived += text => Post(() => new NoticeForm("Сообщение администратора", text, Theme.Accent).Show());
    _agent.PowerRequested += action => Post(() => Power(action));
    _agent.WarningRaised += w => Post(() =>
    {
      SystemSounds.Exclamation.Play();
      NoticeForm.Toast(w == TimeWarning.OneMinute ? "Осталась 1 минута" : "Осталось 5 минут", "Продлить время можно у администратора.", w == TimeWarning.OneMinute ? Theme.Danger : Theme.Warn);
    });
    // Время вышло: звук и окно поверх экрана блокировки — касса закрывает сессию сразу, и на самом экране уже «свободен»
    _agent.TimeUp += account => Post(() =>
    {
      SystemSounds.Hand.Play();
      new NoticeForm("Время вышло",
        account ? "Пополните баланс и войдите снова или подойдите к администратору." : "Продлить время можно у администратора.",
        Theme.Danger, TimeSpan.FromMinutes(2)).Show();
    });
    _agent.CleanupDue += Cleanup;
    // Звук — только в рабочем режиме: в учебном несколько «ПК» на одном компьютере, звук у них общий
    if (o.Kiosk) _agent.Sound = new WindowsSound();
    _agent.SoundForced += () => Post(() => NoticeForm.Toast("Звук выключил администратор", "Включить звук может администратор клуба.", Theme.Warn));
    // Снимок экрана для кассы (если она их включила): снимаем и сжимаем в потоке окна — это доли секунды
    _agent.ShotRequested += id => Post(() =>
    {
      try
      {
        var (data, w, h) = ScreenShot.Take();
        _agent.SendShot(id, "image/jpeg", data, w, h);
      }
      catch (Exception e) when (e is System.ComponentModel.Win32Exception or ExternalException or ArgumentException or InvalidOperationException)
      {
        _log.Write($"Снимок экрана не получился: {e.Message}");
        _agent.SendShotFailed(id, "Компьютер не смог снять экран");
      }
    });
    _agent.Changed += () => Post(Render);
    _ = Task.Run(WatchHardware);
    _tick.Tick += (_, _) =>
    {
      _agent.Tick();
      Render();
      // Пока стол закрыт: Windows могла молча снять перехват — ставим снова
      if (_kiosk && KioskShield.DeskClosed(_agent.View.Mode)) _hook?.EnsureAlive(KioskHook.LastSystemInputMs());
      CheckUpdate();
    };
  }

  /** Железо и температуры: замер раз в 15 секунд, кассе — раз в минуту. В стороне от окна: диск может отвечать долго */
  private async Task WatchHardware()
  {
    var (gpu, disk) = (new RecentTemperature(), new RecentTemperature());
    try
    {
      for (var n = 0; ; n++)
      {
        // Железо перечитываем изредка: сразу после включения драйвер видеокарты мог ещё не отозваться
        if (n % 40 == 0) _agent.Hardware = HardwareProbe.Read();
        var (g, d) = HardwareProbe.Temperatures();
        gpu.Add(g);
        disk.Add(d);
        if (n % 4 == 0) _agent.Sensors = new PcSensors(gpu.Take(), disk.Take(), HardwareProbe.Volumes());
        await Task.Delay(TimeSpan.FromSeconds(15), _stop.Token);
      }
    }
    catch (OperationCanceledException)
    {
    }
    catch (Exception e)
    {
      _log.Write($"Железо и температуры: {e.Message}");
    }
  }

  /**
   * Обновление по просьбе кассы: скачать, проверить подпись и SHA-256, положить в папку обновлений — и сообщить кассе.
   * Ставит выпуск задание Windows при включении компьютера (Installer --apply-update). «Сразу» (Auto) — когда компьютер свободен,
   * один раз перезагружаем его; если после этого версия не сменилась, второй раз тот же выпуск не перезагружает.
   */
  private void CheckUpdate()
  {
    if (_updates is null) return;
    var offer = _agent.UpdateOffer;
    if (offer is null)
    {
      // Раздачу остановили: скачанное убираем, чтобы оно не поставилось при следующем включении
      if (_agent.Online && _agent.UpdateReport is not null) _agent.UpdateReport = null;
      if (_agent.Online && !string.IsNullOrEmpty(_updateDone)) _updateDone = "";
      if (_agent.Online && _updates.Staged() is not null) _updates.Clear();
      return;
    }
    if (_updateDone != offer.Sha256)
    {
      if (DateTime.UtcNow < _updateRetry || Interlocked.Exchange(ref _updating, 1) == 1) return;
      _ = Task.Run(async () =>
      {
        try
        {
          var report = await _updates.EnsureAsync(offer, _stop.Token);
          // Прошлая попытка поставить этот выпуск при включении не удалась — касса увидит причину
          var failedAtBoot = report.State == "staged" && ReadFailedResult(offer.Version) is not null;
          if (failedAtBoot) report = new UpdateReport("failed", offer.Version, ReadFailedResult(offer.Version));
          _agent.UpdateReport = report;
          _log.Write($"Обновление {offer.Version}: {report.State}{(report.Error is { } e ? " — " + e : "")}");
          // Не вышло при включении — заново не скачиваем, пока администратор не выберет выпуск снова
          if (report.State == "staged" || failedAtBoot) _updateDone = offer.Sha256;
          else _updateRetry = DateTime.UtcNow.AddMinutes(10);
          _agent.SendStatus();
        }
        catch (OperationCanceledException)
        {
        }
        catch (Exception e)
        {
          _log.Write($"Обновление {offer.Version}: сбой — {e.Message}");
          _agent.UpdateReport = new UpdateReport("failed", offer.Version, e.Message);
          _updateRetry = DateTime.UtcNow.AddMinutes(10);
        }
        finally
        {
          Interlocked.Exchange(ref _updating, 0);
        }
      });
      return;
    }
    if (offer.Auto && _agent.UpdateReport?.State == "staged" && _agent.View.Mode == ScreenMode.Free && AutoRestartAllowed(offer))
    {
      _log.Write($"Обновление {offer.Version}: компьютер свободен — перезагрузка");
      Power("reboot");
    }
  }

  /** Перезагрузка «сразу» — не чаще одного раза на выпуск: если установка при включении не удалась, цикла перезагрузок не будет */
  private bool AutoRestartAllowed(UpdateOffer offer)
  {
    var mark = Path.Combine(KioskInstall.UpdateDir(_dataDir), "restart.txt");
    try
    {
      if (File.Exists(mark) && File.ReadAllText(mark).Trim() == offer.Sha256) return false;
      File.WriteAllText(mark, offer.Sha256);
      return true;
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException)
    {
      return false;
    }
  }

  /** Результат установки при включении (result.json пишет задание Windows): если для этого выпуска была неудача — её причина */
  private string? ReadFailedResult(string version)
  {
    try
    {
      var path = Path.Combine(KioskInstall.UpdateDir(_dataDir), "result.json");
      if (!File.Exists(path)) return null;
      var node = System.Text.Json.Nodes.JsonNode.Parse(File.ReadAllText(path));
      if (node?["version"]?.GetValue<string>() != version || node["ok"]?.GetValue<bool>() != false) return null;
      return "Не поставилось при включении: " + node["error"]?.GetValue<string>();
    }
    catch (Exception e) when (e is IOException or System.Text.Json.JsonException or InvalidOperationException or UnauthorizedAccessException)
    {
      return null;
    }
  }

  /** Окно «ПК» закрыли (учебный режим) */
  public event Action? Closed;

  /**
   * Запуск только из списка (настройка кассы, только рабочий режим): во время сессии раз в секунду закрываем
   * запущенное гостем, если этого нет в списке — и говорим гостю и кассе. В фоне: перебор процессов — десятки мс
   */
  private void Guard()
  {
    if (_agent.View.Mode != ScreenMode.Session || !_agent.AllowOnly || _agent.Guard is not { } guard || _agent.GuestSince is not { } since) return;
    if (Interlocked.Exchange(ref _guarding, 1) == 1) return;
    _ = Task.Run(() =>
    {
      try
      {
        foreach (var (name, path) in GuestApps.Enforce(since, guard.IsAllowed))
        {
          _log.Write($"Запуск только из списка: закрыта {path}");
          _agent.ProgramBlocked(name, path);
          Post(() =>
          {
            if (_blockedShown.TryGetValue(name, out var last) && DateTime.UtcNow - last < TimeSpan.FromSeconds(5)) return;
            _blockedShown[name] = DateTime.UtcNow;
            NoticeForm.Toast("Программа не разрешена", $"«{name}» в клубе не запускается. Разрешить может администратор.", Theme.Warn);
          });
        }
      }
      catch (Exception e)
      {
        _log.Write($"Запуск только из списка: сбой проверки — {e.Message}");
      }
      finally
      {
        Interlocked.Exchange(ref _guarding, 0);
      }
    });
  }

  /**
   * После гостя — только в рабочем режиме (в учебном ничего не закрывается и не стирается):
   * 1) игры и программы, запущенные за сессию, закрываются (настройка кассы, в любой учётной записи);
   * 2) стирание браузеров, загрузок и прочего — только в учётной записи «Гость клуба» (её создаёт установщик).
   * Идёт в фоне; сел новый гость — его программы не трогаем, очистка повторится после него.
   */
  private void Cleanup(CleanupRequest req)
  {
    var guestAccount = Environment.UserName.Equals(KioskInstall.GuestUser, StringComparison.OrdinalIgnoreCase);
    if (!_kiosk || (!req.CloseApps && !guestAccount))
    {
      _agent.CleanupDone(true);
      return;
    }
    _ = Task.Run(() =>
    {
      var ok = true;
      bool Free() => _agent.View.Mode is not (ScreenMode.Session or ScreenMode.Paused);
      try
      {
        if (req.CloseApps) ok = !GuestApps.Close(req.Since, GuestApps.Protected(), Free, log: _log.Write).Aborted;
        if (ok && guestAccount)
        {
          var report = new GuestCleaner(CleanupRoots.Current(), system: true, _log.Write).Run(req, Free);
          ok = report.Ok;
          Post(() =>
          {
            try { Clipboard.Clear(); } catch (ExternalException) { }
          });
        }
        if (!ok) _log.Write("Очистка отложена: сел новый гость");
      }
      catch (Exception e)
      {
        // Сбой очистки не должен ронять программу и повторяться каждую секунду: запишем и отметим как сделанную
        _log.Write($"Очистка после гостя не удалась: {e}");
      }
      _agent.CleanupDone(ok);
    });
  }

  public void Start()
  {
    if (!_agent.Paired && _pairCode is { Length: 6 } && PcSettings.AgentUri(_hall) is not null) _agent.BeginPairing(_hall, _pairCode);
    _lock.Show();
    if (_kiosk)
    {
      _hook?.Install();
      KioskAutostart.Ensure();
    }
    Render();
    _tick.Start();
    _link.Start();
  }

  public async ValueTask DisposeAsync()
  {
    _tick.Stop();
    await _stop.CancelAsync();
    _hook?.Dispose();
    await _link.DisposeAsync();
    _lock.AllowClose();
  }

  /** Фирменный стиль: цвет — сразу, логотип — с диска или с кассы; пока его нет, на экране буква названия */
  private void Dress(BrandState? brand)
  {
    if (brand != _look)
    {
      _look = brand;
      _logoShown = string.IsNullOrEmpty(brand?.Logo);
      _logoRetry = DateTime.MinValue;
      Theme.SetAccent(brand?.Accent);
      _lock.ApplyBrand(null);
      Theme.Repaint(_games);
    }
    if (_logoShown || DateTime.UtcNow < _logoRetry || Interlocked.Exchange(ref _logoLoading, 1) == 1) return;
    _logoRetry = DateTime.UtcNow.AddSeconds(30);
    _ = Task.Run(async () =>
    {
      try
      {
        var bytes = await _logos.Get(brand!.Logo, _stop.Token);
        var picture = bytes is null ? null : Decode(bytes);
        Post(() =>
        {
          // Пока качали, вид сменили — эта картинка уже не та
          if (_look != brand || _lock.IsDisposed)
          {
            picture?.Dispose();
            return;
          }
          _logoShown = true;
          if (picture is not null) _lock.ApplyBrand(picture);
          else _log.Write("Логотип клуба не подошёл — на экране первая буква названия");
        });
      }
      catch (Exception e)
      {
        // Связи ещё нет — попробуем через полминуты
        if (_agent.Online && !_stop.IsCancellationRequested) _log.Write($"Логотип клуба: {e.Message}");
      }
      finally
      {
        Interlocked.Exchange(ref _logoLoading, 0);
      }
    });
  }

  private static Bitmap? Decode(byte[] bytes)
  {
    try
    {
      using var s = new MemoryStream(bytes);
      using var raw = Image.FromStream(s);
      // Своя копия: исходной картинке поток нужен всё время, пока она жива
      return new Bitmap(raw);
    }
    catch (Exception e) when (e is ArgumentException or ExternalException or OutOfMemoryException)
    {
      return null;
    }
  }

  private void Render()
  {
    var v = _agent.View;
    Dress(v.Brand);
    _lock.Render(v);
    var playing = v.Mode == ScreenMode.Session;
    if (_kiosk) _hook?.SetActive(!playing);
    if (_kiosk)
    {
      // Во время сессии экрана блокировки нет; в остальное время он поверх всего
      if (playing && _lock.Visible) _lock.Hide();
      if (!playing && !_lock.Visible)
      {
        _lock.Show();
        _lock.Activate();
      }
    }
    if (playing && !_wasPlaying)
    {
      // Сессия началась — окно «Игры» (если в кассе есть игры, установленные здесь); игру могли поставить только что
      _agent.RefreshGames();
      if (_agent.AvailableGames.Count > 0) _games.ShowGames(_agent.AvailableGames, _agent.Library);
    }
    if (!playing && _games.Visible) _games.Hide();
    _wasPlaying = playing;
    if (playing)
    {
      _timer.Render(v, _agent.AvailableGames.Count > 0);
      _timer.PlaceAt(_kiosk ? Screen.PrimaryScreen?.WorkingArea ?? _lock.Bounds : _lock.Bounds);
      if (!_timer.Visible) _timer.Show();
    }
    else if (_timer.Visible) _timer.Hide();
  }

  private async Task FinishAsync()
  {
    if (!await ConfirmForm.AskAsync("Закончить сессию?", "Несыгранное время вернётся на баланс.", "Да, закончить")) return;
    var r = await _agent.Logout();
    if (!r.Ok) new NoticeForm("Не получилось", r.Message ?? "Подойдите к администратору", Theme.Danger).Show();
  }

  private void Power(string action)
  {
    _log.Write($"Касса: {action}");
    if (!_kiosk)
    {
      new NoticeForm("Учебный режим", action == "reboot" ? "Касса прислала команду «перезагрузить». В учебном режиме компьютер не перезагружается." : "Касса прислала команду «выключить». В учебном режиме компьютер не выключается.", Theme.Warn).Show();
      return;
    }
    var args = action == "reboot" ? "/r /t 5" : "/s /t 5";
    try
    {
      Process.Start(new ProcessStartInfo("shutdown.exe", $"{args} /c \"Tillo: команда администратора\"") { UseShellExecute = false, CreateNoWindow = true });
    }
    catch (Exception e) when (e is System.ComponentModel.Win32Exception or InvalidOperationException)
    {
      _log.Write($"Не удалось выполнить {action}: {e.Message}");
    }
  }

  private void Post(Action a) => _ui.Post(_ => a(), null);
}
