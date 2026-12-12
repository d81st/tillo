/**
 * Детали экрана для страниц на Solid — те же, что shared/ui/index.ts у React, с той же разметкой и классами.
 * Добавляются по мере перевода разделов: деталь, которой здесь ещё нет, переносится вместе с первой страницей, где она нужна.
 */
export { useAction, useConfirm, useFormError, useToast, type FieldRule } from './feedback';
export { Button, IconButton, type Tone } from './button.solid';
export { Sheet, SheetActions } from './sheet.solid';
export { EmptyState, ErrorState, Skeleton, SkeletonGrid } from './states.solid';
export { Chips, DurationStepper, Field, FormStep, MoneyInput, MoreFields, NumberStepper, SearchBox, Segmented, Switch, TotalDue, chipsScroll, fieldMsg, formRow, formStack } from './fields.solid';
export { Badge, Money, Toolbar } from './chrome.solid';
export { Menu, type MenuItem } from './menu.solid';
export { PeriodNav } from './period-nav.solid';
export { cartBar, iconBtn, sheetActions, spinner } from '../../../shared/ui/classes';
export * from './styles';
