import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { type Control, useFieldArray, useWatch } from 'react-hook-form';
import { Button } from '@/components/ui/button';
import type { Step4FormData } from '@/features/reports/schema/step4.schema';
import { referenceService } from '../api/referenceApi';
import { ALL_PARTS, groupPartsByZone, PART_ZONES, zoneOfPart } from '../lib/partZones';
import { ComboboxField } from './fields/form-fields';
import { IsolatedTextField } from './fields/isolated-fields';

/**
 * 4.1 — акт осмотра: какие части повреждены и как. В заключение попадает
 * таблица после фразы «…қисмлари шкастланганлиги аниқланди:». Часть и вид
 * повреждения выбираются из справочника (узбекский текст для документа,
 * русская подсказка) или вписываются свои.
 */
export function DamagesSection({ control }: { control: Control<Step4FormData> }) {
  const damages = useFieldArray({ control, name: 'damages' });
  const terms = useQuery({
    queryKey: ['reference', 'vehicle-parts'],
    queryFn: referenceService.getVehicleParts,
    staleTime: Number.POSITIVE_INFINITY,
  });
  const parts = terms.data?.parts ?? [];
  const groups = groupPartsByZone(parts).map((group) => ({
    id: group.id,
    label: group.label,
    options: group.options.map((part) => ({ value: part.uz, hint: part.ru })),
  }));
  const damageOptions = (terms.data?.damages ?? []).map((d) => ({ value: d.uz, hint: d.ru }));
  const rows = useWatch({ control, name: 'damages' });
  const [zoneByRow, setZoneByRow] = useState<Record<string, string>>({});

  return (
    <section>
      <div className="flex flex-wrap justify-between items-center gap-2 mb-4 pb-2 border-b">
        <h3 className="text-lg font-semibold text-foreground">
          4.1 — Повреждения при осмотре / Shikastlar
        </h3>
        <Button
          type="button"
          size="sm"
          onClick={() => damages.append({ part: '', damage: '', note: '' })}
        >
          + Добавить повреждение
        </Button>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        В заключение попадёт таблица повреждённых частей. Сначала выберите зону — список станет
        короче. Названия — на узбекском, как в документе; если нужного нет в списке, впишите своё.
      </p>

      {damages.fields.length === 0 && (
        <p className="mb-4 rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          Нужно хотя бы одно повреждение: без него заключение не будет заполненным.
        </p>
      )}

      {damages.fields.map((field, index) => {
        const selected = zoneByRow[field.id] ?? zoneOfPart(parts, rows?.[index]?.part ?? '');
        const shown =
          selected === ALL_PARTS ? groups : groups.filter((group) => group.id === selected);
        return (
          <div key={field.id} className="border border-border rounded-lg p-4 mb-3 bg-muted/40">
            <fieldset className="mb-3 border-0 p-0">
              <legend className="mb-1 text-xs text-muted-foreground">Зона части</legend>
              <div className="flex flex-wrap gap-1">
                <Button
                  type="button"
                  size="sm"
                  variant={selected === ALL_PARTS ? 'secondary' : 'ghost'}
                  aria-pressed={selected === ALL_PARTS}
                  onClick={() => setZoneByRow((current) => ({ ...current, [field.id]: ALL_PARTS }))}
                >
                  Все
                </Button>
                {PART_ZONES.map((zone) => (
                  <Button
                    key={zone.id}
                    type="button"
                    size="sm"
                    variant={selected === zone.id ? 'secondary' : 'ghost'}
                    aria-pressed={selected === zone.id}
                    onClick={() => setZoneByRow((current) => ({ ...current, [field.id]: zone.id }))}
                  >
                    {zone.label}
                  </Button>
                ))}
              </div>
            </fieldset>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
              <ComboboxField
                control={control}
                name={`damages.${index}.part`}
                label="Часть автомобиля / Qism"
                options={shown.flatMap((group) => group.options)}
                groups={shown}
                placeholder="Выберите или впишите"
              />
              <ComboboxField
                control={control}
                name={`damages.${index}.damage`}
                label="Повреждение / Shikast"
                options={damageOptions}
                placeholder="Выберите или впишите"
              />
              <div className="flex items-end gap-3 md:col-span-2">
                <IsolatedTextField
                  name={`damages.${index}.note`}
                  maxLength={300}
                  label="Уточнение (необязательно)"
                  placeholder="чап томони, 20×30 см"
                  className="min-w-0 flex-1"
                />
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  className="mb-0.5"
                  onClick={() => damages.remove(index)}
                >
                  Удалить
                </Button>
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
