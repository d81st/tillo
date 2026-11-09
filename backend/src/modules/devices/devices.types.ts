export interface DeviceView {
  id: number;
  name: string;
  /** waiting — создано, ждёт ввода кода; active — подключено; revoked — отключено */
  status: 'waiting' | 'active' | 'revoked';
  pairExpires: Date | null;
  pairedAt: Date | null;
  lastSeenAt: Date | null;
  lastUser: string | null;
  userAgent: string;
  createdAt: Date;
}

/** Устройство, к которому привязан вход */
export interface DeviceRef {
  id: number;
  businessId: number;
  name: string;
}
