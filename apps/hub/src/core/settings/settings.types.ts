/** Тарифный план точек — как его отдаёт сервер (`rpc.settings.ratePlans.list`) */
export interface RatePlan {
  id: number;
  name: string;
  zone: string | null;
  stationId: number | null;
  /** ЧЧ:ММ */
  startsAt: string;
  endsAt: string;
  daysMask: number;
  hourlyRate: number;
  priority: number;
  isActive: boolean;
}

/** Пакет времени («3 часа», «до утра») — `rpc.settings.packages.list` */
export interface Package {
  id: number;
  name: string;
  zone: string | null;
  kind: 'duration' | 'until';
  minutes: number | null;
  untilTime: string | null;
  price: number;
  availableFrom: string | null;
  availableTo: string | null;
  isActive: boolean;
  sortOrder: number;
  /** Сейчас в окне продажи */
  availableNow: boolean;
}
