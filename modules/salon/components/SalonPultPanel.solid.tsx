/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import type { PultCtx } from '@/shared/screens';
import { Panel } from '@modules/pult/components/parts.solid';
import { createLiveQuery } from '@/solid/shared/hooks';
import { useNavigate } from '@/solid/shared/router';
import { Button } from '@/solid/shared/ui';
import SalonToday from './SalonToday.solid';
import { rpc } from '@/shared/rpc';

/**
 * Пульт: записи и очередь салона на сегодня, мастера с часами работы (как SalonPultPanel.tsx). Запись из Telegram,
 * «начал / закончил» мастера и оплата видны сразу (раньше — опрос раз в 20 секунд).
 */
export default function SalonPultPanel(props: PultCtx) {
  const navigate = useNavigate();
  const day = createLiveQuery({ source: () => props.refreshKey, fetch: () => rpc.salon.visits.day({}), topics: ['salon'], pollMs: 20000 });
  const masters = createLiveQuery({ source: () => props.refreshKey, fetch: () => rpc.salon.masters.day({}), topics: ['salon', 'users', 'settings'], pollMs: 60000 });
  return (
    <Show when={day.data()}>
      {(d) => (
        <Panel
          title="Салон сегодня"
          icon="scissors"
          i={2}
          actions={
            <Button tone="ghost" size="sm" onClick={() => navigate('/salon')}>
              Записи
            </Button>
          }
        >
          <SalonToday visits={d().visits} masters={masters.data() ?? []} now={props.now} onOpen={() => navigate('/salon')} />
        </Panel>
      )}
    </Show>
  );
}
