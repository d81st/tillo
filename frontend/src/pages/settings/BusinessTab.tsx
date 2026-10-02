import { useEffect, useRef, useState } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { maskPhone, phoneIsValid } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { useSummary } from '../../shared/summary';
import { Field, MoneyInput, Skeleton, Switch, useToast } from '../../shared/ui';
import type { BusinessSettings } from '../../shared/types';

/** Профиль клуба: название и телефон — в шапку и печать; часы — для ночного тарифа. Автосохранение. */
export default function BusinessTab() {
  const { can } = useAuth();
  const toast = useToast();
  const { refresh } = useSummary();
  const [s, setS] = useState<BusinessSettings | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const dirty = useRef(false);
  const [reasonsText, setReasonsText] = useState('');
  // Срок набирается как текст: поле можно очистить и ввести любое число (на телефоне цифры стирают по одной)
  const [termText, setTermText] = useState('');
  const editable = can('settings.manage');
  const { hasModule } = useAuth();

  useEffect(() => {
    api<BusinessSettings>('/api/settings/business')
      .then((d) => {
        setS({ ...d, phone: d.phone ? maskPhone(d.phone) : '' });
        setReasonsText(d.debtReasons.join(', '));
        setTermText(String(d.debtTermDays));
      })
      .catch((e) => toast.error(e instanceof Error ? e.message : 'Ошибка'));
  }, [toast]);

  useEffect(() => {
    if (!s || !dirty.current || !editable) return;
    if (!s.name.trim() || !phoneIsValid(s.phone)) return;
    const t = setTimeout(async () => {
      setStatus('saving');
      try {
        await api('/api/settings/business', {
          method: 'PUT',
          body: {
            name: s.name.trim(),
            phone: s.phone,
            address: s.address,
            openTime: s.openTime,
            closeTime: s.closeTime,
            allowNegativeStock: s.allowNegativeStock,
            creditLimitNormal: s.creditLimitNormal,
            creditLimitReliable: s.creditLimitReliable,
            debtTermDays: s.debtTermDays,
            debtReasons: s.debtReasons.map((r) => r.trim()).filter(Boolean),
          },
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
  }, [s, editable, toast, refresh]);

  if (!s) return <Skeleton card lines={6} />;
  const set = (p: Partial<BusinessSettings>) => {
    dirty.current = true;
    setStatus('idle');
    setS({ ...s, ...p });
  };
  const overnight = s.closeTime <= s.openTime;
  const fieldErr = (f: string) => (err?.field === f ? err.message : undefined);

  return (
    <div className="card form">
      <div className="card-title">
        <Icon name="settings" size={20} /> Бизнес
        <span className="badge" style={{ marginLeft: 'auto' }}>
          {status === 'saving' ? 'сохранение…' : status === 'saved' ? 'сохранено' : status === 'error' ? 'ошибка' : editable ? 'автосохранение' : 'только просмотр'}
        </span>
      </div>
      <Field label="Название клуба *" error={!s.name.trim() ? 'Укажите название' : fieldErr('name')}>
        <input type="text" value={s.name} maxLength={60} disabled={!editable} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <Field label="Телефон" error={!phoneIsValid(s.phone) ? 'Формат: +998 XX XXX XX XX' : fieldErr('phone')}>
        <input type="tel" inputMode="tel" placeholder="+998 XX XXX XX XX" value={s.phone} disabled={!editable} onChange={(e) => set({ phone: maskPhone(e.target.value) })} />
      </Field>
      <Field label="Адрес">
        <input type="text" value={s.address} maxLength={200} disabled={!editable} onChange={(e) => set({ address: e.target.value })} />
      </Field>
      {hasModule('stations') && <><div className="form-row">
        <Field label="Начало работы">
          <input type="time" value={s.openTime} disabled={!editable} onChange={(e) => set({ openTime: e.target.value })} />
        </Field>
        <Field label="Конец работы" hint={overnight ? 'через полночь' : undefined}>
          <input type="time" value={s.closeTime} disabled={!editable} onChange={(e) => set({ closeTime: e.target.value })} />
        </Field>
      </div>
      <div className="muted" style={{ fontSize: 13 }}>
        Часы работы нужны для ночных тарифов. Часовой пояс: {s.timezone ?? 'Asia/Tashkent'}.
      </div></>}
      {hasModule('bar') && <Switch checked={s.allowNegativeStock} disabled={!editable} onChange={(v) => set({ allowNegativeStock: v })} label="Разрешить отрицательный остаток" description="Продавать товар, даже если на складе 0" />}

      <div className="card-title" style={{ marginTop: 8 }}>
        <Icon name="debt" size={20} /> Долги
      </div>
      <div className="form-row">
        <Field label="Лимит «Обычного»" hint="Сколько можно быть должным" error={fieldErr('creditLimitNormal')}>
          <MoneyInput value={s.creditLimitNormal} disabled={!editable} onChange={(v) => set({ creditLimitNormal: v ?? 0 })} />
        </Field>
        <Field label="Лимит «Надёжного»" error={fieldErr('creditLimitReliable')}>
          <MoneyInput value={s.creditLimitReliable} disabled={!editable} onChange={(v) => set({ creditLimitReliable: v ?? 0 })} />
        </Field>
      </div>
      <Field label="Срок возврата по умолчанию, дней" error={fieldErr('debtTermDays')}>
        <input
          type="number"
          inputMode="numeric"
          min={1}
          max={365}
          value={termText}
          disabled={!editable}
          onChange={(e) => {
            setTermText(e.target.value);
            const n = Number(e.target.value);
            // Сохраняем только настоящее значение 1–365; пока поле пустое — ждём ввода
            if (Number.isInteger(n) && n >= 1 && n <= 365) set({ debtTermDays: n });
          }}
          onBlur={() => setTermText(String(s.debtTermDays))}
        />
      </Field>
      <Field label="Быстрые причины долга" hint="Через запятую — кнопки в окне «Записать долг»" error={fieldErr('debtReasons')}>
        <input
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
      <div className="muted" style={{ fontSize: 13 }}>
        У клиента может быть личный лимит — он важнее. «Под наблюдением» долг записывает только администратор, «Стоп-лист» — только с причиной.
      </div>
    </div>
  );
}
