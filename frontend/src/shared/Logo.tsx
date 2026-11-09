/**
 * Знак Tillo: золотой куб в шестиугольнике на чёрной плашке (узб. tillo — золото).
 * Тот же рисунок, что у иконки приложения (public/*.png собираются из него).
 */
export const LOGO_PATHS = {
  hex: '256 53 460 121 460 399 256 467 52 399 52 121',
  top: '256 104 412 155 256 207 100 155',
  left: '100 155 256 207 256 417 100 365',
  right: '256 207 412 155 412 365 256 417',
};

export const LOGO_COLORS = { top: '#F6CE7A', left: '#DDA741', right: '#B07E22', line: '#E8B04A', plate: '#000000' };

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
