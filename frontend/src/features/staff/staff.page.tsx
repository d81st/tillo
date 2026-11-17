import { useState } from 'react';
import { useAuth } from '../../shared/auth';
import { usePolling } from '../../shared/hooks';
import { formatAgo, formatUZS, initials, ROLE_LABELS } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { usePageRefresh } from '../../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Field, FormStep, Menu, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, Toolbar, cardItem, cardList, cardListCols, fieldMsg, formRow, itemMain, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../shared/ui';
import { intRange, login, password as passwordRule, required } from '../../shared/validate';
import type { ModuleKey, Permission, Role } from '../../shared/types';
import type { StaffUser } from './staff.types';
import { useTerms } from '../../shared/industry';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Alert } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import * as staffApi from './staff.api';

interface Resp {
  users: StaffUser[];
  permissions: Permission[];
  presets: Record<Role, Permission[]>;
}

/**
 * Права сгруппированы по областям. У каждого: что даёт, и на примере — что будет, если включить и если выключить.
 * modules — право имеет смысл, только если включён хотя бы один из модулей.
 */
type PermItem = { perm: Permission; label: string; desc: string; on: string; off: string; modules?: ModuleKey[] };
const GROUPS: Array<{ title: string; items: PermItem[] }> = [
  {
    title: 'Смены и сессии',
    items: [
      { perm: 'session.start', label: 'Старт сессий', desc: 'Запуск времени на точках, продление, пауза, перенос на другую точку', on: 'Гость пришёл — кассир сам запускает PS 5 на час, продлевает на 30 минут, ставит на паузу.', off: 'Кассир не может запустить время — только смотрит на табло. Запускает тот, у кого право есть.', modules: ['stations'] },
      { perm: 'session.close', label: 'Закрытие и приём оплаты', desc: 'Завершать сессии и принимать деньги за игру', on: 'Гость уходит — кассир завершает время и принимает оплату наличными или картой.', off: 'Кассир не закроет сессию и не примет деньги — завершает другой сотрудник смены.', modules: ['stations'] },
      { perm: 'shift.open', label: 'Открытие смены', desc: 'Начинать смену и вносить наличные на начало', on: 'Утром кассир открывает смену: «в кассе 200 000» — и начинает работать.', off: 'Сам смену не откроет. Без открытой смены продажи и игры недоступны — смену открывает другой.', modules: ['shifts'] },
      { perm: 'shift.close', label: 'Сдача смены', desc: 'Закрывать смену со сверкой кассы, инкассация', on: 'Вечером кассир пересчитывает наличные, вписывает «по факту» и сдаёт смену.', off: 'Смену не сдаст — это сделает администратор или сменщик.', modules: ['shifts'] },
      { perm: 'shift.confirm', label: 'Подтверждение смен', desc: 'Проверять сданные смены и принимать их', on: 'Видит недостачу 5 000 в сданной смене, разбирается и принимает смену.', off: 'Сданные смены только просматривает — принимает владелец или администратор.', modules: ['shifts'] },
      { perm: 'tournaments.manage', label: 'Турниры', desc: 'Создавать турниры, записывать участников, строить сетку и вносить результаты', on: 'Вечером кассир проводит турнир по FIFA: записывает игроков, принимает взносы, вносит счёт матчей.', off: 'Турниры только смотрит — проводит администратор.', modules: ['stations'] },
      { perm: 'bookings.manage', label: 'Брони', desc: 'Записывать, переносить и отменять брони, отмечать «пришёл» и «не пришёл»', on: 'Звонит клиент: «на 20:00 PS 5» — кассир сам ставит бронь, потом отмечает, что пришёл.', off: 'Брони только видит в расписании — записывает другой сотрудник.', modules: ['bookings'] },
    ],
  },
  {
    title: 'Бар',
    items: [
      { perm: 'bar.sell', label: 'Продажа бара', desc: 'Продавать товары в общую кассу и на столы; приход и пересчёт товара', on: 'Гость купил колу — кассир пробивает её в кассу или записывает на стол. Принимает приход от поставщика.', off: 'Касса товаров для него закрыта: продать и принять товар нельзя.', modules: ['bar'] },
      { perm: 'bar.manage', label: 'Товары и склад', desc: 'Добавлять товары, менять цены и себестоимость, вести склад', on: 'Может завести новый товар и поднять цену колы с 9 000 до 10 000.', off: 'Цены и список товаров не меняет — продаёт по тем, что задал владелец или администратор.', modules: ['bar'] },
    ],
  },
  {
    title: 'Деньги',
    items: [
      { perm: 'sales.refund', label: 'Возврат товара', desc: 'Принимать товар обратно от покупателя и отдавать деньги из кассы', on: 'Покупатель вернул бракованный сок — кассир оформляет возврат и отдаёт деньги из кассы.', off: 'Возврат не оформит — зовёт администратора. Так никто не «вернёт» деньги себе в карман.', modules: ['bar'] },
      { perm: 'session.void', label: 'Отмена операций', desc: 'Отменять сессии, продажи и ошибочные оплаты долгов — аннулирует выручку', on: 'Пробили продажу дважды — кассир сам удаляет лишний чек в любой момент смены.', off: 'Удалить может только свою продажу в первые 5 минут. Позже — только администратор.' },
      { perm: 'discount.apply', label: 'Скидки', desc: 'Давать скидку в пределах лимита (ниже — «лимит скидки»)', on: 'Постоянному гостю кассир делает скидку 10% — с причиной, она попадёт в отчёт.', off: 'Скидку дать нельзя — все платят полную цену.', modules: ['stations', 'bar', 'salon', 'cafe', 'shop'] },
      { perm: 'debts.manage', label: 'Долги', desc: 'Записывать долги, принимать их оплату, списывать (ниже — «лимит списания»)', on: 'Гостю не хватило 20 000 — кассир записывает долг на его телефон, потом принимает оплату.', off: 'Кнопки «В долг» нет — гость платит сразу полностью.', modules: ['debts'] },
      { perm: 'debts.approve', label: 'Утверждение погашений', desc: 'Сверять кассу и утверждать принятые оплаты долгов (обычно — только владелец)', on: 'Кассир принял 50 000 в счёт долга — этот человек проверяет, что деньги в кассе, и утверждает.', off: 'Погашения утверждает владелец — пока он не подтвердил, оплата ждёт проверки.', modules: ['debts'] },
      { perm: 'payroll.manage', label: 'Зарплата сотрудников', desc: 'Ставки, премии и штрафы, авансы и выплаты (обычно — только владелец)', on: 'Видит оклады и ставки всех сотрудников, выдаёт аванс из кассы и выплачивает остаток в конце месяца.', off: 'Чужие зарплаты не видит — только свою, в аккаунте.' },
      { perm: 'expenses.manage', label: 'Расходы', desc: 'Записывать и удалять расходы, платить поставщикам', on: 'Купили воду за 4 000 из кассы — кассир записывает расход, касса сходится.', off: 'Расход не запишет — деньги из кассы на покупки берёт администратор.', modules: ['expenses'] },
    ],
  },
  {
    title: 'Салон',
    items: [
      { perm: 'visits.manage', label: 'Запись и очередь', desc: 'Записывать клиентов ко всем мастерам, вести живую очередь, передавать клиента другому мастеру', on: 'Администратор салона записывает клиента к Азизу на 15:00 и ставит гостя без записи в очередь.', off: 'Запись ко всем мастерам недоступна — только свои клиенты, если есть право мастера.', modules: ['salon'] },
      { perm: 'visits.own', label: 'Свои клиенты (мастер)', desc: 'Видеть свои записи и общую очередь, отмечать «начал / закончил», свой заработок', on: 'Мастер с телефона видит, кто к нему записан, и отмечает «начал» и «закончил».', off: 'Мастер не видит своих записей в приложении — всё ведёт администратор салона.', modules: ['salon'] },
      { perm: 'visits.pay', label: 'Оплата визитов', desc: 'Принимать деньги за услуги; мастеру — только за своих клиентов', on: 'Мастер сам принимает оплату за стрижку, деньги идут в кассу смены.', off: 'Клиент платит на кассе — администратору или кассиру.', modules: ['salon'] },
      { perm: 'services.manage', label: 'Услуги и цены', desc: 'Справочник услуг, цены, длительность, процент мастеру', on: 'Может добавить услугу «Детская стрижка» за 40 000 и поменять процент мастеру.', off: 'Услуги и цены не меняет — работает по готовому прайсу.', modules: ['salon'] },
    ],
  },
  {
    title: 'Кафе',
    items: [
      { perm: 'orders.manage', label: 'Заказы (официант)', desc: 'Открывать заказы на столы и с собой, добавлять блюда, отправлять на кухню, отмечать «подано»', on: 'Официант с телефона принимает заказ за столом 3 и отправляет его на кухню.', off: 'Заказы не принимает — только смотрит зал.', modules: ['cafe'] },
      { perm: 'orders.pay', label: 'Счёт и оплата', desc: 'Принимать оплату заказа, отменять блюда, ушедшие на кухню', on: 'Официант сам закрывает счёт стола и принимает оплату.', off: 'Официант зовёт кассира — счёт закрывает тот, у кого право есть.', modules: ['cafe'] },
      { perm: 'kitchen.view', label: 'Экран кухни (повар)', desc: 'Видеть заказы кухни, отмечать «готовлю» и «готово»', on: 'Повар видит новые блюда со звуком и отмечает «готово» — официант сразу знает.', off: 'Экран кухни недоступен.', modules: ['cafe'] },
      { perm: 'tables.manage', label: 'Столы зала', desc: 'Добавлять и менять столы, процент обслуживания', on: 'Может добавить «Топчан 3» на террасе и поставить обслуживание 10%.', off: 'Столы и обслуживание не меняет.', modules: ['cafe'] },
    ],
  },
  {
    title: 'Магазин и доставка',
    items: [
      { perm: 'shop.manage', label: 'Заказы магазина', desc: 'Собирать заказ из общего каталога: самовывоз или доставка', on: 'Клиент написал список — кассир собирает заказ из тех же товаров, что на кассе.', off: 'Заказы магазина не собирает.', modules: ['shop'] },
      { perm: 'shop.pay', label: 'Оплата заказа магазина', desc: 'Принять деньги в общую кассу и списать товар со склада', on: 'Заказ оплачен наличными — чек и склад те же, что у обычной продажи.', off: 'Оплату заказа принимает кассир.', modules: ['shop'] },
      { perm: 'delivery.manage', label: 'Доставка', desc: 'Отмечать заказ магазина: у курьера и вручили', on: 'Курьер забрал заказ — на экране доставки он «в пути», потом «вручили».', off: 'Статус доставки не меняет.', modules: ['delivery'] },
      { perm: 'hotel.manage', label: 'Номера и заезд', desc: 'Заводить номера, бронировать и заселять гостей', on: 'Администратор селит гостя в 204 с 12 по 15 мая.', off: 'Номера и брони не ведёт.', modules: ['hotel'] },
      { perm: 'hotel.pay', label: 'Оплата проживания', desc: 'Принять оплату ночей в общую кассу при выезде', on: 'Гость выезжает — кассир принимает оплату за ночи, номер становится на уборку.', off: 'Выезд с оплатой делает кассир.', modules: ['hotel'] },
    ],
  },
  {
    title: 'Учебный центр',
    items: [
      { perm: 'school.manage', label: 'Ученики и группы', desc: 'Записывать учеников, вести группы и курсы, отмечать посещаемость любой группы', on: 'Администратор записывает Азиза в группу «IELTS вечер» с 15-го — начисление считается само.', off: 'Учеников и группы не ведёт.', modules: ['school'] },
      { perm: 'school.pay', label: 'Оплата обучения', desc: 'Принять оплату за месяц в общую кассу', on: 'Мама Азиза платит за ноябрь — деньги в кассе смены, долг ученика уменьшился.', off: 'Оплату за обучение принимает администратор.', modules: ['school'] },
      { perm: 'school.own', label: 'Свои группы (учитель)', desc: 'Видеть свои группы и расписание, отмечать посещаемость своих занятий', on: 'Учитель с телефона отмечает, кто пришёл на урок; родителю пропустившего приходит сообщение.', off: 'Своих групп не видит.', modules: ['school'] },
      { perm: 'school.refund', label: 'Возврат за обучение', desc: 'Вернуть переплату из кассы, когда ученик ушёл', on: 'Ученик ушёл посреди месяца — администратор возвращает переплату наличными.', off: 'Возврат переплаты делает администратор.', modules: ['school'] },
    ],
  },
  { title: 'Отчёты', items: [{ perm: 'reports.view', label: 'Отчёты', desc: 'Выручка, прибыль, кассы за любой период', on: 'Видит выручку и прибыль за неделю и месяц, сравнение с прошлым периодом.', off: 'Видит только текущую смену — общие цифры бизнеса скрыты.' }] },
  {
    title: 'Администрирование',
    items: [
      { perm: 'stations.manage', label: 'Точки и тарифы', desc: 'Добавлять точки, менять цены и тарифы', on: 'Может добавить PS 5 №2 и поставить ночной тариф 20 000 в час.', off: 'Точки и цены за час не меняет.', modules: ['stations'] },
      { perm: 'staff.manage', label: 'Сотрудники', desc: 'Добавлять сотрудников и менять их права', on: 'Может завести нового кассира и выдать ему права — но не больше, чем есть у самого себя.', off: 'Раздел «Сотрудники» скрыт.' },
      { perm: 'settings.manage', label: 'Настройки бизнеса', desc: 'Название, часы работы, лимиты и сроки долгов, модули', on: 'Может поменять часы работы и лимит долга для клиентов.', off: 'Настройки бизнеса только просматривает.' },
      { perm: 'audit.view', label: 'Аудит', desc: 'Журнал всех изменений: кто, что и когда сделал', on: 'Видит, кто удалил продажу, поменял цену или дал скидку.', off: 'Журнал изменений скрыт.' },
    ],
  },
];

/** Подсказка к праву: что даёт и на примере — включено / выключено */
function PermHint({ it }: { it: PermItem }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span>{it.desc}</span>
      <span className="text-[12.5px]"><b className="text-money-in">Вкл.</b> {it.on}</span>
      <span className="text-[12.5px]"><b className="text-money-out">Выкл.</b> {it.off}</span>
    </span>
  );
}

function StaffSheet({ u, presets, onClose, onDone }: { u: StaffUser | null; presets: Resp['presets']; onClose: () => void; onDone: () => void }) {
  const { user: me, hasModule } = useAuth();
  const terms = useTerms();
  const { run, pending } = useAction();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState(u?.fullName ?? '');
  const [role, setRole] = useState<Role>(u?.role ?? 'operator');
  const [perms, setPerms] = useState<Permission[]>(u?.permissions ?? presets.operator);
  const [discountLimit, setDiscountLimit] = useState(String(u?.discountLimitPct ?? 0));
  const [writeoff, setWriteoff] = useState<number | null>(u?.writeoffLimit ?? 0);
  const [isMaster, setIsMaster] = useState(u?.isMaster ?? false);
  const [commission, setCommission] = useState(String(u?.commissionPct ?? 40));
  const salon = hasModule('salon');
  const cafe = hasModule('cafe');

  const isOwner = role === 'owner';
  const preset = presets[role] ?? [];
  const customized = !isOwner && (perms.length !== preset.length || perms.some((p) => !preset.includes(p)));
  const iAmOwner = me?.role === 'owner';
  const toggle = (p: Permission, on: boolean) => setPerms((xs) => (on ? [...new Set([...xs, p])] : xs.filter((x) => x !== p)));
  const form = useFormError([
    ['fullName', required(fullName, 'Укажите имя — иначе в отчётах будет непонятно, кто работал')],
    ['username', !u && login(username)],
    ['password', !u && passwordRule(password)],
    ['discountLimitPct', !isOwner && perms.includes('discount.apply') && intRange(discountLimit, 0, 100, 'Лимит скидки — целое число от 0 до 100')],
    ['commissionPct', salon && (isMaster || role === 'master') && intRange(commission, 0, 100, 'Процент — целое число от 0 до 100')],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      fullName: fullName.trim(),
      role,
      permissions: isOwner ? undefined : perms,
      discountLimitPct: Number(discountLimit) || 0,
      writeoffLimit: writeoff ?? 0,
      ...(salon ? { isMaster: role === 'master' || isMaster, commissionPct: Number(commission) || 0 } : {}),
      ...(u ? {} : { username: username.trim(), password }),
    };
    const r = await run(() => staffApi.saveUser(u?.id, body), {
      success: u ? 'Сотрудник сохранён' : 'Сотрудник добавлен',
      onError: form.handle,
    });
    if (r) onDone();
  }

  return (
    <Sheet
      title={u ? u.fullName || u.username : 'Новый сотрудник'}
      onClose={onClose}
      locked={pending}
      wide
      footer={<SheetActions onCancel={onClose} primaryText={u ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} />}
    >
      <FormStep n={1} title="Кто это">
      <Field label="Имя *" hint="Нужно, чтобы в отчётах и аудите было видно, кто работал" error={form.of('fullName')}>

        <Input type="text" value={fullName} maxLength={100} placeholder="Алишер" onChange={(e) => setFullName(e.target.value)} />
      </Field>
      {!u && (
        <div className={formRow}>
          <Field label="Логин *" error={form.of('username')}>
            <Input type="text" value={username} autoCapitalize="none" autoCorrect="off" placeholder="alisher" onChange={(e) => setUsername(e.target.value)} />
          </Field>
          <Field label="Пароль *" error={form.of('password')} hint="мин. 8 символов">
            <Input type="text" value={password} autoCapitalize="none" autoCorrect="off" onChange={(e) => setPassword(e.target.value)} />
          </Field>
        </div>
      )}
      </FormStep>

      <FormStep n={2} title="Роль">
      <Field label="Роль *" error={form.of('role')}>
        <NativeSelect
          value={role}
          onChange={(e) => {
            const r = e.target.value as Role;
            setRole(r);
            setPerms(presets[r] ?? []);
            if (r !== 'operator' && Number(discountLimit) === 0) setDiscountLimit('100');
          }}
          disabled={u?.role === 'owner'}
        >
          <option value="operator">Кассир</option>
          {(salon || hasModule('school') || role === 'master') && <option value="master">{!salon && hasModule('school') ? 'Учитель' : 'Мастер'}</option>}
          {(cafe || role === 'waiter') && <option value="waiter">Официант</option>}
          {(cafe || role === 'cook') && <option value="cook">Повар</option>}
          {(iAmOwner || role === 'admin') && <option value="admin">Администратор</option>}
          {role === 'owner' && <option value="owner">Владелец</option>}
        </NativeSelect>
      </Field>

      {salon && (
        <div className="rounded-md border border-border px-3 pt-1 pb-2">
          {role !== 'master' && (
            <Switch checked={isMaster} onChange={setIsMaster} label="Работает мастером" description="Появится в списке мастеров при записи; процент считается с его услуг" />
          )}
          {(role === 'master' || isMaster) && (
            <Field label="Процент мастеру от услуг" hint="Если у услуги свой процент — берётся он" error={form.of('commissionPct')}>
              <NumberStepper value={commission} onChange={setCommission} min={0} max={100} step={5} suffix="%" label="Процент мастеру" />
            </Field>
          )}
        </div>
      )}
      </FormStep>

      <FormStep n={3} title="Права" aside={isOwner ? undefined : customized ? 'изменено' : 'как у роли'}>
      {isOwner ? (
        <Alert variant="info">
          <Icon name="shield" size={20} />
          <span>Права владельца зафиксированы. Владелец наблюдает и управляет людьми: отчёты, аудит, сотрудники и их права, настройки, цены и справочники, приём сданных смен, утверждение погашений. В работу смены он не вмешивается — время, продажи, деньги кассы, скидки, расходы, приход и списание товара ведут администратор и кассиры.</span>
        </Alert>
      ) : (
        <>
          {form.of('permissions') && <div className={fieldMsg}>{form.of('permissions')}</div>}
          {GROUPS.map((g) => ({ ...g, items: g.items.filter((it) => !it.modules || it.modules.some(hasModule)) }))
            .filter((g) => g.items.length > 0)
            .map((g) => (
            <div className="rounded-md border border-border px-3 pt-1 pb-2" key={g.title}>
              <div className="pt-2.5 pb-0.5 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">
                {/* Подписи по отрасли: без точек — просто «Смены», «Бар» в магазине — «Касса» */}
                {g.title === 'Смены и сессии' && !hasModule('stations') ? 'Смены' : g.title === 'Бар' ? terms.bar : g.title}
              </div>
              {g.items.map((it) => (
                <Switch key={it.perm} checked={perms.includes(it.perm)} onChange={(v) => toggle(it.perm, v)} label={it.perm === 'bar.sell' && terms.bar !== 'Бар' ? 'Продажа товаров' : it.label} description={<PermHint it={it} />} />
              ))}
              {g.title === 'Деньги' && perms.includes('discount.apply') && (
                <Field label="Лимит скидки, %" hint="Например, «может давать скидку до 10%»" error={form.of('discountLimitPct')}>
                  <NumberStepper value={discountLimit} onChange={setDiscountLimit} min={0} max={100} step={5} suffix="%" label="Лимит скидки" />
                </Field>
              )}
              {g.title === 'Деньги' && hasModule('debts') && perms.includes('debts.manage') && (
                <Field label="Лимит списания долга" hint="Сколько сотрудник может списать за раз" error={form.of('writeoffLimit')}>
                  <MoneyInput value={writeoff} onChange={setWriteoff} />
                </Field>
              )}
            </div>
          ))}
        </>
      )}
      </FormStep>
    </Sheet>
  );
}

function PasswordSheet({ u, onClose }: { u: StaffUser; onClose: () => void }) {
  const { run, pending } = useAction();
  const [pwd, setPwd] = useState('');
  const form = useFormError([['newPassword', passwordRule(pwd)]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => staffApi.resetPassword(u.id, { newPassword: pwd }), { success: 'Пароль изменён', onError: form.handle });
    if (r) onClose();
  }
  return (
    <Sheet title={`Новый пароль — ${u.fullName || u.username}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={submit} loading={pending} />}>
      <Field label="Пароль *" hint="Минимум 8 символов. Все входы сотрудника будут сброшены." error={form.of('newPassword')}>
        <Input type="text" value={pwd} autoCapitalize="none" autoCorrect="off" onChange={(e) => setPwd(e.target.value)} />
      </Field>
    </Sheet>
  );
}

export default function StaffPage() {
  const { user: me } = useAuth();
  const confirm = useConfirm();
  const { run } = useAction();
  const data = usePolling(() => staffApi.listUsers<Resp>(), 0);
  usePageRefresh(data.refresh);
  const [edit, setEdit] = useState<StaffUser | 'new' | null>(null);
  const [pwdFor, setPwdFor] = useState<StaffUser | null>(null);
  const [attach, setAttach] = useState(false);
  // Владелец нескольких бизнесов: администраторы других его бизнесов, которых можно добавить сюда без пароля
  const attachable = usePolling(
    () => (me?.role === 'owner' ? staffApi.listAttachableAdmins<Array<{ accountId: number; username: string; fullName: string; business: string }>>() : Promise.resolve([])),
    0,
    [me?.role],
  );
  const d = data.data;

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh}>
        {(attachable.data ?? []).length > 0 && (
          <Button tone="secondary" size="sm" icon="users" onClick={() => setAttach(true)}>
            Админ из другого бизнеса
          </Button>
        )}
        <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit('new')} disabled={!d}>
          Сотрудник
        </Button>
      </Toolbar>
      {data.error && <ErrorState message={data.error} onRetry={data.refresh} />}
      <div className={cn(cardList, cardListCols)}>
        {data.loading && !d ? (
          <Skeleton lines={5} />
        ) : !d || d.users.length === 0 ? (
          <EmptyState icon="users" title="Сотрудников нет" />
        ) : (
          d.users.map((u) => {
            const editable = u.role !== 'owner' || me?.role === 'owner';
            return (
              <div key={u.id} {...cardItem()} style={{ opacity: u.isActive ? 1 : 0.6 }}>
                <Avatar><AvatarFallback>{initials(u.fullName || u.username)}</AvatarFallback></Avatar>
                <button type="button" className={itemMain} style={{ textAlign: 'left' }} onClick={() => editable && setEdit(u)}>
                  <div className={itemTitle}>{u.fullName || u.username}</div>
                  <div className={itemSub}>
                    {u.username}
                    {' '}· ID {u.id}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap" style={{ gap: 6, marginTop: 6 }}>
                    <Badge tone={u.role === 'owner' ? 'accent' : u.role === 'admin' ? 'info' : 'neutral'}>{ROLE_LABELS[u.role]}</Badge>
                    {u.onShift && <Badge tone="success">на смене</Badge>}
                    {!u.isActive && <Badge tone="danger">отключён</Badge>}
                    {u.sharedLogin && <Badge>общий вход</Badge>}
                    {u.customized && <Badge tone="warning">права изменены</Badge>}
                    {u.permissions.includes('discount.apply') && u.role !== 'owner' && <Badge>скидка до {u.discountLimitPct}%</Badge>}
                    {u.permissions.includes('debts.manage') && u.role !== 'owner' && u.writeoffLimit ? <Badge>списание до {formatUZS(u.writeoffLimit)}</Badge> : null}
                  </div>
                  <div className={itemSub} style={{ marginTop: 4 }}>
                    {u.lastSeenAt ? `активность ${formatAgo(Date.now() - new Date(u.lastSeenAt).getTime())}` : 'ещё не входил'}
                  </div>
                </button>
                {editable && u.id !== me?.id && (
                  <Menu
                    label={u.fullName || u.username}
                    items={[
                      { label: 'Изменить права', icon: 'edit', onClick: () => setEdit(u) },
                      // Общий вход из другого бизнеса: пароль человек меняет сам
                      ...(u.sharedLogin ? [] : [{ label: 'Новый пароль', icon: 'lock' as const, onClick: () => setPwdFor(u) }]),
                      {
                        label: u.isActive ? 'Отключить' : 'Включить',
                        icon: u.isActive ? 'lock' : 'check',
                        danger: u.isActive,
                        onClick: async () => {
                          const c = await confirm({
                            title: u.isActive ? `Отключить «${u.fullName || u.username}»?` : `Включить «${u.fullName || u.username}»?`,
                            message: u.isActive ? 'Сотрудник сразу потеряет доступ. История операций сохранится.' : undefined,
                            confirmText: u.isActive ? 'Отключить' : 'Включить',
                            danger: u.isActive,
                          });
                          if (!c.ok) return;
                          const r = await run(() => staffApi.setActive(u.id, { isActive: !u.isActive }), { success: u.isActive ? 'Сотрудник отключён' : 'Сотрудник включён' });
                          if (r) data.refresh();
                        },
                      },
                    ]}
                  />
                )}
              </div>
            );
          })
        )}
      </div>
      {attach && (
        <Sheet title="Администратор из другого бизнеса" onClose={() => setAttach(false)}>
          <div className="text-[14px] text-muted-foreground">
            Человек станет администратором и здесь. Входит он тем же логином и переключается между бизнесами в шапке; права здесь настраиваются отдельно.
            Кассиру, мастеру, официанту и повару в каждом бизнесе заводят отдельный логин.
          </div>
          <div className={cardList}>
            {(attachable.data ?? []).map((a) => (
              <div {...cardItem()} key={a.accountId}>
                <div className={itemMain}>
                  <div className={itemTitle}>{a.fullName || a.username}</div>
                  <div className={itemSub}>
                    {a.username} · администратор в «{a.business}»
                  </div>
                </div>
                <Button
                  tone="primary"
                  size="sm"
                  onClick={async () => {
                    const r = await run(() => staffApi.attachAdmin({ accountId: a.accountId }), {
                      success: `${a.fullName || a.username} — администратор и здесь`,
                    });
                    if (r) {
                      setAttach(false);
                      data.refresh();
                      attachable.refresh();
                    }
                  }}
                >
                  Добавить
                </Button>
              </div>
            ))}
          </div>
        </Sheet>
      )}
      {edit && d && <StaffSheet u={edit === 'new' ? null : edit} presets={d.presets} onClose={() => setEdit(null)} onDone={() => { setEdit(null); data.refresh(); }} />}
      {pwdFor && <PasswordSheet u={pwdFor} onClose={() => setPwdFor(null)} />}
    </div>
  );
}
