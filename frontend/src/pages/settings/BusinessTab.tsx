import { useEffect, useRef, useState } from 'react';
import { api } from '../../shared/api';
import { useAuth } from '../../shared/auth';
import { maskPhone, phoneIsValid } from '../../shared/format';
import { Icon } from '../../shared/icons';
import { useSummary } from '../../shared/summary';
import { Button, Field, Skeleton, Switch, useAction, useToast } from '../../shared/ui';
import type { BusinessSettings } from '../../shared/types';

/** Профиль клуба: название и телефон — в шапку и печать; часы — для ночного тарифа и напоминания о смене. Автосохранение. */
export default function BusinessTab() {
  const { can } = useAuth();
  const toast = useToast();
  const { refresh } = useSummary();
  const { run, pending } = useAction();
  const [s, setS] = useState<BusinessSettings | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const dirty = useRef(false);
  const editable = can('settings.manage');

  useEffect(() => {
    api<BusinessSettings>('/api/settings/business')
      .then((d) => setS({ ...d, phone: d.phone ? maskPhone(d.phone) : '' }))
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
            telegramChatId: s.telegramChatId,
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
      <div className="form-row">
        <Field label="Начало работы">
          <input type="time" value={s.openTime} disabled={!editable} onChange={(e) => set({ openTime: e.target.value })} />
        </Field>
        <Field label="Конец работы" hint={overnight ? 'через полночь' : undefined}>
          <input type="time" value={s.closeTime} disabled={!editable} onChange={(e) => set({ closeTime: e.target.value })} />
        </Field>
      </div>
      <div className="muted" style={{ fontSize: 13 }}>
        Часы работы нужны для напоминания «клуб закрылся, а смена не сдана» и ночных тарифов. Часовой пояс: {s.timezone ?? 'Asia/Tashkent'}.
      </div>
      <Switch checked={s.allowNegativeStock} disabled={!editable} onChange={(v) => set({ allowNegativeStock: v })} label="Разрешить отрицательный остаток" description="Продавать товар, даже если на складе 0" />
      <Field label="Telegram chat id для уведомлений" hint={s.telegramBotConfigured ? '«Время вышло», «смена не сдана», «товар закончился»' : 'Сначала задайте TELEGRAM_BOT_TOKEN на сервере'}>
        <input type="text" value={s.telegramChatId} disabled={!editable} placeholder="-1001234567890" onChange={(e) => set({ telegramChatId: e.target.value.trim() })} />
      </Field>
      {editable && s.telegramBotConfigured && s.telegramChatId && (
        <Button tone="secondary" icon="send" loading={pending} onClick={() => run(() => api('/api/settings/telegram/test', { method: 'POST' }), { success: 'Тестовое сообщение отправлено' })}>
          Проверить уведомление
        </Button>
      )}
    </div>
  );
}
