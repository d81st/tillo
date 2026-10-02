/** Смещение серверного времени: таймеры тикают по часам сервера, а не телефона */
let serverOffset = 0;

export function setServerNow(iso: string | null | undefined) {
  if (!iso) return;
  const off = new Date(iso).getTime() - Date.now();
  if (Number.isFinite(off)) serverOffset = off;
}

export function serverNow(): number {
  return Date.now() + serverOffset;
}
