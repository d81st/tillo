/** Значок точки — выбирает владелец; категорий у точек нет */
export type StationIcon = 'station' | 'gamepad' | 'billiard' | 'vr';
export type PayMethod = 'cash' | 'card';
export type MethodLabel = 'cash' | 'card' | 'transfer' | 'debt' | 'mixed';
export type Role = 'superadmin' | 'owner' | 'admin' | 'operator' | 'master' | 'waiter' | 'cook';
/** Отрасль бизнеса: подписи на экране и стартовые модули */
export type Industry = 'game_club' | 'billiard' | 'salon' | 'shop' | 'cafe';
export type SessionMode = 'unlimited' | 'time' | 'amount' | 'package';

export type Permission =
  | 'session.start'
  | 'session.close'
  | 'session.void'
  | 'bar.sell'
  | 'bar.manage'
  | 'stations.manage'
  | 'shift.open'
  | 'shift.close'
  | 'shift.confirm'
  | 'reports.view'
  | 'expenses.manage'
  | 'debts.manage'
  | 'debts.approve'
  | 'bookings.manage'
  | 'discount.apply'
  | 'staff.manage'
  | 'settings.manage'
  | 'audit.view'
  | 'visits.manage'
  | 'visits.own'
  | 'visits.pay'
  | 'services.manage'
  | 'orders.manage'
  | 'orders.pay'
  | 'kitchen.view'
  | 'tables.manage'
  | 'sales.refund';

export interface User {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  permissions: Permission[];
  discountLimitPct: number;
  writeoffLimit: number | null;
  /** У администратора системы клуба нет */
  clubId: number | null;
  clubName: string | null;
  /** Временный пароль: до смены приложение показывает только экран смены пароля */
  mustChangePassword: boolean;
  /** Включённые модули клуба */
  modules: ModuleKey[];
  /** Владелец уже прошёл окно первого входа */
  onboardingDone: boolean;
  /** Отрасль клуба: подписи на экране */
  industry?: Industry;
  /** Все бизнесы этого входа (один логин — несколько бизнесов) */
  businesses?: Business[];
}

/** Бизнес аккаунта: для переключателя в шапке */
export interface Business {
  clubId: number;
  name: string;
  industry: Industry;
  role: Role;
  blocked: boolean;
  canReports: boolean;
}

/** Цифры бизнеса за период — «Все мои бизнесы» */
export interface BusinessNumbers {
  revenue: number;
  netProfit: number;
  expenses: number;
  cashNet: number;
  cardNet: number;
  checks: number;
  avgCheck: number;
}

export interface AccountOverview {
  from: string;
  to: string;
  businesses: Array<Business & {
    current: boolean;
    numbers: BusinessNumbers | null;
    previous: BusinessNumbers | null;
    shiftOpen: boolean | null;
    debts: number | null;
  }>;
  total: { numbers: BusinessNumbers; previous: BusinessNumbers } | null;
}

/** Модули по выбору владельца; клиенты и долги, сотрудники, настройки, аудит и отчёты есть всегда */
export type ModuleKey = 'stations' | 'bar' | 'shifts' | 'expenses' | 'bookings' | 'debts' | 'telegram' | 'salon' | 'cafe';

export interface PlatformClub {
  id: number;
  name: string;
  status: 'active' | 'blocked';
  createdAt: string;
  blockedAt: string | null;
  industry?: Industry;
  staffCount: number;
  owner: { id: number; username: string; fullName: string; lastSeenAt: string | null; mustChangePassword: boolean } | null;
}

export interface ActiveSession {
  id: number;
  stationId: number;
  stationName?: string;
  stationZone?: string;
  startedAt: string;
  hourlyRate: number;
  playersCount: number | null;
  rateKind: 'standard' | 'group';
  openedBy: string | null;
  mode: SessionMode;
  plannedMinutes: number | null;
  fixedAmount: number | null;
  packageName: string | null;
  pausedAt: string | null;
  pausedSeconds: number;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  customerDiscountPct: number;
  note: string;
  /** Старт с опозданием: на сколько минут раньше нажатия «Старт» пошло время и почему */
  lateMinutes: number;
  lateReason: string;
  /** Минуты, добавленные продлениями (их можно убрать) */
  extendedMinutes: number;
  /** Сумма за время при досрочном завершении; null — не применимо */
  earlyAmount: number | null;
  minutes: number;
  timeAmount: number;
  barAmount: number;
  totalAmount: number;
  paidAmount: number;
  debtAmount: number;
  remainingToPay: number;
  remainingSeconds: number | null;
  timeUp: boolean;
}

export interface BarSale {
  id: number;
  createdAt: string;
  total: number;
  createdBy: number;
  /** qtyUnit 1000 — товар на вес, qty в граммах */
  items: Array<{ name: string; qty: number; unitPrice?: number; amount: number; qtyUnit?: number }>;
}

export interface SessionDetail extends ActiveSession {
  barSales: BarSale[];
  serverNow: string;
}

export interface Station {
  id: number;
  name: string;
  /** Необязательная зона, которую владелец пишет сам: «VIP», «Зал 1» */
  zone: string;
  hourlyRate: number;
  groupEnabled: boolean;
  groupRate: number | null;
  isActive: boolean;
  sortOrder: number;
  icon: StationIcon;
  idleSince: string | null;
  activeSession: ActiveSession | null;
}

export interface SessionRow {
  id: number;
  stationId: number;
  stationName: string;
  stationZone: string;
  status: 'closed' | 'cancelled';
  startedAt: string;
  endedAt: string | null;
  hourlyRate: number;
  minutes: number | null;
  amount: number | null;
  amountFinal: number | null;
  barAmount: number;
  discountAmount: number;
  discountReason: string;
  totalDue: number | null;
  debtAmount: number;
  paymentMethod: MethodLabel | null;
  note: string;
  playersCount: number | null;
  rateKind: 'standard' | 'group';
  mode: SessionMode;
  plannedMinutes: number | null;
  pausedSeconds: number;
  lateMinutes: number;
  lateReason: string;
  customerName: string | null;
  openedBy: string | null;
  closedBy: string | null;
  shiftId: number | null;
}

export interface Product {
  id: number;
  name: string;
  price: number;
  /** Кафе: варианты и добавки блюда */
  options?: ProductOption[];
  category: string;
  isActive: boolean;
  sortOrder: number;
  costPrice: number;
  /** Остаток на баре — с него продают */
  stockQty: number;
  /** На складе (если клуб ведёт склад отдельно от бара) */
  warehouseQty: number;
  lowStockThreshold: number;
  unit: 'pcs' | 'l' | 'kg' | 'portion';
  /** На вес: цена и себестоимость за кг, остатки (stockQty, warehouseQty, порог) — в граммах */
  byWeight?: boolean;
  trackStock: boolean;
  barcode: string;
  isPinned: boolean;
  lowStock: boolean;
  outOfStock: boolean;
}

export interface SaleRow {
  id: number;
  createdAt: string;
  total: number;
  paymentMethod: MethodLabel | null;
  sessionId: number | null;
  stationName: string | null;
  customerName: string | null;
  note: string;
  createdBy: string;
  createdById: number;
  editable: boolean;
  /** Сколько вернули покупателю по чеку */
  returned?: number;
  /** qtyUnit 1000 — товар на вес, qty в граммах */
  items: Array<{ name: string; qty: number; amount: number; qtyUnit?: number }>;
}

/** Чек для возврата */
export interface ReturnInfo {
  id: number;
  createdAt: string;
  total: number;
  paymentMethod: string | null;
  /** Почему возврат нельзя оформить (null — можно) */
  blocker: string | null;
  items: Array<{ id: number; productId: number; name: string; qty: number; qtyUnit: number; amount: number; returnedQty: number; refunded: number }>;
  returns: Array<{ id: number; createdAt: string; total: number; method: 'cash' | 'card'; reason: string; by: string | null }>;
}

export interface ReturnableSale {
  id: number;
  createdAt: string;
  total: number;
  paymentMethod: string | null;
  createdBy: string;
  returned: number;
  items: Array<{ name: string; qty: number; qtyUnit: number }>;
}

export interface Summary {
  club: { name: string; openTime: string; closeTime: string };
  stations: { total: number; busy: number; timeUp: number; paused: number };
  timeUpSessions: Array<{ sessionId: number; stationId: number; stationName: string }>;
  shift: null | {
    id: number;
    openedAt: string;
    openedBy: string | null;
    revenue: number;
    expectedCash: number;
    cashIn: number;
    cardIn: number;
    expenses: number;
    checklist: { done: number; total: number };
  };
  today: null | { revenue: number; expenses: number; netProfit: number; sessionsCount: number };
  debts: { total: number; customers: number; dueCount: number; unapprovedCount: number; unapprovedTotal: number };
  lowStock: number;
  /** Брони ближайших часов (если модуль включён) */
  bookings: { upcoming: Booking[]; late: number } | null;
}

export interface Channel {
  sessions: number;
  /** Салон: оплаты визитов */
  services?: number;
  bar: number;
  debtRepayments: number;
  refunds: number;
  totalIn: number;
  expenses: number;
  net: number;
}

export interface ShiftSummary {
  id: number;
  status: 'open' | 'closed' | 'confirmed';
  openedAt: string | null;
  openedBy: string | null;
  closedAt: string | null;
  closedBy: string | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  note: string;
  /** Записка следующей смене (пишется при сдаче) */
  handoverNote: string;
  /** Отмеченные пункты чек-листов открытия и закрытия */
  checklist: { open: string[]; close: string[] };
  cashStart: number;
  cashActual: number | null;
  discrepancy: number | null;
  revenue: number;
  timeRevenue: number;
  barRevenue: number;
  /** Салон */
  servicesRevenue?: number;
  visitsCount?: number;
  discounts: number;
  sessionsCount: number;
  totalMinutes: number;
  cash: Channel;
  card: Channel;
  expenses: number;
  withdrawals: number;
  deposits: number;
  movements: Array<{ id: number; kind: 'withdrawal' | 'deposit'; amount: number; comment: string; createdAt: string; user: string | null }>;
  debtsIssued: number;
  expectedCash: number;
  activeSessions: number;
  /** Отчёт смены: закрытые сессии по точкам и по тем, кто открывал время */
  byStation?: ShiftBreakdownRow[];
  byStaff?: ShiftBreakdownRow[];
  /** Ревизия бара при сдаче: ждали / по факту; недостача в деньгах (минус — излишек) */
  barRevision?: BarRevisionRow[] | null;
  barShortage?: number | null;
  /** Открытая смена: что сейчас должно быть на баре */
  barExpected?: Array<{ productId: number; name: string; price: number; expected: number; byWeight?: boolean }>;
}

export interface BarRevisionRow {
  productId: number;
  name: string;
  price: number;
  expected: number;
  actual: number;
  /** На вес: expected и actual — граммы */
  byWeight?: boolean;
}

export interface ShiftBreakdownRow {
  name: string;
  sessions: number;
  minutes: number;
  total: number;
}

export interface ShiftListRow {
  id: number;
  status: 'open' | 'closed' | 'confirmed';
  openedAt: string | null;
  closedAt: string | null;
  openedBy: string | null;
  closedBy: string | null;
  openedById: number | null;
  closedById: number | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
  cashStart: number;
  sessionsCount: number;
  totalMinutes: number;
  cashExpected: number;
  cardExpected: number;
  cashActual: number | null;
  discrepancy: number | null;
  revenue: number | null;
  expenses: number | null;
  note: string;
  handoverNote: string;
  /** Отмеченные пункты чек-листов открытия и закрытия */
  checklist: { open: string[]; close: string[] };
  barRevision: BarRevisionRow[] | null;
  barShortage: number | null;
}

export interface Report {
  label: string;
  from: string;
  to: string;
  shiftId: number | null;
  kpi: {
    revenue: number;
    grossRevenue: number;
    netProfit: number;
    profitabilityPct: number;
    cashNet: number;
    cardNet: number;
    sessionsCount: number;
    totalMinutes: number;
    avgCheck: number;
    /** Чеки: сессии + визиты салона + отдельные продажи бара */
    checksCount?: number;
    avgSessionMinutes: number;
    occupancyPct: number;
    barMarginPct: number;
  };
  cash: Channel;
  card: Channel;
  debts: {
    issued: number;
    issuedFromSessions: number;
    issuedFromBar: number;
    issuedManual: number;
    repaid: number;
    repaidCash: number;
    repaidCard: number;
    repaidPending: number;
    repaidDisputed: number;
    writtenOff: number;
    outstandingTotal: number;
    outstandingCustomers: number;
  };
  directions: {
    byZone: Array<{ zone: string; sessionsCount: number; totalMinutes: number; revenue: number }>;
    timeRevenue: number;
    barRevenue: number;
    barSalesCount: number;
    /** Возвраты товара (уже вычтены из barRevenue) */
    returns?: number;
    returnsCount?: number;
    servicesRevenue?: number;
    visitsCount?: number;
    cogs: number;
    barMargin: number;
    discounts: number;
    expenses: number;
    revenue: number;
    netProfit: number;
  };
  expensesByCategory: Array<{ category: string; total: number; count: number }>;
  byStation: Array<{ stationId: number; name: string; zone: string; sessionsCount: number; totalMinutes: number; revenue: number }>;
  byHour: Array<{ hour: number; revenue: number; sessions: number }>;
  days: Array<{ day: string; sessionsCount: number; totalMinutes: number; revenue: number; barRevenue: number; discounts: number; totalRevenue: number }>;
  topProducts: Array<{ name: string; qty: number; qtyUnit?: number; revenue: number; cogs: number }>;
  discountReasons: Array<{ reason: string; count: number; total: number }>;
  byEmployee: Array<{ userId: number; name: string; sessions: number; sales: number; revenue: number; discounts: number; shortage: number; avgCheck: number }>;
  /** Прошлый такой же период (вчера, прошлая неделя…) */
  compare: null | {
    revenue: number;
    netProfit: number;
    revenueDeltaPct: number | null;
    cashNet?: number;
    cardNet?: number;
    expenses?: number;
    checks?: number;
    avgCheck?: number;
  };
  /** Несколько прошлых таких же периодов и текущий (последний) — для сравнения столбиками */
  history?: Array<{ from: string; to: string; revenue: number; netProfit: number; checks: number }> | null;
  /** Брони за период (если модуль включён) */
  bookings: BookingStats | null;
}

export interface DetailRow {
  id: number;
  at: string;
  amount: number;
  title: string;
  subtitle: string;
}

/** Статус доверия клиента: решает администратор, система подсказывает по истории */
export type TrustStatus = 'reliable' | 'normal' | 'watch' | 'stop';

export interface CreditHistory {
  debtsCount: number;
  totalBorrowed: number;
  closedCount: number;
  onTimeCount: number;
  writtenOffCount: number;
  onTimeRate: number | null;
  avgDaysToRepay: number | null;
  maxOverdueDays: number;
  currentOverdueDays: number;
  balance: number;
  nextDueDate: string | null;
  suggestedStatus: TrustStatus;
  suggestion: string;
}

export interface CustomerRef {
  id: number;
  name: string;
  phone: string;
  trustStatus: TrustStatus;
}

export interface Customer {
  id: number;
  name: string;
  phone: string;
  note: string;
  defaultDiscountPct: number;
  isActive: boolean;
  createdAt: string;
  debt: number;
  trustStatus: TrustStatus;
  /** Личный лимит; null — лимит по статусу из настроек клуба */
  personalLimit: number | null;
  guarantorId: number | null;
  consentAt: string | null;
  visits?: number;
  lastVisit?: string | null;
}

/** Карточка клиента: данные, лимит, кредитная история, поручитель и последние визиты */
export interface CustomerDetail extends Customer {
  limit: number;
  credit: CreditHistory;
  guarantor: CustomerRef | null;
  sessions: Array<{ id: number; startedAt: string; minutes: number; total: number; paymentMethod: string; stationName: string }>;
}

export interface Debtor {
  customerId: number;
  name: string;
  phone: string;
  amount: number;
  paid: number;
  writtenOff: number;
  remaining: number;
  debtsCount: number;
  oldestAt: string | null;
  lastAt: string;
  dueDate: string | null;
  createdBy: string | null;
  /** Погашений, которые ещё не утвердил владелец */
  unapproved: number;
}

export type ReviewStatus = 'pending' | 'approved' | 'disputed';

export interface ApprovalRow {
  paymentId: number;
  at: string;
  amount: number;
  method: 'cash' | 'card';
  shiftId: number | null;
  status: ReviewStatus;
  note: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  customerId: number;
  customerName: string;
  customerPhone: string;
  receivedBy: string | null;
  receivedById: number | null;
}

export interface DebtHistory {
  customer: CustomerRef & { personalLimit: number | null; consentAt: string | null; guarantor: CustomerRef | null };
  limit: number;
  credit: CreditHistory;
  total: number;
  paid: number;
  writtenOff: number;
  remaining: number;
  oldestActiveAt: string | null;
  dueDate: string | null;
  events: Array<{
    id: number;
    type: 'debt' | 'payment' | 'writeoff' | 'correction';
    at: string;
    /** Плюс — долг вырос, минус — уменьшился */
    amount: number;
    /** Остаток после этой записи */
    balance: number;
    title: string;
    user: string | null;
    debtId: number;
    paymentId?: number;
    method?: string;
    canVoid: boolean;
    debtRemaining?: number;
    review?: { status: ReviewStatus; note: string; at: string | null; by: string | null };
  }>;
}

export interface CallRow {
  customerId: number;
  name: string;
  phone: string;
  trustStatus: TrustStatus;
  balance: number;
  dueDate: string;
  overdueDays: number;
  lastPaymentAt: string | null;
  lastReminderAt: string | null;
  /** Чем кончился последний разговор: не взял трубку, оплатит сегодня, обещал к дате */
  lastReminderOutcome?: 'no_answer' | 'today' | 'promised' | null;
  lastReminderPromiseDate?: string | null;
}

export interface Expense {
  id: number;
  amount: number;
  category: ExpenseCategory;
  paymentMethod: PayMethod;
  comment: string;
  createdAt: string;
  shiftId: number | null;
  createdBy: string | null;
}
export type ExpenseCategory = 'purchase' | 'salary' | 'rent' | 'utilities' | 'other';

export interface StaffUser {
  id: number;
  username: string;
  fullName: string;
  role: Role;
  isActive: boolean;
  permissions: Permission[];
  customized: boolean;
  discountLimitPct: number;
  writeoffLimit: number | null;
  /** Салон: работает мастером и его процент от услуг */
  isMaster: boolean;
  commissionPct: number;
  /** Входит общим логином из другого своего бизнеса: пароль здесь не меняется */
  sharedLogin?: boolean;
  lastSeenAt: string | null;
  createdAt: string;
  onShift: boolean;
}

export interface BusinessSettings {
  name: string;
  phone: string;
  address: string;
  openTime: string;
  closeTime: string;
  allowNegativeStock: boolean;
  /** Владелец сам работает за кассой */
  ownerWorks?: boolean;
  /** Склад отдельно от бара */
  separateWarehouse: boolean;
  creditLimitNormal: number;
  creditLimitReliable: number;
  debtTermDays: number;
  debtReasons: string[];
  /** Брони: «опаздывает» и «не пришёл» — минут от начала; на сколько дней вперёд */
  bookingGraceMin: number;
  bookingNoShowMin: number;
  bookingDaysAhead: number;
  /** Старт с опозданием: не больше стольких минут; 0 — выключен */
  lateStartMaxMin: number;
  /** Чек-листы открытия и закрытия смены */
  checklistOpen: string[];
  checklistClose: string[];
  timezone?: string;
}

/** Что нужно знать, принимая смену: записка прошлой смены и чек-листы клуба */
export interface Handover {
  note: { shiftId: number; text: string; by: string | null; closedAt: string } | null;
  checklistOpen: string[];
  checklistClose: string[];
}

export interface Announcement {
  id: number;
  text: string;
  by: string | null;
  createdAt: string;
  expiresAt: string | null;
}

export type BookingStatus = 'booked' | 'arrived' | 'cancelled' | 'no_show';

export interface Booking {
  id: number;
  stationId: number;
  stationName: string;
  stationZone: string;
  customerId: number;
  customerName: string;
  customerPhone: string;
  startsAt: string;
  endsAt: string;
  minutes: number;
  /** «Без лимита» (VIP): стол до закрытия клуба, оплата по факту */
  unlimited: boolean;
  status: BookingStatus;
  /** Время наступило, клиента ждём */
  waiting: boolean;
  /** Опаздывает дольше допустимого */
  late: boolean;
  playersCount: number | null;
  note: string;
  sessionId: number | null;
  createdBy: string | null;
  createdAt: string;
  closedBy: string | null;
  closedAt: string | null;
  cancelReason: string;
}

export interface BookingDay {
  date: string;
  openTime: string;
  closeTime: string;
  graceMin: number;
  noShowMin: number;
  daysAhead: number;
  stations: Array<{ id: number; name: string; zone: string; icon: string; hourlyRate: number }>;
  rows: Booking[];
}

export interface BookingStats {
  total: number;
  arrived: number;
  noShow: number;
  cancelled: number;
  booked: number;
}

export interface RatePlan {
  id: number;
  name: string;
  zone: string | null;
  stationId: number | null;
  startsAt: string;
  endsAt: string;
  daysMask: number;
  hourlyRate: number;
  priority: number;
  isActive: boolean;
}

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
  availableNow: boolean;
}

export interface AuditRow {
  id: number;
  createdAt: string;
  action: string;
  entity: string;
  entityId: number | null;
  oldValue: unknown;
  newValue: unknown;
  note: string;
  user: string | null;
}

/** Часть расчёта с клиентом: оплата частями + остаток в долг */
export interface Settlement {
  payments: Array<{ method: PayMethod; amount: number }>;
  debt?: { customerId?: number; customerName?: string; phone?: string; dueDate?: string; reason?: string; overrideReason?: string };
}

/* ==================== План зала ==================== */
export type RoomType = 'ps' | 'pool' | 'vip' | 'service' | 'hall';
export type PlanItemKind = 'door' | 'desk' | 'counter' | 'stairs';
export interface PlanRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface PlanRoom extends PlanRect {
  id: string;
  name: string;
  type: RoomType;
}
export interface PlanItem extends PlanRect {
  id: string;
  kind: PlanItemKind;
  label: string;
}
export interface PlanFloor {
  id: number;
  name: string;
  hint: string;
  w: number;
  h: number;
  rooms: PlanRoom[];
  items: PlanItem[];
}
export interface PlanPlacement extends PlanRect {
  stationId: number;
  floorId: number;
  /** Куда смотрит экран приставки: 0 — вверх, 1 — вправо, 2 — вниз, 3 — влево */
  rot: number;
}
export interface FloorPlan {
  floors: PlanFloor[];
  placements: PlanPlacement[];
}

/* ============================== Салон ============================== */

export interface SalonService {
  id: number;
  name: string;
  category: string;
  price: number;
  durationMin: number;
  /** Свой процент мастеру за услугу; null — процент мастера */
  commissionPct: number | null;
  isActive: boolean;
  sortOrder: number;
}

export interface SalonMaster {
  id: number;
  name: string;
  commissionPct: number;
  /** Визит, который мастер сейчас обслуживает */
  busyVisitId: number | null;
  /** Рабочие часы на дату запроса; null — выходной */
  hours?: { from: string; to: string } | null;
  /** Откуда часы: свой график, исключение на дату или часы салона */
  hoursBasis?: 'schedule' | 'day_off' | 'salon';
  hoursNote?: string;
}

/** График мастера: неделя и исключения на даты */
export interface MasterSchedule {
  id: number;
  name: string;
  /** false — работает в часы салона */
  custom: boolean;
  week: Array<{ dow: number; from: string | null; to: string | null }>;
  dayOffs: Array<{ id: number; day: string; from: string | null; to: string | null; note: string }>;
}

export interface SalonSettings {
  onlineBooking: boolean;
  remindMin: 0 | 60 | 120 | 180 | 1440;
  daysAhead: number;
  telegramModule: boolean;
  botConfigured: boolean;
  bookingLink: string | null;
}

export interface FreeSlot {
  time: string;
  startsAt: string;
  masterIds: number[];
}

export type VisitStatus = 'booked' | 'waiting' | 'in_service' | 'finished' | 'done' | 'cancelled' | 'no_show';

export interface VisitItem {
  id: number;
  serviceId: number | null;
  name: string;
  price: number;
  qty: number;
  durationMin: number;
  commissionAmount: number | null;
}

export interface Visit {
  id: number;
  status: VisitStatus;
  masterId: number | null;
  masterName: string | null;
  customerId: number | null;
  customerName: string | null;
  customerPhone: string | null;
  startsAt: string | null;
  endsAt: string | null;
  queuedAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  note: string;
  items: VisitItem[];
  durationMin: number;
  servicesAmount: number;
  productsAmount: number;
  discountAmount: number;
  totalDue: number | null;
  paymentMethod: MethodLabel | null;
  commissionAmount: number;
  cancelReason: string;
  /** Клиент записался сам через Telegram-бота */
  source?: 'staff' | 'telegram';
  /** Клиент нажал «Приду» в напоминании */
  clientConfirmed?: boolean;
  reminded?: boolean;
  createdAt: string;
}

export interface MasterEarning {
  masterId: number;
  name: string;
  visits: number;
  services: number;
  products: number;
  commission: number;
}

/* ============================== Кафе ============================== */

export interface CafeTable {
  id: number;
  name: string;
  zone: string;
  seats: number;
  sortOrder: number;
  isActive: boolean;
}

export type CafeItemStatus = 'new' | 'sent' | 'cooking' | 'ready' | 'served' | 'cancelled';

/** Вариант или добавка блюда (кафе) */
export interface ProductOption {
  id: number;
  kind: 'one' | 'add';
  group: string;
  name: string;
  priceDelta: number;
}

export interface CafeItem {
  id: number;
  productId: number;
  name: string;
  /** Выбранные варианты и добавки — снимок на момент заказа */
  options: Array<{ id: number; group: string; name: string; priceDelta: number }>;
  price: number;
  qty: number;
  note: string;
  status: CafeItemStatus;
  cancelReason: string;
  createdAt: string;
  sentAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
}

export interface CafeOrder {
  id: number;
  tableId: number | null;
  tableName: string | null;
  status: 'open' | 'paid' | 'cancelled';
  guests: number;
  label: string;
  note: string;
  waiterId: number | null;
  waiterName: string | null;
  openedAt: string;
  closedAt: string | null;
  items: CafeItem[];
  total: number;
  newCount: number;
  readyCount: number;
  discountAmount: number;
  serviceAmount: number;
  cancelReason: string;
}

export interface KitchenItem {
  id: number;
  orderId: number;
  name: string;
  qty: number;
  note: string;
  options: string[];
  status: 'sent' | 'cooking' | 'ready';
  sentAt: string;
  cookingAt: string | null;
  readyAt: string | null;
  tableName: string | null;
  label: string;
  waiterName: string | null;
}
