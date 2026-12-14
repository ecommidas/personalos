//! Dữ liệu iPhone nhập theo ngày (tay hoặc đọc từ ảnh Screen Time): thời gian dùng từng ứng dụng,
//! phân loại bằng chính hệ quy tắc/danh mục của Windows, tổng quan, báo cáo và mục tiêu riêng cho iOS.
use crate::{
    agent::{lock_db, Shared},
    classifier::{load_categories, Category, Classifier},
    db,
    planner::{self, GoalRow},
    report::CatTotal,
};
use chrono::{Datelike, Duration, Local, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

const MIN_MS: i64 = 60_000;
const UNCAT_COLOR: &str = "#9aa7a3";

#[derive(Serialize, Deserialize, Clone)]
pub struct IosAppIn {
    pub name: String,
    pub minutes: i64,
}

#[derive(Deserialize)]
pub struct IosDayInput {
    pub day: String,
    /// Tổng thời gian màn hình của cả ngày (có thể lớn hơn tổng các ứng dụng liệt kê). Bỏ trống = tổng các ứng dụng.
    pub total_minutes: Option<i64>,
    pub apps: Vec<IosAppIn>,
    /// "manual" | "image"
    pub source: Option<String>,
}

#[derive(Serialize)]
pub struct IosSaved {
    pub day: String,
    pub has_data: bool,
    pub total_minutes: i64,
    pub apps: Vec<IosAppIn>,
}

fn valid_day(d: &str) -> Result<NaiveDate, String> {
    NaiveDate::parse_from_str(d, "%Y-%m-%d").map_err(|_| "Ngày không hợp lệ (cần dạng YYYY-MM-DD)".to_string())
}

fn load_apps(conn: &Connection, day: &str) -> Vec<IosAppIn> {
    let mut out = Vec::new();
    if let Ok(mut st) = conn.prepare("SELECT app_name, minutes FROM ios_usage WHERE day=?1 AND deleted=0 ORDER BY minutes DESC, app_name ASC") {
        if let Ok(rows) = st.query_map([day], |r| Ok(IosAppIn { name: r.get(0)?, minutes: r.get(1)? })) {
            out.extend(rows.flatten());
        }
    }
    out
}

fn saved_total(conn: &Connection, day: &str) -> Option<i64> {
    conn.query_row("SELECT total_minutes FROM ios_days WHERE day=?1", [day], |r| r.get(0)).optional().ok().flatten()
}

pub fn get_saved(sh: &Shared, day: &str) -> Result<IosSaved, String> {
    valid_day(day)?;
    let conn = lock_db(sh);
    let apps = load_apps(&conn, day);
    let total = saved_total(&conn, day);
    Ok(IosSaved { day: day.to_string(), has_data: total.is_some() || !apps.is_empty(), total_minutes: total.unwrap_or_else(|| apps.iter().map(|a| a.minutes).sum()), apps })
}

/// Lưu cả ngày: thay thế toàn bộ dữ liệu cũ của ngày đó (nhập lại không bị cộng trùng).
pub fn save_day(sh: &Shared, input: IosDayInput) -> Result<String, String> {
    let date = valid_day(&input.day)?;
    if date > Local::now().date_naive() + Duration::days(1) {
        return Err("Không nhập được dữ liệu cho ngày trong tương lai".into());
    }
    // Gộp ứng dụng trùng tên (không phân biệt hoa thường), bỏ dòng rỗng hoặc 0 phút.
    let mut merged: Vec<IosAppIn> = Vec::new();
    for a in &input.apps {
        let name = a.name.trim().chars().take(80).collect::<String>();
        if name.is_empty() || a.minutes <= 0 {
            continue;
        }
        if a.minutes > 1440 {
            return Err(format!("“{name}”: {} phút vượt quá một ngày", a.minutes));
        }
        match merged.iter_mut().find(|m| m.name.eq_ignore_ascii_case(&name)) {
            Some(m) => m.minutes += a.minutes,
            None => merged.push(IosAppIn { name, minutes: a.minutes }),
        }
    }
    let sum: i64 = merged.iter().map(|a| a.minutes).sum();
    let total = input.total_minutes.unwrap_or(sum).max(sum);
    if total > 1440 {
        return Err("Tổng thời gian trong một ngày không thể vượt 24 giờ".into());
    }
    if total == 0 {
        return Err("Chưa có số liệu nào để lưu".into());
    }
    let source = if input.source.as_deref() == Some("image") { "image" } else { "manual" };
    let conn = lock_db(sh);
    let now = db::now_ms();
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute("UPDATE ios_usage SET deleted=1, updated_at=?1 WHERE day=?2 AND deleted=0", params![now, input.day])
        .map_err(|e| e.to_string())?;
    for a in &merged {
        tx.execute(
            "INSERT INTO ios_usage(id,device_id,day,app_name,minutes,source,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?7)",
            params![uuid::Uuid::new_v4().to_string(), sh.device_id, input.day, a.name, a.minutes, source, now],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "INSERT INTO ios_days(day,total_minutes,updated_at) VALUES(?1,?2,?3)
         ON CONFLICT(day) DO UPDATE SET total_minutes=excluded.total_minutes, updated_at=excluded.updated_at",
        params![input.day, total, now],
    )
    .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(format!("Đã lưu ngày {}: {} ứng dụng, tổng {} phút", input.day, merged.len(), total))
}

pub fn delete_day(sh: &Shared, day: &str) -> Result<(), String> {
    valid_day(day)?;
    let conn = lock_db(sh);
    let now = db::now_ms();
    conn.execute("UPDATE ios_usage SET deleted=1, updated_at=?1 WHERE day=?2 AND deleted=0", params![now, day]).map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM ios_days WHERE day=?1", [day]).map_err(|e| e.to_string())?;
    Ok(())
}

// ------------------------------------------------------------------ Tổng quan ngày

#[derive(Serialize)]
pub struct IosApp {
    pub name: String,
    pub ms: i64,
    pub category_id: Option<String>,
    pub category_name: String,
    pub color: String,
    pub kind: String,
}

#[derive(Serialize)]
pub struct IosDay {
    pub date: String,
    pub has_data: bool,
    pub total_ms: i64,
    pub apps_ms: i64,
    pub unknown_ms: i64,
    pub distraction_ms: i64,
    pub prev_has_data: bool,
    pub prev_total_ms: i64,
    pub by_category: Vec<CatTotal>,
    pub apps: Vec<IosApp>,
    pub goals: Vec<GoalRow>,
    pub goal_percent: Option<f64>,
}

fn cat_info(cid: &Option<String>, cats: &HashMap<String, Category>) -> (String, String, String) {
    match cid.as_ref().and_then(|id| cats.get(id)) {
        Some(c) => (c.name.clone(), c.color.clone(), c.kind.clone()),
        None => ("Chưa phân loại".to_string(), UNCAT_COLOR.to_string(), "neutral".to_string()),
    }
}

/// Tổng ms theo nhóm của các ứng dụng iOS trong khoảng ngày [from, to] (YYYY-MM-DD).
fn category_ms(conn: &Connection, clf: &Classifier, from: &str, to: &str) -> HashMap<Option<String>, i64> {
    let mut m = HashMap::new();
    if let Ok(mut st) = conn.prepare("SELECT app_name, SUM(minutes) FROM ios_usage WHERE day BETWEEN ?1 AND ?2 AND deleted=0 GROUP BY lower(app_name)") {
        if let Ok(rows) = st.query_map([from, to], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))) {
            for (name, minutes) in rows.flatten() {
                *m.entry(clf.classify(&name, "", None)).or_insert(0) += minutes * MIN_MS;
            }
        }
    }
    m
}

pub fn build_day(sh: &Shared, offset: i32) -> IosDay {
    let date = planner::date_string(offset);
    let prev_date = planner::date_string(offset - 1);
    let conn = lock_db(sh);
    let clf = Classifier::load(&conn);
    let cats: HashMap<String, Category> = load_categories(&conn).into_iter().map(|c| (c.id.clone(), c)).collect();

    let rows = load_apps(&conn, &date);
    let saved = saved_total(&conn, &date);
    let has_data = saved.is_some() || !rows.is_empty();
    let apps_min: i64 = rows.iter().map(|a| a.minutes).sum();
    let total_ms = saved.unwrap_or(apps_min) * MIN_MS;
    let apps_ms = apps_min * MIN_MS;
    let unknown_ms = (total_ms - apps_ms).max(0);

    let mut apps: Vec<IosApp> = rows
        .iter()
        .map(|a| {
            let cid = clf.classify(&a.name, "", None);
            let (category_name, color, kind) = cat_info(&cid, &cats);
            IosApp { name: a.name.clone(), ms: a.minutes * MIN_MS, category_id: cid, category_name, color, kind }
        })
        .collect();
    apps.sort_by(|a, b| b.ms.cmp(&a.ms).then_with(|| a.name.cmp(&b.name)));

    let mut sums: HashMap<Option<String>, i64> = HashMap::new();
    for a in &apps {
        *sums.entry(a.category_id.clone()).or_insert(0) += a.ms;
    }
    let distraction_ms = apps.iter().filter(|a| a.kind == "distracting").map(|a| a.ms).sum();
    let mut by_category: Vec<CatTotal> = sums
        .iter()
        .map(|(cid, ms)| {
            let (name, color, kind) = cat_info(cid, &cats);
            CatTotal { category_id: cid.clone(), name, color, kind, ms: *ms }
        })
        .collect();
    by_category.sort_by(|a, b| b.ms.cmp(&a.ms).then_with(|| a.name.cmp(&b.name)));
    if unknown_ms > 0 {
        by_category.push(CatTotal { category_id: None, name: "Không rõ (chưa liệt kê)".into(), color: "#c9d1ce".into(), kind: "neutral".into(), ms: unknown_ms });
    }

    let prev_saved = saved_total(&conn, &prev_date);
    let prev_apps = load_apps(&conn, &prev_date);
    let prev_has_data = prev_saved.is_some() || !prev_apps.is_empty();
    let prev_total_ms = prev_saved.unwrap_or_else(|| prev_apps.iter().map(|a| a.minutes).sum()) * MIN_MS;

    // Mục tiêu iOS: ngày theo các ứng dụng đã liệt kê, tuần = thứ Hai đến Chủ nhật của ngày đang xem.
    let day_actual: HashMap<Option<String>, i64> = sums;
    let week_actual = if planner::has_weekly(&conn, "ios") {
        let d = NaiveDate::parse_from_str(&date, "%Y-%m-%d").unwrap_or_else(|_| Local::now().date_naive());
        let monday = d - Duration::days(d.weekday().num_days_from_monday() as i64);
        category_ms(&conn, &clf, &monday.format("%Y-%m-%d").to_string(), &(monday + Duration::days(6)).format("%Y-%m-%d").to_string())
    } else {
        HashMap::new()
    };
    let goals = planner::goal_rows(&conn, &day_actual, &week_actual, "ios");
    let goal_percent = planner::goal_percent(&goals);

    IosDay { date, has_data, total_ms, apps_ms, unknown_ms, distraction_ms, prev_has_data, prev_total_ms, by_category, apps, goals, goal_percent }
}

// ------------------------------------------------------------------ Báo cáo nhiều ngày

#[derive(Serialize)]
pub struct IosReportDay {
    pub date: String,
    pub has_data: bool,
    pub total_ms: i64,
    pub apps_ms: i64,
    pub unknown_ms: i64,
    pub distraction_ms: i64,
    pub top_app: Option<String>,
    pub top_app_ms: i64,
    pub by_category: Vec<CatTotal>,
}

pub fn build_report(sh: &Shared, days: i32) -> Vec<IosReportDay> {
    let days = days.clamp(1, 90);
    let mut out = Vec::new();
    for offset in -(days - 1)..=0 {
        let d = build_day(sh, offset);
        let top = d.apps.first();
        out.push(IosReportDay {
            date: d.date,
            has_data: d.has_data,
            total_ms: d.total_ms,
            apps_ms: d.apps_ms,
            unknown_ms: d.unknown_ms,
            distraction_ms: d.distraction_ms,
            top_app: top.map(|a| a.name.clone()),
            top_app_ms: top.map(|a| a.ms).unwrap_or(0),
            by_category: d.by_category,
        });
    }
    out
}

/// Ứng dụng iOS chưa khớp quy tắc nào trong N ngày gần nhất: (tên, tổng ms, số ngày).
pub fn unclassified_apps(conn: &Connection, clf: &Classifier, days: i64) -> Vec<(String, i64, i64)> {
    let to = Local::now().date_naive();
    let from = to - Duration::days(days.clamp(1, 90));
    let mut out = Vec::new();
    if let Ok(mut st) = conn.prepare("SELECT app_name, SUM(minutes), COUNT(*) FROM ios_usage WHERE day BETWEEN ?1 AND ?2 AND deleted=0 GROUP BY lower(app_name)") {
        let rows = st.query_map([from.format("%Y-%m-%d").to_string(), to.format("%Y-%m-%d").to_string()], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)));
        if let Ok(rows) = rows {
            for (name, minutes, n) in rows.flatten() {
                if clf.classify(&name, "", None).is_none() {
                    out.push((name, minutes * MIN_MS, n));
                }
            }
        }
    }
    out
}

/// Suy ra ngày từ nhãn trên màn hình Screen Time (ví dụ "Hôm qua, 13 tháng 12"). Năm không hiển thị nên lấy năm hiện tại,
/// lùi một năm nếu ngày rơi vào tương lai.
pub fn resolve_day(day: Option<u32>, month: Option<u32>, relative: Option<&str>, today: NaiveDate) -> Option<NaiveDate> {
    if let (Some(d), Some(m)) = (day, month) {
        for year in [today.year(), today.year() - 1] {
            if let Some(date) = NaiveDate::from_ymd_opt(year, m, d) {
                if date <= today + Duration::days(1) {
                    return Some(date);
                }
            }
        }
        return None;
    }
    match relative.map(|r| r.to_lowercase()).as_deref() {
        Some("today") => Some(today),
        Some("yesterday") => Some(today - Duration::days(1)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_days() {
        let today = NaiveDate::from_ymd_opt(2026, 12, 14).unwrap();
        assert_eq!(resolve_day(Some(13), Some(12), None, today), NaiveDate::from_ymd_opt(2026, 12, 13));
        assert_eq!(resolve_day(Some(28), Some(12), None, today), NaiveDate::from_ymd_opt(2025, 12, 28));
        assert_eq!(resolve_day(None, None, Some("Yesterday"), today), NaiveDate::from_ymd_opt(2026, 12, 13));
        assert_eq!(resolve_day(Some(31), Some(2), None, today), None);
        assert_eq!(resolve_day(None, None, None, today), None);
    }
}
