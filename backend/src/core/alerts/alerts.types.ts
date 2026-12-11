/** Где случился сбой: запрос сотрудника или фоновая задача */
export interface FailureContext {
  method?: string;
  /** Путь без строки запроса: в ней могут быть телефоны и имена */
  path?: string;
  businessId?: number | null;
  userId?: number | null;
}
