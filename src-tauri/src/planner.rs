//! Kế hoạch (việc cần làm theo ngày) và mục tiêu thời gian theo nhóm.
use crate::{
    agent::{lock_db, Shared},
    db,
};
use chrono::{Duration, Local, NaiveDate};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Ngày (YYYY-MM-DD, theo giờ máy) của hôm nay + offset.
pub fn date_string(offset: i32) -> String {
    (Local::now().date_naive() + Duration::days(offset as i64)).format("%Y-%m-%d").to_string()
}

// ---------------------------------------------------------------- Việc cần làm

#[derive(Serialize, Clone)]
pub struct TaskDto {
    pub id: String,
    pub title: String,
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    pub color: Option<String>,
    pub est_minutes: i64,
    pub planned_date: String,
    pub done: bool,
}

#[derive(Deserialize)]
pub struct TaskInput {
    pub id: Option<String>,
    pub title: String,
    pub category_id: Option<String>,
    pub est_minutes: i64,
    /// YYYY-MM-DD, hoặc rỗng = chưa lên lịch.
    pub planned_date: String,
    /// None = giữ nguyên ghi chú cũ; chuỗi rỗng = xóa ghi chú.
    #[serde(default)]
    pub notes: Option<String>,
}

pub fn list_tasks(conn: &Connection, date: &str) -> Vec<TaskDto> {
    let mut out = Vec::new();
    let Ok(mut st) = conn.prepare(
        "SELECT t.id, t.title, t.category_id, c.name, c.color, t.est_minutes, t.planned_date, t.done
         FROM tasks t LEFT JOIN work_categories c ON c.id = t.category_id AND c.deleted = 0
         WHERE t.planned_date = ?1 AND t.deleted = 0
         ORDER BY t.done ASC, t.sort_order ASC, t.created_at ASC",
    ) else {
        return out;
    };
    let rows = st.query_map([date], |r| {
        Ok(TaskDto {
            id: r.get(0)?,
            title: r.get(1)?,
            category_id: r.get(2)?,
            category_name: r.get(3)?,
            color: r.get(4)?,
            est_minutes: r.get(5)?,
            planned_date: r.get(6)?,
            done: r.get::<_, i64>(7)? != 0,
        })
    });
    if let Ok(rows) = rows {
        out.extend(rows.flatten());
    }
    out
}

pub fn save_task(sh: &Shared, t: TaskInput) -> Result<String, String> {
    let title = t.title.trim().to_string();
    if title.is_empty() || title.chars().count() > 200 {
        return Err("Tên việc phải có từ 1 đến 200 ký tự".into());
    }
    if !(1..=1440).contains(&t.est_minutes) {
        return Err("Thời gian ước lượng phải từ 1 đến 1440 phút".into());
    }
    if !t.planned_date.is_empty() {
        NaiveDate::parse_from_str(&t.planned_date, "%Y-%m-%d").map_err(|_| "Ngày không hợp lệ")?;
    }
    if t.notes.as_ref().map(|n| n.chars().count() > 4000).unwrap_or(false) {
        return Err("Ghi chú tối đa 4000 ký tự".into());
    }
    let conn = lock_db(sh);
    let cat = t.category_id.filter(|c| !c.is_empty());
    if let Some(c) = &cat {
        let ok: Option<i64> = conn
            .query_row("SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0", [c], |x| x.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if ok.is_none() {
            return Err("Nhóm công việc không tồn tại".into());
        }
    }
    let now = db::now_ms();
    match t.id {
        Some(id) => {
            conn.execute(
                "UPDATE tasks SET title=?1, category_id=?2, est_minutes=?3, planned_date=?4, updated_at=?5,
                 notes = CASE WHEN ?7 IS NULL THEN notes ELSE NULLIF(?7,'') END WHERE id=?6 AND deleted=0",
                params![title, cat, t.est_minutes, t.planned_date, now, id, t.notes],
            )
            .map_err(|e| e.to_string())?;
            Ok(id)
        }
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            let order: i64 = conn
                .query_row("SELECT COALESCE(MAX(sort_order),0)+1 FROM tasks WHERE planned_date=?1", [&t.planned_date], |r| r.get(0))
                .unwrap_or(1);
            conn.execute(
                "INSERT INTO tasks(id,device_id,title,category_id,est_minutes,planned_date,sort_order,notes,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,NULLIF(?9,''),?8,?8)",
                params![id, sh.device_id, title, cat, t.est_minutes, t.planned_date, order, now, t.notes.clone().unwrap_or_default()],
            )
            .map_err(|e| e.to_string())?;
            Ok(id)
        }
    }
}

pub fn set_task_done(sh: &Shared, id: &str, done: bool) -> Result<(), String> {
    let now = db::now_ms();
    lock_db(sh)
        .execute(
            "UPDATE tasks SET done=?1, done_at=?2, updated_at=?3 WHERE id=?4 AND deleted=0",
            params![done as i64, if done { Some(now) } else { None }, now, id],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn delete_task(sh: &Shared, id: &str) -> Result<(), String> {
    lock_db(sh)
        .execute("UPDATE tasks SET deleted=1, updated_at=?1 WHERE id=?2", params![db::now_ms(), id])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Chuyển các việc chưa xong của ngày trước sang ngày đang xem.
pub fn carry_over(sh: &Shared, to_offset: i32) -> Result<String, String> {
    let (from, to) = (date_string(to_offset - 1), date_string(to_offset));
    let n = lock_db(sh)
        .execute(
            "UPDATE tasks SET planned_date=?1, updated_at=?2 WHERE planned_date=?3 AND done=0 AND deleted=0",
            params![to, db::now_ms(), from],
        )
        .map_err(|e| e.to_string())?;
    Ok(if n == 0 { "Không có việc chưa xong nào để chuyển".to_string() } else { format!("Đã chuyển {n} việc chưa xong sang ngày này") })
}

// ---------------------------------------------------------------- Kế hoạch dạng lịch

#[derive(Serialize, Clone)]
pub struct TaskCard {
    pub id: String,
    pub title: String,
    pub category_id: Option<String>,
    pub category_name: Option<String>,
    pub color: Option<String>,
    pub est_minutes: i64,
    /// None = chưa lên lịch
    pub planned_date: Option<String>,
    pub done: bool,
    pub notes: Option<String>,
    pub items_total: i64,
    pub items_done: i64,
}

#[derive(Serialize)]
pub struct TaskItem {
    pub id: String,
    pub title: String,
    pub done: bool,
}

#[derive(Serialize)]
pub struct TaskDetail {
    pub card: TaskCard,
    pub items: Vec<TaskItem>,
}

const CARD_SQL: &str = "SELECT t.id, t.title, t.category_id, c.name, c.color, t.est_minutes, t.planned_date, t.done, t.notes,
    (SELECT COUNT(*) FROM task_items i WHERE i.task_id = t.id AND i.deleted = 0),
    (SELECT COUNT(*) FROM task_items i WHERE i.task_id = t.id AND i.deleted = 0 AND i.done = 1)
    FROM tasks t LEFT JOIN work_categories c ON c.id = t.category_id AND c.deleted = 0";

fn card_of(r: &rusqlite::Row) -> rusqlite::Result<TaskCard> {
    let date: String = r.get(6)?;
    Ok(TaskCard {
        id: r.get(0)?,
        title: r.get(1)?,
        category_id: r.get(2)?,
        category_name: r.get(3)?,
        color: r.get(4)?,
        est_minutes: r.get(5)?,
        planned_date: if date.is_empty() { None } else { Some(date) },
        done: r.get::<_, i64>(7)? != 0,
        notes: r.get(8)?,
        items_total: r.get(9)?,
        items_done: r.get(10)?,
    })
}

/// Việc trong khoảng ngày [from, to] (YYYY-MM-DD), kèm kho "chưa lên lịch" nếu `backlog`.
pub fn range_cards(sh: &Shared, from: &str, to: &str, backlog: bool) -> Result<Vec<TaskCard>, String> {
    NaiveDate::parse_from_str(from, "%Y-%m-%d").map_err(|_| "Ngày bắt đầu không hợp lệ")?;
    NaiveDate::parse_from_str(to, "%Y-%m-%d").map_err(|_| "Ngày kết thúc không hợp lệ")?;
    let conn = lock_db(sh);
    let sql = format!(
        "{CARD_SQL} WHERE t.deleted = 0 AND ((t.planned_date BETWEEN ?1 AND ?2 AND t.planned_date <> '') OR (?3 = 1 AND t.planned_date = ''))
         ORDER BY t.planned_date ASC, t.done ASC, t.sort_order ASC, t.created_at ASC"
    );
    let mut st = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = st.query_map(params![from, to, backlog as i64], card_of).map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

/// Việc chưa xong ở các ngày trước hôm nay.
pub fn overdue_cards(sh: &Shared) -> Vec<TaskCard> {
    let conn = lock_db(sh);
    let today = date_string(0);
    let sql = format!("{CARD_SQL} WHERE t.deleted = 0 AND t.done = 0 AND t.planned_date <> '' AND t.planned_date < ?1 ORDER BY t.planned_date ASC, t.created_at ASC LIMIT 200");
    let Ok(mut st) = conn.prepare(&sql) else { return Vec::new() };
    let Ok(rows) = st.query_map([today], card_of) else { return Vec::new() };
    rows.flatten().collect()
}

pub fn task_detail(sh: &Shared, id: &str) -> Result<TaskDetail, String> {
    let conn = lock_db(sh);
    let card = conn
        .query_row(&format!("{CARD_SQL} WHERE t.id = ?1 AND t.deleted = 0"), [id], card_of)
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or("Không tìm thấy việc")?;
    let mut items = Vec::new();
    if let Ok(mut st) = conn.prepare("SELECT id, title, done FROM task_items WHERE task_id=?1 AND deleted=0 ORDER BY sort_order ASC, created_at ASC") {
        if let Ok(rows) = st.query_map([id], |r| Ok(TaskItem { id: r.get(0)?, title: r.get(1)?, done: r.get::<_, i64>(2)? != 0 })) {
            items.extend(rows.flatten());
        }
    }
    Ok(TaskDetail { card, items })
}

/// Kéo thả: đổi ngày (None = đưa về "chưa lên lịch").
pub fn move_task(sh: &Shared, id: &str, date: Option<String>) -> Result<(), String> {
    let d = date.unwrap_or_default();
    if !d.is_empty() {
        NaiveDate::parse_from_str(&d, "%Y-%m-%d").map_err(|_| "Ngày không hợp lệ")?;
    }
    lock_db(sh)
        .execute("UPDATE tasks SET planned_date=?1, updated_at=?2 WHERE id=?3 AND deleted=0", params![d, db::now_ms(), id])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Chuyển mọi việc quá hạn sang ngày `to`.
pub fn move_overdue(sh: &Shared, to: &str) -> Result<String, String> {
    NaiveDate::parse_from_str(to, "%Y-%m-%d").map_err(|_| "Ngày không hợp lệ")?;
    let n = lock_db(sh)
        .execute(
            "UPDATE tasks SET planned_date=?1, updated_at=?2 WHERE done=0 AND deleted=0 AND planned_date <> '' AND planned_date < ?3",
            params![to, db::now_ms(), date_string(0)],
        )
        .map_err(|e| e.to_string())?;
    Ok(if n == 0 { "Không có việc quá hạn".to_string() } else { format!("Đã chuyển {n} việc quá hạn sang {to}") })
}

pub fn add_item(sh: &Shared, task_id: &str, title: &str) -> Result<String, String> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > 200 {
        return Err("Tên việc con phải có từ 1 đến 200 ký tự".into());
    }
    let conn = lock_db(sh);
    let exists: Option<i64> = conn
        .query_row("SELECT 1 FROM tasks WHERE id=?1 AND deleted=0", [task_id], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if exists.is_none() {
        return Err("Không tìm thấy việc".into());
    }
    let id = uuid::Uuid::new_v4().to_string();
    let now = db::now_ms();
    let order: i64 = conn
        .query_row("SELECT COALESCE(MAX(sort_order),0)+1 FROM task_items WHERE task_id=?1", [task_id], |r| r.get(0))
        .unwrap_or(1);
    conn.execute(
        "INSERT INTO task_items(id,device_id,task_id,title,sort_order,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?6)",
        params![id, sh.device_id, task_id, title, order, now],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn set_item_done(sh: &Shared, id: &str, done: bool) -> Result<(), String> {
    lock_db(sh)
        .execute("UPDATE task_items SET done=?1, updated_at=?2 WHERE id=?3 AND deleted=0", params![done as i64, db::now_ms(), id])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn delete_item(sh: &Shared, id: &str) -> Result<(), String> {
    lock_db(sh)
        .execute("UPDATE task_items SET deleted=1, updated_at=?1 WHERE id=?2", params![db::now_ms(), id])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- Mục tiêu

#[derive(Serialize, Clone, Debug)]
pub struct GoalRow {
    pub id: String,
    pub category_id: String,
    pub name: String,
    pub color: String,
    pub kind: String,
    /// "day" | "week"
    pub period: String,
    pub target_ms: i64,
    pub actual_ms: i64,
    /// Nhóm xao nhãng: mục tiêu là giới hạn tối đa, không phải mức tối thiểu.
    pub limit: bool,
    /// "windows" | "ios"
    pub scope: String,
}

/// Có mục tiêu ngày nào không (mục tiêu tuần được suy ra từ đó, nên khi có mới cần tính tổng tuần).
pub fn has_weekly(conn: &Connection, scope: &str) -> bool {
    conn.query_row("SELECT 1 FROM goals WHERE period='day' AND scope=?1 AND deleted=0 LIMIT 1", [scope], |r| r.get::<_, i64>(0))
        .optional()
        .ok()
        .flatten()
        .is_some()
}

pub fn goal_rows(
    conn: &Connection,
    day_actual: &HashMap<Option<String>, i64>,
    week_actual: &HashMap<Option<String>, i64>,
    scope: &str,
) -> Vec<GoalRow> {
    let mut out = Vec::new();
    let Ok(mut st) = conn.prepare(
        "SELECT g.id, g.category_id, c.name, COALESCE(c.color,'#9aa7a3'), c.kind, g.period, g.target_minutes
         FROM goals g JOIN work_categories c ON c.id = g.category_id AND c.deleted = 0
         WHERE g.deleted = 0 AND g.scope = ?1 AND g.period = 'day' ORDER BY c.sort_order ASC, c.name ASC",
    ) else {
        return out;
    };
    let rows = st.query_map([scope], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?, r.get::<_, i64>(6)?))
    });
    let mut weeks = Vec::new();
    if let Ok(rows) = rows {
        for (id, cid, name, color, kind, _period, target) in rows.flatten() {
            let limit = kind == "distracting";
            let daily = day_actual.get(&Some(cid.clone())).copied().unwrap_or(0);
            let weekly = week_actual.get(&Some(cid.clone())).copied().unwrap_or(0);
            // Mục tiêu tuần = mục tiêu ngày (thiết lập gần nhất) x 7.
            weeks.push(GoalRow { id: format!("{id}-week"), category_id: cid.clone(), name: name.clone(), color: color.clone(), limit, kind: kind.clone(), period: "week".into(), target_ms: target * 60_000 * 7, actual_ms: weekly, scope: scope.to_string() });
            out.push(GoalRow { id, category_id: cid, name, color, limit, kind, period: "day".into(), target_ms: target * 60_000, actual_ms: daily, scope: scope.to_string() });
        }
    }
    out.extend(weeks);
    out
}

/// Danh sách mục tiêu của một thiết bị (windows | ios), chưa kèm thời gian thực tế.
pub fn list_goals(sh: &Shared, scope: &str) -> Vec<GoalRow> {
    let conn = lock_db(sh);
    goal_rows(&conn, &HashMap::new(), &HashMap::new(), scope)
}

/// % hoàn thành mục tiêu ngày (chỉ các mục tiêu tối thiểu): tổng min(thực tế, mục tiêu) / tổng mục tiêu.
pub fn goal_percent(rows: &[GoalRow]) -> Option<f64> {
    let day: Vec<&GoalRow> = rows.iter().filter(|g| g.period == "day" && !g.limit && g.target_ms > 0).collect();
    let target: i64 = day.iter().map(|g| g.target_ms).sum();
    if target == 0 {
        return None;
    }
    let done: i64 = day.iter().map(|g| g.actual_ms.min(g.target_ms)).sum();
    Some(done as f64 * 100.0 / target as f64)
}

#[derive(Deserialize)]
pub struct GoalInput {
    pub category_id: String,
    pub period: String,
    /// 0 = xóa mục tiêu
    pub target_minutes: i64,
    /// "windows" (mặc định) | "ios"
    pub scope: Option<String>,
}

pub fn set_goal(sh: &Shared, g: GoalInput) -> Result<String, String> {
    if g.period != "day" {
        return Err("Chỉ đặt mục tiêu theo ngày; mục tiêu tuần tự tính bằng mục tiêu ngày x 7".into());
    }
    if g.target_minutes < 0 || g.target_minutes > 1440 {
        return Err("Mục tiêu ngày phải từ 0 đến 1440 phút".into());
    }
    let scope = g.scope.clone().unwrap_or_else(|| "windows".to_string());
    if scope != "windows" && scope != "ios" {
        return Err("Phạm vi phải là windows hoặc ios".into());
    }
    let conn = lock_db(sh);
    let ok: Option<i64> = conn
        .query_row("SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0", [&g.category_id], |x| x.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if ok.is_none() {
        return Err("Nhóm công việc không tồn tại".into());
    }
    let now = db::now_ms();
    if g.target_minutes == 0 {
        conn.execute("UPDATE goals SET deleted=1, updated_at=?1 WHERE category_id=?2 AND period=?3 AND scope=?4 AND deleted=0", params![now, g.category_id, g.period, scope])
            .map_err(|e| e.to_string())?;
        return Ok("Đã xóa mục tiêu".into());
    }
    let n = conn
        .execute(
            "UPDATE goals SET target_minutes=?1, updated_at=?2 WHERE category_id=?3 AND period=?4 AND scope=?5 AND deleted=0",
            params![g.target_minutes, now, g.category_id, g.period, scope],
        )
        .map_err(|e| e.to_string())?;
    if n == 0 {
        conn.execute(
            "INSERT INTO goals(id,device_id,category_id,period,target_minutes,scope,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?7)",
            params![uuid::Uuid::new_v4().to_string(), sh.device_id, g.category_id, g.period, g.target_minutes, scope, now],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok("Đã lưu mục tiêu".into())
}
