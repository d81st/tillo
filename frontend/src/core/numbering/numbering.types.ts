export type ResetPeriod = 'day' | 'month' | 'year' | 'never';

export interface NumberingView {
  series: string;
  label: string;
  pattern: string;
  reset: ResetPeriod;
  strict: boolean;
  custom: boolean;
  defaultPattern: string;
  defaultReset: ResetPeriod;
  /** Каким будет номер сегодня */
  example: string;
}
