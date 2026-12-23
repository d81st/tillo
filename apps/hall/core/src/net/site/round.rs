//! Один обмен с сайтом, по частям. Порядок: сначала деньги гостей — сайт узнаёт гостя раньше, чем видит его сессию с баланса, — а
//! статусы и балансы «на сейчас» последними.

use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::time::Duration;

use reqwest::Method;
use serde::Deserialize;
use serde::de::IgnoredAny;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::time::Instant;

use super::live::News;
use super::{Cloud, Trouble};
use crate::hall::{Note, PcStatus, Product, Queue, SiteBrand, SiteCredit, SiteKey, SiteLicense, SitePrices, SiteStaff, SiteTopup, TopupId, Verdict};
use crate::time::parse_iso;

/// Больше пачек за один обмен не шлём: остальное уйдёт следующим
const BATCHES: usize = 10;
/// Балансов за раз
const BALANCES: usize = 500;
/// Список оплаченных, когда ничего не ждём, — на случай пропущенной отметки
const PAID_IDLE: Duration = Duration::from_secs(5 * 60);
const PAID_LIVE: Duration = Duration::from_secs(60);

type Done = Result<(), Trouble>;

/// Что касса помнит между обменами
#[derive(Default)]
pub(super) struct Memory {
    heartbeat: Option<Instant>,
    credit: Option<Instant>,
    license: Option<Instant>,
    paid: Option<Instant>,
    /// Сколько оплаченных ждёт на сайте; пусто — сайт об этом не говорит, и спрашивать надо каждый раз
    paid_on_site: Option<i64>,
    /// Статусы и балансы, которые сайт уже знает
    statuses: String,
    balances: HashMap<String, i64>,
}

fn due(last: Option<Instant>, every: Duration) -> bool {
    last.is_none_or(|at| at.elapsed() >= every)
}

fn hash(text: &str) -> String {
    Sha256::digest(text).iter().map(|b| format!("{b:02x}")).collect()
}

/// Как `encodeURIComponent`
fn encoded(s: &str) -> String {
    let plain = |b: u8| b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b);
    s.bytes().map(|b| if plain(b) { char::from(b).to_string() } else { format!("%{b:02X}") }).collect()
}

struct Round<'a> {
    cloud: &'a Cloud,
    memory: &'a mut Memory,
    link: SiteKey,
    /// Первая беда: обмен из-за неё не прерывается, но кассир её видит
    trouble: Option<String>,
}

impl Cloud {
    pub(super) async fn round(&self, memory: &mut Memory, news: Option<News>) {
        let link = match self.link().await {
            Ok(link) => link,
            Err(_) => {
                self.0.key.send_replace(None);
                return;
            }
        };
        self.0.key.send_if_modified(|k| k.as_ref() != Some(&link.key) && k.replace(link.key.clone()) != Some(link.key.clone()));
        let mut round = Round { cloud: self, memory, link, trouble: None };
        let out = round.go(news).await;
        let trouble = match out {
            Ok(()) => round.trouble,
            Err(e) => {
                if matches!(e, Trouble::Revoked) {
                    self.0.key.send_replace(None);
                }
                Some(e.message())
            }
        };
        self.seen().last_error = trouble;
    }
}

impl Round<'_> {
    /// Часть обмена: её беда записывается, а остальные идут дальше. Останавливает обмен только то, после чего он бесполезен
    fn part(&mut self, done: Done) -> Done {
        match done {
            Err(e) if e.stops() => Err(e),
            Err(e) => {
                self.trouble.get_or_insert_with(|| e.message());
                Ok(())
            }
            Ok(()) => Ok(()),
        }
    }

    async fn go(&mut self, news: Option<News>) -> Done {
        if let Some(n) = news {
            self.news(n).await?;
        }
        let done = self.pcs().await;
        self.part(done)?;
        let done = self.paid_topups().await;
        self.part(done)?;
        for q in Queue::ALL {
            let done = self.upload(q).await;
            self.part(done)?;
        }
        let done = self.heartbeat().await;
        self.part(done)?;
        if self.trouble.is_none() {
            self.cloud.take(&self.link, |h, now| h.site_remember(Note::LastOkAt, Some(&now.to_string()))).await?;
        }
        Ok(())
    }

    async fn remember(&self, n: Note, value: String) -> Done {
        self.cloud.take(&self.link, move |h, _| h.site_remember(n, Some(&value))).await
    }

    /// Уже ли у кассы (или у сайта) эта версия
    async fn known(&self, n: Note, value: &str) -> Result<bool, Trouble> {
        let was = self.cloud.take(&self.link, move |h, _| h.site_note(n)).await?;
        Ok(was.as_deref() == Some(value))
    }

    /// Список компьютеров целиком — только когда он изменился
    async fn pcs(&mut self) -> Done {
        let pcs = self.cloud.take(&self.link, |h, now| h.map(now, |_| Default::default())).await?;
        let pcs: Vec<Value> = pcs.iter().map(|p| json!({ "extId": p.ext_id, "name": p.name, "zone": p.zone })).collect();
        let hash = hash(&json!(pcs).to_string());
        if self.known(Note::PcsHash, &hash).await? {
            return Ok(());
        }
        self.cloud.call::<IgnoredAny>(&self.link, Method::PUT, "/pcs", Some(json!({ "pcs": pcs })), Duration::MAX).await?;
        self.remember(Note::PcsHash, hash).await?;
        // Статусы новых компьютеров сайт должен узнать сразу, а не через минуту
        self.memory.heartbeat = None;
        Ok(())
    }

    async fn upload(&self, q: Queue) -> Done {
        let (path, name, _) = q.address();
        for _ in 0..BATCHES {
            let batch = self.cloud.take(&self.link, move |h, _| h.site_batch(q)).await?;
            if batch.is_empty() {
                break;
            }
            let verdict: Verdict = self.cloud.post(&self.link, path, json!({ name: batch })).await?;
            let silent = verdict.is_silent();
            self.cloud.take(&self.link, move |h, now| h.site_settle(now, q, &verdict)).await?;
            if silent {
                break;
            }
        }
        Ok(())
    }

    /// Оплаченные, но не зачисленные пополнения — на баланс. Список спрашиваем, только когда он может быть не пуст: гость стоит с
    /// открытым QR, сайт сказал «есть оплаченные» — или сайт об этом не сообщает; иначе изредка, для страховки
    async fn paid_topups(&mut self) -> Done {
        #[derive(Deserialize)]
        struct Topups {
            #[serde(default)]
            topups: Vec<SiteTopup>,
        }
        let waiting = !self.cloud.take(&self.link, |h, _| h.waiting_online()).await?.is_empty();
        let every = match (waiting, self.cloud.0.live.ready(&self.link.key)) {
            (false, _) => PAID_IDLE,
            (true, true) => PAID_LIVE,
            (true, false) => Duration::ZERO,
        };
        if self.memory.paid_on_site == Some(0) && !due(self.memory.paid, every) {
            return Ok(());
        }
        self.memory.paid = Some(Instant::now());
        let out: Topups = self.cloud.get(&self.link, "/online-topups").await?;
        // Всё оплаченное забрали — до следующей отметки ждать нечего
        self.memory.paid_on_site = self.memory.paid_on_site.map(|_| 0);
        for t in out.topups {
            let done = self.cloud.settle(&self.link, t).await;
            self.part(done)?;
        }
        // Заявки, у которых вышел срок: сайт скажет «expired», и касса перестанет их ждать
        let late = self
            .cloud
            .take(&self.link, |h, now| {
                let mut late = Vec::new();
                for id in h.waiting_online()?.into_iter().take(20) {
                    if h.online(id, now)?.expires_at.is_none_or(|at| at <= now) {
                        late.push(id);
                    }
                }
                Ok(late)
            })
            .await?;
        for id in late {
            let done = self.late_topup(id).await;
            self.part(done)?;
        }
        Ok(())
    }

    async fn late_topup(&self, id: TopupId) -> Done {
        match self.cloud.get(&self.link, &format!("/online-topups/{id}")).await {
            Ok(t) => self.cloud.settle(&self.link, t).await,
            // Сайт такой заявки не знает (её создавал прежний бизнес) — ждать по ней нечего
            Err(Trouble::Refused { status: 404, .. }) => self.cloud.take(&self.link, move |h, now| h.update_online(now, id, "expired")).await.map(drop),
            Err(e) => Err(e),
        }
    }

    /// Касса на связи, статусы, балансы, сверка часов: раз в минуту и сразу, как что-то изменилось
    async fn heartbeat(&mut self) -> Done {
        let kassa = self.cloud.0.kassa.clone();
        let (pcs, balances, prices) =
            self.cloud.take(&self.link, move |h, now| Ok((h.map(now, |id| kassa.presence(id))?, h.balances()?, h.local_prices()?))).await?;
        let status = |s| if s == PcStatus::Paused { PcStatus::Busy } else { s };
        let pcs: Vec<Value> = pcs.iter().map(|p| json!({ "extId": p.ext_id, "status": status(p.status) })).collect();
        let statuses = json!(pcs).to_string();
        // Балансы, которые изменились: пока гость играет с баланса, событий нет, и сайт показывал бы деньги, которых уже нет
        let changed: Vec<(String, i64)> = balances.into_iter().filter(|(id, b)| self.memory.balances.get(id) != Some(b)).take(BALANCES).collect();
        let force = self.cloud.0.force.swap(false, Ordering::Relaxed);
        // С постоянным подключением отметка нужна реже: о новом сайт скажет сам
        let every = self.cloud.0.options.heartbeat;
        let every = if self.cloud.0.live.ready(&self.link.key) { every * 8 / 5 } else { every };
        if !force && statuses == self.memory.statuses && changed.is_empty() && !due(self.memory.heartbeat, every) {
            return Ok(());
        }
        let guests: Vec<Value> = changed.iter().map(|(id, b)| json!({ "extId": id, "balance": b })).collect();
        let mut body = json!({ "pcs": pcs, "guests": guests });
        if !self.cloud.0.options.version.is_empty() {
            body["version"] = json!(self.cloud.0.options.version);
        }
        let prices_hash = hash(&prices.to_string());
        let tell_prices = !self.known(Note::PricesHash, &prices_hash).await?;
        if tell_prices {
            body["prices"] = prices;
        }
        let out: News = self.cloud.post(&self.link, "/heartbeat", body).await?;
        if tell_prices {
            self.remember(Note::PricesHash, prices_hash).await?;
        }
        self.memory.heartbeat = Some(Instant::now());
        self.memory.statuses = statuses;
        self.memory.balances.extend(changed);
        if let Some(server) = out.server_time.as_deref().and_then(parse_iso) {
            let skew = self.cloud.0.kassa.now() - server;
            self.cloud.seen().skew = Some(skew);
        }
        self.news(out).await?;
        self.license().await
    }

    /// Метки сайта → забрать то, что поменялось. Каждое — своей частью: непринятый прайс не мешает узнать об увольнении
    async fn news(&mut self, n: News) -> Done {
        if n.online.is_some() {
            self.cloud.seen().online = n.online;
        }
        if n.online_topups_paid.is_some() {
            self.memory.paid_on_site = n.online_topups_paid;
        }
        if n.credit {
            self.memory.credit = None;
        }
        let done = self.prices(n.prices_version.unwrap_or(0)).await;
        self.part(done)?;
        let done = self.products(n.products_hash).await;
        self.part(done)?;
        let done = self.staff(n.staff_hash).await;
        self.part(done)?;
        let done = self.brand(n.brand).await;
        self.part(done)?;
        self.credit().await
    }

    /// Прайс на сайте новее — забираем целиком
    async fn prices(&self, version: i64) -> Done {
        let was = self.cloud.take(&self.link, |h, _| h.site_note(Note::PricesVersion)).await?;
        if version <= was.and_then(|v| v.parse().ok()).unwrap_or(0) {
            return Ok(());
        }
        let p: SitePrices = self.cloud.get(&self.link, "/prices").await?;
        // Касса не приняла прайс — действующие цены остаются, причина видна в кассе
        self.cloud.take(&self.link, move |h, now| h.take_site_prices(now, &p)).await.map_err(|e| match e {
            Trouble::Own(why) => {
                Trouble::Refused { status: 0, code: String::new(), message: format!("Цены с сайта не применились: {why}") }
            }
            e => e,
        })
    }

    async fn products(&self, hash: Option<String>) -> Done {
        #[derive(Deserialize)]
        struct Products {
            #[serde(default)]
            products: Vec<Product>,
        }
        let Some(hash) = hash.filter(|h| !h.is_empty()) else { return Ok(()) };
        if self.known(Note::ProductsHash, &hash).await? {
            return Ok(());
        }
        let p: Products = self.cloud.get(&self.link, "/products").await?;
        self.cloud
            .take(&self.link, move |h, _| {
                h.apply_catalog(&p.products)?;
                h.site_remember(Note::ProductsHash, Some(&hash))
            })
            .await
    }

    /// Кого отключили или кто сменил пароль — касса больше не пускает
    async fn staff(&self, hash: Option<String>) -> Done {
        #[derive(Deserialize)]
        struct Staff {
            #[serde(default)]
            staff: Vec<SiteStaff>,
        }
        let Some(hash) = hash.filter(|h| !h.is_empty()) else { return Ok(()) };
        if self.known(Note::StaffHash, &hash).await? {
            return Ok(());
        }
        let s: Staff = self.cloud.get(&self.link, "/staff").await?;
        self.cloud
            .take(&self.link, move |h, _| {
                h.apply_site_staff(&s.staff)?;
                h.site_remember(Note::StaffHash, Some(&hash))
            })
            .await
    }

    /// Фирменный стиль на сайте сменили, подключили или отключили — экраны компьютеров перекрашиваются
    async fn brand(&self, mark: Option<String>) -> Done {
        #[derive(Deserialize)]
        struct Look {
            mark: String,
            brand: Option<SiteBrand>,
        }
        let Some(mark) = mark else { return Ok(()) };
        if self.cloud.take(&self.link, |h, _| h.brand_mark()).await? == mark {
            return Ok(());
        }
        if mark.is_empty() {
            return self.cloud.take(&self.link, |h, _| h.set_brand(None)).await;
        }
        let l: Look = self.cloud.get(&self.link, "/brand").await?;
        self.cloud.take(&self.link, move |h, _| h.set_brand(l.brand.as_ref().map(|b| (l.mark.as_str(), b)))).await
    }

    /// Лимиты долга по уровню доверия. Не получилось — действуют прежние, спросим в следующий раз
    async fn credit(&mut self) -> Done {
        #[derive(Deserialize)]
        struct Credit {
            #[serde(default)]
            guests: Vec<SiteCredit>,
        }
        if !due(self.memory.credit, self.cloud.0.options.credit) {
            return Ok(());
        }
        let done = async {
            let c: Credit = self.cloud.get(&self.link, "/credit").await?;
            self.cloud.take(&self.link, move |h, _| h.apply_site_credit(&c.guests)).await
        };
        match done.await {
            Ok(_) => self.memory.credit = Some(Instant::now()),
            Err(e) if e.stops() => return Err(e),
            Err(_) => {}
        }
        Ok(())
    }

    /// Лицензия — раз в полчаса. Не принята — остаётся прежняя, причину видно в её состоянии
    async fn license(&mut self) -> Done {
        let enabled = self.cloud.take(&self.link, |h, _| Ok(h.license_enabled())).await?;
        if !enabled || !due(self.memory.license, self.cloud.0.options.license) {
            return Ok(());
        }
        let path = format!("/license?machine={}", encoded(&self.cloud.0.options.machine));
        let l: SiteLicense = match self.cloud.get(&self.link, &path).await {
            Ok(l) => l,
            Err(e) if e.stops() => return Err(e),
            Err(_) => return Ok(()),
        };
        self.memory.license = Some(Instant::now());
        let error = match self.cloud.take(&self.link, move |h, now| h.take_license(now, &l)).await {
            Ok(()) => None,
            Err(e) if e.stops() => return Err(e),
            Err(e) => Some(e.message()),
        };
        self.cloud.seen().license_error = error;
        Ok(())
    }
}
