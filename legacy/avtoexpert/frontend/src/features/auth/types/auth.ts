export type UserRole = 'creator' | 'admin';

export interface AuthUser {
  id: string;
  login?: string;
  full_name: string;
  role: UserRole;
  /** Временный пароль от администратора: пока не сменён, доступна только смена пароля. */
  must_change_password?: boolean;
}

/** Устройство (сеанс входа) из `GET /api/sessions`. */
export interface DeviceSession {
  id: string;
  browser: string;
  os: string;
  mobile: boolean;
  ip: string | null;
  created_at: string;
  last_used_at: string;
  /** Сеанс этого браузера. */
  current: boolean;
}

export interface SessionsInfo {
  sessions: DeviceSession[];
  /** Сколько часов после входа нельзя завершать другие сеансы. */
  trust_hours: number;
  can_manage_others: boolean;
  /** Когда этот сеанс сможет завершать другие. */
  manage_available_at: string | null;
}
