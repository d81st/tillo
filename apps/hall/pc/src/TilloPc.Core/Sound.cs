namespace TilloPc.Core;

/** Звук на компьютере: выключен ли и громкость 0–100 */
public sealed record SoundState(bool Muted, int Volume);

/**
 * Управление звуком Windows (в программе — через системный микшер, TilloPc.App/WindowsSound.cs; в проверках — подставное).
 * Read: null — звукового устройства нет.
 */
public interface ISoundControl
{
  SoundState? Read();
  void SetMute(bool muted);
  void SetVolume(int level);
}
