import { randomBytes } from 'node:crypto';
import { HttpError } from '../../middleware/errors.js';
import type { FiscalLine } from '../lib/fiscal.js';
import type { FiscalProviderId, OnlineProviderId, ProviderField, ProviderInfo } from './payments.types.js';
import { clickNotify } from './payments.click.js';
import { paymeNotify } from './payments.payme.js';

/**
 * Провайдеры онлайн-оплаты и фискального чека. Каждый — отдельное описание с одним и тем же набором функций,
 * остальная система с ними не знакома: подключить Click / Payme / Uzum или виртуальную кассу — значит
 * дописать функции здесь и включить ready. Ключи мерчанта у каждого бизнеса свои (таблица integrations).
 */

interface InvoiceInput {
  id: number;
  amount: number;
  description: string;
  publicToken: string;
  settings: Record<string, string>;
  secrets: Record<string, string>;
  /** Внешний адрес сервера — для ссылки на страницу оплаты */
  origin: string;
}

/** Заявка глазами провайдера: то, что нужно для проверки уведомления */
export interface StoredOnline {
  id: number;
  status: string;
  amount: number;
  externalId: string;
  providerData: Record<string, unknown>;
  createdAt: Date;
  expiresAt: Date | null;
}

/** Доступ провайдера к заявкам своего бизнеса — без SQL в описании провайдера */
export interface OnlineStore {
  byId(id: number): Promise<StoredOnline | null>;
  byExternal(externalId: string): Promise<StoredOnline | null>;
  /** Деньги уже учтены: проведены в расчёте или зачислены гостю на баланс. Нет — их можно вернуть гостю. Заявка — уже взятая byId/byExternal */
  bound(id: number): Promise<boolean>;
  update(id: number, patch: { externalId?: string; providerData?: Record<string, unknown> }): Promise<void>;
  /** false — заявку успели отменить: деньги брать нельзя, провайдеру нужен отказ, и он вернёт их гостю */
  markPaid(id: number, providerData?: Record<string, unknown>): Promise<boolean>;
  markCancelled(id: number, reason: string, providerData?: Record<string, unknown>): Promise<void>;
  /** Транзакции Payme, созданные в промежутке [from, to] (мс) — для сверки GetStatement */
  statement(from: number, to: number): Promise<StoredOnline[]>;
}

export interface NotificationInput {
  body: unknown;
  headers: Record<string, string | undefined>;
  settings: Record<string, string>;
  secrets: Record<string, string>;
  store: OnlineStore;
}

/** Ответ провайдеру в его формате (Payme — JSON-RPC, Click — JSON с error/error_note и т.п.) */
export interface NotificationReply {
  status: number;
  body: unknown;
}

export interface OnlineProvider extends ProviderInfo {
  id: OnlineProviderId;
  /** Сколько минут ждём оплату по ссылке */
  ttlMinutes: number;
  createInvoice(a: InvoiceInput): Promise<{ externalId: string; payUrl: string }>;
  /** Уведомление провайдера о платеже (адрес — /api/public/pay/<провайдер>/hook/<токен бизнеса>) */
  notify?(a: NotificationInput): Promise<NotificationReply>;
}

interface FiscalInput {
  id: number;
  kind: 'sale' | 'refund';
  total: number;
  cash: number;
  cashless: number;
  lines: FiscalLine[];
  /** Для возврата — исходный чек */
  refundOf: { fiscalSign: string; receiptNo: string } | null;
  settings: Record<string, string>;
  secrets: Record<string, string>;
  createdAt: Date;
}

export interface FiscalProvider extends ProviderInfo {
  id: FiscalProviderId;
  send(a: FiscalInput): Promise<{ fiscalSign: string; receiptNo: string; receiptUrl: string }>;
}

function notConnected(title: string): never {
  throw new HttpError(501, `${title}: подключение ещё не готово — нужен кабинет мерчанта и проверка в песочнице провайдера`, 'NOT_CONNECTED');
}

// ── Онлайн-оплата ─────────────────────────────────────────────────────────────

const testOnline: OnlineProvider = {
  id: 'test',
  title: 'Тестовая оплата',
  ready: true,
  test: true,
  note: 'Деньги не списываются: QR открывает тестовую страницу «банка», где можно оплатить или отказаться. Для проверки кассы, не для гостей.',
  fields: [],
  ttlMinutes: 15,
  async createInvoice(a) {
    return { externalId: `test-${a.id}`, payUrl: `${a.origin}/pay/test/${a.publicToken}` };
  },
};

const payme: OnlineProvider = {
  id: 'payme',
  title: 'Payme',
  ready: true,
  test: false,
  note: 'Merchant API: Payme сам спрашивает сервер о заявке и сообщает о проведении и отмене. В кабинете Payme Business укажите адрес для уведомлений (ниже) и поле счёта. Сначала проверьте в песочнице Payme с тестовым ключом.',
  fields: [
    { key: 'merchantId', label: 'ID мерчанта (кассы)', secret: false, required: true, placeholder: 'из кабинета Payme Business' },
    { key: 'accountField', label: 'Поле счёта', secret: false, required: false, hint: 'Как назван параметр заказа в кабинете Payme, обычно order_id', placeholder: 'order_id' },
    { key: 'key', label: 'Ключ кассы', secret: true, required: true },
    { key: 'testKey', label: 'Тестовый ключ', secret: true, required: false, hint: 'Для песочницы Payme' },
  ],
  ttlMinutes: 30,
  async createInvoice(a) {
    // Ссылка оплаты Payme: base64 от «m=мерчант;ac.поле=заказ;a=сумма в тийинах»
    const field = a.settings.accountField || 'order_id';
    const params = `m=${a.settings.merchantId};ac.${field}=${a.id};a=${a.amount * 100}`;
    return { externalId: '', payUrl: `https://checkout.paycom.uz/${Buffer.from(params).toString('base64')}` };
  },
  notify: paymeNotify,
};

const click: OnlineProvider = {
  id: 'click',
  title: 'Click',
  ready: true,
  test: false,
  note: 'Click Shop API: подготовка и завершение платежа с подписью. В кабинете Click Merchant укажите адрес ниже и как Prepare URL, и как Complete URL.',
  fields: [
    { key: 'serviceId', label: 'Service ID', secret: false, required: true },
    { key: 'merchantId', label: 'Merchant ID', secret: false, required: true },
    { key: 'merchantUserId', label: 'Merchant User ID', secret: false, required: false },
    { key: 'secretKey', label: 'Секретный ключ', secret: true, required: true },
  ],
  ttlMinutes: 30,
  async createInvoice(a) {
    const q = new URLSearchParams({ service_id: a.settings.serviceId, merchant_id: a.settings.merchantId, amount: String(a.amount), transaction_param: String(a.id) });
    return { externalId: '', payUrl: `https://my.click.uz/services/pay?${q}` };
  },
  notify: clickNotify,
};

const uzum: OnlineProvider = {
  id: 'uzum',
  title: 'Uzum Bank',
  ready: false,
  test: false,
  note: 'Merchant API Uzum: проверка, создание, подтверждение и отмена платежа. Подключим, когда у клуба будет договор и доступы.',
  fields: [
    { key: 'serviceId', label: 'Service ID', secret: false, required: true },
    { key: 'login', label: 'Логин API', secret: true, required: true },
    { key: 'password', label: 'Пароль API', secret: true, required: true },
  ],
  ttlMinutes: 30,
  async createInvoice() {
    notConnected('Uzum Bank');
  },
};

const ONLINE: OnlineProvider[] = [testOnline, payme, click, uzum];

// ── Фискальный чек ────────────────────────────────────────────────────────────

const ikpuFields: ProviderField[] = [
  { key: 'serviceIkpu', label: 'ИКПУ услуг', secret: false, required: false, hint: 'Игровое время, услуги салона, проживание — 17 цифр из tasnif.soliq.uz' },
  { key: 'goodsIkpu', label: 'ИКПУ товаров по умолчанию', secret: false, required: false, hint: 'Если у товара свой ИКПУ не заполнен' },
];

const testFiscal: FiscalProvider = {
  id: 'test',
  title: 'Тестовая касса',
  ready: true,
  test: true,
  note: 'Чеки никуда не уходят: касса отвечает выдуманным фискальным признаком. Видно, какие чеки и с какими ИКПУ ушли бы в налоговую.',
  fields: [
    ...ikpuFields,
    { key: 'simulate', label: 'Имитация сбоя', secret: false, required: false, hint: 'Впишите fail — касса «не отвечает», чеки встают в повтор', check: true },
  ],
  async send(a) {
    if (a.settings.simulate === 'fail') throw new Error('Касса не отвечает (имитация сбоя)');
    return { fiscalSign: `TEST-${randomBytes(6).toString('hex').toUpperCase()}`, receiptNo: String(a.id), receiptUrl: '' };
  },
};

const ofd: FiscalProvider = {
  id: 'ofd',
  title: 'Виртуальная касса (ОФД)',
  ready: false,
  test: false,
  note: 'Онлайн-касса через оператора фискальных данных. Оператора выберем при запуске — ключи можно сохранить заранее.',
  fields: [
    { key: 'tin', label: 'ИНН / ПИНФЛ', secret: false, required: true },
    { key: 'terminalId', label: 'ID кассы (фискального модуля)', secret: false, required: true },
    ...ikpuFields,
    { key: 'token', label: 'Ключ доступа', secret: true, required: true },
  ],
  async send() {
    notConnected('Виртуальная касса');
  },
};

const FISCAL: FiscalProvider[] = [testFiscal, ofd];

export function onlineProvider(id: string): OnlineProvider | null {
  return ONLINE.find((p) => p.id === id) ?? null;
}

export function fiscalProvider(id: string): FiscalProvider | null {
  return FISCAL.find((p) => p.id === id) ?? null;
}

const info = (p: ProviderInfo): ProviderInfo => ({ id: p.id, title: p.title, ready: p.ready, test: p.test, note: p.note, fields: p.fields });

export function providerCatalog(): { online: ProviderInfo[]; fiscal: ProviderInfo[] } {
  return { online: ONLINE.map(info), fiscal: FISCAL.map(info) };
}
