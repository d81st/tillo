/**
 * Набор модуля (учебник, глава 7): всё, что модуль из modules/ берёт из ядра сервера, — только отсюда (`@hub/kit`).
 * Модуль не лезет во внутренности apps/hub: что здесь нет — то ядро модулям не обещает. Добавить сюда — осознанно,
 * одной строкой, когда это понадобилось модулю. Экран отсюда не импортирует ничего, кроме типов.
 */

// Серверные функции: функция вошедшего сотрудника и открытая (http/rpc.ts)
export { fn, openFn, type FnMeta } from './http/rpc.js';
// База: пул в контексте бизнеса (RLS), запрос, транзакция, числа из pg
export { pool, query, asSystem, withBusinessContext } from './db/pool.js';
/** Ограничение частоты для функций без входа (QR-меню гостя) */
export { rateLimit } from './http/rate-limit.js';
export { withTx, num, numOrNull, setReason, type Db } from './core/lib/db.js';
// Настройки сервера (адрес сайта, ключи из окружения)
export { config } from './config.js';
// Поиск по тексту: строка для LIKE с экранированием % и _
export { likeContains } from './core/lib/like.js';
// Вошедший сотрудник (context.user в серверной функции)
export type { AuthUser } from './middleware/auth.js';
// Ошибка с кодом ответа и полем формы — экран показывает её под полем
export { HttpError } from './middleware/errors.js';
// Аудит и живые данные (тему функции объявляют в meta.live; changed — для тем других разделов)
export { audit } from './core/lib/audit.js';
export { changed } from './core/live/index.js';
/** Подписка на темы бизнеса — только для постоянных подключений приложений (*.device.ts, http/sockets.ts) */
export { subscribe as subscribeLive } from './core/live/index.js';
export type { SocketAccept } from './http/sockets.js';
// Права сотрудника вне meta (часть ответа — только тем, у кого есть право)
export { assertPerm, can, isManager, MONEY_PERMS, seesShiftMoney, watches } from './middleware/auth.js';
// Смена и время бизнеса; деньги смены считает ядро (их же берут «Отчёты» и сводка в шапке)
export { assertShiftNotClosed, getOpenShift, requireOpenShift } from './core/lib/shift.js';
export { forgetHeaderMoney, shiftSummary } from './core/reports/index.js';
export type { Channel as CashChannel } from './core/reports/reports.filter.js';
// Настройки бизнеса (чек-листы смены и т. п.) и товары (сумма строки продажи)
export { getSettings } from './core/lib/settings.js';
/** Товар к продаже: проверка, остаток, списание со склада (оплата заказа кафе — как продажа бара) */
export { assertForSale, assertSellable, lineAmount, loadForSale, takeStock } from './core/products/index.js';
/** Расход материалов по рецепту: проверка ингредиентов, себестоимость, списание (услуги салона) */
export { assertIngredients, lockIngredients, recipeCost, restoreVisitStock, takeIngredients, type RecipeLine } from './core/products/index.js';
export { businessDayRange } from './core/lib/period.js';
export { businessLocalNow, inWindow, minutesUntil, timeToMinutes, todayInBusinessTz } from './core/lib/clock.js';
// Оплата: способы, расчёт (деньги, долг, предоплата), клиент по ссылке или новый, телефон, баллы лояльности
/** Возвратные чеки в налоговую: отмена услуги и отмена погашения долга */
export { queueDebtPaymentVoid, queueRefund } from './core/lib/fiscal.js';
export { moneyBack, methodLabel, payBack, paymentPartSchema, settle, settlementSchema } from './core/lib/settlement.js';
export { customerRefSchema, resolveCustomer } from './core/lib/customers.js';
export { normalizePhone } from './core/lib/phone.js';
export { earnPoints, linkLoyaltyEntry, loyaltyInputSchema, redeemPoints, undoLoyalty } from './core/lib/loyalty.js';
// Договоры ядра, к которым модуль подключает свои части: отчёт, баллы доверия, держатели продажи бара
export { periodCond, periodParams, type ReportFilter, type ReportPart } from './core/reports/index.js';
export { businessTz, computeTrust, countByCustomer, getTrustConfig, levelOf, offpeakSql, type TrustSource } from './core/trust/index.js';
export { annulSale, type SaleHolder, type SaleOrigin } from './core/sales/index.js';
// Telegram: отправка, оповещения владельцу; раздел бота модуля (заказ из каталога магазина) и места клиента
export {
  escapeHtml,
  notifyPhones,
  OWNER_KB,
  ownerAlertTargets,
  placesOf,
  rememberPlace,
  send,
  telegramBotUsername,
  tg,
  type BotSection,
  type TelegramLink,
} from './core/telegram/index.js';

/** Документы по шаблону (Word): вид документа модуля, выдача, сборка .docx; для тестов — маленький .docx и его текст */
export { issueState, renderDocument, type DocumentField, type DocumentKind, type IssueState } from './core/documents/index.js';
/** Сборка .docx и чтение его текста — тестам бланков. Функцией: большие библиотеки Word не должны грузиться вместе с сервером */
export const docxTools = async () => ({ ...(await import('./core/documents/documents.docx.js')), ...(await import('./core/documents/documents.testkit.js')) });
/** Вложения: свои фото и документы у объектов модуля */
export { countFiles, countImagesMany, filesEnabled, listEmbeddable, readStoredBytes, type FileOwner } from './core/files/index.js';
/** Нумерация: свой ряд номеров у модуля (дела, заключения) */
export type { StartPart } from './core/start/index.js';
export { checkManualNumber, nextNumber, type NumberSeries } from './core/numbering/index.js';
/** Суммы и даты для документов: прописью по-узбекски, денежный и десятичный вид, узбекская дата */
export { formatDecimal, formatMoney, formatUzDate, numberToWordsUz } from './core/lib/words.js';
export { contentHash } from './core/lib/content-hash.js';
/** Папка modules/ на диске: бланки .docx модулей читаются из исходников (на сервере лежит весь репозиторий) */
export { MODULES_DIR } from './paths.js';
/** Онлайн-оплата (пополнение баланса гостя ПК-зала по ссылке): счёт, его состояние, включена ли у бизнеса */
export { createOnlineInvoice, getOnlinePayment, onlineConfig } from './core/payments/index.js';
/** Лицо бизнеса (логотип, цвет) — для страниц модуля без входа; услуга не подключена — null */
export { brandKit, brandMark, brandOf, type BrandView } from './core/brand/index.js';
/** Подписка бизнеса и оплата за единицы модуля (компьютеры ПК-зала) */
export { DEFAULT_GRACE_DAYS, subscriptionOf } from './core/lib/subscription.js';
export type { BillingUnit } from './core/billing/billing.units.js';
export type { ModuleKey } from './core/lib/modules.js';
/** Вход сотрудника в установленное приложение (касса зала) тем же логином и паролем, что на сайте */
export { verifyCredentials } from './core/auth/index.js';
/**
 * API для установленных приложений (касса ПК-зала, `/api/club-app`): формат адресов и JSON зафиксирован у приложений,
 * которые уже стоят в залах, поэтому это адреса, а не серверные функции. Только в файлах `*.device.ts` — следит
 * тест `kit.test.ts`; всё остальное в модулях — серверные функции (`fn`).
 */
export { withDefaults, type NativeRoutes } from './http/native.js';
export { parseBody, parseId } from './middleware/errors.js';
export { requestOrigin } from './http/request.js';
export type { FastifyRequest } from 'fastify';
// Демо-бизнес для переговоров: сценарий отрасли (глава 34)
export type { DemoKit, DemoScenario } from './core/demo/index.js';
