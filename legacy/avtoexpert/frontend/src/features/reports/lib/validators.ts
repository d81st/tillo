import { step2Schema } from '@/features/reports/schema/step2.schema';
import { step3Schema } from '@/features/reports/schema/step3.schema';
import type { Step1Data, Step2Data, Step3Data, Step4Data, Step5Data } from '../types';

export const validateStep1 = (data: Step1Data | null | undefined): boolean => {
  if (!data) return false;

  return Boolean(data.expert_id && data.report_number && data.report_date && data.application_date);
};

export const validateStep2 = (data: Step2Data | null | undefined): boolean =>
  Boolean(data) && step2Schema.safeParse(data).success;

export const validateStep3 = (data: Step3Data | null | undefined): boolean =>
  Boolean(data) && step3Schema.safeParse(data).success;

export const validateStep4 = (data: Step4Data | null | undefined): boolean => {
  if (!data) return false;

  const hasValidWork = data.repair_works.some(
    (work) => work.part_name.trim().length > 0 && work.hours > 0,
  );

  return data.hourly_rate > 0 && hasValidWork;
};

export const validateStep5 = (_data: Step5Data | null | undefined): boolean => {
  void _data;
  return true;
};
