import type { CarClass, ConditionKey, RegionType, UsageType } from '@/features/reports';
import { CAR_MODEL_INFO } from './carModels';

export const CAR_MODELS = CAR_MODEL_INFO.map((m) => m.name);

export const BODY_TYPES = [
  { value: 'Седан', label: 'Седан / Sedan' },
  { value: 'Хэтчбек', label: 'Хэтчбек / Xetchbek' },
  { value: 'Универсал', label: 'Универсал / Universal' },
  { value: 'Внедорожник (SUV)', label: "Внедорожник (SUV) / Yo'l tanlamaydigan" },
  { value: 'Кроссовер', label: 'Кроссовер / Krossover' },
  { value: 'Микроавтобус', label: 'Микроавтобус / Mikroavtobus' },
  { value: 'Пикап', label: 'Пикап / Pikap' },
  { value: 'Купе', label: 'Купе / Kupe' },
  { value: 'Кабриолет', label: 'Кабриолет / Kabriolet' },
] as const;

export const TRANSMISSION_TYPES = [
  { value: 'МКПП', label: 'Механика (МКПП)' },
  { value: 'АКПП', label: 'Автомат (АКПП)' },
  { value: 'Вариатор (CVT)', label: 'Вариатор (CVT)' },
  { value: 'Робот (AMT)', label: 'Робот (AMT)' },
] as const;

export const ODOMETER_STATUSES = [
  { value: 'Исправен', label: 'Исправен / Ishlaydi' },
  { value: 'Неисправен', label: 'Неисправен / Nosoz' },
] as const;

export const PRODUCTION_STATUSES = [
  { value: 'В производстве', label: 'В производстве / Ishlab chiqarilmoqda' },
  { value: 'Снят с производства', label: "Снят с производства / Ishlab chiqarish to'xtatilgan" },
] as const;

/** Коэффициент торга (savdolashish koeffitsienti), % от средней цены аналогов. */
export const BARGAIN_OPTIONS = [90, 91, 92, 93, 94, 95] as const;

export const CAR_CLASS_OPTIONS: { value: CarClass; label: string }[] = [
  { value: 'A', label: 'A — особо малый (Spark, Matiz, Tico, Damas), 8,0%/год' },
  { value: 'B', label: 'B — малый, до 3,9 м, 6,0%/год' },
  { value: 'C', label: 'C — низший средний, до 4,3 м, 5,8%/год' },
  { value: 'D', label: 'D — средний (Nexia, Lacetti, Cobalt), 5,5%/год' },
  { value: 'E', label: 'E — большой (Epica, Malibu, Camry), 5,2%/год' },
  { value: 'F', label: 'F — высший, больше 4,9 м, 4,9%/год' },
  { value: 'SUV1', label: 'SUV1 — небольшой внедорожник, 5,2%/год' },
  { value: 'SUV2', label: 'SUV2 — большой внедорожник (Captiva), 4,9%/год' },
  { value: 'MPV', label: 'MPV — минивэн, 5,8%/год' },
];

export const REGION_OPTIONS: { value: RegionType; label: string }[] = [
  { value: 'lt50k', label: 'До 50 тыс. жителей (A = 1,000)' },
  { value: '50k_200k', label: '50–200 тыс. жителей (A = 1,025)' },
  { value: '200k_1m', label: '200 тыс. – 1 млн, Самарканд (A = 1,050)' },
  { value: '1m_4m', label: '1–4 млн, Ташкент (A = 1,075)' },
  { value: 'gt4m', label: 'Больше 4 млн (A = 1,100)' },
];

export const USAGE_OPTIONS: { value: UsageType; label: string }[] = [
  { value: 'private', label: 'Физическое лицо (пробег по таблице)' },
  { value: 'company', label: 'Юридическое лицо (35 тыс. км в год)' },
  { value: 'taxi', label: 'Такси (90 тыс. км в год)' },
];

/** Шкала технического состояния (прил. 10) для ручной корректировки износа. */
export const CONDITION_OPTIONS: { value: ConditionKey; label: string }[] = [
  { value: 'good', label: 'Хорошее, 35–50%' },
  { value: 'satisfactory', label: 'Удовлетворительное, 50–60%' },
  { value: 'conditional', label: 'Условно пригодное, 60–70%' },
  { value: 'poor', label: 'Неудовлетворительное, 70–80%' },
  { value: 'limited', label: 'Предельное, 80–90%' },
];

/**
 * Цвета кузова, как их пишут в заключении (узбекский, кириллица), с русской
 * подсказкой. Список — подсказка: эксперт может вписать свой цвет.
 */
export const CAR_COLORS: { value: string; label: string }[] = [
  { value: 'оқ', label: 'белый' },
  { value: 'оқ садаф', label: 'белый перламутр' },
  { value: 'қора', label: 'чёрный' },
  { value: 'кумуш ранг', label: 'серебристый' },
  { value: 'кулранг', label: 'серый' },
  { value: 'тўқ кулранг', label: 'тёмно-серый' },
  { value: 'қизил', label: 'красный' },
  { value: 'тўқ қизил', label: 'тёмно-красный, бордовый' },
  { value: 'олча ранг', label: 'вишнёвый' },
  { value: 'кўк', label: 'синий' },
  { value: 'тўқ кўк', label: 'тёмно-синий' },
  { value: 'ҳаворанг', label: 'голубой' },
  { value: 'яшил', label: 'зелёный' },
  { value: 'тўқ яшил', label: 'тёмно-зелёный' },
  { value: 'сариқ', label: 'жёлтый' },
  { value: 'тўқ сариқ', label: 'оранжевый' },
  { value: 'жигарранг', label: 'коричневый' },
  { value: 'беж', label: 'бежевый' },
  { value: 'тилларанг', label: 'золотистый' },
  { value: 'бинафша ранг', label: 'фиолетовый' },
  { value: 'пушти', label: 'розовый' },
];

/** Производители (подсказка; можно вписать своего). */
export const MANUFACTURERS = [
  'UzAuto Motors',
  'GM Uzbekistan',
  'UzDaewooAuto',
  'Hyundai Motor Company',
  'Kia Corporation',
  'Toyota Motor Corporation',
  'Volkswagen AG',
  'BYD',
  'Chery',
] as const;

/** Комплектации машин UzAuto (подсказка). */
export const EQUIPMENT_LEVELS = [
  'LS',
  'LT',
  'LTZ',
  'Elegant',
  'Elegant+',
  'Comfort',
  'Optimum',
  'Style',
  'Premier',
] as const;

/** Тип покраски, как пишется в заключении (узбекский), с русской подсказкой. */
export const PAINT_TYPES: { value: string; label: string }[] = [
  { value: 'оддий (эмаль)', label: 'обычная, эмаль' },
  { value: 'металлик', label: 'металлик' },
  { value: 'садаф (перламутр)', label: 'перламутр' },
  { value: 'мат', label: 'матовая' },
];

export const MAX_PHOTOS = 10;

export const ACCEPTED_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/heic', 'image/heif'];

export function generateYearOptions(): number[] {
  const currentYear = new Date().getFullYear();
  const years: number[] = [];
  for (let year = currentYear; year >= 1990; year--) {
    years.push(year);
  }
  return years;
}
