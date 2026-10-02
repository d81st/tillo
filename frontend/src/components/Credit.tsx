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

/** Кредитная история в цифрах: как брал и как возвращал, плюс подсказка статуса */
export function CreditSummary({ credit, limit, status }: { credit: CreditHistory; limit: number; status: TrustStatus }) {
  const used = limit > 0 ? Math.min(100, Math.round((credit.balance / limit) * 100)) : credit.balance > 0 ? 100 : 0;
  const left = Math.max(0, limit - credit.balance);
  return (
    <div className="card card-tight stack">
      <div className="row-between">
        <b>Кредитная история</b>
        <TrustBadge status={status} />
      </div>
      <div>
        <div className="row-between" style={{ fontSize: 14 }}>
          <span>
            Долг <b className={credit.balance > 0 ? 'money-out' : undefined}>{formatUZS(credit.balance)}</b> из лимита {formatUZS(limit)}
          </span>
          <span className="muted">можно ещё {formatUZS(left)}</span>
        </div>
        <div className="progress mt">
          <span style={{ width: `${used}%`, background: used >= 100 ? 'var(--out)' : used >= 80 ? 'var(--debt)' : undefined }} />
        </div>
      </div>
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
      {credit.suggestedStatus !== status && (
        <div className="notice notice-info">
          <Icon name="alert" size={20} />
          <span>
            По истории подходит статус «{TRUST_LABELS[credit.suggestedStatus]}»: {credit.suggestion.toLowerCase().replace(/\.$/, '')}. Решает администратор.
          </span>
        </div>
      )}
    </div>
  );
}
