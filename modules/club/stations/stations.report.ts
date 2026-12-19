/** Поля отчёта и смены, которые приносит часть клуба «сессии» (сервер: industries/club/sessions/sessions.report.ts) */
export interface ClubReport {
  kpi: { sessionsCount: number; totalMinutes: number; avgSessionMinutes: number; occupancyPct: number };
  debts: { issuedFromSessions: number };
  directions: { byZone: Array<{ zone: string; sessionsCount: number; totalMinutes: number; revenue: number }>; timeRevenue: number };
  byStation: Array<{ stationId: number; name: string; zone: string; sessionsCount: number; totalMinutes: number; revenue: number }>;
  days: Array<{ day: string; sessionsCount: number; totalMinutes: number; revenue: number }>;
}

export interface ShiftBreakdownRow {
  name: string;
  sessions: number;
  minutes: number;
  total: number;
}

export interface ClubShift {
  id: number;
  sessionsCount: number;
  totalMinutes: number;
  timeRevenue: number;
  barRevenue: number;
  discounts: number;
  activeSessions: number;
  /** Отчёт смены: закрытые сессии по точкам и по тем, кто открывал время */
  byStation?: ShiftBreakdownRow[];
  byStaff?: ShiftBreakdownRow[];
}
