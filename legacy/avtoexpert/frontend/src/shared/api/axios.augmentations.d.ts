// Module augmentation — расширяем axios config флагами,
// используемыми Global Loading Manager (req 4), Notification System (req 5)
// и Refresh_Coordinator.
import 'axios';

declare module 'axios' {
  export interface AxiosRequestConfig {
    /** Фоновый запрос; не влияет на глобальный индикатор загрузки. */
    background?: boolean;
    /** Отключает автоматический error-toast (ошибки обрабатываются локально). */
    silent?: boolean;
    /**
     * @internal
     * Гард, что запрос уже был ретраен один раз после
     * успешного refresh. Ставится `Refresh_Coordinator`-ом перед retry,
     * проверяется 401-веткой response interceptor, чтобы 401 от retry
     * не запустил вторую refresh-эпоху, а ушёл в terminal sink
     * (`forceLogout`). Не предназначен для использования call-site'ами.
     */
    _retried?: boolean;
  }

  export interface InternalAxiosRequestConfig {
    /**
     * @internal
     * См. {@link AxiosRequestConfig._retried}.
     */
    _retried?: boolean;
  }
}
