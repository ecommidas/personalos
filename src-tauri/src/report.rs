//! Tổng hợp dữ liệu theo ngày: tổng thời gian, phân bổ theo nhóm, và các khối
//! hoạt động đã gộp (dùng cho thanh hoạt động và Dòng thời gian).
use crate::{
    agent::{lock_db, Shared},
    classifier::{load_categories, Category, Classifier},
    db, urlutil,
};
use chrono::{Duration, Local, NaiveTime};
use rusqlite::Connection;
use serde::Serialize;
use std::collections::HashMap;

const UNCAT_NAME: &str = "Chưa phân loại";
const UNCAT_COLOR: &str = "#9aa7a3";

#[derive(Serialize, Clone)]
pub struct CatTotal {
    pub category_id: Option<String>,
    pub name: String,
    pub color: String,
    pub kind: String,
    pub ms: i64,
}

#[derive(Serialize, Clone)]
pub struct Block {
    pub start_ms: i64,
    pub end_ms: i64,
    pub active_ms: i64,
    pub app_name: String,
    pub title: String,
    pub url: Option<String>,
    pub domain: Option<String>,
    /// Id các đoạn thô tạo nên dòng này (dùng khi sửa phân loại tay).
    pub ids: Vec<String>,
    pub category_id: Option<String>,
    pub category_name: String,
    pub color: String,
    pub kind: String,
}

#[derive(Serialize)]
pub struct SiteTotal {
    pub domain: String,
    pub ms: i64,
    pub color: String,
}

#[derive(Serialize)]
pub struct Day {
    pub day_start_ms: i64,
    pub day_end_ms: i64,
    pub total_ms: i64,
    pub prev_total_ms: i64,
    pub by_category: Vec<CatTotal>,
    pub top_sites: Vec<SiteTotal>,
    pub blocks: Vec<Block>,
}

pub struct Seg {
    pub id: String,
    pub app: String,
    pub title: String,
    pub url: Option<String>,
    pub start: i64,
    pub end: i64,
    pub cat: Option<String>,
    /// Nhóm do người dùng chọn tay cho riêng hoạt động này (ưu tiên cao nhất).
    pub forced: bool,
}

/// Mốc 00:00 theo giờ máy của ngày (hôm nay + offset) và của ngày kế tiếp.
pub fn day_bounds(offset: i32) -> (i64, i64) {
    let date = Local::now().date_naive() + Duration::days(offset as i64);
    let ms = |d: chrono::NaiveDate| {
        d.and_time(NaiveTime::MIN)
            .and_local_timezone(Local)
            .earliest()
            .map(|t| t.timestamp_millis())
            .unwrap_or(0)
    };
    (ms(date), ms(date + Duration::days(1)))
}

fn is_ignored(ignore: &[String], app: &str) -> bool {
    ignore.iter().any(|a| a.eq_ignore_ascii_case(app))
}

/// Đọc các đoạn thô trong khoảng thời gian (chưa phân loại), có kèm nhóm chọn tay nếu có.
pub fn load_raw(conn: &Connection, from: i64, to: i64, ignore: &[String]) -> Vec<Seg> {
    let mut out = Vec::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT l.id, l.app_name, l.window_title, l.url, l.start_ms, l.end_ms, c.category_id
         FROM activity_logs l
         LEFT JOIN activity_classifications c ON c.activity_id = l.id AND c.source = 'user'
         WHERE l.end_ms > ?1 AND l.start_ms < ?2 ORDER BY l.start_ms ASC",
    ) else {
        return out;
    };
    let Ok(rows) = stmt.query_map([from, to], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, Option<String>>(3)?,
            r.get::<_, i64>(4)?,
            r.get::<_, i64>(5)?,
            r.get::<_, Option<String>>(6)?,
        ))
    }) else {
        return out;
    };
    for (id, app, title, url, s, e, forced_cat) in rows.flatten() {
        if is_ignored(ignore, &app) {
            continue;
        }
        let (start, end) = (s.max(from), e.min(to));
        if end <= start {
            continue;
        }
        let forced = forced_cat.is_some();
        out.push(Seg { id, app, title, url, start, end, cat: forced_cat, forced });
    }
    out
}

/// Đọc và phân loại: nhóm chọn tay > quy tắc.
pub fn load_segments(conn: &Connection, from: i64, to: i64, ignore: &[String], clf: &Classifier) -> Vec<Seg> {
    let mut segs = load_raw(conn, from, to, ignore);
    for s in segs.iter_mut() {
        if !s.forced {
            s.cat = clf.classify(&s.app, &s.title, s.url.as_deref());
        }
    }
    segs
}

pub fn total_ms(conn: &Connection, from: i64, to: i64, ignore: &[String]) -> i64 {
    let Ok(mut stmt) = conn.prepare(
        "SELECT app_name, start_ms, end_ms FROM activity_logs WHERE end_ms > ?1 AND start_ms < ?2",
    ) else {
        return 0;
    };
    let Ok(rows) = stmt.query_map([from, to], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?))
    }) else {
        return 0;
    };
    rows.flatten()
        .filter(|(app, _, _)| !is_ignored(ignore, app))
        .map(|(_, s, e)| (e.min(to) - s.max(from)).max(0))
        .sum()
}

fn title_key(t: &str) -> String {
    // Bỏ số thông báo ở đầu tiêu đề: "(3) Home / X" và "Home / X" là cùng một trang.
    let t = t.trim_start();
    if let Some(rest) = t.strip_prefix('(') {
        if let Some(i) = rest.find(')') {
            if i > 0 && rest[..i].chars().all(|c| c.is_ascii_digit()) {
                return rest[i + 1..].trim_start().to_string();
            }
        }
    }
    t.to_string()
}

struct B {
    key: String,
    start: i64,
    end: i64,
    active: i64,
    app: String,
    cat: Option<String>,
    titles: HashMap<String, i64>,
    url: Option<String>,
    ids: Vec<String>,
}

/// Mỗi URL là một lần ghi nhận riêng: chỉ nối các đoạn liên tiếp (cách nhau <= merge_gap)
/// của cùng ứng dụng + cùng URL + cùng nhóm. Đổi URL luôn tạo dòng mới, kể cả cùng website.
/// Cửa sổ không có URL (ứng dụng thường) được nối theo ứng dụng + tiêu đề.
pub fn build_blocks(segs: &[Seg], merge_gap_ms: i64, cats: &HashMap<String, Category>) -> Vec<Block> {
    let mut bs: Vec<B> = Vec::new();
    for s in segs {
        let dur = s.end - s.start;
        let key = match &s.url {
            Some(u) => format!("u:{u}"),
            None => format!("t:{}", title_key(&s.title)),
        };
        let mut merged = false;
        if let Some(p) = bs.last_mut() {
            if p.app == s.app && p.cat == s.cat && p.key == key && s.start - p.end <= merge_gap_ms {
                p.end = p.end.max(s.end);
                p.active += dur;
                *p.titles.entry(s.title.clone()).or_insert(0) += dur;
                p.ids.push(s.id.clone());
                merged = true;
            }
        }
        if !merged {
            let mut titles = HashMap::new();
            titles.insert(s.title.clone(), dur);
            bs.push(B {
                key,
                start: s.start,
                end: s.end,
                active: dur,
                app: s.app.clone(),
                cat: s.cat.clone(),
                titles,
                url: s.url.clone(),
                ids: vec![s.id.clone()],
            });
        }
    }
    bs.into_iter()
        .map(|b| {
            let title = b
                .titles
                .iter()
                .max_by(|a, c| a.1.cmp(c.1).then_with(|| c.0.cmp(a.0)))
                .map(|(t, _)| t.clone())
                .unwrap_or_default();
            let domain = b.url.as_deref().and_then(urlutil::domain_of);
            let (name, color, kind) = cat_info(&b.cat, cats);
            Block {
                start_ms: b.start,
                end_ms: b.end,
                active_ms: b.active,
                app_name: b.app,
                title,
                url: b.url,
                domain,
                ids: b.ids,
                category_id: b.cat,
                category_name: name,
                color,
                kind,
            }
        })
        .collect()
}

fn cat_info(cat: &Option<String>, cats: &HashMap<String, Category>) -> (String, String, String) {
    match cat.as_ref().and_then(|id| cats.get(id)) {
        Some(c) => (c.name.clone(), c.color.clone(), c.kind.clone()),
        None => (UNCAT_NAME.to_string(), UNCAT_COLOR.to_string(), "neutral".to_string()),
    }
}

pub fn build_day(sh: &Shared, offset: i32) -> Day {
    let (from, to) = day_bounds(offset);
    let conn = lock_db(sh);
    let clf = Classifier::load(&conn);
    let cat_list = load_categories(&conn);
    let cats: HashMap<String, Category> = cat_list.iter().map(|c| (c.id.clone(), c.clone())).collect();
    let ignore = &sh.settings.ignore_apps;

    let segs = load_segments(&conn, from, to, ignore, &clf);

    let mut sums: HashMap<Option<String>, i64> = HashMap::new();
    let mut total = 0;
    for s in &segs {
        let d = s.end - s.start;
        total += d;
        *sums.entry(s.cat.clone()).or_insert(0) += d;
    }
    let mut by_category: Vec<CatTotal> = sums
        .into_iter()
        .map(|(cid, ms)| {
            let (name, color, kind) = cat_info(&cid, &cats);
            CatTotal { category_id: cid, name, color, kind, ms }
        })
        .collect();
    by_category.sort_by(|a, b| b.ms.cmp(&a.ms));

    // Website dùng nhiều nhất (theo tên miền), màu theo nhóm chiếm nhiều thời gian nhất của site đó.
    let mut sites: HashMap<String, (i64, HashMap<Option<String>, i64>)> = HashMap::new();
    for s in &segs {
        if let Some(d) = s.url.as_deref().and_then(urlutil::domain_of) {
            let e = sites.entry(d).or_insert_with(|| (0, HashMap::new()));
            let dur = s.end - s.start;
            e.0 += dur;
            *e.1.entry(s.cat.clone()).or_insert(0) += dur;
        }
    }
    let mut top_sites: Vec<SiteTotal> = sites
        .into_iter()
        .map(|(domain, (ms, by_cat))| {
            let top_cat = by_cat.into_iter().max_by_key(|(_, v)| *v).map(|(k, _)| k).unwrap_or(None);
            let (_, color, _) = cat_info(&top_cat, &cats);
            SiteTotal { domain, ms, color }
        })
        .collect();
    top_sites.sort_by(|a, b| b.ms.cmp(&a.ms).then_with(|| a.domain.cmp(&b.domain)));
    top_sites.truncate(8);

    // So sánh với ngày trước: nếu đang xem hôm nay thì chỉ lấy tới cùng giờ trong ngày.
    let (prev_from, prev_full_end) = day_bounds(offset - 1);
    let prev_to = if offset == 0 {
        (prev_from + (db::now_ms() - from)).min(prev_full_end)
    } else {
        prev_full_end
    };
    let prev_total_ms = total_ms(&conn, prev_from, prev_to, ignore);

    let blocks = build_blocks(&segs, (sh.settings.merge_gap_secs * 1000) as i64, &cats);

    Day { day_start_ms: from, day_end_ms: to, total_ms: total, prev_total_ms, by_category, top_sites, blocks }
}

/// Nhóm hiện tại của cửa sổ đang mở (cho thẻ "Đang làm").
pub fn current_category_name(sh: &Shared, app: &str, title: &str, url: Option<&str>) -> Option<String> {
    let conn = lock_db(sh);
    let clf = Classifier::load(&conn);
    let id = clf.classify(app, title, url)?;
    load_categories(&conn).into_iter().find(|c| c.id == id).map(|c| c.name)
}
