//! Kế hoạch (việc cần làm theo ngày) và mục tiêu thời gian theo nhóm.
use crate::{
    agent::{lock_db, Shared},
    db, recur,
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
    /// None = giữ nguyên. "todo" | "doing" | "done".
    #[serde(default)]
    pub status: Option<String>,
    /// None = giữ nguyên; chuỗi rỗng = không thuộc section nào.
    #[serde(default)]
    pub section: Option<String>,
    /// None = giữ nguyên; chuỗi rỗng = xóa ngày.
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub due_date: Option<String>,
    /// None = giữ nguyên; chuỗi rỗng = không lặp; còn lại là luật lặp JSON (xem recur.rs).
    #[serde(default)]
    pub recur: Option<String>,
    /// None = giữ nguyên; chuỗi rỗng = không nhắc; "HH:MM" = giờ nhắc trên iPhone vào ngày của việc.
    #[serde(default)]
    pub remind_time: Option<String>,
    #[serde(default)]
    pub scheduling_type: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub min_session_minutes: Option<i64>,
    #[serde(default)]
    pub max_session_minutes: Option<i64>,
    #[serde(default)]
    pub max_sessions_per_day: Option<i64>,
    /// "scheduled" | "background"; None = giữ nguyên khi cập nhật.
    #[serde(default)]
    pub execution_mode: Option<String>,
    #[serde(default)]
    pub work_category: Option<String>,
}

pub const STATUSES: [&str; 3] = ["todo", "doing", "done"];

/// Ba trạng thái có sẵn, hoặc tên cột tự đặt trên Bảng (1–30 ký tự).
fn check_status(s: &str) -> Result<(), String> {
    let t = s.trim();
    if STATUSES.contains(&t) {
        return Ok(());
    }
    if t.is_empty() || t.chars().count() > 30 || t.chars().any(|c| c.is_control()) {
        return Err("Tên cột trạng thái phải từ 1 đến 30 ký tự".into());
    }
    Ok(())
}

fn check_opt_date(d: &str) -> Result<(), String> {
    if d.is_empty() {
        return Ok(());
    }
    NaiveDate::parse_from_str(d, "%Y-%m-%d").map(|_| ()).map_err(|_| "Ngày không hợp lệ".to_string())
}

/// start_date không được sau due_date (khi cả hai đều có).
fn check_range(start: &str, due: &str) -> Result<(), String> {
    if !start.is_empty() && !due.is_empty() && start > due {
        return Err("Ngày bắt đầu không được sau hạn hoàn thành".into());
    }
    Ok(())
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
    if let Some(st) = &t.status { check_status(st)?; }
    if let Some(sec) = &t.section {
        if sec.chars().count() > 60 { return Err("Tên section tối đa 60 ký tự".into()); }
    }
    for d in [&t.start_date, &t.due_date].into_iter().flatten() { check_opt_date(d)?; }
    if let Some(r) = t.recur.as_deref().filter(|r| !r.is_empty()) {
        recur::parse(r).ok_or("Luật lặp lại không hợp lệ")?;
    }
    if let Some(rt) = t.remind_time.as_deref().filter(|r| !r.is_empty()) {
        if rt.len() != 5 || chrono::NaiveTime::parse_from_str(rt, "%H:%M").is_err() {
            return Err("Giờ nhắc phải có dạng HH:MM".into());
        }
    }
    if t.scheduling_type.as_deref().is_some_and(|v| !["deep_work", "flexible", "micro"].contains(&v)) {
        return Err("Loại công việc không hợp lệ".into());
    }
    if t.work_category.as_deref().is_some_and(|v| !["proactive", "reactive", "active", "preactive"].contains(&v)) {
        return Err("Phân loại công việc không hợp lệ".into());
    }
    if t.priority.as_deref().is_some_and(|v| !["high", "medium", "low"].contains(&v)) {
        return Err("Mức ưu tiên không hợp lệ".into());
    }
    if t.min_session_minutes.is_some_and(|v| !(5..=180).contains(&v)) {
        return Err("Phiên tối thiểu phải từ 5 đến 180 phút".into());
    }
    if t.max_session_minutes.is_some_and(|v| !(5..=180).contains(&v))
        || matches!((t.min_session_minutes,t.max_session_minutes),(Some(a),Some(b)) if a>b) {
        return Err("Phiên tối đa phải từ 5 đến 180 phút và không nhỏ hơn phiên tối thiểu".into());
    }
    if t.max_sessions_per_day.is_some_and(|v| !(0..=12).contains(&v)) {
        return Err("Số phiên mỗi ngày phải từ 0 đến 12".into());
    }
    if t.execution_mode.as_deref().is_some_and(|v| !["scheduled", "background"].contains(&v)) {
        return Err("Chế độ thực thi không hợp lệ".into());
    }
    let conn = lock_db(sh);
    let mut cat = t.category_id.filter(|c| !c.is_empty());
    if let Some(c) = &cat {
        let ok: Option<i64> = conn
            .query_row("SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0", [c], |x| x.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if ok.is_none() {
            return Err("Nhóm công việc không tồn tại".into());
        }
    }
    if let Some(section)=t.section.as_deref().filter(|s|!s.is_empty()) {
        let links=project_topics(&conn)?;
        cat=links.get(section).filter(|id|check_topic(&conn,id).is_ok()).cloned();
    }
    let now = db::now_ms();
    match t.id {
        Some(id) => {
            let (cur_start, cur_due): (String, String) = conn
                .query_row("SELECT start_date, due_date FROM tasks WHERE id=?1 AND deleted=0", [&id], |r| Ok((r.get(0)?, r.get(1)?)))
                .optional()
                .map_err(|e| e.to_string())?
                .ok_or("Không tìm thấy việc")?;
            let start = t.start_date.clone().unwrap_or(cur_start);
            let due = t.due_date.clone().unwrap_or(cur_due);
            check_range(&start, &due)?;
            if t.recur.as_deref().map_or(false, |r| !r.is_empty()) && t.planned_date.is_empty() && due.is_empty() {
                return Err("Việc lặp lại cần có ngày lên lịch hoặc hạn hoàn thành".into());
            }
            conn.execute(
                "UPDATE tasks SET title=?1, category_id=?2, est_minutes=?3, planned_date=?4, updated_at=?5,
                 notes = CASE WHEN ?7 IS NULL THEN notes ELSE NULLIF(?7,'') END,
                 section = COALESCE(?8, section), start_date=?9, due_date=?10,
                 recur = CASE WHEN ?11 IS NULL THEN recur ELSE NULLIF(?11,'') END,
                 remind_time = COALESCE(?12, remind_time),
                 scheduling_type = COALESCE(?13, scheduling_type),
                 priority = COALESCE(?14, priority),
                 min_session_minutes = COALESCE(?15, min_session_minutes),
                 execution_mode = COALESCE(?16, execution_mode),
                 max_session_minutes = COALESCE(?17, max_session_minutes), max_sessions_per_day = COALESCE(?18, max_sessions_per_day),
                 work_category = COALESCE(?19, work_category)
                 WHERE id=?6 AND deleted=0",
                params![title, cat, t.est_minutes, t.planned_date, now, id, t.notes, t.section, start, due, t.recur, t.remind_time,
                        t.scheduling_type, t.priority, t.min_session_minutes, t.execution_mode, t.max_session_minutes, t.max_sessions_per_day, t.work_category],
            )
            .map_err(|e| e.to_string())?;
            conn.execute("UPDATE tasks SET series_id = id WHERE id=?1 AND recur IS NOT NULL AND series_id IS NULL", [&id]).map_err(|e| e.to_string())?;
            if let Some(st) = &t.status {
                apply_status(&conn, &id, st, now)?;
            }
            Ok(id)
        }
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            let order: i64 = conn
                .query_row("SELECT COALESCE(MAX(sort_order),0)+1 FROM tasks WHERE planned_date=?1", [&t.planned_date], |r| r.get(0))
                .unwrap_or(1);
            let start = t.start_date.clone().unwrap_or_default();
            let due = t.due_date.clone().unwrap_or_default();
            check_range(&start, &due)?;
            let section = t.section.clone().unwrap_or_default();
            if cat.is_none(){
                if let Some(id)=project_topics(&conn)?.get(&section){
                    if check_topic(&conn,id).is_ok(){cat=Some(id.clone());}
                }
            }
            let recur_s = t.recur.clone().unwrap_or_default();
            if !recur_s.is_empty() && t.planned_date.is_empty() && due.is_empty() {
                return Err("Việc lặp lại cần có ngày lên lịch hoặc hạn hoàn thành".into());
            }
            conn.execute(
                "INSERT INTO tasks(id,device_id,title,category_id,est_minutes,planned_date,sort_order,notes,section,start_date,due_date,recur,remind_time,series_id,scheduling_type,priority,min_session_minutes,execution_mode,max_session_minutes,max_sessions_per_day,work_category,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,NULLIF(?9,''),?10,?11,?12,NULLIF(?13,''),?14,CASE WHEN ?13 <> '' THEN ?1 END,?15,?16,?17,?18,?19,?20,?21,?8,?8)",
                params![id, sh.device_id, title, cat, t.est_minutes, t.planned_date, order, now, t.notes.clone().unwrap_or_default(), section, start, due, recur_s, t.remind_time.clone().unwrap_or_default(),
                        t.scheduling_type.clone().unwrap_or_else(|| "flexible".into()), t.priority.clone().unwrap_or_else(|| "medium".into()), t.min_session_minutes.unwrap_or(25),
                        t.execution_mode.clone().unwrap_or_else(|| "scheduled".into()), t.max_session_minutes.unwrap_or(180), t.max_sessions_per_day.unwrap_or(0),
                        t.work_category.clone().unwrap_or_else(|| "reactive".into())],
            )
            .map_err(|e| e.to_string())?;
            if let Some(st) = &t.status {
                apply_status(&conn, &id, st, now)?;
            }
            Ok(id)
        }
    }
}

/// Đặt trạng thái và giữ `done` / `done_at` đồng bộ.
fn apply_status(conn: &Connection, id: &str, status: &str, now: i64) -> Result<(), String> {
    check_status(status)?;
    let status = status.trim();
    let done = status == "done";
    let was_done: Option<i64> = conn
        .query_row("SELECT done FROM tasks WHERE id=?1 AND deleted=0", [id], |r| r.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE tasks SET status=?1, done=?2,
           done_at = CASE WHEN ?2 = 1 THEN COALESCE(done_at, ?3) ELSE NULL END, updated_at=?3
         WHERE id=?4 AND deleted=0",
        params![status, done as i64, now, id],
    )
    .map_err(|e| e.to_string())?;
    // Việc lặp lại vừa được hoàn thành: tạo lần lặp kế tiếp.
    if done && was_done == Some(0) {
        spawn_next(conn, id, now)?;
    }
    Ok(())
}

/// Tạo lần lặp kế tiếp của một việc lặp lại. Mã của việc mới được suy ra từ chuỗi lặp và ngày (`series:ngày`),
/// nên nếu hai thiết bị cùng hoàn thành việc này thì cả hai tạo ra đúng cùng một bản ghi (không bị nhân đôi khi đồng bộ),
/// và việc đã bị xóa thì không bị tạo lại.
fn spawn_next(conn: &Connection, id: &str, now: i64) -> Result<(), String> {
    #[allow(clippy::type_complexity)]
    let row: Option<(String, Option<String>, i64, String, String, String, String, Option<String>, Option<String>, Option<String>, String, i64, String, String, String, i64, String, i64, i64, String)> = conn
        .query_row(
            "SELECT title, category_id, est_minutes, planned_date, start_date, due_date, section, notes, recur, series_id, remind_time, sort_order, device_id, scheduling_type, priority, min_session_minutes, execution_mode, max_session_minutes, max_sessions_per_day, work_category
             FROM tasks WHERE id=?1 AND deleted=0",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?, r.get(11)?, r.get(12)?, r.get(13)?, r.get(14)?, r.get(15)?, r.get(16)?, r.get(17)?, r.get(18)?, r.get(19)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((title, cat, est, planned, start, due, section, notes, recur_s, series, remind, order, device, scheduling_type, priority, min_session_minutes, execution_mode, max_session_minutes, max_sessions_per_day, work_category)) = row else { return Ok(()) };
    let Some(rule) = recur_s.as_deref().and_then(recur::parse) else { return Ok(()) };
    let anchor_s = if !due.is_empty() { &due } else if !planned.is_empty() { &planned } else { &start };
    let Ok(anchor) = NaiveDate::parse_from_str(anchor_s, "%Y-%m-%d") else { return Ok(()) };
    let today = chrono::Local::now().date_naive();
    let Some(next) = recur::next_on_or_after(&rule, anchor, today) else { return Ok(()) };
    let shift = (next - anchor).num_days();
    let shifted = |d: &str| -> String {
        NaiveDate::parse_from_str(d, "%Y-%m-%d").map(|x| (x + chrono::Duration::days(shift)).format("%Y-%m-%d").to_string()).unwrap_or_default()
    };
    let series = series.unwrap_or_else(|| id.to_string());
    let new_id = format!("{series}:{next}");
    let taken: Option<i64> = conn.query_row("SELECT 1 FROM tasks WHERE id=?1", [&new_id], |r| r.get(0)).optional().map_err(|e| e.to_string())?;
    if taken.is_some() {
        return Ok(());
    }
    conn.execute(
        "INSERT INTO tasks(id,device_id,title,category_id,est_minutes,planned_date,start_date,due_date,section,notes,recur,series_id,remind_time,sort_order,scheduling_type,priority,min_session_minutes,execution_mode,max_session_minutes,max_sessions_per_day,work_category,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?22)",
        params![new_id, device, title, cat, est, shifted(&planned), shifted(&start), shifted(&due), section, notes, recur_s, series, remind, order, scheduling_type, priority, min_session_minutes, execution_mode, max_session_minutes, max_sessions_per_day, work_category, now],
    )
    .map_err(|e| e.to_string())?;
    // Danh sách việc con được chép sang (chưa tick), với mã cũng suy ra được.
    let items: Vec<(String, i64)> = {
        let mut st = conn
            .prepare("SELECT title, sort_order FROM task_items WHERE task_id=?1 AND deleted=0 ORDER BY sort_order ASC, created_at ASC")
            .map_err(|e| e.to_string())?;
        let rows = st.query_map([id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(|e| e.to_string())?;
        rows.flatten().collect()
    };
    for (i, (t, o)) in items.iter().enumerate() {
        conn.execute(
            "INSERT OR IGNORE INTO task_items(id,device_id,task_id,title,done,sort_order,created_at,updated_at) VALUES(?1,?2,?3,?4,0,?5,?6,?6)",
            params![format!("{new_id}:{i}"), device, new_id, t, o, now],
        )
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn set_task_done(sh: &Shared, id: &str, done: bool) -> Result<(), String> {
    let conn = lock_db(sh);
    // Bỏ tick thì quay về "todo", hoặc giữ "doing" nếu đang làm dở.
    let status = if done { "done" } else { "todo" };
    apply_status(&conn, id, status, db::now_ms())
}

/// Board: đổi trạng thái (kéo thẻ giữa các cột).
pub fn set_task_status(sh: &Shared, id: &str, status: &str) -> Result<(), String> {
    let conn = lock_db(sh);
    apply_status(&conn, id, status, db::now_ms())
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
    /// "todo" | "doing" | "done"
    pub status: String,
    pub section: String,
    /// None = chưa đặt
    pub start_date: Option<String>,
    pub due_date: Option<String>,
    pub sort_order: i64,
    /// Luật lặp lại (JSON) hoặc None.
    pub recur: Option<String>,
    /// "HH:MM" hoặc rỗng.
    pub remind_time: String,
    pub scheduling_type: String,
    pub priority: String,
    pub min_session_minutes: i64,
    pub max_session_minutes: i64,
    pub max_sessions_per_day: i64,
    pub completed_minutes: i64,
    pub execution_mode: String,
    pub work_category: String,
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

#[derive(Serialize)]
pub struct ProjectPeriodSummary {
    pub project:String,
    pub completed_minutes:i64,
    pub tasks_completed:i64,
}

const PROJECT_MILESTONES_KEY:&str="project_milestones.v1";
#[derive(Serialize,Deserialize,Clone)]
pub struct ProjectMilestone {
    pub id:String,
    pub project:String,
    pub title:String,
    pub due_date:String,
    pub done:bool,
}
#[derive(Deserialize)]
pub struct ProjectMilestoneInput {
    pub id:Option<String>,
    pub project:String,
    pub title:String,
    #[serde(default)]
    pub due_date:String,
    #[serde(default)]
    pub done:bool,
}
fn load_project_milestones(conn:&Connection)->Result<Vec<ProjectMilestone>,String>{
    let raw:Option<String>=conn.query_row("SELECT value FROM synced_settings WHERE key=?1",[PROJECT_MILESTONES_KEY],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    Ok(raw.and_then(|s|serde_json::from_str(&s).ok()).unwrap_or_default())
}
fn save_project_milestones(conn:&Connection,rows:&[ProjectMilestone])->Result<(),String>{
    let value=serde_json::to_string(rows).map_err(|e|e.to_string())?;
    conn.execute("INSERT INTO synced_settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
        params![PROJECT_MILESTONES_KEY,value,db::now_ms()]).map_err(|e|e.to_string())?;
    Ok(())
}
pub fn list_project_milestones(sh:&Shared)->Result<Vec<ProjectMilestone>,String>{
    let conn=lock_db(sh);
    let mut rows=load_project_milestones(&conn)?;
    let projects=project_sections(&conn)?;
    rows.retain(|m|projects.contains(&m.project));
    rows.sort_by(|a,b|a.project.cmp(&b.project).then_with(||a.due_date.cmp(&b.due_date)).then_with(||a.title.cmp(&b.title)));
    Ok(rows)
}
pub fn save_project_milestone(sh:&Shared,input:ProjectMilestoneInput)->Result<String,String>{
    let project=input.project.trim().to_string();
    let title=input.title.trim().to_string();
    if title.is_empty()||title.chars().count()>120{return Err("Tên milestone phải từ 1 đến 120 ký tự".into());}
    check_opt_date(&input.due_date)?;
    let conn=lock_db(sh);
    if !project_sections(&conn)?.contains(&project){return Err("Không tìm thấy Project".into());}
    let mut rows=load_project_milestones(&conn)?;
    let id=input.id.filter(|id|!id.is_empty()).unwrap_or_else(||uuid::Uuid::new_v4().to_string());
    if let Some(existing)=rows.iter_mut().find(|m|m.id==id){
        existing.project=project;existing.title=title;existing.due_date=input.due_date;existing.done=input.done;
    }else{
        rows.push(ProjectMilestone{id:id.clone(),project,title,due_date:input.due_date,done:input.done});
    }
    save_project_milestones(&conn,&rows)?;
    Ok(id)
}
pub fn delete_project_milestone(sh:&Shared,id:&str)->Result<(),String>{
    let conn=lock_db(sh);
    let mut rows=load_project_milestones(&conn)?;
    let before=rows.len();rows.retain(|m|m.id!=id);
    if rows.len()==before{return Err("Không tìm thấy milestone".into());}
    save_project_milestones(&conn,&rows)
}

pub fn project_period_summary(sh:&Shared,from:&str,to:&str)->Result<Vec<ProjectPeriodSummary>,String>{
    let from_date=NaiveDate::parse_from_str(from,"%Y-%m-%d").map_err(|_|"Ngày bắt đầu không hợp lệ")?;
    let to_date=NaiveDate::parse_from_str(to,"%Y-%m-%d").map_err(|_|"Ngày kết thúc không hợp lệ")?;
    if to_date<from_date||to_date-from_date>Duration::days(366){return Err("Khoảng tổng hợp tối đa là 367 ngày".into());}
    let conn=lock_db(sh);
    let mut st=conn.prepare("SELECT t.section,
        COALESCE((SELECT SUM(sst.minutes) FROM schedule_session_tasks sst JOIN schedule_sessions ss ON ss.id=sst.session_id WHERE sst.task_id=t.id AND ss.deleted=0 AND ss.done=1 AND ss.day BETWEEN ?1 AND ?2),0),
        CASE WHEN t.done_at IS NOT NULL AND date(t.done_at/1000,'unixepoch','localtime') BETWEEN ?1 AND ?2 THEN 1 ELSE 0 END
        FROM tasks t WHERE t.deleted=0 AND t.section<>'' ORDER BY t.section COLLATE NOCASE").map_err(|e|e.to_string())?;
    let rows=st.query_map(params![from,to],|r|Ok(ProjectPeriodSummary{project:r.get(0)?,completed_minutes:r.get(1)?,tasks_completed:r.get(2)?})).map_err(|e|e.to_string())?;
    let mut totals:HashMap<String,ProjectPeriodSummary>=HashMap::new();
    for row in rows{let row=row.map_err(|e|e.to_string())?;let total=totals.entry(row.project.clone()).or_insert(ProjectPeriodSummary{project:row.project,completed_minutes:0,tasks_completed:0});total.completed_minutes+=row.completed_minutes;total.tasks_completed+=row.tasks_completed;}
    let mut out:Vec<_>=totals.into_values().collect();out.sort_by(|a,b|a.project.cmp(&b.project));Ok(out)
}

const CARD_SQL: &str = "SELECT t.id, t.title, t.category_id, c.name, c.color, t.est_minutes, t.planned_date, t.done, t.notes,
    (SELECT COUNT(*) FROM task_items i WHERE i.task_id = t.id AND i.deleted = 0),
    (SELECT COUNT(*) FROM task_items i WHERE i.task_id = t.id AND i.deleted = 0 AND i.done = 1),
    t.status, t.section, t.start_date, t.due_date, t.sort_order, t.recur, t.remind_time, t.scheduling_type, t.priority, t.min_session_minutes, t.execution_mode, t.max_session_minutes, t.max_sessions_per_day,
    (SELECT COALESCE(SUM(sst.minutes),0) FROM schedule_session_tasks sst JOIN schedule_sessions ss ON ss.id=sst.session_id WHERE sst.task_id=t.id AND ss.deleted=0 AND ss.done=1), t.work_category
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
        status: r.get(11)?,
        section: r.get(12)?,
        start_date: non_empty(r.get::<_, String>(13)?),
        due_date: non_empty(r.get::<_, String>(14)?),
        sort_order: r.get(15)?,
        recur: r.get(16)?,
        remind_time: r.get(17)?,
        scheduling_type: r.get(18)?,
        priority: r.get(19)?,
        min_session_minutes: r.get(20)?,
        execution_mode: r.get(21)?,
        max_session_minutes: r.get(22)?,
        max_sessions_per_day: r.get(23)?,
        completed_minutes: r.get(24)?,
        work_category: r.get(25)?,
    })
}

fn non_empty(s: String) -> Option<String> {
    if s.is_empty() { None } else { Some(s) }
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

/// Hạn của việc: hạn hoàn thành nếu có, nếu không thì ngày lên lịch (rỗng/NULL = chưa có hạn).
const DEADLINE_SQL: &str = "COALESCE(NULLIF(t.due_date,''), NULLIF(t.planned_date,''))";

/// Việc chưa xong có hạn trước hôm nay (tính cả hạn hoàn thành, không chỉ ngày lên lịch).
pub fn overdue_cards(sh: &Shared) -> Vec<TaskCard> {
    let conn = lock_db(sh);
    let today = date_string(0);
    let sql = format!("{CARD_SQL} WHERE t.deleted = 0 AND t.done = 0 AND {DEADLINE_SQL} < ?1 ORDER BY {DEADLINE_SQL} ASC, t.created_at ASC LIMIT 200");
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

/// Chuyển mọi việc quá hạn sang ngày `to`: đổi ngày lên lịch, và dời hạn hoàn thành đã qua sang cùng ngày.
pub fn move_overdue(sh: &Shared, to: &str) -> Result<String, String> {
    NaiveDate::parse_from_str(to, "%Y-%m-%d").map_err(|_| "Ngày không hợp lệ")?;
    let n = lock_db(sh)
        .execute(
            "UPDATE tasks SET planned_date=?1,
               due_date = CASE WHEN due_date <> '' AND due_date < ?3 THEN ?1 ELSE due_date END,
               updated_at=?2
             WHERE done=0 AND deleted=0 AND COALESCE(NULLIF(due_date,''), NULLIF(planned_date,'')) < ?3",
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

// ---------------------------------------------------------------- Truy vấn cho List / Board / Timeline

#[derive(Deserialize, Default)]
pub struct TaskQuery {
    /// Lọc theo trạng thái; rỗng/None = tất cả.
    #[serde(default)]
    pub statuses: Option<Vec<String>>,
    #[serde(default)]
    pub category_id: Option<String>,
    #[serde(default)]
    pub section: Option<String>,
    /// Tìm theo tên (không phân biệt hoa thường).
    #[serde(default)]
    pub search: Option<String>,
    /// Chỉ lấy việc có ngày nằm trong [from, to] (planned/start/due), kèm việc chưa có ngày nếu `include_undated`.
    #[serde(default)]
    pub from: Option<String>,
    #[serde(default)]
    pub to: Option<String>,
    #[serde(default)]
    pub include_undated: bool,
    /// "manual" (mặc định) | "due" | "created"
    #[serde(default)]
    pub sort: Option<String>,
    #[serde(default)]
    pub limit: Option<i64>,
}

/// Dùng chung cho List, Board và Timeline: một nguồn dữ liệu, nhiều cách hiển thị.
pub fn query_tasks(sh: &Shared, q: TaskQuery) -> Result<Vec<TaskCard>, String> {
    if let Some(sts) = &q.statuses {
        for s in sts { check_status(s)?; }
    }
    for d in [&q.from, &q.to].into_iter().flatten() { check_opt_date(d)?; }
    let sort = match q.sort.as_deref() {
        Some("due") => "(CASE WHEN t.due_date = '' THEN 1 ELSE 0 END), t.due_date ASC, t.sort_order ASC",
        Some("created") => "t.created_at DESC",
        _ => "t.section ASC, t.sort_order ASC, t.created_at ASC",
    };
    let mut sql = format!("{CARD_SQL} WHERE t.deleted = 0");
    let mut args: Vec<rusqlite::types::Value> = Vec::new();
    if let Some(sts) = q.statuses.as_ref().filter(|s| !s.is_empty()) {
        let ph = sts.iter().map(|_| "?").collect::<Vec<_>>().join(",");
        sql.push_str(&format!(" AND t.status IN ({ph})"));
        args.extend(sts.iter().cloned().map(rusqlite::types::Value::from));
    }
    if let Some(c) = q.category_id.as_ref().filter(|c| !c.is_empty()) {
        sql.push_str(" AND t.category_id = ?");
        args.push(c.clone().into());
    }
    if let Some(sec) = &q.section {
        sql.push_str(" AND t.section = ?");
        args.push(sec.clone().into());
    }
    if let Some(txt) = q.search.as_ref().map(|s| s.trim()).filter(|s| !s.is_empty()) {
        sql.push_str(" AND lower(t.title) LIKE ? ESCAPE '\\'");
        let esc = txt.to_lowercase().replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
        args.push(format!("%{esc}%").into());
    }
    if let (Some(from), Some(to)) = (&q.from, &q.to) {
        let in_range = "((t.planned_date <> '' AND t.planned_date BETWEEN ? AND ?)
            OR (t.due_date <> '' AND t.due_date BETWEEN ? AND ?)
            OR (t.start_date <> '' AND t.start_date <= ? AND (t.due_date = '' OR t.due_date >= ?)))";
        let undated = "(t.planned_date = '' AND t.due_date = '' AND t.start_date = '')";
        if q.include_undated {
            sql.push_str(&format!(" AND ({in_range} OR {undated})"));
        } else {
            sql.push_str(&format!(" AND {in_range}"));
        }
        for v in [from, to, from, to, to, from] { args.push(v.clone().into()); }
    }
    sql.push_str(&format!(" ORDER BY {sort} LIMIT {}", q.limit.unwrap_or(1000).clamp(1, 5000)));
    let conn = lock_db(sh);
    let mut st = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = st.query_map(rusqlite::params_from_iter(args.iter()), card_of).map_err(|e| e.to_string())?;
    Ok(rows.flatten().collect())
}

/// Timeline: đổi ngày bắt đầu / hạn (None hoặc rỗng = xóa ngày).
pub fn set_task_dates(sh: &Shared, id: &str, start: Option<String>, due: Option<String>) -> Result<(), String> {
    let (start, due) = (start.unwrap_or_default(), due.unwrap_or_default());
    check_opt_date(&start)?;
    check_opt_date(&due)?;
    check_range(&start, &due)?;
    lock_db(sh)
        .execute(
            "UPDATE tasks SET start_date=?1, due_date=?2, updated_at=?3 WHERE id=?4 AND deleted=0",
            params![start, due, db::now_ms(), id],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Chuyển việc sang section khác (rỗng = không section).
pub fn set_task_section(sh: &Shared, id: &str, section: &str) -> Result<(), String> {
    let section = section.trim();
    if section.chars().count() > 60 {
        return Err("Tên section tối đa 60 ký tự".into());
    }
    let conn=lock_db(sh);
    move_task_project(&conn,id,section,db::now_ms())
}

fn move_task_project(conn:&Connection,id:&str,section:&str,now:i64)->Result<(),String>{
    let topic=project_topics(conn)?.get(section).filter(|id|check_topic(conn,id).is_ok()).cloned();
    if section.is_empty(){
        conn.execute("UPDATE tasks SET section=?1,updated_at=?2 WHERE id=?3 AND deleted=0",params![section,now,id])
    }else{
        conn.execute("UPDATE tasks SET section=?1,category_id=?4,updated_at=?2 WHERE id=?3 AND deleted=0",params![section,now,id,topic])
    }.map(|_|()).map_err(|e|e.to_string())
}

/// Kéo thả sắp xếp: `ids` là thứ tự mới của một nhóm (một section hoặc một cột).
/// Có thể kèm `status` / `section` mới khi thẻ được thả sang nhóm khác.
pub fn reorder_tasks(sh: &Shared, ids: Vec<String>, status: Option<String>, section: Option<String>) -> Result<(), String> {
    if let Some(st) = &status { check_status(st)?; }
    if let Some(sec) = &section {
        if sec.chars().count() > 60 { return Err("Tên section tối đa 60 ký tự".into()); }
    }
    let conn = lock_db(sh);
    let now = db::now_ms();
    conn.execute_batch("BEGIN").map_err(|e| e.to_string())?;
    let res = (|| -> Result<(), String> {
        for (i, id) in ids.iter().enumerate() {
            conn.execute(
                "UPDATE tasks SET sort_order=?1, updated_at=?2 WHERE id=?3 AND deleted=0",
                params![(i as i64 + 1) * 10, now, id],
            )
            .map_err(|e| e.to_string())?;
            if let Some(sec) = &section {
                move_task_project(&conn,id,sec.trim(),now)?;
            }
            if let Some(st) = &status {
                apply_status(&conn, id, st, now)?;
            }
        }
        Ok(())
    })();
    match res {
        Ok(()) => conn.execute_batch("COMMIT").map_err(|e| e.to_string()),
        Err(e) => {
            let _ = conn.execute_batch("ROLLBACK");
            Err(e)
        }
    }
}

/// Danh sách section đang dùng (để hiển thị nhóm trong List).
pub fn list_sections(sh: &Shared) -> Vec<String> {
    let conn = lock_db(sh);
    project_sections(&conn).unwrap_or_default()
}

const PROJECT_SECTIONS_KEY:&str="project_sections.v1";
const PROJECT_TOPICS_KEY:&str="project_topics.v1";
const PROJECT_RANKS_KEY:&str="project_ranks.v1";
pub fn project_ranks(conn:&Connection)->Result<HashMap<String,i64>,String>{
    let raw:Option<String>=conn.query_row("SELECT value FROM synced_settings WHERE key=?1",[PROJECT_RANKS_KEY],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    Ok(raw.and_then(|s|serde_json::from_str::<HashMap<String,i64>>(&s).ok()).unwrap_or_default().into_iter().map(|(k,v)|(k,v.clamp(1,10))).collect())
}
fn save_project_ranks(conn:&Connection,ranks:&HashMap<String,i64>,now:i64)->Result<(),String>{
    let json=serde_json::to_string(ranks).map_err(|e|e.to_string())?;
    conn.execute("INSERT INTO synced_settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",params![PROJECT_RANKS_KEY,json,now]).map_err(|e|e.to_string())?;
    Ok(())
}
pub fn get_project_ranks(sh:&Shared)->Result<HashMap<String,i64>,String>{project_ranks(&lock_db(sh))}
pub fn set_project_rank(sh:&Shared,project:&str,rank:i64)->Result<(),String>{
    if !(1..=10).contains(&rank){return Err("Rank Project phải từ 1 đến 10".into());}
    let conn=lock_db(sh);if !project_sections(&conn)?.iter().any(|p|p==project){return Err("Không tìm thấy Project".into());}
    let mut ranks=project_ranks(&conn)?;ranks.insert(project.to_string(),rank);save_project_ranks(&conn,&ranks,db::now_ms())
}
pub fn project_topics(conn:&Connection)->Result<HashMap<String,String>,String>{
    let raw:Option<String>=conn.query_row("SELECT value FROM synced_settings WHERE key=?1",[PROJECT_TOPICS_KEY],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    Ok(raw.and_then(|s|serde_json::from_str(&s).ok()).unwrap_or_default())
}
fn save_project_topics(conn:&Connection,links:&HashMap<String,String>,now:i64)->Result<(),String>{
    let json=serde_json::to_string(links).map_err(|e|e.to_string())?;
    conn.execute("INSERT INTO synced_settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
        params![PROJECT_TOPICS_KEY,json,now]).map_err(|e|e.to_string())?;
    Ok(())
}
pub fn replace_project_topic(conn:&Connection,from:&str,to:Option<&str>,now:i64)->Result<(),String>{
    let mut links=project_topics(conn)?;
    if !links.values().any(|v|v==from){return Ok(());}
    if let Some(to)=to{for value in links.values_mut(){if value==from{*value=to.to_string();}}}
    else{links.retain(|_,v|v!=from);}
    save_project_topics(conn,&links,now)
}
fn check_topic(conn:&Connection,id:&str)->Result<(),String>{
    let exists:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0)",[id],|r|r.get(0)).map_err(|e|e.to_string())?;
    if !exists{return Err("Chủ đề không tồn tại".into());} Ok(())
}
fn ensure_project_topic(conn:&Connection,name:&str,device:&str,now:i64)->Result<String,String>{
    let mut st=conn.prepare("SELECT id,name FROM work_categories WHERE deleted=0").map_err(|e|e.to_string())?;
    let rows=st.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(|e|e.to_string())?;
    for row in rows{let (id,n)=row.map_err(|e|e.to_string())?;if n.to_lowercase()==name.to_lowercase(){return Ok(id);}}
    drop(st);
    let id=uuid::Uuid::new_v4().to_string();
    conn.execute("INSERT INTO work_categories(id,device_id,name,color,kind,sort_order,created_at,updated_at) VALUES(?1,?2,?3,'#4f8cff','valuable',0,?4,?4)",
        params![id,device,name,now]).map_err(|e|e.to_string())?;
    Ok(id)
}
fn project_sections(conn:&rusqlite::Connection)->Result<Vec<String>,String>{
    let raw:Option<String>=conn.query_row("SELECT value FROM synced_settings WHERE key=?1",[PROJECT_SECTIONS_KEY],|r|r.get(0)).optional().map_err(|e|e.to_string())?;
    let mut names=raw.and_then(|s|serde_json::from_str::<Vec<String>>(&s).ok()).unwrap_or_default();
    let mut st=conn.prepare("SELECT DISTINCT section FROM tasks WHERE deleted=0 AND section<>''").map_err(|e|e.to_string())?;
    for name in st.query_map([],|r|r.get::<_,String>(0)).map_err(|e|e.to_string())? {
        let name=name.map_err(|e|e.to_string())?;
        if !names.contains(&name){names.push(name);}
    }
    names.sort();names.dedup();Ok(names)
}
pub fn list_sections_conn(conn:&rusqlite::Connection)->Result<Vec<String>,String>{ project_sections(conn) }
// Sections are the projects shown in the project timeline. Keep empty projects in synced settings.
fn manage_sections(conn:&rusqlite::Connection,device:&str,action:&str,names:Vec<String>,new_name:Option<String>,topic:Option<String>)->Result<(),String>{
    let tx=conn.unchecked_transaction().map_err(|e|e.to_string())?;
    let mut projects=project_sections(&tx)?;
    let mut links=project_topics(&tx)?;
    let mut ranks=project_ranks(&tx)?;
    let mut milestones=load_project_milestones(&tx)?;
    let clean=|s:&str|->Result<String,String>{
        let s=s.trim();if s.is_empty()||s.chars().count()>60{return Err("Tên Project phải từ 1 đến 60 ký tự".into());} Ok(s.to_string())
    };
    let now=db::now_ms();
    match action {
        "create"=>{
            let name=clean(new_name.as_deref().unwrap_or(""))?;
            if projects.contains(&name){return Err("Project đã tồn tại".into());}
            let id=if let Some(id)=topic{check_topic(&tx,&id)?;id}else{ensure_project_topic(&tx,&name,device,now)?};
            links.insert(name.clone(),id);
            ranks.insert(name.clone(),5);
            projects.push(name);
        }
        "rename"=>{
            if names.len()!=1{return Err("Chọn một Project để đổi tên".into());}
            let from=clean(&names[0])?;let to=clean(new_name.as_deref().unwrap_or(""))?;
            if !projects.contains(&from){return Err("Không tìm thấy Project".into());}
            if from==to{return Ok(());}
            if projects.contains(&to){return Err("Tên Project đã tồn tại".into());}
            tx.execute("UPDATE tasks SET section=?1,updated_at=?2 WHERE section=?3 AND deleted=0",params![to,now,from]).map_err(|e|e.to_string())?;
            if let Some(id)=links.remove(&from){links.insert(to.clone(),id);}
            if let Some(rank)=ranks.remove(&from){ranks.insert(to.clone(),rank);}
            for milestone in &mut milestones{if milestone.project==from{milestone.project=to.clone();}}
            projects.retain(|n|n!=&from);projects.push(to);
        }
        "delete"=>{
            if names.is_empty(){return Err("Chọn Project cần xóa".into());}
            let names:Vec<String>=names.iter().map(|n|clean(n)).collect::<Result<_,_>>()?;
            if names.iter().any(|n|!projects.contains(n)){return Err("Không tìm thấy Project".into());}
            for name in &names{tx.execute("UPDATE tasks SET deleted=1,updated_at=?1 WHERE section=?2 AND deleted=0",params![now,name]).map_err(|e|e.to_string())?;links.remove(name);}
            for name in &names{ranks.remove(name);}
            milestones.retain(|m|!names.contains(&m.project));
            projects.retain(|n|!names.contains(n));
        }
        "set_topic"=>{
            if names.len()!=1||!projects.contains(&names[0]){return Err("Không tìm thấy Project".into());}
            if let Some(id)=topic.as_deref(){check_topic(&tx,id)?;}
            tx.execute("UPDATE tasks SET category_id=?1,updated_at=?2 WHERE section=?3 AND deleted=0",
                params![topic,now,names[0]]).map_err(|e|e.to_string())?;
            if let Some(id)=topic{check_topic(&tx,&id)?;links.insert(names[0].clone(),id);}
            else{links.remove(&names[0]);}
        }
        _=>return Err("Thao tác Project không hợp lệ".into()),
    }
    let json=serde_json::to_string(&projects).map_err(|e|e.to_string())?;
    tx.execute("INSERT INTO synced_settings(key,value,updated_at) VALUES(?1,?2,?3) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",
        params![PROJECT_SECTIONS_KEY,json,now]).map_err(|e|e.to_string())?;
    save_project_topics(&tx,&links,now)?;
    save_project_ranks(&tx,&ranks,now)?;
    save_project_milestones(&tx,&milestones)?;
    tx.commit().map_err(|e|e.to_string())
}
pub fn manage_projects(sh:&Shared,action:&str,names:Vec<String>,new_name:Option<String>,topic:Option<String>)->Result<(),String>{
    manage_sections(&lock_db(sh),&sh.device_id,action,names,new_name,topic)
}

#[cfg(test)]
mod project_section_tests {
    use super::*;
    use std::sync::{atomic::{AtomicBool,AtomicU8,AtomicU64},Arc,Mutex};
    #[test]
    fn create_rename_delete_projects_preserves_other_tasks(){
        let conn=Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE tasks(id TEXT,section TEXT,category_id TEXT,deleted INTEGER,updated_at INTEGER);
          CREATE TABLE synced_settings(key TEXT PRIMARY KEY,value TEXT,updated_at INTEGER);
          CREATE TABLE work_categories(id TEXT PRIMARY KEY,device_id TEXT,name TEXT,color TEXT,kind TEXT,sort_order INTEGER,created_at INTEGER,updated_at INTEGER,deleted INTEGER DEFAULT 0);
          INSERT INTO tasks VALUES('a','Existing',NULL,0,0),('b','Other',NULL,0,0);").unwrap();
        manage_sections(&conn,"test","create",vec![],Some("Empty".into()),None).unwrap();
        assert!(project_sections(&conn).unwrap().contains(&"Empty".into()));
        assert!(manage_sections(&conn,"test","rename",vec!["Existing".into()],Some("Other".into()),None).is_err());
        manage_sections(&conn,"test","rename",vec!["Existing".into()],Some("Renamed".into()),None).unwrap();
        let section:String=conn.query_row("SELECT section FROM tasks WHERE id='a'",[],|r|r.get(0)).unwrap();
        assert_eq!(section,"Renamed");
        manage_sections(&conn,"test","delete",vec!["Renamed".into(),"Empty".into()],None,None).unwrap();
        let remaining:i64=conn.query_row("SELECT count(*) FROM tasks WHERE deleted=0",[],|r|r.get(0)).unwrap();
        assert_eq!(remaining,1);
        assert_eq!(project_sections(&conn).unwrap(),vec!["Other".to_string()]);
    }
    #[test]
    fn project_rank_is_clamped_and_follows_rename_delete(){
        let conn=Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE tasks(id TEXT,section TEXT,category_id TEXT,deleted INTEGER,updated_at INTEGER);
          CREATE TABLE synced_settings(key TEXT PRIMARY KEY,value TEXT,updated_at INTEGER);
          CREATE TABLE work_categories(id TEXT PRIMARY KEY,device_id TEXT,name TEXT,color TEXT,kind TEXT,sort_order INTEGER,created_at INTEGER,updated_at INTEGER,deleted INTEGER DEFAULT 0);").unwrap();
        manage_sections(&conn,"test","create",vec![],Some("Books".into()),None).unwrap();
        let mut ranks=project_ranks(&conn).unwrap();assert_eq!(ranks.get("Books"),Some(&5));
        ranks.insert("Books".into(),99);save_project_ranks(&conn,&ranks,2).unwrap();
        assert_eq!(project_ranks(&conn).unwrap().get("Books"),Some(&10));
        manage_sections(&conn,"test","rename",vec!["Books".into()],Some("Reading".into()),None).unwrap();
        assert_eq!(project_ranks(&conn).unwrap().get("Reading"),Some(&10));
        manage_sections(&conn,"test","delete",vec!["Reading".into()],None,None).unwrap();
        assert!(!project_ranks(&conn).unwrap().contains_key("Reading"));
    }
    #[test]
    fn changing_project_topic_updates_its_tasks_and_move_uses_destination_topic(){
        let conn=Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE tasks(id TEXT,section TEXT,category_id TEXT,deleted INTEGER,updated_at INTEGER);
          CREATE TABLE synced_settings(key TEXT PRIMARY KEY,value TEXT,updated_at INTEGER);
          CREATE TABLE work_categories(id TEXT PRIMARY KEY,device_id TEXT,name TEXT,color TEXT,kind TEXT,sort_order INTEGER,created_at INTEGER,updated_at INTEGER,deleted INTEGER DEFAULT 0);
          INSERT INTO work_categories(id,device_id,name,color,kind,sort_order,created_at,updated_at) VALUES('one','test','One','#fff','valuable',0,1,1),('two','test','Two','#fff','valuable',0,1,1);
          INSERT INTO tasks VALUES('task','A','one',0,1);").unwrap();
        manage_sections(&conn,"test","create",vec![],Some("B".into()),Some("two".into())).unwrap();
        move_task_project(&conn,"task","B",2).unwrap();
        let row:(String,String)=conn.query_row("SELECT section,category_id FROM tasks WHERE id='task'",[],|r|Ok((r.get(0)?,r.get(1)?))).unwrap();
        assert_eq!(row,("B".into(),"two".into()));
        manage_sections(&conn,"test","set_topic",vec!["B".into()],None,Some("one".into())).unwrap();
        let topic:String=conn.query_row("SELECT category_id FROM tasks WHERE id='task'",[],|r|r.get(0)).unwrap();
        assert_eq!(topic,"one");
    }
    #[test]
    fn milestones_follow_project_rename_and_are_removed_with_project(){
        let conn=Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE tasks(id TEXT,section TEXT,category_id TEXT,deleted INTEGER,updated_at INTEGER);
          CREATE TABLE synced_settings(key TEXT PRIMARY KEY,value TEXT,updated_at INTEGER);
          CREATE TABLE work_categories(id TEXT PRIMARY KEY,device_id TEXT,name TEXT,color TEXT,kind TEXT,sort_order INTEGER,created_at INTEGER,updated_at INTEGER,deleted INTEGER DEFAULT 0);
          INSERT INTO synced_settings VALUES('project_sections.v1','[\"Books\",\"Other\"]',1);").unwrap();
        let milestone=ProjectMilestone{id:"m1".into(),project:"Books".into(),title:"Finish chapter 1".into(),due_date:"2026-12-30".into(),done:false};
        save_project_milestones(&conn,&[milestone]).unwrap();
        manage_sections(&conn,"test","rename",vec!["Books".into()],Some("Reading".into()),None).unwrap();
        let rows=load_project_milestones(&conn).unwrap();
        assert_eq!(rows[0].project,"Reading");
        manage_sections(&conn,"test","delete",vec!["Reading".into()],None,None).unwrap();
        assert!(load_project_milestones(&conn).unwrap().is_empty());
    }
    #[test]
    fn milestone_store_round_trips_title_deadline_and_completion(){
        let conn=Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE synced_settings(key TEXT PRIMARY KEY,value TEXT,updated_at INTEGER);").unwrap();
        let row=ProjectMilestone{id:"m2".into(),project:"Reading".into(),title:"Read book".into(),due_date:"2027-01-05".into(),done:true};
        save_project_milestones(&conn,&[row.clone()]).unwrap();
        let rows=load_project_milestones(&conn).unwrap();
        assert_eq!(rows.len(),1);
        assert_eq!(rows[0].id,row.id);
        assert_eq!(rows[0].title,row.title);
        assert_eq!(rows[0].due_date,row.due_date);
        assert!(rows[0].done);
    }
    #[test]
    fn period_summary_counts_session_minutes_without_join_duplication(){
        let conn=crate::db::open(std::path::Path::new(":memory:")).unwrap();
        conn.execute("INSERT INTO tasks(id,device_id,title,est_minutes,planned_date,section,done,done_at,created_at,updated_at) VALUES('t1','test','Book',70,'','Reading',1,1798718400000,1,1)",[]).unwrap();
        conn.execute("INSERT INTO tasks(id,device_id,title,est_minutes,planned_date,section,done,done_at,created_at,updated_at) VALUES('t2','test','Notes',20,'','Reading',0,NULL,1,1)",[]).unwrap();
        for (id,minutes) in [("s1",30_i64),("s2",40_i64)]{
            conn.execute("INSERT INTO schedule_sessions(id,task_id,day,start_time,end_time,duration_minutes,source,locked,deleted,done,created_at,updated_at) VALUES(?1,'t1','2026-12-30','09:00','10:00',?2,'scheduler',1,0,1,1,1)",params![id,minutes]).unwrap();
            conn.execute("INSERT INTO schedule_session_tasks(session_id,task_id,minutes) VALUES(?1,'t1',?2)",params![id,minutes]).unwrap();
        }
        conn.execute("INSERT INTO schedule_sessions(id,task_id,day,start_time,end_time,duration_minutes,source,locked,deleted,done,created_at,updated_at) VALUES('s3','t2','2026-12-30','10:00','10:20',20,'scheduler',1,0,1,1,1)",[]).unwrap();
        conn.execute("INSERT INTO schedule_session_tasks(session_id,task_id,minutes) VALUES('s3','t2',20)",[]).unwrap();
        let sh=Shared{state:AtomicU8::new(0),shutdown:AtomicBool::new(false),live:Mutex::new(Default::default()),db:Mutex::new(conn),device_id:"test".into(),settings:Default::default(),url_ok:Arc::new(AtomicU64::new(0)),url_fail:Arc::new(AtomicU64::new(0)),started_at_ms:0,data_dir:String::new(),config_dir:String::new(),handle:Mutex::new(None)};
        let rows=project_period_summary(&sh,"2026-12-28","2027-01-03").unwrap();
        assert_eq!(rows.len(),1);
        assert_eq!(rows[0].project,"Reading");
        assert_eq!(rows[0].completed_minutes,90);
        assert_eq!(rows[0].tasks_completed,1);
    }
}

// ---------------------------------------------------------------- Cấu hình dùng chung và sao lưu

const BOARD_COLUMNS_KEY: &str = "board_columns";

/// Các cột tự thêm trên Bảng (không gồm Chưa làm / Đang làm / Đã xong). Đồng bộ giữa các máy.
pub fn get_board_columns(sh: &Shared) -> Vec<String> {
    let conn = lock_db(sh);
    let v: Option<String> = conn
        .query_row("SELECT value FROM synced_settings WHERE key=?1", [BOARD_COLUMNS_KEY], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    v.and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok()).unwrap_or_default()
}

pub fn set_board_columns(sh: &Shared, cols: Vec<String>) -> Result<(), String> {
    let mut out: Vec<String> = Vec::new();
    for c in cols {
        let c = c.trim().to_string();
        if STATUSES.contains(&c.as_str()) {
            continue;
        }
        check_status(&c)?;
        if !out.contains(&c) {
            out.push(c);
        }
    }
    if out.len() > 50 {
        return Err("Tối đa 50 cột tự thêm".into());
    }
    let json = serde_json::to_string(&out).map_err(|e| e.to_string())?;
    lock_db(sh)
        .execute(
            "INSERT INTO synced_settings(key,value,updated_at) VALUES(?1,?2,?3)
             ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
            params![BOARD_COLUMNS_KEY, json, db::now_ms()],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// Sao lưu toàn bộ cơ sở dữ liệu thành một file SQLite nhất quán trong thư mục `backups`,
/// giữ 10 bản mới nhất. Trả về đường dẫn file vừa tạo.
pub fn backup_database(sh: &Shared) -> Result<String, String> {
    let dir = std::path::Path::new(&sh.data_dir).join("backups");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục sao lưu: {e}"))?;
    let name = format!("personalos-{}.sqlite", chrono::Local::now().format("%Y%m%d-%H%M%S"));
    let path = dir.join(&name);
    let path_str = path.to_str().ok_or("Đường dẫn sao lưu không hợp lệ")?.to_string();
    lock_db(sh).execute("VACUUM INTO ?1", [&path_str]).map_err(|e| format!("Sao lưu thất bại: {e}"))?;
    // Chỉ giữ 10 bản mới nhất (tên file có thời gian nên sắp theo tên là sắp theo thời gian).
    if let Ok(rd) = std::fs::read_dir(&dir) {
        let mut files: Vec<_> = rd
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.file_name().and_then(|n| n.to_str()).map_or(false, |n| n.starts_with("personalos-") && n.ends_with(".sqlite")))
            .collect();
        files.sort();
        let excess = files.len().saturating_sub(10);
        for old in files.into_iter().take(excess) {
            let _ = std::fs::remove_file(old);
        }
    }
    Ok(path_str)
}

// ---------------------------------------------------------------- Mục tiêu

#[derive(Serialize, Clone, Debug)]
pub struct GoalRow {
    pub id: String,
    pub category_id: String,
    pub project_name: String,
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
        for (id, cid, _category_name, color, kind, _period, target) in rows.flatten() {
            let limit = kind == "distracting";
            let daily = day_actual.get(&Some(cid.clone())).copied().unwrap_or(0);
            let weekly = week_actual.get(&Some(cid.clone())).copied().unwrap_or(0);
            weeks.push(GoalRow { id: format!("{id}-week"), category_id: cid.clone(), project_name: _category_name.clone(), name: _category_name.clone(), color: color.clone(), limit, kind: kind.clone(), period: "week".into(), target_ms: target * 60_000 * 7, actual_ms: weekly, scope: scope.to_string() });
            out.push(GoalRow { id, category_id: cid, project_name: _category_name.clone(), name: _category_name, color, limit, kind, period: "day".into(), target_ms: target * 60_000, actual_ms: daily, scope: scope.to_string() });
        }
    }
    out.extend(weeks);
    out
}

pub fn project_goal_rows(
    conn: &Connection,
    day_actual: &HashMap<String, i64>,
    week_actual: &HashMap<String, i64>,
    scope: &str,
) -> Vec<GoalRow> {
    let mut out = Vec::new();
    let Ok(mut st) = conn.prepare(
        "SELECT g.id, g.category_id, COALESCE(c.color,'#9aa7a3'), c.kind, g.target_minutes
         FROM goals g JOIN work_categories c ON c.id = g.category_id AND c.deleted = 0
         WHERE g.deleted = 0 AND g.scope = ?1 AND g.period = 'day' ORDER BY c.sort_order ASC, c.name ASC",
    ) else { return out; };
    let rows = st.query_map([scope], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?, r.get::<_, i64>(4)?)));
    let project_topics = project_topics(conn).unwrap_or_default();
    let mut weeks = Vec::new();
    if let Ok(rows) = rows {
        for (id, cid, color, kind, target) in rows.flatten() {
            let limit = kind == "distracting";
            for (project, _) in project_topics.iter().filter(|entry| entry.1.as_str() == cid.as_str()) {
                let daily = day_actual.get(project).copied().unwrap_or(0);
                let weekly = week_actual.get(project).copied().unwrap_or(0);
                let project_id = format!("{id}-{project}");
                weeks.push(GoalRow { id: format!("{project_id}-week"), category_id: cid.clone(), project_name: project.clone(), name: project.clone(), color: color.clone(), limit, kind: kind.clone(), period: "week".into(), target_ms: target * 60_000 * 7, actual_ms: weekly, scope: scope.to_string() });
                out.push(GoalRow { id: project_id, category_id: cid.clone(), project_name: project.clone(), name: project.clone(), color: color.clone(), limit, kind: kind.clone(), period: "day".into(), target_ms: target * 60_000, actual_ms: daily, scope: scope.to_string() });
            }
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

#[cfg(test)]
mod goal_project_tests {
    use super::*;

    #[test]
    fn dashboard_goal_rows_use_project_names_and_project_activity() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE synced_settings(key TEXT PRIMARY KEY,value TEXT,updated_at INTEGER);
             CREATE TABLE work_categories(id TEXT PRIMARY KEY,name TEXT,color TEXT,kind TEXT,sort_order INTEGER,deleted INTEGER);
             CREATE TABLE goals(id TEXT PRIMARY KEY,category_id TEXT,scope TEXT,deleted INTEGER,period TEXT,target_minutes INTEGER);
             INSERT INTO work_categories VALUES('topic_reading','Reading','#456789','valuable',0,0);
             INSERT INTO goals VALUES('goal_reading','topic_reading','windows',0,'day',30);",
        )
        .unwrap();
        save_project_topics(&conn, &HashMap::from([("Book Project".to_string(), "topic_reading".to_string())]), 1).unwrap();

        let day = HashMap::from([("Book Project".to_string(), 20 * 60_000)]);
        let rows = project_goal_rows(&conn, &day, &HashMap::new(), "windows");

        assert_eq!(rows.len(), 2);
        let daily = rows.iter().find(|row| row.period == "day").unwrap();
        assert_eq!(daily.name, "Book Project");
        assert_eq!(daily.project_name, "Book Project");
        assert_eq!(daily.actual_ms, 20 * 60_000);
        assert_eq!(daily.target_ms, 30 * 60_000);
    }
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
