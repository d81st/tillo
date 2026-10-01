import { useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { usePolling } from '../shared/hooks';
import { formatAgo, formatUZS, initials, ROLE_LABELS } from '../shared/format';
import { Icon } from '../shared/icons';
import { usePageRefresh } from '../shared/summary';
import { Badge, Button, EmptyState, ErrorState, Field, Menu, MoneyInput, Sheet, SheetActions, Skeleton, Switch, Toolbar, useAction, useConfirm, useFormError } from '../shared/ui';
import type { Permission, Role, StaffUser } from '../shared/types';

interface Resp {
  users: StaffUser[];
  permissions: Permission[];
  presets: Record<Role, Permission[]>;
}

/** Права сгруппированы по областям, у каждого — описание последствий */
const GROUPS: Array<{ title: string; items: Array<{ perm: Permission; label: string; desc: string }> }> = [
  {
    title: 'Смена и сессии',
    items: [
      { perm: 'session.start', label: 'Старт сессий', desc: 'Запуск времени на точках, продление, пауза, перенос' },
      { perm: 'session.close', label: 'Закрытие и приём оплаты', desc: 'Завершать сессии и принимать деньги' },
      { perm: 'shift.open', label: 'Открытие смены', desc: 'Начинать смену с наличными на начало' },
      { perm: 'shift.close', label: 'Сдача смены', desc: 'Закрывать смену со сверкой кассы, инкассация' },
      { perm: 'shift.confirm', label: 'Подтверждение смен', desc: 'Проверять и исправлять сданные смены' },
      { perm: 'session.void', label: 'Отмена операций', desc: 'Отменять сессии и продажи в любое время — может аннулировать выручку' },
    ],
  },
  {
    title: 'Бар',
    items: [
      { perm: 'bar.sell', label: 'Продажа бара', desc: 'Продавать товары в кассу и на столы' },
      { perm: 'bar.manage', label: 'Товары и склад', desc: 'Цены, себестоимость, приход и списание' },
    ],
  },
  {
    title: 'Деньги',
    items: [
      { perm: 'discount.apply', label: 'Скидки', desc: 'Давать скидку в пределах лимита' },
      { perm: 'debts.manage', label: 'Долги', desc: 'Оформлять, принимать оплату и списывать долги' },
      { perm: 'expenses.manage', label: 'Расходы', desc: 'Записывать и удалять расходы' },
    ],
  },
  { title: 'Отчёты', items: [{ perm: 'reports.view', label: 'Отчёты', desc: 'Выручка, прибыль, кассы за любой период' }] },
  {
    title: 'Администрирование',
    items: [
      { perm: 'stations.manage', label: 'Точки и тарифы', desc: 'Добавлять точки, менять цены и тарифы' },
      { perm: 'staff.manage', label: 'Сотрудники', desc: 'Добавлять сотрудников и менять их права' },
      { perm: 'settings.manage', label: 'Настройки бизнеса', desc: 'Название, часы работы, уведомления' },
      { perm: 'audit.view', label: 'Аудит', desc: 'Журнал всех изменений' },
    ],
  },
];

function StaffSheet({ u, presets, onClose, onDone }: { u: StaffUser | null; presets: Resp['presets']; onClose: () => void; onDone: () => void }) {
  const { user: me } = useAuth();
  const { run, pending } = useAction();
  const form = useFormError();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState(u?.fullName ?? '');
  const [role, setRole] = useState<Role>(u?.role ?? 'operator');
  const [perms, setPerms] = useState<Permission[]>(u?.permissions ?? presets.operator);
  const [discountLimit, setDiscountLimit] = useState(String(u?.discountLimitPct ?? 0));
  const [writeoff, setWriteoff] = useState<number | null>(u?.writeoffLimit ?? 0);
  const [telegramId, setTelegramId] = useState(u?.telegramId ?? '');

  const isOwner = role === 'owner';
  const preset = presets[role] ?? [];
  const customized = !isOwner && (perms.length !== preset.length || perms.some((p) => !preset.includes(p)));
  const iAmOwner = me?.role === 'owner';
  const toggle = (p: Permission, on: boolean) => setPerms((xs) => (on ? [...new Set([...xs, p])] : xs.filter((x) => x !== p)));

  async function submit() {
    form.clear();
    const body = {
      fullName: fullName.trim(),
      role,
      permissions: isOwner ? undefined : perms,
      discountLimitPct: Number(discountLimit) || 0,
      writeoffLimit: writeoff ?? 0,
      telegramId: telegramId.trim(),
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
      footer={<SheetActions onCancel={onClose} primaryText={u ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending} disabled={!fullName.trim() || (!u && (username.trim().length < 3 || password.length < 8))} />}
    >
      <Field label="Имя *" hint="Нужно, чтобы в отчётах и аудите было видно, кто работал" error={form.of('fullName')}>
        <input type="text" value={fullName} maxLength={100} placeholder="Алишер" onChange={(e) => setFullName(e.target.value)} />
      </Field>
      {!u && (
        <div className="form-row">
          <Field label="Логин *" error={form.of('username')}>
            <input type="text" value={username} autoCapitalize="none" autoCorrect="off" placeholder="alisher" onChange={(e) => setUsername(e.target.value)} />
          </Field>
          <Field label="Пароль *" error={form.of('password')} hint="мин. 8 символов">
            <input type="text" value={password} autoCapitalize="none" autoCorrect="off" onChange={(e) => setPassword(e.target.value)} />
          </Field>
        </div>
      )}
      <Field label="Telegram ID" hint={u?.telegramId ? 'Изменить нельзя — сбросьте в меню «⋯» и пригласите заново' : 'Для входа через Telegram. ID можно узнать у @userinfobot'} error={form.of('telegramId')}>
        <input type="text" inputMode="numeric" value={telegramId} readOnly={!!u?.telegramId} placeholder="123456789" onChange={(e) => setTelegramId(e.target.value.replace(/\D/g, ''))} />
      </Field>
      <Field label="Роль *" error={form.of('role')}>
        <select
          value={role}
          onChange={(e) => {
            const r = e.target.value as Role;
            setRole(r);
            setPerms(presets[r] ?? []);
            if (r !== 'operator' && Number(discountLimit) === 0) setDiscountLimit('100');
          }}
          disabled={u?.role === 'owner' && !iAmOwner}
        >
          <option value="operator">Кассир (OPERATOR_STAFF)</option>
          {(iAmOwner || role === 'admin') && <option value="admin">Администратор</option>}
          {(iAmOwner || role === 'owner') && <option value="owner">Владелец (BUSINESS_OWNER)</option>}
        </select>
      </Field>

      {isOwner ? (
        <div className="notice notice-info">
          <Icon name="shield" size={20} />
          <span>Владельцу доступно всё — права зафиксированы и не снимаются.</span>
        </div>
      ) : (
        <>
          <div className="row-between">
            <b>Права</b>
            {customized ? <Badge tone="warning">изменено относительно роли</Badge> : <Badge>как у роли</Badge>}
          </div>
          {form.of('permissions') && <div className="field-msg">{form.of('permissions')}</div>}
          {GROUPS.map((g) => (
            <div className="perm-group" key={g.title}>
              <div className="perm-group-title">{g.title}</div>
              {g.items.map((it) => (
                <Switch key={it.perm} checked={perms.includes(it.perm)} onChange={(v) => toggle(it.perm, v)} label={it.label} description={it.desc} />
              ))}
              {g.title === 'Деньги' && perms.includes('discount.apply') && (
                <Field label="Лимит скидки, %" hint="Например, «может давать скидку до 10%»">
                  <input type="number" inputMode="numeric" min={0} max={100} value={discountLimit} onChange={(e) => setDiscountLimit(e.target.value)} />
                </Field>
              )}
              {g.title === 'Деньги' && perms.includes('debts.manage') && (
                <Field label="Лимит списания долга" hint="Сколько сотрудник может списать за раз">
                  <MoneyInput value={writeoff} onChange={setWriteoff} />
                </Field>
              )}
            </div>
          ))}
        </>
      )}
    </Sheet>
  );
}

function PasswordSheet({ u, onClose }: { u: StaffUser; onClose: () => void }) {
  const { run, pending } = useAction();
  const form = useFormError();
  const [pwd, setPwd] = useState('');
  async function submit() {
    const r = await run(() => api(`/api/users/${u.id}/password`, { method: 'POST', body: { newPassword: pwd } }), { success: 'Пароль изменён', onError: form.handle });
    if (r) onClose();
  }
  return (
    <Sheet title={`Новый пароль — ${u.fullName || u.username}`} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={submit} loading={pending} disabled={pwd.length < 8} />}>
      <Field label="Пароль *" hint="Минимум 8 символов. Все входы сотрудника будут сброшены." error={form.of('newPassword')}>
        <input type="text" value={pwd} autoCapitalize="none" autoCorrect="off" onChange={(e) => setPwd(e.target.value)} />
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
  const d = data.data;

  return (
    <div>
      <Toolbar updatedAt={data.updatedAt} onRefresh={data.refresh}>
        <Button tone="primary" size="sm" icon="plus" onClick={() => setEdit('new')} disabled={!d}>
          Сотрудник
        </Button>
      </Toolbar>
      {data.error && <ErrorState message={data.error} onRetry={data.refresh} />}
      <div className="list">
        {data.loading && !d ? (
          <Skeleton lines={5} />
        ) : !d || d.users.length === 0 ? (
          <EmptyState icon="users" title="Сотрудников нет" />
        ) : (
          d.users.map((u) => {
            const editable = u.role !== 'owner' || me?.role === 'owner';
            return (
              <div key={u.id} className="item" style={{ opacity: u.isActive ? 1 : 0.6 }}>
                <div className="avatar">{initials(u.fullName || u.username)}</div>
                <button type="button" className="item-main" style={{ textAlign: 'left' }} onClick={() => editable && setEdit(u)}>
                  <div className="item-title">{u.fullName || u.username}</div>
                  <div className="item-sub">
                    {u.username}
                    {u.telegramId ? ` · TG ${u.telegramId}` : ''} · ID {u.id}
                  </div>
                  <div className="row wrap" style={{ gap: 6, marginTop: 6 }}>
                    <Badge tone={u.role === 'owner' ? 'accent' : u.role === 'admin' ? 'info' : 'neutral'}>{ROLE_LABELS[u.role]}</Badge>
                    {u.onShift && <Badge tone="success">на смене</Badge>}
                    {!u.isActive && <Badge tone="danger">отключён</Badge>}
                    {u.customized && <Badge tone="warning">права изменены</Badge>}
                    {u.permissions.includes('discount.apply') && u.role !== 'owner' && <Badge>скидка до {u.discountLimitPct}%</Badge>}
                    {u.permissions.includes('debts.manage') && u.role !== 'owner' && u.writeoffLimit ? <Badge>списание до {formatUZS(u.writeoffLimit)}</Badge> : null}
                  </div>
                  <div className="item-sub" style={{ marginTop: 4 }}>
                    {u.lastSeenAt ? `активность ${formatAgo(Date.now() - new Date(u.lastSeenAt).getTime())}` : 'ещё не входил'}
                  </div>
                </button>
                {editable && u.id !== me?.id && (
                  <Menu
                    label={u.fullName || u.username}
                    items={[
                      { label: 'Изменить права', icon: 'edit', onClick: () => setEdit(u) },
                      { label: 'Новый пароль', icon: 'lock', onClick: () => setPwdFor(u) },
                      ...(u.telegramId
                        ? [
                            {
                              label: 'Сбросить Telegram ID',
                              icon: 'undo' as const,
                              onClick: async () => {
                                const c = await confirm({ title: 'Сбросить Telegram ID?', message: 'Вход через Telegram перестанет работать до повторной привязки.', confirmText: 'Сбросить', danger: true });
                                if (!c.ok) return;
                                const r = await run(() => api(`/api/users/${u.id}/telegram/reset`, { method: 'POST' }), { success: 'Telegram ID сброшен' });
                                if (r) data.refresh();
                              },
                            },
                          ]
                        : []),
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
      {edit && d && <StaffSheet u={edit === 'new' ? null : edit} presets={d.presets} onClose={() => setEdit(null)} onDone={() => { setEdit(null); data.refresh(); }} />}
      {pwdFor && <PasswordSheet u={pwdFor} onClose={() => setPwdFor(null)} />}
    </div>
  );
}
