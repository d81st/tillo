using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

namespace TilloPc.App;

/**
 * Снимок экрана для кассы: основной монитор, уменьшенный до 1280 точек в ширину, JPEG среднего качества —
 * 100–250 КБ, по сети клуба долетает за доли секунды. Игра в полноэкранном режиме иногда выходит чёрной —
 * так устроен Windows; рабочий стол, окна и экран блокировки — как есть.
 */
internal static class ScreenShot
{
  private const int MaxWidth = 1280;
  private const long Quality = 60;

  public static (string Base64, int Width, int Height) Take()
  {
    var bounds = Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1280, 720);
    using var full = new Bitmap(bounds.Width, bounds.Height, PixelFormat.Format24bppRgb);
    using (var g = Graphics.FromImage(full)) g.CopyFromScreen(bounds.Location, Point.Empty, bounds.Size);
    var scale = Math.Min(1.0, (double)MaxWidth / bounds.Width);
    var w = Math.Max(1, (int)(bounds.Width * scale));
    var h = Math.Max(1, (int)(bounds.Height * scale));
    using var small = new Bitmap(w, h, PixelFormat.Format24bppRgb);
    using (var g = Graphics.FromImage(small))
    {
      g.InterpolationMode = InterpolationMode.HighQualityBilinear;
      g.DrawImage(full, 0, 0, w, h);
    }
    var jpeg = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
    using var args = new EncoderParameters(1);
    args.Param[0] = new EncoderParameter(Encoder.Quality, Quality);
    using var ms = new MemoryStream();
    small.Save(ms, jpeg, args);
    return (Convert.ToBase64String(ms.ToArray()), w, h);
  }
}
