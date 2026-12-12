/**
 * Детали экрана для страниц на Solid — те же, что shared/ui/index.ts у React, с той же разметкой и классами.
 * Добавляются по мере перевода разделов: деталь, которой здесь ещё нет, переносится вместе с первой страницей, где она нужна.
 */
export { useAction, useConfirm, useToast } from './feedback';
export { Button, IconButton, type Tone } from './button.solid';
export { Sheet, SheetActions } from './sheet.solid';
export { EmptyState, ErrorState, Skeleton, SkeletonGrid } from './states.solid';
export { Chips, SearchBox, chipsScroll, fieldMsg, formRow, formStack } from './fields.solid';
export { Toolbar } from './chrome.solid';
export { cartBar, iconBtn, sheetActions, spinner } from '../../../shared/ui/classes';
export * from './styles';
