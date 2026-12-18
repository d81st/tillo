using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Окно «Игры»: с началом сессии гость видит игры клуба, установленные на этом компьютере, и запускает любую
 * одним нажатием. Обложки — из библиотеки Steam, иначе значок программы, иначе буквы названия. Поиск и жанры сверху.
 * Окно обычное: его можно свернуть и открыть снова кнопкой «Игры» в окошке с остатком времени.
 */
internal sealed class GamesForm : Form
{
  private static int TileW => Theme.Px(168);
  private static int CoverH => Theme.Px(224);
  private readonly TextBox _search = Theme.Input("Поиск игры");
  private readonly FlowLayoutPanel _cats = new() { AutoSize = true, WrapContents = true, BackColor = Color.Transparent, Margin = new Padding(0, 8, 0, 0) };
  private readonly FlowLayoutPanel _tiles = new() { AutoScroll = true, BackColor = Color.Transparent, Padding = new Padding(4) };
  private readonly Dictionary<int, (Image? Image, bool Icon)> _covers = [];
  private IReadOnlyList<GameEntry> _games = [];
  private GameLibrary? _library;
  private string _category = "";

  /** Гость запустил игру (номер из списка кассы) — для отчёта «какие игры запускают» */
  public event Action<int>? Launched;

  public GamesForm()
  {
    Text = "Игры";
    StartPosition = FormStartPosition.CenterScreen;
    FormBorderStyle = FormBorderStyle.FixedSingle;
    MaximizeBox = false;
    BackColor = Theme.Back;
    // Окно не больше рабочей области экрана: на мониторах с масштабом 150–175 % логический экран меньше 1120×720
    var area = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1920, 1080);
    ClientSize = new Size(Math.Min(Theme.Px(1120), area.Width - Theme.Px(40)), Math.Min(Theme.Px(720), area.Height - Theme.Px(80)));
    var title = Theme.Label("Игры", 22, style: FontStyle.Bold);
    title.Location = new Point(Theme.Px(28), Theme.Px(20));
    _search.Location = new Point(Theme.Px(28), Theme.Px(70));
    _search.Width = Theme.Px(360);
    _search.TextChanged += (_, _) => Fill();
    var hide = Theme.Button("Свернуть", primary: false);
    hide.Width = Theme.Px(160);
    hide.Location = new Point(ClientSize.Width - hide.Width - Theme.Px(28), Theme.Px(20));
    hide.Anchor = AnchorStyles.Top | AnchorStyles.Right;
    hide.Click += (_, _) => Hide();
    _cats.Location = new Point(Theme.Px(410), Theme.Px(70));
    _cats.MaximumSize = new Size(ClientSize.Width - Theme.Px(440), Theme.Px(90));
    _tiles.Location = new Point(Theme.Px(24), Theme.Px(130));
    _tiles.Size = new Size(ClientSize.Width - Theme.Px(48), ClientSize.Height - Theme.Px(150));
    _tiles.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
    Controls.AddRange([title, _search, hide, _cats, _tiles]);
  }

  protected override void OnFormClosing(FormClosingEventArgs e)
  {
    // Крестик — свернуть: окно понадобится снова в этой сессии
    if (e.CloseReason == CloseReason.UserClosing)
    {
      e.Cancel = true;
      Hide();
    }
    base.OnFormClosing(e);
  }

  /** Показать игры (список мог измениться: в кассе добавили игру, на ПК её поставили) */
  public void ShowGames(IReadOnlyList<GameEntry> games, GameLibrary? library)
  {
    var changed = !games.SequenceEqual(_games);
    _games = games;
    _library = library;
    if (changed)
    {
      _search.Text = "";
      _category = "";
      FillCategories();
      Fill();
    }
    if (!Visible) Show();
    WindowState = FormWindowState.Normal;
    Activate();
  }

  private void FillCategories()
  {
    _cats.Controls.Clear();
    var cats = _games.Select(g => g.Category).Where(c => c.Length > 0).Distinct().OrderBy(c => c).ToList();
    if (cats.Count == 0) return;
    foreach (var c in new[] { "" }.Concat(cats))
    {
      var b = Theme.Button(c.Length == 0 ? "Все" : c, primary: c == _category);
      b.AutoSize = true;
      b.AutoSizeMode = AutoSizeMode.GrowAndShrink;
      b.Height = Theme.Px(36);
      b.Padding = new Padding(Theme.Px(10), 0, Theme.Px(10), 0);
      b.Margin = new Padding(0, 0, Theme.Px(8), Theme.Px(8));
      b.Click += (_, _) =>
      {
        _category = c;
        FillCategories();
        Fill();
      };
      _cats.Controls.Add(b);
    }
  }

  private void Fill()
  {
    _tiles.SuspendLayout();
    foreach (Control c in _tiles.Controls) c.Dispose();
    _tiles.Controls.Clear();
    var q = _search.Text.Trim();
    var list = _games
      .Where(g => _category.Length == 0 || g.Category == _category)
      .Where(g => q.Length == 0 || g.Name.Contains(q, StringComparison.CurrentCultureIgnoreCase))
      .OrderBy(g => g.Name, StringComparer.CurrentCultureIgnoreCase);
    foreach (var g in list) _tiles.Controls.Add(Tile(g));
    if (_tiles.Controls.Count == 0) _tiles.Controls.Add(Theme.Label(q.Length > 0 ? "Ничего не найдено" : "Игр пока нет — спросите администратора", 14, Theme.Muted));
    _tiles.ResumeLayout();
  }

  private Control Tile(GameEntry g)
  {
    var tile = new Panel { Size = new Size(TileW, CoverH + Theme.Px(52)), Margin = new Padding(Theme.Px(8)), BackColor = Theme.Card, Cursor = Cursors.Hand };
    var cover = new PictureBox { Size = new Size(TileW, CoverH), Location = Point.Empty, SizeMode = PictureBoxSizeMode.Zoom, BackColor = Theme.Field };
    var (image, icon) = CoverOf(g);
    if (image is not null)
    {
      cover.Image = image;
      // Значок программы маленький — по центру, не растягивая; обложка Steam — на всю плитку
      if (icon) cover.SizeMode = PictureBoxSizeMode.CenterImage;
    }
    else
    {
      // Ни обложки, ни значка — первые буквы названия
      cover.Paint += (_, e) =>
      {
        var letters = string.Concat(g.Name.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2).Select(w => char.ToUpperInvariant(w[0])));
        using var f = Theme.F(40, FontStyle.Bold);
        TextRenderer.DrawText(e.Graphics, letters, f, cover.ClientRectangle, Theme.Muted, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
      };
    }
    var name = Theme.Label(g.Name, 11, style: FontStyle.Bold);
    name.AutoSize = false;
    name.AutoEllipsis = true;
    name.Size = new Size(TileW - Theme.Px(16), Theme.Px(40));
    name.Location = new Point(Theme.Px(8), CoverH + Theme.Px(6));
    tile.Controls.AddRange([cover, name]);
    foreach (Control c in new Control[] { tile, cover, name }) c.Click += (_, _) => Launch(g);
    return tile;
  }

  private (Image? Image, bool Icon) CoverOf(GameEntry g)
  {
    if (_covers.TryGetValue(g.Id, out var cached)) return cached;
    (Image?, bool) result = (null, false);
    try
    {
      if (_library?.Cover(g) is { } file) result = (Image.FromStream(new MemoryStream(File.ReadAllBytes(file))), false);
      else if (_library?.IconSource(g) is { } exe && Icon.ExtractAssociatedIcon(exe) is { } icon)
      {
        using (icon)
        {
          // Значок 32 точки — вдвое крупнее, чётко
          using var small = icon.ToBitmap();
          var big = new Bitmap(small.Width * 2, small.Height * 2);
          using (var gr = Graphics.FromImage(big))
          {
            gr.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
            gr.DrawImage(small, 0, 0, big.Width, big.Height);
          }
          result = (big, true);
        }
      }
    }
    catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or ExternalException)
    {
      result = (null, false);
    }
    _covers[g.Id] = result;
    return result;
  }

  private void Launch(GameEntry g)
  {
    var (target, args, dir) = GameLibrary.LaunchOf(g);
    try
    {
      Process.Start(new ProcessStartInfo(target) { Arguments = args, UseShellExecute = true, WorkingDirectory = dir ?? "" })?.Dispose();
      Launched?.Invoke(g.Id);
      Hide();
    }
    catch (Exception e) when (e is Win32Exception or InvalidOperationException or FileNotFoundException)
    {
      new NoticeForm("Игра не запустилась", $"«{g.Name}» не удалось запустить. Подойдите к администратору.", Theme.Danger).Show(this);
    }
  }
}
