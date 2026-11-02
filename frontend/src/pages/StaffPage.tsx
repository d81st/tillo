import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { usePolling } from '../shared/hooks';
import { formatAgo, formatUZS, initials, ROLE_LABELS } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh } from '../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Field, FormStep, Menu, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, Toolbar, cardItem, cardList, cardListCols, fieldMsg, formRow, itemMain, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../shared/ui';
import { intRange, login, password as passwordRule, required } from '../shared/validate';
import type { ModuleKey, Permission, Role, StaffUser } from '../shared/types';
import { useTerms } from '../shared/industry';
import { cn } from '@/lib/utils';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Alert } from '@/components/ui/alert';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';

interface Resp {
  users: StaffUser[];
  permissions: Permission[];
  presets: Record<Role, Permission[]>;
}

/** Права сгруппированы по областям, у каждого — описание последствий */
/** modules — право имеет смысл, только если включён хотя бы один из модулей */
const GROUPS: Array<{ title: string; items: Array<{ perm: Permission; label: string; desc: string; modules?: ModuleKey[] }> }> = [
  {
    title: 'Смены и сессии',
    items: [
      { perm: 'session.start', label: 'Старт сессий', desc: 'Запуск времени на точках, продление, пауза, перенос', modules: ['stations'] },
      { perm: 'session.close', label: 'Закрытие и приём оплаты', desc: 'Завершать сессии и принимать деньги', modules: ['stations'] },
      { perm: 'shift.open', label: 'Открытие смены', desc: 'Начинать смену с наличными на начало', modules: ['shifts'] },
      { perm: 'shift.close', label: 'Сдача смены', desc: 'Закрывать смену со сверкой кассы, инкассация', modules: ['shifts'] },
      { perm: 'shift.confirm', label: 'Подтверждение смен', desc: 'Проверять и исправлять сданные смены', modules: ['shifts'] },
      { perm: 'bookings.manage', label: 'Брони', desc: 'Записывать, переносить и отменять брони, отмечать «пришёл» и «не пришёл»', modules: ['bookings'] },
    ],
  },
  {
    title: 'Бар',
    items: [
      { perm: 'bar.sell', label: 'Продажа бара', desc: 'Продавать товары в кассу и на столы', modules: ['bar'] },
      { perm: 'bar.manage', label: 'Товары и склад', desc: 'Цены, себестоимость, приход и списание', modules: ['bar'] },
    ],
  },
  {
    title: 'Деньги',
    items: [
      { perm: 'sales.refund', label: 'Возврат товара', desc: 'Принимать товар обратно от покупателя и отдавать деньги из кассы', modules: ['bar'] },
      { perm: 'session.void', label: 'Отмена операций', desc: 'Отменять сессии, продажи и ошибочные оплаты долгов — может аннулировать выручку' },
      { perm: 'discount.apply', label: 'Скидки', desc: 'Давать скидку в пределах лимита', modules: ['stations', 'bar', 'salon', 'cafe'] },
      { perm: 'debts.manage', label: 'Долги', desc: 'Записывать долги, принимать их оплату, списывать', modules: ['debts'] },
      { perm: 'debts.approve', label: 'Утверждение погашений', desc: 'Сверять кассу и утверждать принятые оплаты долгов (обычно — только владелец)', modules: ['debts'] },
      { perm: 'expenses.manage', label: 'Расходы', desc: 'Записывать и удалять расходы', modules: ['expenses'] },
    ],
  },
  {
    title: 'Салон',
    items: [
      { perm: 'visits.manage', label: 'Запись и очередь', desc: 'Записывать клиентов ко всем мастерам, вести живую очередь, передавать клиента другому мастеру', modules: ['salon'] },
      { perm: 'visits.own', label: 'Свои клиенты (мастер)', desc: 'Видеть свои записи и общую очередь, отмечать «начал / закончил», свой заработок', modules: ['salon'] },
      { perm: 'visits.pay', label: 'Оплата визитов', desc: 'Принимать деньги за услуги; мастеру — только за своих клиентов', modules: ['salon'] },
      { perm: 'services.manage', label: 'Услуги и цены', desc: 'Справочник услуг, цены, длительность, процент мастеру', modules: ['salon'] },
    ],
  },
  {
    title: 'Кафе',
    items: [
      { perm: 'orders.manage', label: 'Заказы (официант)', desc: 'Открывать заказы на столы и с собой, добавлять блюда, отправлять на кухню, отмечать «подано»', modules: ['cafe'] },
      { perm: 'orders.pay', label: 'Счёт и оплата', desc: 'Принимать оплату заказа, отменять блюда, ушедшие на кухню', modules: ['cafe'] },
      { perm: 'kitchen.view', label: 'Экран кухни (повар)', desc: 'Видеть заказы кухни, отмечать «готовлю» и «готово»', modules: ['cafe'] },
      { perm: 'tables.manage', label: 'Столы зала', desc: 'Добавлять и менять столы', modules: ['cafe'] },
    ],
  },
  { title: 'Отчёты', items: [{ perm: 'reports.view', label: 'Отчёты', desc: 'Выручка, прибыль, кассы за любой период' }] },
  {
    title: 'Администрирование',
    items: [
      { perm: 'stations.manage', label: 'Точки и тарифы', desc: 'Добавлять точки, менять цены и тарифы', modules: ['stations'] },
      { perm: 'staff.manage', label: 'Сотрудники', desc: 'Добавлять сотрудников и менять их права' },
      { perm: 'settings.manage', label: 'Настройки клуба', desc: 'Название, лимиты и сроки долгов, модули' },
      { perm: 'audit.view', label: 'Аудит', desc: 'Журнал всех изменений' },
    ],
  },
];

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
    const r = await run(() => api(u ? `/api/users/${u.id}` : '/api/users', { method: u ? 'PUT' : 'POST', body }), {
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
          {(salon || role === 'master') && <option value="master">Мастер</option>}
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
          <span>Права владельца зафиксированы. Он видит всё и проверяет: отчёты, аудит, сотрудники, настройки, приём сданных смен, утверждение погашений. Работу кассира — время, смену, бар, долги — делают сотрудники; время владелец может только аварийно остановить.</span>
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
                <Switch key={it.perm} checked={perms.includes(it.perm)} onChange={(v) => toggle(it.perm, v)} label={it.perm === 'bar.sell' && terms.bar !== 'Бар' ? 'Продажа товаров' : it.label} description={it.desc} />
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
    const r = await run(() => api(`/api/users/${u.id}/password`, { method: 'POST', body: { newPassword: pwd } }), { success: 'Пароль изменён', onError: form.handle });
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
  const data = usePolling(() => api<Resp>('/api/users'), 0);
  usePageRefresh(data.refresh);
  const [edit, setEdit] = useState<StaffUser | 'new' | null>(null);
  const [pwdFor, setPwdFor] = useState<StaffUser | null>(null);
  const [attach, setAttach] = useState(false);
  // Владелец нескольких бизнесов: администраторы других его бизнесов, которых можно добавить сюда без пароля
  const attachable = usePolling(
    () => (me?.role === 'owner' ? api<Array<{ accountId: number; username: string; fullName: string; business: string }>>('/api/users/attachable-admins') : Promise.resolve([])),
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
                          const r = await run(() => api(`/api/users/${u.id}/active`, { method: 'POST', body: { isActive: !u.isActive } }), { success: u.isActive ? 'Сотрудник отключён' : 'Сотрудник включён' });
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
                    const r = await run(() => api('/api/users/attach-admin', { method: 'POST', body: { accountId: a.accountId } }), {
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
