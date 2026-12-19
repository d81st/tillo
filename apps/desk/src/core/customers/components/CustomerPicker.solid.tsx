/** @jsxImportSource solid-js */
import { createEffect, createSignal, For, on, onCleanup, Show } from 'solid-js';
import { formatPhone, formatUZS, maskPhone } from '../../../shared/format';
import { createDebounced } from '../../../solid/shared/hooks';
import { Icon } from '../../../solid/shared/icons.solid';
import { Field, IconButton, SearchBox, cardItem, cardList, itemMain, itemSub, itemTitle } from '../../../solid/shared/ui';
import { Avatar, AvatarFallback, Input } from '../../../solid/components/ui/parts.solid';
import { badgeVariants, radioCard, radioCardActive } from '@/components/ui/classes';
import { cn } from '@/lib/utils';
import { TrustBadge } from '../../debts/components/TrustBadge.solid';
import type { Customer } from '../customers.types';
import { emptyCustomer, type CustomerValue } from '../customers.value';
import * as customersApi from '../customers.api';

/**
 * Клиент (как CustomerPicker.tsx): поиск по имени/телефону в справочнике — чтобы долги и история привязывались,
 * либо новый — имя + телефон с маской.
 */
export default function CustomerPicker(props: {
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
  const label = () => props.label ?? 'Клиент';
  const [query, setQuery] = createSignal(props.value.customerName);
  const [results, setResults] = createSignal<Customer[]>([]);
  const [open, setOpen] = createSignal(false);
  const q = createDebounced(query, 250);

  createEffect(
    on([q, () => props.value.customerId], ([text, id]) => {
      if (id || text.trim().length < 2) {
        setResults([]);
        return;
      }
      let alive = true;
      customersApi
        .searchCustomers<Customer[]>(encodeURIComponent(text.trim()))
        .then((r) => alive && setResults(r))
        .catch(() => alive && setResults([]));
      onCleanup(() => (alive = false));
    }),
  );

  const pick = async (c: Customer) => {
    setOpen(false);
    setQuery(c.name);
    // Клиент другого бизнеса группы — сначала заводим его карточку здесь
    const id = c.fromGroup ? (await customersApi.adoptCustomer<{ id: number }>(c.id).catch(() => null))?.id : c.id;
    if (!id) return;
    props.onChange({ customerId: id, customerName: c.name, phone: c.phone, discountPct: c.fromGroup ? 0 : c.defaultDiscountPct, debt: c.fromGroup ? 0 : c.debt, trustStatus: c.trustStatus });
  };

  return (
    <Show
      when={!props.value.customerId}
      fallback={
        <Field label={label()} error={props.error}>
          <div class={cn(radioCard, radioCardActive)}>
            <Icon name="user" size={20} />
            <div class="min-w-0 flex-1">
              <div class={itemTitle}>{props.value.customerName}</div>
              <div class={itemSub}>
                {props.value.phone ? formatPhone(props.value.phone) : 'без телефона'}
                {props.value.discountPct ? ` · скидка ${props.value.discountPct}%` : ''}
                {props.value.debt ? ` · долг ${formatUZS(props.value.debt)}` : ''}
              </div>
              <Show when={props.value.trustStatus && props.value.trustStatus !== 'normal'}>
                <div style={{ 'margin-top': '6px' }}>
                  <TrustBadge status={props.value.trustStatus!} />
                </div>
              </Show>
            </div>
            <IconButton
              icon="close"
              label="Другой клиент"
              onClick={(e: MouseEvent) => {
                e.preventDefault();
                setQuery('');
                props.onChange({ ...emptyCustomer });
              }}
            />
          </div>
        </Field>
      }
    >
      <div class="flex flex-col gap-2.5">
        <Field label={`${label()}${props.required ? ' *' : ''}`} error={props.error} hint={!props.required ? 'Необязательно. Начните вводить имя или телефон' : undefined}>
          <SearchBox
            type="text"
            value={query()}
            placeholder="Имя или телефон"
            autocomplete="off"
            onFocus={() => setOpen(true)}
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setOpen(true);
              if (!props.existingOnly) props.onChange({ ...props.value, customerId: undefined, customerName: e.currentTarget.value });
            }}
          />
        </Field>
        <Show when={open() && results().length > 0}>
          <div class={cardList}>
            <For each={results()}>
              {(c) => (
                <button type="button" {...cardItem({ button: true })} onClick={() => void pick(c)}>
                  <Avatar>
                    <AvatarFallback>{c.name.slice(0, 1).toUpperCase()}</AvatarFallback>
                  </Avatar>
                  <div class={itemMain}>
                    <div class={itemTitle}>{c.name}</div>
                    <div class={itemSub}>
                      {c.phone ? formatPhone(c.phone) : 'без телефона'}
                      {c.fromGroup ? ` · из «${c.fromGroup}»` : ''}
                    </div>
                  </div>
                  <Show when={c.trustStatus !== 'normal'}>
                    <TrustBadge status={c.trustStatus} />
                  </Show>
                  <Show when={c.debt > 0}>
                    <span data-slot="badge" class={badgeVariants({ variant: 'warning' })}>
                      долг {formatUZS(c.debt)}
                    </span>
                  </Show>
                </button>
              )}
            </For>
          </div>
        </Show>
        <Show when={(props.showPhone ?? true) && !props.existingOnly && props.value.customerName.trim().length > 0}>
          <Field label="Телефон" hint="Новый клиент попадёт в справочник" error={props.phoneError}>
            <Input
              type="tel"
              inputMode="tel"
              placeholder="+998 XX XXX XX XX"
              value={props.value.phone}
              onInput={(e) => {
                const v = maskPhone(e.currentTarget.value);
                // Поле показывает ровно то, что принято (как управляемое поле React)
                if (v !== e.currentTarget.value) e.currentTarget.value = v;
                props.onChange({ ...props.value, phone: v });
              }}
            />
          </Field>
        </Show>
      </div>
    </Show>
  );
}
