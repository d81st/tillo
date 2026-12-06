import { useEffect, useRef, useState } from 'react';
import { Field } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import * as numberingApi from '../numbering.api';
import type { NumberInfo } from '../numbering.api';

/**
 * Поле номера документа «как в AvtoExpert Pro»: вводится только порядковый номер, а остальное — по шаблону бизнеса и дате
 * документа: `[05-][ 2 ][/08/07]`. Сменили дату — день и месяц в номере меняются вслед за ней. Свободный номер подставляется
 * сам (один раз; можно стереть — тогда сервер поставит свободный при сохранении). Занятый номер — предупреждение со ссылкой «взять
 * свободный». Номер, не подходящий под шаблон (введён давно или руками), показывается как есть с просьбой ввести порядковый номер.
 */
export default function NumberSeqField({
  series,
  date,
  value,
  onChange,
  excludeId,
  isNew,
  disabled,
  label = 'Номер',
}: {
  series: string;
  /** Дата документа («ГГГГ-ММ-ДД»), по которой строится номер */
  date: string;
  value: string;
  onChange: (number: string) => void;
  /** Документ, который правят: его собственный номер не считается занятым */
  excludeId?: number;
  isNew: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const [info, setInfo] = useState<NumberInfo | null>(null);
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date);
  useEffect(() => {
    if (!validDate) return;
    let off = false;
    numberingApi.info(series, date, excludeId).then((r) => !off && setInfo(r), () => !off && setInfo(null));
    return () => {
      off = true;
    };
  }, [series, date, excludeId, validDate]);

  const prefix = info?.prefix ?? '';
  const suffix = info?.suffix ?? '';
  // Порядковая часть текущего номера: между частями шаблона, только цифры
  const seqOf = (v: string) => (v.startsWith(prefix) && v.endsWith(suffix) ? v.slice(prefix.length, v.length - suffix.length) : '');
  const [seq, setSeq] = useState('');
  // Номер «не по формату»: есть значение, а порядковой части в нём нет (введён давно или руками); пока мы ведём порядковый номер сами — следуем за датой
  const legacy = !!value && !!info && !seq;
  // Номер пришёл снаружи (загрузили дело) — показать его порядковую часть
  useEffect(() => {
    if (!info) return;
    const s = seqOf(value);
    if (/^\d{1,6}$/.test(s)) setSeq(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info?.prefix, info?.suffix, value === '']);

  // Новому делу — свободный номер, один раз
  const suggested = useRef(false);
  useEffect(() => {
    if (!isNew || !info || suggested.current || value) return;
    suggested.current = true;
    setSeq(String(info.next));
    onChange(`${info.prefix}${info.next}${info.suffix}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, isNew]);

  // Сменилась дата (части шаблона) — номер следует за ней
  useEffect(() => {
    if (!info || !seq || legacy) return;
    const want = `${info.prefix}${seq}${info.suffix}`;
    if (want !== value) onChange(want);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info?.prefix, info?.suffix]);

  const setSeqText = (raw: string) => {
    const s = raw.replace(/\D/g, '').replace(/^0+/, '').slice(0, 4);
    setSeq(s);
    onChange(s && info ? `${info.prefix}${s}${info.suffix}` : '');
  };
  const isTaken = !!info && seq !== '' && info.taken.includes(Number(seq));
  const chip = 'rounded-md border border-border bg-surface-2 px-2.5 py-2 text-muted-foreground tabular-nums';
  return (
    <Field label={label} hint={!validDate ? 'Сначала укажите дату' : isNew ? 'Свободный номер подставлен сам; день и месяц — из даты' : 'День и месяц берутся из даты'}>
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5 font-medium">
          <span className={chip}>{validDate ? prefix : '…'}</span>
          <Input type="text" inputMode="numeric" autoComplete="off" maxLength={4} disabled={disabled || !validDate || !info} placeholder="№" className="w-20 text-center" value={seq} onChange={(e) => setSeqText(e.target.value)} aria-label="Порядковый номер за день" />
          <span className={chip}>{validDate ? suffix : '…'}</span>
        </div>
        {legacy && <span className="text-[13px] text-[color:var(--warn,#d99a00)]">Сейчас номер «{value}» не по формату. Введите порядковый номер.</span>}
        {isTaken && info && (
          <span className="text-[13px] text-[color:var(--warn,#d99a00)]">
            Номер {prefix}
            {seq}
            {suffix} уже есть у другого дела.{' '}
            <button type="button" className="cursor-pointer text-primary" onClick={() => setSeqText(String(info.next))}>
              Взять свободный: {info.next}
            </button>
          </span>
        )}
      </div>
    </Field>
  );
}
