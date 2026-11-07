/**
 * Знак Tillo: плашка с градиентом, строчная «t» и золотая монета (узб. tillo — золото).
 * Тот же рисунок, что у иконки приложения.
 */
export default function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="56 56 400 400" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id="tillo-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#5b9bff" />
          <stop offset="1" stopColor="#2f6bf0" />
        </linearGradient>
        <linearGradient id="tillo-c" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ffd76a" />
          <stop offset="1" stopColor="#f2a91d" />
        </linearGradient>
      </defs>
      <rect x="56" y="56" width="400" height="400" rx="96" fill="url(#tillo-g)" />
      <path d="M226 132 h52 v58 h58 v46 h-58 v86 c0 22 10 31 30 31 c10 0 20 -2 28 -5 v46 c-12 5 -28 8 -46 8 c-46 0 -64 -24 -64 -70 v-96 h-36 v-46 h36 z" fill="#ffffff" />
      <circle cx="352" cy="352" r="34" fill="url(#tillo-c)" stroke="#0a0e14" strokeWidth="10" />
    </svg>
  );
}
