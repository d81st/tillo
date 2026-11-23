using System.ComponentModel;
using System.Diagnostics;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Окно установки — двойной щелчок по TilloPc.exe. Установить на этот компьютер, обновить, забыть подключение
 * к кассе, удалить; рядом — учебный режим для знакомства. Права администратора Windows спрашивает сама
 * (окно «Разрешить изменения?»): сама работа идёт в отдельном запуске TilloPc.exe с командой, это окно ждёт его.
 */
internal sealed class SetupForm : Form
{
  private readonly Label _state = Theme.Label("", 13, Theme.Muted);
  private readonly Label _result = Theme.Label("", 12);
  private readonly Button _install = Theme.Button("Установить на этот компьютер");
  private readonly Button _reset = Theme.Button("Забыть подключение к кассе", primary: false);
  private readonly Button _uninstall = Theme.Button("Удалить с компьютера", primary: false);
  private readonly Button _training = Theme.Button("Открыть учебный режим", primary: false);
  private bool _busy;

  public SetupForm()
  {
    Text = "Tillo PC — установка";
    FormBorderStyle = FormBorderStyle.FixedDialog;
    MaximizeBox = false;
    StartPosition = FormStartPosition.CenterScreen;
    BackColor = Theme.Card;
    AutoSize = true;
    AutoSizeMode = AutoSizeMode.GrowAndShrink;
    Padding = new Padding(36, 28, 36, 28);
    // GrowAndShrink: скрытые кнопки (нет установки — нечего удалять) не оставляют пустого места внизу
    var col = new FlowLayoutPanel { FlowDirection = FlowDirection.TopDown, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = false, BackColor = Color.Transparent };
    var how = Theme.Label(
      "Ставится на каждый игровой компьютер клуба: экран блокировки, остаток времени, вход гостя. "
      + "Windows спросит пароль администратора. После установки перезагрузите компьютер и войдите "
      + "учётной записью гостя — программа откроется сама, там введите код из кассы.", 12, Theme.Muted);
    foreach (var l in new[] { how, _state, _result }) l.MaximumSize = new Size(Theme.ContentWidth, 0);
    _install.Click += async (_, _) => await RunAsync(SetupCommand.Install);
    _reset.Click += async (_, _) => await RunAsync(SetupCommand.ResetPairing);
    _uninstall.Click += async (_, _) =>
    {
      var sure = MessageBox.Show(this, "Снять запреты и автозапуск и удалить программу с этого компьютера?", "Tillo PC",
        MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
      if (sure == DialogResult.Yes) await RunAsync(SetupCommand.Uninstall);
    };
    _training.Click += (_, _) => OpenTraining();
    col.Controls.AddRange([
      Theme.Label("Tillo PC", 22, style: FontStyle.Bold),
      Theme.Label("Программа игрового компьютера клуба", 13),
      how, _state, _install, _reset, _uninstall, _training, _result,
    ]);
    col.Location = new Point(Padding.Left, Padding.Top);
    Controls.Add(col);
    UpdateView(null);
  }

  /** Состояние: установлена ли, этот ли файл установлен — от этого зависят кнопки */
  private void UpdateView(string? message)
  {
    var version = Installer.InstalledVersion();
    var self = Environment.ProcessPath ?? "";
    var isInstalledCopy = version is not null && KioskInstall.SameFile(self, Installer.InstalledExe);
    _state.Text = version is null
      ? "На этом компьютере программа ещё не установлена."
      : $"Установлена{(version.Length > 0 ? $", версия {version}" : "")}: {Installer.InstalledExe}";
    _install.Text = version is null ? "Установить на этот компьютер" : "Обновить установленную программу";
    _install.Visible = !isInstalledCopy;
    _reset.Visible = version is not null;
    _uninstall.Visible = version is not null;
    _result.Text = message ?? "";
    foreach (var b in new[] { _install, _reset, _uninstall, _training }) b.Enabled = !_busy;
  }

  private async Task RunAsync(SetupCommand command)
  {
    if (_busy) return;
    _busy = true;
    UpdateView(command switch
    {
      SetupCommand.Install => "Устанавливаем…",
      SetupCommand.Uninstall => "Удаляем…",
      _ => "Забываем подключение…",
    });
    var code = await ElevatedAsync(command);
    _busy = false;
    var text = KioskInstall.Describe(command, code);
    if (code is not (KioskInstall.ExitOk or KioskInstall.ExitCancelled) && Installer.LastLogLine() is { } last) text += $"\n{last}";
    _result.ForeColor = code == KioskInstall.ExitOk ? Theme.Accent : code == KioskInstall.ExitCancelled ? Theme.Muted : Theme.Danger;
    UpdateView(text);
  }

  /** Тот же TilloPc.exe с командой — от имени администратора; ждём, чем он закончит */
  private static async Task<int> ElevatedAsync(SetupCommand command)
  {
    var exe = Environment.ProcessPath;
    if (string.IsNullOrEmpty(exe)) return KioskInstall.ExitFailed;
    var arg = command switch
    {
      SetupCommand.Install => "--install",
      SetupCommand.Uninstall => "--uninstall",
      _ => "--reset-pairing",
    };
    try
    {
      using var p = Process.Start(new ProcessStartInfo(exe, $"{arg} --parent {Environment.ProcessId}") { UseShellExecute = true, Verb = "runas" });
      if (p is null) return KioskInstall.ExitFailed;
      await p.WaitForExitAsync();
      return p.ExitCode;
    }
    catch (Win32Exception e) when (e.NativeErrorCode == KioskInstall.ExitCancelled)
    {
      return KioskInstall.ExitCancelled;
    }
    catch (Win32Exception)
    {
      return KioskInstall.ExitFailed;
    }
  }

  private void OpenTraining()
  {
    var exe = Environment.ProcessPath;
    if (string.IsNullOrEmpty(exe)) return;
    Process.Start(new ProcessStartInfo(exe, "--training") { UseShellExecute = false })?.Dispose();
    Close();
  }
}
