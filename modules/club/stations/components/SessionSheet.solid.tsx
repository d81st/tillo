/** @jsxImportSource solid-js */
import { createSignal, For, Show } from 'solid-js';
import { cn } from '@/lib/utils';
import { ApiError } from '@/shared/api';
import { serverNow } from '@/shared/clock';
import { formatClock, formatDuration, formatPhone, formatTime, formatUZS, itemQtyLabel } from '@/shared/format';
import * as barApi from '@/core/bar/bar.api';
import AddItemsSheet from '@/core/bar/components/AddItemsSheet.solid';
import { emptyCustomer, type CustomerValue } from '@/core/customers/customers.value';
import CustomerPicker from '@/core/customers/components/CustomerPicker.solid';
import { useAuth } from '@/solid/shared/auth';
import { createLiveQuery, createNow } from '@/solid/shared/hooks';
import { Icon } from '@/solid/shared/icons.solid';
import { Alert } from '@/solid/components/ui/parts.solid';
import { RadioCard, RadioGroup } from '@/solid/components/ui/radio-group.solid';
import { Badge, Button, EmptyState, IconButton, Menu, Sheet, SheetActions, Skeleton, TotalDue, itemSub, lineLabel, lineRow, lineStack, lineValue, sheetActions, useAction, useConfirm, useToast, type MenuItem } from '@/solid/shared/ui';
import { liveSession } from '../stations.billing';
import type { ActiveSession, Station } from '../stations.types';
import type { SessionDetail } from '../../sessions/sessions.types';
import { rpc } from '@/shared/rpc';

/** Плитки сводки: подпись мелкими заглавными, значение под ней */
const tile = 'min-h-14 min-w-0 rounded-md bg-surface-2 px-3 py-2.5 text-left';
const tileLabel = 'text-[11px] font-bold tracking-[0.05em] text-muted-foreground uppercase';
const tileValue = 'mt-0.5 font-semibold [overflow-wrap:anywhere] max-[601px]:text-[14px]';

/** Темы, после которых сессия и столы перечитываются: сессии, точки, продажи бара на стол */
export const SESSION_TOPICS = ['sessions', 'stations', 'sales'];

/**
 * Активная сессия (как SessionSheet.tsx): крупный таймер, плитки, чек бара, «Итого к оплате», Пауза / Завершить, меню
 * (продлить, убрать продление, перенести, отменить). Открывается сразу по данным карточки, чеки бара догружаются.
 * Живая (темы sessions, stations, sales): снек, добавленный на другой кассе, пауза или перенос — видны сразу; раньше окно
 * перечитывало сессию раз в 15 секунд. Сессию закрыли на другом устройстве — окно говорит об этом.
 */
export default function SessionSheet(props: { sessionId: number; seed?: ActiveSession | null; stations: Station[]; onClose: () => void; onFinish: (s: SessionDetail) => void; onChanged: () => void }) {
  const { user, can, hasModule } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const { run, pending } = useAction();
  const now = createNow(1000);
  const [gone, setGone] = createSignal(false);
  const q = createLiveQuery({
    fetch: () =>
      rpc.club.sessions.get({ id: props.sessionId }).catch((e) => {
        if (e instanceof ApiError && e.status === 404) setGone(true);
        throw e;
      }),
    topics: SESSION_TOPICS,
    pollMs: 15000,
  });
  if (props.seed) q.setData({ ...props.seed, barSales: [], serverNow: new Date(serverNow()).toISOString() });
  // Чеки бара — только после ответа сервера (в карточке их нет)
  const fresh = () => q.updatedAt() !== null;
  const [addItems, setAddItems] = createSignal(false);
  const [moving, setMoving] = createSignal(false);
  const [assign, setAssign] = createSignal(false);

  /** Действие над идущей сессией: после успеха — свежая карточка и сообщение доске */
  const act = async (call: (id: number) => Promise<unknown>, success?: string) => {
    const r = await run(() => call(props.sessionId), { success });
    if (r) {
      await q.refresh();
      props.onChanged();
    }
    return r;
  };

  return (
    <Show
      when={!gone()}
      fallback={
        <Sheet title="Сессия" onClose={props.onClose}>
          <EmptyState icon="inbox" title="Сессия уже закрыта" text="Её закрыли на другом устройстве." />
        </Sheet>
      }
    >
      <Show
        when={q.data()}
        fallback={
          <Sheet title="Сессия" onClose={props.onClose}>
            <Skeleton lines={6} />
          </Sheet>
        }
      >
        {(sess) => {
          const s = () => sess();
          const live = () => liveSession(s(), now());
          // Бар выключен — снеки не показываем, если на сессии их нет (уже добавленные не прячем)
          const withBar = () => hasModule('bar') || s().barSales.length > 0 || s().barAmount !== 0;
          const limited = () => live().remainingSeconds !== null;
          const timer = () => (limited() ? (live().timeUp ? -live().remainingSeconds! : live().remainingSeconds!) : live().billableSeconds);
          const toPay = () => Math.max(0, live().totalAmount - s().paidAmount - s().debtAmount);
          const canRemoveSale = (createdBy: number, createdAt: string) => can('session.void') || (can('bar.sell') && createdBy === user()?.id && Date.now() - new Date(createdAt).getTime() <= 5 * 60 * 1000);
          // Владелец не ведёт сессии: экран только для просмотра
          const isOwner = () => user()?.role === 'owner';
          const menu = (): MenuItem[] => {
            const out: MenuItem[] = [];
            if (limited() && can('session.start') && !isOwner()) {
              const extend = async (minutes: number) => {
                if (!(await act((id) => rpc.club.sessions.extend({ id, minutes })))) return;
                toast.action(`Продлено на ${formatDuration(minutes)}`, 'Отменить', () => act((id) => rpc.club.sessions.unextend({ id, minutes }), 'Продление убрано'));
              };
              out.push({ label: 'Продлить на 30 минут', icon: 'plus', onClick: () => void extend(30) });
              out.push({ label: 'Продлить на 1 час', icon: 'plus', onClick: () => void extend(60) });
              // Продлили по ошибке — убрать можно только добавленное продлениями, купленное при старте остаётся
              const ext = s().extendedMinutes ?? 0;
              if (ext > 30) out.push({ label: 'Убрать 30 минут продления', icon: 'minus', onClick: () => void act((id) => rpc.club.sessions.unextend({ id, minutes: 30 }), 'Убрано 30 минут продления') });
              if (ext > 0) {
                out.push({
                  label: `Убрать продление (${formatDuration(ext)})`,
                  icon: 'minus',
                  onClick: async () => {
                    const c = await confirm({ title: 'Убрать продление?', message: `Время сессии уменьшится на ${formatDuration(ext)} — до купленного при старте. Действие попадёт в журнал.`, confirmText: 'Убрать' });
                    if (c.ok) await act((id) => rpc.club.sessions.unextend({ id }), 'Продление убрано');
                  },
                });
              }
            }
            if (can('session.start') && !isOwner()) out.push({ label: 'Перенести на другую точку', icon: 'move', onClick: () => setMoving(true) });
            // «Отменить в первые 5 минут» — от нажатия «Старт», а не от времени «задним числом» (как и на сервере)
            const young = Date.now() - new Date(s().startedAt).getTime() - (s().lateMinutes ?? 0) * 60_000 <= 5 * 60 * 1000;
            if (!isOwner() && (can('session.void') || (can('session.start') && young))) {
              out.push({
                label: 'Отменить без оплаты',
                icon: 'trash',
                danger: true,
                onClick: async () => {
                  const c = await confirm({
                    title: `Отменить сессию на «${s().stationName}»?`,
                    message: s().paidAmount > 0 ? `Предоплата ${formatUZS(s().paidAmount)} будет возвращена клиенту.` : 'Сессия не попадёт в выручку.',
                    confirmText: 'Отменить сессию',
                    danger: true,
                    reason: { label: 'Причина', placeholder: 'Ошибочный старт', required: true },
                  });
                  if (!c.ok) return;
                  const r = await run(() => rpc.club.sessions.cancel({ id: props.sessionId, reason: c.reason }), { success: 'Сессия отменена' });
                  if (r) {
                    props.onChanged();
                    props.onClose();
                  }
                },
              });
            }
            return out;
          };

          return (
            <>
              <Sheet
                title={
                  <>
                    <span>{s().stationName}</span>
                    <span class="text-muted-foreground" style={{ 'font-weight': 500 }}>
                      #{s().id}
                    </span>
                    <Show when={menu().length > 0}>
                      <span style={{ 'margin-left': 'auto' }}>
                        <Menu items={menu()} label="Действия с сессией" />
                      </span>
                    </Show>
                  </>
                }
                onClose={props.onClose}
                locked={pending()}
                footer={
                  <div class={sheetActions}>
                    <Show when={!isOwner() && (can('session.start') || can('session.close'))}>
                      <Button tone="warning" icon={s().pausedAt ? 'play' : 'pause'} loading={pending()} onClick={() => void act((id) => (s().pausedAt ? rpc.club.sessions.resume({ id }) : rpc.club.sessions.pause({ id })), s().pausedAt ? 'Сессия продолжена' : 'Сессия на паузе')}>
                        {s().pausedAt ? 'Продолжить' : 'Пауза'}
                      </Button>
                    </Show>
                    {/* Завершить — действие администратора и кассира; владелец сессии только смотрит */}
                    <Show when={can('session.close') && !isOwner()}>
                      <Button tone="success" icon="stop" onClick={() => props.onFinish(s())} disabled={pending()}>
                        Завершить
                      </Button>
                    </Show>
                  </div>
                }
              >
                <div class="rounded-lg bg-surface-2 px-3 py-[18px] text-center">
                  <div
                    class={cn(
                      'font-mono text-[clamp(32px,10vw,50px)] font-bold tracking-[-0.03em] whitespace-nowrap tabular-nums',
                      // после размера: tailwind-merge иначе выкинет leading как перебитый text-*
                      'leading-none',
                      live().timeUp ? 'text-money-out' : live().warn && 'text-money-debt',
                    )}
                  >
                    {live().timeUp ? '+' : ''}
                    {formatClock(timer())}
                  </div>
                  <div class="mt-2 font-mono text-[24px] font-bold tracking-[-0.01em] text-money-debt tabular-nums max-[601px]:text-[20px]">{formatUZS(live().totalAmount)}</div>
                  <div class="mt-1 text-[13px] text-muted-foreground">
                    {limited()
                      ? live().timeUp
                        ? `Лимит ${formatDuration(s().plannedMinutes ?? 0)} исчерпан`
                        : `Осталось из ${formatDuration(s().plannedMinutes ?? 0)}${s().packageName ? ` · ${s().packageName}` : ''}`
                      : `Наиграно ${formatDuration(live().minutes)}`}
                  </div>
                  <Show when={live().paused || live().timeUp}>
                    <div class="mt-2.5 flex flex-wrap justify-center gap-1.5">
                      <Show when={live().paused && s().pausedAt}>
                        <Badge tone="info" icon="pause">
                          На паузе с {formatTime(s().pausedAt!)} — время не идёт
                        </Badge>
                      </Show>
                      <Show when={live().timeUp}>
                        <Badge tone="danger" icon="alert">
                          Время вышло
                        </Badge>
                      </Show>
                    </div>
                  </Show>
                </div>

                <Show when={s().lateMinutes > 0}>
                  <Alert variant="info">
                    <Icon name="clock" size={20} />
                    <span>
                      Время включили с опозданием: отсчёт с {formatTime(s().startedAt)}, на {s().lateMinutes} мин раньше нажатия «Старт».
                      {s().lateReason ? ` Причина: ${s().lateReason}.` : ''}
                    </span>
                  </Alert>
                </Show>

                <div class="grid grid-cols-2 gap-2">
                  <div class={tile}>
                    <div class={tileLabel}>Начата</div>
                    <div class={tileValue}>
                      {formatTime(s().startedAt)}
                      {s().openedBy ? ` · ${s().openedBy}` : ''}
                    </div>
                    <Show when={s().lateMinutes > 0}>
                      <div class="mt-0.5 text-[12px] text-money-debt">с опозданием {s().lateMinutes} мин</div>
                    </Show>
                  </div>
                  <div class={tile}>
                    <div class={tileLabel}>Тариф</div>
                    <div class={tileValue}>
                      {formatUZS(s().hourlyRate)}/час{s().playersCount ? ` · ${s().playersCount} чел` : ''}
                    </div>
                  </div>
                  <button type="button" class={cn(tile, 'border border-dashed border-border-strong')} onClick={() => setAssign(true)} disabled={isOwner() || (!can('session.start') && !can('session.close'))}>
                    <div class={tileLabel}>Клиент</div>
                    <div class={tileValue}>
                      <Show when={s().customerName} fallback={<span class="text-muted-foreground">не указан — назначить</span>}>
                        {s().customerName}
                      </Show>
                      <Show when={s().customerPhone}>
                        <div class={itemSub}>{formatPhone(s().customerPhone!)}</div>
                      </Show>
                    </div>
                  </button>
                  <Show when={withBar()}>
                    <div class={tile}>
                      <div class={tileLabel}>Снеки</div>
                      <div class={tileValue}>{formatUZS(s().barAmount)}</div>
                    </div>
                  </Show>
                </div>

                <Show when={withBar()}>
                  <div>
                    <div class="flex items-center justify-between gap-2" style={{ 'margin-bottom': '6px' }}>
                      <b>Товары</b>
                      <Show when={hasModule('bar') && can('bar.sell')}>
                        <Button tone="secondary" size="sm" icon="plus" onClick={() => setAddItems(true)}>
                          Добавить снек
                        </Button>
                      </Show>
                    </div>
                    <Show
                      when={!(!fresh() && s().barAmount !== 0)}
                      fallback={<Skeleton lines={2} />}
                    >
                      <Show
                        when={s().barSales.length > 0}
                        fallback={
                          <div class="text-muted-foreground" style={{ 'font-size': '14px' }}>
                            Товары не добавлены
                          </div>
                        }
                      >
                        <div class={lineStack}>
                          <For each={s().barSales}>
                            {(sale) => (
                              <div {...lineRow()}>
                                <span class={lineLabel}>
                                  <span>
                                    {sale.items.map((i) => itemQtyLabel(i.name, i.qty, i.qtyUnit)).join(', ')}
                                    <small style={{ display: 'block' }}>{formatTime(sale.createdAt)}</small>
                                  </span>
                                </span>
                                <span class={lineValue}>{formatUZS(sale.total)}</span>
                                <Show when={canRemoveSale(sale.createdBy, sale.createdAt)}>
                                  <IconButton
                                    icon="trash"
                                    label="Убрать позицию"
                                    onClick={async () => {
                                      const c = await confirm({ title: 'Убрать из чека?', message: `${formatUZS(sale.total)} — товар вернётся на склад.`, confirmText: 'Убрать', danger: true });
                                      if (!c.ok) return;
                                      const r = await run(() => barApi.removeSale(sale.id), { success: 'Позиция убрана' });
                                      if (r) {
                                        await q.refresh();
                                        props.onChanged();
                                      }
                                    }}
                                  />
                                </Show>
                              </div>
                            )}
                          </For>
                        </div>
                      </Show>
                    </Show>
                  </div>
                </Show>

                <div class={lineStack}>
                  <div {...lineRow()}>
                    <span class={lineLabel}>Время · {formatDuration(live().minutes)}</span>
                    <span class={lineValue}>{formatUZS(live().timeAmount)}</span>
                  </div>
                  <Show when={withBar() && s().barAmount !== 0}>
                    <div {...lineRow()}>
                      <span class={lineLabel}>Снеки</span>
                      <span class={lineValue}>{formatUZS(s().barAmount)}</span>
                    </div>
                  </Show>
                  <Show when={s().paidAmount !== 0}>
                    <div {...lineRow()}>
                      <span class={lineLabel}>Предоплата</span>
                      <span class={cn(lineValue, 'text-money-in print:text-black')}>−{formatUZS(s().paidAmount)}</span>
                    </div>
                  </Show>
                  <Show when={s().debtAmount > 0}>
                    <div {...lineRow()}>
                      <span class={lineLabel}>В долг (при старте)</span>
                      <span class={cn(lineValue, 'text-money-debt print:text-black')}>−{formatUZS(s().debtAmount)}</span>
                    </div>
                  </Show>
                </div>
                <TotalDue label="Итого к оплате" value={formatUZS(toPay())} />
                <Show when={s().note}>
                  <Alert variant="info">
                    <Icon name="edit" size={20} />
                    <span>{s().note}</span>
                  </Alert>
                </Show>
              </Sheet>

              <Show when={addItems()}>
                <AddItemsSheet
                  sessionId={s().id}
                  stationName={s().stationName ?? ''}
                  onClose={() => setAddItems(false)}
                  onDone={() => {
                    setAddItems(false);
                    void q.refresh();
                    props.onChanged();
                  }}
                />
              </Show>
              <Show when={moving()}>
                <MoveSheet
                  session={s()}
                  stations={props.stations}
                  pending={pending()}
                  onClose={() => setMoving(false)}
                  onMove={async (stationId) => {
                    const r = await act((id) => rpc.club.sessions.move({ id, stationId }), 'Сессия перенесена');
                    if (r) setMoving(false);
                  }}
                />
              </Show>
              <Show when={assign()}>
                <AssignCustomerSheet
                  initial={s().customerId ? { customerId: s().customerId!, customerName: s().customerName ?? '', phone: s().customerPhone ?? '' } : { ...emptyCustomer, customerName: s().customerName ?? '' }}
                  pending={pending()}
                  onClose={() => setAssign(false)}
                  onSave={async (c) => {
                    const r = await act((id) => rpc.club.sessions.setCustomer({ id, customerId: c.customerId, customerName: c.customerName.trim(), phone: c.phone || undefined }), 'Клиент назначен');
                    if (r) setAssign(false);
                  }}
                />
              </Show>
            </>
          );
        }}
      </Show>
    </Show>
  );
}

function MoveSheet(props: { session: SessionDetail; stations: Station[]; onClose: () => void; onMove: (stationId: number) => void; pending: boolean }) {
  const free = () => props.stations.filter((st) => st.isActive && !st.activeSession && st.id !== props.session.stationId);
  const [target, setTarget] = createSignal<number | null>(null);
  const t = () => free().find((f) => f.id === target());
  return (
    <Sheet
      title={`Перенести с «${props.session.stationName}»`}
      onClose={props.onClose}
      locked={props.pending}
      footer={<SheetActions onCancel={props.onClose} primaryText="Перенести" onPrimary={() => target() && props.onMove(target()!)} disabled={!target()} loading={props.pending} />}
    >
      <Show when={free().length > 0} fallback={<EmptyState icon="grid" title="Свободных точек нет" text="Дождитесь, пока освободится точка." />}>
        <RadioGroup value={target() === null ? '' : String(target())} onValueChange={(v) => setTarget(Number(v))}>
          <For each={free()}>
            {(st) => (
              <RadioCard value={String(st.id)}>
                <span class="min-w-0 flex-1">{st.name}</span>
                <span class="text-muted-foreground tabular-nums">{formatUZS(st.hourlyRate)}/час</span>
              </RadioCard>
            )}
          </For>
        </RadioGroup>
      </Show>
      <Show when={t() && t()!.hourlyRate !== props.session.hourlyRate}>
        <Alert variant="warning">
          <Icon name="alert" size={20} />
          <span>
            Тариф сессии сохранится: {formatUZS(props.session.hourlyRate)}/час (у «{t()!.name}» — {formatUZS(t()!.hourlyRate)}).
          </span>
        </Alert>
      </Show>
      <div class="text-muted-foreground" style={{ 'font-size': '14px' }}>
        Товары со стола переедут вместе с сессией.
      </div>
    </Sheet>
  );
}

function AssignCustomerSheet(props: { initial: CustomerValue; onClose: () => void; onSave: (c: CustomerValue) => void; pending: boolean }) {
  const [c, setC] = createSignal<CustomerValue>(props.initial);
  return (
    <Sheet title="Клиент сессии" onClose={props.onClose} locked={props.pending} footer={<SheetActions onCancel={props.onClose} primaryText="Сохранить" onPrimary={() => props.onSave(c())} loading={props.pending} />}>
      <CustomerPicker value={c()} onChange={setC} />
    </Sheet>
  );
}
