/** @jsxImportSource solid-js */
import { createEffect, createSignal, on, onCleanup, Show } from 'solid-js';
import { Field } from '../../../solid/shared/ui';
import { Input } from '../../../solid/components/ui/parts.solid';
import * as numberingApi from '../numbering.api';
import type { NumberInfo } from '../numbering.api';

/**
 * Поле номера документа : вводится только порядковый номер, остальное — по шаблону бизнеса и дате.
 * Сменили дату — день и месяц в номере меняются вслед за ней. Новому документу свободный номер подставляется сам (один раз).
 */
export default function NumberSeqField(props: {
  series: string;
  /** Дата документа («ГГГГ-ММ-ДД»), по которой строится номер */
  date: string;
  value: string;
  onChange: (number: string) => void;
  excludeId?: number;
  isNew: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const [info, setInfo] = createSignal<NumberInfo | null>(null);
  const validDate = () => /^\d{4}-\d{2}-\d{2}$/.test(props.date);
  createEffect(
    on([() => props.series, () => props.date, () => props.excludeId, validDate], ([series, date, ex, ok]) => {
      if (!ok) return;
      let off = false;
      numberingApi.info(series, date, ex).then(
        (r) => !off && setInfo(r),
        () => !off && setInfo(null),
      );
      onCleanup(() => (off = true));
    }),
  );

  const prefix = () => info()?.prefix ?? '';
  const suffix = () => info()?.suffix ?? '';
  const seqOf = (v: string) => (v.startsWith(prefix()) && v.endsWith(suffix()) ? v.slice(prefix().length, v.length - suffix().length) : '');
  const [seq, setSeq] = createSignal('');
  // Номер «не по формату»: есть значение, а порядковой части в нём нет
  const legacy = () => !!props.value && !!info() && !seq();
  // Номер пришёл снаружи (загрузили дело) — показать его порядковую часть
  createEffect(
    on([() => info()?.prefix, () => info()?.suffix, () => props.value === ''], () => {
      if (!info()) return;
      const s = seqOf(props.value);
      if (/^\d{1,6}$/.test(s)) setSeq(s);
    }),
  );
  // Новому делу — свободный номер, один раз
  let suggested = false;
  createEffect(
    on(info, (i) => {
      if (!props.isNew || !i || suggested || props.value) return;
      suggested = true;
      setSeq(String(i.next));
      props.onChange(`${i.prefix}${i.next}${i.suffix}`);
    }),
  );
  // Сменилась дата (части шаблона) — номер следует за ней
  createEffect(
    on([() => info()?.prefix, () => info()?.suffix], () => {
      const i = info();
      if (!i || !seq() || legacy()) return;
      const want = `${i.prefix}${seq()}${i.suffix}`;
      if (want !== props.value) props.onChange(want);
    }),
  );

  const setSeqText = (raw: string, el?: HTMLInputElement) => {
    const s = raw.replace(/\D/g, '').replace(/^0+/, '').slice(0, 4);
    if (el && el.value !== s) el.value = s;
    setSeq(s);
    props.onChange(s && info() ? `${info()!.prefix}${s}${info()!.suffix}` : '');
  };
  const isTaken = () => !!info() && seq() !== '' && info()!.taken.includes(Number(seq()));
  const chip = 'rounded-md border border-border bg-surface-2 px-2.5 py-2 text-muted-foreground tabular-nums';
  return (
    <Field label={props.label ?? 'Номер'} hint={!validDate() ? 'Сначала укажите дату' : props.isNew ? 'Свободный номер подставлен сам; день и месяц — из даты' : 'День и месяц берутся из даты'}>
      <div class="flex flex-col gap-1.5">
        <div class="flex items-center gap-1.5 font-medium">
          <span class={chip}>{validDate() ? prefix() : '…'}</span>
          <Input
            type="text"
            inputMode="numeric"
            autocomplete="off"
            maxLength={4}
            disabled={props.disabled || !validDate() || !info()}
            placeholder="№"
            class="w-20 text-center"
            value={seq()}
            onInput={(e) => setSeqText(e.currentTarget.value, e.currentTarget)}
            aria-label="Порядковый номер за день"
          />
          <span class={chip}>{validDate() ? suffix() : '…'}</span>
        </div>
        <Show when={legacy()}>
          <span class="text-[13px] text-[color:var(--warn,#d99a00)]">Сейчас номер «{props.value}» не по формату. Введите порядковый номер.</span>
        </Show>
        <Show when={isTaken() && info()}>
          <span class="text-[13px] text-[color:var(--warn,#d99a00)]">
            Номер {prefix()}
            {seq()}
            {suffix()} уже есть у другого дела.{' '}
            <button type="button" class="cursor-pointer text-primary" onClick={() => setSeqText(String(info()!.next))}>
              Взять свободный: {info()!.next}
            </button>
          </span>
        </Show>
      </div>
    </Field>
  );
}
