//! Поиск кассы в сети: программа ПК шлёт широковещательно «TILLO-HALL?», касса отвечает портом и названием клуба. Найти —
//! не значит войти: дальше нужен код. Ответов — не больше двадцати в секунду, чтобы кассой нельзя было засорять сеть.

use std::net::{Ipv4Addr, SocketAddr};
use std::time::Duration;

use serde_json::json;
use tokio::net::UdpSocket;
use tokio::time::Instant;

use super::kassa::Kassa;
use crate::hall::new_ext_id;

pub const PORT: u16 = 4791;
const ASK: &[u8] = b"TILLO-HALL?";
const PER_SECOND: u32 = 20;

pub struct Discovery {
    socket: UdpSocket,
    /// Номер этого запуска: у кассы бывает несколько сетей, и ответ приходит с каждого адреса
    id: String,
}

impl Discovery {
    pub async fn bind(port: u16) -> std::io::Result<Self> {
        Ok(Self { socket: UdpSocket::bind((Ipv4Addr::UNSPECIFIED, port)).await?, id: new_ext_id() })
    }

    pub fn port(&self) -> std::io::Result<u16> {
        self.socket.local_addr().map(|a| a.port())
    }

    /// Отвечать, пока касса работает. `port` — где её слушать
    pub async fn answer(self, kassa: Kassa, port: u16) {
        let mut buf = [0u8; 65];
        let (mut since, mut replies) = (Instant::now(), 0);
        loop {
            // Пакет длиннее буфера Windows отдаёт ошибкой, Linux — обрезанным: ни то, ни другое не наш вопрос
            let Ok((n, from)) = self.socket.recv_from(&mut buf).await else { continue };
            if n > 64 || buf[..n].trim_ascii() != ASK {
                continue;
            }
            if since.elapsed() > Duration::from_secs(1) {
                (since, replies) = (Instant::now(), 0);
            }
            replies += 1;
            if replies > PER_SECOND {
                continue;
            }
            match kassa.hall.ask(|h, _| Ok((h.club_name()?, h.hall_id()?))).await {
                Ok((club, hall)) => self.reply(from, port, &club, &hall).await,
                Err(_) => return,
            }
        }
    }

    async fn reply(&self, to: SocketAddr, port: u16, club: &str, hall: &str) {
        let text = json!({ "t": "tillo-hall", "v": 1, "port": port, "club": club, "id": self.id, "hall": hall }).to_string();
        drop(self.socket.send_to(text.as_bytes(), to).await);
    }
}
