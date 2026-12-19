/** @jsxImportSource solid-js */
import { createMemo, Show } from 'solid-js';
import { createLiveQuery } from '../../solid/shared/hooks';
import { EmptyState, ErrorState, Skeleton } from '../../solid/shared/ui';
import { useLocation } from '../../solid/shared/router';
import CaseEditor from './case/CaseEditor.solid';
import * as expertiseApi from './expertise.api';

/**
 * Карточка дела автоэкспертизы (`/expertise/:id`): дело грузится один раз, дальше им ведёт черновик (caseDraft.ts) —
 * он сам подхватывает правки других людей. Переход на другое дело — форма создаётся заново.
 */
/** Копия без хранилища Solid: форма дальше живёт своим черновиком, а не данными запроса */
const plain = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export default function CasePage() {
  const location = useLocation();
  const id = createMemo(() => Number(location().pathname.split('/')[2]));
  const valid = () => Number.isInteger(id()) && id() > 0;
  const q = createLiveQuery({ source: id, fetch: (n) => (Number.isInteger(n) && n > 0 ? expertiseApi.detail(n) : Promise.resolve(null)) });
  // Новое дело (другой номер в адресе) — новая форма; перечитанное то же дело форму не пересоздаёт
  const loaded = createMemo(() => {
    const d = q.data();
    return d && d.case.id === id() ? d : null;
  }, null, { equals: (a, b) => a?.case.id === b?.case.id });
  return (
    <Show when={valid()} fallback={<EmptyState icon="inbox" title="Дело не найдено" />}>
      <Show when={!q.error()} fallback={<ErrorState message={q.error()} onRetry={q.refresh} />}>
        <Show when={loaded()} keyed fallback={<Skeleton card lines={6} />}>
          {(d) => <CaseEditor initial={plain(d)} />}
        </Show>
      </Show>
    </Show>
  );
}
