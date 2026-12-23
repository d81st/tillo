using TilloPc.Core;

namespace TilloPc.App;

/**
 * Экран компьютера, пока на нём не играют: клуб, имя ПК и что делать гостю.
 * В рабочем режиме — на весь экран поверх всего; в учебном — обычное окно «ПК N», и во время сессии
 * оно показывает «рабочий стол», а не прячется.
 */
internal sealed class LockForm : Form
{
  private readonly PcAgent _agent;
  private readonly bool _kiosk;
  private readonly Label _club = Theme.Label("", 44, style: FontStyle.Bold);
  private readonly Label _pc = Theme.Label("", 22, Theme.Muted);
  private readonly Label _zone = Theme.Label("", 12, Theme.Accent, FontStyle.Bold);
  private readonly Label _link = Theme.Label("", 11, Theme.Muted);
  private readonly Label _time = new()
  {
    AutoSize = true,
    Font = new Font("Segoe UI Light", 78, FontStyle.Regular, GraphicsUnit.Point),
    ForeColor = Theme.Text,
    BackColor = Color.Transparent,
    Margin = new Padding(0, 18, 0, 0),
  };
  private readonly Label _date = Theme.Label("", 18, Theme.Muted);
  private readonly Badge _badge = new();
  private readonly FlowLayoutPanel _brand = Column();
  private readonly TableLayoutPanel _host = new() { Dock = DockStyle.Fill, ColumnCount = 2, RowCount = 1, BackColor = Color.Transparent };
  private readonly FlowLayoutPanel _center = Column();
  private readonly FlowLayoutPanel _priceCard = Column();
  private readonly TableLayoutPanel _priceRows = new()
  {
    AutoSize = true,
    AutoSizeMode = AutoSizeMode.GrowAndShrink,
    ColumnCount = 2,
    BackColor = Color.Transparent,
    Margin = new Padding(0, Theme.Px(6), 0, 0),
  };
  private string _priceKey = "";
  private int _tzOffsetMin;
  private bool _narrow;
  private readonly System.Windows.Forms.Timer _tick = new() { Interval = 1000 };
  private readonly Panel _pairPanel;
  private readonly Panel _loginPanel;
  private readonly Label _reserveText = Theme.Label("", 15, Theme.Text);
  private readonly Panel _reservePanel;
  private readonly Panel _infoPanel;
  private readonly Panel _desktopPanel;
  private readonly Label _infoTitle = Theme.Label("", 26, style: FontStyle.Bold);
  private readonly Label _infoText = Theme.Label("", 15, Theme.Muted);
  private readonly TextBox _address = Theme.Input("Адрес кассы, например 192.168.1.10");
  private readonly TextBox _code = Theme.Input("Код из кассы — 6 цифр");
  private readonly Label _pairNotice = Theme.Label("", 12, Theme.Danger);
  private readonly TextBox _login = Theme.Input("Логин");
  private readonly TextBox _pin = Theme.Input("ПИН", secret: true);
  private readonly Label _loginNotice = Theme.Label("", 12, Theme.Danger);
  private readonly Button _loginButton = Theme.Button("Войти");
  private readonly Panel _rulesPanel;
  private readonly TextBox _rulesText = new()
  {
    Multiline = true,
    ReadOnly = true,
    ScrollBars = ScrollBars.Vertical,
    BackColor = Theme.Field,
    ForeColor = Theme.Text,
    BorderStyle = BorderStyle.None,
    Font = Theme.F(12),
    Margin = new Padding(0, 6, 0, 6),
  };
  private ScreenView _view = new();
  /** Когда гость последний раз что-то вводил или нажимал в окне (кроме системного простоя): ввод через автоматизацию Windows не двигает мышь */
  private long _touched = Environment.TickCount64;
  private bool _monitorOff;
  /** Логин и ПИН ждут согласия с правилами клуба: после «Согласен» вход повторяется */
  private (string Login, string Pin)? _pendingRules;
  private bool _closing;
  private bool _askingExit;
  /** Внизу экрана: без ПИНа выхода — предупреждение администратору; с ПИНом — только название программы */
  private readonly Label _footer = Theme.Label("Tillo", 9, Color.FromArgb(51, 65, 85));

  /** Гость зовёт администратора */
  public event Action? CallRequested;

  private readonly Button _callButton = Theme.Button("Позвать администратора", primary: false);

  /** Гость хочет пополнить баланс — открыть окно пополнения */
  public event Action<string, string>? TopupRequested;

  public LockForm(PcAgent agent, bool kiosk, string hallAddress, int index)
  {
    _agent = agent;
    _kiosk = kiosk;
    Text = kiosk ? "Tillo" : $"Tillo · ПК {index} (учебный режим)";
    BackColor = Theme.Back;
    ForeColor = Theme.Text;
    Font = Theme.F(11);
    KeyPreview = true;
    if (kiosk)
    {
      FormBorderStyle = FormBorderStyle.None;
      StartPosition = FormStartPosition.Manual;
      Bounds = SystemInformation.VirtualScreen;
      TopMost = true;
      ShowInTaskbar = false;
    }
    else
    {
      StartPosition = FormStartPosition.Manual;
      Size = new Size(Theme.Px(980), Theme.Px(640));
      Location = new Point(40 + (index - 1) * 60, 40 + (index - 1) * 50);
      MinimumSize = new Size(Theme.Px(760), Theme.Px(560));
    }

    _address.Text = string.IsNullOrEmpty(agent.Settings.HallAddress) ? hallAddress : agent.Settings.HallAddress;
    _code.MaxLength = 6;
    _pairPanel = Section(
      Theme.Label("Подключение к кассе", 22, style: FontStyle.Bold),
      Theme.Label("В кассе: Компьютеры → «Добавить компьютер» или «Новый код».", 12, Theme.Muted),
      _address, FindButton(), _code, PairButton(), _pairNotice);
    // Адреса ещё нет — сразу ищем кассу в сети, чтобы администратору осталось ввести только код
    if (_address.Text.Trim().Length == 0) Shown += async (_, _) => await FindHallAsync();

    _login.TextChanged += (_, _) => _touched = Environment.TickCount64;
    _pin.TextChanged += (_, _) => _touched = Environment.TickCount64;
    _loginButton.Click += async (_, _) => await LoginAsync();
    _pin.KeyDown += async (_, e) => { if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; await LoginAsync(); } };
    var topup = Theme.Button("Пополнить баланс", primary: false);
    topup.Click += (_, _) => TopupRequested?.Invoke(_login.Text, _pin.Text);
    _callButton.Click += (_, _) => CallRequested?.Invoke();
    _loginPanel = Section(
      Theme.Label("Компьютер свободен", 26, style: FontStyle.Bold),
      Theme.Label("Время включит администратор. Есть аккаунт — войдите сами:", 13, Theme.Muted),
      _login, _pin, _loginButton, topup, _callButton, _loginNotice);

    var agree = Theme.Button("Согласен, войти");
    agree.Click += async (_, _) => await AcceptRulesAsync();
    var decline = Theme.Button("Отмена", primary: false);
    decline.Click += (_, _) => ResetLogin();
    _rulesText.Width = Theme.ContentWidth;
    _rulesText.Height = Theme.Px(260);
    _rulesPanel = Section(
      Theme.Label("Правила клуба", 24, style: FontStyle.Bold),
      Theme.Label("Прочитайте и подтвердите, что согласны. Это один раз — спросим снова, только если правила изменятся.", 12, Theme.Muted),
      _rulesText, agree, decline);
    _rulesPanel.Visible = false;
    _reservePanel = Section(Theme.Label("Компьютер забронирован", 20, Theme.Warn, FontStyle.Bold), _reserveText);
    _reservePanel.Visible = false;
    _infoPanel = Section(_infoTitle, _infoText);
    _desktopPanel = Section(
      Theme.Label("Экран открыт — гость играет", 24, style: FontStyle.Bold),
      Theme.Label("Так выглядит рабочий стол в учебном режиме. Остаток времени — в окошке в углу.", 13, Theme.Muted));

    // Слева — бренд зала и часы, справа — то, что делает гость. На узком экране (учебное окно) бренд уходит наверх правой колонки
    _brand.Controls.AddRange([_badge, _club, _pc, _zone, _time, _date, _link]);
    _brand.Padding = new Padding(Theme.Px(110), 0, 0, 0);
    _badge.Margin = new Padding(Theme.Px(4), 0, 0, Theme.Px(12));
    _badge.Size = new Size(Theme.Px(72), Theme.Px(72));
    _zone.Margin = new Padding(Theme.Px(2), 0, 0, 0);
    BuildPriceCard();
    _center.Controls.AddRange([_pairPanel, _reservePanel, _loginPanel, _rulesPanel, _infoPanel, _desktopPanel, _priceCard]);
    _host.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 56));
    _host.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 44));
    _host.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
    _brand.Anchor = AnchorStyles.Left;
    _center.Anchor = AnchorStyles.None;
    _host.Controls.Add(_brand, 0, 0);
    _host.Controls.Add(_center, 1, 0);
    _stage.Controls.Add(_host);
    if (kiosk) _stage.Controls.Add(Footer(_footer));
    Controls.Add(_stage);
    PlaceStage();
    ApplyLayout();
    Resize += (_, _) => { PlaceStage(); ApplyLayout(); };
    _stage.Resize += (_, _) => ApplyLayout();
    _tick.Tick += (_, _) =>
    {
      UpdateClock();
      CheckIdle();
    };
    _tick.Start();
    UpdateClock();
    FormClosed += (_, _) => _tick.Dispose();
    if (kiosk)
    {
      // Монитор подключили или отключили, сменили разрешение: экран снова закрывает все мониторы, содержимое — на основном
      Microsoft.Win32.SystemEvents.DisplaySettingsChanged += OnDisplayChanged;
      FormClosed += (_, _) => Microsoft.Win32.SystemEvents.DisplaySettingsChanged -= OnDisplayChanged;
    }
  }

  /** Сцена с содержимым. Экран закрывает все мониторы сразу, но по центру всей области оказался бы стык между мониторами — */
  private readonly StagePanel _stage = new();

  /** содержимое показываем на основном мониторе: в учебном режиме сцена — всё окно */
  private void PlaceStage()
  {
    if (!_kiosk)
    {
      _stage.Dock = DockStyle.Fill;
      return;
    }
    var all = SystemInformation.VirtualScreen;
    var main = Screen.PrimaryScreen?.Bounds ?? all;
    _stage.Dock = DockStyle.None;
    _stage.Bounds = new Rectangle(main.X - all.X, main.Y - all.Y, main.Width, main.Height);
  }

  private void OnDisplayChanged(object? sender, EventArgs e)
  {
    if (IsDisposed) return;
    try
    {
      BeginInvoke(() =>
      {
        Bounds = SystemInformation.VirtualScreen;
        PlaceStage();
      });
    }
    catch (InvalidOperationException)
    {
      // окно уже закрывается
    }
  }

  /** Программа закрывается целиком — окно можно закрыть */
  public void AllowClose() => _closing = true;

  /** Фирменный стиль клуба: цвет уже в Theme, логотип — вместо буквы (null — буква) */
  public void ApplyBrand(Bitmap? logo)
  {
    _zone.ForeColor = Theme.Accent;
    Theme.Repaint(this);
    _badge.Logo = logo;
    // Знак — квадрат; логотип — в своих пропорциях: не выше и не шире, чем помещается над названием
    var box = logo is null ? new Size(Theme.Px(72), Theme.Px(72)) : new Size(Theme.Px(320), Theme.Px(120));
    var k = logo is null ? 1f : Math.Min((float)box.Width / logo.Width, (float)box.Height / logo.Height);
    _badge.Size = logo is null ? box : new Size(Math.Max(1, (int)(logo.Width * k)), Math.Max(1, (int)(logo.Height * k)));
    _stage.Invalidate(true);
  }

  /** Нарисовать снимок экрана */
  public void Render(ScreenView v)
  {
    _view = v;
    _club.Text = v.Club.Length > 0 ? v.Club : "Tillo";
    _footer.Text = _agent.HasExitPin ? "Tillo" : "Tillo · выход для администратора не защищён: задайте ПИН выхода в кассе (Настройки → «Клуб»)";
    _footer.ForeColor = _agent.HasExitPin ? Color.FromArgb(51, 65, 85) : Theme.Warn;
    _badge.Letter = _club.Text.Trim().Length > 0 ? _club.Text.Trim()[..1].ToUpperInvariant() : "T";
    _pc.Text = v.PcName.Length > 0 ? v.PcName : (v.Mode == ScreenMode.NotPaired ? "Компьютер не подключён" : "");
    _zone.Text = v.Zone.Length > 0 ? v.Zone : "";
    _zone.Visible = v.Zone.Length > 0;
    _tzOffsetMin = v.TzOffsetMin;
    UpdateClock();
    _link.Text = v.Mode == ScreenMode.NotPaired ? "" : v.Online ? "● на связи с кассой" : "● нет связи с кассой";
    _link.ForeColor = v.Online ? Theme.Good : Theme.Warn;

    _callButton.Enabled = v.Call == "";
    _callButton.Text = v.Call switch { "wait" => "Администратор вызван — ожидайте", "coming" => "Администратор идёт к вам", _ => "Позвать администратора" };
    // Подключён, но кассу ещё ни разу не видел (запуск без связи): входить пока некуда
    var noHall = v.Mode == ScreenMode.Free && !v.Online && !_agent.Clock.Synced;
    // Касса не принимает: связь по Wi-Fi, а компьютеры в этом клубе — только по кабелю
    var wifi = v.Mode == ScreenMode.Free && v.WifiRefused;
    switch (v.Mode)
    {
      case ScreenMode.Free when wifi:
        Info("Подключите сетевой кабель", "Компьютер подключён по Wi-Fi, а касса принимает компьютеры только по кабелю. Как только кабель подключат, компьютер подключится к кассе сам.");
        break;
      case ScreenMode.Service:
        Info("На обслуживании", "Этот компьютер сейчас не работает — выберите другой или подойдите к администратору.");
        break;
      case ScreenMode.Paused:
        Info("Пауза", $"Время стоит{(v.RemainingMs is { } r ? $", осталось {Theme.Duration(r)}" : v.Spent is { } p ? $", наиграно {Theme.Duration(p.Minutes * 60_000L)} — {Theme.Sum(p.Sum)}" : "")}. Продолжит администратор.");
        break;
      case ScreenMode.TimeUp:
        Info("Время вышло", v.Account ? "Пополните баланс и войдите снова или подойдите к администратору." : "Продлить можно у администратора.");
        break;
      case ScreenMode.Free when noHall:
        Info("Нет связи с кассой", "Компьютер включится, как только появится связь. Если долго — подойдите к администратору.");
        break;
    }
    // Пояснение от логики (код не подошёл, ключ отозван) — поверх подсказок формы; иначе подсказка формы остаётся
    if (v.Notice is not null && _pairNotice.Text != v.Notice)
    {
      _pairNotice.ForeColor = Theme.Danger;
      _pairNotice.Text = v.Notice;
    }
    _pairPanel.Visible = v.Mode == ScreenMode.NotPaired;
    // Правила клуба вместо входа: только пока ждём согласия гостя и экран свободен
    if (_pendingRules is not null && (v.Mode != ScreenMode.Free || noHall || wifi)) ResetRules();
    // Бронь: свободный компьютер держит бронь — вход только у того, на кого она (остальных касса не пустит)
    _reservePanel.Visible = v.Mode == ScreenMode.Free && v.Reservation is not null && !noHall && !wifi && _pendingRules is null;
    if (v.Reservation is { } rv)
    {
      var from = HallTime.Clock(HallTime.Local(rv.From, v.TzOffsetMin));
      var to = HallTime.Clock(HallTime.Local(rv.To, v.TzOffsetMin));
      _reserveText.Text = $"{rv.Guest} · с {from} до {to}. Если это вы — войдите со своим аккаунтом или подойдите к администратору.";
    }
    _rulesPanel.Visible = _pendingRules is not null;
    _loginPanel.Visible = v.Mode == ScreenMode.Free && !noHall && !wifi && _pendingRules is null;
    _infoPanel.Visible = v.Mode is ScreenMode.Service or ScreenMode.Paused or ScreenMode.TimeUp || noHall || wifi;
    _desktopPanel.Visible = v.Mode == ScreenMode.Session;
    ShowPrices(v);
    if (v.Mode != ScreenMode.Free)
    {
      // Следующий гость не должен видеть логин и ПИН предыдущего
      _loginNotice.Text = "";
      if (_login.Text.Length > 0 || _pin.Text.Length > 0)
      {
        _login.Text = "";
        _pin.Text = "";
      }
    }
  }

  /** Часы зала: время кассы плюс пояс зала; пока кассу не видели — часы Windows (ничего по ним не решается) */
  private void UpdateClock()
  {
    var local = _agent.Clock.Synced ? HallTime.Local(_agent.Clock.Now, _tzOffsetMin) : DateTime.Now;
    var t = HallTime.Clock(local);
    var d = HallTime.Date(local);
    if (_time.Text != t) _time.Text = t;
    if (_date.Text != d) _date.Text = d;
  }

  /** Цены по зоне этого компьютера: видны, пока компьютер свободен или время вышло */
  private void ShowPrices(ScreenView v)
  {
    var show = v.Prices.Count > 0 && (v.Mode == ScreenMode.TimeUp || (v.Mode == ScreenMode.Free && !_infoPanel.Visible));
    _priceCard.Visible = show;
    if (!show) return;
    var key = string.Join("|", v.Prices.Select(p => p.Title + "\u0001" + p.Price));
    if (key == _priceKey) return;
    _priceKey = key;
    _priceRows.SuspendLayout();
    _priceRows.Controls.Clear();
    _priceRows.RowStyles.Clear();
    _priceRows.RowCount = v.Prices.Count;
    var w = Theme.ContentWidth;
    _priceRows.ColumnStyles.Clear();
    _priceRows.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, w * 0.58f));
    _priceRows.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, w * 0.42f));
    for (var i = 0; i < v.Prices.Count; i++)
    {
      _priceRows.RowStyles.Add(new RowStyle(SizeType.AutoSize));
      var title = Theme.Label(v.Prices[i].Title, 14, Theme.Muted);
      var price = Theme.Label(v.Prices[i].Price, 14, Theme.Text, FontStyle.Bold);
      title.AutoSize = false;
      title.Size = new Size((int)(w * 0.58f), Theme.Px(30));
      price.AutoSize = false;
      price.Size = new Size((int)(w * 0.42f), Theme.Px(30));
      price.TextAlign = ContentAlignment.MiddleRight;
      title.TextAlign = ContentAlignment.MiddleLeft;
      _priceRows.Controls.Add(title, 0, i);
      _priceRows.Controls.Add(price, 1, i);
    }
    _priceRows.ResumeLayout();
  }

  private void BuildPriceCard()
  {
    _priceCard.BackColor = Theme.Card;
    _priceCard.Padding = new Padding(Theme.Px(36), Theme.Px(22), Theme.Px(36), Theme.Px(24));
    _priceCard.Margin = new Padding(0, Theme.Px(24), 0, 0);
    _priceCard.MinimumSize = new Size(Theme.ContentWidth + Theme.Px(72), 0);
    _priceCard.MaximumSize = new Size(Theme.ContentWidth + Theme.Px(72), 0);
    _priceCard.Controls.Add(Theme.Label("Цены", 16, Theme.Text, FontStyle.Bold));
    _priceCard.Controls.Add(_priceRows);
    _priceCard.Visible = false;
  }

  /** Широкий экран — бренд слева, узкий (учебное окно, маленький монитор) — бренд над карточками */
  private void ApplyLayout()
  {
    var narrow = _stage.Width < Theme.Px(1300);
    if (narrow == _narrow && _brand.Parent is not null) return;
    _narrow = narrow;
    _host.SuspendLayout();
    if (narrow)
    {
      _host.Controls.Remove(_brand);
      _center.Controls.Add(_brand);
      _center.Controls.SetChildIndex(_brand, 0);
      _brand.Padding = new Padding(0);
      _brand.Anchor = AnchorStyles.Left;
      // В небольшом окне места на часы нет: остаются название клуба, имя ПК и связь
      _badge.Visible = false;
      _time.Visible = false;
      _date.Visible = false;
      _club.Font = Theme.F(28, FontStyle.Bold);
      _host.ColumnStyles[0] = new ColumnStyle(SizeType.Absolute, 0);
      _host.ColumnStyles[1] = new ColumnStyle(SizeType.Percent, 100);
    }
    else
    {
      _center.Controls.Remove(_brand);
      _host.Controls.Add(_brand, 0, 0);
      _brand.Padding = new Padding(Theme.Px(110), 0, 0, 0);
      _brand.Anchor = AnchorStyles.Left;
      _badge.Visible = true;
      _time.Visible = true;
      _date.Visible = true;
      _club.Font = Theme.F(44, FontStyle.Bold);
      _host.ColumnStyles[0] = new ColumnStyle(SizeType.Percent, 56);
      _host.ColumnStyles[1] = new ColumnStyle(SizeType.Percent, 44);
    }
    _host.ResumeLayout(true);
  }

  private void Info(string title, string text)
  {
    _infoTitle.Text = title;
    _infoText.Text = text;
  }

  private readonly Button _find = Theme.Button("Найти кассу в сети", primary: false);
  private bool _searching;

  private Button FindButton()
  {
    _find.Height = Theme.Px(38);
    _find.Font = Theme.F(11, FontStyle.Bold);
    _find.Margin = new Padding(0, 0, 0, 6);
    _find.Click += async (_, _) => await FindHallAsync();
    return _find;
  }

  /** Поиск кассы в сети клуба: нашлась одна — подставляем адрес, несколько — показываем, какие */
  private async Task FindHallAsync()
  {
    if (_searching) return;
    _searching = true;
    _find.Enabled = false;
    _find.Text = "Ищем кассу…";
    try
    {
      var found = await HallDiscovery.FindAsync(TimeSpan.FromSeconds(2));
      if (found.Count == 0)
      {
        _pairNotice.ForeColor = Theme.Warn;
        _pairNotice.Text = "Касса в сети не нашлась. Проверьте, что она запущена, или введите адрес вручную.";
        return;
      }
      _address.Text = found[0].Address;
      _pairNotice.ForeColor = Theme.Good;
      _pairNotice.Text = found.Count == 1
        ? $"Нашли кассу «{found[0].Club}» — {found[0].Address}. Введите код из кассы."
        : $"В сети несколько касс: {string.Join(", ", found.Select(f => $"«{f.Club}» {f.Address}"))}. Подставлена первая — проверьте адрес.";
    }
    finally
    {
      _searching = false;
      _find.Enabled = true;
      _find.Text = "Найти кассу в сети";
    }
  }

  private Button PairButton()
  {
    var b = Theme.Button("Подключить");
    b.Click += (_, _) =>
    {
      var code = new string(_code.Text.Where(char.IsDigit).ToArray());
      if (PcSettings.AgentUri(_address.Text) is null) { _pairNotice.Text = "Укажите адрес кассы"; return; }
      if (code.Length != 6) { _pairNotice.Text = "Код — 6 цифр"; return; }
      _pairNotice.ForeColor = Theme.Muted;
      _pairNotice.Text = "Подключаемся…";
      _agent.BeginPairing(_address.Text, code);
      _code.Text = "";
      _pairNotice.ForeColor = Theme.Danger;
    };
    return b;
  }

  /** Гость нажал «Согласен»: вход повторяется с согласием */
  private async Task AcceptRulesAsync()
  {
    if (_pendingRules is not { } p) return;
    var r = await _agent.Login(p.Login, p.Pin, acceptRules: true);
    ResetRules();
    _loginNotice.ForeColor = Theme.Danger;
    _loginNotice.Text = r.Ok ? "" : r.Message ?? "Не получилось — подойдите к администратору";
    _loginPanel.Visible = _view.Mode == ScreenMode.Free;
    _login.Text = "";
    _pin.Text = "";
  }

  private void ResetRules()
  {
    _pendingRules = null;
    _rulesText.Text = "";
    _rulesPanel.Visible = false;
    ShowPrices(_view);
  }

  /** Стереть недописанный вход: логин, ПИН, правила, сообщения. Гость ушёл, не закончив, — следующий не увидит его данные */
  private void ResetLogin()
  {
    ResetRules();
    _login.Text = "";
    _pin.Text = "";
    _loginNotice.Text = "";
    _loginPanel.Visible = _view.Mode == ScreenMode.Free && !_infoPanel.Visible;
  }

  /** Раз в секунду: стереть вход, если гость ничего не делает; погасить монитор свободного ПК и вернуть его, когда нужно */
  private void CheckIdle()
  {
    if (!_kiosk) return;
    var idle = Math.Min(SystemIdle.IdleMs(), Environment.TickCount64 - _touched);
    var pending = _pendingRules is not null || _login.Text.Length > 0 || _pin.Text.Length > 0 || _loginNotice.Text.Length > 0;
    if (pending && _view.Mode == ScreenMode.Free && IdlePolicy.LoginExpired(idle, _view.LoginIdleSec)) ResetLogin();
    if (_monitorOff)
    {
      // Гость тронул мышь — монитор включился сам; или экран перешёл в состояние, где гасить нельзя
      if (IdlePolicy.MonitorMustWake(_view)) SystemIdle.MonitorOn();
      if (IdlePolicy.MonitorMustWake(_view) || idle < 2000) _monitorOff = false;
    }
    else if (IdlePolicy.MonitorShouldSleep(_view, idle))
    {
      SystemIdle.MonitorOff();
      _monitorOff = true;
    }
  }

  private async Task LoginAsync()
  {
    if (_login.Text.Trim().Length == 0 || _pin.Text.Length == 0)
    {
      _loginNotice.Text = "Введите логин и ПИН";
      return;
    }
    _loginButton.Enabled = false;
    _loginNotice.ForeColor = Theme.Muted;
    _loginNotice.Text = "Проверяем…";
    var r = await _agent.Login(_login.Text, _pin.Text);
    _loginButton.Enabled = true;
    // Первый вход (или правила изменились): показываем правила, логин и ПИН ждут согласия здесь, в памяти окна
    if (!r.Ok && r.Code == "RULES_REQUIRED" && _view.RulesText.Length > 0)
    {
      _touched = Environment.TickCount64;
      _pendingRules = (_login.Text, _pin.Text);
      _rulesText.Text = _view.RulesText.Replace("\n", "\r\n");
      _pin.Text = "";
      _loginNotice.Text = "";
      _rulesPanel.Visible = true;
      _loginPanel.Visible = false;
      _priceCard.Visible = false;
      return;
    }
    _loginNotice.ForeColor = Theme.Danger;
    _loginNotice.Text = r.Ok ? "" : r.Message ?? "Не получилось — подойдите к администратору";
    // ПИН не остаётся в поле ни после входа, ни после ошибки; логин после ошибки — чтобы не набирать заново
    _pin.Text = "";
    if (r.Ok) _login.Text = "";
    else _pin.Focus();
  }

  protected override void OnFormClosing(FormClosingEventArgs e)
  {
    // В рабочем режиме экран блокировки не закрыть (Alt+F4 и прочее); выход — только из программы
    if (_kiosk && !_closing && e.CloseReason == CloseReason.UserClosing) e.Cancel = true;
    base.OnFormClosing(e);
  }

  protected override void OnKeyDown(KeyEventArgs e)
  {
    // Выход для администратора: ПИН выхода из кассы. Пока ПИН не задан — с подтверждением (настройка зала)
    if (_kiosk && e.Control && e.Alt && e.Shift && e.KeyCode == Keys.Q && !_askingExit)
    {
      _ = AskExitAsync();
      return;
    }
    base.OnKeyDown(e);
  }

  /** Спросить ПИН и выйти. Вызывается и с клавиатуры окна, и из перехвата, когда окно блокировки скрыто */
  public void RequestAdminExit() => _ = AskExitAsync();

  private async Task AskExitAsync()
  {
    _askingExit = true;
    try
    {
      var choice = _agent.HasExitPin
        ? await ExitForm.AskAsync(_agent)
        : await ConfirmForm.AskAsync("Выйти из программы?", "ПИН выхода в кассе не задан — выйти может любой, кто знает сочетание клавиш. Задайте ПИН: касса → Настройки → «Клуб».", "Выйти")
          ? ExitChoice.Exit
          : ExitChoice.Stay;
      if (choice == ExitChoice.Stay) return;
      // Выход из учётной записи — когда программа закроется (Program.Main)
      if (choice == ExitChoice.SignOut) SignOut.Requested = true;
      _closing = true;
      Application.Exit();
    }
    finally
    {
      _askingExit = false;
    }
  }

  private static FlowLayoutPanel Column() => new()
  {
    FlowDirection = FlowDirection.TopDown,
    WrapContents = false,
    AutoSize = true,
    AutoSizeMode = AutoSizeMode.GrowAndShrink,
    BackColor = Color.Transparent,
    Margin = new Padding(0),
  };

  private static Panel Section(params Control[] items)
  {
    var p = Column();
    p.BackColor = Theme.Card;
    p.Padding = new Padding(Theme.Px(36), Theme.Px(28), Theme.Px(36), Theme.Px(28));
    p.Margin = new Padding(0, Theme.Px(24), 0, 0);
    // Карточка ровно по содержимому: поля и кнопки во всю ширину, текст переносится по той же границе
    p.MinimumSize = new Size(Theme.ContentWidth + Theme.Px(72), 0);
    p.MaximumSize = new Size(Theme.ContentWidth + Theme.Px(72), 0);
    foreach (var c in items)
    {
      if (c is Label l) l.MaximumSize = new Size(Theme.ContentWidth, 0);
    }
    p.Controls.AddRange(items);
    return p;
  }

  private static Label Footer(Label l)
  {
    l.Dock = DockStyle.Bottom;
    l.AutoSize = false;
    l.Height = Theme.Px(22);
    l.TextAlign = ContentAlignment.MiddleCenter;
    return l;
  }

  /** Сцена: тёмный фон с мягким свечением — не плоская заливка */
  private sealed class StagePanel : Panel
  {
    public StagePanel()
    {
      DoubleBuffered = true;
      ResizeRedraw = true;
      BackColor = Theme.Back;
    }

    protected override void OnPaintBackground(PaintEventArgs e)
    {
      var g = e.Graphics;
      var r = ClientRectangle;
      if (r.Width < 2 || r.Height < 2) return;
      using (var lg = new System.Drawing.Drawing2D.LinearGradientBrush(r, Color.FromArgb(10, 14, 24), Color.FromArgb(17, 25, 46), 35f))
        g.FillRectangle(lg, r);
      // Свечение акцентным цветом слева внизу — под часами
      using var path = new System.Drawing.Drawing2D.GraphicsPath();
      var gw = (int)(r.Width * 0.7);
      var gh = (int)(r.Height * 0.9);
      path.AddEllipse(-gw / 4, r.Height - gh / 2, gw, gh);
      using var pg = new System.Drawing.Drawing2D.PathGradientBrush(path)
      {
        CenterColor = Color.FromArgb(34, Theme.Accent),
        SurroundColors = [Color.FromArgb(0, Theme.Accent)],
      };
      g.FillRectangle(pg, r);
    }
  }

  /** Знак клуба: скруглённый квадрат с первой буквой названия или логотип — у клуба с фирменным стилем */
  private sealed class Badge : Control
  {
    private string _letter = "T";
    private Bitmap? _logo;

    public Badge()
    {
      SetStyle(ControlStyles.SupportsTransparentBackColor | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
      BackColor = Color.Transparent;
    }

    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public string Letter
    {
      get => _letter;
      set
      {
        if (_letter == value) return;
        _letter = value;
        Invalidate();
      }
    }

    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public Bitmap? Logo
    {
      get => _logo;
      set
      {
        if (_logo != value) _logo?.Dispose();
        _logo = value;
        Invalidate();
      }
    }

    protected override void Dispose(bool disposing)
    {
      if (disposing) _logo?.Dispose();
      base.Dispose(disposing);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
      var g = e.Graphics;
      if (_logo is not null)
      {
        g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
        g.PixelOffsetMode = System.Drawing.Drawing2D.PixelOffsetMode.HighQuality;
        g.DrawImage(_logo, ClientRectangle);
        return;
      }
      g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
      var r = new Rectangle(0, 0, Width - 1, Height - 1);
      using var path = new System.Drawing.Drawing2D.GraphicsPath();
      var d = Math.Max(8, Height / 3);
      path.AddArc(r.X, r.Y, d, d, 180, 90);
      path.AddArc(r.Right - d, r.Y, d, d, 270, 90);
      path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
      path.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
      path.CloseFigure();
      using (var b = new System.Drawing.Drawing2D.LinearGradientBrush(r, Theme.BadgeFrom, Theme.BadgeTo, 45f))
        g.FillPath(b, path);
      using var f = new Font(Theme.FontName, Height * 0.42f, FontStyle.Bold, GraphicsUnit.Pixel);
      TextRenderer.DrawText(g, _letter, f, r, Theme.OnAccent, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
    }
  }
}
