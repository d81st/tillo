import { useEffect, useState } from 'react';
import { useDebounced } from '../../../shared/hooks';
import { formatPhone, formatUZS, maskPhone } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Field, IconButton, SearchBox, cardItem, cardList, itemMain, itemSub, itemTitle } from '../../../shared/ui';
import { radioCardClass } from '@/components/ui/radio-group';
import type { Customer } from '../customers.types';
import type { TrustStatus } from '../../../shared/types';
import { TrustBadge } from '../../debts';
import { badgeVariants } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import * as customersApi from '../customers.api';

export interface CustomerValue {
  customerId?: number;
  customerName: string;
  phone: string;
  discountPct?: number;
  debt?: number;
  trustStatus?: TrustStatus;
}

export const emptyCustomer: CustomerValue = { customerName: '', phone: '' };

/**
 * Клиент: поиск по имени/телефону в справочнике (чтобы долги и история привязывались),
 * либо новый — имя + телефон с маской.
 */
export default function CustomerPicker({
  value,
  onChange,
  label = 'Клиент',
  required,
  error,
  phoneError,
  showPhone = true,
  existingOnly = false,
}: {
  value: CustomerValue;
  onChange: (v: CustomerValue) => void;
  label?: string;
  required?: boolean;
  error?: string;
  /** Ошибка в телефоне нового клиента */
  phoneError?: string;
  showPhone?: boolean;
  /** Только клиент из справочника (например, поручитель) — нового по имени не создаём */
  existingOnly?: boolean;
}) {
  const [query, setQuery] = useState(value.customerName);
  const [results, setResults] = useState<Customer[]>([]);
  const [open, setOpen] = useState(false);
  const q = useDebounced(query, 250);

  useEffect(() => {
    if (value.customerId || q.trim().length < 2) {
      setResults([]);
      return;
    }
    let alive = true;
    customersApi.searchCustomers<Customer[]>(encodeURIComponent(q.trim()))
      .then((r) => alive && setResults(r))
      .catch(() => alive && setResults([]));
    return () => {
      alive = false;
    };
  }, [q, value.customerId]);

  if (value.customerId) {
    return (
      <Field label={label} error={error}>
        <div className={radioCardClass(true)}>
          <Icon name="user" size={20} />
          <div className="min-w-0 flex-1">
            <div className={itemTitle}>{value.customerName}</div>
            <div className={itemSub}>
              {value.phone ? formatPhone(value.phone) : 'без телефона'}
              {value.discountPct ? ` · скидка ${value.discountPct}%` : ''}
              {value.debt ? ` · долг ${formatUZS(value.debt)}` : ''}
            </div>
            {value.trustStatus && value.trustStatus !== 'normal' && (
              <div style={{ marginTop: 6 }}>
                <TrustBadge status={value.trustStatus} />
              </div>
            )}
          </div>
          <IconButton
            icon="close"
            label="Другой клиент"
            onClick={(e) => {
              e.preventDefault();
              setQuery('');
              onChange({ ...emptyCustomer });
            }}
          />
        </div>
      </Field>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      <Field label={`${label}${required ? ' *' : ''}`} error={error} hint={!required ? 'Необязательно. Начните вводить имя или телефон' : undefined}>
        <SearchBox
            type="text"
            value={query}
            placeholder="Имя или телефон"
            autoComplete="off"
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              if (!existingOnly) onChange({ ...value, customerId: undefined, customerName: e.target.value });
            }}/>
      </Field>
      {open && results.length > 0 && (
        <div className={cardList}>
          {results.map((c) => (
            <button
              key={c.id}
              type="button"
              {...cardItem({ button: true })}
              onClick={async () => {
                setOpen(false);
                setQuery(c.name);
                // Клиент другого бизнеса группы — сначала заводим его карточку здесь
                const id = c.fromGroup ? (await customersApi.adoptCustomer<{ id: number }>(c.id).catch(() => null))?.id : c.id;
                if (!id) return;
                onChange({ customerId: id, customerName: c.name, phone: c.phone, discountPct: c.fromGroup ? 0 : c.defaultDiscountPct, debt: c.fromGroup ? 0 : c.debt, trustStatus: c.trustStatus });
              }}
            >
              <Avatar><AvatarFallback>{c.name.slice(0, 1).toUpperCase()}</AvatarFallback></Avatar>
              <div className={itemMain}>
                <div className={itemTitle}>{c.name}</div>
                <div className={itemSub}>
                  {c.phone ? formatPhone(c.phone) : 'без телефона'}
                  {c.fromGroup ? ` · из «${c.fromGroup}»` : ''}
                </div>
              </div>
              {c.trustStatus !== 'normal' && <TrustBadge status={c.trustStatus} />}
              {c.debt > 0 && <span data-slot="badge" className={badgeVariants({ variant: 'warning' })}>долг {formatUZS(c.debt)}</span>}
            </button>
          ))}
        </div>
      )}
      {showPhone && !existingOnly && value.customerName.trim().length > 0 && (
        <Field label="Телефон" hint="Новый клиент попадёт в справочник" error={phoneError}>
          <Input
            type="tel"
            inputMode="tel"
            placeholder="+998 XX XXX XX XX"
            value={value.phone}
            onChange={(e) => onChange({ ...value, phone: maskPhone(e.target.value) })}
          />
        </Field>
      )}
    </div>
  );
}
