namespace TilloPc.App;

/** Цвета и шрифты экрана — тёмная тема: в зале темно, яркий экран блокировки слепит */
internal static class Theme
{
  public static readonly Color Back = Color.FromArgb(11, 15, 25);
  public static readonly Color Card = Color.FromArgb(22, 29, 44);
  public static readonly Color Field = Color.FromArgb(32, 41, 60);
  public static readonly Color Text = Color.FromArgb(241, 245, 249);
  public static readonly Color Muted = Color.FromArgb(148, 163, 184);
  /** «Хорошо», «на связи» — зелёный при любом виде клуба */
  public static readonly Color Good = Color.FromArgb(34, 197, 94);
  /** Цвет кнопок и знака: свой у клуба с фирменным стилем, иначе зелёный. OnAccent — надпись на нём */
  public static Color Accent { get; private set; } = Good;
  public static Color OnAccent { get; private set; } = Color.FromArgb(5, 46, 22);
  public static readonly Color Warn = Color.FromArgb(245, 158, 11);
  public static readonly Color Danger = Color.FromArgb(239, 68, 68);

  public const string FontName = "Segoe UI";

  /** Ширина содержимого карточки: поля и кнопки во всю ширину, заголовки помещаются в одну строку */
  public static int ContentWidth => Px(448);

  /**
   * Масштаб экрана этого компьютера (Windows: 100 %, 125 %, 150 %, 175 %…). Шрифты в пунктах растут сами, а размеры в точках — нет:
   * без пересчёта подсказка в поле и кнопки не помещаются на экранах с масштабом. Все размеры окон — через Px.
   */
  public static float Scale { get; } = Math.Max(1f, ReadDpi() / 96f);

  public static int Px(int v) => (int)Math.Round(v * Scale);

  private static int ReadDpi()
  {
    try
    {
      using var probe = new Control();
      return probe.DeviceDpi;
    }
    catch (Exception e) when (e is InvalidOperationException or PlatformNotSupportedException)
    {
      return 96;
    }
  }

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

  /** Переход цвета на знаке */
  public static Color BadgeFrom => Accent == Good ? Color.FromArgb(52, 211, 110) : Accent;
  public static Color BadgeTo => Accent == Good ? Color.FromArgb(21, 128, 61) : ControlPaint.Dark(Accent, 0.1f);

  /** Сменить цвет клуба («#rrggbb»; null или непонятный — обычный). false — он и так такой */
  public static bool SetAccent(string? hex)
  {
    var own = hex is { Length: 7 } && hex[0] == '#' && int.TryParse(hex.AsSpan(1), System.Globalization.NumberStyles.AllowHexSpecifier, System.Globalization.CultureInfo.InvariantCulture, out var rgb)
      ? Color.FromArgb(255, (rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255)
      : (Color?)null;
    if (Accent == (own ?? Good)) return false;
    Accent = own ?? Good;
    OnAccent = own is null ? Color.FromArgb(5, 46, 22) : Color.White;
    return true;
  }

  /** Перекрасить главные кнопки уже открытого окна */
  public static void Repaint(Control root)
  {
    foreach (Control c in root.Controls)
    {
      if (c is Button { Tag: Primary }) (c.BackColor, c.ForeColor) = (Accent, OnAccent);
      Repaint(c);
    }
  }

  private const string Primary = "primary";

  public static Button Button(string text, bool primary = true) => new()
  {
    Tag = primary ? Primary : null,
    Text = text,
    Font = F(13, FontStyle.Bold),
    BackColor = primary ? Accent : Field,
    ForeColor = primary ? OnAccent : Text,
    FlatStyle = FlatStyle.Flat,
    FlatAppearance = { BorderSize = 0 },
    Height = Px(46),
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
