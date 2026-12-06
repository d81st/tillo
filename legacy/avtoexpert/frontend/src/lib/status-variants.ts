export type StatusVariant = 'complete' | 'incomplete' | 'unknown';

export interface StatusConfig {
  variant: StatusVariant;
  label: string;
}

export const STATUS_VARIANT_MAP: Record<string, StatusConfig> = {
  complete: { variant: 'complete', label: 'Заполнено' },
  incomplete: { variant: 'incomplete', label: 'В работе' },
};

export function getStatusConfig(status: string): StatusConfig {
  return STATUS_VARIANT_MAP[status] ?? { variant: 'unknown', label: status };
}
