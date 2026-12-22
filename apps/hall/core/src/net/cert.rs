//! Собственный сертификат кассы. Создаётся один раз и лежит в базе: копия базы на другом компьютере сохраняет доверие
//! программ на ПК — они запомнили отпечаток. Запись та же, что у сервера на Node.js: сертификат одного годится другому.

use std::sync::Arc;

use rcgen::{CertificateParams, DnType, ExtendedKeyUsagePurpose, IsCa, KeyPair, KeyUsagePurpose, date_time_ymd};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use tokio_rustls::TlsAcceptor;
use tokio_rustls::rustls::pki_types::pem::PemObject;
use tokio_rustls::rustls::pki_types::{CertificateDer, PrivateKeyDer};
use tokio_rustls::rustls::{ServerConfig, crypto::ring};

use crate::errors::{Code, Error, Result};
use crate::hall::Hall;

#[derive(Serialize, Deserialize)]
struct Identity {
    key: String,
    cert: String,
}

/// Готовый к работе сертификат
#[derive(Clone)]
pub struct Tls {
    pub acceptor: TlsAcceptor,
    /// SHA-256 сертификата парами через двоеточие — так показывают браузеры и Windows
    pub fingerprint: String,
}

fn broken(what: impl std::fmt::Display) -> Error {
    Error::hall(Code::Cert, format!("Сертификат кассы не создан: {what}"))
}

impl Identity {
    fn new(club: &str) -> Result<Self> {
        let key = KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256).map_err(broken)?;
        let mut p = CertificateParams::new(vec!["localhost".to_owned(), "127.0.0.1".to_owned()]).map_err(broken)?;
        p.distinguished_name.push(DnType::CommonName, format!("Tillo Hall {club}").chars().take(60).collect::<String>());
        p.not_before = date_time_ymd(2025, 1, 1);
        p.not_after = date_time_ymd(2049, 12, 31);
        p.is_ca = IsCa::ExplicitNoCa;
        p.key_usages = vec![KeyUsagePurpose::DigitalSignature];
        p.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        let cert = p.self_signed(&key).map_err(broken)?;
        Ok(Self { key: key.serialize_pem(), cert: cert.pem() })
    }

    /// `None` — испорчен или ключ не от этого сертификата
    fn ready(&self) -> Option<Tls> {
        let cert = CertificateDer::from_pem_slice(self.cert.as_bytes()).ok()?;
        let key = PrivateKeyDer::from_pem_slice(self.key.as_bytes()).ok()?;
        let fingerprint = Sha256::digest(&cert).iter().map(|b| format!("{b:02X}")).collect::<Vec<_>>().join(":");
        #[expect(deprecated, reason = "постквантовые алгоритмы в локальной сети клуба не нужны, а сборка без них проще на Windows")]
        let config = ServerConfig::builder_with_provider(Arc::new(ring::default_provider()))
            .with_safe_default_protocol_versions()
            .ok()?
            .with_no_client_auth()
            .with_single_cert(vec![cert], key)
            .ok()?;
        Some(Tls { acceptor: TlsAcceptor::from(Arc::new(config)), fingerprint })
    }
}

/// Сертификат из базы; нет или испорчен — новый (компьютерам тогда придётся подключиться кодом)
pub fn tls(hall: &mut Hall) -> Result<Tls> {
    let stored = hall.identity()?.and_then(|v| serde_json::from_str::<Identity>(&v).ok());
    if let Some(ready) = stored.and_then(|i| i.ready()) {
        return Ok(ready);
    }
    let fresh = Identity::new(&hall.club_name()?)?;
    let ready = fresh.ready().ok_or_else(|| broken("ключ не подошёл"))?;
    hall.set_identity(&json!(fresh).to_string())?;
    Ok(ready)
}
