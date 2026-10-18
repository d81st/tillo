import { formatDate, formatUZS, TRUST_LABELS, TRUST_TONES } from '../shared/format';
import { Icon } from '../shared/icons';
import { Badge, lineLabel, lineRow, lineStack, lineValue, progressBar } from '../shared/ui';
import type { CreditHistory, TrustStatus } from '../shared/types';
import { cn } from '@/lib/utils';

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
      <div className="row-between" style={{ fontSize: 13 }}>
        <span className="muted">
          Лимит {formatUZS(limit)} · занято {used}%
        </span>
        <span className={left > 0 ? 'text-money-in print:text-black' : 'text-money-out print:text-black'} style={{ fontWeight: 600 }}>
          {left > 0 ? `можно ещё ${formatUZS(left)}` : 'лимит исчерпан'}
        </span>
      </div>
      <div className={cn(progressBar, 'mt')}>
        <span style={{ width: `${used}%`, background: used >= 100 ? 'var(--out)' : used >= 80 ? 'var(--debt)' : undefined }} />
      </div>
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
    <div className="trust-scale">
      {TRUST_ORDER.map((t) => (
        <div key={t} className={`trust-step trust-${t} ${t === status ? 'is-current' : ''}`}>
          <span className="trust-dot" aria-hidden />
          <div className="trust-text">
            <div className="trust-name">
              {TRUST_LABELS[t]}
              {t === status && <span className="trust-now">сейчас</span>}
            </div>
            <div className="trust-what">{what[t]}</div>
          </div>
        </div>
      ))}
      {personalLimit !== null && (
        <div className="notice notice-info">
          <Icon name="wallet" size={20} />
          <span>У клиента личный лимит {formatUZS(personalLimit)} — он важнее лимита по уровню.</span>
        </div>
      )}
    </div>
  );
}
