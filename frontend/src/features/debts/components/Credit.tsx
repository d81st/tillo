import { formatDate, formatUZS, TRUST_LABELS, TRUST_TONES } from '../../../shared/format';
import { Icon } from '../../../shared/icons';
import { Badge, lineLabel, lineRow, lineStack, lineValue } from '../../../shared/ui';
import type { CreditHistory } from '../../customers';
import type { TrustStatus } from '../../../shared/types';
import { cn } from '@/lib/utils';
import { Alert } from '@/components/ui/alert';
import { Progress } from '@/components/ui/progress';

export function TrustBadge({ status }: { status: TrustStatus }) {
  return (
    <Badge tone={TRUST_TONES[status]} icon={status === 'stop' ? 'lock' : status === 'watch' ? 'alert' : status === 'reliable' ? 'check' : undefined}>
      {TRUST_LABELS[status]}
    </Badge>
  );
}

/** Сколько из лимита уже занято: полоса зелёная → янтарная (80%) → красная (лимит исчерпан) */
export function LimitBar({ balance, limit }: { balance: number; limit: number }) {
  const used = limit > 0 ? Math.min(100, Math.round((balance / limit) * 100)) : balance > 0 ? 100 : 0;
  const left = Math.max(0, limit - balance);
  return (
    <div>
      <div data-slot="limit-head" className="flex items-center justify-between gap-2" style={{ fontSize: 13 }}>
        <span className="text-muted-foreground">
          Лимит {formatUZS(limit)} · занято {used}%
        </span>
        <span className={left > 0 ? 'text-money-in print:text-black' : 'text-money-out print:text-black'} style={{ fontWeight: 600 }}>
          {left > 0 ? `можно ещё ${formatUZS(left)}` : 'лимит исчерпан'}
        </span>
      </div>
      <Progress value={used} className="mt-3" indicatorClassName={used >= 100 ? 'bg-money-out' : used >= 80 ? 'bg-money-debt' : undefined} />
    </div>
  );
}

/** Как клиент брал и возвращал: факты из журнала долгов */
export function CreditStats({ credit }: { credit: CreditHistory }) {
  return (
    <div className={lineStack}>
      <div {...lineRow()}><span className={lineLabel}>Брал в долг</span><span className={lineValue}>{credit.debtsCount} раз · {formatUZS(credit.totalBorrowed)}</span></div>
      <div {...lineRow()}>
        <span className={lineLabel}>Вернул вовремя</span>
        <span className={lineValue}>
          {credit.closedCount === 0 ? '—' : `${credit.onTimeCount} из ${credit.closedCount} (${Math.round((credit.onTimeRate ?? 0) * 100)}%)`}
        </span>
      </div>
      <div {...lineRow()}><span className={lineLabel}>В среднем возвращает за</span><span className={lineValue}>{credit.avgDaysToRepay === null ? '—' : `${credit.avgDaysToRepay} дн.`}</span></div>
      <div {...lineRow()}>
        <span className={lineLabel}>Самая долгая просрочка</span>
        <span className={cn(lineValue, credit.maxOverdueDays > 0 ? 'text-money-out print:text-black' : '')}>{credit.maxOverdueDays > 0 ? `${credit.maxOverdueDays} дн.` : 'не было'}</span>
      </div>
      {credit.writtenOffCount > 0 && (
        <div {...lineRow()}><span className={lineLabel}>Списанных долгов</span><span className={cn(lineValue, 'text-money-out print:text-black')}>{credit.writtenOffCount}</span></div>
      )}
      {credit.nextDueDate && (
        <div {...lineRow()}>
          <span className={lineLabel}>Срок возврата</span>
          <span className={cn(lineValue, credit.currentOverdueDays > 0 ? 'text-money-out print:text-black' : '')}>{formatDate(credit.nextDueDate)}</span>
        </div>
      )}
      {credit.currentOverdueDays > 0 && (
        <div {...lineRow()}>
          <span className={lineLabel}>Просрочка сейчас</span>
          <span className={cn(lineValue, 'text-money-out print:text-black')}>{credit.currentOverdueDays} дн.</span>
        </div>
      )}
    </div>
  );
}

const TRUST_ORDER: TrustStatus[] = ['reliable', 'normal', 'watch', 'stop'];

/** Цвета уровней доверия: зелёный → серый → янтарный → красный (переменные --trust и --trust-soft для детей) */
export const trustVars: Record<TrustStatus, string> = {
  reliable: '[--trust:var(--in)] [--trust-soft:var(--in-soft)]',
  normal: '[--trust:var(--muted)] [--trust-soft:rgba(139,147,165,0.12)]',
  watch: '[--trust:var(--debt)] [--trust-soft:var(--debt-soft)]',
  stop: '[--trust:var(--out)] [--trust-soft:var(--out-soft)]',
};

/**
 * Шкала доверия по цветам: все четыре уровня, текущий выделен.
 * Под каждым — что он значит для кассира: сколько можно в долг и кто записывает.
 */
export function TrustScale({
  status,
  limits,
  personalLimit,
}: {
  status: TrustStatus;
  limits: { normal: number; reliable: number } | null;
  personalLimit: number | null;
}) {
  const what: Record<TrustStatus, string> = {
    reliable: `Возвращает вовремя. Лимит ${limits ? formatUZS(limits.reliable) : 'повышенный'}.`,
    normal: `Обычные условия. Лимит ${limits ? formatUZS(limits.normal) : 'клуба'}.`,
    watch: 'Были просрочки. Долг записывает только администратор.',
    stop: 'В долг не дают. Исключение — администратор, с причиной.',
  };
  return (
    <div className="flex flex-col gap-1.5">
      {TRUST_ORDER.map((t) => (
        <div
          key={t}
          className={cn(
            'flex items-start gap-2.5 rounded-md border border-transparent px-2.5 py-2 opacity-70',
            trustVars[t],
            t === status && 'border-[var(--trust)] bg-[var(--trust-soft)] opacity-100',
          )}
        >
          <span className="mt-1 size-3 shrink-0 rounded-full bg-[var(--trust)]" aria-hidden />
          <div className="min-w-0">
            <div className={cn('flex flex-wrap items-center gap-2 font-semibold', t === status && 'text-[var(--trust)]')}>
              {TRUST_LABELS[t]}
              {t === status && <span className="rounded-full bg-[var(--trust)] px-1.5 py-px text-[11px] font-bold tracking-[0.04em] text-[#10141b] uppercase">сейчас</span>}
            </div>
            <div className="text-[13px] text-muted-foreground">{what[t]}</div>
          </div>
        </div>
      ))}
      {personalLimit !== null && (
        <Alert variant="info">
          <Icon name="wallet" size={20} />
          <span>У клиента личный лимит {formatUZS(personalLimit)} — он важнее лимита по уровню.</span>
        </Alert>
      )}
    </div>
  );
}
