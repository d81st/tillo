import { useEffect, useState } from 'react';
import { api } from '../shared/api';
import { useDebounced } from '../shared/hooks';
import { formatPhone, formatUZS, maskPhone } from '../shared/format';
import { Icon } from '../shared/icons';
import { Field, IconButton } from '../shared/ui';
import type { Customer } from '../shared/types';

export interface CustomerValue {
  customerId?: number;
  customerName: string;
  phone: string;
  discountPct?: number;
  debt?: number;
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
  showPhone = true,
}: {
  value: CustomerValue;
  onChange: (v: CustomerValue) => void;
  label?: string;
  required?: boolean;
  error?: string;
  showPhone?: boolean;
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
    api<Customer[]>(`/api/customers?q=${encodeURIComponent(q.trim())}&limit=6`)
      .then((r) => alive && setResults(r))
      .catch(() => alive && setResults([]));
    return () => {
      alive = false;
    };
  }, [q, value.customerId]);

  if (value.customerId) {
    return (
      <Field label={label} error={error}>
        <div className="radio-card is-active">
          <Icon name="user" size={20} />
          <div className="grow">
            <div className="item-title">{value.customerName}</div>
            <div className="item-sub">
              {value.phone ? formatPhone(value.phone) : 'без телефона'}
              {value.discountPct ? ` · скидка ${value.discountPct}%` : ''}
              {value.debt ? ` · долг ${formatUZS(value.debt)}` : ''}
            </div>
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
    <div className="stack">
      <Field label={`${label}${required ? ' *' : ''}`} error={error} hint={!required ? 'Необязательно. Начните вводить имя или телефон' : undefined}>
        <div className="search">
          <Icon name="search" size={16} />
          <input
            type="text"
            value={query}
            placeholder="Имя или телефон"
            autoComplete="off"
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setOpen(true);
              onChange({ ...value, customerId: undefined, customerName: e.target.value });
            }}
          />
        </div>
      </Field>
      {open && results.length > 0 && (
        <div className="list">
          {results.map((c) => (
            <button
              key={c.id}
              type="button"
              className="item"
              onClick={() => {
                setOpen(false);
                setQuery(c.name);
                onChange({ customerId: c.id, customerName: c.name, phone: c.phone, discountPct: c.defaultDiscountPct, debt: c.debt });
              }}
            >
              <div className="avatar">{c.name.slice(0, 1).toUpperCase()}</div>
              <div className="item-main">
                <div className="item-title">{c.name}</div>
                <div className="item-sub">{c.phone ? formatPhone(c.phone) : 'без телефона'}</div>
              </div>
              {c.debt > 0 && <span className="badge badge-warning">долг {formatUZS(c.debt)}</span>}
            </button>
          ))}
        </div>
      )}
      {showPhone && value.customerName.trim().length > 0 && (
        <Field label="Телефон" hint="Новый клиент попадёт в справочник">
          <input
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
