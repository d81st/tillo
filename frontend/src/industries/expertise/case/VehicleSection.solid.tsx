/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { CAR_MODELS } from '@expertise-valuation';
import { Input, NativeSelect } from '../../../solid/components/ui/parts.solid';
import { Field, Switch, formRow } from '../../../solid/shared/ui';
import { BODY_TYPES, CAR_COLORS, EQUIPMENT_LEVELS, MANUFACTURERS, PAINT_TYPES, TRANSMISSION_TYPES } from './constants';
import { EngineNumberField, NumField, OwnerNameField, PlateField, TechPassportField, VinField } from './fields.solid';
import type { Draft } from './caseDraft';

type TextKey = 'carColor' | 'techPassportPlace' | 'manufacturer' | 'modification' | 'equipment' | 'paintType' | 'cameraModel';

/** Автомобиль: основные данные (в списке дел) и подробности для заключения — документы, двигатель, комплектация, цвет */
export default function VehicleSection(props: { draft: Draft; ro: boolean }) {
  const b = () => props.draft.basics();
  const d = () => props.draft.details();
  const { setB, setD } = props.draft;
  const text = (key: TextKey, max = 255) => <Input type="text" value={d()[key]} maxLength={max} disabled={props.ro} onInput={(e) => setD(key, e.currentTarget.value)} />;
  return (
    <div class="flex flex-col gap-3">
      <Field label="Автомобиль *">
        <Input type="text" list="exp-models" value={b().carModel} maxLength={100} disabled={props.ro} placeholder="Chevrolet Malibu" onInput={(e) => setB('carModel', e.currentTarget.value)} />
        <datalist id="exp-models">
          <For each={CAR_MODELS}>{(m) => <option value={m} />}</For>
        </datalist>
      </Field>
      <div class={formRow}>
        <Field label="Год выпуска">
          <NumField value={b().carYear} onChange={(v) => setB('carYear', v)} max={new Date().getFullYear() + 1} disabled={props.ro} />
        </Field>
        <PlateField value={b().plate} onChange={(v) => setB('plate', v)} disabled={props.ro} />
      </div>
      <div class={formRow}>
        <VinField value={b().vin} onChange={(v) => setB('vin', v)} disabled={props.ro} carYear={b().carYear} />
        <EngineNumberField value={d().engineNumber} onChange={(v) => setD('engineNumber', v)} disabled={props.ro} />
      </div>
      <div class={formRow}>
        <Field label="Пробег по одометру, км">
          <NumField value={b().mileage} onChange={(v) => setB('mileage', v)} max={5_000_000} disabled={props.ro} group />
        </Field>
        <Field label="Одометр">
          <NativeSelect value={d().odometerStatus} disabled={props.ro} onChange={(e) => setD('odometerStatus', e.currentTarget.value as ReturnType<typeof d>['odometerStatus'])}>
            <option value="">Не указано</option>
            <option value="Исправен">Исправен</option>
            <option value="Неисправен">Неисправен (пробег по методике)</option>
          </NativeSelect>
        </Field>
      </div>
      <Show when={d().odometerStatus === 'Неисправен'}>
        <div class="rounded-md bg-surface-2 px-3 py-2 text-[13px] text-muted-foreground">
          Одометр неисправен: в заключении будет «-», а пробег по методике рассчитается сам по среднегодовому пробегу (MBS-15, приложение 9).
        </div>
      </Show>
      <OwnerNameField value={b().ownerName} onChange={(v) => setB('ownerName', v)} disabled={props.ro} />
      <div class={formRow}>
        <TechPassportField value={d().techPassport} onChange={(v) => setD('techPassport', v)} disabled={props.ro} />
        <Field label="Кем и когда выдан">{text('techPassportPlace')}</Field>
      </div>
      <Switch checked={d().passportMatch === true} onChange={(v) => setD('passportMatch', v)} disabled={props.ro} label="Данные автомобиля совпадают с техпаспортом" />
      <div class={formRow}>
        <Field label="Цвет" hint="Как пишется в заключении">
          <Input type="text" list="exp-colors" value={d().carColor} maxLength={100} disabled={props.ro} onInput={(e) => setD('carColor', e.currentTarget.value)} />
          <datalist id="exp-colors">
            <For each={CAR_COLORS}>{(c) => <option value={c.value}>{c.label}</option>}</For>
          </datalist>
        </Field>
        <Field label="Тип покраски">
          <Input type="text" list="exp-paints" value={d().paintType} maxLength={50} disabled={props.ro} onInput={(e) => setD('paintType', e.currentTarget.value)} />
          <datalist id="exp-paints">
            <For each={PAINT_TYPES}>{(c) => <option value={c.value}>{c.label}</option>}</For>
          </datalist>
        </Field>
      </div>
      <div class={formRow}>
        <Field label="Тип кузова">
          <NativeSelect value={d().bodyType} disabled={props.ro} onChange={(e) => setD('bodyType', e.currentTarget.value)}>
            <option value="">Не указан</option>
            <For each={BODY_TYPES}>{(t) => <option>{t}</option>}</For>
          </NativeSelect>
        </Field>
        <Field label="Коробка передач">
          <NativeSelect value={d().transmissionType} disabled={props.ro} onChange={(e) => setD('transmissionType', e.currentTarget.value)}>
            <option value="">Не указана</option>
            <For each={TRANSMISSION_TYPES}>{(t) => <option>{t}</option>}</For>
          </NativeSelect>
        </Field>
      </div>
      <div class={formRow}>
        <Field label="Фотоаппарат" hint="Модель, которой сняты повреждения: печатается в акте осмотра">
          {text('cameraModel')}
        </Field>
      </div>
      <div class={formRow}>
        <Field label="Производитель">
          <Input type="text" list="exp-makers" value={d().manufacturer} maxLength={100} disabled={props.ro} onInput={(e) => setD('manufacturer', e.currentTarget.value)} />
          <datalist id="exp-makers">
            <For each={MANUFACTURERS}>{(m) => <option value={m} />}</For>
          </datalist>
        </Field>
        <Field label="Комплектация">
          <Input type="text" list="exp-equip" value={d().equipment} maxLength={100} disabled={props.ro} onInput={(e) => setD('equipment', e.currentTarget.value)} />
          <datalist id="exp-equip">
            <For each={EQUIPMENT_LEVELS}>{(m) => <option value={m} />}</For>
          </datalist>
        </Field>
      </div>
      <Field label="Модификация">{text('modification', 100)}</Field>
      <div class="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Field label="Мест">
          <NumField value={d().seats} onChange={(v) => setD('seats', v)} max={60} disabled={props.ro} />
        </Field>
        <Field label="Дверей">
          <NumField value={d().doors} onChange={(v) => setD('doors', v)} max={6} disabled={props.ro} />
        </Field>
        <Field label="Цилиндров">
          <NumField value={d().engineCylinders} onChange={(v) => setD('engineCylinders', v)} max={16} disabled={props.ro} />
        </Field>
        <Field label="Объём, см³">
          <NumField value={d().engineVolume} onChange={(v) => setD('engineVolume', v)} max={10_000} disabled={props.ro} />
        </Field>
        <Field label="Мощность, л.с.">
          <NumField value={d().enginePower} onChange={(v) => setD('enginePower', v)} max={1000} disabled={props.ro} />
        </Field>
      </div>
    </div>
  );
}
