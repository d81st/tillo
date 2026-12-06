import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExplainInput } from '@/features/reports/lib/totalsExplain';
import { TotalsBreakdown } from '@/features/reports/ui/TotalsBreakdown';

const input: ExplainInput = {
  marketPrice: 10_000_000,
  averagePrice: 11_000_000,
  vehicleWearPct: 20,
  partsWearPct: 20,
  repairTotal: 100_000,
  laborMarkupPct: 0,
  laborMarkupSum: 0,
  paintTotal: 0,
  worksTotal: 100_000,
  sparePartsTotal: 50_000,
  sparePartsWithWear: 40_000,
  materialsTotal: 0,
  tqyPct: null,
  tqyAmount: 0,
  grandTotal: 140_000,
};

afterEach(cleanup);

describe('итоги раскрываются', () => {
  it('по нажатию на строку показывает пояснение, повторное нажатие прячет', () => {
    render(<TotalsBreakdown input={input} />);
    expect(screen.queryByText(/После износа/)).toBeNull();
    const row = () => screen.getByRole('button', { name: /Запчасти с износом/, expanded: true });
    fireEvent.click(screen.getByRole('button', { name: /Запчасти с износом/, expanded: false }));
    expect(screen.getByText(/После износа/)).toBeTruthy();
    fireEvent.click(row());
    expect(screen.queryByText(/После износа/)).toBeNull();
  });

  it('полоска открывает то же пояснение, что и строка', () => {
    render(<TotalsBreakdown input={input} />);
    fireEvent.click(screen.getByRole('button', { name: 'Работы', pressed: false }));
    expect(screen.getByText(/Снятие, ремонт и геометрия/)).toBeTruthy();
  });
});
