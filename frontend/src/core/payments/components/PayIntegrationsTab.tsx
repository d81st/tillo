import { useEffect, useState } from 'react';
import { formatDateTime, formatUZS } from '../../../shared/format';
import { usePolling } from '../../../shared/hooks';
import { Badge, Button, Chips, EmptyState, Field, Skeleton, Switch, cardItem, cardList, itemMain, itemSide, itemSub, itemTitle, useAction, useConfirm, useFormError, useToast } from '../../../shared/ui';
import { Alert } from '@/components/ui/alert';
import { Card, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { resetOnlineConfig } from '../payments.online';
import type { FiscalReceipt, FiscalSummary, IntegrationView, IntegrationsView, OnlinePayment, ProviderInfo } from '../payments.types';
import * as paymentsApi from '../payments.api';

type Kind = 'online' | 'fiscal';

/**
 * Подключение провайдера: у каждого клуба свой мерчант (Click / Payme / Uzum) и своя касса.
 * Ключи уходят на сервер и хранятся зашифрованными; обратно не показываются — только «сохранён».
 */
function ProviderForm({ kind, providers, current, secretsReady, onSaved }: { kind: Kind; providers: ProviderInfo[]; current: IntegrationView | null; secretsReady: boolean; onSaved: () => void }) {
  const { run, pending } = useAction();
  const confirm = useConfirm();
  const toast = useToast();
  const form = useFormError([]);
  const [provider, setProvider] = useState(current?.provider ?? providers.find((p) => p.test)?.id ?? providers[0]?.id ?? '');
  const [settings, setSettings] = useState<Record<string, string>>(current?.settings ?? {});
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [active, setActive] = useState(current?.isActive ?? true);
  const prov = providers.find((p) => p.id === provider);
  const same = current?.provider === provider;

  useEffect(() => {
    // Другой провайдер — поля другие; свой — возвращаем сохранённое
    setSettings(same ? (current?.settings ?? {}) : {});
    setSecrets({});
  }, [provider, same, current]);

  async function save() {
    const r = await run(() => paymentsApi.saveIntegration<IntegrationView>(kind, { provider, settings, secrets, isActive: active }), {
      success: prov?.ready ? 'Подключение сохранено' : 'Ключи сохранены — провайдер включится, когда подключение будет готово',
      onError: form.handle,
    });
    if (r) {
      resetOnlineConfig();
      onSaved();
    }
  }

  async function remove() {
    const c = await confirm({ title: kind === 'online' ? 'Отключить оплату по QR?' : 'Отключить кассу?', message: 'Сохранённые ключи удалятся. Проведённые оплаты и чеки останутся.', confirmText: 'Отключить', danger: true });
    if (!c.ok) return;
    const r = await run(() => paymentsApi.removeIntegration(kind), { success: 'Отключено' });
    if (r) {
      resetOnlineConfig();
      onSaved();
    }
  }

  if (!prov) return null;
  const needsKeys = prov.fields.some((f) => f.secret);
  return (
    <div className="flex flex-col gap-2.5">
      <Field label="Провайдер">
        <Chips
          value={provider}
          onChange={setProvider}
          options={providers.map((p) => ({ value: p.id, label: p.ready ? p.title : `${p.title} · скоро` }))}
        />
      </Field>
      <div className="text-[13px] text-muted-foreground">{prov.note}</div>
      {kind === 'online' && prov.test && (
        <Alert variant="warning">
          {same && current?.testUntil && new Date(current.testUntil).getTime() > Date.now()
            ? `Тестовая оплата «платит» без денег. Выключится сама ${formatDateTime(current.testUntil)} — чтобы продлить на сутки, сохраните ещё раз.`
            : same && current?.testUntil
              ? 'Сутки тестовой оплаты прошли — она выключилась. Чтобы проверить ещё раз, сохраните: включится на сутки.'
              : 'Тестовая оплата «платит» без денег, поэтому работает сутки после сохранения, потом выключается сама.'}
        </Alert>
      )}
      {!prov.ready && <Alert variant="info">Подключение ещё не готово: ключи можно сохранить заранее, включить пока нельзя.</Alert>}
      {needsKeys && !secretsReady && <Alert variant="warning">На сервере не задан ключ шифрования (SECRETS_KEY) — ключи провайдера сохранить нельзя. Тестовый провайдер работает без него.</Alert>}
      {prov.fields.filter((f) => !f.check).map((f) => {
        const err = form.of(f.secret ? `secrets.${f.key}` : `settings.${f.key}`);
        return f.secret ? (
          <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`} hint={same && current?.secretsSet[f.key] ? 'Сохранён. Оставьте пустым, чтобы не менять' : f.hint} error={err}>
            <Input
              type="password"
              autoComplete="new-password"
              value={secrets[f.key] ?? ''}
              placeholder={same && current?.secretsSet[f.key] ? '••••••••' : ''}
              onChange={(e) => setSecrets({ ...secrets, [f.key]: e.target.value })}
            />
          </Field>
        ) : (
          <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`} hint={f.hint} error={err}>
            <Input type="text" value={settings[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setSettings({ ...settings, [f.key]: e.target.value })} />
          </Field>
        );
      })}
      {/* Поля для проверки (имитация сбоя) — не на виду у владельца */}
      {prov.fields.some((f) => f.check) && (
        <details className="rounded-md border border-border px-3 py-2 text-[14px] [&[open]>summary]:mb-2">
          <summary className="flex min-h-10 cursor-pointer items-center text-muted-foreground">Для проверки</summary>
          {prov.fields.filter((f) => f.check).map((f) => (
            <Field key={f.key} label={f.label} hint={f.hint} error={form.of(`settings.${f.key}`)}>
              <Input type="text" value={settings[f.key] ?? ''} placeholder={f.placeholder} onChange={(e) => setSettings({ ...settings, [f.key]: e.target.value })} />
            </Field>
          ))}
        </details>
      )}
      {same && current?.hookUrl && (
        <Field label="Адрес уведомлений" hint="Вставьте в кабинет провайдера — сюда он сообщает об оплате">
          <div className="flex gap-2">
            <Input type="text" readOnly value={current.hookUrl} onFocus={(e) => e.target.select()} />
            <Button
              tone="secondary"
              icon="copy"
              onClick={() => navigator.clipboard?.writeText(current.hookUrl).then(() => toast.success('Скопировано'), () => toast.error('Не удалось скопировать'))}
              aria-label="Скопировать адрес"
            />
          </div>
        </Field>
      )}
      {prov.ready && <Switch checked={active} onChange={setActive} label="Включено" description={kind === 'online' ? 'В окне оплаты появится способ «QR»' : 'Каждая оплата уходит чеком в налоговую'} />}
      <div className="flex flex-wrap gap-2">
        <Button tone="primary" onClick={save} loading={pending}>
          Сохранить
        </Button>
        {current && (
          <Button tone="secondary" onClick={remove} disabled={pending}>
            Отключить
          </Button>
        )}
      </div>
    </div>
  );
}

const STATUS: Record<FiscalReceipt['status'], { label: string; tone: 'neutral' | 'success' | 'danger' | 'warning' | 'info' }> = {
  pending: { label: 'в очереди', tone: 'warning' },
  sent: { label: 'отправлен', tone: 'info' },
  done: { label: 'пробит', tone: 'success' },
  failed: { label: 'не пробит', tone: 'danger' },
  cancelled: { label: 'не нужен', tone: 'neutral' },
};

function Receipts() {
  const { run } = useAction();
  const list = usePolling(() => paymentsApi.listReceipts<FiscalReceipt[]>(), 15000);
  const sum = usePolling(() => paymentsApi.fiscalSummary<FiscalSummary>(), 15000);
  const items = (list.data ?? []).slice(0, 20);
  async function retry(id: number) {
    const r = await run(() => paymentsApi.retryReceipt<FiscalReceipt>(id), {});
    if (r) {
      list.refresh();
      sum.refresh();
    }
  }
  return (
    <div className="flex flex-col gap-2">
      {sum.data && (
        <div className="flex flex-wrap gap-1.5 text-[13px]">
          <Badge tone="success">пробито за сутки: {sum.data.doneToday}</Badge>
          {sum.data.pending > 0 && <Badge tone="warning">в очереди: {sum.data.pending}</Badge>}
          {sum.data.failed > 0 && <Badge tone="danger">не пробито: {sum.data.failed}</Badge>}
        </div>
      )}
      {list.loading && !list.data ? (
        <Skeleton lines={3} />
      ) : items.length === 0 ? (
        <div className="text-[13px] text-muted-foreground">Чеков пока нет — они появятся после первой оплаты.</div>
      ) : (
        <div className={cardList}>
          {items.map((r) => (
            <div key={r.id} {...cardItem()}>
              <div className={itemMain}>
                <div className={itemTitle}>
                  {r.kind === 'refund' ? 'Возврат · ' : ''}
                  {r.title || 'Чек'} {r.saleId ? `#${r.saleId}` : r.ref ? `· #${r.ref.id}` : ''}
                </div>
                <div className={itemSub}>
                  {formatDateTime(r.createdAt)}
                  {r.fiscalSign ? ` · ФП ${r.fiscalSign}` : ''}
                  {r.error && r.status !== 'done' ? ` · ${r.error}` : ''}
                </div>
              </div>
              <div className={itemSide}>
                <b className="tabular-nums">{formatUZS(r.total)}</b>
                <Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
                {(r.status === 'failed' || r.status === 'pending') && (
                  <Button tone="secondary" size="sm" onClick={() => retry(r.id)}>
                    Отправить
                  </Button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Оплачено по QR, но в расчёт не попало (кассир закрыл окно) или чек потом удалили — деньги надо вернуть или провести */
function UnusedOnline() {
  const list = usePolling(() => paymentsApi.listOnlinePayments<OnlinePayment[]>('unused'), 30000);
  const items = list.data ?? [];
  if (items.length === 0) return null;
  return (
    <Alert variant="warning">
      <div className="flex flex-col gap-1">
        <b>Оплачено по QR, но не проведено: {items.length}</b>
        {items.slice(0, 5).map((o) => (
          <span key={o.id} className="text-[13px]">
            {formatUZS(o.amount)} · {formatDateTime(o.paidAt ?? o.createdAt)} · {o.createdBy || 'кассир'}
            {o.voided ? ' · чек удалён — верните деньги гостю' : ''}
          </span>
        ))}
      </div>
    </Alert>
  );
}

/** Настройки → «Оплата и чеки»: онлайн-оплата по QR и фискальный чек */
export default function PayIntegrationsTab() {
  const data = usePolling(() => paymentsApi.getIntegrations<IntegrationsView>(), 0);
  if (data.loading && !data.data) return <Skeleton lines={6} />;
  if (!data.data) return <EmptyState icon="alert" title="Не удалось загрузить" text="Обновите страницу" />;
  const d = data.data;
  const badge = (v: IntegrationView | null, list: ProviderInfo[]) => {
    if (!v) return <Badge>не подключено</Badge>;
    const p = list.find((x) => x.id === v.provider);
    if (!v.isActive && v.testUntil) return <Badge>тест закончился</Badge>;
    return <Badge tone={v.isActive ? (p?.test ? 'warning' : 'success') : 'neutral'}>{v.isActive ? `${p?.title ?? v.provider}${p?.test ? ' (тест)' : ''}` : 'выключено'}</Badge>;
  };
  return (
    <div className="grid gap-[14px] lg:grid-cols-2 lg:items-start">
      <Card className="m-0 flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Онлайн-оплата по QR</CardTitle>
          {badge(d.online, d.providers.online)}
        </div>
        <div className="text-[13px] text-muted-foreground">Гость платит со своего телефона, касса сама видит оплату. В отчётах — безналичные.</div>
        <UnusedOnline />
        <ProviderForm key={`online-${d.online?.updatedAt ?? 'new'}`} kind="online" providers={d.providers.online} current={d.online} secretsReady={d.secretsReady} onSaved={data.refresh} />
      </Card>
      <Card className="m-0 flex flex-col gap-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Фискальный чек</CardTitle>
          {badge(d.fiscal, d.providers.fiscal)}
        </div>
        <div className="text-[13px] text-muted-foreground">
          Каждая оплата уходит чеком в виртуальную кассу. Касса не ответила — чек ждёт в очереди и уходит повтором, оплата при этом уже проведена.
        </div>
        <ProviderForm key={`fiscal-${d.fiscal?.updatedAt ?? 'new'}`} kind="fiscal" providers={d.providers.fiscal} current={d.fiscal} secretsReady={d.secretsReady} onSaved={data.refresh} />
        {d.fiscal && <Receipts />}
      </Card>
    </div>
  );
}
