import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { formatDateTime, formatUZS } from '../../../shared/format';
import { MONEY_TOPICS } from '../../../shared/live.topics';
import { createLiveQuery } from '../../../solid/shared/hooks';
import { Alert, Card, CardTitle, Input } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, Chips, EmptyState, Field, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError, useToast } from '../../../solid/shared/ui';
import { resetOnlineConfig } from '../payments.config';
import type { FiscalReceipt, IntegrationView, OnlinePayment, ProviderInfo } from '../payments.types';
import { rpc } from '@/shared/rpc';

type Kind = 'online' | 'fiscal';

/**
 * Подключение провайдера: у каждого клуба свой мерчант (Click / Payme / Uzum) и своя касса.
 * Ключи уходят на сервер и хранятся зашифрованными; обратно не показываются — только «сохранён».
 * Форма создаётся заново после сохранения — поля берут то, что теперь на сервере.
 */
function ProviderForm(props: { kind: Kind; providers: ProviderInfo[]; current: IntegrationView | null; secretsReady: boolean; onSaved: () => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  const form = useFormError();
  const current = props.current;
  const [provider, setProvider] = createSignal(current?.provider ?? props.providers.find((p) => p.test)?.id ?? props.providers[0]?.id ?? '');
  const [settings, setSettings] = createSignal<Record<string, string>>({ ...(current?.settings ?? {}) });
  const [secrets, setSecrets] = createSignal<Record<string, string>>({});
  const [active, setActive] = createSignal(current?.isActive ?? true);
  const prov = () => props.providers.find((p) => p.id === provider());
  const same = () => current?.provider === provider();

  // Другой провайдер — поля другие; свой — возвращаем сохранённое
  createEffect(
    on(
      provider,
      () => {
        setSettings(same() ? { ...(current?.settings ?? {}) } : {});
        setSecrets({});
      },
      { defer: true },
    ),
  );

  async function save() {
    const r = await run(() => rpc.payments.integrations.save({ kind: props.kind,  provider: provider(), settings: settings(), secrets: secrets(), isActive: active() }), {
      success: prov()?.ready ? 'Подключение сохранено' : 'Ключи сохранены — провайдер включится, когда подключение будет готово',
      onError: form.handle,
    });
    if (r) {
      resetOnlineConfig();
      props.onSaved();
    }
  }

  async function remove() {
    const c = await confirm({ title: props.kind === 'online' ? 'Отключить оплату по QR?' : 'Отключить кассу?', message: 'Сохранённые ключи удалятся. Проведённые оплаты и чеки останутся.', confirmText: 'Отключить', danger: true });
    if (!c.ok) return;
    const r = await run(() => rpc.payments.integrations.remove({ kind: props.kind }), { success: 'Отключено' });
    if (r) {
      resetOnlineConfig();
      props.onSaved();
    }
  }

  const testNote = () =>
    same() && current?.testUntil && new Date(current.testUntil).getTime() > Date.now()
      ? `Тестовая оплата «платит» без денег. Выключится сама ${formatDateTime(current.testUntil)} — чтобы продлить на сутки, сохраните ещё раз.`
      : same() && current?.testUntil
        ? 'Сутки тестовой оплаты прошли — она выключилась. Чтобы проверить ещё раз, сохраните: включится на сутки.'
        : 'Тестовая оплата «платит» без денег, поэтому работает сутки после сохранения, потом выключается сама.';

  return (
    <Show when={prov()}>
      {(p) => (
        <div class="flex flex-col gap-2.5">
          <Field label="Провайдер">
            <Chips value={provider()} onChange={setProvider} options={props.providers.map((x) => ({ value: x.id, label: x.ready ? x.title : `${x.title} · скоро` }))} />
          </Field>
          <div class="text-[13px] text-muted-foreground">{p().note}</div>
          <Show when={props.kind === 'online' && p().test}>
            <Alert variant="warning">{testNote()}</Alert>
          </Show>
          <Show when={!p().ready}>
            <Alert variant="info">Подключение ещё не готово: ключи можно сохранить заранее, включить пока нельзя.</Alert>
          </Show>
          <Show when={p().fields.some((f) => f.secret) && !props.secretsReady}>
            <Alert variant="warning">На сервере не задан ключ шифрования (SECRETS_KEY) — ключи провайдера сохранить нельзя. Тестовый провайдер работает без него.</Alert>
          </Show>
          <For each={p().fields.filter((f) => !f.check)}>
            {(f) => {
              const saved = () => same() && current?.secretsSet[f.key];
              return f.secret ? (
                <Field label={`${f.label}${f.required ? ' *' : ''}`} hint={saved() ? 'Сохранён. Оставьте пустым, чтобы не менять' : f.hint} error={form.of(`secrets.${f.key}`)}>
                  <Input
                    type="password"
                    autocomplete="new-password"
                    value={secrets()[f.key] ?? ''}
                    placeholder={saved() ? '••••••••' : ''}
                    onInput={(e) => setSecrets({ ...secrets(), [f.key]: e.currentTarget.value })}
                  />
                </Field>
              ) : (
                <Field label={`${f.label}${f.required ? ' *' : ''}`} hint={f.hint} error={form.of(`settings.${f.key}`)}>
                  <Input type="text" value={settings()[f.key] ?? ''} placeholder={f.placeholder} onInput={(e) => setSettings({ ...settings(), [f.key]: e.currentTarget.value })} />
                </Field>
              );
            }}
          </For>
          {/* Поля для проверки (имитация сбоя) — не на виду у владельца */}
          <Show when={p().fields.some((f) => f.check)}>
            <details class="rounded-md border border-border px-3 py-2 text-[14px] [&[open]>summary]:mb-2">
              <summary class="flex min-h-10 cursor-pointer items-center text-muted-foreground">Для проверки</summary>
              <For each={p().fields.filter((f) => f.check)}>
                {(f) => (
                  <Field label={f.label} hint={f.hint} error={form.of(`settings.${f.key}`)}>
                    <Input type="text" value={settings()[f.key] ?? ''} placeholder={f.placeholder} onInput={(e) => setSettings({ ...settings(), [f.key]: e.currentTarget.value })} />
                  </Field>
                )}
              </For>
            </details>
          </Show>
          <Show when={same() && current?.hookUrl}>
            <Field label="Адрес уведомлений" hint="Вставьте в кабинет провайдера — сюда он сообщает об оплате">
              <div class="flex gap-2">
                <Input type="text" readOnly value={current!.hookUrl} onFocus={(e) => e.currentTarget.select()} />
                <Button
                  tone="secondary"
                  icon="copy"
                  onClick={() => navigator.clipboard?.writeText(current!.hookUrl).then(() => toast.success('Скопировано'), () => toast.error('Не удалось скопировать'))}
                  aria-label="Скопировать адрес"
                />
              </div>
            </Field>
          </Show>
          <Show when={p().ready}>
            <Switch checked={active()} onChange={setActive} label="Включено" description={props.kind === 'online' ? 'В окне оплаты появится способ «QR»' : 'Каждая оплата уходит чеком в налоговую'} />
          </Show>
          <div class="flex flex-wrap gap-2">
            <Button tone="primary" onClick={save} loading={pending()}>
              Сохранить
            </Button>
            <Show when={current}>
              <Button tone="secondary" onClick={remove} disabled={pending()}>
                Отключить
              </Button>
            </Show>
          </div>
        </div>
      )}
    </Show>
  );
}

const STATUS: Record<FiscalReceipt['status'], { label: string; tone: 'neutral' | 'success' | 'danger' | 'warning' | 'info' }> = {
  pending: { label: 'в очереди', tone: 'warning' },
  sent: { label: 'отправлен', tone: 'info' },
  done: { label: 'пробит', tone: 'success' },
  failed: { label: 'не пробит', tone: 'danger' },
  cancelled: { label: 'не нужен', tone: 'neutral' },
};

/** Чеки: после каждой оплаты (темы денег) и после каждого обхода очереди (тема fiscal) — сами, без опроса */
function Receipts() {
  const { run } = useAction();
  const topics = ['fiscal', ...MONEY_TOPICS];
  const list = createLiveQuery({ fetch: () => rpc.payments.fiscal.receipts({}), topics, pollMs: 15000 });
  const sum = createLiveQuery({ fetch: () => rpc.payments.fiscal.summary(), topics, pollMs: 15000 });
  const items = () => (list.data() ?? []).slice(0, 20);
  async function retry(id: number) {
    const r = await run(() => rpc.payments.fiscal.retry({ id }), {});
    if (r) {
      void list.refresh();
      void sum.refresh();
    }
  }
  return (
    <div class="flex flex-col gap-2">
      <Show when={sum.data()}>
        {(s) => (
          <div class="flex flex-wrap gap-1.5 text-[13px]">
            <Badge tone="success">пробито за сутки: {s().doneToday}</Badge>
            <Show when={s().pending > 0}>
              <Badge tone="warning">в очереди: {s().pending}</Badge>
            </Show>
            <Show when={s().failed > 0}>
              <Badge tone="danger">не пробито: {s().failed}</Badge>
            </Show>
          </div>
        )}
      </Show>
      <Show when={!(list.loading() && !list.data())} fallback={<Skeleton lines={3} />}>
        <Show when={items().length > 0} fallback={<div class="text-[13px] text-muted-foreground">Чеков пока нет — они появятся после первой оплаты.</div>}>
          <div class={cardList}>
            <For each={items()}>
              {(r) => (
                <div {...cardItem()}>
                  <div class={itemMain}>
                    <div class={itemTitle}>
                      {r.kind === 'refund' ? 'Возврат · ' : ''}
                      {r.title || 'Чек'} {r.saleId ? `#${r.saleId}` : r.ref ? `· #${r.ref.id}` : ''}
                    </div>
                    <div class={itemSub}>
                      {formatDateTime(r.createdAt)}
                      {r.fiscalSign ? ` · ФП ${r.fiscalSign}` : ''}
                      {r.error && r.status !== 'done' ? ` · ${r.error}` : ''}
                    </div>
                  </div>
                  <div class={itemSide}>
                    <b class="tabular-nums">{formatUZS(r.total)}</b>
                    <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                    <Show when={r.status === 'failed' || r.status === 'pending'}>
                      <Button tone="secondary" size="sm" onClick={() => retry(r.id)}>
                        Отправить
                      </Button>
                    </Show>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </Show>
    </div>
  );
}

/** Оплачено по QR, но в расчёт не попало (кассир закрыл окно) или расчёт потом отменили — деньги надо провести или вернуть */
function UnusedOnline() {
  const list = createLiveQuery({ fetch: () => rpc.payments.online.list({ state: 'unused' }), topics: ['online-payments', ...MONEY_TOPICS], pollMs: 30000 });
  const items = () => list.data() ?? [];
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const refunded = async (o: OnlinePayment) => {
    const c = await confirm({
      title: `Вернули гостю ${formatUZS(o.amount)}?`,
      message: 'Отметка ничего не переводит: сначала верните деньги — в кабинете Click или Payme либо наличными. Потом отметьте здесь, и оплата уйдёт из «не проведённых».',
      confirmText: 'Да, вернули',
      reason: { label: 'Как вернули', required: false },
    });
    if (c.ok) await run(() => rpc.payments.online.refunded({ id: o.id, note: c.reason ?? '' }), { success: 'Отмечено: деньги у гостя' });
  };
  return (
    <Show when={items().length > 0}>
      <Alert variant="warning">
        <div class="flex flex-col gap-1">
          <b>Оплачено по QR, но не проведено: {items().length}</b>
          <For each={items().slice(0, 5)}>
            {(o) => (
              <span class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                <span>
                  {formatUZS(o.amount)} · {formatDateTime(o.paidAt ?? o.createdAt)} · {o.createdBy || 'кассир'}
                  {o.voided ? ' · расчёт с ней отменили' : ''}
                </span>
                <Button tone="ghost" size="sm" disabled={pending()} onClick={() => void refunded(o)}>
                  Вернули гостю
                </Button>
              </span>
            )}
          </For>
          <span class="text-[13px]">Провести: откройте счёт на эту же сумму → «QR» → «Уже оплачено по QR».</span>
        </div>
      </Alert>
    </Show>
  );
}

/**
 * Настройки → «Оплата и чеки» (как PayIntegrationsTab.tsx): онлайн-оплата по QR и фискальный чек.
 * Живые данные: подключение, изменённое в другом окне (тема integrations), чеки после каждой оплаты и обхода очереди,
 * оплата по QR, о которой сообщил провайдер, — без опроса раз в 15–30 секунд.
 */
export default function PayIntegrationsTab() {
  const data = createLiveQuery({ fetch: () => rpc.payments.integrations.list(), topics: ['integrations'] });
  const badge = (v: IntegrationView | null, list: ProviderInfo[]) => {
    if (!v) return <Badge>не подключено</Badge>;
    const p = list.find((x) => x.id === v.provider);
    if (!v.isActive && v.testUntil) return <Badge>тест закончился</Badge>;
    return <Badge tone={v.isActive ? (p?.test ? 'warning' : 'success') : 'neutral'}>{v.isActive ? `${p?.title ?? v.provider}${p?.test ? ' (тест)' : ''}` : 'выключено'}</Badge>;
  };
  // Форма — заново, когда подключение на сервере поменялось (сохранили здесь или в другом окне)
  const formKey = (kind: Kind) => {
    const d = data.data();
    return d ? `${kind}-${d[kind]?.updatedAt ?? 'new'}` : null;
  };
  return (
    <Show when={!(data.loading() && !data.data())} fallback={<Skeleton lines={6} />}>
      <Show when={data.data()} fallback={<EmptyState icon="alert" title="Не удалось загрузить" text="Обновите страницу" />}>
        {(d) => (
          <div class="grid gap-[14px] lg:grid-cols-2 lg:items-start">
            <Card class="m-0 flex flex-col gap-3 p-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Онлайн-оплата по QR</CardTitle>
                {badge(d().online, d().providers.online)}
              </div>
              <div class="text-[13px] text-muted-foreground">Гость платит со своего телефона, касса сама видит оплату. В отчётах — безналичные.</div>
              <UnusedOnline />
              <Show when={formKey('online')} keyed>
                {(_key) => <ProviderForm kind="online" providers={d().providers.online} current={d().online} secretsReady={d().secretsReady} onSaved={() => void data.refresh()} />}
              </Show>
            </Card>
            <Card class="m-0 flex flex-col gap-3 p-4">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Фискальный чек</CardTitle>
                {badge(d().fiscal, d().providers.fiscal)}
              </div>
              <div class="text-[13px] text-muted-foreground">
                Каждая оплата уходит чеком в виртуальную кассу. Касса не ответила — чек ждёт в очереди и уходит повтором, оплата при этом уже проведена.
              </div>
              <Show when={formKey('fiscal')} keyed>
                {(_key) => <ProviderForm kind="fiscal" providers={d().providers.fiscal} current={d().fiscal} secretsReady={d().secretsReady} onSaved={() => void data.refresh()} />}
              </Show>
              <Show when={d().fiscal}>
                <Receipts />
              </Show>
            </Card>
          </div>
        )}
      </Show>
    </Show>
  );
}
