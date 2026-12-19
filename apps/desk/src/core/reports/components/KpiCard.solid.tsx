/** @jsxImportSource solid-js */
import { Show, type JSX } from 'solid-js';
import { Icon } from '../../../solid/shared/icons.solid';
import type { IconName } from '../../../shared/icon-paths';
import { cn } from '@/lib/utils';
import { deltaPill, deltaView, kpiCard, kpiFootnote, kpiHead, kpiIcon, kpiLabel, kpiPillNarrow, kpiPillWide, kpiTone, kpiValue, type KpiTone } from './kpi.classes';

/** Плашка «↑ 12,8%» (как DeltaPill в KpiCard.tsx) */
export function DeltaPill(props: { pct: number | null | undefined; invert?: boolean }) {
  const v = () => deltaView(props.pct, props.invert);
  return (
    <Show when={v()}>
      {(d) => (
        <span class={cn(deltaPill, d().tone)} aria-label={d().label}>
          {d().text}
        </span>
      )}
    </Show>
  );
}

/** Карточка показателя (как KpiCard.tsx): значок и название, крупная сумма, плашка изменения, пояснение */
export function KpiCard(props: { icon: IconName; label: string; value: JSX.Element; tone?: KpiTone; pct?: number | null; invert?: boolean; footnote?: JSX.Element; children?: JSX.Element; class?: string }) {
  return (
    <div class={cn(kpiCard, props.tone && kpiTone[props.tone], props.class)}>
      <div class={kpiHead}>
        <span class={kpiIcon}>
          <Icon name={props.icon} size={16} />
        </span>
        <span class={kpiLabel}>{props.label}</span>
        <span class={kpiPillWide}>
          <DeltaPill pct={props.pct} invert={props.invert} />
        </span>
      </div>
      <span class={kpiValue}>{props.value}</span>
      <Show when={props.pct !== null && props.pct !== undefined}>
        <span class={kpiPillNarrow}>
          <DeltaPill pct={props.pct} invert={props.invert} />
        </span>
      </Show>
      <Show when={props.footnote}>
        <span class={kpiFootnote}>{props.footnote}</span>
      </Show>
      {props.children}
    </div>
  );
}
