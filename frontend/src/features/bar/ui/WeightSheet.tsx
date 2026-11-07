import { useState } from 'react';
import { formatUZS, kgText, lineAmount, parseKg } from '../../../shared/format';
import { Field, Sheet, SheetActions } from '../../../shared/ui/index';
import type { Product } from '../../../shared/types';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const QUICK = [100, 250, 500, 750, 1000, 2000];

/**
 * Товар на вес: кассир вводит вес в килограммах («0,45») или жмёт быструю кнопку — сумма считается сразу.
 * Весы пока не подключены: вес с весов или с этикетки вводят руками (весовой штрихкод сканер подставляет сам).
 */
export default function WeightSheet({
  product,
  current,
  onClose,
  onDone,
}: {
  product: Pick<Product, 'name' | 'price' | 'trackStock' | 'stockQty'>;
  /** Уже в корзине, граммы */
  current: number;
  onClose: () => void;
  onDone: (grams: number) => void;
}) {
  const [text, setText] = useState(current ? kgText(current) : '');
  const grams = parseKg(text);
  const left = product.trackStock ? product.stockQty : null;
  const tooMuch = grams !== null && left !== null && grams > left;
  const error =
    text && grams === null ? 'Введите вес числом, например 0,45' : tooMuch ? `В наличии только ${kgText(left!)} кг` : grams !== null && grams > 100_000 ? 'Не больше 100 кг за раз' : undefined;
  const ok = grams !== null && grams > 0 && !error;
  const submit = () => ok && onDone(grams!);

  return (
    <Sheet
      title={product.name}
      onClose={onClose}
      footer={<SheetActions onCancel={onClose} primaryText={ok ? `В корзину · ${formatUZS(lineAmount(product.price, grams!, true))}` : 'В корзину'} onPrimary={submit} disabled={!ok} />}
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between text-[14px] text-muted-foreground">
          <span>
            {formatUZS(product.price)} за кг
          </span>
          {left !== null && <span>в наличии {kgText(left)} кг</span>}
        </div>
        <Field label="Вес, кг" error={error}>
          <Input
            autoFocus
            inputMode="decimal"
            placeholder="0,000"
            value={text}
            className="h-14 text-center font-mono text-[28px] font-bold tabular-nums"
            onChange={(e) => setText(e.target.value.replace(/[^\d.,]/g, ''))}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
        </Field>
        <div className="grid grid-cols-3 gap-1.5">
          {QUICK.map((g) => (
            <button
              key={g}
              type="button"
              onClick={() => setText(kgText(g))}
              className={cn(
                'min-h-11 rounded-md border border-border bg-surface-2 text-[14px] font-semibold tabular-nums',
                grams === g && 'border-primary bg-[var(--accent-soft)] text-primary',
              )}
            >
              {g < 1000 ? `${g} г` : `${g / 1000} кг`}
            </button>
          ))}
        </div>
        {ok && (
          <div className="flex items-baseline justify-between rounded-md bg-surface-2 px-3 py-2.5">
            <span className="text-muted-foreground">
              {kgText(grams!)} кг × {formatUZS(product.price)}
            </span>
            <b className="font-mono text-[20px] tabular-nums">{formatUZS(lineAmount(product.price, grams!, true))}</b>
          </div>
        )}
      </div>
    </Sheet>
  );
}
