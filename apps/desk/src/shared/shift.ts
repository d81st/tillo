import { createSignal } from 'solid-js';

/**
 * «Открыть смену» с любого экрана: забыл о ней кассир обычно узнаёт посреди оплаты. Окно приносит модуль смен (shift.open в его
 * описании), показывает оболочка — поверх того, что уже открыто: чек или визит не теряется.
 */
const [asked, setAsked] = createSignal(false);
export { asked as shiftAsked };
export const askShift = () => setAsked(true);
export const closeShiftAsk = () => setAsked(false);
