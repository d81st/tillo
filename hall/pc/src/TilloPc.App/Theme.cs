namespace TilloPc.App;

/** Цвета и шрифты экрана — тёмная тема: в зале темно, яркий экран блокировки слепит */
internal static class Theme
{
  public static readonly Color Back = Color.FromArgb(11, 15, 25);
  public static readonly Color Card = Color.FromArgb(22, 29, 44);
  public static readonly Color Field = Color.FromArgb(32, 41, 60);
  public static readonly Color Text = Color.FromArgb(241, 245, 249);
  public static readonly Color Muted = Color.FromArgb(148, 163, 184);
  public static readonly Color Accent = Color.FromArgb(34, 197, 94);
  public static readonly Color Warn = Color.FromArgb(245, 158, 11);
  public static readonly Color Danger = Color.FromArgb(239, 68, 68);

  public const string FontName = "Segoe UI";

  /** Ширина содержимого карточки: поля и кнопки во всю ширину, заголовки помещаются в одну строку */
  public const int ContentWidth = 448;

  public static Font F(float size, FontStyle style = FontStyle.Regular) => new(FontName, size, style, GraphicsUnit.Point);

  public static Label Label(string text, float size, Color? color = null, FontStyle style = FontStyle.Regular) => new()
  {
    Text = text,
    AutoSize = true,
    Font = F(size, style),
    ForeColor = color ?? Text,
    BackColor = Color.Transparent,
    Margin = new Padding(0, 4, 0, 4),
  };

  public static TextBox Input(string placeholder, bool secret = false) => new()
  {
    PlaceholderText = placeholder,
    UseSystemPasswordChar = secret,
    Font = F(14),
    BackColor = Field,
    ForeColor = Text,
    BorderStyle = BorderStyle.FixedSingle,
    Width = ContentWidth,
    Margin = new Padding(0, 6, 0, 6),
  };

  public static Button Button(string text, bool primary = true) => new()
  {
    Text = text,
    Font = F(13, FontStyle.Bold),
    BackColor = primary ? Accent : Field,
    ForeColor = primary ? Color.FromArgb(5, 46, 22) : Text,
    FlatStyle = FlatStyle.Flat,
    FlatAppearance = { BorderSize = 0 },
    Height = 46,
    Width = ContentWidth,
    Margin = new Padding(0, 10, 0, 4),
    Cursor = Cursors.Hand,
  };

  /** Остаток времени: «1:05:09», «4:59» */
  public static string Clock(long ms)
  {
    var t = TimeSpan.FromMilliseconds(Math.Max(0, ms + 999));
    return t.TotalHours >= 1 ? $"{(int)t.TotalHours}:{t.Minutes:00}:{t.Seconds:00}" : $"{t.Minutes}:{t.Seconds:00}";
  }

  /** «1 ч 5 мин», «42 мин» */
  public static string Duration(long ms)
  {
    var min = (long)Math.Ceiling(ms / 60_000.0);
    return min >= 60 ? $"{min / 60} ч{(min % 60 > 0 ? $" {min % 60} мин" : "")}" : $"{min} мин";
  }

  /** «50 000 сум» */
  public static string Sum(long amount) => amount.ToString("N0", System.Globalization.CultureInfo.InvariantCulture).Replace(',', ' ') + " сум";
}
