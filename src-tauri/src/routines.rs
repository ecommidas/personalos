//! Routine Calendar: mẫu lịch lặp và nội dung/thực hiện riêng theo từng ngày.
use crate::{agent::{lock_db, Shared}, db};
use chrono::{Datelike, NaiveDate};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};

#[derive(Serialize)]
pub struct RoutineDto {
    pub id: String,
    pub title: String,
    pub start_time: String,
    pub duration_minutes: i64,
    pub weekdays: Vec<u8>,
    pub content_title: String,
    pub content_url: String,
    pub notes: String,
    pub done: bool,
    pub project_task_id: Option<String>,
    pub color_key: String,
    pub color_override: String,
}

#[derive(Deserialize)]
pub struct RoutineInput {
    pub id: Option<String>,
    pub title: String,
    pub start_time: String,
    pub duration_minutes: i64,
    pub weekdays: Vec<u8>,
    pub category_id: Option<String>,
    pub project_task_id: Option<String>,
    pub color_key: Option<String>,
    pub active_from: Option<String>,
    pub active_until: Option<String>,
    pub enabled: Option<bool>,
}

#[derive(Deserialize)]
pub struct OccurrenceInput {
    pub routine_id: String,
    pub day: String,
    pub content_title: String,
    pub content_url: Option<String>,
    pub notes: Option<String>,
    pub done: Option<bool>,
    pub color_override: Option<String>,
}

fn matches_weekday(weekdays_json: &str, day: &str) -> bool {
    let date = match NaiveDate::parse_from_str(day, "%Y-%m-%d") { Ok(value) => value, Err(_) => return false };
    let weekdays: Vec<u8> = serde_json::from_str(weekdays_json).unwrap_or_default();
    weekdays.contains(&((date.weekday().num_days_from_monday() + 1) as u8))
}

fn valid_date(s: &str) -> bool {
    s.is_empty() || NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}
fn valid_time(s: &str) -> bool {
    let p: Vec<&str> = s.split(':').collect();
    p.len() == 2 && p[0].parse::<u8>().map_or(false, |h| h < 24)
        && p[1].parse::<u8>().map_or(false, |m| m < 60)
}

/// Materialize the selected day's recurring templates as persistent Daily Occurrences.
/// Existing occurrences (including user-edited/completed rows) are never overwritten.
pub fn ensure_day_occurrences(sh: &Shared, day: &str) -> Result<usize, String> {
    let date = NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|_| "Ngày không hợp lệ")?;
    let _weekday = date.weekday().num_days_from_monday() + 1;
    let templates = {
        let conn = lock_db(sh);
        let mut st = conn.prepare(
            "SELECT id,weekdays,active_from,active_until FROM routine_templates
             WHERE deleted=0 AND enabled=1
               AND (active_from='' OR active_from<=?1) AND (active_until='' OR active_until>=?1)
             ORDER BY start_time,sort_order,created_at"
        ).map_err(|e| e.to_string())?;
        let rows = st.query_map([day], |r| Ok((
            r.get::<_, String>(0)?, r.get::<_, String>(1)?,
            r.get::<_, String>(2)?, r.get::<_, String>(3)?
        ))).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>, _>>().map_err(|e| e.to_string())?
    };
    let now = db::now_ms();
    let conn = lock_db(sh);
    let mut created = 0usize;
    for (id, days_json, active_from, active_until) in templates {
        if !matches_weekday(&days_json, day) { continue; }
        if (!active_from.is_empty() && active_from.as_str() > day)
            || (!active_until.is_empty() && active_until.as_str() < day) { continue; }
        let occurrence_id = format!("{}:{}", id, day);
        created += conn.execute(
            "INSERT OR IGNORE INTO routine_occurrences
             (id,device_id,routine_id,day,created_at,updated_at)
             VALUES(?1,?2,?3,?4,?5,?5)",
            params![occurrence_id, sh.device_id, id, day, now]
        ).map_err(|e| e.to_string())?;
    }
    Ok(created)
}

pub fn list_day(sh: &Shared, day: &str) -> Result<Vec<RoutineDto>, String> {
    let date = NaiveDate::parse_from_str(day, "%Y-%m-%d").map_err(|_| "Ngày không hợp lệ")?;
    let weekday = date.weekday().num_days_from_monday() + 1;
    let conn = lock_db(sh);
    let mut st = conn.prepare(
        "SELECT id,title,start_time,duration_minutes,weekdays,project_task_id,color_key
         FROM routine_templates WHERE deleted=0 AND enabled=1
           AND (active_from='' OR active_from<=?1) AND (active_until='' OR active_until>=?1)
         ORDER BY start_time,sort_order,created_at"
    ).map_err(|e| e.to_string())?;
    let rows = st.query_map([day], |r| Ok((
        r.get::<_,String>(0)?, r.get::<_,String>(1)?, r.get::<_,String>(2)?,
        r.get::<_,i64>(3)?, r.get::<_,String>(4)?, r.get::<_,Option<String>>(5)?, r.get::<_,String>(6)?
    ))).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for row in rows {
        let (id,title,start_time,duration,days,project_task_id,color_key) = row.map_err(|e| e.to_string())?;
        if !matches_weekday(&days, day) { continue; }
        let occurrence: Option<(String,String,String,i64,String)> = conn.query_row(
            "SELECT content_title,content_url,notes,done,color_override FROM routine_occurrences
             WHERE routine_id=?1 AND day=?2 AND deleted=0",
            params![id,day], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))
        ).optional().map_err(|e| e.to_string())?;
        let (content_title,content_url,notes,done,color_override) = occurrence.unwrap_or_default();
        out.push(RoutineDto {
            id,title,start_time,duration_minutes:duration, weekdays,
            content_title,content_url,notes,done:done != 0,project_task_id,color_key,color_override
        });
    }
    Ok(out)
}

pub fn save_template(sh: &Shared, input: RoutineInput) -> Result<String, String> {
    let title = input.title.trim();
    if title.is_empty() || title.chars().count() > 120 { return Err("Tên Routine phải từ 1 đến 120 ký tự".into()); }
    if !valid_time(&input.start_time) { return Err("Giờ bắt đầu không hợp lệ".into()); }
    let color_key = input.color_key.unwrap_or_default();
    if !["", "blue", "red", "green", "white", "yellow"].contains(&color_key.as_str()) { return Err("Nhóm màu không hợp lệ".into()); }
    if !(1..=1440).contains(&input.duration_minutes) { return Err("Thời lượng phải từ 1 đến 1440 phút".into()); }
    if input.weekdays.is_empty() || input.weekdays.iter().any(|d| !(1..=7).contains(d)) { return Err("Chọn ít nhất một ngày trong tuần".into()); }
    let from = input.active_from.unwrap_or_default();
    let until = input.active_until.unwrap_or_default();
    if !valid_date(&from) || !valid_date(&until) || (!from.is_empty() && !until.is_empty() && from > until) {
        return Err("Khoảng ngày hiệu lực không hợp lệ".into());
    }
    let mut weekdays = input.weekdays;
    weekdays.sort_unstable(); weekdays.dedup();
    let requested_id = input.id.filter(|s| !s.is_empty());
    let now = db::now_ms();
    let conn = lock_db(sh);

    // Sửa Routine từ một ngày hiệu lực trở đi: đóng phiên bản cũ ở ngày liền trước
    // và tạo phiên bản mới. Occurrence cũ vẫn tham chiếu phiên bản cũ, không bị di chuyển.
    let id = if let Some(old_id) = requested_id {
        if !from.is_empty() {
            let old: Option<(String,String,i64)> = conn.query_row(
                "SELECT active_from,active_until,deleted FROM routine_templates WHERE id=?1",
                [&old_id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))
            ).optional().map_err(|e| e.to_string())?;
            if let Some((old_from,old_until,deleted)) = old {
                if deleted != 0 { return Err("Routine đã bị xóa".into()); }
                if !old_from.is_empty() && from < old_from {
                    return Err("Ngày áp dụng mới không được trước ngày bắt đầu phiên bản hiện tại".into());
                }
                if from > old_from {
                    let effective = NaiveDate::parse_from_str(&from, "%Y-%m-%d").map_err(|_| "Ngày hiệu lực không hợp lệ")?;
                    let previous = effective.pred_opt().ok_or("Ngày hiệu lực không hợp lệ")?.format("%Y-%m-%d").to_string();
                    conn.execute(
                        "UPDATE routine_templates SET active_until=?1,updated_at=?2 WHERE id=?3",
                        params![previous,now,old_id]
                    ).map_err(|e| e.to_string())?;
                    let new_id = uuid::Uuid::new_v4().to_string();
                    conn.execute(
                        "INSERT INTO routine_templates(id,device_id,title,start_time,duration_minutes,weekdays,category_id,project_task_id,active_from,active_until,enabled,color_key,created_at,updated_at)
                         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?13)",
                        params![new_id,sh.device_id,title,input.start_time,input.duration_minutes,serde_json::to_string(&weekdays).unwrap(),
                            input.category_id,input.project_task_id,from,old_until,input.enabled.unwrap_or(true) as i64,color_key,now]
                    ).map_err(|e| e.to_string())?;
                    // Sao chép Occurrence từ ngày hiệu lực trở đi sang phiên bản mới.
                    // Bản gốc vẫn được giữ nguyên để bảo toàn lịch sử; bản mới hiển thị đúng
                    // nội dung đã nhập cho ngày bắt đầu chuyển phiên bản.
                    conn.execute(
                        "INSERT OR IGNORE INTO routine_occurrences
                         (id,device_id,routine_id,day,content_title,content_url,notes,done,done_at,deleted,created_at,updated_at,color_override)
                         SELECT ?1 || ':' || day,device_id,?1,day,content_title,content_url,notes,done,done_at,deleted,created_at,?4,color_override
                         FROM routine_occurrences WHERE routine_id=?2 AND day>=?3 AND deleted=0",
                        params![new_id,old_id,from,now]
                    ).map_err(|e| e.to_string())?;
                    return Ok(new_id);
                }
            }
        }
        old_id
    } else {
        uuid::Uuid::new_v4().to_string()
    };

    conn.execute(
        "INSERT INTO routine_templates(id,device_id,title,start_time,duration_minutes,weekdays,category_id,project_task_id,active_from,active_until,enabled,color_key,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?13)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title,start_time=excluded.start_time,duration_minutes=excluded.duration_minutes,
           weekdays=excluded.weekdays,category_id=excluded.category_id,project_task_id=excluded.project_task_id,
           active_from=excluded.active_from,active_until=excluded.active_until,enabled=excluded.enabled,color_key=excluded.color_key,deleted=0,updated_at=excluded.updated_at",
        params![id,sh.device_id,title,input.start_time,input.duration_minutes,serde_json::to_string(&weekdays).unwrap(),
            input.category_id,input.project_task_id,from,until,input.enabled.unwrap_or(true) as i64,color_key,now]
    ).map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn save_occurrence(sh: &Shared, input: OccurrenceInput) -> Result<(), String> {
    if NaiveDate::parse_from_str(&input.day, "%Y-%m-%d").is_err() { return Err("Ngày không hợp lệ".into()); }
    let color_override = input.color_override.unwrap_or_default();
    if !["", "blue", "red", "green", "white", "yellow"].contains(&color_override.as_str()) { return Err("Nhóm màu không hợp lệ".into()); }
    if input.content_title.chars().count() > 300 || input.content_url.as_deref().unwrap_or("").len() > 2000 || input.notes.as_deref().unwrap_or("").len() > 10000 {
        return Err("Nội dung Routine quá dài".into());
    }
    let conn = lock_db(sh);
    let exists: bool = conn.query_row("SELECT EXISTS(SELECT 1 FROM routine_templates WHERE id=?1 AND deleted=0)", [&input.routine_id], |r| r.get(0)).map_err(|e| e.to_string())?;
    if !exists { return Err("Routine không tồn tại".into()); }
    let now = db::now_ms();
    let id = format!("{}:{}", input.routine_id, input.day);
    conn.execute(
        "INSERT INTO routine_occurrences(id,device_id,routine_id,day,content_title,content_url,notes,done,done_at,color_override,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,CASE WHEN ?8=1 THEN ?9 ELSE NULL END,?10,?11,?11)
         ON CONFLICT(routine_id,day) DO UPDATE SET content_title=excluded.content_title,content_url=excluded.content_url,
           notes=excluded.notes,done=excluded.done,done_at=excluded.done_at,color_override=excluded.color_override,deleted=0,updated_at=excluded.updated_at",
        params![id,sh.device_id,input.routine_id,input.day,input.content_title.trim(),
            input.content_url.unwrap_or_default(),input.notes.unwrap_or_default(),input.done.unwrap_or(false) as i64,color_override,now]
    ).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn delete_template(sh: &Shared, id: &str) -> Result<(), String> {
    let conn = lock_db(sh);
    let now = db::now_ms();
    conn.execute("UPDATE routine_templates SET deleted=1,updated_at=?1 WHERE id=?2",params![now,id]).map_err(|e| e.to_string())?;
    conn.execute("UPDATE routine_occurrences SET deleted=1,updated_at=?1 WHERE routine_id=?2",params![now,id]).map_err(|e| e.to_string())?;
    Ok(())
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn routine_occurrence_generation_matches_weekday() {
        assert!(matches_weekday("[1,3,5]", "2026-12-25"));
        assert!(!matches_weekday("[1,2,3]", "2026-12-25"));
        assert!(!matches_weekday("[1,3,5]", "not-a-date"));
    }
}
