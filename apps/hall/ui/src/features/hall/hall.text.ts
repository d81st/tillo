import type { PcStatus } from '../../shared/types';

/** Слова карты зала */

export const STATUS_LABEL: Record<PcStatus, string> = {
  free: 'свободен',
  busy: 'занят',
  paused: 'пауза',
  service: 'обслуживание',
  offline: 'не на связи',
};

export const STATUS_PLURAL: Record<PcStatus, string> = {
  free: 'Свободно',
  busy: 'Занято',
  paused: 'Пауза',
  service: 'Обслуживание',
  offline: 'Не на связи',
};
