//! Бар: каталог приходит с сайта, продажа — и без интернета. С баланса — только деньгами: бонус тратится на время.

use std::collections::HashMap;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use serde_json::json;

use super::guests::guest;
use super::ids::{GuestId, ProductId, SaleId, SessionId};
use super::money::{Of, Payment, Way, record};
use super::shifts::require_shift;
use super::wallet::{Entry, Kind, post};
use super::{About, By, Hall, all, cut, log, new_ext_id, new_id, one, run};
use crate::errors::{Code, Error, Result};

const MAX_QTY: i64 = 99;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Product {
    pub id: ProductId,
    pub name: String,
    pub price: i64,
    pub category: String,
    /// Учитывается ли остаток; нет — продаётся без ограничений
    pub track_stock: bool,
    pub stock: i64,
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub product_id: ProductId,
    pub qty: i64,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct NewSale {
    pub items: Vec<Item>,
    pub payment: Payment,
    /// К какой сессии покупка: в чеке будут компьютер и гость
    pub session_id: Option<SessionId>,
    pub guest_id: Option<GuestId>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleItem {
    pub product_id: ProductId,
    pub name: String,
    pub price: i64,
    pub qty: i64,
    pub amount: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleView {
    pub id: SaleId,
    pub ext_id: String,
    pub at: i64,
    pub total: i64,
    #[serde(flatten)]
    pub payment: Payment,
    pub guest_name: String,
    pub pc_name: String,
    pub operator: String,
    pub items: Vec<SaleItem>,
    pub synced: bool,
    pub sync_error: Option<String>,
}

fn products(c: &Connection) -> Result<Vec<Product>> {
    all(c, "SELECT id, name, price, category, track_stock, stock FROM bar_products WHERE active = 1 ORDER BY category, sort, name", [], |r| {
        Ok(Product { id: r.get(0)?, name: r.get(1)?, price: r.get(2)?, category: r.get(3)?, track_stock: r.get(4)?, stock: r.get(5)? })
    })
}

fn view(c: &Connection, id: SaleId) -> Result<SaleView> {
    let items = all(c, "SELECT product_id, name, price, qty FROM bar_items WHERE sale_id = ?1 ORDER BY id", [id], |r| {
        let (price, qty): (i64, i64) = (r.get(2)?, r.get(3)?);
        Ok(SaleItem { product_id: r.get(0)?, name: r.get(1)?, price, qty, amount: price * qty })
    })?;
    let sql =
        "SELECT ext_id, at, total, cash, card, other, balance, guest_name, pc_name, operator, synced_at IS NOT NULL, sync_error FROM bar_sales WHERE id = ?1";
    one(c, sql, [id], |r| {
        Ok(SaleView {
            id,
            ext_id: r.get(0)?,
            at: r.get(1)?,
            total: r.get(2)?,
            payment: Payment { cash: r.get(3)?, card: r.get(4)?, other: r.get(5)?, balance: r.get(6)? },
            guest_name: r.get(7)?,
            pc_name: r.get(8)?,
            operator: r.get(9)?,
            synced: r.get(10)?,
            sync_error: r.get(11)?,
            items,
        })
    })?
    .ok_or_else(|| Error::hall(Code::NotFound, "Продажа не найдена"))
}

/// Корзина по каталогу: цена — кассы, а не кассира; больше, чем есть на баре, не продать
fn basket(c: &Connection, items: &[Item]) -> Result<Vec<(Product, i64)>> {
    if items.is_empty() {
        return Err(Error::hall(Code::Validation, "Корзина пуста"));
    }
    let mut qty: Vec<(ProductId, i64)> = Vec::new();
    for i in items {
        if i.qty < 1 {
            return Err(Error::hall(Code::Validation, "Количество — целое число от 1"));
        }
        match qty.iter_mut().find(|q| q.0 == i.product_id) {
            Some(q) => q.1 += i.qty,
            None => qty.push((i.product_id, i.qty)),
        }
    }
    let catalog = products(c)?;
    qty.into_iter()
        .map(|(id, n)| {
            let p = catalog.iter().find(|p| p.id == id).ok_or_else(|| Error::hall(Code::NotFound, "Товара нет в каталоге — обновите список товаров"))?;
            if n > MAX_QTY {
                return Err(Error::hall(Code::Validation, format!("«{}»: не больше {MAX_QTY} шт за раз", p.name)));
            }
            if p.track_stock && p.stock < n {
                let left = if p.stock <= 0 { "на баре нет".to_owned() } else { format!("на баре только {} шт", p.stock) };
                return Err(Error::hall(Code::OutOfStock, format!("«{}»: {left}", p.name)));
            }
            Ok((p.clone(), n))
        })
        .collect()
}

impl Hall {
    /// Каталог с сайта целиком. Из остатка сайта вычитается проданное здесь, о чём сайт ещё не знает
    pub fn apply_catalog(&mut self, list: &[Product]) -> Result<()> {
        self.write(|c| {
            let pending: HashMap<ProductId, i64> = all(
                c,
                "SELECT i.product_id, SUM(i.qty) FROM bar_sales s CROSS JOIN bar_items i ON i.sale_id = s.id WHERE s.synced_at IS NULL GROUP BY i.product_id",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?
            .into_iter()
            .collect();
            run(c, "UPDATE bar_products SET active = 0", [])?;
            for (sort, p) in (0i64..).zip(list) {
                run(
                    c,
                    "INSERT INTO bar_products (id, name, price, category, track_stock, stock, active, sort) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7)
                     ON CONFLICT (id) DO UPDATE SET name = excluded.name, price = excluded.price, category = excluded.category,
                       track_stock = excluded.track_stock, stock = excluded.stock, active = 1, sort = excluded.sort",
                    (p.id, cut(&p.name, 80), p.price, cut(&p.category, 40), p.track_stock, p.stock - pending.get(&p.id).unwrap_or(&0), sort),
                )?;
            }
            Ok(((), vec![]))
        })
    }

    pub fn sell(&mut self, by: By, i: &NewSale) -> Result<SaleView> {
        self.write(|c| {
            let lines = basket(c, &i.items)?;
            let total: i64 = lines.iter().map(|(p, n)| p.price * n).sum();
            let pay = &i.payment;
            if [pay.cash, pay.card, pay.other, pay.balance].iter().any(|v| *v < 0) {
                return Err(Error::hall(Code::Validation, "Суммы оплаты — целые неотрицательные числа"));
            }
            if pay.total() != total {
                return Err(Error::hall(Code::PaymentMismatch, format!("К оплате {total} сум — сумма оплаты не совпадает")));
            }
            let session: Option<(String, Option<GuestId>, String)> = match i.session_id {
                Some(id) => Some(
                    one(c, "SELECT pc_name, guest_id, guest_name FROM sessions WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                        .ok_or_else(|| Error::hall(Code::NotFound, "Сессия не найдена"))?,
                ),
                None => None,
            };
            let guest_id = i.guest_id.or(session.as_ref().and_then(|s| s.1));
            let buyer = guest_id.map(|id| guest(c, id, by.now)).transpose()?;
            if pay.balance > 0 {
                let Some(g) = &buyer else {
                    return Err(Error::hall(Code::Validation, "С баланса платит только гость с аккаунтом"));
                };
                if !g.active {
                    return Err(Error::hall(Code::GuestOff, format!("Аккаунт гостя «{}» закрыт", g.name)));
                }
                if g.money() < pay.balance {
                    return Err(Error::hall(Code::NoBalance, format!("На балансе деньгами {} сум — бонус тратится только на время", g.money())));
                }
            }
            let shift = require_shift(c)?;
            let (pc_name, _, seated) = session.unwrap_or_default();
            let name = buyer.map_or(seated, |g| g.name);
            run(
                c,
                "INSERT INTO bar_sales (ext_id, at, shift_id, session_id, guest_id, guest_name, pc_name, total, cash, card, other, balance, operator)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)",
                (new_ext_id(), by.now, shift, i.session_id, guest_id, name, pc_name, total, pay.cash, pay.card, pay.other, pay.balance, by.operator),
            )?;
            let id = new_id(c);
            for (p, n) in &lines {
                run(c, "INSERT INTO bar_items (sale_id, product_id, name, price, qty) VALUES (?1, ?2, ?3, ?4, ?5)", (id, p.id, &p.name, p.price, n))?;
                if p.track_stock {
                    run(c, "UPDATE bar_products SET stock = stock - ?1 WHERE id = ?2", (n, p.id))?;
                }
            }
            record(c, shift, Of::Bar(id), pay, by, Way::Sale)?;
            if let Some(g) = guest_id.filter(|_| pay.balance > 0) {
                post(c, by, g, Kind::Spend, -pay.balance, &Entry { shift: Some(shift), note: "Бар", ..Entry::default() })?;
            }
            let items: Vec<String> = lines.iter().map(|(p, n)| format!("{} × {n}", p.name)).collect();
            log(c, by, "bar.sale", About { pc: None, session: i.session_id }, &json!({ "total": total, "items": items }))?;
            Ok((view(c, id)?, vec![]))
        })
    }

    pub fn products(&self) -> Result<Vec<Product>> {
        products(self.read())
    }

    /// Последние продажи — новые сверху
    pub fn sales(&self, limit: i64) -> Result<Vec<SaleView>> {
        let c = self.read();
        all(c, "SELECT id FROM bar_sales ORDER BY id DESC LIMIT ?1", [limit], |r| r.get(0))?.into_iter().map(|id| view(c, id)).collect()
    }
}
