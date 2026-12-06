import { useQuery } from '@tanstack/react-query';
import type { Control, UseFormGetValues, UseFormSetValue } from 'react-hook-form';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@/components/ui/form';
import type { Step4FormData } from '@/features/reports/schema/step4.schema';
import { formatSum } from '@/shared/lib/formatters';
import { reportService } from '../api/reportApi';

/**
 * Название запчасти с каталогом: сначала то, что эксперты офиса уже вписывали
 * (с последней ценой, приоритет — та же модель), затем части из справочника.
 * Выбор из прошлых заключений подставляет цену, если она ещё не введена.
 */
export function SparePartNameField({
  control,
  index,
  carModel,
  getValues,
  setValue,
}: {
  control: Control<Step4FormData>;
  index: number;
  carModel: string | undefined;
  getValues: UseFormGetValues<Step4FormData>;
  setValue: UseFormSetValue<Step4FormData>;
}) {
  const catalog = useQuery({
    queryKey: ['reports', 'spare-part-suggestions', carModel ?? ''],
    queryFn: () => reportService.getSparePartSuggestions(carModel),
    staleTime: 5 * 60 * 1000,
  });
  const history = catalog.data?.history ?? [];
  const options: ComboboxOption[] = [
    ...history.map((h) => ({
      value: h.name,
      hint: `${formatSum(h.price)}${h.same_model || !h.car_model ? '' : ` (${h.car_model})`}`,
    })),
    ...(catalog.data?.dictionary ?? []).map((d) => ({ value: d.name, hint: d.hint })),
  ];

  return (
    <FormField
      control={control}
      name={`spare_parts.${index}.name`}
      render={({ field, fieldState }) => (
        <FormItem className="min-w-0">
          <FormLabel>Название / Nom</FormLabel>
          <FormControl>
            <Combobox
              value={field.value ?? ''}
              onChange={(name) => {
                field.onChange(name);
                const known = history.find((h) => h.name.toLowerCase() === name.toLowerCase());
                const priceKey = `spare_parts.${index}.price` as const;
                if (known && !getValues(priceKey)) {
                  setValue(priceKey, known.price, { shouldDirty: true, shouldValidate: true });
                }
              }}
              onBlur={field.onBlur}
              options={options}
              placeholder="Выберите или впишите"
              searchPlaceholder="Поиск по названию…"
              invalid={Boolean(fieldState.error)}
            />
          </FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}
