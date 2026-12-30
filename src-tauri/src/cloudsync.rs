//! Đồng bộ Kế hoạch với máy chủ Cloudflare (định dạng bản ghi: docs/SYNC.md).
//!
//! Mỗi vòng: kéo bản ghi mới → áp dụng (bản sửa sau cùng thắng) → đẩy bản ghi cục bộ đã thay đổi.
//! Chỉ đồng bộ Kế hoạch: việc, việc con, chủ đề, mục tiêu, cột Bảng. Dữ liệu theo dõi hoạt động
//! (tên cửa sổ, URL, phân loại, quy tắc, iOS) không bao giờ rời máy.
use crate::{
    agent::{lock_db, Shared},
    db, logger,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Serialize;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

const PUSH_CHUNK: usize = 100;
const PENDING_LIMIT: i64 = 1000;
const MAX_PULL_PAGES: usize = 500;
const MAX_SKEW_MS: i64 = 5 * 60_000;
const INTERVAL_SECS: u64 = 60;
/// Thứ tự áp dụng khi kéo về: chủ đề trước việc, việc trước việc con.
const KIND_ORDER: [&str; 9] = ["category", "task", "task_item", "routine_template", "routine_occurrence", "daily_event", "schedule_session", "goal", "setting"];

static RUNNING: AtomicBool = AtomicBool::new(false);

struct RunGuard;
impl RunGuard {
    fn acquire() -> Option<RunGuard> {
        if RUNNING.swap(true, Ordering::SeqCst) { None } else { Some(RunGuard) }
    }
}
impl Drop for RunGuard {
    fn drop(&mut self) {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

fn es(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// ---------------------------------------------------------------- Cấu hình (bảng app_settings, chỉ trên máy này)

fn kv_get(conn: &Connection, key: &str) -> Option<String> {
    conn.query_row("SELECT value FROM app_settings WHERE key=?1", [key], |r| r.get(0)).optional().ok().flatten()
}

fn kv_put(conn: &Connection, key: &str, val: &str) {
    let _ = conn.execute(
        "INSERT INTO app_settings(key,value,updated_at) VALUES(?1,?2,?3)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        params![key, val, db::now_ms()],
    );
}

#[derive(Serialize)]
pub struct SyncStatus {
    pub enabled: bool,
    pub url: String,
    pub has_password: bool,
    pub last_ok_ms: Option<i64>,
    pub last_error: Option<String>,
    /// Số bản ghi cục bộ chưa đẩy lên.
    pub pending: i64,
    pub syncing: bool,
    /// Tạm dừng tự đồng bộ vì sai mật khẩu; lưu lại cấu hình hoặc bấm "Đồng bộ ngay" để chạy lại.
    pub paused: bool,
}

#[derive(Serialize, Default)]
pub struct SyncSummary {
    pub pushed: usize,
    pub pulled: usize,
    /// Bản ghi kéo về nhưng không áp dụng (bản cục bộ mới hơn, hoặc dữ liệu không dùng được).
    pub ignored: usize,
    /// Bản ghi áp dụng lỗi (đã ghi vào nhật ký).
    pub failed: usize,
    /// Bản ghi máy chủ từ chối (thường do giờ máy sai).
    pub rejected: usize,
}

const PENDING_FROM: [(&str, &str); 8] = [
    ("task", "tasks"),
    ("task_item", "task_items"),
    ("category", "work_categories"),
    ("goal", "goals"),
    ("routine_template", "routine_templates"),
    ("routine_occurrence", "routine_occurrences"),
    ("daily_event", "daily_events"),
    ("schedule_session", "schedule_sessions"),
];

fn pending_count(conn: &Connection) -> i64 {
    let mut n = 0;
    for (kind, table) in PENDING_FROM {
        let sql = format!(
            "SELECT COUNT(*) FROM {table} x LEFT JOIN sync_meta m ON m.kind='{kind}' AND m.id=x.id
             WHERE m.id IS NULL OR x.updated_at > m.updated_at"
        );
        n += conn.query_row(&sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0);
    }
    n + conn
        .query_row(
            "SELECT COUNT(*) FROM synced_settings x LEFT JOIN sync_meta m ON m.kind='setting' AND m.id=x.key
             WHERE m.id IS NULL OR x.updated_at > m.updated_at",
            [],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
}

pub fn status(sh: &Shared) -> SyncStatus {
    let conn = lock_db(sh);
    SyncStatus {
        enabled: kv_get(&conn, "sync.enabled").as_deref() == Some("1"),
        url: kv_get(&conn, "sync.url").unwrap_or_default(),
        has_password: kv_get(&conn, "sync.password").map_or(false, |p| !p.is_empty()),
        last_ok_ms: kv_get(&conn, "sync.last_ok_ms").and_then(|v| v.parse().ok()),
        last_error: kv_get(&conn, "sync.last_error").filter(|e| !e.is_empty()),
        pending: pending_count(&conn),
        syncing: RUNNING.load(Ordering::SeqCst),
        paused: kv_get(&conn, "sync.paused").as_deref() == Some("1"),
    }
}

/// Lưu cấu hình. `password = None` hoặc rỗng: giữ mật khẩu cũ.
pub fn save_config(sh: &Shared, url: &str, password: Option<String>, enabled: bool) -> Result<(), String> {
    let url = url.trim().trim_end_matches('/').to_string();
    let local = url.starts_with("http://127.0.0.1") || url.starts_with("http://localhost");
    if !url.is_empty() && !url.starts_with("https://") && !local {
        return Err("Địa chỉ máy chủ phải bắt đầu bằng https://".into());
    }
    let new_pw = password.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    if let Some(p) = &new_pw {
        if p.chars().count() < 12 {
            return Err("Mật khẩu đồng bộ quá ngắn (tối thiểu 12 ký tự, nên dùng mật khẩu ngẫu nhiên dài)".into());
        }
    }
    let conn = lock_db(sh);
    let old_url = kv_get(&conn, "sync.url").unwrap_or_default();
    let have_pw = new_pw.is_some() || kv_get(&conn, "sync.password").map_or(false, |p| !p.is_empty());
    if enabled && (url.is_empty() || !have_pw) {
        return Err("Cần nhập địa chỉ máy chủ và mật khẩu trước khi bật đồng bộ".into());
    }
    if !old_url.is_empty() && old_url != url {
        // Máy chủ khác: bắt đầu lại từ đầu (đẩy lại toàn bộ, kéo từ rev 0).
        let _ = conn.execute("DELETE FROM sync_meta", []);
        kv_put(&conn, "sync.pull_rev", "0");
    }
    kv_put(&conn, "sync.url", &url);
    if let Some(p) = new_pw {
        kv_put(&conn, "sync.password", &p);
    }
    kv_put(&conn, "sync.enabled", if enabled { "1" } else { "0" });
    kv_put(&conn, "sync.paused", "0");
    kv_put(&conn, "sync.last_error", "");
    Ok(())
}

// ---------------------------------------------------------------- Mạng

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new().timeout(Duration::from_secs(25)).user_agent("PersonalOS-sync").build()
}

fn http(ag: &ureq::Agent, method: &str, url: &str, pw: &str, body: Option<Value>) -> Result<Value, String> {
    let req = ag.request(method, url).set("Authorization", &format!("Bearer {pw}"));
    let res = match body {
        Some(b) => req.send_json(b),
        None => req.call(),
    };
    match res {
        Ok(resp) => resp.into_json::<Value>().map_err(|e| format!("Phản hồi của máy chủ không đọc được: {e}")),
        Err(ureq::Error::Status(401, _)) => Err("Sai mật khẩu đồng bộ".into()),
        Err(ureq::Error::Status(429, _)) => Err("Máy chủ đang khóa vì đăng nhập sai quá nhiều lần, thử lại sau 15 phút".into()),
        Err(ureq::Error::Status(code, _)) => Err(format!("Máy chủ trả về lỗi {code}")),
        Err(e) => Err(format!("Không kết nối được máy chủ: {e}")),
    }
}

// ---------------------------------------------------------------- Bản ghi

struct Rec {
    kind: &'static str,
    id: String,
    updated_at: i64,
    deleted: i64,
    payload: Value,
}

impl Rec {
    fn to_json(&self, device_id: &str) -> Value {
        json!({
            "kind": self.kind, "id": self.id, "updated_at": self.updated_at, "deleted": self.deleted,
            "device_id": device_id, "payload": serde_json::to_string(&self.payload).unwrap_or_default(),
        })
    }
}

struct Remote {
    kind: String,
    id: String,
    updated_at: i64,
    deleted: i64,
    device_id: String,
    payload: Value,
}

impl Remote {
    fn from_json(v: &Value) -> Option<Remote> {
        let kind = v["kind"].as_str()?.to_string();
        if !KIND_ORDER.contains(&kind.as_str()) {
            return None;
        }
        Some(Remote {
            kind,
            id: v["id"].as_str()?.to_string(),
            updated_at: v["updated_at"].as_i64()?,
            deleted: if v["deleted"].as_i64()? == 1 { 1 } else { 0 },
            device_id: v["device_id"].as_str()?.to_string(),
            payload: serde_json::from_str(v["payload"].as_str()?).ok()?,
        })
    }
}

fn gs(p: &Value, k: &str) -> Option<String> {
    p.get(k).and_then(|v| v.as_str()).map(|s| s.to_string())
}
fn gi(p: &Value, k: &str) -> Option<i64> {
    p.get(k).and_then(|v| v.as_i64())
}

/// Các dòng cục bộ chưa từng đẩy hoặc đã sửa sau lần đẩy/kéo gần nhất (theo bảng sync_meta).
fn collect_pending(conn: &Connection) -> Result<Vec<Rec>, String> {
    let mut out: Vec<Rec> = Vec::new();

    let mut st = conn
        .prepare(
            "SELECT x.id, x.updated_at, x.deleted, x.device_id, x.title, x.category_id, x.est_minutes, x.planned_date,
                    x.start_date, x.due_date, x.status, x.section, x.done, x.done_at, x.sort_order, x.notes, x.created_at,
                    x.recur, x.series_id, x.remind_time, x.scheduling_type, x.priority, x.min_session_minutes, x.execution_mode, x.max_session_minutes, x.max_sessions_per_day, x.work_category
             FROM tasks x LEFT JOIN sync_meta m ON m.kind='task' AND m.id=x.id
             WHERE m.id IS NULL OR x.updated_at > m.updated_at ORDER BY x.updated_at LIMIT ?1",
        )
        .map_err(es)?;
    let rows = st
        .query_map([PENDING_LIMIT], |r| {
            Ok(Rec {
                kind: "task",
                id: r.get(0)?,
                updated_at: r.get(1)?,
                deleted: r.get(2)?,
                payload: json!({
                    "origin_device": r.get::<_, String>(3)?, "title": r.get::<_, String>(4)?,
                    "category_id": r.get::<_, Option<String>>(5)?, "est_minutes": r.get::<_, i64>(6)?,
                    "planned_date": r.get::<_, String>(7)?, "start_date": r.get::<_, String>(8)?,
                    "due_date": r.get::<_, String>(9)?, "status": r.get::<_, String>(10)?,
                    "section": r.get::<_, String>(11)?, "done": r.get::<_, i64>(12)?,
                    "done_at": r.get::<_, Option<i64>>(13)?, "sort_order": r.get::<_, i64>(14)?,
                    "notes": r.get::<_, Option<String>>(15)?, "created_at": r.get::<_, i64>(16)?,
                    "recur": r.get::<_, Option<String>>(17)?, "series_id": r.get::<_, Option<String>>(18)?,
                    "remind_time": r.get::<_, String>(19)?, "scheduling_type": r.get::<_, String>(20)?,
                    "priority": r.get::<_, String>(21)?, "min_session_minutes": r.get::<_, i64>(22)?,
                    "execution_mode": r.get::<_, String>(23)?, "max_session_minutes": r.get::<_, i64>(24)?, "max_sessions_per_day": r.get::<_, i64>(25)?, "work_category": r.get::<_, String>(26)?,
                }),
            })
        })
        .map_err(es)?;
    for r in rows {
        out.push(r.map_err(es)?);
    }

    let mut st = conn
        .prepare(
            "SELECT x.id, x.updated_at, x.deleted, x.device_id, x.task_id, x.title, x.done, x.sort_order, x.created_at
             FROM task_items x LEFT JOIN sync_meta m ON m.kind='task_item' AND m.id=x.id
             WHERE m.id IS NULL OR x.updated_at > m.updated_at ORDER BY x.updated_at LIMIT ?1",
        )
        .map_err(es)?;
    let rows = st
        .query_map([PENDING_LIMIT], |r| {
            Ok(Rec {
                kind: "task_item",
                id: r.get(0)?,
                updated_at: r.get(1)?,
                deleted: r.get(2)?,
                payload: json!({
                    "origin_device": r.get::<_, String>(3)?, "task_id": r.get::<_, String>(4)?,
                    "title": r.get::<_, String>(5)?, "done": r.get::<_, i64>(6)?,
                    "sort_order": r.get::<_, i64>(7)?, "created_at": r.get::<_, i64>(8)?,
                }),
            })
        })
        .map_err(es)?;
    for r in rows {
        out.push(r.map_err(es)?);
    }

    let mut st = conn
        .prepare(
            "SELECT x.id, x.updated_at, x.deleted, x.device_id, x.name, x.color, x.kind, x.sort_order, x.created_at
             FROM work_categories x LEFT JOIN sync_meta m ON m.kind='category' AND m.id=x.id
             WHERE m.id IS NULL OR x.updated_at > m.updated_at ORDER BY x.updated_at LIMIT ?1",
        )
        .map_err(es)?;
    let rows = st
        .query_map([PENDING_LIMIT], |r| {
            Ok(Rec {
                kind: "category",
                id: r.get(0)?,
                updated_at: r.get(1)?,
                deleted: r.get(2)?,
                payload: json!({
                    "origin_device": r.get::<_, String>(3)?, "name": r.get::<_, String>(4)?,
                    "color": r.get::<_, Option<String>>(5)?, "kind": r.get::<_, String>(6)?,
                    "sort_order": r.get::<_, i64>(7)?, "created_at": r.get::<_, i64>(8)?,
                }),
            })
        })
        .map_err(es)?;
    for r in rows {
        out.push(r.map_err(es)?);
    }

    let mut st = conn
        .prepare(
            "SELECT x.id, x.updated_at, x.deleted, x.device_id, x.category_id, x.period, x.scope, x.target_minutes, x.created_at
             FROM goals x LEFT JOIN sync_meta m ON m.kind='goal' AND m.id=x.id
             WHERE m.id IS NULL OR x.updated_at > m.updated_at ORDER BY x.updated_at LIMIT ?1",
        )
        .map_err(es)?;
    let rows = st
        .query_map([PENDING_LIMIT], |r| {
            Ok(Rec {
                kind: "goal",
                id: r.get(0)?,
                updated_at: r.get(1)?,
                deleted: r.get(2)?,
                payload: json!({
                    "origin_device": r.get::<_, String>(3)?, "category_id": r.get::<_, String>(4)?,
                    "period": r.get::<_, String>(5)?, "scope": r.get::<_, String>(6)?,
                    "target_minutes": r.get::<_, i64>(7)?, "created_at": r.get::<_, i64>(8)?,
                }),
            })
        })
        .map_err(es)?;
    for r in rows {
        out.push(r.map_err(es)?);
    }

    let mut st = conn.prepare(
        "SELECT x.id,x.updated_at,x.deleted,x.device_id,x.title,x.start_time,x.duration_minutes,x.weekdays,
                x.category_id,x.project_task_id,x.active_from,x.active_until,x.enabled,x.sort_order,x.created_at,x.color_key
         FROM routine_templates x LEFT JOIN sync_meta m ON m.kind='routine_template' AND m.id=x.id
         WHERE m.id IS NULL OR x.updated_at>m.updated_at ORDER BY x.updated_at LIMIT ?1"
    ).map_err(es)?;
    let rows = st.query_map([PENDING_LIMIT], |r| Ok(Rec {
        kind:"routine_template", id:r.get(0)?, updated_at:r.get(1)?, deleted:r.get(2)?,
        payload:json!({"origin_device":r.get::<_,String>(3)?,"title":r.get::<_,String>(4)?,
            "start_time":r.get::<_,String>(5)?,"duration_minutes":r.get::<_,i64>(6)?,
            "weekdays":r.get::<_,String>(7)?,"category_id":r.get::<_,Option<String>>(8)?,
            "project_task_id":r.get::<_,Option<String>>(9)?,"active_from":r.get::<_,String>(10)?,
            "active_until":r.get::<_,String>(11)?,"enabled":r.get::<_,i64>(12)?,
            "sort_order":r.get::<_,i64>(13)?,"created_at":r.get::<_,i64>(14)?,"color_key":r.get::<_,String>(15)?})
    })).map_err(es)?;
    for r in rows { out.push(r.map_err(es)?); }

    let mut st = conn.prepare(
        "SELECT x.id,x.updated_at,x.deleted,x.device_id,x.routine_id,x.day,x.content_title,x.content_url,x.notes,x.done,x.done_at,x.created_at,x.color_override
         FROM routine_occurrences x LEFT JOIN sync_meta m ON m.kind='routine_occurrence' AND m.id=x.id
         WHERE m.id IS NULL OR x.updated_at>m.updated_at ORDER BY x.updated_at LIMIT ?1"
    ).map_err(es)?;
    let rows = st.query_map([PENDING_LIMIT], |r| Ok(Rec {
        kind:"routine_occurrence", id:r.get(0)?, updated_at:r.get(1)?, deleted:r.get(2)?,
        payload:json!({"origin_device":r.get::<_,String>(3)?,"routine_id":r.get::<_,String>(4)?,
            "day":r.get::<_,String>(5)?,"content_title":r.get::<_,String>(6)?,
            "content_url":r.get::<_,String>(7)?,"notes":r.get::<_,String>(8)?,
            "done":r.get::<_,i64>(9)?,"done_at":r.get::<_,Option<i64>>(10)?,
            "created_at":r.get::<_,i64>(11)?,"color_override":r.get::<_,String>(12)?})
    })).map_err(es)?;
    for r in rows { out.push(r.map_err(es)?); }

    let mut st = conn.prepare(
        "SELECT x.id,x.updated_at,x.deleted,x.device_id,x.day,x.start_time,x.end_time,x.title,x.details,x.project_task_id,x.color_key,x.done,x.done_at,x.created_at
         FROM daily_events x LEFT JOIN sync_meta m ON m.kind='daily_event' AND m.id=x.id
         WHERE m.id IS NULL OR x.updated_at>m.updated_at ORDER BY x.updated_at LIMIT ?1"
    ).map_err(es)?;
    let rows = st.query_map([PENDING_LIMIT], |r| Ok(Rec {
        kind:"daily_event", id:r.get(0)?, updated_at:r.get(1)?, deleted:r.get(2)?,
        payload:json!({"origin_device":r.get::<_,String>(3)?,"day":r.get::<_,String>(4)?,
            "start_time":r.get::<_,String>(5)?,"end_time":r.get::<_,String>(6)?,
            "title":r.get::<_,String>(7)?,"details":r.get::<_,String>(8)?,
            "project_task_id":r.get::<_,Option<String>>(9)?,"color_key":r.get::<_,String>(10)?,
            "done":r.get::<_,i64>(11)?,"done_at":r.get::<_,Option<i64>>(12)?,"created_at":r.get::<_,i64>(13)?})
    })).map_err(es)?;
    for r in rows { out.push(r.map_err(es)?); }

    // Schedule Sessions carry their task allocations in the same versioned record.
    // This keeps grouped Micro Task blocks atomic across devices.
    let mut st = conn.prepare(
        "SELECT x.id,x.updated_at,x.deleted,x.task_id,x.day,x.start_time,x.end_time,x.duration_minutes,x.source,x.locked,x.created_at,x.done,x.outcome,x.notes,x.followup_task_id,x.reminder_time,x.repeat_time
         FROM schedule_sessions x LEFT JOIN sync_meta m ON m.kind='schedule_session' AND m.id=x.id
         WHERE m.id IS NULL OR x.updated_at>m.updated_at ORDER BY x.updated_at LIMIT ?1"
    ).map_err(es)?;
    let rows = st.query_map([PENDING_LIMIT], |r| Ok((
        r.get::<_,String>(0)?,r.get::<_,i64>(1)?,r.get::<_,i64>(2)?,r.get::<_,Option<String>>(3)?,
        r.get::<_,String>(4)?,r.get::<_,String>(5)?,r.get::<_,String>(6)?,r.get::<_,i64>(7)?,
        r.get::<_,String>(8)?,r.get::<_,i64>(9)?,r.get::<_,i64>(10)?,r.get::<_,i64>(11)?,r.get::<_,String>(12)?,r.get::<_,String>(13)?,r.get::<_,Option<String>>(14)?,r.get::<_,String>(15)?,r.get::<_,i64>(16)?
    ))).map_err(es)?;
    for row in rows {
        let (id,updated_at,deleted,task_id,day,start_time,end_time,duration,source,locked,created_at,done,outcome,notes,followup_task_id,reminder_time,repeat_time)=row.map_err(es)?;
        let mut links=conn.prepare("SELECT task_id,minutes FROM schedule_session_tasks WHERE session_id=?1 ORDER BY task_id").map_err(es)?;
        let allocations=links.query_map([&id],|r|Ok(json!({"task_id":r.get::<_,String>(0)?,"minutes":r.get::<_,i64>(1)?}))).map_err(es)?
            .collect::<Result<Vec<_>,_>>().map_err(es)?;
        out.push(Rec{kind:"schedule_session",id,updated_at,deleted,payload:json!({
            "task_id":task_id,"day":day,"start_time":start_time,"end_time":end_time,
            "duration_minutes":duration,"source":source,"locked":locked,"created_at":created_at,"done":done,"outcome":outcome,"notes":notes,"followup_task_id":followup_task_id,"reminder_time":reminder_time,"repeat_time":repeat_time,"allocations":allocations
        })});
    }

    let mut st = conn
        .prepare(
            "SELECT x.key, x.updated_at, x.value FROM synced_settings x
             LEFT JOIN sync_meta m ON m.kind='setting' AND m.id=x.key
             WHERE m.id IS NULL OR x.updated_at > m.updated_at ORDER BY x.updated_at LIMIT ?1",
        )
        .map_err(es)?;
    let rows = st
        .query_map([PENDING_LIMIT], |r| {
            Ok(Rec { kind: "setting", id: r.get(0)?, updated_at: r.get(1)?, deleted: 0, payload: json!({ "value": r.get::<_, String>(2)? }) })
        })
        .map_err(es)?;
    for r in rows {
        out.push(r.map_err(es)?);
    }
    Ok(out)
}

fn set_meta(conn: &Connection, kind: &str, id: &str, updated_at: i64, device_id: &str) {
    let _ = conn.execute(
        "INSERT INTO sync_meta(kind,id,updated_at,device_id) VALUES(?1,?2,?3,?4)
         ON CONFLICT(kind,id) DO UPDATE SET updated_at=excluded.updated_at, device_id=excluded.device_id",
        params![kind, id, updated_at, device_id],
    );
}

fn exists(conn: &Connection, table: &str, id: &str) -> bool {
    conn.query_row(&format!("SELECT 1 FROM {table} WHERE id=?1"), [id], |_| Ok(())).optional().ok().flatten().is_some()
}

fn parse_session_clock(value: &str) -> Option<i64> {
    let (h,m)=value.split_once(':')?;
    if h.len()!=2||m.len()!=2{return None;}
    let h=h.parse::<i64>().ok()?;let m=m.parse::<i64>().ok()?;
    if !(0..24).contains(&h)||!(0..60).contains(&m){return None;}
    Some(h*60+m)
}

/// Áp dụng một bản ghi từ máy chủ nếu nó thắng bản cục bộ. Trả về true nếu đã ghi vào DB.
fn apply_one(tx: &Connection, r: &Remote, ours: &str) -> Result<bool, String> {
    let (table, idcol) = match r.kind.as_str() {
        "task" => ("tasks", "id"),
        "task_item" => ("task_items", "id"),
        "category" => ("work_categories", "id"),
        "goal" => ("goals", "id"),
        "routine_template" => ("routine_templates", "id"),
        "routine_occurrence" => ("routine_occurrences", "id"),
        "daily_event" => ("daily_events", "id"),
        "schedule_session" => ("schedule_sessions", "id"),
        "setting" => ("synced_settings", "key"),
        _ => return Ok(false),
    };
    if r.kind == "setting" && !["board_columns", "availability.v1", "project_sections.v1", "project_topics.v1", "project_milestones.v1", "project_ranks.v1", "color_palette.v1"].contains(&r.id.as_str()) {
        return Ok(false);
    }
    let local: Option<i64> = tx
        .query_row(&format!("SELECT updated_at FROM {table} WHERE {idcol}=?1"), [&r.id], |x| x.get(0))
        .optional()
        .map_err(es)?;
    if let Some(lu) = local {
        let ld: String = tx
            .query_row("SELECT device_id FROM sync_meta WHERE kind=?1 AND id=?2", params![r.kind, r.id], |x| x.get(0))
            .optional()
            .map_err(es)?
            .unwrap_or_else(|| ours.to_string());
        // Bản sửa sau cùng thắng; bằng nhau thì device_id lớn hơn thắng (cùng luật với máy chủ).
        let wins = r.updated_at > lu || (r.updated_at == lu && r.device_id.as_str() > ld.as_str());
        if !wins {
            return Ok(false);
        }
    }
    let p = &r.payload;
    let origin = gs(p, "origin_device").unwrap_or_else(|| r.device_id.clone());
    let created = gi(p, "created_at").unwrap_or(r.updated_at);
    match r.kind.as_str() {
        "category" => {
            let Some(name) = gs(p, "name") else { return Ok(false) };
            tx.execute(
                "INSERT INTO work_categories(id,device_id,name,color,kind,sort_order,deleted,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
                 ON CONFLICT(id) DO UPDATE SET name=excluded.name, color=excluded.color, kind=excluded.kind,
                   sort_order=excluded.sort_order, deleted=excluded.deleted, updated_at=excluded.updated_at",
                params![r.id, origin, name, gs(p, "color"), gs(p, "kind").unwrap_or_else(|| "neutral".into()),
                        gi(p, "sort_order").unwrap_or(0), r.deleted, created, r.updated_at],
            )
            .map_err(es)?;
        }
        "task" => {
            let Some(title) = gs(p, "title") else { return Ok(false) };
            let cat = gs(p, "category_id").filter(|c| exists(tx, "work_categories", c));
            tx.execute(
                "INSERT INTO tasks(id,device_id,title,category_id,est_minutes,planned_date,start_date,due_date,status,section,
                                   done,done_at,sort_order,notes,deleted,created_at,updated_at,recur,series_id,remind_time,scheduling_type,priority,min_session_minutes,execution_mode,max_session_minutes,max_sessions_per_day,work_category)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,?18,?19,?20,?21,?22,?23,?24,?25,?26,?27)
                 ON CONFLICT(id) DO UPDATE SET title=excluded.title, category_id=excluded.category_id,
                   est_minutes=excluded.est_minutes, planned_date=excluded.planned_date, start_date=excluded.start_date,
                   due_date=excluded.due_date, status=excluded.status, section=excluded.section, done=excluded.done,
                   done_at=excluded.done_at, sort_order=excluded.sort_order, notes=excluded.notes,
                   deleted=excluded.deleted, updated_at=excluded.updated_at,
                   recur=excluded.recur, series_id=excluded.series_id, remind_time=excluded.remind_time,
                   scheduling_type=excluded.scheduling_type, priority=excluded.priority, min_session_minutes=excluded.min_session_minutes,
                   execution_mode=excluded.execution_mode, max_session_minutes=excluded.max_session_minutes, max_sessions_per_day=excluded.max_sessions_per_day,
                   work_category=excluded.work_category",
                params![r.id, origin, title, cat, gi(p, "est_minutes").unwrap_or(30), gs(p, "planned_date").unwrap_or_default(),
                        gs(p, "start_date").unwrap_or_default(), gs(p, "due_date").unwrap_or_default(),
                        gs(p, "status").unwrap_or_else(|| "todo".into()), gs(p, "section").unwrap_or_default(),
                        gi(p, "done").unwrap_or(0), gi(p, "done_at"), gi(p, "sort_order").unwrap_or(0), gs(p, "notes"),
                        r.deleted, created, r.updated_at,
                        gs(p, "recur").filter(|s| !s.is_empty()), gs(p, "series_id").filter(|s| !s.is_empty()), gs(p, "remind_time").unwrap_or_default(),
                        gs(p, "scheduling_type").filter(|v| ["deep_work","flexible","micro"].contains(&v.as_str())).unwrap_or_else(|| "flexible".into()),
                        gs(p, "priority").filter(|v| ["high","medium","low"].contains(&v.as_str())).unwrap_or_else(|| "medium".into()),
                        gi(p, "min_session_minutes").filter(|v| (5..=180).contains(v)).unwrap_or(25),
                        gs(p, "execution_mode").filter(|v| ["scheduled","background"].contains(&v.as_str())).unwrap_or_else(|| "scheduled".into()),
                        gi(p,"max_session_minutes").filter(|v|(5..=180).contains(v)).unwrap_or(180),
                        gi(p,"max_sessions_per_day").filter(|v|(0..=12).contains(v)).unwrap_or(0),
                        gs(p,"work_category").filter(|v|["proactive","reactive","active","preactive"].contains(&v.as_str())).unwrap_or_else(||"reactive".into())],
            )
            .map_err(es)?;
        }
        "task_item" => {
            let (Some(title), Some(task_id)) = (gs(p, "title"), gs(p, "task_id")) else { return Ok(false) };
            if !exists(tx, "tasks", &task_id) {
                return Ok(false);
            }
            tx.execute(
                "INSERT INTO task_items(id,device_id,task_id,title,done,sort_order,deleted,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
                 ON CONFLICT(id) DO UPDATE SET task_id=excluded.task_id, title=excluded.title, done=excluded.done,
                   sort_order=excluded.sort_order, deleted=excluded.deleted, updated_at=excluded.updated_at",
                params![r.id, origin, task_id, title, gi(p, "done").unwrap_or(0), gi(p, "sort_order").unwrap_or(0),
                        r.deleted, created, r.updated_at],
            )
            .map_err(es)?;
        }
        "routine_template" => {
            let Some(title)=gs(p,"title") else { return Ok(false) };
            tx.execute(
                "INSERT INTO routine_templates(id,device_id,title,start_time,duration_minutes,weekdays,category_id,project_task_id,active_from,active_until,enabled,deleted,sort_order,created_at,updated_at,color_key)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16)
                 ON CONFLICT(id) DO UPDATE SET title=excluded.title,start_time=excluded.start_time,duration_minutes=excluded.duration_minutes,
                   weekdays=excluded.weekdays,category_id=excluded.category_id,project_task_id=excluded.project_task_id,
                   active_from=excluded.active_from,active_until=excluded.active_until,enabled=excluded.enabled,
                   deleted=excluded.deleted,sort_order=excluded.sort_order,color_key=excluded.color_key,updated_at=excluded.updated_at",
                params![r.id,origin,title,gs(p,"start_time").unwrap_or_else(||"07:00".into()),
                    gi(p,"duration_minutes").unwrap_or(30),gs(p,"weekdays").unwrap_or_else(||"[1,2,3,4,5,6,7]".into()),
                    gs(p,"category_id").filter(|id| exists(tx,"work_categories",id)),
                    gs(p,"project_task_id").filter(|id| exists(tx,"tasks",id)),
                    gs(p,"active_from").unwrap_or_default(),gs(p,"active_until").unwrap_or_default(),
                    gi(p,"enabled").unwrap_or(1),r.deleted,gi(p,"sort_order").unwrap_or(0),created,r.updated_at,gs(p,"color_key").unwrap_or_default()]
            ).map_err(es)?;
        }
        "routine_occurrence" => {
            let (Some(routine_id),Some(day))=(gs(p,"routine_id"),gs(p,"day")) else { return Ok(false) };
            if !exists(tx,"routine_templates",&routine_id) { return Ok(false); }
            tx.execute(
                "INSERT INTO routine_occurrences(id,device_id,routine_id,day,content_title,content_url,notes,done,done_at,deleted,created_at,updated_at,color_override)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)
                 ON CONFLICT(id) DO UPDATE SET content_title=excluded.content_title,content_url=excluded.content_url,
                   notes=excluded.notes,done=excluded.done,done_at=excluded.done_at,deleted=excluded.deleted,color_override=excluded.color_override,updated_at=excluded.updated_at",
                params![r.id,origin,routine_id,day,gs(p,"content_title").unwrap_or_default(),
                    gs(p,"content_url").unwrap_or_default(),gs(p,"notes").unwrap_or_default(),
                    gi(p,"done").unwrap_or(0),gi(p,"done_at"),r.deleted,created,r.updated_at,gs(p,"color_override").unwrap_or_default()]
            ).map_err(es)?;
        }
        "daily_event" => {
            let (Some(day),Some(start),Some(end),Some(title))=(gs(p,"day"),gs(p,"start_time"),gs(p,"end_time"),gs(p,"title")) else { return Ok(false) };
            tx.execute(
                "INSERT INTO daily_events(id,device_id,day,start_time,end_time,title,details,project_task_id,color_key,done,done_at,deleted,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14)
                 ON CONFLICT(id) DO UPDATE SET day=excluded.day,start_time=excluded.start_time,end_time=excluded.end_time,title=excluded.title,
                   details=excluded.details,project_task_id=excluded.project_task_id,color_key=excluded.color_key,done=excluded.done,
                   done_at=excluded.done_at,deleted=excluded.deleted,updated_at=excluded.updated_at",
                params![r.id,origin,day,start,end,title,gs(p,"details").unwrap_or_default(),
                    gs(p,"project_task_id").filter(|id|exists(tx,"tasks",id)),gs(p,"color_key").unwrap_or_default(),
                    gi(p,"done").unwrap_or(0),gi(p,"done_at"),r.deleted,created,r.updated_at]
            ).map_err(es)?;
        }
        "schedule_session" => {
            let (Some(day),Some(start),Some(end))=(gs(p,"day"),gs(p,"start_time"),gs(p,"end_time")) else { return Ok(false) };
            let duration=gi(p,"duration_minutes").unwrap_or(0);
            let start_min=match parse_session_clock(&start){Some(v)=>v,None=>return Ok(false)};
            let end_min=match parse_session_clock(&end){Some(v)=>v,None=>return Ok(false)};
            if duration<=0 || duration>720 || end_min<=start_min || end_min-start_min!=duration { return Ok(false); }
            let allocations=p.get("allocations").and_then(Value::as_array).cloned().unwrap_or_default();
            let mut clean=Vec::new();
            for allocation in allocations {
                let Some(task_id)=gs(&allocation,"task_id") else { return Ok(false) };
                let minutes=gi(&allocation,"minutes").unwrap_or(0);
                if minutes<=0 || !exists(tx,"tasks",&task_id) || clean.iter().any(|(id,_)|id==&task_id) { return Ok(false); }
                clean.push((task_id,minutes));
            }
            if clean.is_empty() || clean.iter().map(|x|x.1).sum::<i64>()!=duration { return Ok(false); }
            let primary=clean.first().map(|x|x.0.clone());
            tx.execute(
                "INSERT INTO schedule_sessions(id,task_id,day,start_time,end_time,duration_minutes,source,locked,deleted,created_at,updated_at,run_id,done,outcome,notes,followup_task_id,reminder_time,repeat_time)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,NULL,?12,?13,?14,?15,?16,?17)
                 ON CONFLICT(id) DO UPDATE SET task_id=excluded.task_id,day=excluded.day,start_time=excluded.start_time,
                   end_time=excluded.end_time,duration_minutes=excluded.duration_minutes,source=excluded.source,
                   locked=excluded.locked,deleted=excluded.deleted,updated_at=excluded.updated_at,done=excluded.done,
                   outcome=excluded.outcome,notes=excluded.notes,followup_task_id=excluded.followup_task_id,reminder_time=excluded.reminder_time,repeat_time=excluded.repeat_time",
                params![r.id,primary,day,start,end,duration,gs(p,"source").filter(|v|["scheduler","manual"].contains(&v.as_str())).unwrap_or_else(||"manual".into()),
                    gi(p,"locked").unwrap_or(0).clamp(0,1),r.deleted,created,r.updated_at,gi(p,"done").unwrap_or(0).clamp(0,1),gs(p,"outcome").unwrap_or_default(),gs(p,"notes").unwrap_or_default(),gs(p,"followup_task_id"),gs(p,"reminder_time").unwrap_or_default(),gi(p,"repeat_time").unwrap_or(0).clamp(0,1)]
            ).map_err(es)?;
            tx.execute("DELETE FROM schedule_session_tasks WHERE session_id=?1",[&r.id]).map_err(es)?;
            for (task_id,minutes) in clean {
                tx.execute("INSERT INTO schedule_session_tasks(session_id,task_id,minutes) VALUES(?1,?2,?3)",params![r.id,task_id,minutes]).map_err(es)?;
            }
        }
        "goal" => {
            let (Some(cat), Some(period)) = (gs(p, "category_id"), gs(p, "period")) else { return Ok(false) };
            if !exists(tx, "work_categories", &cat) {
                return Ok(false);
            }
            let scope = gs(p, "scope").unwrap_or_else(|| "windows".into());
            if r.deleted == 0 {
                // Chỉ có một mục tiêu đang dùng cho mỗi (chủ đề, kỳ, phạm vi): bản cục bộ trùng ô bị đánh dấu xóa.
                tx.execute(
                    "UPDATE goals SET deleted=1, updated_at=?5 WHERE deleted=0 AND id<>?1 AND category_id=?2 AND period=?3 AND scope=?4",
                    params![r.id, cat, period, scope, db::now_ms()],
                )
                .map_err(es)?;
            }
            tx.execute(
                "INSERT INTO goals(id,device_id,category_id,period,scope,target_minutes,deleted,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
                 ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, period=excluded.period, scope=excluded.scope,
                   target_minutes=excluded.target_minutes, deleted=excluded.deleted, updated_at=excluded.updated_at",
                params![r.id, origin, cat, period, scope, gi(p, "target_minutes").unwrap_or(0), r.deleted, created, r.updated_at],
            )
            .map_err(es)?;
        }
        "setting" => {
            let Some(value) = gs(p, "value") else { return Ok(false) };
            tx.execute(
                "INSERT INTO synced_settings(key,value,updated_at) VALUES(?1,?2,?3)
                 ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
                params![r.id, value, r.updated_at],
            )
            .map_err(es)?;
        }
        _ => return Ok(false),
    }
    set_meta(tx, &r.kind, &r.id, r.updated_at, &r.device_id);
    Ok(true)
}

/// Áp dụng cả lô trong một giao dịch; mỗi bản ghi có điểm lưu riêng nên một bản lỗi không làm hỏng cả lô.
fn apply_all(conn: &Connection, remote: &[Remote], ours: &str, sum: &mut SyncSummary) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(es)?;
    tx.execute_batch("PRAGMA defer_foreign_keys = ON;").map_err(es)?;
    let mut order: Vec<&Remote> = remote.iter().collect();
    order.sort_by_key(|r| KIND_ORDER.iter().position(|k| *k == r.kind).unwrap_or(99));
    for r in order {
        tx.execute_batch("SAVEPOINT rec;").map_err(es)?;
        match apply_one(&tx, r, ours) {
            Ok(applied) => {
                tx.execute_batch("RELEASE rec;").map_err(es)?;
                if applied { sum.pulled += 1 } else { sum.ignored += 1 }
            }
            Err(e) => {
                tx.execute_batch("ROLLBACK TO rec; RELEASE rec;").map_err(es)?;
                sum.failed += 1;
                logger::error(&format!("Đồng bộ: không áp dụng được {} {}: {e}", r.kind, r.id));
            }
        }
    }
    tx.commit().map_err(es)
}

// ---------------------------------------------------------------- Một vòng đồng bộ

fn sync_once(sh: &Shared) -> Result<SyncSummary, String> {
    let (url, pw, cursor) = {
        let conn = lock_db(sh);
        (
            kv_get(&conn, "sync.url").unwrap_or_default(),
            kv_get(&conn, "sync.password").unwrap_or_default(),
            kv_get(&conn, "sync.pull_rev").and_then(|v| v.parse::<i64>().ok()).unwrap_or(0),
        )
    };
    if url.is_empty() || pw.is_empty() {
        return Err("Chưa cấu hình đồng bộ".into());
    }
    let ag = agent();
    let mut sum = SyncSummary::default();

    // 1. Kiểm tra kết nối, mật khẩu và độ lệch đồng hồ.
    let ping = http(&ag, "GET", &format!("{url}/api/ping"), &pw, None)?;
    let server_time = ping["server_time"].as_i64().unwrap_or(0);
    let skew = (db::now_ms() - server_time).abs();
    if server_time > 0 && skew > MAX_SKEW_MS {
        return Err(format!("Đồng hồ máy lệch {} phút so với máy chủ; chỉnh lại giờ rồi đồng bộ", skew / 60_000));
    }

    // 2. Kéo bản ghi mới (không giữ khóa DB khi chờ mạng).
    let mut remote: Vec<Remote> = Vec::new();
    let mut last_rev = cursor;
    for _ in 0..MAX_PULL_PAGES {
        let q = format!("{url}/api/pull?since={last_rev}&limit=200&exclude_device={}", sh.device_id);
        let page = http(&ag, "GET", &q, &pw, None)?;
        for rec in page["records"].as_array().cloned().unwrap_or_default() {
            match Remote::from_json(&rec) {
                Some(x) => remote.push(x),
                None => sum.ignored += 1,
            }
        }
        last_rev = page["rev"].as_i64().unwrap_or(last_rev);
        if !page["more"].as_bool().unwrap_or(false) {
            break;
        }
    }
    if !remote.is_empty() || last_rev != cursor {
        let conn = lock_db(sh);
        apply_all(&conn, &remote, &sh.device_id, &mut sum)?;
        kv_put(&conn, "sync.pull_rev", &last_rev.to_string());
    }

    // 3. Đẩy các bản ghi cục bộ đã thay đổi.
    loop {
        let pending = {
            let conn = lock_db(sh);
            collect_pending(&conn)?
        };
        if pending.is_empty() {
            break;
        }
        let mut progressed = false;
        for chunk in pending.chunks(PUSH_CHUNK) {
            let body = json!({ "records": chunk.iter().map(|r| r.to_json(&sh.device_id)).collect::<Vec<_>>() });
            let resp = http(&ag, "POST", &format!("{url}/api/push"), &pw, Some(body))?;
            let results = resp["results"].as_array().cloned().unwrap_or_default();
            let conn = lock_db(sh);
            for (rec, res) in chunk.iter().zip(results.iter()) {
                match res["status"].as_str() {
                    Some("accepted") => {
                        set_meta(&conn, rec.kind, &rec.id, rec.updated_at, &sh.device_id);
                        sum.pushed += 1;
                        progressed = true;
                    }
                    // Máy chủ đã có bản bằng hoặc mới hơn: không đẩy lại; bản mới hơn (nếu có) sẽ được kéo ở vòng sau.
                    Some("ignored") => {
                        set_meta(&conn, rec.kind, &rec.id, rec.updated_at, &sh.device_id);
                        progressed = true;
                    }
                    _ => sum.rejected += 1,
                }
            }
        }
        if !progressed || pending.len() < PENDING_LIMIT as usize {
            break;
        }
    }
    Ok(sum)
}

fn run(sh: &Shared) -> Result<SyncSummary, String> {
    let _guard = RunGuard::acquire().ok_or("Đang đồng bộ, vui lòng chờ")?;
    let res = sync_once(sh);
    let conn = lock_db(sh);
    match &res {
        Ok(s) => {
            kv_put(&conn, "sync.last_ok_ms", &db::now_ms().to_string());
            let warn = if s.rejected > 0 {
                format!("{} bản ghi bị máy chủ từ chối (kiểm tra giờ máy)", s.rejected)
            } else if s.failed > 0 {
                format!("{} bản ghi kéo về không áp dụng được (xem nhật ký)", s.failed)
            } else {
                String::new()
            };
            kv_put(&conn, "sync.last_error", &warn);
            if s.pushed + s.pulled > 0 {
                logger::info(&format!("Đồng bộ: đẩy {}, kéo {}", s.pushed, s.pulled));
            }
        }
        Err(e) => {
            kv_put(&conn, "sync.last_error", e);
            if e.starts_with("Sai mật khẩu") {
                // Dừng tự đồng bộ để không tự khóa tài khoản trên máy chủ.
                kv_put(&conn, "sync.paused", "1");
            }
        }
    }
    res
}

/// Đồng bộ ngay theo yêu cầu của người dùng (cũng bỏ trạng thái tạm dừng).
pub fn sync_now(sh: &Shared) -> Result<SyncSummary, String> {
    kv_put(&lock_db(sh), "sync.paused", "0");
    run(sh)
}

fn sleep_secs(sh: &Shared, n: u64) {
    for _ in 0..n {
        if sh.shutdown.load(Ordering::SeqCst) {
            return;
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// Luồng nền: mỗi phút đồng bộ một lần khi đã bật và chưa bị tạm dừng.
pub fn spawn(sh: Arc<Shared>) {
    std::thread::Builder::new()
        .name("sync".into())
        .spawn(move || {
            sleep_secs(&sh, 20);
            loop {
                if sh.shutdown.load(Ordering::SeqCst) {
                    return;
                }
                let go = {
                    let conn = lock_db(&sh);
                    kv_get(&conn, "sync.enabled").as_deref() == Some("1") && kv_get(&conn, "sync.paused").as_deref() != Some("1")
                };
                if go {
                    if let Err(e) = run(&sh) {
                        logger::error(&format!("Đồng bộ lỗi: {e}"));
                    }
                }
                sleep_secs(&sh, INTERVAL_SECS);
            }
        })
        .ok();
}


#[cfg(test)]
mod schedule_session_sync_tests {
    use super::*;

    #[test]
    fn remote_parser_accepts_schedule_session_records() {
        let raw = json!({
            "kind":"schedule_session","id":"session-1","updated_at":1,"deleted":0,
            "device_id":"pc-a","payload":"{\"day\":\"2026-12-26\",\"allocations\":[{\"task_id\":\"task-1\",\"minutes\":30}]}"
        });
        let parsed = Remote::from_json(&raw).expect("schedule_session should be a supported sync kind");
        assert_eq!(parsed.kind, "schedule_session");
        assert_eq!(parsed.payload["allocations"][0]["task_id"], "task-1");
    }
    
    #[test]
    fn schedule_session_apply_keeps_grouped_task_allocations_atomic() {
        let conn=Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE tasks(id TEXT PRIMARY KEY);
             CREATE TABLE schedule_sessions(
               id TEXT PRIMARY KEY,task_id TEXT,day TEXT,start_time TEXT,end_time TEXT,duration_minutes INTEGER,
               source TEXT,locked INTEGER,deleted INTEGER,created_at INTEGER,updated_at INTEGER,run_id TEXT,done INTEGER DEFAULT 0,
               outcome TEXT DEFAULT '',notes TEXT DEFAULT '',followup_task_id TEXT,reminder_time TEXT NOT NULL DEFAULT '',repeat_time INTEGER NOT NULL DEFAULT 0
             );
             CREATE TABLE schedule_session_tasks(session_id TEXT,task_id TEXT,minutes INTEGER,PRIMARY KEY(session_id,task_id));
             CREATE TABLE sync_meta(kind TEXT,id TEXT,updated_at INTEGER,device_id TEXT,PRIMARY KEY(kind,id));
             INSERT INTO tasks(id) VALUES('task-a'),('task-b');"
        ).unwrap();
        let remote=Remote{
            kind:"schedule_session".into(),id:"session-a".into(),updated_at:100,deleted:0,
            device_id:"phone-a".into(),payload:json!({
                "origin_device":"pc-a","day":"2026-12-26","start_time":"09:00","end_time":"09:30",
                "duration_minutes":30,"source":"scheduler","locked":0,"created_at":50,
                "outcome":"Log lại 2 profile lỗi","notes":"Sửa buổi chiều","followup_task_id":"task-b","reminder_time":"before:15","repeat_time":1,
                "allocations":[{"task_id":"task-a","minutes":15},{"task_id":"task-b","minutes":15}]
            })
        };
        assert!(apply_one(&conn,&remote,"local").unwrap());
        let count:i64=conn.query_row("SELECT COUNT(*) FROM schedule_session_tasks WHERE session_id='session-a'",[],|r|r.get(0)).unwrap();
        let minutes:i64=conn.query_row("SELECT SUM(minutes) FROM schedule_session_tasks WHERE session_id='session-a'",[],|r|r.get(0)).unwrap();
        assert_eq!(count,2);
        assert_eq!(minutes,30);
        let source:String=conn.query_row("SELECT source FROM schedule_sessions WHERE id='session-a'",[],|r|r.get(0)).unwrap();
        assert_eq!(source,"scheduler");
        let notes:(String,String,Option<String>)=conn.query_row("SELECT outcome,notes,followup_task_id FROM schedule_sessions WHERE id='session-a'",[],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).unwrap();
        assert_eq!(notes,("Log lại 2 profile lỗi".into(),"Sửa buổi chiều".into(),Some("task-b".into())));
        let reminder:String=conn.query_row("SELECT reminder_time FROM schedule_sessions WHERE id='session-a'",[],|r|r.get(0)).unwrap();assert_eq!(reminder,"before:15");
        let repeats:i64=conn.query_row("SELECT repeat_time FROM schedule_sessions WHERE id='session-a'",[],|r|r.get(0)).unwrap();assert_eq!(repeats,1);
    }

    #[test]
    fn invalid_or_orphaned_schedule_sessions_are_not_applied() {
        let conn=Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE tasks(id TEXT PRIMARY KEY);
             CREATE TABLE schedule_sessions(
               id TEXT PRIMARY KEY,task_id TEXT,day TEXT,start_time TEXT,end_time TEXT,duration_minutes INTEGER,
               source TEXT,locked INTEGER,deleted INTEGER,created_at INTEGER,updated_at INTEGER,run_id TEXT,done INTEGER DEFAULT 0,
               outcome TEXT DEFAULT '',notes TEXT DEFAULT '',followup_task_id TEXT,reminder_time TEXT NOT NULL DEFAULT '',repeat_time INTEGER NOT NULL DEFAULT 0
             );
             CREATE TABLE schedule_session_tasks(session_id TEXT,task_id TEXT,minutes INTEGER,PRIMARY KEY(session_id,task_id));
             CREATE TABLE sync_meta(kind TEXT,id TEXT,updated_at INTEGER,device_id TEXT,PRIMARY KEY(kind,id));"
        ).unwrap();
        let remote=Remote{
            kind:"schedule_session".into(),id:"orphan".into(),updated_at:100,deleted:0,
            device_id:"phone-a".into(),payload:json!({
                "day":"2026-12-26","start_time":"09:00","end_time":"09:30","duration_minutes":30,
                "allocations":[{"task_id":"missing-task","minutes":30}]
            })
        };
        assert!(!apply_one(&conn,&remote,"local").unwrap());
        let count:i64=conn.query_row("SELECT COUNT(*) FROM schedule_sessions",[],|r|r.get(0)).unwrap();
        assert_eq!(count,0);
    }
}
