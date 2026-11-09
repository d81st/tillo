import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import QRCode from 'qrcode';
import { api } from '../../shared/api';
import { usePolling } from '../../shared/hooks';
import { BRAND } from '../../shared/brand';
import { Button } from '../../shared/ui';
import Logo from '../../shared/Logo';
import type { CafeTable } from './cafe.types';
import { menuUrl } from './components/QrMenuCard';
import * as cafeApi from './cafe.api';

/** Наклейки с QR-меню для каждого стола (и общая — на вход или витрину): печать на A4 */
export default function MenuQrPrintPage() {
  const navigate = useNavigate();
  const link = usePolling(() => api<{ token: string }>('/api/cafe/menu-link'), 0);
  const tables = usePolling(() => cafeApi.listTables<CafeTable[]>(), 0);
  const [codes, setCodes] = useState<Array<{ key: string; title: string; src: string }> | null>(null);
  const token = link.data?.token;

  useEffect(() => {
    if (!token || !tables.data) return;
    const list = [{ key: 'all', title: 'Меню', url: menuUrl(token) }, ...tables.data.filter((t) => t.isActive).map((t) => ({ key: String(t.id), title: t.name, url: menuUrl(token, t.id) }))];
    Promise.all(list.map(async (x) => ({ key: x.key, title: x.title, src: await QRCode.toDataURL(x.url, { margin: 1, width: 360, errorCorrectionLevel: 'M' }) }))).then(setCodes);
  }, [token, tables.data]);

  return (
    <div className="min-h-dvh bg-white p-4 text-black print:p-0">
      <div className="mb-4 flex flex-wrap items-center gap-2 print:hidden">
        <Button tone="secondary" icon="chevronLeft" onClick={() => navigate(-1)}>
          Назад
        </Button>
        <Button tone="primary" icon="printer" onClick={() => window.print()} disabled={!codes}>
          Печать
        </Button>
        <span className="text-[13px] text-gray-500">Вырежьте и наклейте на столы. Код стола показывает гостю его стол.</span>
      </div>
      {!codes ? (
        <div className="text-gray-500">Готовим QR-коды…</div>
      ) : (
        <div className="grid grid-cols-2 gap-4 min-[700px]:grid-cols-3 print:grid-cols-3 print:gap-3">
          {codes.map((c) => (
            <div key={c.key} className="flex break-inside-avoid flex-col items-center gap-2 rounded-xl border border-gray-300 p-4 text-center">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                <Logo size={20} /> {BRAND.name}
              </div>
              <img src={c.src} alt={`QR-код меню: ${c.title}`} className="aspect-square w-full max-w-[220px]" />
              <b className="text-[18px]">{c.title}</b>
              <span className="text-[12px] text-gray-600">Наведите камеру — откроется меню</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
