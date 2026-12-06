import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useForm, type Control } from 'react-hook-form';
import { Form } from '@/components/ui/form';
import type { Step4FormData } from '@/features/reports/schema/step4.schema';

vi.mock('@/features/reports/api/referenceApi', () => ({
  referenceService: {
    getVehicleParts: () =>
      Promise.resolve({
        parts: [
          { uz: 'Капот', ru: 'Капот', zone: 'front' },
          { uz: 'Чап олд эшик', ru: 'Дверь передняя левая', zone: 'side' },
        ],
        damages: [{ uz: 'эзилган (ботиқ)', ru: 'вмятина' }],
      }),
  },
}));

import { DamagesSection } from '@/features/reports/ui/DamagesSection';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub;
Element.prototype.scrollIntoView = () => {};

function Harness() {
  const form = useForm<Step4FormData>({
    defaultValues: {
      damages: [{ part: '', damage: '', note: '' }],
    } as Step4FormData,
  });
  return (
    <QueryClientProvider client={new QueryClient()}>
      <Form {...form}>
        <DamagesSection control={form.control as Control<Step4FormData>} />
      </Form>
    </QueryClientProvider>
  );
}

afterEach(cleanup);

describe('выбор части по зоне', () => {
  it('после «Перед» в списке остаётся капот, дверь пропадает', async () => {
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: 'Перед' }));
    fireEvent.click(screen.getAllByRole('combobox')[0]);
    expect(screen.getByText('Капот')).toBeTruthy();
    expect(screen.queryByText('Чап олд эшик')).toBeNull();
  });
});
