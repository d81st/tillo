import { CAR_MODELS } from '@expertise-valuation';
import { Field, Switch, formRow } from '../../../shared/ui';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { BODY_TYPES, CAR_COLORS, EQUIPMENT_LEVELS, MANUFACTURERS, PAINT_TYPES, TRANSMISSION_TYPES } from './constants';
import { NumField } from './fields';
import { EngineNumberField, OwnerNameField, PlateField, TechPassportField, VinField } from './idFields';
import type { Draft } from './useCaseDraft';

/** Автомобиль: основные данные (в списке дел) и подробности для заключения — документы, двигатель, комплектация, цвет */
export default function VehicleSection({ draft, ro }: { draft: Draft; ro: boolean }) {
  const { basics: b, details: d, setB, setD } = draft;
  const text = (key: 'carColor' | 'techPassportPlace' | 'manufacturer' | 'modification' | 'equipment' | 'paintType' | 'cameraModel', max = 255) => (
    <Input type="text" value={d[key]} maxLength={max} disabled={ro} onChange={(e) => setD(key, e.target.value)} />
  );
  return (
    <div className="flex flex-col gap-3">
      <Field label="Автомобиль *">
        <Input type="text" list="exp-models" value={b.carModel} maxLength={100} disabled={ro} placeholder="Chevrolet Malibu" onChange={(e) => setB('carModel', e.target.value)} />
        <datalist id="exp-models">
          {CAR_MODELS.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
      </Field>
      <div className={formRow}>
        <Field label="Год выпуска">
          <NumField value={b.carYear} onChange={(v) => setB('carYear', v)} max={new Date().getFullYear() + 1} disabled={ro} />
        </Field>
        <PlateField value={b.plate} onChange={(v) => setB('plate', v)} disabled={ro} />
      </div>
      <div className={formRow}>
        <VinField value={b.vin} onChange={(v) => setB('vin', v)} disabled={ro} carYear={b.carYear} />
        <EngineNumberField value={d.engineNumber} onChange={(v) => setD('engineNumber', v)} disabled={ro} />
      </div>
      <div className={formRow}>
        <Field label="Пробег по одометру, км">
          <NumField value={b.mileage} onChange={(v) => setB('mileage', v)} max={5_000_000} disabled={ro} group />
        </Field>
        <Field label="Одометр">
          <NativeSelect value={d.odometerStatus} disabled={ro} onChange={(e) => setD('odometerStatus', e.target.value as typeof d.odometerStatus)}>
            <option value="">Не указано</option>
            <option value="Исправен">Исправен</option>
            <option value="Неисправен">Неисправен (пробег по методике)</option>
          </NativeSelect>
        </Field>
      </div>
      {d.odometerStatus === 'Неисправен' && (
        <div className="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-muted-foreground">
          Одометр неисправен: в заключении будет «-», а пробег по методике рассчитается сам по среднегодовому пробегу (MBS-15, приложение 9).
        </div>
      )}
      <OwnerNameField value={b.ownerName} onChange={(v) => setB('ownerName', v)} disabled={ro} />
      <div className={formRow}>
        <TechPassportField value={d.techPassport} onChange={(v) => setD('techPassport', v)} disabled={ro} />
        <Field label="Кем и когда выдан">{text('techPassportPlace')}</Field>
      </div>
      <Switch checked={d.passportMatch === true} onChange={(v) => setD('passportMatch', v)} disabled={ro} label="Данные автомобиля совпадают с техпаспортом" />
      <div className={formRow}>
        <Field label="Цвет" hint="Как пишется в заключении">
          <Input type="text" list="exp-colors" value={d.carColor} maxLength={100} disabled={ro} onChange={(e) => setD('carColor', e.target.value)} />
          <datalist id="exp-colors">
            {CAR_COLORS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </datalist>
        </Field>
        <Field label="Тип покраски">
          <Input type="text" list="exp-paints" value={d.paintType} maxLength={50} disabled={ro} onChange={(e) => setD('paintType', e.target.value)} />
          <datalist id="exp-paints">
            {PAINT_TYPES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </datalist>
        </Field>
      </div>
      <div className={formRow}>
        <Field label="Тип кузова">
          <NativeSelect value={d.bodyType} disabled={ro} onChange={(e) => setD('bodyType', e.target.value)}>
            <option value="">Не указан</option>
            {BODY_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Коробка передач">
          <NativeSelect value={d.transmissionType} disabled={ro} onChange={(e) => setD('transmissionType', e.target.value)}>
            <option value="">Не указана</option>
            {TRANSMISSION_TYPES.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </NativeSelect>
        </Field>
      </div>
      <div className={formRow}>
        <Field label="Фотоаппарат" hint="Модель, которой сняты повреждения: печатается в акте осмотра">{text('cameraModel')}</Field>
      </div>
      <div className={formRow}>
        <Field label="Производитель">
          <Input type="text" list="exp-makers" value={d.manufacturer} maxLength={100} disabled={ro} onChange={(e) => setD('manufacturer', e.target.value)} />
          <datalist id="exp-makers">
            {MANUFACTURERS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
        <Field label="Комплектация">
          <Input type="text" list="exp-equip" value={d.equipment} maxLength={100} disabled={ro} onChange={(e) => setD('equipment', e.target.value)} />
          <datalist id="exp-equip">
            {EQUIPMENT_LEVELS.map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>
        </Field>
      </div>
      <Field label="Модификация">{text('modification', 100)}</Field>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Field label="Мест">
          <NumField value={d.seats} onChange={(v) => setD('seats', v)} max={60} disabled={ro} />
        </Field>
        <Field label="Дверей">
          <NumField value={d.doors} onChange={(v) => setD('doors', v)} max={6} disabled={ro} />
        </Field>
        <Field label="Цилиндров">
          <NumField value={d.engineCylinders} onChange={(v) => setD('engineCylinders', v)} max={16} disabled={ro} />
        </Field>
        <Field label="Объём, см³">
          <NumField value={d.engineVolume} onChange={(v) => setD('engineVolume', v)} max={10_000} disabled={ro} />
        </Field>
        <Field label="Мощность, л.с.">
          <NumField value={d.enginePower} onChange={(v) => setD('enginePower', v)} max={1000} disabled={ro} />
        </Field>
      </div>
    </div>
  );
}
