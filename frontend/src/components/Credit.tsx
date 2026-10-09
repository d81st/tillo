import { formatDate, formatUZS, TRUST_LABELS, TRUST_TONES } from '../shared/format';
import { Icon } from '../shared/icons';
import { Badge } from '../shared/ui';
import type { CreditHistory, TrustStatus } from '../shared/types';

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
        <span className={left > 0 ? 'money-in' : 'money-out'} style={{ fontWeight: 600 }}>
          {left > 0 ? `можно ещё ${formatUZS(left)}` : 'лимит исчерпан'}
        </span>
      </div>
      <div className="progress mt">
        <span style={{ width: `${used}%`, background: used >= 100 ? 'var(--out)' : used >= 80 ? 'var(--debt)' : undefined }} />
      </div>
    </div>
  );
}

/** Как клиент брал и возвращал: факты из журнала долгов */
export function CreditStats({ credit }: { credit: CreditHistory }) {
  return (
    <div className="lines">
      <div className="line"><span className="line-label">Брал в долг</span><span className="line-value">{credit.debtsCount} раз · {formatUZS(credit.totalBorrowed)}</span></div>
      <div className="line">
        <span className="line-label">Вернул вовремя</span>
        <span className="line-value">
          {credit.closedCount === 0 ? '—' : `${credit.onTimeCount} из ${credit.closedCount} (${Math.round((credit.onTimeRate ?? 0) * 100)}%)`}
        </span>
      </div>
      <div className="line"><span className="line-label">В среднем возвращает за</span><span className="line-value">{credit.avgDaysToRepay === null ? '—' : `${credit.avgDaysToRepay} дн.`}</span></div>
      <div className="line">
        <span className="line-label">Самая долгая просрочка</span>
        <span className={`line-value ${credit.maxOverdueDays > 0 ? 'money-out' : ''}`}>{credit.maxOverdueDays > 0 ? `${credit.maxOverdueDays} дн.` : 'не было'}</span>
      </div>
      {credit.writtenOffCount > 0 && (
        <div className="line"><span className="line-label">Списанных долгов</span><span className="line-value money-out">{credit.writtenOffCount}</span></div>
      )}
      {credit.nextDueDate && (
        <div className="line">
          <span className="line-label">Срок возврата</span>
          <span className={`line-value ${credit.currentOverdueDays > 0 ? 'money-out' : ''}`}>{formatDate(credit.nextDueDate)}</span>
        </div>
      )}
      {credit.currentOverdueDays > 0 && (
        <div className="line">
          <span className="line-label">Просрочка сейчас</span>
          <span className="line-value money-out">{credit.currentOverdueDays} дн.</span>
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
