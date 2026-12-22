//! Включение компьютера по сети (Wake-on-LAN): шесть байт 0xFF и шестнадцать раз адрес платы, широковещательно, UDP, порт 9.

use std::net::{IpAddr, Ipv4Addr};

use if_addrs::{IfAddr, Interface, get_if_addrs};
use serde::Serialize;
use tokio::net::UdpSocket;

/// Адрес уже проверен залом: «AA:BB:CC:DD:EE:FF»
pub fn magic_packet(mac: &str) -> Option<[u8; 102]> {
    let mut packet = [0xff; 102];
    let mut bytes = [0u8; 6];
    let mut parts = mac.split(':');
    for b in &mut bytes {
        *b = u8::from_str_radix(parts.next()?, 16).ok()?;
    }
    for chunk in packet[6..].chunks_exact_mut(6) {
        chunk.copy_from_slice(&bytes);
    }
    parts.next().is_none().then_some(packet)
}

/// Широковещательные адреса всех сетей кассы и общий
pub fn targets() -> Vec<Ipv4Addr> {
    let mut out = vec![Ipv4Addr::BROADCAST];
    for i in get_if_addrs().unwrap_or_default() {
        if let IfAddr::V4(a) = i.addr {
            let to = Ipv4Addr::from_bits(a.ip.to_bits() | !a.netmask.to_bits());
            if !a.ip.is_loopback() && !out.contains(&to) {
                out.push(to);
            }
        }
    }
    out
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Adapter {
    pub name: String,
    pub address: Ipv4Addr,
    /// По имени: точнее система без особых прав не скажет
    pub wifi: bool,
}

/// Адреса кассы в сети клуба — по ним её видят компьютеры
pub fn adapters() -> Vec<Adapter> {
    let own = |i: Interface| match i.addr {
        IfAddr::V4(a) if !a.ip.is_loopback() && !a.ip.is_link_local() => {
            let name = i.name.to_lowercase();
            let wifi = ["wifi", "wi-fi", "wlan", "wireless", "беспровод"].iter().any(|w| name.contains(w));
            Some(Adapter { name: i.name, address: a.ip, wifi })
        }
        _ => None,
    };
    get_if_addrs().unwrap_or_default().into_iter().filter_map(own).collect()
}

/// Отправить во все сети. Возвращает, во сколько ушло
pub async fn send(mac: &str) -> usize {
    let (Some(packet), Ok(socket)) = (magic_packet(mac), UdpSocket::bind((IpAddr::V4(Ipv4Addr::UNSPECIFIED), 0)).await) else { return 0 };
    if socket.set_broadcast(true).is_err() {
        return 0;
    }
    let mut sent = 0;
    for to in targets() {
        sent += usize::from(socket.send_to(&packet, (to, 9)).await.is_ok());
    }
    sent
}
