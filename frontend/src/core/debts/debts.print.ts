import { formatDate, formatDateTime, formatPhone, formatUZS } from '../../shared/format';
import type { DebtHistory } from './debts.types';

/** Выписка для печати: отдельное окно с таблицей движений */
export function printStatement(d: DebtHistory, businessName: string): void {
  const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);
  const rows = d.events
    .map((e) => `<tr><td>${esc(formatDateTime(e.at))}</td><td>${esc(e.title)}${e.user ? `<br><small>${esc(e.user)}</small>` : ''}</td><td class="n">${e.amount > 0 ? '+' : ''}${esc(formatUZS(e.amount))}</td><td class="n">${esc(formatUZS(e.balance))}</td></tr>`)
    .join('');
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!doctype html><meta charset="utf-8"><title>Выписка — ${esc(d.customer.name)}</title>
<style>body{font:14px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0 0 4px}table{width:100%;border-collapse:collapse;margin-top:16px}td,th{border-bottom:1px solid #ddd;padding:6px 4px;text-align:left;vertical-align:top}.n{text-align:right;white-space:nowrap}small{color:#666}</style>
<h1>Выписка по долгу: ${esc(d.customer.name)}</h1>
<div>${esc(businessName)} · ${esc(formatDateTime(new Date().toISOString()))}${d.customer.phone ? ` · ${esc(formatPhone(d.customer.phone))}` : ''}</div>
<div style="margin-top:8px">Остаток: <b>${esc(formatUZS(d.remaining))}</b>${d.dueDate ? ` · срок возврата ${esc(formatDate(d.dueDate))}` : ''}</div>
<table><thead><tr><th>Дата</th><th>Операция</th><th class="n">Сумма</th><th class="n">Остаток</th></tr></thead><tbody>${rows}</tbody></table>`);
  w.document.close();
  // Встроенный <script> в окне выписки запрещён политикой безопасности (CSP) — печать вызываем отсюда
  w.focus();
  w.print();
}
