import type { Visit } from './salon.types';

/** Статус визита: подпись и цвет метки — общие для списка, окна визита и пульта */
export const VISIT_STATUS: Record<Visit['status'], { label: string; tone: 'info' | 'success' | 'warning' | 'danger' | 'accent' | undefined }> = {
  booked: { label: 'записан', tone: 'info' },
  waiting: { label: 'в очереди', tone: 'warning' },
  in_service: { label: 'у мастера', tone: 'accent' },
  finished: { label: 'к оплате', tone: 'warning' },
  done: { label: 'оплачен', tone: 'success' },
  cancelled: { label: 'отменён', tone: undefined },
  no_show: { label: 'не пришёл', tone: 'danger' },
};

/** Визит ещё идёт: его можно менять */
export const OPEN_STATUSES: Visit['status'][] = ['booked', 'waiting', 'in_service', 'finished'];
