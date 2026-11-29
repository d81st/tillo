import { api } from '../../shared/api';

/** Запросы раздела к серверу. Тип ответа задаёт экран: authApi.fn<Тип>(…) */

/** POST /api/auth/change-password */
export const changePassword = <T = unknown>(body: unknown) => api<T>('/api/auth/change-password', { method: 'POST', body });

/** GET /api/signup — открыта ли регистрация и сколько дней пробный период */
export const signupInfo = <T = unknown>() => api<T>('/api/signup');

/** POST /api/signup — зарегистрировать бизнес; ответ как у входа: токен и пользователь */
export const signup = <T = unknown>(body: unknown) => api<T>('/api/signup', { method: 'POST', body });
