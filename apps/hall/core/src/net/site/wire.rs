//! Как касса говорит с сайтом: обычный запрос и шифрование для обоих путей. Доверие сертификату — по хранилищу системы:
//! антивирус, который проверяет HTTPS, ставит туда свой, и со списком, вшитым в программу, связи на таком компьютере не было бы.

use std::sync::Arc;
use std::time::Duration;

use reqwest::{Client, Method, Url, redirect};
use rustls_platform_verifier::BuilderVerifierExt;
use serde_json::Value;
use tokio_rustls::rustls::{ClientConfig, crypto::ring};

use crate::errors::{Code, Error, Result};

/// Больше сайт не присылает
const ANSWER_MAX: usize = 8 * 1024 * 1024;

/// Ответ сайта, каким бы путём он ни пришёл
#[derive(Debug, Clone)]
pub struct Heard {
    pub status: u16,
    pub data: Value,
}

#[derive(Clone)]
pub struct Wire {
    http: Client,
    pub tls: Arc<ClientConfig>,
    /// `https://сайт`, без пути
    pub origin: String,
}

fn broken(what: impl std::fmt::Display) -> Error {
    Error::hall(Code::Cloud, format!("Связь с сайтом не настроена: {what}"))
}

impl Wire {
    pub fn new(site: &str) -> Result<Self> {
        let url = Url::parse(site).map_err(broken)?;
        // Ключ кассы открытым каналом не шлём: в сети клуба его подслушал бы любой гость
        let here = matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
        if url.scheme() != "https" && !(url.scheme() == "http" && here) {
            return Err(broken("адрес сайта должен начинаться с https://"));
        }
        #[expect(deprecated, reason = "как в cert.rs: сборка без постквантовых алгоритмов проще на Windows")]
        let provider = ring::default_provider();
        let mut tls = ClientConfig::builder_with_provider(Arc::new(provider))
            .with_safe_default_protocol_versions()
            .map_err(broken)?
            .with_platform_verifier()
            .map_err(broken)?
            .with_no_client_auth();
        tls.alpn_protocols = vec![b"http/1.1".to_vec()];
        let http = Client::builder()
            .tls_backend_preconfigured(tls.clone())
            .connect_timeout(Duration::from_secs(15))
            // Ключ — только нашему сайту, а не туда, куда он перенаправит
            .redirect(redirect::Policy::none())
            .no_proxy()
            .build()
            .map_err(broken)?;
        Ok(Self { http, tls: Arc::new(tls), origin: url.origin().ascii_serialization() })
    }

    /// Обычный запрос. `None` — связи нет
    pub async fn ask(&self, method: Method, path: &str, body: Option<&Value>, key: Option<&str>, within: Duration) -> Option<Heard> {
        let mut req = self.http.request(method, format!("{}/api/club-app{path}", self.origin)).timeout(within);
        if let Some(key) = key {
            req = req.header("X-App-Key", key);
        }
        if let Some(body) = body {
            req = req.json(body);
        }
        let mut res = req.send().await.ok()?;
        let status = res.status().as_u16();
        let mut raw = Vec::new();
        while let Some(part) = res.chunk().await.ok()? {
            if raw.len() + part.len() > ANSWER_MAX {
                return None;
            }
            raw.extend_from_slice(&part);
        }
        Some(Heard { status, data: serde_json::from_slice(&raw).unwrap_or(Value::Null) })
    }
}
