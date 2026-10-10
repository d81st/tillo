import { useCallback, useEffect, useState } from 'react';
import { api } from '../shared/api';
import { useAuth } from '../shared/auth';
import { liveSession } from '../shared/billing';
import { formatClock, formatDuration, formatTime, formatUZS, formatPhone } from '../shared/format';
import { setServerNow, useNow } from '../shared/hooks';
import { Icon } from '../shared/icons';
import { Badge, Button, EmptyState, IconButton, Menu, Sheet, SheetActions, Skeleton, useAction, useConfirm, type MenuItem } from '../shared/ui';
import type { SessionDetail, Station } from '../shared/types';
import AddItemsSheet from './AddItemsSheet';
import CustomerPicker, { emptyCustomer, type CustomerValue } from './CustomerPicker';

/** Экран активной сессии: крупный таймер, плитки, чек бара, «Итого к оплате», Пауза / Завершить */
export default function SessionSheet({
  sessionId,
  stations,
  onClose,
  onFinish,
  onChanged,
}: {
  sessionId: number;
  stations: Station[];
  onClose: () => void;
  onFinish: (s: SessionDetail) => void;
  onChanged: () => void;
}) {
  const { user, can, hasModule } = useAuth();
  const confirm = useConfirm();
  const { run, pending } = useAction();
  const now = useNow(1000);
  const [s, setS] = useState<SessionDetail | null>(null);
  const [gone, setGone] = useState(false);
  const [addItems, setAddItems] = useState(false);
  const [moving, setMoving] = useState(false);
  const [assign, setAssign] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api<SessionDetail>(`/api/sessions/${sessionId}`);
      setServerNow(d.serverNow);
      setS(d);
    } catch {
      setGone(true);
    }
  }, [sessionId]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);

  const act = async (path: string, body: unknown, success: string) => {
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
  const withBar = hasModule('bar') || s.barSales.length > 0;
  const limited = live.remainingSeconds !== null;
  const timer = limited ? (live.timeUp ? -live.remainingSeconds! : live.remainingSeconds!) : live.billableSeconds;
  const toPay = Math.max(0, live.totalAmount - s.paidAmount - s.debtAmount);
  const canRemoveSale = (createdBy: number, createdAt: string) =>
    can('session.void') || (can('bar.sell') && createdBy === user?.id && Date.now() - new Date(createdAt).getTime() <= 5 * 60 * 1000);

  // Владелец не ведёт сессии: на экране только аварийная остановка
  const isOwner = user?.role === 'owner';
  const menu: MenuItem[] = [];
  if (limited && can('session.start') && !isOwner) {
    menu.push({ label: 'Продлить на 30 минут', icon: 'plus', onClick: () => act('extend', { minutes: 30 }, 'Продлено на 30 минут') });
    menu.push({ label: 'Продлить на 1 час', icon: 'plus', onClick: () => act('extend', { minutes: 60 }, 'Продлено на 1 час') });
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
            <span className="muted" style={{ fontWeight: 500 }}>#{s.id}</span>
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
          <div className="sheet-actions">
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
            {can('session.close') && (
              <Button tone="danger" icon={isOwner ? 'alert' : 'stop'} onClick={() => onFinish(s)} disabled={pending}>
                {isOwner ? 'Аварийная остановка' : 'Завершить'}
              </Button>
            )}
          </div>
        }
      >
        <div className="big-timer">
          <div className={`big-timer-value ${live.timeUp ? 'up' : live.warn ? 'warn' : ''}`}>
            {live.timeUp ? '+' : ''}
            {formatClock(timer)}
          </div>
          <div className="big-timer-amount">{formatUZS(live.totalAmount)}</div>
          <div className="big-timer-cap">
            {limited
              ? live.timeUp
                ? `Лимит ${formatDuration(s.plannedMinutes ?? 0)} исчерпан`
                : `Осталось из ${formatDuration(s.plannedMinutes ?? 0)}${s.packageName ? ` · ${s.packageName}` : ''}`
              : `Наиграно ${formatDuration(live.minutes)}`}
          </div>
          {(live.paused || live.timeUp) && (
            <div className="big-timer-badges">
              {live.paused && s.pausedAt && <Badge tone="info" icon="pause">На паузе с {formatTime(s.pausedAt)} — время не идёт</Badge>}
              {live.timeUp && <Badge tone="danger" icon="alert">Время вышло</Badge>}
            </div>
          )}
        </div>

        {s.lateMinutes > 0 && (
          <div className="notice notice-info">
            <Icon name="clock" size={20} />
            <span>
              Время включили с опозданием: отсчёт с {formatTime(s.startedAt)}, на {s.lateMinutes} мин раньше нажатия «Старт».
              {s.lateReason ? ` Причина: ${s.lateReason}.` : ''}
            </span>
          </div>
        )}

        <div className="tiles">
          <div className="tile">
            <div className="tile-label">Начата</div>
            <div className="tile-value">{formatTime(s.startedAt)}{s.openedBy ? ` · ${s.openedBy}` : ''}</div>
            {s.lateMinutes > 0 && <div className="tile-late">с опозданием {s.lateMinutes} мин</div>}
          </div>
          <div className="tile">
            <div className="tile-label">Тариф</div>
            <div className="tile-value">
              {formatUZS(s.hourlyRate)}/час{s.playersCount ? ` · ${s.playersCount} чел` : ''}
            </div>
          </div>
          <button type="button" className="tile" onClick={() => setAssign(true)} disabled={isOwner || (!can('session.start') && !can('session.close'))}>
            <div className="tile-label">Клиент</div>
            <div className="tile-value">
              {s.customerName ? s.customerName : <span className="muted">не указан — назначить</span>}
              {s.customerPhone ? <div className="item-sub">{formatPhone(s.customerPhone)}</div> : null}
            </div>
          </button>
          {withBar && (
            <div className="tile">
              <div className="tile-label">Снеки</div>
              <div className="tile-value">{formatUZS(s.barAmount)}</div>
            </div>
          )}
        </div>

        {withBar && (
        <div>
          <div className="row-between" style={{ marginBottom: 6 }}>
            <b>Товары</b>
            {hasModule('bar') && can('bar.sell') && (
              <Button tone="secondary" size="sm" icon="plus" onClick={() => setAddItems(true)}>
                Добавить снек
              </Button>
            )}
          </div>
          {s.barSales.length === 0 ? (
            <div className="muted" style={{ fontSize: 14 }}>
              Товары не добавлены
            </div>
          ) : (
            <div className="lines">
              {s.barSales.map((sale) => (
                <div className="line" key={sale.id}>
                  <span className="line-label">
                    <span>
                      {sale.items.map((i) => `${i.name} × ${i.qty}`).join(', ')}
                      <small style={{ display: 'block' }}>{formatTime(sale.createdAt)}</small>
                    </span>
                  </span>
                  <span className="line-value">{formatUZS(sale.total)}</span>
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

        <div className="lines">
          <div className="line">
            <span className="line-label">Время · {formatDuration(live.minutes)}</span>
            <span className="line-value">{formatUZS(live.timeAmount)}</span>
          </div>
          {withBar && (
            <div className="line">
              <span className="line-label">Снеки</span>
              <span className="line-value">{formatUZS(s.barAmount)}</span>
            </div>
          )}
          {s.paidAmount !== 0 && (
            <div className="line">
              <span className="line-label">Предоплата</span>
              <span className="line-value money-in">−{formatUZS(s.paidAmount)}</span>
            </div>
          )}
          {s.debtAmount > 0 && (
            <div className="line">
              <span className="line-label">В долг (при старте)</span>
              <span className="line-value money-debt">−{formatUZS(s.debtAmount)}</span>
            </div>
          )}
        </div>
        <div className="total-due">
          <span className="total-due-label">Итого к оплате</span>
          <span className="total-due-value">{formatUZS(toPay)}</span>
        </div>
        {s.note && (
          <div className="notice notice-info">
            <Icon name="edit" size={20} />
            <span>{s.note}</span>
          </div>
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
        <div className="dest">
          {free.map((st) => (
            <button key={st.id} type="button" className={`radio-card ${target === st.id ? 'is-active' : ''}`} onClick={() => setTarget(st.id)}>
              <span className="radio-dot" />
              <span className="grow">{st.name}</span>
              <span className="muted num">{formatUZS(st.hourlyRate)}/час</span>
            </button>
          ))}
        </div>
      )}
      {t && t.hourlyRate !== session.hourlyRate && (
        <div className="notice notice-warning">
          <Icon name="alert" size={20} />
          <span>Тариф сессии сохранится: {formatUZS(session.hourlyRate)}/час (у «{t.name}» — {formatUZS(t.hourlyRate)}).</span>
        </div>
      )}
      <div className="muted" style={{ fontSize: 14 }}>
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
