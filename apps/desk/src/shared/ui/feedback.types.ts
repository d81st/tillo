/** Уведомления и подтверждения оболочки — типы без привязки к библиотеке экранов */

export interface ToastApi {
  success: (text: string) => void;
  error: (text: string) => void;
  info: (text: string) => void;
  /** Успех с кнопкой действия в самом уведомлении (например, «Отменить» после случайного нажатия) */
  action: (text: string, label: string, onClick: () => void) => void;
  /** Ошибка, которую можно исправить сразу: кнопка в самом уведомлении («Открыть смену») */
  fix: (text: string, label: string, onClick: () => void) => void;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmText?: string;
  danger?: boolean;
  /** Требовать причину (вернётся строкой) */
  reason?: { label: string; placeholder?: string; required?: boolean; initial?: string };
}

export type ConfirmFn = (o: ConfirmOptions) => Promise<{ ok: boolean; reason: string }>;
