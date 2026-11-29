import { useEffect, useState } from 'react';
import { formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Icon } from '../../../shared/icons';
import { Badge, Button, EmptyState, ErrorState, Field, Menu, MoneyInput, NumberStepper, Sheet, SheetActions, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError } from '../../../shared/ui';
import { intRange, money, required } from '../../../shared/validate';
import { Card, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import * as billingApi from '../billing.api';
import type { BillingPlan, PlatformBilling, PlatformSettings } from '../billing.types';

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
    const r = await run(() => billingApi.savePlan(plan?.id ?? null, { name: name.trim(), price: price ?? 0, description: description.trim(), isActive }), {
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
    const r = await run(() => billingApi.saveSettings({ signupOpen, trialDays: Number(trialDays), graceDays: Number(graceDays), payContact: payContact.trim() }), {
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

/** Администратор системы → «Подписка и тарифы»: регистрация, пробный период и список тарифов */
export default function PlatformBillingTab() {
  const data = usePolling(() => billingApi.loadPlatformBilling<PlatformBilling>(), 120000);
  const confirm = useConfirm();
  const { run } = useAction();
  const [edit, setEdit] = useState<BillingPlan | 'new' | null>(null);
  if (data.error && !data.data) return <ErrorState message={data.error} onRetry={data.refresh} />;
  if (!data.data) return <Skeleton lines={5} />;
  const { settings, plans } = data.data;

  return (
    <div className="flex flex-col gap-4 min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start">
      <SettingsCard settings={settings} onSaved={data.refresh} />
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
                        const r = await run(() => billingApi.removePlan(p.id), { success: 'Тариф удалён' });
                        if (r) data.refresh();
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
            data.refresh();
          }}
        />
      )}
    </div>
  );
}
