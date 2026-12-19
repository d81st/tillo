/** @jsxImportSource solid-js */
import { Show } from 'solid-js';
import { sparkDot, sparkFill, sparkGeometry, sparkLine, sparkSvg } from '../../shared/spark';

/** Мини-график накопленной выручки (как Sparkline в parts.tsx) */
export function Sparkline(props: { values: number[] }) {
  const g = () => sparkGeometry(props.values);
  return (
    <Show when={g()}>
      {(x) => (
        <svg data-spark="true" class={sparkSvg} viewBox="0 0 96 36" aria-hidden="true">
          <path class={sparkFill} d={`${x().line} L96 36 L0 36 Z`} />
          <path class={sparkLine} d={x().line} />
          <circle class={sparkDot} cx={x().end[0]} cy={x().end[1]} r={2.6} />
        </svg>
      )}
    </Show>
  );
}
