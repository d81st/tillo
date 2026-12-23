import { createMemo, createSignal, For, Index, Show } from 'solid-js';
import { ROLE_LABELS } from '../../../shared/format';
import { termsFor } from '../../../shared/industry';
import { screens, type AccessCtx, type PermItem } from '../../../shared/screens';
import type { Industry, ModuleKey, Permission, Role } from '../../../shared/types';
import { intRange, login, password as passwordRule, required } from '../../../shared/validate';
import { useAuth } from '../../../solid/shared/auth';
import { Icon } from '../../../solid/shared/icons.solid';
import { ScreenPart } from '../../../solid/shared/ScreenPart.solid';
import { Alert, Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Button, Field, FormStep, MoneyInput, NumberStepper, Sheet, SheetActions, Switch, fieldMsg, formRow, useAction, useFormError } from '../../../solid/shared/ui';
import { GROUPS } from '../staff.perms';
import type { StaffUser } from '../staff.types';
import { rpc } from '@/shared/rpc';

export type Presets = Record<Role, Permission[]>;

/** Подсказка к праву: что даёт и на примере — включено / выключено */
function PermHint(props: { it: PermItem }) {
  return (
    <span class="flex flex-col gap-0.5">
      <span>{props.it.desc}</span>
      <span class="text-[12.5px]">
        <b class="text-money-in">Вкл.</b> {props.it.on}
      </span>
      <span class="text-[12.5px]">
        <b class="text-money-out">Выкл.</b> {props.it.off}
      </span>
    </span>
  );
}

/** Новый сотрудник или его роль и права (как StaffSheet в старой staff.page.tsx) */
export function StaffSheet(props: { u: StaffUser | null; presets: Presets; onClose: () => void; onDone: () => void }) {
  const { user: me, hasModule } = useAuth();
  const terms = () => termsFor((me()?.industry as Industry | undefined) ?? 'game_club');
  const { run, pending } = useAction();
  const u = props.u;
  const [username, setUsername] = createSignal('');
  const [password, setPassword] = createSignal('');
  const [fullName, setFullName] = createSignal(u?.fullName ?? '');
  const [role, setRole] = createSignal<Role>(u?.role ?? 'operator');
  const [perms, setPerms] = createSignal<Permission[]>(u?.permissions ?? props.presets.operator);
  const [discountLimit, setDiscountLimit] = createSignal(String(u?.discountLimitPct ?? 0));
  const [writeoff, setWriteoff] = createSignal<number | null>(u?.writeoffLimit ?? 0);
  const [isMaster, setIsMaster] = createSignal(u?.isMaster ?? false);
  const [commission, setCommission] = createSignal(String(u?.commissionPct ?? 40));

  // Роли, поля и подписи прав от включённых модулей (мастер салона, учитель, официант и повар кафе)
  const staffMods = createMemo(() => screens().flatMap((x) => (x.staff && hasModule(x.module as ModuleKey) ? [x.staff] : [])));
  const moduleRoles = createMemo(() => {
    const access: AccessCtx = { user: me(), can: () => false, canAny: () => false, hasModule };
    return staffMods()
      .flatMap((m) => (m.roles ?? []).filter((r) => !r.when || r.when(access)))
      .filter((r, i, all) => all.findIndex((x) => x.role === r.role) === i);
  });
  const staffFields = () => staffMods().find((m) => m.fields)?.fields ?? null;
  const groupTitle = (t: string) => staffMods().map((m) => m.groupTitles?.[t]).find(Boolean) ?? t;
  // Права ядра и включённых модулей по областям; скидки — если их где-то дают (бар, столы, салон, кафе, магазин)
  const permGroups = createMemo(() => {
    const discounts = hasModule('bar') || screens().some((x) => x.discounts && hasModule(x.module as ModuleKey));
    const modPerms = screens().flatMap((x) => (x.staff?.perms ?? []).filter((it) => (it.modules ? it.modules.some(hasModule) : hasModule(x.module as ModuleKey))));
    return [...GROUPS, ...modPerms.filter((it) => !GROUPS.some((g) => g.title === it.group)).map((it) => ({ title: it.group, order: it.groupOrder, items: [] as PermItem[] }))]
      .filter((g, i, all) => all.findIndex((x) => x.title === g.title) === i)
      .map((g) => ({
        ...g,
        items: [...g.items.filter((it) => (it.discounts ? discounts : !it.modules || it.modules.some(hasModule))), ...modPerms.filter((it) => it.group === g.title)].sort((a, b) => a.order - b.order),
      }))
      .filter((g) => g.items.length > 0)
      .sort((a, b) => a.order - b.order);
  });

  const isOwner = () => role() === 'owner';
  // Новому сотруднику права роли обычно подходят: длинный список — по кнопке. У существующего он сразу на виду
  const [showPerms, setShowPerms] = createSignal(!!u);
  const customized = () => {
    const preset = props.presets[role()] ?? [];
    return !isOwner() && (perms().length !== preset.length || perms().some((p) => !preset.includes(p)));
  };
  const iAmOwner = () => me()?.role === 'owner';
  const toggle = (p: Permission, on: boolean) => setPerms((xs) => (on ? [...new Set([...xs, p])] : xs.filter((x) => x !== p)));
  const form = useFormError(() => [
    ['fullName', required(fullName(), 'Укажите имя — иначе в отчётах будет непонятно, кто работал')],
    ['username', !u && login(username())],
    ['password', !u && passwordRule(password())],
    ['discountLimitPct', !isOwner() && perms().includes('discount.apply') && intRange(discountLimit(), 0, 100, 'Лимит скидки — целое число от 0 до 100')],
    ['commissionPct', !!staffFields() && (isMaster() || role() === 'master') && intRange(commission(), 0, 100, 'Процент — целое число от 0 до 100')],
  ]);

  async function submit() {
    if (!form.valid()) return;
    const body = {
      fullName: fullName().trim(),
      role: role() as Exclude<Role, 'superadmin'>, // администратора системы здесь не выбрать
      permissions: isOwner() ? undefined : perms(),
      discountLimitPct: Number(discountLimit()) || 0,
      writeoffLimit: writeoff() ?? 0,
      ...(staffFields() ? { isMaster: role() === 'master' || isMaster(), commissionPct: Number(commission()) || 0 } : {}),
    };
    const r = await run<unknown>(() => (u ? rpc.users.update({ ...body, id: u.id }) : rpc.users.create({ ...body, username: username().trim(), password: password() })), { success: u ? 'Сотрудник сохранён' : 'Сотрудник добавлен', onError: form.handle });
    if (r) props.onDone();
  }

  const fieldsProps = {
    get role() {
      return role();
    },
    get isMaster() {
      return isMaster();
    },
    setIsMaster,
    get commission() {
      return commission();
    },
    setCommission,
    get error() {
      return form.of('commissionPct');
    },
  };

  return (
    <Sheet
      title={u ? u.fullName || u.username : 'Новый сотрудник'}
      onClose={props.onClose}
      locked={pending()}
      wide
      footer={<SheetActions onCancel={props.onClose} primaryText={u ? 'Сохранить' : 'Добавить'} onPrimary={submit} loading={pending()} />}
    >
      <FormStep n={1} title="Кто это">
        <Field label="Имя *" hint="Нужно, чтобы в отчётах и аудите было видно, кто работал" error={form.of('fullName')}>
          <Input type="text" value={fullName()} maxLength={100} placeholder="Алишер" onInput={(e) => setFullName(e.currentTarget.value)} />
        </Field>
        <Show when={!u}>
          <div class={formRow}>
            <Field label="Логин *" error={form.of('username')}>
              <Input type="text" value={username()} autocapitalize="none" autocorrect="off" placeholder="alisher" onInput={(e) => setUsername(e.currentTarget.value)} />
            </Field>
            <Field label="Пароль *" error={form.of('password')} hint="мин. 8 символов">
              <Input type="text" value={password()} autocapitalize="none" autocorrect="off" onInput={(e) => setPassword(e.currentTarget.value)} />
            </Field>
          </div>
        </Show>
      </FormStep>

      <FormStep n={2} title="Роль">
        <Field label="Роль *" error={form.of('role')}>
          <NativeSelect
            onChange={(e) => {
              const r = e.currentTarget.value as Role;
              setRole(r);
              setPerms(props.presets[r] ?? []);
              if (r !== 'operator' && Number(discountLimit()) === 0) setDiscountLimit('100');
            }}
            disabled={u?.role === 'owner'}
          >
            <option value="operator" selected={role() === 'operator'}>
              Кассир
            </option>
            <For each={moduleRoles()}>
              {(r) => (
                <option value={r.role} selected={role() === r.role}>
                  {r.label}
                </option>
              )}
            </For>
            {/* Роль из выключенного модуля у сотрудника остаётся видна */}
            <Show when={!['operator', 'admin', 'owner'].includes(role()) && !moduleRoles().some((r) => r.role === role())}>
              <option value={role()} selected>
                {ROLE_LABELS[role()]}
              </option>
            </Show>
            <Show when={iAmOwner() || role() === 'admin'}>
              <option value="admin" selected={role() === 'admin'}>
                Администратор
              </option>
            </Show>
            <Show when={role() === 'owner'}>
              <option value="owner" selected>
                Владелец
              </option>
            </Show>
          </NativeSelect>
        </Field>
        <Show when={staffFields()}>{(load) => <ScreenPart load={load()} props={fieldsProps} />}</Show>
      </FormStep>

      <FormStep n={3} title="Права" aside={isOwner() ? undefined : customized() ? 'изменено' : 'как у роли'}>
        <Show
          when={!isOwner()}
          fallback={
            <Alert variant="info">
              <Icon name="shield" size={20} />
              <span>
                <Show when={me()?.ownerWorks} fallback={<>Права владельца зафиксированы. Владелец наблюдает и управляет людьми: отчёты, аудит, сотрудники и их права, настройки, цены и справочники, приём сданных смен, утверждение погашений. В
                работу смены он не вмешивается — время, продажи, деньги кассы, скидки, расходы, приход и списание товара ведут администратор и кассиры. Работаете один — включите «Я сам работаю за кассой» в Настройки → Бизнес.</>}>
                  Права владельца зафиксированы. Включено «Я сам работаю за кассой»: к управлению бизнесом добавлено всё, что может администратор, — смена, продажи, деньги кассы, скидки, склад.
                </Show>
              </span>
            </Alert>
          }
        >
          <Show when={form.of('permissions')}>
            <div class={fieldMsg}>{form.of('permissions')}</div>
          </Show>
          <Show
            when={showPerms()}
            fallback={
              <div class="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3">
                <span class="min-w-[220px] flex-1 text-[14px] text-muted-foreground">Обычные для этой роли — менять не обязательно. Поправить можно и потом.</span>
                <Button size="sm" onClick={() => setShowPerms(true)}>
                  Посмотреть и изменить
                </Button>
              </div>
            }
          >
            <For each={permGroups()}>
              {(g) => (
                <div class="rounded-md border border-border px-3 pt-1 pb-2">
                  <div class="pt-2.5 pb-0.5 text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">
                    {/* Подписи по отрасли: «Бар» в магазине — «Касса» */}
                    {g.title === 'Бар' ? terms().bar : groupTitle(g.title)}
                  </div>
                  <Index each={g.items}>
                    {(it) => (
                      <Switch
                        checked={perms().includes(it().perm)}
                        onChange={(v) => toggle(it().perm, v)}
                        label={it().perm === 'bar.sell' && terms().bar !== 'Бар' ? 'Продажа товаров' : it().label}
                        description={<PermHint it={it()} />}
                      />
                    )}
                  </Index>
                  <Show when={g.title === 'Деньги' && perms().includes('discount.apply')}>
                    <Field label="Лимит скидки, %" hint="Например, «может давать скидку до 10%»" error={form.of('discountLimitPct')}>
                      <NumberStepper value={discountLimit()} onChange={setDiscountLimit} min={0} max={100} step={5} suffix="%" label="Лимит скидки" />
                    </Field>
                  </Show>
                  <Show when={g.title === 'Деньги' && hasModule('debts') && perms().includes('debts.manage')}>
                    <Field label="Лимит списания долга" hint="Сколько сотрудник может списать за раз" error={form.of('writeoffLimit')}>
                      <MoneyInput value={writeoff()} onChange={setWriteoff} />
                    </Field>
                  </Show>
                </div>
              )}
            </For>
          </Show>
        </Show>
      </FormStep>
    </Sheet>
  );
}

/** Новый пароль сотруднику: все его входы сбрасываются */
export function PasswordSheet(props: { u: StaffUser; onClose: () => void }) {
  const { run, pending } = useAction();
  const [pwd, setPwd] = createSignal('');
  const form = useFormError(() => [['newPassword', passwordRule(pwd())]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => rpc.users.password({ id: props.u.id, newPassword: pwd() }), { success: 'Пароль изменён', onError: form.handle });
    if (r) props.onClose();
  }
  return (
    <Sheet title={`Новый пароль — ${props.u.fullName || props.u.username}`} onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={submit} loading={pending()} />}>
      <Field label="Пароль *" hint="Минимум 8 символов. Все входы сотрудника будут сброшены." error={form.of('newPassword')}>
        <Input type="text" value={pwd()} autocapitalize="none" autocorrect="off" onInput={(e) => setPwd(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}
