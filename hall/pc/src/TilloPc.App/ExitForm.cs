using TilloPc.Core;

namespace TilloPc.App;

/** Что выбрал администратор: остаться, выйти на рабочий стол или выйти из учётной записи Windows (сменить пользователя) */
internal enum ExitChoice
{
  Stay,
  Exit,
  SignOut,
}

/**
 * Выход из программы для администратора (Ctrl+Alt+Shift+Q на экране блокировки): ПИН выхода, заданный в кассе
 * (Настройки → «Клуб»). Проверка — на самом ПК, работает и без связи с кассой. Гость ПИН не знает — выйти не может.
 * «Выйти и сменить пользователя» — к экрану входа Windows: так администратор попадает в свою учётную запись,
 * когда компьютер сам входит в учётную запись гостя (выход из системы гостю запрещён, а программе — нет).
 */
internal sealed class ExitForm : Form
{
  private readonly PcAgent _agent;
  private readonly TextBox _pin = Theme.Input("ПИН выхода", secret: true);
  private readonly Label _notice = Theme.Label("", 12, Theme.Danger);
  private readonly TaskCompletionSource<ExitChoice> _answer = new();

  private ExitForm(PcAgent agent)
  {
    _agent = agent;
    FormBorderStyle = FormBorderStyle.None;
    ShowInTaskbar = false;
    TopMost = true;
    StartPosition = FormStartPosition.CenterScreen;
    BackColor = Theme.Card;
    AutoSize = true;
    AutoSizeMode = AutoSizeMode.GrowAndShrink;
    Padding = new Padding(Theme.Px(36), Theme.Px(28), Theme.Px(36), Theme.Px(28));
    var col = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, WrapContents = false, BackColor = Color.Transparent };
    var hint = Theme.Label("Для администратора: ПИН выхода из кассы (Настройки → «Клуб»).", 12, Theme.Muted);
    hint.MaximumSize = new Size(Theme.ContentWidth, 0);
    _notice.MaximumSize = new Size(Theme.ContentWidth, 0);
    _pin.MaxLength = 8;
    var ok = Theme.Button("Выйти из программы");
    var signOut = Theme.Button("Выйти и сменить пользователя", primary: false);
    var cancel = Theme.Button("Отмена", primary: false);
    ok.Click += (_, _) => Check(ExitChoice.Exit);
    signOut.Click += (_, _) => Check(ExitChoice.SignOut);
    cancel.Click += (_, _) => Answer(ExitChoice.Stay);
    _pin.KeyDown += (_, e) =>
    {
      if (e.KeyCode == Keys.Enter) { e.SuppressKeyPress = true; Check(ExitChoice.Exit); }
      if (e.KeyCode == Keys.Escape) { e.SuppressKeyPress = true; Answer(ExitChoice.Stay); }
    };
    col.Controls.AddRange([Theme.Label("Выход из программы", 22, style: FontStyle.Bold), hint, _pin, ok, signOut, cancel, _notice]);
    col.Location = new Point(Padding.Left, Padding.Top);
    Controls.Add(col);
    // Окно забыли открытым — через минуту закрывается само
    var timeout = new System.Windows.Forms.Timer { Interval = 60_000 };
    timeout.Tick += (_, _) => { timeout.Dispose(); Answer(ExitChoice.Stay); };
    timeout.Start();
    FormClosed += (_, _) => _answer.TrySetResult(ExitChoice.Stay);
    Shown += (_, _) => _pin.Focus();
  }

  private void Check(ExitChoice want)
  {
    var r = _agent.TryExit(_pin.Text);
    _pin.Text = "";
    if (r.Ok) Answer(want);
    else _notice.Text = r.Message ?? "Неверный ПИН";
  }

  private void Answer(ExitChoice choice)
  {
    _answer.TrySetResult(choice);
    Close();
  }

  /** Спросить ПИН; Stay — отмена или неверный ПИН */
  public static Task<ExitChoice> AskAsync(PcAgent agent)
  {
    var f = new ExitForm(agent);
    f.Show();
    f.Activate();
    return f._answer.Task;
  }
}
