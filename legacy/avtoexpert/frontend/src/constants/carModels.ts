import type { CarClass } from '@/features/reports';

/**
 * Параметры моделей для оценки по MBS-15: класс (прил. 8, по длине кузова и
 * примерам из стандарта), длина кузова в метрах (прил. 9) и местная сборка.
 * Это подсказки для формы: эксперт может изменить их в шаге 3.
 */
export interface CarModelInfo {
  name: string;
  carClass: CarClass;
  lengthM: number;
  isLocal: boolean;
}

export const CAR_MODEL_INFO: readonly CarModelInfo[] = [
  // GM Uzbekistan / UzAuto Motors
  { name: 'Chevrolet Spark', carClass: 'A', lengthM: 3.64, isLocal: true },
  { name: 'Chevrolet Matiz', carClass: 'A', lengthM: 3.5, isLocal: true },
  { name: 'Chevrolet Damas', carClass: 'A', lengthM: 3.49, isLocal: true },
  { name: 'Chevrolet Nexia 3', carClass: 'D', lengthM: 4.4, isLocal: true },
  { name: 'Chevrolet Cobalt', carClass: 'D', lengthM: 4.48, isLocal: true },
  { name: 'Chevrolet Lacetti', carClass: 'D', lengthM: 4.52, isLocal: true },
  { name: 'Chevrolet Gentra', carClass: 'D', lengthM: 4.52, isLocal: true },
  { name: 'Chevrolet Onix', carClass: 'D', lengthM: 4.47, isLocal: true },
  { name: 'Chevrolet Tracker', carClass: 'SUV1', lengthM: 4.27, isLocal: true },
  { name: 'Chevrolet Epica', carClass: 'E', lengthM: 4.81, isLocal: true },
  { name: 'Chevrolet Tacuma', carClass: 'MPV', lengthM: 4.35, isLocal: true },
  { name: 'Chevrolet Malibu', carClass: 'E', lengthM: 4.92, isLocal: true },
  { name: 'Chevrolet Captiva', carClass: 'SUV2', lengthM: 4.67, isLocal: true },
  { name: 'Chevrolet Equinox', carClass: 'SUV2', lengthM: 4.65, isLocal: true },
  { name: 'Chevrolet TrailBlazer', carClass: 'SUV1', lengthM: 4.41, isLocal: true },
  // UzDaewoo
  { name: 'Daewoo Matiz', carClass: 'A', lengthM: 3.5, isLocal: true },
  { name: 'Daewoo Tico', carClass: 'A', lengthM: 3.34, isLocal: true },
  { name: 'Daewoo Damas', carClass: 'A', lengthM: 3.49, isLocal: true },
  { name: 'Daewoo Nexia', carClass: 'D', lengthM: 4.48, isLocal: true },
  // Импорт
  { name: 'Hyundai Accent', carClass: 'D', lengthM: 4.39, isLocal: false },
  { name: 'Hyundai Elantra', carClass: 'E', lengthM: 4.68, isLocal: false },
  { name: 'Hyundai Tucson', carClass: 'SUV1', lengthM: 4.5, isLocal: false },
  { name: 'Hyundai Santa Fe', carClass: 'SUV2', lengthM: 4.79, isLocal: false },
  { name: 'Kia Rio', carClass: 'D', lengthM: 4.4, isLocal: false },
  { name: 'Kia Cerato', carClass: 'E', lengthM: 4.64, isLocal: false },
  { name: 'Kia Sportage', carClass: 'SUV1', lengthM: 4.52, isLocal: false },
  { name: 'Toyota Camry', carClass: 'E', lengthM: 4.89, isLocal: false },
  { name: 'Toyota Corolla', carClass: 'E', lengthM: 4.63, isLocal: false },
  { name: 'Toyota Prado', carClass: 'SUV2', lengthM: 4.84, isLocal: false },
  { name: 'Toyota Hilux', carClass: 'SUV2', lengthM: 5.33, isLocal: false },
  { name: 'Volkswagen Polo', carClass: 'D', lengthM: 4.39, isLocal: false },
  { name: 'Volkswagen Jetta', carClass: 'E', lengthM: 4.7, isLocal: false },
  { name: 'Volkswagen Passat', carClass: 'D', lengthM: 4.77, isLocal: false },
];

const normalize = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/** Параметры модели по названию из формы (без учёта регистра); `null`, если модели нет. */
export function carModelInfo(name: string | null | undefined): CarModelInfo | null {
  if (!name) return null;
  const key = normalize(name);
  return (
    CAR_MODEL_INFO.find((m) => normalize(m.name) === key) ??
    CAR_MODEL_INFO.find((m) => key.endsWith(normalize(m.name).split(' ').slice(1).join(' '))) ??
    null
  );
}
