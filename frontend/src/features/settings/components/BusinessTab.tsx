import { useEffect, useRef, useState } from 'react';
import { usePolling } from '../../../shared/hooks';
import { useAuth } from '../../../shared/auth';
import { LoyaltySettingsCard } from '../../loyalty';
import { maskPhone, phoneIsValid } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { useSummary } from '../../../shared/summary';
import { Field, MoneyInput, NumberStepper, Segmented, Skeleton, Switch, formRow, formStack, useConfirm, useToast } from '../../../shared/ui';
import type { BusinessSettings } from '../settings.types';
import { intOf } from '../../../shared/validate';
import { badgeVariants } from '@/components/ui/badge';
import { Card, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import TimePicker from '../../../shared/TimePicker';
import * as settingsApi from '../settings.api';

/** Профиль клуба: название и телефон — в шапку и печать; часы — для ночного тарифа. Автосохранение. */
interface BookingTexts {
  grace: string;
  noShow: string;
  days: string;
}

/** Проверки настроек клуба: пока есть ошибка, автосохранение ждёт, а у поля видно, что не так */
/** Чек-лист набирается по пункту на строку */
const linesOf = (t: string) => t.split('\n').map((l) => l.trim()).filter(Boolean);
const checklistError = (t: string) => {
  const items = linesOf(t);
  if (items.length > 20) return 'Не больше 20 пунктов';
  if (items.some((i) => i.length > 80)) return 'Каждый пункт — до 80 символов';
  return undefined;
};

function businessErrors(
  s: BusinessSettings,
  debt: { termText: string; reasonsText: string } | null,
  bk: BookingTexts | null,
  lateText: string | null,
  cl: { open: string; close: string } | null,
): Record<string, string> {
  const e: Record<string, string> = {};
  if (cl) {
    const o = checklistError(cl.open);
    const c = checklistError(cl.close);
    if (o) e.checklistOpen = o;
    if (c) e.checklistClose = c;
  }
  if (!s.name.trim()) e.name = 'Укажите название клуба';
  if (!phoneIsValid(s.phone)) e.phone = 'Телефон — в формате +998 XX XXX XX XX';
  // Модуль «Долги» выключен — его поля скрыты и не проверяются
  if (debt) {
    const term = intOf(debt.termText);
    if (term === null || term < 1 || term > 365) e.debtTermDays = 'Срок — целое число от 1 до 365 дней';
    if (s.creditLimitReliable < s.creditLimitNormal) e.creditLimitReliable = 'Лимит «Надёжного» не может быть меньше «Обычного»';
    const reasons = debt.reasonsText.split(',').map((r) => r.trim()).filter(Boolean);
    if (reasons.length > 12) e.debtReasons = 'Не больше 12 причин';
    else if (reasons.some((r) => r.length > 40)) e.debtReasons = 'Каждая причина — до 40 символов';
  }
  if (bk) {
    const grace = intOf(bk.grace);
    const noShow = intOf(bk.noShow);
    const days = intOf(bk.days);
    if (grace === null || grace < 0 || grace > 120) e.bookingGraceMin = 'От 0 до 120 минут';
    if (noShow === null || noShow < 5 || noShow > 240) e.bookingNoShowMin = 'От 5 до 240 минут';
    else if (grace !== null && noShow <= grace) e.bookingNoShowMin = '«Не пришёл» — позже, чем «опаздывает»';
    if (days === null || days < 1 || days > 365) e.bookingDaysAhead = 'От 1 до 365 дней';
  }
  if (lateText !== null) {
    const late = intOf(lateText);
    if (late === null || late < 0 || late > 120) e.lateStartMaxMin = 'От 0 до 120 минут';
  }
  return e;
}

export default function BusinessTab() {
  const { can } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const { refresh } = useSummary();
  const [s, setS] = useState<BusinessSettings | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const dirty = useRef(false);
  const [reasonsText, setReasonsText] = useState('');
  // Срок набирается как текст: поле можно очистить и ввести любое число (на телефоне цифры стирают по одной)
  const [termText, setTermText] = useState('');
  const [bk, setBk] = useState<BookingTexts>({ grace: '', noShow: '', days: '' });
  const editable = can('settings.manage');
  const { hasModule } = useAuth();
  const withBookings = hasModule('stations') && hasModule('bookings');
  const withStations = hasModule('stations');
  const withDebts = hasModule('debts');
  const [lateText, setLateText] = useState('');
  const withShifts = hasModule('shifts');
  const [cl, setCl] = useState({ open: '', close: '' });

  useEffect(() => {
    settingsApi.getBusiness<BusinessSettings>()
      .then((d) => {
        setS({ ...d, phone: d.phone ? maskPhone(d.phone) : '' });
        setReasonsText(d.debtReasons.join(', '));
        setTermText(String(d.debtTermDays));
        setBk({ grace: String(d.bookingGraceMin), noShow: String(d.bookingNoShowMin), days: String(d.bookingDaysAhead) });
        setLateText(String(d.lateStartMaxMin));
        setCl({ open: d.checklistOpen.join('\n'), close: d.checklistClose.join('\n') });
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : 'Ошибка'));
  }, [toast]);

  useEffect(() => {
    if (!s || !dirty.current || !editable) return;
    if (Object.keys(businessErrors(s, withDebts ? { termText, reasonsText } : null, withBookings ? bk : null, withStations ? lateText : null, withShifts ? cl : null)).length) return;
    const t = setTimeout(async () => {
      setStatus('saving');
      try {
        await settingsApi.updateBusiness({
            name: s.name.trim(),
            phone: s.phone,
            address: s.address,
            openTime: s.openTime,
            closeTime: s.closeTime,
            separateWarehouse: s.separateWarehouse,
            idleLogoutMin: s.idleLogoutMin ?? 0,
            ...(withDebts
              ? {
                  creditLimitNormal: s.creditLimitNormal,
                  creditLimitReliable: s.creditLimitReliable,
                  debtTermDays: s.debtTermDays,
                  debtReasons: s.debtReasons.map((r) => r.trim()).filter(Boolean),
                }
              : {}),
            ...(withBookings ? { bookingGraceMin: s.bookingGraceMin, bookingNoShowMin: s.bookingNoShowMin, bookingDaysAhead: s.bookingDaysAhead } : {}),
            ...(withStations ? { lateStartMaxMin: s.lateStartMaxMin } : {}),
            ...(withShifts ? { checklistOpen: linesOf(cl.open), checklistClose: linesOf(cl.close) } : {}),
          });
        dirty.current = false;
        setErr(null);
        setStatus('saved');
        toast.success('Настройки сохранены');
        refresh();
      } catch (e) {
        setStatus('error');
        const ae = e as { field?: string; message: string };
        setErr({ field: ae.field, message: ae.message });
      }
    }, 900);
    return () => clearTimeout(t);
  }, [s, editable, toast, refresh, termText, reasonsText, bk, withBookings, lateText, withStations, withDebts, cl, withShifts]);

  if (!s) return <Skeleton card lines={6} />;
  const set = (p: Partial<BusinessSettings>) => {
    dirty.current = true;
    setStatus('idle');
    setS({ ...s, ...p });
  };
  const overnight = s.closeTime <= s.openTime;
  const local = businessErrors(s, withDebts ? { termText, reasonsText } : null, withBookings ? bk : null, withStations ? lateText : null, withShifts ? cl : null);
  const fieldErr = (f: string) => local[f] ?? (err?.field === f ? err.message : undefined);

  return (
    <>
    <Card asChild className={formStack}><section>
      <CardTitle>
        <Icon name="settings" size={20} /> Клуб
        <span data-slot="badge" className={badgeVariants()} style={{ marginLeft: 'auto' }}>
          {!editable ? 'только просмотр' : Object.keys(local).length ? 'не сохранено — исправьте поля' : status === 'saving' ? 'сохранение…' : status === 'saved' ? 'сохранено' : status === 'error' ? 'ошибка' : 'автосохранение'}
        </span>
      </CardTitle>
      <Field label="Название клуба *" error={fieldErr('name')}>
        <Input type="text" value={s.name} maxLength={60} disabled={!editable} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Телефон" error={fieldErr('phone')}>
        <Input type="tel" inputMode="tel" placeholder="+998 XX XXX XX XX" value={s.phone} disabled={!editable} onChange={(e) => set({ phone: maskPhone(e.target.value) })} />
      </Field>
      <Field label="Адрес">
        <Input type="text" value={s.address} maxLength={200} disabled={!editable} onChange={(e) => set({ address: e.target.value })} />
      </Field>
      {hasModule('stations') && <><div className={formRow}>
        <Field label="Начало работы">
          <TimePicker value={s.openTime} disabled={!editable} onChange={(v) => set({ openTime: v })} />
        </Field>
        <Field label="Конец работы" hint={overnight ? 'через полночь' : undefined}>
          <TimePicker value={s.closeTime} disabled={!editable} onChange={(v) => set({ closeTime: v })} />
        </Field>
      </div>
      <div className="text-muted-foreground" style={{ fontSize: 13 }}>
        Часы работы нужны для ночных тарифов. Часовой пояс: {s.timezone ?? 'Asia/Tashkent'}.
      </div></>}
      {/* Владелец за кассой не работает: кассу ведут администратор и кассиры, владелец проверяет */}
      {hasModule('bar') && (
        <Switch
          checked={s.separateWarehouse}
          disabled={!editable}
          onChange={async (v) => {
            // Выключение переносит всё со склада на бар — спрашиваем
            if (!v && !(await confirm({ title: 'Выключить отдельный склад?', message: 'Всё, что сейчас на складе, перейдёт на бар. Дальше будет один остаток — на баре.', confirmText: 'Выключить' })).ok) return;
            set({ separateWarehouse: v });
          }}
          label="Отдельный склад"
          description="Товар хранится на складе, продают только с бара: кассир выдаёт со склада в бар. Выключено — один остаток, всё за стойкой"
        />
      )}
      <Field
        label="Автовыход сотрудников при простое"
        hint={
          (s.idleLogoutMin ?? 0)
            ? `Если ${s.idleLogoutMin} минут никто не касается экрана, сотрудник выходит из аккаунта (за минуту — предупреждение). Для общего планшета кассы. Владельца не касается.`
            : 'Выключено: сотрудник остаётся в аккаунте, пока сам не выйдет. Удобно, когда экран с таймерами просто открыт на пульте.'
        }
      >
        <Segmented
          block
          value={String(s.idleLogoutMin ?? 0)}
          onChange={(v) => editable && set({ idleLogoutMin: Number(v) })}
          options={[
            { value: '0', label: 'Выкл.', disabled: !editable },
            { value: '15', label: '15 мин', disabled: !editable },
            { value: '30', label: '30 мин', disabled: !editable },
            { value: '60', label: '1 час', disabled: !editable },
          ]}
        />
      </Field>

    </section></Card>

      {withDebts && <Card asChild className={formStack}><section>
      <CardTitle>
        <Icon name="debt" size={20} /> Долги
      </CardTitle>
      <div className={formRow}>
        <Field label="Лимит «Обычного»" hint="Сколько можно быть должным" error={fieldErr('creditLimitNormal')}>
          <MoneyInput value={s.creditLimitNormal} disabled={!editable} onChange={(v) => set({ creditLimitNormal: v ?? 0 })} />
        </Field>
        <Field label="Лимит «Надёжного»" error={fieldErr('creditLimitReliable')}>
          <MoneyInput value={s.creditLimitReliable} disabled={!editable} onChange={(v) => set({ creditLimitReliable: v ?? 0 })} />
        </Field>
      </div>
      <Field
        label="Срок возврата по умолчанию, дней"
        error={fieldErr('debtTermDays')}
        hint="Подставляется в каждый новый долг. Кассир не может поставить срок дольше — дольше решает администратор (до года)."
      >
        <NumberStepper
          value={termText}
          min={1}
          max={365}
          suffix="дн."
          label="Срок возврата, дней"
          disabled={!editable}
          onChange={(v) => {
            setTermText(v);
            const n = Number(v);
            // В настройки попадает только настоящее значение 1–365; иначе у поля ошибка и сохранение ждёт
            if (Number.isInteger(n) && n >= 1 && n <= 365) set({ debtTermDays: n });
            else setStatus('idle');
          }}
        />
      </Field>
      <Field label="Быстрые причины долга" hint="Через запятую — кнопки в окне «Записать долг»" error={fieldErr('debtReasons')}>
        <Input
          type="text"
          value={reasonsText}
          disabled={!editable}
          placeholder="Игра, Бар, Другое"
          onChange={(e) => {
            setReasonsText(e.target.value);
            set({ debtReasons: e.target.value.split(',').map((r) => r.trim()).filter(Boolean).slice(0, 12) });
          }}
        />
      </Field>
      <div className="text-muted-foreground" style={{ fontSize: 13 }}>
        У клиента может быть личный лимит — он важнее. «Под наблюдением» долг записывает только администратор, «Стоп-лист» — только с причиной.
      </div>
      </section></Card>}

      {withStations && (
        <Card asChild className={formStack}><section>
          <CardTitle>
            <Icon name="grid" size={20} /> Столы
          </CardTitle>
          <Field
            label="Старт с опозданием — не больше, мин"
            error={fieldErr('lateStartMaxMin')}
            hint={
              intOf(lateText) === 0
                ? 'Выключено: время запускается только с текущего момента'
                : 'Если кассир не включил время вовремя, он может начать отсчёт раньше — не больше этого, с причиной. Всё видно в истории и журнале.'
            }
          >
            <NumberStepper value={lateText} min={0} max={120} step={5} suffix="мин" label="Старт с опозданием — не больше, мин" disabled={!editable} onChange={(v) => { setLateText(v); const n = intOf(v); if (n !== null) set({ lateStartMaxMin: n }); }} />
          </Field>
        </section></Card>
      )}

      {withShifts && (
        <Card asChild className={formStack}><section>
          <CardTitle>
            <Icon name="shift" size={20} /> Смена
          </CardTitle>
          <div className={formRow}>
            <Field label="Чек-лист открытия" hint="По пункту на строку, до 20" error={fieldErr('checklistOpen')}>
              <Textarea
                rows={4}
                value={cl.open}
                disabled={!editable}
                placeholder={'Включить свет и кондиционер\nПроверить джойстики\nПересчитать кассу'}
                onChange={(e) => {
                  setCl({ ...cl, open: e.target.value });
                  set({});
                }}
              />
            </Field>
            <Field label="Чек-лист закрытия" hint="Кассир отмечает пункты при сдаче смены" error={fieldErr('checklistClose')}>
              <Textarea
                rows={4}
                value={cl.close}
                disabled={!editable}
                placeholder={'Выключить приставки\nУбрать зал\nЗакрыть окна'}
                onChange={(e) => {
                  setCl({ ...cl, close: e.target.value });
                  set({});
                }}
              />
            </Field>
          </div>
        </section></Card>
      )}

      {withBookings && (
        <Card asChild className={formStack}><section>
          <CardTitle>
            <Icon name="calendar" size={20} /> Брони
          </CardTitle>
          <div className={formRow}>
            <Field label="«Опаздывает» через, мин" hint="После начала брони" error={fieldErr('bookingGraceMin')}>
              <NumberStepper value={bk.grace} min={0} max={120} step={5} suffix="мин" label="«Опаздывает» через, мин" disabled={!editable} onChange={(v) => { setBk({ ...bk, grace: v }); const n = intOf(v); if (n !== null) set({ bookingGraceMin: n }); }} />
            </Field>
            <Field label="«Не пришёл» через, мин" hint="Стол освобождается сам" error={fieldErr('bookingNoShowMin')}>
              <NumberStepper value={bk.noShow} min={5} max={240} step={5} suffix="мин" label="«Не пришёл» через, мин" disabled={!editable} onChange={(v) => { setBk({ ...bk, noShow: v }); const n = intOf(v); if (n !== null) set({ bookingNoShowMin: n }); }} />
            </Field>
          </div>
          <Field label="Бронировать вперёд, дней" error={fieldErr('bookingDaysAhead')}>
            <NumberStepper value={bk.days} min={1} max={365} suffix="дн." label="Бронировать вперёд, дней" disabled={!editable} onChange={(v) => { setBk({ ...bk, days: v }); const n = intOf(v); if (n !== null) set({ bookingDaysAhead: n }); }} />
          </Field>
          <div className="text-muted-foreground" style={{ fontSize: 13 }}>
            За 2 часа до брони клиента без брони сажают за этот стол только «по времени» — так, чтобы он освободился к началу брони.
          </div>
        </section></Card>
      )}
      {(can('settings.manage') || can('reports.view')) && <LoyaltySettingsCard />}
      <FoundationCard />
    </>
  );
}

/** Три будущих подключения: баллы, оплата с телефона, фискальный чек. Кассу не меняют. */
function FoundationCard() {
  const { can } = useAuth();
  const status = usePolling(
    () => (can('settings.manage') || can('reports.view')
      ? settingsApi.foundationStatus<{ loyalty: { ready: boolean }; onlinePay: { ready: boolean }; fiscal: { ready: boolean } }>()
      : Promise.resolve(null)),
    0,
  );
  const s = status.data;
  if (!s) return null;
  const line = (ready: boolean, title: string, text: string) => (
    <div className="text-[14px]">
      <b>{title}</b>
      <span className="text-muted-foreground"> — {ready ? 'готово к работе' : text}</span>
    </div>
  );
  return (
    <Card asChild className={formStack}><section>
      <CardTitle>Дальше, ещё не подключено</CardTitle>
      {line(s.onlinePay.ready, 'Онлайн-оплата', 'Click, Payme и Uzum не принимают деньги')}
      {line(s.fiscal.ready, 'Фискальный чек', 'виртуальная касса не отправляет чек. ИКПУ можно записать в карточке товара')}
    </section></Card>
  );
}
