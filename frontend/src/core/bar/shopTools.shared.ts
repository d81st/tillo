import { formatUZS } from '../../shared/format';

/** Инструменты магазина (ценники, заказ поставщику, сроки): типы и печать ценников — общие для React и Solid */

export interface Batch {
  id: number;
  name: string;
  qty: number;
  byWeight: boolean;
  expiresOn: string;
  location: string;
}
export interface OrderLine {
  productId: number;
  name: string;
  qty: number;
  unitCost: number;
  expiresOn: string | null;
}
export interface SupplierOrder {
  id: number;
  supplierName: string;
  status: string;
  items: OrderLine[];
}

export function printLabels(rows: Array<{ name: string; price: number; barcode: string; copies: number }>) {
  const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
  const cards = rows
    .flatMap((r) => Array.from({ length: r.copies }, () => r))
    .map(
      (r) => `<div class="label"><div class="name">${esc(r.name)}</div><div class="price">${esc(formatUZS(r.price))}</div>${r.barcode ? `<div class="code">${esc(r.barcode)}</div>` : ''}</div>`,
    )
    .join('');
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Ценники</title>
<style>
  body{font-family:system-ui,sans-serif;margin:8px;color:#111}
  .label{display:inline-block;width:58mm;height:38mm;border:1px dashed #bbb;margin:2mm;padding:3mm;box-sizing:border-box;vertical-align:top;page-break-inside:avoid}
  .name{font-size:14px;font-weight:700;line-height:1.2}
  .price{font-size:22px;font-weight:800;margin-top:6px}
  .code{font-family:ui-monospace,monospace;font-size:12px;letter-spacing:.08em;margin-top:6px}
</style>${cards}`);
  w.document.close();
  w.focus();
  w.print();
}
