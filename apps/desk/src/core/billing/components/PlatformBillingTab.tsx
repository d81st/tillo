import { useEffect, useState } from 'react';
import { formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Badge, Button, EmptyState, ErrorState, Field, Menu, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../../shared/ui';
import { intRange, money, required } from '../../../shared/validate';
import { Card, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { BillingPlan, ModulePrice, PlatformSettings } from '../billing.types';
import { rpc } from '../../../shared/rpc';

function PlanSheet({ plan, onClose, onSaved }: { plan: BillingPlan | null; onClose: () => void; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [name, setName] = useState(plan?.name ?? '');
  const [price, setPrice] = useState<number | null>(plan?.price ?? null);
  const [description, setDescription] = useState(plan?.description ?? '');
  const [isActive, setIsActive] = useState(plan?.isActive ?? true);
  const form = useFormError([
    ['name', required(name, 'Укажите название тарифа')],
    ['price', money(price, 'Укажите цену за месяц', 0)],
  ]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => rpc.platform.billing.savePlan({ id: plan?.id, name: name.trim(), price: price ?? 0, description: description.trim(), isActive }), {
      success: 'Тариф сохранён',
      onError: form.handle,
    });
    if (r) onSaved();
  }
  return (
    <Sheet title={plan ? `Тариф «${plan.name}»` : 'Новый тариф'} onClose={onClose} locked={pending} footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={submit} loading={pending} />}>
      <Field label="Название *" error={form.of('name')}>
        <Input type="text" value={name} maxLength={60} placeholder="Например: Базовый" onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field label="Цена за месяц *" error={form.of('price')}>
        <MoneyInput value={price} onChange={setPrice} />
      </Field>
      <Field label="Что входит" hint="Одна-две строки: владелец видит их рядом с ценой" error={form.of('description')}>
        <Textarea value={description} maxLength={300} rows={3} onChange={(e) => setDescription(e.target.value)} />
      </Field>
      <Switch checked={isActive} onChange={setIsActive} label="Показывать владельцам" description="Выключенный тариф остаётся в истории оплат, но в списке тарифов его не видно" />
    </Sheet>
  );
}

function SettingsCard({ settings, onSaved }: { settings: PlatformSettings; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [signupOpen, setSignupOpen] = useState(settings.signupOpen);
  const [trialDays, setTrialDays] = useState(String(settings.trialDays));
  const [graceDays, setGraceDays] = useState(String(settings.graceDays));
  const [payContact, setPayContact] = useState(settings.payContact);
  // Настройки могли поменять в другой вкладке — подтягиваем, пока форма не тронута
  useEffect(() => {
    setSignupOpen(settings.signupOpen);
    setTrialDays(String(settings.trialDays));
    setGraceDays(String(settings.graceDays));
    setPayContact(settings.payContact);
  }, [settings.signupOpen, settings.trialDays, settings.graceDays, settings.payContact]);
  const form = useFormError([
    ['trialDays', intRange(trialDays, 1, 90, 'Пробный период — от 1 до 90 дней')],
    ['graceDays', intRange(graceDays, 0, 30, 'Льготные дни — от 0 до 30')],
  ]);
  const changed = signupOpen !== settings.signupOpen || trialDays !== String(settings.trialDays) || graceDays !== String(settings.graceDays) || payContact.trim() !== settings.payContact;
  async function save() {
    if (!form.valid()) return;
    const r = await run(() => rpc.platform.billing.saveSettings({ signupOpen, trialDays: Number(trialDays), graceDays: Number(graceDays), payContact: payContact.trim(), corePrice: settings.corePrice, yearMonths: settings.yearMonths, moduleTrialDays: settings.moduleTrialDays }), {
      success: 'Настройки сохранены',
      onError: form.handle,
    });
    if (r) onSaved();
  }
  return (
    <Card className="flex flex-col gap-3.5">
      <CardTitle className="mb-0">
        <Icon name="settings" size={20} /> Регистрация и пробный период
        <Badge tone={settings.signupOpen ? 'success' : 'neutral'}>{settings.signupOpen ? 'регистрация открыта' : 'регистрация закрыта'}</Badge>
      </CardTitle>
      <Switch
        checked={signupOpen}
        onChange={setSignupOpen}
        label="Бизнес может зарегистрироваться сам"
        description={`На странице входа появляется «Зарегистрировать бизнес» — ${window.location.host}/register. Выключено — бизнесы заводите только вы.`}
      />
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="Пробный период" hint="Каждому новому бизнесу" error={form.of('trialDays')}>
          <NumberStepper value={trialDays} onChange={setTrialDays} min={1} max={90} suffix="дн." label="Пробный период, дней" />
        </Field>
        <Field label="Льготные дни" hint="После конца срока всё ещё работает" error={form.of('graceDays')}>
          <NumberStepper value={graceDays} onChange={setGraceDays} min={0} max={30} suffix="дн." label="Льготные дни" />
        </Field>
      </div>
      <Field label="Как оплатить" hint="Видит владелец в Настройки → Подписка: телефон, Telegram, реквизиты" error={form.of('payContact')}>
        <Textarea value={payContact} maxLength={300} rows={3} placeholder="Например: Telegram @tillo_support или +998 90 123 45 67" onChange={(e) => setPayContact(e.target.value)} />
      </Field>
      <Button tone="primary" onClick={save} loading={pending} disabled={!changed}>
        Сохранить
      </Button>
    </Card>
  );
}

/** Цена по модулям: ядро + каждый включённый модуль; за единицы (компьютеры) сверх включённых — отдельно */
function PricesCard({ settings, prices, onSaved }: { settings: PlatformSettings; prices: ModulePrice[]; onSaved: () => void }) {
  const { run, pending } = useAction();
  const [core, setCore] = useState<number | null>(settings.corePrice);
  const [yearMonths, setYearMonths] = useState(String(settings.yearMonths));
  const [trial, setTrial] = useState(String(settings.moduleTrialDays));
  const [rows, setRows] = useState(() => prices.map((p) => ({ ...p })));
  useEffect(() => {
    setCore(settings.corePrice);
    setYearMonths(String(settings.yearMonths));
    setTrial(String(settings.moduleTrialDays));
    setRows(prices.map((p) => ({ ...p })));
  }, [settings.corePrice, settings.yearMonths, settings.moduleTrialDays, prices]);
  const form = useFormError([
    ['yearMonths', intRange(yearMonths, 1, 12, 'Месяцев в цене года — от 1 до 12')],
    ['trial', intRange(trial, 0, 90, 'Пробный срок модуля — от 0 до 90 дней')],
  ]);
  const set = (module: string, patch: Partial<ModulePrice>) => setRows((cur) => cur.map((r) => (r.module === module ? { ...r, ...patch } : r)));
  async function save() {
    if (!form.valid()) return;
    const a = await run(
      () => rpc.platform.billing.saveSettings({ ...settings, corePrice: core ?? 0, yearMonths: Number(yearMonths), moduleTrialDays: Number(trial) }),
      { onError: form.handle },
    );
    if (!a) return;
    const b = await run(() => rpc.platform.billing.savePrices({ prices: rows.map((r) => ({ module: r.module, price: r.price, unitPrice: r.unitLabel ? r.unitPrice : 0, includedUnits: r.unitLabel ? r.includedUnits : 0 })) }), { success: 'Цены сохранены' });
    if (b) onSaved();
  }
  return (
    <Card className="flex flex-col gap-3.5 min-[900px]:col-span-2">
      <CardTitle className="mb-0">
        <Icon name="chart" size={20} /> Цена по модулям
      </CardTitle>
      <p className="m-0 text-[13px] text-muted-foreground">
        Бизнес платит цену ядра + цены включённых модулей (в месяц, сум). Пока ничего не задано, владельцы цену не видят. Оплату по-прежнему принимаете вы — сумма подставляется сама.
      </p>
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="Ядро Tillo, в месяц">
          <MoneyInput value={core} onChange={setCore} />
        </Field>
        <Field label="Год вперёд — цена за" hint="Месяцев: 10 = «год за 10 месяцев»" error={form.of('yearMonths')}>
          <NumberStepper value={yearMonths} onChange={setYearMonths} min={1} max={12} suffix="мес." label="Месяцев в цене года" />
        </Field>
        <Field label="Новый модуль бесплатен" hint="Модуль, включённый позже" error={form.of('trial')}>
          <NumberStepper value={trial} onChange={setTrial} min={0} max={90} suffix="дн." label="Пробный срок модуля, дней" />
        </Field>
      </div>
      <div className={cardList}>
        {rows.map((r) => (
          <div {...cardItem()} key={r.module} style={{ flexWrap: 'wrap', gap: 8 }}>
            <div className={itemMain}>
              <div className={itemTitle}>{r.label}</div>
              {r.unitLabel && <div className={itemSub}>Можно брать отдельно за {r.unitLabel} сверх включённых</div>}
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Field label="В месяц">
                <MoneyInput value={r.price} onChange={(v) => set(r.module, { price: v ?? 0 })} />
              </Field>
              {r.unitLabel && (
                <>
                  <Field label={`За ${r.unitLabel}`}>
                    <MoneyInput value={r.unitPrice} onChange={(v) => set(r.module, { unitPrice: v ?? 0 })} />
                  </Field>
                  <Field label="Включено">
                    <NumberStepper value={String(r.includedUnits)} onChange={(v) => set(r.module, { includedUnits: Number(v) || 0 })} min={0} max={1000} label="Включено единиц" />
                  </Field>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      <Button tone="primary" onClick={save} loading={pending}>
        Сохранить цены
      </Button>
    </Card>
  );
}

/** Администратор системы → «Подписка и тарифы»: регистрация, пробный период и список тарифов */
export default function PlatformBillingTab() {
  const data = usePolling(() => rpc.platform.billing.get(), 120000);
  const confirm = useConfirm();
  const { run } = useAction();
  const [edit, setEdit] = useState<BillingPlan | 'new' | null>(null);
  if (data.error && !data.data) return <ErrorState message={data.error} onRetry={data.refresh} />;
  if (!data.data) return <Skeleton lines={5} />;
  const { settings, plans, prices } = data.data;

  return (
    <div className="flex flex-col gap-4 min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start">
      <SettingsCard settings={settings} onSaved={data.refresh} />
      <PricesCard settings={settings} prices={prices} onSaved={data.refresh} />
      <Card>
        <CardTitle>
          <Icon name="wallet" size={20} /> Тарифы подписки
        </CardTitle>
        <p className="mt-0 mb-3 text-[13px] text-muted-foreground">Цена за месяц. Оплату принимаете вы: во вкладке «Бизнесы» → меню бизнеса → «Принять оплату».</p>
        {plans.length === 0 ? (
          <EmptyState icon="wallet" title="Тарифов нет" text="Добавьте хотя бы один — владельцы увидят цену в настройках." />
        ) : (
          <div className={cardList}>
            {plans.map((p) => (
              <div {...cardItem()} key={p.id} style={{ opacity: p.isActive ? 1 : 0.65 }}>
                <div className={itemMain}>
                  <div className={itemTitle}>
                    {p.name}
                    {!p.isActive && <Badge className="ml-2">скрыт</Badge>}
                  </div>
                  {p.description && <div className={itemSub}>{p.description}</div>}
                </div>
                <div className={itemSide}>
                  <b className="tabular-nums">{formatUZS(p.price)}</b>
                  <small className="block text-[12px] text-muted-foreground">в месяц</small>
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
            ))}
          </div>
        )}
        <Button className="mt-3" icon="plus" onClick={() => setEdit('new')}>
          Добавить тариф
        </Button>
      </Card>
      {edit && (
        <PlanSheet
          plan={edit === 'new' ? null : edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            void data.refresh();
          }}
        />
      )}
    </div>
  );
}
