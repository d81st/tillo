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
  private readonly Label _club = Theme.Label("", 40, style: FontStyle.Bold);
  private readonly Label _pc = Theme.Label("", 20, Theme.Muted);
  private readonly Label _link = Theme.Label("", 11, Theme.Muted);
  private readonly FlowLayoutPanel _center = Column();
  private readonly Panel _pairPanel;
  private readonly Panel _loginPanel;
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
  private bool _closing;
  private bool _askingExit;
  /** Внизу экрана: без ПИНа выхода — предупреждение администратору; с ПИНом — только название программы */
  private readonly Label _footer = Theme.Label("Tillo", 9, Color.FromArgb(51, 65, 85));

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

    _loginButton.Click += async (_, _) => await LoginAsync();
    _pin.KeyDown += async (_, e) => { if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; await LoginAsync(); } };
    var topup = Theme.Button("Пополнить баланс", primary: false);
    topup.Click += (_, _) => TopupRequested?.Invoke(_login.Text, _pin.Text);
    _loginPanel = Section(
      Theme.Label("Компьютер свободен", 26, style: FontStyle.Bold),
      Theme.Label("Время включит администратор. Есть аккаунт — войдите сами:", 13, Theme.Muted),
      _login, _pin, _loginButton, topup, _loginNotice);

    _infoPanel = Section(_infoTitle, _infoText);
    _desktopPanel = Section(
      Theme.Label("Экран открыт — гость играет", 24, style: FontStyle.Bold),
      Theme.Label("Так выглядит рабочий стол в учебном режиме. Остаток времени — в окошке в углу.", 13, Theme.Muted));

    var header = Column();
    header.Controls.AddRange([_club, _pc, _link]);
    _center.Controls.AddRange([header, _pairPanel, _loginPanel, _infoPanel, _desktopPanel]);
    var host = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 3, RowCount = 3, BackColor = Theme.Back };
    host.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
    host.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
    host.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 50));
    host.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
    host.RowStyles.Add(new RowStyle(SizeType.AutoSize));
    host.RowStyles.Add(new RowStyle(SizeType.Percent, 50));
    host.Controls.Add(_center, 1, 1);
    _stage.Controls.Add(host);
    if (kiosk) _stage.Controls.Add(Footer(_footer));
    Controls.Add(_stage);
    PlaceStage();
    Resize += (_, _) => PlaceStage();
    if (kiosk)
    {
      // Монитор подключили или отключили, сменили разрешение: экран снова закрывает все мониторы, содержимое — на основном
      Microsoft.Win32.SystemEvents.DisplaySettingsChanged += OnDisplayChanged;
      FormClosed += (_, _) => Microsoft.Win32.SystemEvents.DisplaySettingsChanged -= OnDisplayChanged;
    }
  }

  /** Сцена с содержимым. Экран закрывает все мониторы сразу, но по центру всей области оказался бы стык между мониторами — */
  private readonly Panel _stage = new() { BackColor = Theme.Back };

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

  /** Нарисовать снимок экрана */
  public void Render(ScreenView v)
  {
    _club.Text = v.Club.Length > 0 ? v.Club : "Tillo";
    _footer.Text = _agent.HasExitPin ? "Tillo" : "Tillo · выход для администратора не защищён: задайте ПИН выхода в кассе (Настройки → «Клуб»)";
    _footer.ForeColor = _agent.HasExitPin ? Color.FromArgb(51, 65, 85) : Theme.Warn;
    _pc.Text = v.PcName.Length > 0 ? v.PcName : (v.Mode == ScreenMode.NotPaired ? "Компьютер не подключён" : "");
    _link.Text = v.Mode == ScreenMode.NotPaired ? "" : v.Online ? "● на связи с кассой" : "● нет связи с кассой";
    _link.ForeColor = v.Online ? Theme.Accent : Theme.Warn;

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
        Info("Пауза", $"Время стоит{(v.RemainingMs is { } r ? $", осталось {Theme.Duration(r)}" : "")}. Продолжит администратор.");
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
    _loginPanel.Visible = v.Mode == ScreenMode.Free && !noHall && !wifi;
    _infoPanel.Visible = v.Mode is ScreenMode.Service or ScreenMode.Paused or ScreenMode.TimeUp || noHall || wifi;
    _desktopPanel.Visible = v.Mode == ScreenMode.Session;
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
      _pairNotice.ForeColor = Theme.Accent;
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
}
