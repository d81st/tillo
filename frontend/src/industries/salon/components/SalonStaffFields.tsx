import type { StaffFieldsProps } from '../../../shared/screens';
import { Field, NumberStepper, Switch } from '../../../shared/ui';

/** Карточка сотрудника: работает ли мастером и какой процент от услуг получает */
export default function SalonStaffFields({ role, isMaster, setIsMaster, commission, setCommission, error }: StaffFieldsProps) {
  return (
    <div className="rounded-md border border-border px-3 pt-1 pb-2">
      {role !== 'master' && (
        <Switch checked={isMaster} onChange={setIsMaster} label="Работает мастером" description="Появится в списке мастеров при записи; процент считается с его услуг" />
      )}
      {(role === 'master' || isMaster) && (
        <Field label="Процент мастеру от услуг" hint="Если у услуги свой процент — берётся он" error={error}>
          <NumberStepper value={commission} onChange={setCommission} min={0} max={100} step={5} suffix="%" label="Процент мастеру" />
        </Field>
      )}
    </div>
  );
}
