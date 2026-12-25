import { useSummaryRefresh } from '@/shared/summary';
import OpenShiftSheet from './OpenShiftSheet';

/** Окно открытия смены поверх любого экрана (зовёт оболочка: shared/shift.ts) */
export default function ShiftOpener(props: { onClose: () => void }) {
  const refresh = useSummaryRefresh();
  return (
    <OpenShiftSheet
      onClose={props.onClose}
      onDone={() => {
        props.onClose();
        void refresh();
      }}
    />
  );
}
