import type { CarClass, ConditionKey, RegionType, UsageType } from '@expertise-valuation';

/** Справочники формы заключения: перенесены из AvtoExpert Pro. Цвета и типы покраски — как их пишут в заключении (узбекский, кириллица) */

export const BODY_TYPES = ['Седан', 'Хэтчбек', 'Универсал', 'Внедорожник (SUV)', 'Кроссовер', 'Микроавтобус', 'Пикап', 'Купе', 'Кабриолет'] as const;
export const TRANSMISSION_TYPES = ['МКПП', 'АКПП', 'Вариатор (CVT)', 'Робот (AMT)'] as const;

/** Коэффициент торга, % от средней цены аналогов */
export const BARGAIN_OPTIONS = [90, 91, 92, 93, 94, 95] as const;

export const CAR_CLASS_OPTIONS: Array<{ value: CarClass; label: string }> = [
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

export const REGION_OPTIONS: Array<{ value: RegionType; label: string }> = [
  { value: 'lt50k', label: 'До 50 тыс. жителей (A = 1,000)' },
  { value: '50k_200k', label: '50–200 тыс. жителей (A = 1,025)' },
  { value: '200k_1m', label: '200 тыс. – 1 млн, Самарканд (A = 1,050)' },
  { value: '1m_4m', label: '1–4 млн, Ташкент (A = 1,075)' },
  { value: 'gt4m', label: 'Больше 4 млн (A = 1,100)' },
];

export const USAGE_OPTIONS: Array<{ value: UsageType; label: string }> = [
  { value: 'private', label: 'Физическое лицо (пробег по таблице)' },
  { value: 'company', label: 'Юридическое лицо (35 тыс. км в год)' },
  { value: 'taxi', label: 'Такси (90 тыс. км в год)' },
];

/** Шкала технического состояния (прил. 10) для ручной корректировки износа */
export const CONDITION_OPTIONS: Array<{ value: ConditionKey; label: string }> = [
  { value: 'good', label: 'Хорошее, 35–50%' },
  { value: 'satisfactory', label: 'Удовлетворительное, 50–60%' },
  { value: 'conditional', label: 'Условно пригодное, 60–70%' },
  { value: 'poor', label: 'Неудовлетворительное, 70–80%' },
  { value: 'limited', label: 'Предельное, 80–90%' },
];

export const CAR_COLORS: Array<{ value: string; label: string }> = [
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

export const MANUFACTURERS = ['UzAuto Motors', 'GM Uzbekistan', 'UzDaewooAuto', 'Hyundai Motor Company', 'Kia Corporation', 'Toyota Motor Corporation', 'Volkswagen AG', 'BYD', 'Chery'] as const;
export const EQUIPMENT_LEVELS = ['LS', 'LT', 'LTZ', 'Elegant', 'Elegant+', 'Comfort', 'Optimum', 'Style', 'Premier'] as const;

export const PAINT_TYPES: Array<{ value: string; label: string }> = [
  { value: 'оддий (эмаль)', label: 'обычная, эмаль' },
  { value: 'металлик', label: 'металлик' },
  { value: 'садаф (перламутр)', label: 'перламутр' },
  { value: 'мат', label: 'матовая' },
];

export const WORK_KIND_LABELS = { removal: 'Снятие, замена', repair: 'Ремонт', geometry: 'Геометрия кузова' } as const;

/** Названия полей для сообщения о конфликте правок */
export const FIELD_LABELS: Record<string, string> = {
  carModel: 'Автомобиль',
  carYear: 'Год выпуска',
  plate: 'Госномер',
  vin: 'VIN',
  mileage: 'Пробег',
  ownerName: 'Владелец',
  carColor: 'Цвет',
  bodyType: 'Тип кузова',
  techPassport: 'Техпаспорт',
  techPassportPlace: 'Кем выдан техпаспорт',
  odometerStatus: 'Одометр',
  engineNumber: 'Номер двигателя',
  transmissionType: 'Коробка передач',
  cameraModel: 'Фотоаппарат',
  productionStatus: 'Выпускается ли модель',
  analogs: 'Аналоги',
  factoryPrice: 'Цена нового',
  bargainPct: 'Торг',
  carClass: 'Класс автомобиля',
  hourlyRate: 'Нормо-час',
  damages: 'Повреждения',
  works: 'Работы',
  paint: 'Окраска',
  parts: 'Запчасти',
  materials: 'Материалы',
  tqy: 'УТС',
};

/** Зоны акта осмотра: сужают список частей автомобиля (в документ пишется узбекское название части, зона только фильтр) */
export const PART_ZONES = [
  { id: 'front', label: 'Перед' },
  { id: 'side', label: 'Бок' },
  { id: 'rear', label: 'Зад' },
  { id: 'chassis', label: 'Ходовая' },
  { id: 'engine', label: 'Двигатель' },
  { id: 'interior', label: 'Салон' },
] as const;
export const ALL_PARTS = 'all';
