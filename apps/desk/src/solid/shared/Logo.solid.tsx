/** @jsxImportSource solid-js */
import { LOGO_COLORS, LOGO_PATHS } from '../../shared/logo.paths';

/** Знак Tillo (как shared/Logo.tsx) */
export default function Logo(props: { size?: number }) {
  return (
    <svg width={props.size ?? 36} height={props.size ?? 36} viewBox="0 0 512 512" aria-hidden="true" class="shrink-0">
      <rect width="512" height="512" rx="112" fill={LOGO_COLORS.plate} />
      <polygon points={LOGO_PATHS.hex} fill="none" stroke={LOGO_COLORS.line} stroke-width="14" stroke-linejoin="miter" />
      <polygon points={LOGO_PATHS.top} fill={LOGO_COLORS.top} />
      <polygon points={LOGO_PATHS.left} fill={LOGO_COLORS.left} />
      <polygon points={LOGO_PATHS.right} fill={LOGO_COLORS.right} />
    </svg>
  );
}
