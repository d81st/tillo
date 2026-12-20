/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { formatUZS } from '../../../shared/format';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Badge, Button, EmptyState, ErrorState, Field, Menu, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../../solid/shared/ui';
import { intRange, money, required } from '../../../shared/validate';
import { Card, CardTitle, Input, Textarea } from '../../../solid/components/ui/parts.solid';
import type { BillingPlan, ModulePrice, PlatformSettings } from '../billing.types';
import { rpc } from '../../../shared/rpc';

function PlanSheet(props: { plan: BillingPlan | null; onClose: () => void; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = createSignal(props.plan?.name ?? '');
  const [price, setPrice] = createSignal<number | null>(props.plan?.price ?? null);
  const [description, setDescription] = createSignal(props.plan?.description ?? '');
  const [isActive, setIsActive] = createSignal(props.plan?.isActive ?? true);
  const form = useFormError(() => [
    ['name', required(name(), 'Укажите название тарифа')],
    ['price', money(price(), 'Укажите цену за месяц', 0)],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => rpc.platform.billing.savePlan({ id: props.plan?.id, name: name().trim(), price: price() ?? 0, description: description().trim(), isActive: isActive() }), {
      success: 'Тариф сохранён',
      onError: form.handle,
    });
    if (r) props.onSaved();
  }
  return (
    <Sheet
      title={props.plan ? `Тариф «${props.plan.name}»` : 'Новый тариф'}
      onClose={props.onClose}
      locked={pending()}
      footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={submit} loading={pending()} />}
    >
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={60} placeholder="Например: Базовый" onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
      <Field label="Цена за месяц *" error={form.of('price')}>
        <MoneyInput value={price()} onChange={setPrice} />
      </Field>
      <Field label="Что входит" hint="Одна-две строки: владелец видит их рядом с ценой" error={form.of('description')}>
        <Textarea value={description()} maxLength={300} rows={3} onInput={(e) => setDescription(e.currentTarget.value)} />
      </Field>
      <Switch checked={isActive()} onChange={setIsActive} label="Показывать владельцам" description="Выключенный тариф остаётся в истории оплат, но в списке тарифов его не видно" />
    </Sheet>
  );
}

function SettingsCard(props: { settings: PlatformSettings; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [signupOpen, setSignupOpen] = createSignal(props.settings.signupOpen);
  const [trialDays, setTrialDays] = createSignal(String(props.settings.trialDays));
  const [graceDays, setGraceDays] = createSignal(String(props.settings.graceDays));
  const [payContact, setPayContact] = createSignal(props.settings.payContact);
  // Настройки могли поменять в другой вкладке — подтягиваем
  createEffect(
    on(
      () => [props.settings.signupOpen, props.settings.trialDays, props.settings.graceDays, props.settings.payContact] as const,
      ([open, trial, grace, contact]) => {
        setSignupOpen(open);
        setTrialDays(String(trial));
        setGraceDays(String(grace));
        setPayContact(contact);
      },
      { defer: true },
    ),
  );
  const form = useFormError(() => [
    ['trialDays', intRange(trialDays(), 1, 90, 'Пробный период — от 1 до 90 дней')],
    ['graceDays', intRange(graceDays(), 0, 30, 'Льготные дни — от 0 до 30')],
  ]);
  const changed = () =>
    signupOpen() !== props.settings.signupOpen ||
    trialDays() !== String(props.settings.trialDays) ||
    graceDays() !== String(props.settings.graceDays) ||
    payContact().trim() !== props.settings.payContact;
  async function save() {
    if (!form.valid()) return;
    const s = props.settings;
    const r = await run(
      () =>
        rpc.platform.billing.saveSettings({
          signupOpen: signupOpen(),
          trialDays: Number(trialDays()),
          graceDays: Number(graceDays()),
          payContact: payContact().trim(),
          corePrice: s.corePrice,
          yearMonths: s.yearMonths,
          moduleTrialDays: s.moduleTrialDays,
        }),
      { success: 'Настройки сохранены', onError: form.handle },
    );
    if (r) props.onSaved();
  }
  return (
    <Card class="flex flex-col gap-3.5">
      <CardTitle class="mb-0">
        <Icon name="settings" size={20} /> Регистрация и пробный период
        <Badge tone={props.settings.signupOpen ? 'success' : 'neutral'}>{props.settings.signupOpen ? 'регистрация открыта' : 'регистрация закрыта'}</Badge>
      </CardTitle>
      <Switch
        checked={signupOpen()}
        onChange={setSignupOpen}
        label="Бизнес может зарегистрироваться сам"
        description={`На странице входа появляется «Зарегистрировать бизнес» — ${window.location.host}/register. Выключено — бизнесы заводите только вы.`}
      />
      <div class="grid grid-cols-2 gap-2.5">
        <Field label="Пробный период" hint="Каждому новому бизнесу" error={form.of('trialDays')}>
          <NumberStepper value={trialDays()} onChange={setTrialDays} min={1} max={90} suffix="дн." label="Пробный период, дней" />
        </Field>
        <Field label="Льготные дни" hint="После конца срока всё ещё работает" error={form.of('graceDays')}>
          <NumberStepper value={graceDays()} onChange={setGraceDays} min={0} max={30} suffix="дн." label="Льготные дни" />
        </Field>
      </div>
      <Field label="Как оплатить" hint="Видит владелец в Настройки → Подписка: телефон, Telegram, реквизиты" error={form.of('payContact')}>
        <Textarea value={payContact()} maxLength={300} rows={3} placeholder="Например: Telegram @tillo_support или +998 90 123 45 67" onInput={(e) => setPayContact(e.currentTarget.value)} />
      </Field>
      <Button tone="primary" onClick={save} loading={pending()} disabled={!changed()}>
        Сохранить
      </Button>
    </Card>
  );
}

/** Цена по модулям: ядро + каждый включённый модуль; за единицы (компьютеры) сверх включённых — отдельно */
function PricesCard(props: { settings: PlatformSettings; prices: ModulePrice[]; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [core, setCore] = createSignal<number | null>(props.settings.corePrice);
  const [yearMonths, setYearMonths] = createSignal(String(props.settings.yearMonths));
  const [trial, setTrial] = createSignal(String(props.settings.moduleTrialDays));
  const copy = () => props.prices.map((p) => ({ ...p }));
  const [rows, setRows] = createSignal(copy());
  createEffect(
    on(
      () => [props.settings.corePrice, props.settings.yearMonths, props.settings.moduleTrialDays, JSON.stringify(props.prices)] as const,
      ([c, y, t]) => {
        setCore(c);
        setYearMonths(String(y));
        setTrial(String(t));
        setRows(copy());
      },
      { defer: true },
    ),
  );
  const form = useFormError(() => [
    ['yearMonths', intRange(yearMonths(), 1, 12, 'Месяцев в цене года — от 1 до 12')],
    ['trial', intRange(trial(), 0, 90, 'Пробный срок модуля — от 0 до 90 дней')],
  ]);
  const set = (module: string, patch: Partial<ModulePrice>) => setRows((cur) => cur.map((r) => (r.module === module ? { ...r, ...patch } : r)));
  async function save() {
    if (!form.valid()) return;
    const a = await run(() => rpc.platform.billing.saveSettings({ ...props.settings, corePrice: core() ?? 0, yearMonths: Number(yearMonths()), moduleTrialDays: Number(trial()) }), {
      onError: form.handle,
    });
    if (!a) return;
    const b = await run(
      () =>
        rpc.platform.billing.savePrices({
          prices: rows().map((r) => ({ module: r.module, price: r.price, unitPrice: r.unitLabel ? r.unitPrice : 0, includedUnits: r.unitLabel ? r.includedUnits : 0 })),
        }),
      { success: 'Цены сохранены' },
    );
    if (b) props.onSaved();
  }
  return (
    <Card class="flex flex-col gap-3.5 min-[900px]:col-span-2">
      <CardTitle class="mb-0">
        <Icon name="chart" size={20} /> Цена по модулям
      </CardTitle>
      <p class="m-0 text-[13px] text-muted-foreground">
        Бизнес платит цену ядра + цены включённых модулей (в месяц, сум). Пока ничего не задано, владельцы цену не видят. Оплату по-прежнему принимаете вы — сумма подставляется сама.
      </p>
      <div class="grid grid-cols-2 gap-2.5">
        <Field label="Ядро Tillo, в месяц">
          <MoneyInput value={core()} onChange={setCore} />
        </Field>
        <Field label="Год вперёд — цена за" hint="Месяцев: 10 = «год за 10 месяцев»" error={form.of('yearMonths')}>
          <NumberStepper value={yearMonths()} onChange={setYearMonths} min={1} max={12} suffix="мес." label="Месяцев в цене года" />
        </Field>
        <Field label="Новый модуль бесплатен" hint="Модуль, включённый позже" error={form.of('trial')}>
          <NumberStepper value={trial()} onChange={setTrial} min={0} max={90} suffix="дн." label="Пробный срок модуля, дней" />
        </Field>
      </div>
      <div class={cardList}>
        <For each={rows()}>
          {(r) => (
            <div {...cardItem()} style={{ 'flex-wrap': 'wrap', gap: '8px' }}>
              <div class={itemMain}>
                <div class={itemTitle}>{r.label}</div>
                <Show when={r.unitLabel}>
                  <div class={itemSub}>Можно брать отдельно за {r.unitLabel} сверх включённых</div>
                </Show>
              </div>
              <div style={{ display: 'flex', gap: '8px', 'flex-wrap': 'wrap' }}>
                <Field label="В месяц">
                  <MoneyInput value={r.price} onChange={(v) => set(r.module, { price: v ?? 0 })} />
                </Field>
                <Show when={r.unitLabel}>
                  <Field label={`За ${r.unitLabel}`}>
                    <MoneyInput value={r.unitPrice} onChange={(v) => set(r.module, { unitPrice: v ?? 0 })} />
                  </Field>
                  <Field label="Включено">
                    <NumberStepper value={String(r.includedUnits)} onChange={(v) => set(r.module, { includedUnits: Number(v) || 0 })} min={0} max={1000} label="Включено единиц" />
                  </Field>
                </Show>
              </div>
            </div>
          )}
        </For>
      </div>
      <Button tone="primary" onClick={save} loading={pending()}>
        Сохранить цены
      </Button>
    </Card>
  );
}

/** Администратор системы → «Подписка и тарифы»: регистрация, пробный период и список тарифов */
export default function PlatformBillingTab() {
  const data = createLiveQuery({ queryKey: ['platform.billing.get'], fetch: () => rpc.platform.billing.get(), pollMs: 120000, key: 'module' });
  const confirm = useConfirm();
  const { run } = useAction();
  const [edit, setEdit] = createSignal<BillingPlan | 'new' | null>(null);

  return (
    <Show when={data.data()} fallback={<Show when={data.error()} fallback={<Skeleton lines={5} />}>{<ErrorState message={data.error()} onRetry={data.refresh} />}</Show>}>
      {(d) => (
        <div class="flex flex-col gap-4 min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start">
          <SettingsCard settings={d().settings} onSaved={() => void data.refresh()} />
          <PricesCard settings={d().settings} prices={d().prices} onSaved={() => void data.refresh()} />
          <Card>
            <CardTitle>
              <Icon name="wallet" size={20} /> Тарифы подписки
            </CardTitle>
            <p class="mt-0 mb-3 text-[13px] text-muted-foreground">Цена за месяц. Оплату принимаете вы: во вкладке «Бизнесы» → меню бизнеса → «Принять оплату».</p>
            <Show when={d().plans.length > 0} fallback={<EmptyState icon="wallet" title="Тарифов нет" text="Добавьте хотя бы один — владельцы увидят цену в настройках." />}>
              <div class={cardList}>
                <For each={d().plans}>
                  {(p) => (
                    <div {...cardItem()} style={{ opacity: p.isActive ? 1 : 0.65 }}>
                      <div class={itemMain}>
                        <div class={itemTitle}>
                          {p.name}
                          <Show when={!p.isActive}>
                            <Badge class="ml-2">скрыт</Badge>
                          </Show>
                        </div>
                        <Show when={p.description}>
                          <div class={itemSub}>{p.description}</div>
                        </Show>
                      </div>
                      <div class={itemSide}>
                        <b class="tabular-nums">{formatUZS(p.price)}</b>
                        <small class="block text-[12px] text-muted-foreground">в месяц</small>
                      </div>
                      <Menu
                        label={p.name}
                        items={[
                          { label: 'Изменить', icon: 'edit', onClick: () => setEdit(p) },
                          {
                            label: 'Удалить',
                            icon: 'trash',
                            danger: true,
                            onClick: async () => {
                              const ok = await confirm({
                                title: `Удалить тариф «${p.name}»?`,
                                message: 'У бизнесов на этом тарифе тариф снимется, срок оплаты останется. В истории оплат название сохранится.',
                                confirmText: 'Удалить',
                                danger: true,
                              });
                              if (!ok.ok) return;
                              const r = await run(() => rpc.platform.billing.removePlan({ id: p.id }), { success: 'Тариф удалён' });
                              if (r) void data.refresh();
                            },
                          },
                        ]}
                      />
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <Button class="mt-3" icon="plus" onClick={() => setEdit('new')}>
              Добавить тариф
            </Button>
          </Card>
          <Show when={edit()} keyed>
            {(e) => (
              <PlanSheet
                plan={e === 'new' ? null : e}
                onClose={() => setEdit(null)}
                onSaved={() => {
                  setEdit(null);
                  void data.refresh();
                }}
              />
            )}
          </Show>
        </div>
      )}
    </Show>
  );
}
