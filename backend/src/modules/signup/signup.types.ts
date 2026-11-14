/** Что видит страница входа: можно ли регистрироваться и сколько дней пробный период */
export interface SignupInfo {
  open: boolean;
  trialDays: number;
}
