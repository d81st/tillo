import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../../../shared/auth';
import { errorMessage } from '../../../../shared/api';
import { Icon } from '../../../../shared/icons';
import { Field, NumberStepper, formRow, formStack, useToast } from '../../../../shared/ui';
import { intOf } from '../../../../shared/validate';
import { Card, CardTitle } from '@/components/ui/card';
import { saveBusinessPart, settingsApi, type BusinessSettings } from '../../../../core/settings';

interface Texts {
  grace: string;
  noShow: string;
  days: string;
}

function errorsOf(bk: Texts): Record<string, string> {
  const e: Record<string, string> = {};
  const grace = intOf(bk.grace);
  const noShow = intOf(bk.noShow);
  const days = intOf(bk.days);
  if (grace === null || grace < 0 || grace > 120) e.bookingGraceMin = 'От 0 до 120 минут';
  if (noShow === null || noShow < 5 || noShow > 240) e.bookingNoShowMin = 'От 5 до 240 минут';
  else if (grace !== null && noShow <= grace) e.bookingNoShowMin = '«Не пришёл» — позже, чем «опаздывает»';
  if (days === null || days < 1 || days > 365) e.bookingDaysAhead = 'От 1 до 365 дней';
  return e;
}

/** Настройки клуба, карточка «Брони»: когда бронь «опаздывает» и «не пришёл», на сколько дней вперёд бронируют */
export default function BookingsSettingsCard() {
  const { can } = useAuth();
  const toast = useToast();
  const editable = can('settings.manage');
  const [bk, setBk] = useState<Texts | null>(null);
  const [srvErr, setSrvErr] = useState<{ field?: string; message: string } | null>(null);
  const dirty = useRef(false);
  useEffect(() => {
    settingsApi.getBusiness<BusinessSettings>().then(
      (d) => setBk({ grace: String(d.bookingGraceMin), noShow: String(d.bookingNoShowMin), days: String(d.bookingDaysAhead) }),
      (e) => toast.error(errorMessage(e)),
    );
  }, [toast]);
  const local = bk ? errorsOf(bk) : {};
  const valid = Object.keys(local).length === 0;
  useEffect(() => {
    if (!bk || !dirty.current || !valid || !editable) return;
    const t = setTimeout(async () => {
      try {
        await saveBusinessPart({ bookingGraceMin: intOf(bk.grace)!, bookingNoShowMin: intOf(bk.noShow)!, bookingDaysAhead: intOf(bk.days)! });
        dirty.current = false;
        setSrvErr(null);
        toast.success('Настройки сохранены');
      } catch (e) {
        const ae = e as { field?: string; message: string };
        setSrvErr({ field: ae.field, message: errorMessage(e) });
      }
    }, 900);
    return () => clearTimeout(t);
  }, [bk, valid, editable, toast]);
  if (!bk) return null;
  const err = (f: string) => local[f] ?? (srvErr?.field === f ? srvErr.message : undefined);
  const set = (p: Partial<Texts>) => {
    dirty.current = true;
    setBk({ ...bk, ...p });
  };
  return (
    <Card asChild className={formStack}><section>
      <CardTitle>
        <Icon name="calendar" size={20} /> Брони
      </CardTitle>
      <div className={formRow}>
        <Field label="«Опаздывает» через, мин" hint="После начала брони" error={err('bookingGraceMin')}>
          <NumberStepper value={bk.grace} min={0} max={120} step={5} suffix="мин" label="«Опаздывает» через, мин" disabled={!editable} onChange={(v) => set({ grace: v })} />
        </Field>
        <Field label="«Не пришёл» через, мин" hint="Стол освобождается сам" error={err('bookingNoShowMin')}>
          <NumberStepper value={bk.noShow} min={5} max={240} step={5} suffix="мин" label="«Не пришёл» через, мин" disabled={!editable} onChange={(v) => set({ noShow: v })} />
        </Field>
      </div>
      <Field label="Бронировать вперёд, дней" error={err('bookingDaysAhead')}>
        <NumberStepper value={bk.days} min={1} max={365} suffix="дн." label="Бронировать вперёд, дней" disabled={!editable} onChange={(v) => set({ days: v })} />
      </Field>
      <div className="text-muted-foreground" style={{ fontSize: 13 }}>
        За 2 часа до брони клиента без брони сажают за этот стол только «по времени» — так, чтобы он освободился к началу брони.
      </div>
      {srvErr && !srvErr.field && <div className="text-[13px] text-money-out">{srvErr.message}</div>}
    </section></Card>
  );
}
