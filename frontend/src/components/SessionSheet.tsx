import { useCallback, useEffect, useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { liveSession } from '../shared/billing';
import { formatClock, formatDuration, formatTime, formatUZS, formatPhone, itemQtyLabel } from '../shared/format';
import { serverNow, useNow } from '../shared/hooks';
import { Icon } from '../shared/icons';
import { Badge, Button, EmptyState, IconButton, Menu, Sheet, SheetActions, Skeleton, TotalDue, itemSub, lineLabel, lineRow, lineStack, lineValue, sheetActions, useAction, useConfirm, useToast, type MenuItem } from '../shared/ui';
import { RadioCard, RadioGroup } from '@/components/ui/radio-group';
import type { ActiveSession, SessionDetail, Station } from '../shared/types';
import { cn } from '@/lib/utils';
import AddItemsSheet from './AddItemsSheet';
import CustomerPicker, { emptyCustomer, type CustomerValue } from './CustomerPicker';
import { Alert } from '@/components/ui/alert';

/** Экран активной сессии: крупный таймер, плитки, чек бара, «Итого к оплате», Пауза / Завершить */
/** Плитки сводки: подпись мелкими заглавными, значение под ней */
const tile = 'min-h-14 min-w-0 rounded-md bg-surface-2 px-3 py-2.5 text-left';
const tileLabel = 'text-[11px] font-bold tracking-[0.05em] text-muted-foreground uppercase';
const tileValue = 'mt-0.5 font-semibold [overflow-wrap:anywhere] max-[601px]:text-[14px]';

export default function SessionSheet({
  sessionId,
  seed,
  stations,
  onClose,
  onFinish,
  onChanged,
}: {
  sessionId: number;
  /** Сессия из карточки: окно показывается сразу, чеки бара догружаются */
  seed?: ActiveSession | null;
  stations: Station[];
  onClose: () => void;
  onFinish: (s: SessionDetail) => void;
  onChanged: () => void;
}) {
  const { user, can, hasModule } = useAuth();
  const confirm = useConfirm();
  const toast = useToast();
  const { run, pending } = useAction();
  const now = useNow(1000);
  const [s, setS] = useState<SessionDetail | null>(() => (seed ? { ...seed, barSales: [], serverNow: new Date(serverNow()).toISOString() } : null));
  const [fresh, setFresh] = useState(false);
  const [gone, setGone] = useState(false);
  const [addItems, setAddItems] = useState(false);
  const [moving, setMoving] = useState(false);
  const [assign, setAssign] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<SessionDetail>(`/api/sessions/${sessionId}`);
      setS(d);
      setFresh(true);
    } catch {
      setGone(true);
    }
  }, [sessionId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (path: string, body: unknown, success?: string) => {
    const r = await run(() => api(`/api/sessions/${sessionId}/${path}`, { method: 'POST', body }), { success });
    if (r) {
      await load();
      onChanged();
    }
    return r;
  };

  if (gone) {
    return (
      <Sheet title="Сессия" onClose={onClose}>
        <EmptyState icon="inbox" title="Сессия уже закрыта" text="Её закрыли на другом устройстве." />
      </Sheet>
    );
  }
  if (!s) {
    return (
      <Sheet title="Сессия" onClose={onClose}>
        <Skeleton lines={6} />
      </Sheet>
    );
  }

  const live = liveSession(s, now);
  // Бар выключен — снеки не показываем, если на сессии их нет (уже добавленные не прячем)
  const withBar = hasModule('bar') || s.barSales.length > 0 || s.barAmount !== 0;
  const limited = live.remainingSeconds !== null;
  const timer = limited ? (live.timeUp ? -live.remainingSeconds! : live.remainingSeconds!) : live.billableSeconds;
  const toPay = Math.max(0, live.totalAmount - s.paidAmount - s.debtAmount);
  const canRemoveSale = (createdBy: number, createdAt: string) =>
    can('session.void') || (can('bar.sell') && createdBy === user?.id && Date.now() - new Date(createdAt).getTime() <= 5 * 60 * 1000);

  // Владелец не ведёт сессии: на экране только аварийная остановка
  const isOwner = user?.role === 'owner';
  const menu: MenuItem[] = [];
  if (limited && can('session.start') && !isOwner) {
    const extend = async (minutes: number) => {
      if (!(await act('extend', { minutes }))) return;
      toast.action(`Продлено на ${formatDuration(minutes)}`, 'Отменить', () => act('unextend', { minutes }, 'Продление убрано'));
    };
    menu.push({ label: 'Продлить на 30 минут', icon: 'plus', onClick: () => extend(30) });
    menu.push({ label: 'Продлить на 1 час', icon: 'plus', onClick: () => extend(60) });
    // Продлили по ошибке — убрать можно только добавленное продлениями, купленное при старте остаётся
    const ext = s.extendedMinutes ?? 0;
    if (ext > 30) menu.push({ label: 'Убрать 30 минут продления', icon: 'minus', onClick: () => act('unextend', { minutes: 30 }, 'Убрано 30 минут продления') });
    if (ext > 0) {
      menu.push({
        label: `Убрать продление (${formatDuration(ext)})`,
        icon: 'minus',
        onClick: async () => {
          const c = await confirm({
            title: 'Убрать продление?',
            message: `Время сессии уменьшится на ${formatDuration(ext)} — до купленного при старте. Действие попадёт в журнал.`,
            confirmText: 'Убрать',
          });
          if (c.ok) await act('unextend', {}, 'Продление убрано');
        },
      });
    }
  }
  if (can('session.start') && !isOwner) menu.push({ label: 'Перенести на другую точку', icon: 'move', onClick: () => setMoving(true) });
  // «Отменить в первые 5 минут» — от нажатия «Старт», а не от времени «задним числом» (как и на сервере)
  const young = Date.now() - new Date(s.startedAt).getTime() - (s.lateMinutes ?? 0) * 60_000 <= 5 * 60 * 1000;
  if (!isOwner && (can('session.void') || (can('session.start') && young))) {
    menu.push({
      label: 'Отменить без оплаты',
      icon: 'trash',
      danger: true,
      onClick: async () => {
        const c = await confirm({
          title: `Отменить сессию на «${s.stationName}»?`,
          message: s.paidAmount > 0 ? `Предоплата ${formatUZS(s.paidAmount)} будет возвращена клиенту.` : 'Сессия не попадёт в выручку.',
          confirmText: 'Отменить сессию',
          danger: true,
          reason: { label: 'Причина', placeholder: 'Ошибочный старт', required: true },
        });
        if (!c.ok) return;
        const r = await run(() => api(`/api/sessions/${sessionId}/cancel`, { method: 'POST', body: { reason: c.reason } }), { success: 'Сессия отменена' });
        if (r) {
          onChanged();
          onClose();
        }
      },
    });
  }

  return (
    <>
      <Sheet
        title={
          <>
            <span>{s.stationName}</span>
            <span className="text-muted-foreground" style={{ fontWeight: 500 }}>#{s.id}</span>
            {menu.length > 0 && (
              <span style={{ marginLeft: 'auto' }}>
                <Menu items={menu} label="Действия с сессией" />
              </span>
            )}
          </>
        }
        onClose={onClose}
        locked={pending}
        footer={
          <div className={sheetActions}>
            {!isOwner && (can('session.start') || can('session.close')) ? (
              <Button
                tone="warning"
                icon={s.pausedAt ? 'play' : 'pause'}
                loading={pending}
                onClick={() => act(s.pausedAt ? 'resume' : 'pause', {}, s.pausedAt ? 'Сессия продолжена' : 'Сессия на паузе')}
              >
                {s.pausedAt ? 'Продолжить' : 'Пауза'}
              </Button>
            ) : null}
            {/* Завершить — обычное действие кассира (зелёная); у владельца это аварийная остановка (красная) */}
            {can('session.close') && (
              <Button tone={isOwner ? 'danger' : 'success'} icon={isOwner ? 'alert' : 'stop'} onClick={() => onFinish(s)} disabled={pending}>
                {isOwner ? 'Аварийная остановка' : 'Завершить'}
              </Button>
            )}
          </div>
        }
      >
        <div className="rounded-lg bg-surface-2 px-3 py-[18px] text-center">
          <div
            className={cn(
              'font-mono text-[clamp(32px,10vw,50px)] font-bold tracking-[-0.03em] whitespace-nowrap tabular-nums',
              // после размера: tailwind-merge иначе выкинет leading как перебитый text-*
              'leading-none',
              live.timeUp ? 'text-money-out' : live.warn && 'text-money-debt',
            )}
          >
            {live.timeUp ? '+' : ''}
            {formatClock(timer)}
          </div>
          <div className="mt-2 font-mono text-[24px] font-bold tracking-[-0.01em] text-money-debt tabular-nums max-[601px]:text-[20px]">{formatUZS(live.totalAmount)}</div>
          <div className="mt-1 text-[13px] text-muted-foreground">
            {limited
              ? live.timeUp
                ? `Лимит ${formatDuration(s.plannedMinutes ?? 0)} исчерпан`
                : `Осталось из ${formatDuration(s.plannedMinutes ?? 0)}${s.packageName ? ` · ${s.packageName}` : ''}`
              : `Наиграно ${formatDuration(live.minutes)}`}
          </div>
          {(live.paused || live.timeUp) && (
            <div className="mt-2.5 flex flex-wrap justify-center gap-1.5">
              {live.paused && s.pausedAt && <Badge tone="info" icon="pause">На паузе с {formatTime(s.pausedAt)} — время не идёт</Badge>}
              {live.timeUp && <Badge tone="danger" icon="alert">Время вышло</Badge>}
            </div>
          )}
        </div>

        {s.lateMinutes > 0 && (
          <Alert variant="info">
            <Icon name="clock" size={20} />
            <span>
              Время включили с опозданием: отсчёт с {formatTime(s.startedAt)}, на {s.lateMinutes} мин раньше нажатия «Старт».
              {s.lateReason ? ` Причина: ${s.lateReason}.` : ''}
            </span>
          </Alert>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className={tile}>
            <div className={tileLabel}>Начата</div>
            <div className={tileValue}>{formatTime(s.startedAt)}{s.openedBy ? ` · ${s.openedBy}` : ''}</div>
            {s.lateMinutes > 0 && <div className="mt-0.5 text-[12px] text-money-debt">с опозданием {s.lateMinutes} мин</div>}
          </div>
          <div className={tile}>
            <div className={tileLabel}>Тариф</div>
            <div className={tileValue}>
              {formatUZS(s.hourlyRate)}/час{s.playersCount ? ` · ${s.playersCount} чел` : ''}
            </div>
          </div>
          <button type="button" className={cn(tile, 'border border-dashed border-border-strong')} onClick={() => setAssign(true)} disabled={isOwner || (!can('session.start') && !can('session.close'))}>
            <div className={tileLabel}>Клиент</div>
            <div className={tileValue}>
              {s.customerName ? s.customerName : <span className="text-muted-foreground">не указан — назначить</span>}
              {s.customerPhone ? <div className={itemSub}>{formatPhone(s.customerPhone)}</div> : null}
            </div>
          </button>
          {withBar && (
            <div className={tile}>
              <div className={tileLabel}>Снеки</div>
              <div className={tileValue}>{formatUZS(s.barAmount)}</div>
            </div>
          )}
        </div>

        {withBar && (
        <div>
          <div className="flex items-center justify-between gap-2" style={{ marginBottom: 6 }}>
            <b>Товары</b>
            {hasModule('bar') && can('bar.sell') && (
              <Button tone="secondary" size="sm" icon="plus" onClick={() => setAddItems(true)}>
                Добавить снек
              </Button>
            )}
          </div>
          {!fresh && s.barAmount !== 0 ? (
            <Skeleton lines={2} />
          ) : s.barSales.length === 0 ? (
            <div className="text-muted-foreground" style={{ fontSize: 14 }}>
              Товары не добавлены
            </div>
          ) : (
            <div className={lineStack}>
              {s.barSales.map((sale) => (
                <div {...lineRow()} key={sale.id}>
                  <span className={lineLabel}>
                    <span>
                      {sale.items.map((i) => itemQtyLabel(i.name, i.qty, i.qtyUnit)).join(', ')}
                      <small style={{ display: 'block' }}>{formatTime(sale.createdAt)}</small>
                    </span>
                  </span>
                  <span className={lineValue}>{formatUZS(sale.total)}</span>
                  {canRemoveSale(sale.createdBy, sale.createdAt) && (
                    <IconButton
                      icon="trash"
                      label="Убрать позицию"
                      onClick={async () => {
                        const c = await confirm({ title: 'Убрать из чека?', message: `${formatUZS(sale.total)} — товар вернётся на склад.`, confirmText: 'Убрать', danger: true });
                        if (!c.ok) return;
                        const r = await run(() => api(`/api/sales/${sale.id}`, { method: 'DELETE' }), { success: 'Позиция убрана' });
                        if (r) {
                          await load();
                          onChanged();
                        }
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
        )}

        <div className={lineStack}>
          <div {...lineRow()}>
            <span className={lineLabel}>Время · {formatDuration(live.minutes)}</span>
            <span className={lineValue}>{formatUZS(live.timeAmount)}</span>
          </div>
          {withBar && s.barAmount !== 0 && (
            <div {...lineRow()}>
              <span className={lineLabel}>Снеки</span>
              <span className={lineValue}>{formatUZS(s.barAmount)}</span>
            </div>
          )}
          {s.paidAmount !== 0 && (
            <div {...lineRow()}>
              <span className={lineLabel}>Предоплата</span>
              <span className={cn(lineValue, 'text-money-in print:text-black')}>−{formatUZS(s.paidAmount)}</span>
            </div>
          )}
          {s.debtAmount > 0 && (
            <div {...lineRow()}>
              <span className={lineLabel}>В долг (при старте)</span>
              <span className={cn(lineValue, 'text-money-debt print:text-black')}>−{formatUZS(s.debtAmount)}</span>
            </div>
          )}
        </div>
        <TotalDue label="Итого к оплате" value={formatUZS(toPay)} />
        {s.note && (
          <Alert variant="info">
            <Icon name="edit" size={20} />
            <span>{s.note}</span>
          </Alert>
        )}
      </Sheet>

      {addItems && (
        <AddItemsSheet
          sessionId={s.id}
          stationName={s.stationName ?? ''}
          onClose={() => setAddItems(false)}
          onDone={() => {
            setAddItems(false);
            load();
            onChanged();
          }}
        />
      )}

      {moving && (
        <MoveSheet
          session={s}
          stations={stations}
          onClose={() => setMoving(false)}
          onMove={async (stationId) => {
            const r = await act('move', { stationId }, 'Сессия перенесена');
            if (r) setMoving(false);
          }}
          pending={pending}
        />
      )}

      {assign && (
        <AssignCustomerSheet
          initial={s.customerId ? { customerId: s.customerId, customerName: s.customerName ?? '', phone: s.customerPhone ?? '' } : { ...emptyCustomer, customerName: s.customerName ?? '' }}
          onClose={() => setAssign(false)}
          pending={pending}
          onSave={async (c) => {
            const r = await act(
              'customer',
              { customerId: c.customerId, customerName: c.customerName.trim(), phone: c.phone || undefined },
              'Клиент назначен',
            );
            if (r) setAssign(false);
          }}
        />
      )}
    </>
  );
}

function MoveSheet({
  session,
  stations,
  onClose,
  onMove,
  pending,
}: {
  session: SessionDetail;
  stations: Station[];
  onClose: () => void;
  onMove: (stationId: number) => void;
  pending: boolean;
}) {
  const free = stations.filter((st) => st.isActive && !st.activeSession && st.id !== session.stationId);
  const [target, setTarget] = useState<number | null>(null);
  const t = free.find((f) => f.id === target);
  return (
    <Sheet
      title={`Перенести с «${session.stationName}»`}
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText="Перенести" onPrimary={() => target && onMove(target)} disabled={!target} loading={pending} />}
    >
      {free.length === 0 ? (
        <EmptyState icon="grid" title="Свободных точек нет" text="Дождитесь, пока освободится точка." />
      ) : (
        <RadioGroup value={target === null ? '' : String(target)} onValueChange={(v) => setTarget(Number(v))}>
          {free.map((st) => (
            <RadioCard key={st.id} value={String(st.id)}>
              <span className="min-w-0 flex-1">{st.name}</span>
              <span className="text-muted-foreground tabular-nums">{formatUZS(st.hourlyRate)}/час</span>
            </RadioCard>
          ))}
        </RadioGroup>
      )}
      {t && t.hourlyRate !== session.hourlyRate && (
        <Alert variant="warning">
          <Icon name="alert" size={20} />
          <span>Тариф сессии сохранится: {formatUZS(session.hourlyRate)}/час (у «{t.name}» — {formatUZS(t.hourlyRate)}).</span>
        </Alert>
      )}
      <div className="text-muted-foreground" style={{ fontSize: 14 }}>
        Товары со стола переедут вместе с сессией.
      </div>
    </Sheet>
  );
}

function AssignCustomerSheet({
  initial,
  onClose,
  onSave,
  pending,
}: {
  initial: CustomerValue;
  onClose: () => void;
  onSave: (c: CustomerValue) => void;
  pending: boolean;
}) {
  const [c, setC] = useState<CustomerValue>(initial);
  return (
    <Sheet
      title="Клиент сессии"
      onClose={onClose}
      locked={pending}
      footer={<SheetActions onCancel={onClose} primaryText="Сохранить" onPrimary={() => onSave(c)} loading={pending} />}
    >
      <CustomerPicker value={c} onChange={setC} />
    </Sheet>
  );
}
