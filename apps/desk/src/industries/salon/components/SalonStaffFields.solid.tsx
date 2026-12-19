/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import type { StaffFieldsProps } from '../../../shared/screens';
import { Field, NumberStepper, Switch } from '../../../solid/shared/ui';

/** Карточка сотрудника: работает ли мастером и какой процент от услуг получает */
export default function SalonStaffFields(props: StaffFieldsProps) {
  return (
    <div class="rounded-md border border-border px-3 pt-1 pb-2">
      <Show when={props.role !== 'master'}>
        <Switch checked={props.isMaster} onChange={(v) => props.setIsMaster(v)} label="Работает мастером" description="Появится в списке мастеров при записи; процент считается с его услуг" />
      </Show>
      <Show when={props.role === 'master' || props.isMaster}>
        <Field label="Процент мастеру от услуг" hint="Если у услуги свой процент — берётся он" error={props.error}>
          <NumberStepper value={props.commission} onChange={(v) => props.setCommission(v)} min={0} max={100} step={5} suffix="%" label="Процент мастеру" />
        </Field>
      </Show>
    </div>
  );
}
