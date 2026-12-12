/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { intOf } from '../../../../shared/validate';
import { useAuth } from '../../../../solid/shared/auth';
import { createAutosaveForm } from '../../../../solid/shared/autosave';
import { Icon } from '../../../../solid/shared/icons.solid';
import { Card, CardTitle } from '../../../../solid/components/ui/parts.solid';
import { Field, NumberStepper, formRow, formStack, useToast } from '../../../../solid/shared/ui';
import { saveBusinessPart } from '../../../../core/settings/settings.part';
import * as settingsApi from '../../../../core/settings/settings.api';
import type { BusinessSettings } from '../../../../core/settings/settings.types';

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

/**
 * Настройки клуба, карточка «Брони» (как BookingsSettingsCard.tsx): когда бронь «опаздывает» и «не пришёл», на сколько дней
 * вперёд бронируют. Автосохранение; живые данные (тема settings) — изменённое в другом окне появляется само.
 */
export default function BookingsSettingsCard() {
  const { can } = useAuth();
  const toast = useToast();
  const editable = () => can('settings.manage');
  const a = createAutosaveForm<BusinessSettings, Texts>({
    fetch: () => settingsApi.getBusiness<BusinessSettings>(),
    topics: ['settings'],
    toForm: (d) => ({ grace: String(d.bookingGraceMin), noShow: String(d.bookingNoShowMin), days: String(d.bookingDaysAhead) }),
    ready: (f) => editable() && Object.keys(errorsOf(f)).length === 0,
    save: async (f) => {
      await saveBusinessPart({ bookingGraceMin: intOf(f.grace)!, bookingNoShowMin: intOf(f.noShow)!, bookingDaysAhead: intOf(f.days)! });
      toast.success('Настройки сохранены');
    },
  });
  const err = (field: string) => (a.form() ? errorsOf(a.form()!)[field] : undefined) ?? (a.error()?.field === field ? a.error()!.message : undefined);
  return (
    <Show when={a.form()}>
      {(bk) => (
        <Card as="section" class={formStack}>
          <CardTitle>
            <Icon name="calendar" size={20} /> Брони
          </CardTitle>
          <div class={formRow}>
            <Field label="«Опаздывает» через, мин" hint="После начала брони" error={err('bookingGraceMin')}>
              <NumberStepper value={bk().grace} min={0} max={120} step={5} suffix="мин" label="«Опаздывает» через, мин" disabled={!editable()} onChange={(v) => a.set({ grace: v })} />
            </Field>
            <Field label="«Не пришёл» через, мин" hint="Стол освобождается сам" error={err('bookingNoShowMin')}>
              <NumberStepper value={bk().noShow} min={5} max={240} step={5} suffix="мин" label="«Не пришёл» через, мин" disabled={!editable()} onChange={(v) => a.set({ noShow: v })} />
            </Field>
          </div>
          <Field label="Бронировать вперёд, дней" error={err('bookingDaysAhead')}>
            <NumberStepper value={bk().days} min={1} max={365} suffix="дн." label="Бронировать вперёд, дней" disabled={!editable()} onChange={(v) => a.set({ days: v })} />
          </Field>
          <div class="text-muted-foreground" style={{ 'font-size': '13px' }}>
            За 2 часа до брони клиента без брони сажают за этот стол только «по времени» — так, чтобы он освободился к началу брони.
          </div>
          <Show when={a.error() && !a.error()!.field}>
            <div class="text-[13px] text-money-out">{a.error()!.message}</div>
          </Show>
        </Card>
      )}
    </Show>
  );
}
