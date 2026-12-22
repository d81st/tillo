using TilloPc.Core;

namespace TilloPc.App;

/**
 * Окошко в углу во время сессии: сколько осталось (без лимита — на сколько наиграно), кто играет, кнопка «Закончить» у гостя с аккаунтом.
 * За 5 минут до конца становится жёлтым, за минуту — красным.
 */
internal sealed class TimerForm : Form
{
  private readonly Label _who = Theme.Label("", 10, Theme.Muted);
  private readonly Label _time = Theme.Label("", 24, style: FontStyle.Bold);
  private readonly Label _link = Theme.Label("", 9, Theme.Warn);
  private readonly Button _finish = new()
  {
    Text = "Закончить",
    Font = Theme.F(9, FontStyle.Bold),
    FlatStyle = FlatStyle.Flat,
    FlatAppearance = { BorderSize = 0 },
    BackColor = Theme.Field,
    ForeColor = Theme.Text,
    Size = new Size(Theme.Px(92), Theme.Px(28)),
    Cursor = Cursors.Hand,
  };

  private readonly Button _games = new()
  {
    Text = "Игры",
    Font = Theme.F(9, FontStyle.Bold),
    FlatStyle = FlatStyle.Flat,
    FlatAppearance = { BorderSize = 0 },
    BackColor = Theme.Field,
    ForeColor = Theme.Text,
    Size = new Size(Theme.Px(92), Theme.Px(28)),
    Cursor = Cursors.Hand,
  };

  private readonly Button _call = new()
  {
    Text = "Позвать",
    Font = Theme.F(9, FontStyle.Bold),
    FlatStyle = FlatStyle.Flat,
    FlatAppearance = { BorderSize = 0 },
    BackColor = Theme.Field,
    ForeColor = Theme.Text,
    Size = new Size(Theme.Px(92), Theme.Px(28)),
    Cursor = Cursors.Hand,
  };

  /** Гость зовёт администратора */
  public event Action? CallRequested;
  public event Action? FinishRequested;
  /** Гость хочет открыть окно «Игры» снова */
  public event Action? GamesRequested;

  public TimerForm()
  {
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    TopMost = true;
    StartPosition = FormStartPosition.Manual;
    Size = new Size(Theme.Px(290), Theme.Px(128));
    BackColor = Theme.Card;
    Opacity = 0.94;
    Padding = new Padding(Theme.Px(14), Theme.Px(8), Theme.Px(14), Theme.Px(8));
    _who.Location = new Point(Theme.Px(14), Theme.Px(8));
    _time.Location = new Point(Theme.Px(12), Theme.Px(28));
    _link.Location = new Point(Theme.Px(14), Theme.Px(70));
    _games.Location = new Point(Theme.Px(14), Theme.Px(92));
    _finish.Location = new Point(Theme.Px(144), Theme.Px(92));
    _finish.Click += (_, _) => FinishRequested?.Invoke();
    _call.Click += (_, _) => CallRequested?.Invoke();
    _games.Click += (_, _) => GamesRequested?.Invoke();
    Controls.AddRange([_who, _time, _link, _games, _finish, _call]);
  }

  /** Окошко не забирает фокус у игры */
  protected override bool ShowWithoutActivation => true;

  protected override void OnFormClosing(FormClosingEventArgs e)
  {
    // Alt+F4 по таймеру не должен снимать остаток времени с экрана
    if (e.CloseReason == CloseReason.UserClosing) e.Cancel = true;
    base.OnFormClosing(e);
  }

  protected override CreateParams CreateParams
  {
    get
    {
      const int WS_EX_TOOLWINDOW = 0x80, WS_EX_NOACTIVATE = 0x08000000, WS_EX_TOPMOST = 0x8;
      var cp = base.CreateParams;
      cp.ExStyle |= WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST;
      return cp;
    }
  }

  /** Поставить в правый верхний угол области */
  public void PlaceAt(Rectangle area) => Location = new Point(area.Right - Width - Theme.Px(16), area.Top + Theme.Px(16));

  public void Render(ScreenView v, bool hasGames = false)
  {
    _games.Visible = hasGames;
    Height = Theme.Px(128);
    // Кнопки в ряд: «Игры», «Закончить» (у гостя с аккаунтом) и «Позвать» — поровну на всю ширину окошка
    var buttons = new[] { (Button?)(hasGames ? _games : null), v.Account ? _finish : null, _call }.Where(b => b is not null).Select(b => b!).ToList();
    var gap = Theme.Px(6);
    var width = (Width - Theme.Px(28) - gap * (buttons.Count - 1)) / buttons.Count;
    for (var i = 0; i < buttons.Count; i++)
    {
      buttons[i].Width = width;
      buttons[i].Location = new Point(Theme.Px(14) + i * (width + gap), Theme.Px(92));
    }
    _call.Enabled = v.Call == "";
    _call.Text = v.Call switch { "wait" => "Зовём…", "coming" => "Идёт", _ => "Позвать" };
    _who.Text = v.Guest.Length > 0 ? $"{v.PcName} · {v.Guest}" : v.PcName;
    _time.Text = v.RemainingMs is { } ms ? Theme.Clock(ms) : v.Spent is { } sum ? Theme.Sum(sum.Sum) : "Без лимита";
    // Без лимита: под суммой — сколько играет. Нет связи с кассой — сумма остаётся последней известной, об этом и пишем
    var played = v.Spent is { } p ? $"играете {Theme.Duration(p.Minutes * 60_000L)}" : "";
    _link.ForeColor = v.Online ? Theme.Muted : Theme.Warn;
    _link.Text = v.Online ? played : "нет связи с кассой";
    _finish.Visible = v.Account;
    BackColor = v.Warning switch
    {
      TimeWarning.OneMinute => Color.FromArgb(127, 29, 29),
      TimeWarning.FiveMinutes => Color.FromArgb(120, 74, 6),
      _ => Theme.Card,
    };
  }
}

/** Всплывающее сообщение поверх всего: предупреждение о времени, сообщение администратора, ответ кассы */
internal sealed class NoticeForm : Form
{
  public NoticeForm(string title, string text, Color accent, TimeSpan? autoClose = null)
  {
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    TopMost = true;
    StartPosition = FormStartPosition.CenterScreen;
    BackColor = Theme.Card;
    AutoSize = true;
    AutoSizeMode = AutoSizeMode.GrowAndShrink;
    Padding = new Padding(Theme.Px(32), Theme.Px(24), Theme.Px(32), Theme.Px(24));
    var col = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false, BackColor = Color.Transparent };
    var t = Theme.Label(title, 20, accent, FontStyle.Bold);
    var b = Theme.Label(text, 14);
    b.MaximumSize = new Size(Theme.ContentWidth + Theme.Px(112), 0);
    var ok = Theme.Button("Понятно");
    ok.Width = Theme.Px(200);
    ok.Click += (_, _) => Close();
    col.Controls.AddRange([t, b, ok]);
    col.Location = new Point(Padding.Left, Padding.Top);
    Controls.Add(col);
    AcceptButton = ok;
    if (autoClose is { } after)
    {
      var timer = new System.Windows.Forms.Timer { Interval = (int)after.TotalMilliseconds };
      timer.Tick += (_, _) => { timer.Dispose(); Close(); };
      timer.Start();
    }
  }

  /** Показать без перехвата фокуса у игры */
  public static void Toast(string title, string text, Color accent)
  {
    var f = new NoticeForm(title, text, accent, TimeSpan.FromSeconds(6)) { StartPosition = FormStartPosition.Manual };
    f.Load += (_, _) =>
    {
      var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 720);
      f.Location = new Point(area.Left + (area.Width - f.Width) / 2, area.Top + Theme.Px(40));
    };
    f.Show();
  }

  protected override bool ShowWithoutActivation => true;
}

/**
 * Вопрос «да / нет» поверх всего — в той же теме, что и экран. Не держит окно программы: ответ приходит задачей,
 * таймер и связь с кассой работают, пока гость думает. Через минуту без ответа — «нет».
 */
internal sealed class ConfirmForm : Form
{
  private readonly TaskCompletionSource<bool> _answer = new();

  private ConfirmForm(string title, string text, string yes)
  {
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    TopMost = true;
    StartPosition = FormStartPosition.CenterScreen;
    BackColor = Theme.Card;
    AutoSize = true;
    AutoSizeMode = AutoSizeMode.GrowAndShrink;
    Padding = new Padding(Theme.Px(32), Theme.Px(24), Theme.Px(32), Theme.Px(24));
    KeyPreview = true;
    var col = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false, BackColor = Color.Transparent };
    var t = Theme.Label(title, 20, Theme.Text, FontStyle.Bold);
    var b = Theme.Label(text, 14, Theme.Muted);
    b.MaximumSize = new Size(Theme.ContentWidth, 0);
    var row = new FlowLayoutPanel { AutoSize = true, WrapContents = false, BackColor = Color.Transparent, Margin = new Padding(0, 8, 0, 0) };
    var ok = Theme.Button(yes);
    ok.Width = Theme.Px(220);
    ok.Margin = new Padding(0, 0, 8, 0);
    var no = Theme.Button("Нет", primary: false);
    no.Width = Theme.Px(220);
    no.Margin = new Padding(0);
    ok.Click += (_, _) => Answer(true);
    no.Click += (_, _) => Answer(false);
    row.Controls.AddRange([ok, no]);
    col.Controls.AddRange([t, b, row]);
    col.Location = new Point(Padding.Left, Padding.Top);
    Controls.Add(col);
    CancelButton = no;
    var timeout = new System.Windows.Forms.Timer { Interval = 60_000 };
    timeout.Tick += (_, _) => { timeout.Dispose(); Answer(false); };
    timeout.Start();
    FormClosed += (_, _) => _answer.TrySetResult(false);
  }

  private void Answer(bool yes)
  {
    _answer.TrySetResult(yes);
    Close();
  }

  public static Task<bool> AskAsync(string title, string text, string yes)
  {
    var f = new ConfirmForm(title, text, yes);
    f.Show();
    f.Activate();
    return f._answer.Task;
  }
}
