/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { formatAgo, formatDateTime, formatUZS, plural } from '../../../shared/format';
import { required } from '../../../shared/validate';
import { useAuth } from '../../../solid/shared/auth';
import { createLiveQuery, createNow } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Card, Input } from '../../../solid/components/ui/parts.solid';
import { Badge, Button, Field, Menu, Sheet, SheetActions, useAction, useConfirm, useFormError } from '../../../solid/shared/ui';
import type { AppCode, ClubApp, PcHall, PcStatus } from '../pchall.types';
import CreditSheet from './CreditSheet.solid';
import PricesSheet from './PricesSheet.solid';
import * as pchallApi from '../pchall.api';

const STATUS: Record<PcStatus, { label: string; dot: string }> = {
  free: { label: 'свободен', dot: 'bg-money-in' },
  busy: { label: 'занят', dot: 'bg-primary' },
  service: { label: 'обслуживание', dot: 'bg-money-debt' },
  offline: { label: 'не на связи', dot: 'bg-faint' },
};

/** Большой код: вводят в кассе зала Tillo на компьютере администратора */
function CodeSheet(props: { code: AppCode; name: string; onClose: () => void }) {
  const now = createNow(1000);
  const left = () => Math.max(0, Math.floor((new Date(props.code.expiresAt).getTime() - now()) / 1000));
  return (
    <Sheet title={`Подключить «${props.name}»`} onClose={props.onClose} footer={<SheetActions onCancel={props.onClose} cancelText="Готово" />}>
      <ol class="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[15px]">
        <li>На компьютере администратора зала откройте кассу Tillo: «Настройки» → «Сайт Tillo»</li>
        <li>Введите там код:</li>
      </ol>
      <div class="my-2 text-center font-mono text-[44px] font-bold tracking-[0.25em] tabular-nums" aria-label={`Код ${props.code.code.split('').join(' ')}`}>
        {props.code.code}
      </div>
      <div class="text-center text-[13px] text-muted-foreground">
        {left() > 0 ? `Код действует ещё ${Math.floor(left() / 60)}:${String(left() % 60).padStart(2, '0')}` : 'Код устарел — выдайте новый'}
      </div>
      <div class="text-[13px] text-muted-foreground">
        Дальше касса сама присылает сюда компьютеры зала, их статусы и завершённые сессии. Без интернета зал продолжает работать, а касса догружает всё, когда связь вернётся.
      </div>
    </Sheet>
  );
}

function NameSheet(props: { onClose: () => void; onDone: (code: AppCode, name: string) => void }) {
  const { run, pending } = useAction();
  const [name, setName] = createSignal('ПК-зал');
  const form = useFormError(() => [['name', required(name(), 'Укажите название')]]);
  async function submit() {
    if (!form.valid()) return;
    const r = await run(() => pchallApi.createApp<AppCode>({ name: name().trim() }), { onError: form.handle });
    if (r) props.onDone(r, name().trim());
  }
  return (
    <Sheet title="Подключить приложение ПК-зала" onClose={props.onClose} locked={pending()} footer={<SheetActions onCancel={props.onClose} primaryText="Получить код" onPrimary={submit} loading={pending()} />}>
      <Field label="Название *" hint="Если залов несколько: «Зал 1», «VIP-зал»" error={form.of('name')}>
        <Input type="text" value={name()} maxLength={40} autofocus onInput={(e) => setName(e.currentTarget.value)} />
      </Field>
    </Sheet>
  );
}

function appLine(a: ClubApp, now: number): string {
  if (a.status === 'revoked') return 'отключено';
  if (a.status === 'waiting') return a.pairExpires && new Date(a.pairExpires).getTime() > now ? 'ждёт ввода кода' : 'код устарел — выдайте новый';
  if (a.online) return `на связи${a.version ? ` · версия ${a.version}` : ''}`;
  return a.lastSeenAt ? `не на связи · был ${formatAgo(now - new Date(a.lastSeenAt).getTime())}` : 'не на связи';
}

/**
 * ПК-зал в настройках (как PcHallCard.tsx): компьютерами клуба управляет приложение Tillo — касса зала у администратора и
 * программа на самих ПК. Здесь — подключение приложения кодом, живые статусы компьютеров, выручка зала за сегодня,
 * смены кассы, цены и постоплата.
 * Живые данные (тема pc-hall): касса ввела код, компьютер заняли или освободили, пришли сессии, пополнения или смена —
 * всё видно сразу. Раньше карточка опрашивала сервер раз в 30 секунд (с открытым кодом — каждые 4); теперь раз в минуту
 * она только перечитывает, не пропала ли касса со связи (об этом сервер узнать сам не может — запросов от неё просто нет).
 */
export default function PcHallSettings() {
  const { can } = useAuth();
  const manage = () => can('settings.manage');
  const q = createLiveQuery({ fetch: () => pchallApi.pcHall<PcHall>(), topics: ['pc-hall'], pollMs: 30_000, refreshMs: 60_000 });
  const { run } = useAction();
  const confirm = useConfirm();
  const now = createNow(30_000);
  const [adding, setAdding] = createSignal(false);
  const [pricing, setPricing] = createSignal(false);
  const [crediting, setCrediting] = createSignal(false);
  const [code, setCode] = createSignal<{ code: AppCode; name: string } | null>(null);
  const apps = () => (q.data()?.apps ?? []).filter((a) => a.status !== 'revoked');
  const pcs = () => q.data()?.pcs ?? [];
  const online = () => apps().some((a) => a.online);
  const count = (s: PcStatus) => pcs().filter((p) => p.status === s).length;

  // Касса ввела код — окно с кодом больше не нужно
  createEffect(
    on([code, () => apps().map((a) => `${a.id}:${a.status}`).join()], ([c]) => {
      if (c && apps().some((a) => a.id === c.code.id && a.status === 'active')) setCode(null);
    }),
  );

  const reissue = async (a: ClubApp) => {
    if (a.status === 'active') {
      const ok = await confirm({ title: `Подключить «${a.name}» заново?`, message: 'Нужно, если переустановили приложение или сменили компьютер администратора. Старое подключение сразу перестанет работать.', confirmText: 'Получить код' });
      if (!ok.ok) return;
    }
    const r = await run(() => pchallApi.newAppCode<AppCode>(a.id));
    if (r) {
      setCode({ code: r, name: a.name });
      void q.refresh();
    }
  };
  const revoke = async (a: ClubApp) => {
    const ok = await confirm({ title: `Отключить «${a.name}»?`, message: 'Приложение перестанет присылать данные. История сессий останется. Подключить снова можно новым кодом.', confirmText: 'Отключить', danger: true });
    if (!ok.ok) return;
    const r = await run(() => pchallApi.revokeApp<PcHall>(a.id), { success: 'Приложение отключено' });
    if (r) q.setData(r);
  };

  return (
    <Card class="m-0 flex flex-col gap-3 border-dashed p-[14px]">
      <div class="flex items-start gap-3">
        <span class="flex size-11 flex-none items-center justify-center rounded-lg bg-surface-2 text-muted-foreground">
          <Icon name="pc" size={24} />
        </span>
        <div class="flex min-w-0 flex-1 flex-col gap-0.5">
          <div class="flex flex-wrap items-center gap-2">
            <b class="text-[15px]">ПК-зал</b>
            <Show when={apps().length > 0} fallback={<Badge tone="info">приложение</Badge>}>
              <Show when={online()} fallback={<Badge tone="warning">не на связи</Badge>}>
                <Badge tone="success">на связи</Badge>
              </Show>
            </Show>
          </div>
          <span class="text-[13px] text-muted-foreground">
            Компьютеры клуба работают через приложение Tillo: касса зала у администратора включает и выключает время на компьютерах, а статусы, сессии и выручка приходят сюда, в отчёты.
          </span>
        </div>
      </div>

      <For each={apps()}>
        {(a) => (
          <div class="flex items-center gap-2.5 rounded-md border border-border px-3 py-2">
            <span class={cn('size-2 flex-none rounded-full', a.online ? 'bg-money-in' : 'bg-faint')} aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <b class="block truncate">{a.name}</b>
              <span class="text-[12.5px] text-muted-foreground">{appLine(a, now())}</span>
              <Show when={a.suspectMachine}>
                <span class="mt-1 block text-[12.5px] text-money-out" role="alert">
                  Ключ приложения использовался с другого компьютера: «{a.suspectMachine}» (подключено с «{a.machine || 'неизвестно'}»). Если вы не меняли компьютер кассы — отключите приложение и подключите заново.
                </span>
              </Show>
            </div>
            <Show when={manage()}>
              <Menu
                label={a.name}
                items={[
                  { label: a.status === 'active' ? 'Подключить заново' : 'Новый код', icon: 'refresh', onClick: () => void reissue(a) },
                  { label: 'Отключить', icon: 'trash', danger: true, onClick: () => void revoke(a) },
                ]}
              />
            </Show>
          </div>
        )}
      </For>

      <Show when={pcs().length > 0}>
        <div class="flex flex-wrap gap-1.5 text-[13px]">
          <Badge tone="success">свободно {count('free')}</Badge>
          <Badge tone="info">занято {count('busy')}</Badge>
          <Show when={count('service') > 0}>
            <Badge tone="warning">обслуживание {count('service')}</Badge>
          </Show>
          <Show when={count('offline') > 0}>
            <Badge>не на связи {count('offline')}</Badge>
          </Show>
        </div>
        <div class="grid grid-cols-[repeat(auto-fill,minmax(92px,1fr))] gap-1.5">
          <For each={pcs()}>
            {(p) => (
              <div class="flex min-w-0 items-center gap-1.5 rounded-md bg-surface-2 px-2 py-1.5 text-[13px]" title={[p.zone, p.specs, STATUS[p.status].label].filter(Boolean).join(' · ')}>
                <span class={cn('size-2 flex-none rounded-full', STATUS[p.status].dot)} aria-hidden="true" />
                <span class="truncate">{p.name}</span>
              </div>
            )}
          </For>
        </div>
      </Show>

      <Show when={q.data() && (q.data()!.today.sessions > 0 || (q.data()!.today.topups ?? 0) !== 0)}>
        <div class="text-[13px]">
          Сегодня: {q.data()!.today.sessions} {plural(q.data()!.today.sessions, 'сессия', 'сессии', 'сессий')} · <b class="tabular-nums">{formatUZS(q.data()!.today.revenue)}</b>
          <Show when={(q.data()!.today.topups ?? 0) !== 0}>
            <span class="text-muted-foreground"> · из них пополнения баланса {formatUZS(q.data()!.today.topups ?? 0)}</span>
          </Show>
        </div>
      </Show>
      <Show when={q.data()?.balances && q.data()!.balances!.total > 0}>
        <div class="text-[13px]">
          На балансах гостей: <b class="tabular-nums">{formatUZS(q.data()!.balances!.total)}</b>{' '}
          <span class="text-muted-foreground">
            у {q.data()!.balances!.guests} {plural(q.data()!.balances!.guests, 'гостя', 'гостей', 'гостей')} — деньги уже в кассе, время ещё не отыграно
          </span>
        </div>
      </Show>

      <Show when={q.data()?.shifts?.length}>
        <div class="flex flex-col gap-1">
          <div class="text-[12px] font-bold tracking-[0.05em] text-muted-foreground uppercase">Смены кассы ПК-зала</div>
          <div class="flex flex-col divide-y divide-border rounded-md border border-border">
            <For each={q.data()!.shifts!}>
              {(sh) => (
                <div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2 text-[13px]">
                  <span class="min-w-0 flex-1">
                    <b>{formatDateTime(sh.closedAt)}</b> · {sh.closedBy || sh.openedBy}
                    <span class="block text-muted-foreground">
                      наличные {formatUZS(sh.cashNet)} · карта {formatUZS(sh.cardNet)} · {sh.sessions} {plural(sh.sessions, 'сессия', 'сессии', 'сессий')}
                      {sh.topups ? ` · на баланс ${formatUZS(sh.topups)}` : ''}
                    </span>
                    <Show when={sh.note}>
                      <span class="block text-muted-foreground">«{sh.note}»</span>
                    </Show>
                  </span>
                  <Badge tone={sh.discrepancy === 0 ? 'success' : sh.discrepancy < 0 ? 'danger' : 'warning'}>
                    {sh.discrepancy === 0 ? 'касса сошлась' : sh.discrepancy < 0 ? `недостача ${formatUZS(-sh.discrepancy)}` : `излишек ${formatUZS(sh.discrepancy)}`}
                  </Badge>
                </div>
              )}
            </For>
          </div>
        </div>
      </Show>

      <Show when={manage() && apps().length > 0}>
        <Button tone="secondary" icon="tag" onClick={() => setPricing(true)} class="self-start">
          Цены зала: тарифы и пакеты
        </Button>
        <Button tone="secondary" icon="shield" onClick={() => setCrediting(true)} class="self-start">
          Постоплата: лимиты долга по уровням доверия
        </Button>
      </Show>
      <Show when={pricing()}>
        <PricesSheet onClose={() => setPricing(false)} />
      </Show>
      <Show when={crediting()}>
        <CreditSheet onClose={() => setCrediting(false)} />
      </Show>

      <Show when={manage() && apps().length === 0}>
        <Button tone="secondary" icon="plus" onClick={() => setAdding(true)} class="self-start">
          Подключить приложение
        </Button>
      </Show>

      <Show when={adding()}>
        <NameSheet
          onClose={() => setAdding(false)}
          onDone={(c, name) => {
            setAdding(false);
            setCode({ code: c, name });
            void q.refresh();
          }}
        />
      </Show>
      <Show when={code()}>{(c) => <CodeSheet code={c().code} name={c().name} onClose={() => setCode(null)} />}</Show>
    </Card>
  );
}
