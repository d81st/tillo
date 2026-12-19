import { LOGO_COLORS, LOGO_PATHS } from './logo.paths';

export { LOGO_COLORS, LOGO_PATHS };

/**
 * Знак Tillo: золотой куб в шестиугольнике на чёрной плашке (узб. tillo — золото).
 * Тот же рисунок, что у иконки приложения (public/*.png собираются из него).
 */
export default function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="shrink-0">
      <rect width="512" height="512" rx="112" fill={LOGO_COLORS.plate} />
      <polygon points={LOGO_PATHS.hex} fill="none" stroke={LOGO_COLORS.line} strokeWidth="14" strokeLinejoin="miter" />
      <polygon points={LOGO_PATHS.top} fill={LOGO_COLORS.top} />
      <polygon points={LOGO_PATHS.left} fill={LOGO_COLORS.left} />
      <polygon points={LOGO_PATHS.right} fill={LOGO_COLORS.right} />
    </svg>
  );
}
