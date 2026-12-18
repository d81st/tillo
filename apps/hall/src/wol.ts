import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

/**
 * Включение компьютера по сети (Wake-on-LAN): «магический пакет» — шесть байт 0xFF и шестнадцать раз MAC платы — широковещательно
 * по UDP (порт 9). Работает, если в BIOS включено «Wake on LAN / Power on by PCI-E», а в Windows — выключен быстрый запуск
 * (профиль Tillo его выключает). Касса и компьютеры должны быть в одной сети (одном широковещательном домене).
 */

/** MAC вида «AA:BB:CC:DD:EE:FF» → шесть байт */
export function macBytes(mac: string): Buffer {
  const hex = mac.replace(/[^0-9a-f]/gi, '');
  if (hex.length !== 12) throw new Error('MAC — 12 шестнадцатеричных знаков');
  return Buffer.from(hex, 'hex');
}

/** Магический пакет: 6 × 0xFF и 16 × MAC (102 байта) */
export function magicPacket(mac: string): Buffer {
  const m = macBytes(mac);
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array.from({ length: 16 }, () => m)]);
}

/** Широковещательные адреса сетей этого компьютера (по каждому IPv4-адресу и маске) и общий 255.255.255.255 */
export function broadcastTargets(): string[] {
  const out = new Set<string>(['255.255.255.255']);
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list ?? []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const ip = a.address.split('.').map(Number);
      const mask = a.netmask.split('.').map(Number);
      out.add(ip.map((b, i) => (b | (~mask[i] & 255)) & 255).join('.'));
    }
  }
  return [...out];
}

/** Отправить пакет во все сети кассы. Возвращает, сколько адресов получили пакет без ошибки */
export function sendMagic(mac: string, targets: string[] = broadcastTargets()): Promise<number> {
  const packet = magicPacket(mac);
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    let sent = 0;
    let left = targets.length;
    const done = () => {
      if (--left === 0) {
        socket.close();
        resolve(sent);
      }
    };
    socket.once('error', () => {
      try {
        socket.close();
      } catch {
        // уже закрыт
      }
      resolve(sent);
    });
    socket.bind(0, () => {
      socket.setBroadcast(true);
      for (const t of targets) {
        socket.send(packet, 9, t, (err) => {
          if (!err) sent++;
          done();
        });
      }
    });
  });
}
