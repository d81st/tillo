import { clock, dayClock, duration, signed, sum, zoneName } from '../../shared/format';
import { hardwareChange, type Hardware } from '../../shared/hardware';
import type { JournalEvent } from '../../shared/types';

const n = (v: unknown): number => (typeof v === 'number' ? v : 0);
const t = (v: unknown): string => (typeof v === 'string' ? v : '');
const onOff = (v: unknown): string => (v ? 'включено' : 'выключено');

/** Запись журнала — словами. Новое событие кассы (hall.log) — новая строка здесь: это проверяет src/journal.test.ts */
export function describe(e: JournalEvent, pc: string): string {
  const d = e.data;
  switch (e.kind) {
    case 'pc.add':
      return `Добавлен компьютер ${typeof d.name === 'string' ? d.name : pc}`;
    case 'pc.rename':
      return [t(d.was) !== t(d.name) && `Компьютер ${t(d.was)} переименован в ${t(d.name)}`, t(d.wasZone) !== t(d.zone) && `${t(d.name)}: зона «${zoneName(t(d.wasZone))}» → «${zoneName(t(d.zone))}»`].filter(Boolean).join('; ');
    case 'pc.pair':
      return `${pc}: программа подключена к кассе`;
    case 'pc.service':
      return d.on ? `${pc}: на обслуживании` : `${pc}: снова в работе`;
    case 'pc.remove':
      return `Компьютер убран из зала${pc ? ` (${pc})` : ''}`;
    case 'session.start':
      return d.mode === 'unlimited' ? `${pc}: старт без лимита` : `${pc}: старт на ${duration(n(d.minutes))}, ${sum(n(d.amount))}`;
    case 'session.extend':
      return `${pc}: продление на ${duration(n(d.minutes))}, ${sum(n(d.amount))}`;
    case 'session.pause':
      return `${pc}: пауза`;
    case 'session.resume':
      return `${pc}: продолжение`;
    case 'session.move':
      return `Пересадка на ${pc}`;
    case 'session.stop':
      return `${pc}: завершено, ${sum(n(d.charge))}${n(d.refund) > 0 ? `, возврат ${sum(n(d.refund))}` : ''}`;
    case 'session.expire':
      return `${pc}: время вышло`;
    case 'guest.add':
      return `Новый гость с балансом: ${String(d.guest ?? '')}`;
    case 'guest.topup':
      return `${String(d.guest ?? 'Гость')}: баланс пополнен на ${sum(n(d.amount))}${n(d.bonus) > 0 ? `, бонус ${sum(n(d.bonus))}` : ''}`;
    case 'guest.online':
      return `${String(d.guest ?? 'Гость')}: онлайн-пополнение ${sum(n(d.amount))}${n(d.bonus) > 0 ? `, бонус ${sum(n(d.bonus))}` : ''}`;
    case 'guest.online.link':
      return `${String(d.guest ?? 'Гость')}: QR на онлайн-пополнение ${sum(n(d.amount))}`;
    case 'bonus.rules':
      return 'Изменены правила бонуса за пополнение';
    case 'guest.payout':
      return `${String(d.guest ?? 'Гость')}: выдан остаток ${sum(n(d.amount))}${n(d.burned) > 0 ? `, сгорел бонус ${sum(n(d.burned))}` : ''}`;
    case 'guest.access':
      return `${String(d.guest ?? 'Гость')}: ${d.active === false ? 'аккаунт закрыт' : d.pin ? 'изменён ПИН' : 'изменён доступ'}`;
    case 'guest.login':
      return `${pc}: ${String(d.guest ?? 'гость')} сел сам, по логину`;
    case 'guest.logout':
      return `${pc}: ${String(d.guest ?? 'гость')} закончил сам`;
    case 'shift.open':
      return `Смена открыта, в кассе ${sum(n(d.cashStart))}`;
    case 'pc.import':
      return `Загружен список компьютеров: добавлено ${n(d.added)}, изменено ${n(d.updated)}`;
    case 'pc.pair_flood':
      return `Подбор кода подключения: ${n(d.fails)} неверных попыток, подключение закрыто на ${n(d.minutes)} мин`;
    case 'pc.enroll_start':
      return 'Включён общий код подключения компьютеров';
    case 'pc.enroll_stop':
      return 'Общий код подключения выключен';
    case 'pc.enroll_refused':
      return 'Отказ в подключении компьютера по общему коду';
    case 'sessions.pause_offline':
      return 'Пауза всем отключившимся компьютерам';
    case 'pc.wake':
      return `${pc}: включение по сети`;
    case 'pc.mute':
      return `${pc}: звук выключен`;
    case 'pc.unmute':
      return `${pc}: звук включён`;
    case 'pc.screenshot':
      return `${pc}: снимок экрана`;
    case 'pc.blocked':
      return `${pc}: не дали запустить «${t(d.name)}»`;
    case 'pc.hardware':
      return `${pc}: сменилось железо. ${hardwareChange(d.was as Hardware, d.now as Hardware).join('; ')}`;
    case 'pc.hardware.check':
      return `${pc}: железо проверено`;
    case 'pc.clone':
      return `${pc}: с тем же ключом пришёл другой компьютер (${t(d.machine)}) — похоже, диск скопирован; ему нужен свой код`;
    case 'pc.call':
      return `${pc}: гость зовёт администратора`;
    case 'pc.call.ack':
      return `${pc}: администратор ответил «иду»`;
    case 'session.free':
      return `${pc}: подарено ${n(d.minutes)} мин${t(d.reason) && ` — ${t(d.reason)}`}`;
    case 'session.fine':
      return `${pc}: штраф ${Math.abs(n(d.minutes))} мин${t(d.reason) && ` — ${t(d.reason)}`}`;
    case 'booking.add':
      return `Бронь: ${t(d.guest)}, ${Array.isArray(d.pcs) ? d.pcs.join(', ') : ''}${n(d.from) ? `, ${dayClock(n(d.from))}–${clock(n(d.to))}` : ''}`;
    case 'booking.cancel':
      return `Бронь снята: ${t(d.guest)}, ${t(d.pc)}`;
    case 'booking.noshow':
      return `${pc}: гость не пришёл, бронь снята`;
    case 'booking.rules':
      return 'Изменены правила брони';
    case 'bar.sale':
      return `Бар: ${Array.isArray(d.items) ? d.items.join(', ') : ''} — ${sum(n(d.total))}`;
    case 'guest.lend':
      return `${t(d.guest)}: дано в долг ${sum(n(d.amount))}, всего долг ${sum(n(d.debt))}`;
    case 'guest.debt':
      return `${t(d.guest)}: погашен долг ${sum(n(d.paid))}${n(d.left) > 0 ? `, осталось ${sum(n(d.left))}` : ''}`;
    case 'guest.credit_limit':
      return `${t(d.guest)}: лимит долга ${sum(n(d.limit))}`;
    case 'guest.renew':
      return `${t(d.guest)}: срок аккаунта продлён`;
    case 'guest.referral':
      return `${t(d.friend)} пришёл по приглашению (${t(d.inviter)}): бонусы ${sum(n(d.friendBonus))} и ${sum(n(d.inviterBonus))}`;
    case 'guest.referrer':
      return `${t(d.guest)}: пригласил ${t(d.referrer)}`;
    case 'guest.rules':
      return 'Изменены правила гостей';
    case 'guest.rules.accept':
      return `${pc}: ${t(d.guest)} согласился с правилами клуба`;
    case 'game.add':
      return `Добавлена игра «${t(d.name)}»`;
    case 'game.update':
      return `Изменена игра «${t(d.name)}»`;
    case 'game.remove':
      return `Убрана игра «${t(d.name)}»`;
    case 'prices.site':
      return `Цены обновлены с сайта: тарифов ${n(d.tariffs)}, пакетов ${n(d.packages)}`;
    case 'prices.tariff':
      return `Цена часа, зона «${zoneName(t(d.zone))}»: ${typeof d.was === 'number' ? `${sum(d.was)} → ` : ''}${sum(n(d.now))}${d.bands ? ', изменены цены по времени' : ''}`;
    case 'prices.tariff_remove':
      return `Убрана цена зоны «${zoneName(t(d.zone))}» (была ${sum(n(d.was))})`;
    case 'prices.package':
      return `Пакет «${t(d.name)}»: ${typeof d.was === 'number' ? `${sum(d.was)} → ` : 'новый, '}${sum(n(d.now))}`;
    case 'prices.package_remove':
      return `Пакет «${t(d.name)}» убран из продажи (был ${sum(n(d.was))})`;
    case 'discount.rules':
      return 'Изменены скидки гостям';
    case 'referral.rules':
      return 'Изменены правила «Приведи друга»';
    case 'staff.add':
      return `Новый сотрудник: ${t(d.name)}, ${d.role === 'admin' ? 'администратор' : 'кассир'}`;
    case 'staff.update':
      return `Сотрудник ${t(d.was)}: ${
        [
          d.was !== d.name && `теперь «${t(d.name)}»`,
          d.role !== d.wasRole && (d.role === 'admin' ? 'стал администратором' : 'стал кассиром'),
          d.active !== d.wasActive && (d.active ? 'доступ открыт' : 'доступ закрыт'),
          d.password && 'сменён пароль',
        ]
          .filter(Boolean)
          .join(', ') || 'без изменений'
      }`;
    case 'staff.locked':
      return `Пять неверных паролей подряд: вход ${t(d.name)} закрыт на минуту`;
    case 'rights.set':
      return 'Изменены права кассира';
    case 'apps.control':
      return d.allowOnly ? 'Запуск программ: только из списка' : 'Запуск программ: без списка';
    case 'cleanup.apps':
      return `Закрывать программы после гостя: ${onOff(d.on)}`;
    case 'cleanup.accounts':
      return `Выходить из аккаунтов после гостя: ${onOff(d.on)}`;
    case 'network.wifi':
      return `Компьютеры по Wi-Fi: ${d.on ? 'разрешены' : 'запрещены'}`;
    case 'screenshots.allow':
      return `Снимки экрана: ${onOff(d.on)}`;
    case 'exit_pin.set':
      return 'Задан ПИН выхода из программы ПК';
    case 'exit_pin.remove':
      return 'Убран ПИН выхода из программы ПК';
    case 'update.rollout':
      return d.version ? `Обновление программы ПК: версия ${t(d.version)}` : 'Обновление программы ПК остановлено';
    case 'backup.make':
      return 'Сделана копия базы';
    case 'backup.restore':
      return `Восстановление из копии ${t(d.name)}`;
    case 'shift.collect':
      return `Забрали из кассы ${sum(n(d.amount))}${d.note ? ` — ${String(d.note)}` : ''}`;
    case 'shift.close':
      return `Смена сдана: пересчитано ${sum(n(d.cashCounted))}${d.moneyHidden ? '' : n(d.discrepancy) ? `, расхождение ${signed(n(d.discrepancy))} сум` : ', касса сошлась'}`;
    default:
      return e.kind;
  }
}
