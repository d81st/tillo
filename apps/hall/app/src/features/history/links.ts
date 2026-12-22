import type { LinkBreak } from '../../shared/types';

/** История связи словами — общая для обоих экранов кассы */

/** 40 с, 12 мин, 2 ч 5 мин */
export const downTime = (ms: number): string => {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `${sec} с`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} мин`;
  return min % 60 ? `${Math.floor(min / 60)} ч ${min % 60} мин` : `${min / 60} ч`;
};

/** Много компьютеров — первые несколько и сколько ещё */
const names = (pcs: string[]): string => (pcs.length > 6 ? `${pcs.slice(0, 5).join(', ')} и ещё ${pcs.length - 5}` : pcs.join(', '));

export function describeBreak(b: LinkBreak): { title: string; hint: string; tone: 'out' | 'warn' | 'muted' } {
  const many = b.pcs.length > 1;
  const who = names(b.pcs);
  if (b.kind === 'kassa') return { title: 'Касса не работала', hint: 'Компьютер кассы был выключен или программа остановлена', tone: 'warn' };
  if (b.kind === 'power') return { title: many ? `Выключили из кассы: ${who}` : `${who}: выключен или перезагружен из кассы`, hint: '', tone: 'muted' };
  if (b.kind === 'update') return { title: `${who}: обновилась программа`, hint: '', tone: 'muted' };
  const playing = b.guests.length === 0 ? '' : b.guests.length === 1 ? `играл ${b.guests[0]}` : `играли ${b.guests.length}: ${names(b.guests)}`;
  if (!b.fault) return { title: `${who}: выключен${many ? 'ы' : ''} или без связи`, hint: 'За компьютером никто не играл', tone: 'muted' };
  if (many) return { title: `Пропали сразу ${b.pcs.length}: ${who}`, hint: `Проверьте коммутатор и питание${playing ? ` · ${playing}` : ''}`, tone: 'out' };
  return { title: `${who}: обрыв связи`, hint: playing, tone: playing ? 'out' : 'warn' };
}

export const times = (n: number): string => {
  const last = n % 10;
  const teen = n % 100 >= 11 && n % 100 <= 14;
  return `${n} ${!teen && last === 1 ? 'обрыв' : !teen && last >= 2 && last <= 4 ? 'обрыва' : 'обрывов'}`;
};
