/** @jsxImportSource solid-js */
import { For, Show } from 'solid-js';
import { formatDateTime, formatUZS, methodLabel } from '../../../../shared/format';
import { InfoSection } from '../../../../core/customers/components/InfoSection.solid';
import { lineLabel, lineRow, lineStack, lineValue } from '../../../../solid/shared/ui';

interface Visit {
  id: number;
  startedAt: string;
  total: number;
  paymentMethod: string;
  stationName: string;
}

/** Карточка клиента, «Подробно»: последние сессии клиента за столами */
export default function CustomerVisits(props: { detail: { sessions?: Visit[] } }) {
  const rows = () => props.detail.sessions ?? [];
  return (
    <InfoSection icon="gamepad" title="Последние визиты">
      <Show when={rows().length > 0} fallback={<div class="text-muted-foreground">Визитов пока нет</div>}>
        <div class={lineStack}>
          <For each={rows().slice(0, 10)}>
            {(v) => (
              <div {...lineRow()}>
                <span class={lineLabel}>
                  <span>
                    {v.stationName}
                    <small style={{ display: 'block' }}>
                      {formatDateTime(v.startedAt)} · {methodLabel(v.paymentMethod)}
                    </small>
                  </span>
                </span>
                <span class={lineValue}>{formatUZS(v.total)}</span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </InfoSection>
  );
}
