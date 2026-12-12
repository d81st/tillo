import { useAuth } from '../../../shared/auth';
import { addDays, formatUZS, todayISO } from '../../../shared/format';
import { Chips, Field, MoneyInput, Segmented, fieldMsg, formRow } from '../../../shared/ui';
import { CustomerPicker } from '../../customers';
import { debtPart, type PayMode, type PaymentChoice } from '../payments.choice';
import { Alert } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { useOnlineConfig } from '../payments.online';
import OnlinePayBox from './OnlinePayBox';

export { buildFixedSettlement, buildSettlement, choiceError, debtPart, initialChoice, type PayMode, type PaymentChoice } from '../payments.choice';

export default function PaymentPicker({
  total,
  value,
  onChange,
  canDebt,
  allowMixed = true,
  overrideError,
  debtError,
}: {
  total: number;
  value: PaymentChoice;
  onChange: (v: PaymentChoice) => void;
  canDebt: boolean;
  allowMixed?: boolean;
  /** Ошибка сервера про лимит/стоп-лист для администратора — показать поле причины */
  overrideError?: string;
  /** Отказ в долге (лимит, стоп-лист) — показать рядом с должником */
  debtError?: string;
}) {
  const debt = debtPart(value, total);
  // Модуль «Долги» выключен — «В долг» не предлагаем вовсе (а не серой кнопкой)
  const withDebts = useAuth().hasModule('debts');
  const online = useOnlineConfig();
  const modes: Array<{ value: PayMode; label: string; disabled?: boolean }> = [
    { value: 'cash', label: 'Наличные' },
    { value: 'card', label: 'Карта' },
    ...(online.on || value.mode === 'online' ? [{ value: 'online' as PayMode, label: 'QR' }] : []),
    ...(withDebts ? [{ value: 'debt' as PayMode, label: 'В долг', disabled: !canDebt }] : []),
  ];
  if (allowMixed) modes.push({ value: 'mixed', label: 'Смешанно' });

  return (
    <div className="flex flex-col gap-2.5">
      <Field label="Способ оплаты *">
        <Segmented block options={modes} value={value.mode} onChange={(mode) => onChange({ ...value, mode })} />
      </Field>
      {value.mode === 'online' && total > 0 && <OnlinePayBox total={total} value={value.online} onChange={(o) => onChange({ ...value, online: o })} />}
      {value.mode === 'cash' && total > 0 && (
        <>
          <Field label="Дали наличными" hint="Пусто — в кассу пишется сумма чека">
            <MoneyInput value={value.tendered} onChange={(tendered) => onChange({ ...value, tendered })} />
          </Field>
          {value.tendered != null && value.tendered >= total && (
            <div className="text-[15px]">
              {value.tendered === total ? (
                <span className="text-muted-foreground">Без сдачи</span>
              ) : (
                <>
                  Сдача <b className="text-money-in tabular-nums print:text-black">{formatUZS(value.tendered - total)}</b>
                </>
              )}
            </div>
          )}
        </>
      )}
      {value.mode === 'mixed' && (
        <div className={formRow}>
          <Field label="Наличные">
            <MoneyInput value={value.cash} onChange={(cash) => onChange({ ...value, cash })} />
          </Field>
          <Field label="Карта">
            <MoneyInput value={value.card} onChange={(card) => onChange({ ...value, card })} />
          </Field>
        </div>
      )}
      {value.mode === 'mixed' && (
        <div className="text-muted-foreground" style={{ fontSize: 14 }}>
          {debt > 0 && !withDebts ? (
            <>
              Не хватает <b className="text-money-out print:text-black">{formatUZS(debt)}</b> — добавьте наличные или карту
            </>
          ) : debt > 0 ? (
            <>
              Остаток <b className="text-money-debt print:text-black">{formatUZS(debt)}</b> уйдёт в долг
            </>
          ) : (
            'Сумма закрыта полностью'
          )}
        </div>
      )}
      {debt > 0 && (
        <>
          <CustomerPicker value={value.customer} onChange={(customer) => onChange({ ...value, customer })} label="Должник" required />
          <Field label="Срок возврата">
            <Chips
              options={[
                { value: '', label: 'Срок клуба' },
                { value: todayISO(), label: 'Сегодня' },
                { value: addDays(todayISO(), 7), label: '+7 дней' },
                { value: addDays(todayISO(), 30), label: '+30 дней' },
              ]}
              value={value.dueDate}
              onChange={(dueDate) => onChange({ ...value, dueDate })}
            />
          </Field>
          {(value.customer.trustStatus === 'stop' || value.customer.trustStatus === 'watch') && (
            <Alert variant={value.customer.trustStatus === 'stop' ? 'danger' : 'warning'}>
              <span>
                {value.customer.trustStatus === 'stop'
                  ? 'Клиент в стоп-листе: в долг — только администратор и с причиной.'
                  : 'Клиент под наблюдением: долг записывает только администратор.'}
              </span>
            </Alert>
          )}
          {debtError && <div className={fieldMsg}>{debtError}</div>}
          {(overrideError || value.overrideReason) && (
            <Field label="Причина, чтобы всё равно записать долг *" error={overrideError}>
              <Input type="text" value={value.overrideReason} maxLength={200} placeholder="Вернёт в пятницу, ручается брат…" onChange={(e) => onChange({ ...value, overrideReason: e.target.value })} />
            </Field>
          )}
        </>
      )}
    </div>
  );
}
