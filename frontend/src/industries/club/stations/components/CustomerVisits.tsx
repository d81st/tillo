import { formatDateTime, formatUZS, methodLabel } from '../../../../shared/format';
import { lineLabel, lineRow, lineStack, lineValue } from '../../../../shared/ui';
import { InfoSection } from '../../../../core/customers';

interface Visit {
  id: number;
  startedAt: string;
  total: number;
  paymentMethod: string;
  stationName: string;
}

/** Карточка клиента, «Подробно»: последние сессии клиента за столами */
export default function CustomerVisits({ detail }: { detail: { sessions?: Visit[] } }) {
  const rows = detail.sessions ?? [];
  return (
    <InfoSection icon="gamepad" title="Последние визиты">
      {rows.length === 0 ? (
        <div className="text-muted-foreground">Визитов пока нет</div>
      ) : (
        <div className={lineStack}>
          {rows.slice(0, 10).map((v) => (
            <div {...lineRow()} key={v.id}>
              <span className={lineLabel}>
                <span>
                  {v.stationName}
                  <small style={{ display: 'block' }}>
                    {formatDateTime(v.startedAt)} · {methodLabel(v.paymentMethod)}
                  </small>
                </span>
              </span>
              <span className={lineValue}>{formatUZS(v.total)}</span>
            </div>
          ))}
        </div>
      )}
    </InfoSection>
  );
}
