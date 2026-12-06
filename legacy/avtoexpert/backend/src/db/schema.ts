import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

// NOTE: the `photos_report_position_unique` constraint on
// (report_id, position) is declared below as a logical `uniqueIndex` for
// documentation only. The physical constraint is created by hand in migration
// `0002_photo_captions_and_position.sql` as `DEFERRABLE INITIALLY DEFERRED` so
// the reorder transaction can transiently hold duplicate
// (report_id, position) pairs between its shift and set steps. Drizzle's
// `unique`/`uniqueIndex` helpers emit a non-deferrable constraint, so the
// migration — not this declaration — is authoritative for that constraint.

// Создатели (пользователи системы)
export const creators = pgTable('creators', {
  id: uuid('id').primaryKey().defaultRandom(),
  login: varchar('login', { length: 255 }).unique().notNull(),
  passwordHash: varchar('password_hash', { length: 255 }).notNull(),
  fullName: varchar('full_name', { length: 255 }).notNull(),
  role: varchar('role', { length: 50 }).notNull().default('creator'), // 'creator' | 'admin'
  createdAt: timestamp('created_at').defaultNow(),
  // Пароль выдан администратором (временный): до смены — только страница смены пароля.
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  passwordChangedAt: timestamp('password_changed_at'),
  // Отключённый сотрудник не входит; его заключения остаются.
  disabledAt: timestamp('disabled_at'),
}).enableRLS();

// Сеансы входа: одно устройство (браузер) — один сеанс. Refresh-токен несёт
// id сеанса и номер поколения; при каждом продлении поколение растёт, старый
// токен после этого не принимается (повтор — признак кражи, сеанс закрывается).
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    creatorId: uuid('creator_id')
      .references(() => creators.id, { onDelete: 'cascade' })
      .notNull(),
    generation: integer('generation').notNull().default(1),
    rotatedAt: timestamp('rotated_at').notNull().defaultNow(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at').notNull().defaultNow(),
    expiresAt: timestamp('expires_at').notNull(),
    revokedAt: timestamp('revoked_at'),
    revokedReason: varchar('revoked_reason', { length: 30 }),
    userAgent: varchar('user_agent', { length: 512 }),
    ip: varchar('ip', { length: 64 }),
  },
  (t) => [index('sessions_creator_idx').on(t.creatorId)],
).enableRLS();

// Эксперты (привязаны к создателю)
export const experts = pgTable(
  'experts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    creatorId: uuid('creator_id')
      .references(() => creators.id)
      .notNull(),
    fullName: varchar('full_name', { length: 255 }).notNull(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (t) => [index('experts_creator_idx').on(t.creatorId)],
).enableRLS();

// Заключения. `status` — производное свойство: 'complete', когда заполнены все
// обязательные поля (см. modules/reports/reports.completeness.ts), иначе 'incomplete'.
export const reports = pgTable(
  'reports',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    creatorId: uuid('creator_id')
      .references(() => creators.id)
      .notNull(),
    expertId: uuid('expert_id')
      .references(() => experts.id)
      .notNull(),
    status: varchar('status', { length: 50 }).notNull().default('incomplete'),
    currentStep: integer('current_step').notNull().default(1),

    // Шаг 1
    reportNumber: varchar('report_number', { length: 100 }),
    reportDate: timestamp('report_date'),
    applicationDate: timestamp('application_date'),

    // Шаг 2
    carModel: varchar('car_model', { length: 255 }),
    carYear: integer('car_year'),
    carColor: varchar('car_color', { length: 100 }),
    bodyType: varchar('body_type', { length: 100 }),
    licensePlate: varchar('license_plate', { length: 50 }),
    ownerName: varchar('owner_name', { length: 255 }),
    techPassport: varchar('tech_passport', { length: 255 }),
    techPassportPlace: varchar('tech_passport_place', { length: 255 }),
    mileage: integer('mileage'),
    odometerStatus: varchar('odometer_status', { length: 50 }),
    mileageByMethod: integer('mileage_by_method'),
    vinCode: varchar('vin_code', { length: 17 }),
    engineNumber: varchar('engine_number', { length: 255 }),
    // Необязательные данные о машине (MBS-15, п. 605.15).
    manufacturer: varchar('manufacturer', { length: 100 }),
    modification: varchar('modification', { length: 100 }),
    equipment: varchar('equipment', { length: 100 }),
    seats: integer('seats'),
    doors: integer('doors'),
    engineVolume: integer('engine_volume'), // см³
    enginePower: integer('engine_power'), // л.с.
    engineCylinders: integer('engine_cylinders'),
    paintType: varchar('paint_type', { length: 50 }),
    transmissionType: varchar('transmission_type', { length: 100 }),
    cameraModel: varchar('camera_model', { length: 255 }),
    passportMatch: boolean('passport_match'),

    // Шаг 3
    productionStatus: varchar('production_status', { length: 50 }),
    analog1Mileage: integer('analog1_mileage'),
    analog1Price: bigint('analog1_price', { mode: 'number' }),
    analog2Mileage: integer('analog2_mileage'),
    analog2Price: bigint('analog2_price', { mode: 'number' }),
    analog3Mileage: integer('analog3_mileage'),
    analog3Price: bigint('analog3_price', { mode: 'number' }),
    // Откуда взяты цены аналогов: сайт, ссылка (MBS-15, п. 605.12).
    analog1Source: varchar('analog1_source', { length: 500 }),
    analog2Source: varchar('analog2_source', { length: 500 }),
    analog3Source: varchar('analog3_source', { length: 500 }),
    factoryPrice: bigint('factory_price', { mode: 'number' }),
    // Оценка по MBS-15 (2025), см. modules/reports/reports.valuation.ts
    bargainPct: integer('bargain_pct'),
    productionStopYear: integer('production_stop_year'),
    carClass: varchar('car_class', { length: 10 }),
    carLengthM: doublePrecision('car_length_m'),
    isLocal: boolean('is_local'),
    usageType: varchar('usage_type', { length: 20 }),
    regionType: varchar('region_type', { length: 20 }),
    partsDiscontinued: boolean('parts_discontinued'),
    priorAccidents: boolean('prior_accidents'),
    manyOwners: boolean('many_owners'),
    economicWearPct: doublePrecision('economic_wear_pct'),
    manualWearPct: doublePrecision('manual_wear_pct'),
    wearCondition: varchar('wear_condition', { length: 30 }),

    // Шаг 4
    hourlyRate: integer('hourly_rate'),
    // СТО, по которым определён нормо-час: [{ name, rate }] (MBS-15, п. 605.56).
    hourlySources: jsonb('hourly_sources'),
    // Колонка сборника норм, выбранная вручную; `null` — по модели/классу.
    normColumn: varchar('norm_column', { length: 20 }),
    // Утрата товарной стоимости: что отметил эксперт (`TqyData`, MBS-15 п. 88–100).
    tqy: jsonb('tqy'),
    // Повреждения, найденные при осмотре (акт осмотра в заключении):
    // [{ part, damage, note? }] — узбекский текст, как в документе.
    damages: jsonb('damages'),

    // Шаг 5 (метаданные)
    grandTotal: bigint('grand_total', { mode: 'number' }),

    // Optimistic concurrency control for autosave
    version: integer('version').notNull().default(0),

    // Отпечаток содержимого (reports.hash.ts) и когда оно последний раз менялось;
    // отпечаток и время последнего скачивания .docx. Разные отпечатки —
    // «Изменено после скачивания».
    contentHash: varchar('content_hash', { length: 64 }),
    contentChangedAt: timestamp('content_changed_at'),
    issuedHash: varchar('issued_hash', { length: 64 }),
    issuedAt: timestamp('issued_at'),

    updatedAt: timestamp('updated_at').defaultNow(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (t) => [
    check(
      'reports_status_check',
      sql`${t.status} IN ('incomplete', 'complete')`,
    ),
    // Списки: свои заключения работника и все в админке — новые сверху.
    index('reports_creator_updated_idx').on(t.creatorId, t.updatedAt),
    index('reports_updated_idx').on(t.updatedAt),
    // Свободный номер на дату и фильтр админки по датам.
    index('reports_report_date_idx').on(t.reportDate),
    index('reports_expert_idx').on(t.expertId),
    // Номер заключения общий для офиса: два одновременных сохранения не
    // должны занять один номер (проверка в сервисе такую гонку не ловит).
    uniqueIndex('reports_report_number_uniq').on(t.reportNumber),
  ],
).enableRLS();

// Ремонтные работы
export const repairWorks = pgTable(
  'repair_works',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportId: uuid('report_id')
      .references(() => reports.id, { onDelete: 'cascade' })
      .notNull(),
    // Названия пунктов сборника норм бывают длиннее 800 знаков.
    partName: varchar('part_name', { length: 1000 }),
    // Вид работы: снятие-установка (1-я таблица), ремонт или геометрия кузова (2-я).
    kind: varchar('kind', { length: 20 }).default('repair'),
    // Нормо-часы × количество × нормо-час = сумма; `price` хранит сумму на момент сохранения.
    hours: doublePrecision('hours'),
    qty: doublePrecision('qty').default(1),
    // Пункт сборника норм «Узавтотеххизмат» 2013, если работа взята оттуда.
    normN: integer('norm_n'),
    partType: varchar('part_type', { length: 50 }), // устаревшее: 'Bo\'luvchi' | 'Bo\'lmaydigan'
    complexity: varchar('complexity', { length: 50 }), // устаревшее: 'BT-1' | 'BT-2' | 'BT-3'
    price: bigint('price', { mode: 'number' }),
  },
  (t) => [index('repair_works_report_idx').on(t.reportId)],
).enableRLS();

// Покрасочные работы
export const paintWorks = pgTable(
  'paint_works',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportId: uuid('report_id')
      .references(() => reports.id, { onDelete: 'cascade' })
      .notNull(),
    partName: varchar('part_name', { length: 1000 }),
    paintHours: doublePrecision('paint_hours'),
    polishHours: doublePrecision('polish_hours'),
    paintPrice: bigint('paint_price', { mode: 'number' }),
    polishPrice: bigint('polish_price', { mode: 'number' }),
  },
  (t) => [index('paint_works_report_idx').on(t.reportId)],
).enableRLS();

// Запчасти
export const spareParts = pgTable(
  'spare_parts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportId: uuid('report_id')
      .references(() => reports.id, { onDelete: 'cascade' })
      .notNull(),
    name: varchar('name', { length: 255 }),
    qty: integer('qty'),
    price: bigint('price', { mode: 'number' }),
  },
  (t) => [index('spare_parts_report_idx').on(t.reportId)],
).enableRLS();

// Материалы
export const materials = pgTable(
  'materials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportId: uuid('report_id')
      .references(() => reports.id, { onDelete: 'cascade' })
      .notNull(),
    name: varchar('name', { length: 255 }),
    // Дробное количество (0,6 кг) и единица измерения, как в заключениях.
    qty: doublePrecision('qty'),
    unit: varchar('unit', { length: 20 }),
    price: bigint('price', { mode: 'number' }),
  },
  (t) => [index('materials_report_idx').on(t.reportId)],
).enableRLS();

// Фотографии
export const photos = pgTable(
  'photos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reportId: uuid('report_id')
      .references(() => reports.id, { onDelete: 'cascade' })
      .notNull(),
    filePath: varchar('file_path', { length: 500 }),
    // Immutable upload order within a reportId. Used for deterministic
    // listing and as the audit/forensic record of the upload sequence.
    sequenceNumber: integer('sequence_number').notNull(),
    originalName: varchar('original_name', { length: 255 }),
    byteSize: integer('byte_size').notNull(),
    mimeType: varchar('mime_type', { length: 64 }).notNull(),
    // User-controlled photo metadata: nullable caption, ≤200 chars.
    caption: varchar('caption', { length: 200 }),
    // Отпечаток картинки (reports.photo.fingerprint.ts) для поиска одинаковых фото.
    fingerprint: text('fingerprint'),
    // User-controlled display order in the generated .docx.
    // Independent of sequenceNumber (immutable upload order); mutated by the
    // PATCH … position endpoint.
    position: integer('position').notNull(),
    createdAt: timestamp('created_at').defaultNow(),
  },
  (t) => ({
    bySeq: uniqueIndex('photos_report_seq_uniq').on(
      t.reportId,
      t.sequenceNumber,
    ),
    // unique constraint on display-order. Declared here for documentation
    // only; created DEFERRABLE INITIALLY DEFERRED by migration
    // `0002_photo_captions_and_position.sql` (see top-of-file note).
    byPosition: uniqueIndex('photos_report_position_unique').on(
      t.reportId,
      t.position,
    ),
  }),
).enableRLS();

// Неудачные попытки аутентификации
export const authFailures = pgTable(
  'auth_failures',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    email: varchar('email', { length: 255 }),
    clientIp: varchar('client_ip', { length: 64 }).notNull(),
    userAgent: varchar('user_agent', { length: 512 }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => ({
    byIpTime: index('auth_failures_ip_time').on(t.clientIp, t.createdAt),
    byEmailTime: index('auth_failures_email_time').on(t.email, t.createdAt),
  }),
).enableRLS();

// Журнал действий по заключениям: кто и когда создал, изменил, скачал,
// передал, удалил. Без внешнего ключа на `reports`: записи остаются и после
// удаления заключения (номер сохраняется в самой записи).
export const reportEvents = pgTable(
  'report_events',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    reportId: uuid('report_id').notNull(),
    reportNumber: varchar('report_number', { length: 50 }),
    actorId: uuid('actor_id').references(() => creators.id),
    // Владелец заключения в момент действия (для фильтра по работнику).
    ownerId: uuid('owner_id').references(() => creators.id),
    action: varchar('action', { length: 30 }).notNull(),
    details: jsonb('details'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    // Для «изменил»: подряд идущие сохранения сливаются в одну запись.
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('report_events_report_idx').on(t.reportId, t.id),
    // Журнал офиса — по времени последнего действия, новые сверху.
    index('report_events_updated_idx').on(t.updatedAt),
    index('report_events_owner_idx').on(t.ownerId),
  ],
).enableRLS();
