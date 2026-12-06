using QRCoder;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Гость пополняет баланс сам: логин, ПИН и сумма → касса присылает ссылку на оплату → QR-код.
 * Гость платит в приложении Click или Payme; деньги касса зачислит сама, когда сайт сообщит об оплате.
 */
internal sealed class TopupForm : Form
{
  private static readonly long[] Presets = [10_000, 20_000, 50_000, 100_000];
  private readonly PcAgent _agent;
  private readonly TextBox _login = Theme.Input("Логин");
  private readonly TextBox _pin = Theme.Input("ПИН", secret: true);
  private readonly TextBox _amount = Theme.Input("Сумма, сум");
  private readonly Label _notice = Theme.Label("", 12, Theme.Danger);
  private readonly Button _go = Theme.Button("Получить QR для оплаты");
  private readonly FlowLayoutPanel _form = Col();
  private readonly FlowLayoutPanel _qr = Col();

  public TopupForm(PcAgent agent, string login, string pin, int idleSec = 60)
  {
    _agent = agent;
    Text = "Пополнить баланс";
    FormBorderStyle = FormBorderStyle.None;
    StartPosition = FormStartPosition.CenterScreen;
    TopMost = true;
    ShowInTaskbar = false;
    BackColor = Theme.Card;
    AutoSize = true;
    AutoSizeMode = AutoSizeMode.GrowAndShrink;
    Padding = new Padding(Theme.Px(36), Theme.Px(28), Theme.Px(36), Theme.Px(28));
    _login.Text = login;
    _pin.Text = pin;
    _amount.Text = "50000";

    var presets = new FlowLayoutPanel { AutoSize = true, BackColor = Color.Transparent, Margin = new Padding(0, 4, 0, 4) };
    foreach (var p in Presets)
    {
      var b = Theme.Button(Theme.Sum(p), primary: false);
      b.Width = Theme.Px(152);
      b.Height = Theme.Px(38);
      b.Font = Theme.F(11, FontStyle.Bold);
      b.Margin = new Padding(0, 0, 8, 8);
      b.Click += (_, _) => _amount.Text = p.ToString();
      presets.Controls.Add(b);
    }
    presets.MaximumSize = new Size(Theme.ContentWidth, 0);
    _go.Click += async (_, _) => await AskAsync();
    var cancel = Theme.Button("Отмена", primary: false);
    cancel.Click += (_, _) => Close();
    _form.Controls.AddRange([
      Theme.Label("Пополнить баланс", 22, style: FontStyle.Bold),
      Theme.Label("Оплата в приложении Click или Payme по QR-коду", 12, Theme.Muted),
      _login, _pin, presets, _amount, _go, cancel, _notice,
    ]);
    _qr.Visible = false;
    var root = Col();
    root.Controls.AddRange([_form, _qr]);
    root.Location = new Point(Padding.Left, Padding.Top);
    Controls.Add(root);
    // Длинный ответ кассы переносится по ширине окна, а не вылезает за него
    _notice.MaximumSize = new Size(Theme.ContentWidth, 0);
    // Гость начал пополнять и ушёл: форма с логином и ПИН закрывается сама (экран с QR живёт дольше — гость платит с телефона)
    var touched = Environment.TickCount64;
    foreach (var box in new[] { _login, _pin, _amount }) box.TextChanged += (_, _) => touched = Environment.TickCount64;
    var idle = new System.Windows.Forms.Timer { Interval = 1000 };
    idle.Tick += (_, _) =>
    {
      if (_form.Visible && IdlePolicy.LoginExpired(Math.Min(SystemIdle.IdleMs(), Environment.TickCount64 - touched), idleSec)) Close();
    };
    idle.Start();
    FormClosed += (_, _) => idle.Dispose();
    // Окно закрывает экран блокировки целиком (название клуба не торчит из-под него)
    MinimumSize = new Size(Theme.ContentWidth + Padding.Horizontal, Math.Min(Theme.Px(760), (Screen.PrimaryScreen?.WorkingArea.Height ?? 1080) - Theme.Px(20)));
  }

  /** Сторона QR-кода: 300 точек, но не больше трети высоты экрана — на мониторах с большим масштабом окно должно помещаться */
  private static int QrSide() => Math.Min(Theme.Px(300), (Screen.PrimaryScreen?.WorkingArea.Height ?? 1080) / 3);

  private async Task AskAsync()
  {
    var digits = new string(_amount.Text.Where(char.IsDigit).ToArray());
    if (_login.Text.Trim().Length == 0 || _pin.Text.Length == 0) { _notice.Text = "Введите логин и ПИН"; return; }
    if (!long.TryParse(digits, out var amount) || amount < 1000 || amount > 10_000_000) { _notice.Text = "Сумма — от 1 000 до 10 000 000 сум"; return; }
    _go.Enabled = false;
    _notice.ForeColor = Theme.Muted;
    _notice.Text = "Готовим ссылку на оплату…";
    var r = await _agent.Topup(_login.Text, _pin.Text, amount);
    _go.Enabled = true;
    _notice.ForeColor = Theme.Danger;
    if (!r.Ok || string.IsNullOrEmpty(r.PayUrl))
    {
      _notice.Text = r.Message ?? "Не получилось — подойдите к администратору";
      return;
    }
    ShowQr(r.PayUrl, r.Amount ?? amount, r.ExpiresAt);
  }

  private void ShowQr(string url, long amount, long? expiresAt)
  {
    using var gen = new QRCodeGenerator();
    using var data = gen.CreateQrCode(url, QRCodeGenerator.ECCLevel.M);
    var png = new PngByteQRCode(data).GetGraphic(10, [15, 23, 42], [255, 255, 255]);
    var image = Image.FromStream(new MemoryStream(png));
    var box = new PictureBox { Image = image, SizeMode = PictureBoxSizeMode.Zoom, Size = new Size(QrSide(), QrSide()), Margin = new Padding(0, Theme.Px(12), 0, Theme.Px(12)) };
    var done = Theme.Button("Готово");
    done.Click += (_, _) => Close();
    var until = expiresAt is { } e ? $" Ссылка действует до {DateTimeOffset.FromUnixTimeMilliseconds(e).ToLocalTime():HH:mm}." : "";
    var hint = Theme.Label($"Отсканируйте камерой телефона или в приложении Click / Payme.{until} Деньги придут на баланс сами — через минуту после оплаты.", 12, Theme.Muted);
    hint.MaximumSize = new Size(Theme.ContentWidth, 0);
    _qr.Controls.AddRange([Theme.Label($"К оплате {Theme.Sum(amount)}", 22, style: FontStyle.Bold), box, hint, done]);
    _form.Visible = false;
    _qr.Visible = true;
    // Через 10 минут окно закрывается само — чтобы QR не висел перед следующим гостем
    var timer = new System.Windows.Forms.Timer { Interval = 10 * 60_000 };
    timer.Tick += (_, _) => { timer.Dispose(); Close(); };
    timer.Start();
  }

  private static FlowLayoutPanel Col() => new()
  {
    FlowDirection = FlowDirection.TopDown,
    WrapContents = false,
    AutoSize = true,
    AutoSizeMode = AutoSizeMode.GrowAndShrink,
    BackColor = Color.Transparent,
  };
}
