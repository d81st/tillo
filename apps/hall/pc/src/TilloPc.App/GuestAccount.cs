using System.Runtime.InteropServices;
using System.Security.Principal;
using Microsoft.Win32;
using TilloPc.Core;

namespace TilloPc.App;

/**
 * Учётная запись гостей и автовход в неё (установка с --guest; что это — TilloPc.Core/KioskInstall.cs).
 * Обычный пользователь (группа «Пользователи», не администратор), пароль не истекает и гостем не меняется.
 * Пароль для автовхода — в сейфе Windows (секрет LSA «DefaultPassword», как у Autologon от Microsoft),
 * не открытым текстом в реестре. Запись с тем же именем, созданную не нами (нет нашей пометки), не трогаем.
 * Проверяет сборка на Windows: scripts/check-installer.ps1 (в том числе что пароль из сейфа подходит).
 */
internal static class GuestAccount
{
  private const string LsaSecret = "DefaultPassword";

  /** Создать (или обновить свою) учётную запись гостя и включить автовход в неё */
  public static void Setup(Action<string> log)
  {
    var user = KioskInstall.GuestUser;
    var password = KioskInstall.GuestPassword();
    var comment = Comment(user);
    if (comment is null)
    {
      Create(user, password);
      log($"Создана учётная запись {user} («{KioskInstall.GuestFullName}»)");
    }
    else if (comment != KioskInstall.GuestComment)
    {
      throw new InvalidOperationException($"учётная запись {user} уже есть и создана не установщиком Tillo — её не трогаем");
    }
    else
    {
      // Своя запись (обновление программы): новый пароль, те же настройки — старый пароль нигде больше не нужен
      Check(NetUserSetInfo(null, user, 1003, new USER_INFO_1003 { usri1003_password = password }, out _), "пароль гостя");
      Check(NetUserSetInfo(null, user, 1008, new USER_INFO_1008 { usri1008_flags = Flags }, out _), "настройки учётной записи гостя");
    }
    AddToUsers(user);
    StoreSecret(password);
    using (var winlogon = Registry.LocalMachine.CreateSubKey(KioskInstall.WinlogonKey, writable: true))
    {
      winlogon.SetValue("AutoAdminLogon", "1", RegistryValueKind.String);
      winlogon.SetValue("DefaultUserName", user, RegistryValueKind.String);
      winlogon.SetValue("DefaultDomainName", Environment.MachineName, RegistryValueKind.String);
      // Пароль открытым текстом (если кто-то настраивал автовход вручную) и счётчик, который выключает автовход
      winlogon.DeleteValue("DefaultPassword", throwOnMissingValue: false);
      winlogon.DeleteValue("AutoLogonCount", throwOnMissingValue: false);
    }
    QuietFirstLogon();
    log($"Автовход: {user}");
  }

  /** Удаление программы: автовход в нашу запись выключаем, саму запись оставляем (в ней сохранения игр) */
  public static void Remove(Action<string> log)
  {
    using var winlogon = Registry.LocalMachine.OpenSubKey(KioskInstall.WinlogonKey, writable: true);
    if (winlogon?.GetValue("DefaultUserName") is not string name || !name.Equals(KioskInstall.GuestUser, StringComparison.OrdinalIgnoreCase)) return;
    winlogon.SetValue("AutoAdminLogon", "0", RegistryValueKind.String);
    winlogon.DeleteValue("DefaultPassword", throwOnMissingValue: false);
    StoreSecret(null);
    log($"Автовход в {KioskInstall.GuestUser} выключен; учётная запись осталась");
  }

  /** Настроен ли на этом ПК автовход в чужую учётную запись (тогда окно установки галочку не ставит) */
  public static string? OtherAutologon()
  {
    using var winlogon = Registry.LocalMachine.OpenSubKey(KioskInstall.WinlogonKey);
    if (winlogon?.GetValue("AutoAdminLogon") as string != "1") return null;
    var name = winlogon.GetValue("DefaultUserName") as string;
    return string.IsNullOrEmpty(name) || name.Equals(KioskInstall.GuestUser, StringComparison.OrdinalIgnoreCase) ? null : name;
  }

  /** Есть ли уже наша учётная запись гостя */
  public static bool Exists() => Comment(KioskInstall.GuestUser) == KioskInstall.GuestComment;

  // UF_SCRIPT (обязателен), пароль не истекает (иначе через 42 дня автовход перестанет работать), гость его не меняет
  private const uint Flags = 0x0001 | 0x10000 | 0x0040;

  private static void Create(string user, string password)
  {
    var info = new USER_INFO_1
    {
      usri1_name = user,
      usri1_password = password,
      usri1_priv = 1, // USER_PRIV_USER — обычный пользователь
      usri1_comment = KioskInstall.GuestComment,
      usri1_flags = Flags,
    };
    Check(NetUserAdd(null, 1, info, out _), "учётная запись гостя");
    Check(NetUserSetInfo(null, user, 1011, new USER_INFO_1011 { usri1011_full_name = KioskInstall.GuestFullName }, out _), "имя учётной записи гостя");
  }

  /** Описание учётной записи; null — такой записи нет */
  private static string? Comment(string user)
  {
    if (!OperatingSystem.IsWindows()) return null;
    var code = NetUserGetInfo(null, user, 1, out var buf);
    if (code == NerrUserNotFound) return null;
    try
    {
      Check(code, "учётная запись гостя");
      return Marshal.PtrToStructure<USER_INFO_1>(buf).usri1_comment ?? "";
    }
    finally
    {
      if (buf != IntPtr.Zero) NetApiBufferFree(buf);
    }
  }

  /** В группу «Пользователи» (по номеру группы: в русской и английской Windows она называется по-разному) */
  private static void AddToUsers(string user)
  {
    var group = new SecurityIdentifier(WellKnownSidType.BuiltinUsersSid, null).Translate(typeof(NTAccount)).Value;
    group = group[(group.IndexOf('\\') + 1)..];
    var sid = (SecurityIdentifier)new NTAccount(Environment.MachineName, user).Translate(typeof(SecurityIdentifier));
    var bytes = new byte[sid.BinaryLength];
    sid.GetBinaryForm(bytes, 0);
    var pin = GCHandle.Alloc(bytes, GCHandleType.Pinned);
    try
    {
      var member = new LOCALGROUP_MEMBERS_INFO_0 { lgrmi0_sid = pin.AddrOfPinnedObject() };
      var code = NetLocalGroupAddMembers(null, group, 0, ref member, 1);
      if (code != ErrorMemberInAlias) Check(code, "группа «Пользователи»");
    }
    finally
    {
      pin.Free();
    }
  }

  /** Пароль автовхода — в сейф Windows; null — убрать */
  private static void StoreSecret(string? password)
  {
    var attrs = new LSA_OBJECT_ATTRIBUTES { Length = Marshal.SizeOf<LSA_OBJECT_ATTRIBUTES>() };
    var status = LsaOpenPolicy(IntPtr.Zero, ref attrs, PolicyCreateSecret, out var policy);
    if (status != 0) throw new InvalidOperationException($"сейф Windows не открылся: код {LsaNtStatusToWinError(status)}");
    var key = Unicode(LsaSecret);
    var data = password is null ? (LSA_UNICODE_STRING?)null : Unicode(password);
    var dataPtr = IntPtr.Zero;
    try
    {
      if (data is { } d)
      {
        dataPtr = Marshal.AllocHGlobal(Marshal.SizeOf<LSA_UNICODE_STRING>());
        Marshal.StructureToPtr(d, dataPtr, false);
      }
      status = LsaStorePrivateData(policy, ref key, dataPtr);
      // Убираем то, чего нет, — не ошибка
      if (status != 0 && !(password is null && status == StatusObjectNameNotFound))
        throw new InvalidOperationException($"пароль автовхода не сохранён: код {LsaNtStatusToWinError(status)}");
    }
    finally
    {
      LsaClose(policy);
      Marshal.FreeHGlobal(key.Buffer);
      if (data is { } d) Marshal.FreeHGlobal(d.Buffer);
      if (dataPtr != IntPtr.Zero) Marshal.FreeHGlobal(dataPtr);
    }
  }

  /**
   * Первый вход гостя без экранов «Добро пожаловать» и вопросов о конфиденциальности: при автовходе на них
   * некому отвечать. Пишем, только если значения ещё нет: чужую настройку не меняем.
   */
  private static void QuietFirstLogon()
  {
    using (var system = Registry.LocalMachine.CreateSubKey(KioskInstall.PolicyKey, writable: true))
    {
      if (system.GetValue("EnableFirstLogonAnimation") is null) system.SetValue("EnableFirstLogonAnimation", 0, RegistryValueKind.DWord);
    }
    using (var oobe = Registry.LocalMachine.CreateSubKey(@"Software\Policies\Microsoft\Windows\OOBE", writable: true))
    {
      if (oobe.GetValue("DisablePrivacyExperience") is null) oobe.SetValue("DisablePrivacyExperience", 1, RegistryValueKind.DWord);
    }
    // Очистка после гостя стирает данные Edge — без этого мастер первого запуска встречал бы каждого гостя
    using var edge = Registry.LocalMachine.CreateSubKey(@"Software\Policies\Microsoft\Edge", writable: true);
    if (edge.GetValue("HideFirstRunExperience") is null) edge.SetValue("HideFirstRunExperience", 1, RegistryValueKind.DWord);
  }

  private static LSA_UNICODE_STRING Unicode(string s) => new()
  {
    Buffer = Marshal.StringToHGlobalUni(s),
    Length = (ushort)(s.Length * 2),
    MaximumLength = (ushort)(s.Length * 2 + 2),
  };

  private static void Check(int code, string what)
  {
    if (code == 0) return;
    var why = code switch
    {
      2224 => "такая учётная запись уже есть",
      2245 => "пароль не подошёл под требования Windows",
      5 => "нет доступа",
      _ => new System.ComponentModel.Win32Exception(code).Message,
    };
    throw new InvalidOperationException($"{what}: {why} (код {code})");
  }

  private const int NerrUserNotFound = 2221;
  private const int ErrorMemberInAlias = 1378;
  private const uint StatusObjectNameNotFound = 0xC0000034;
  private const uint PolicyCreateSecret = 0x00000020;

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct USER_INFO_1
  {
    public string usri1_name;
    public string? usri1_password;
    public uint usri1_password_age;
    public uint usri1_priv;
    public string? usri1_home_dir;
    public string? usri1_comment;
    public uint usri1_flags;
    public string? usri1_script_path;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct USER_INFO_1003
  {
    public string usri1003_password;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct USER_INFO_1008
  {
    public uint usri1008_flags;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct USER_INFO_1011
  {
    public string usri1011_full_name;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct LOCALGROUP_MEMBERS_INFO_0
  {
    public IntPtr lgrmi0_sid;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct LSA_UNICODE_STRING
  {
    public ushort Length;
    public ushort MaximumLength;
    public IntPtr Buffer;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct LSA_OBJECT_ATTRIBUTES
  {
    public int Length;
    public IntPtr RootDirectory;
    public IntPtr ObjectName;
    public uint Attributes;
    public IntPtr SecurityDescriptor;
    public IntPtr SecurityQualityOfService;
  }

  [DllImport("netapi32.dll", CharSet = CharSet.Unicode)]
  private static extern int NetUserAdd(string? server, uint level, in USER_INFO_1 buf, out uint parmErr);

  [DllImport("netapi32.dll", CharSet = CharSet.Unicode)]
  private static extern int NetUserGetInfo(string? server, string user, uint level, out IntPtr buf);

  [DllImport("netapi32.dll", CharSet = CharSet.Unicode)]
  private static extern int NetUserSetInfo(string? server, string user, uint level, in USER_INFO_1003 buf, out uint parmErr);

  [DllImport("netapi32.dll", CharSet = CharSet.Unicode)]
  private static extern int NetUserSetInfo(string? server, string user, uint level, in USER_INFO_1008 buf, out uint parmErr);

  [DllImport("netapi32.dll", CharSet = CharSet.Unicode)]
  private static extern int NetUserSetInfo(string? server, string user, uint level, in USER_INFO_1011 buf, out uint parmErr);

  [DllImport("netapi32.dll")]
  private static extern int NetApiBufferFree(IntPtr buf);

  [DllImport("netapi32.dll", CharSet = CharSet.Unicode)]
  private static extern int NetLocalGroupAddMembers(string? server, string group, uint level, ref LOCALGROUP_MEMBERS_INFO_0 buf, uint total);

  [DllImport("advapi32.dll")]
  private static extern uint LsaOpenPolicy(IntPtr system, ref LSA_OBJECT_ATTRIBUTES attrs, uint access, out IntPtr policy);

  [DllImport("advapi32.dll")]
  private static extern uint LsaStorePrivateData(IntPtr policy, ref LSA_UNICODE_STRING key, IntPtr data);

  [DllImport("advapi32.dll")]
  private static extern uint LsaClose(IntPtr policy);

  [DllImport("advapi32.dll")]
  private static extern int LsaNtStatusToWinError(uint status);
}
