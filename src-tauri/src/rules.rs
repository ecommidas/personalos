//! Quản lý quy tắc, danh mục, sửa phân loại tay (feedback) và hàng chờ "Chưa phân loại".
use crate::{
    agent::{lock_db, Shared},
    classifier::{self, Classifier, Ctx},
    db, report, urlutil,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

const DAY_MS: i64 = 86_400_000;

// ---------------------------------------------------------------- Quy tắc

#[derive(Serialize, Deserialize, Clone)]
pub struct RuleInput {
    pub id: Option<String>,
    pub name: Option<String>,
    pub priority: i64,
    pub field: String,
    pub mtype: String,
    pub pattern: String,
    pub field2: Option<String>,
    pub mtype2: Option<String>,
    pub pattern2: Option<String>,
    pub category_id: String,
    #[serde(default)]
    pub project_name: Option<String>,
    pub enabled: Option<bool>,
}

#[derive(Serialize)]
pub struct RuleDto {
    pub id: String,
    pub name: String,
    pub priority: i64,
    pub field: String,
    pub mtype: String,
    pub pattern: String,
    pub field2: Option<String>,
    pub mtype2: Option<String>,
    pub pattern2: Option<String>,
    pub category_id: String,
    pub category_name: String,
    pub category_color: String,
    pub category_kind: String,
    pub project_name: Option<String>,
    pub source: String,
    pub enabled: bool,
}

fn blank(s: &Option<String>) -> Option<String> {
    s.as_ref().map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
}

fn validate(conn: &Connection, r: &RuleInput) -> Result<(), String> {
    classifier::compile_rule(
        &r.field,
        &r.mtype,
        &r.pattern,
        r.field2.as_deref(),
        r.mtype2.as_deref(),
        r.pattern2.as_deref(),
    )?;
    let exists: Option<i64> = conn
        .query_row("SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0", [&r.category_id], |x| x.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if exists.is_none() {
        return Err("Nhóm công việc không tồn tại".into());
    }
    if let Some(project) = r.project_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        if !crate::planner::list_sections_conn(conn)?.iter().any(|name| name == project) {
            return Err("Project không tồn tại".into());
        }
    }
    Ok(())
}

pub fn list_rules(sh: &Shared) -> Vec<RuleDto> {
    let conn = lock_db(sh);
    let mut out = Vec::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT r.id, r.name, r.priority, r.match_field, r.match_type, r.pattern, r.match_field2, r.match_type2, r.pattern2,
                r.category_id, COALESCE(c.name,'(đã xóa)'), COALESCE(c.color,'#9aa7a3'), COALESCE(c.kind,'neutral'), r.source, r.enabled, r.project_name
         FROM classification_rules r LEFT JOIN work_categories c ON c.id = r.category_id
         WHERE r.deleted=0 ORDER BY r.priority ASC, r.updated_at DESC, r.id ASC",
    ) else {
        return out;
    };
    let rows = stmt.query_map([], |r| {
        Ok(RuleDto {
            id: r.get(0)?,
            name: r.get(1)?,
            priority: r.get(2)?,
            field: r.get(3)?,
            mtype: r.get(4)?,
            pattern: r.get(5)?,
            field2: r.get(6)?,
            mtype2: r.get(7)?,
            pattern2: r.get(8)?,
            category_id: r.get::<_, Option<String>>(9)?.unwrap_or_default(),
            category_name: r.get(10)?,
            category_color: r.get(11)?,
            category_kind: r.get(12)?,
            source: r.get(13)?,
            enabled: r.get::<_, i64>(14)? != 0,
            project_name: r.get(15)?,
        })
    });
    if let Ok(rows) = rows {
        out.extend(rows.flatten());
    }
    out
}

pub fn save_rule(sh: &Shared, input: RuleInput) -> Result<String, String> {
    let mut r = input;
    r.field2 = blank(&r.field2);
    r.mtype2 = blank(&r.mtype2);
    r.pattern2 = blank(&r.pattern2);
    if r.field2.is_none() {
        r.mtype2 = None;
        r.pattern2 = None;
    }
    r.pattern = r.pattern.trim().to_string();
    let conn = lock_db(sh);
    validate(&conn, &r)?;
    let name = blank(&r.name).unwrap_or_else(|| format!("{}: {}", r.field, r.pattern));
    let now = db::now_ms();
    let enabled = r.enabled.unwrap_or(true) as i64;
    match &r.id {
        Some(id) => {
            let n = conn
                .execute(
                    "UPDATE classification_rules SET name=?1, priority=?2, match_field=?3, match_type=?4, pattern=?5,
                     match_field2=?6, match_type2=?7, pattern2=?8, category_id=?9, project_name=?10, enabled=?11, updated_at=?12
                     WHERE id=?13 AND deleted=0",
                    params![name, r.priority, r.field, r.mtype, r.pattern, r.field2, r.mtype2, r.pattern2, r.category_id, r.project_name, enabled, now, id],
                )
                .map_err(|e| e.to_string())?;
            if n == 0 {
                return Err("Không tìm thấy quy tắc".into());
            }
            Ok(id.clone())
        }
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            conn.execute(
                "INSERT INTO classification_rules(id,device_id,name,priority,match_field,match_type,pattern,match_field2,match_type2,pattern2,category_id,project_name,source,enabled,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,'user',?13,?14,?14)",
                params![id, sh.device_id, name, r.priority, r.field, r.mtype, r.pattern, r.field2, r.mtype2, r.pattern2, r.category_id, r.project_name, enabled, now],
            )
            .map_err(|e| e.to_string())?;
            Ok(id)
        }
    }
}

pub fn delete_rule(sh: &Shared, id: &str) -> Result<(), String> {
    lock_db(sh)
        .execute("UPDATE classification_rules SET deleted=1, updated_at=?1 WHERE id=?2", params![db::now_ms(), id])
        .map(|_| ())
        .map_err(|e| e.to_string())
}

pub fn set_rule_enabled(sh: &Shared, id: &str, enabled: bool) -> Result<(), String> {
    lock_db(sh)
        .execute(
            "UPDATE classification_rules SET enabled=?1, updated_at=?2 WHERE id=?3",
            params![enabled as i64, db::now_ms(), id],
        )
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[derive(Deserialize)]
pub struct BulkInput {
    pub ids: Vec<String>,
    pub category_id: Option<String>,
    pub project_name: Option<String>,
    pub priority: Option<i64>,
    pub enabled: Option<bool>,
    pub delete: Option<bool>,
}

/// Sửa nhiều quy tắc cùng lúc: đổi nhóm, đổi ưu tiên, bật/tắt hoặc xóa.
pub fn bulk_update_rules(sh: &Shared, b: BulkInput) -> Result<String, String> {
    if b.ids.is_empty() {
        return Err("Chưa chọn quy tắc nào".into());
    }
    let conn = lock_db(sh);
    if let Some(cat) = &b.category_id {
        let ok: Option<i64> = conn
            .query_row("SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0", [cat], |x| x.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if ok.is_none() {
            return Err("Nhóm công việc không tồn tại".into());
        }
    }
    let now = db::now_ms();
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut n = 0;
    for id in &b.ids {
        n += if b.delete.unwrap_or(false) {
            tx.execute("UPDATE classification_rules SET deleted=1, updated_at=?1 WHERE id=?2 AND deleted=0", params![now, id])
        } else {
            tx.execute(
                "UPDATE classification_rules SET category_id=COALESCE(?1,category_id), project_name=COALESCE(?2,project_name), priority=COALESCE(?3,priority),
                 enabled=COALESCE(?4,enabled), updated_at=?5 WHERE id=?6 AND deleted=0",
                params![b.category_id, b.project_name, b.priority, b.enabled.map(|e| e as i64), now, id],
            )
        }
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(if b.delete.unwrap_or(false) { format!("Đã xóa {n} quy tắc") } else { format!("Đã cập nhật {n} quy tắc") })
}

/// Gộp nhiều quy tắc cùng trường + kiểu khớp (không có điều kiện VÀ) thành một quy tắc nhiều giá trị.
pub fn merge_rules(sh: &Shared, ids: Vec<String>, category_id: Option<String>) -> Result<String, String> {
    if ids.len() < 2 {
        return Err("Chọn ít nhất 2 quy tắc để gộp".into());
    }
    let conn = lock_db(sh);
    type Row = (String, String, String, Option<String>, Option<String>, i64);
    let mut rows: Vec<Row> = Vec::new();
    for id in &ids {
        let row: Option<Row> = conn
            .query_row(
                "SELECT match_field, match_type, pattern, match_field2, category_id, priority FROM classification_rules WHERE id=?1 AND deleted=0",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        rows.push(row.ok_or("Có quy tắc đã bị xóa, hãy tải lại danh sách")?);
    }
    let (field, mtype) = (rows[0].0.clone(), rows[0].1.clone());
    if rows.iter().any(|r| r.0 != field || r.1 != mtype) {
        return Err("Chỉ gộp được các quy tắc cùng trường và cùng kiểu khớp (ví dụ đều là “Tên miền bằng”)".into());
    }
    if rows.iter().any(|r| blank(&r.3).is_some()) {
        return Err("Không gộp được quy tắc có điều kiện VÀ".into());
    }
    let cat = match category_id {
        Some(c) => c,
        None => {
            let first = rows[0].4.clone().unwrap_or_default();
            if rows.iter().any(|r| r.4.clone().unwrap_or_default() != first) {
                return Err("Các quy tắc thuộc nhiều nhóm khác nhau: hãy chọn nhóm cho quy tắc gộp".into());
            }
            first
        }
    };
    let ok: Option<i64> = conn
        .query_row("SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0", [&cat], |x| x.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if ok.is_none() {
        return Err("Nhóm công việc không tồn tại".into());
    }
    let mut values: Vec<String> = Vec::new();
    for r in &rows {
        for v in r.2.lines().map(|l| l.trim()).filter(|l| !l.is_empty()) {
            if !values.iter().any(|x| x.eq_ignore_ascii_case(v)) {
                values.push(v.to_string());
            }
        }
    }
    let prio = rows.iter().map(|r| r.5).min().unwrap_or(50);
    let pattern = values.join("\n");
    let now = db::now_ms();
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO classification_rules(id,device_id,name,priority,match_field,match_type,pattern,category_id,source,enabled,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,'user',1,?9,?9)",
        params![uuid::Uuid::new_v4().to_string(), sh.device_id, format!("{field}: {} giá trị", values.len()), prio, field, mtype, pattern, cat, now],
    )
    .map_err(|e| e.to_string())?;
    for id in &ids {
        tx.execute("UPDATE classification_rules SET deleted=1, updated_at=?1 WHERE id=?2", params![now, id])
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(format!("Đã gộp {} quy tắc thành 1 quy tắc có {} giá trị", ids.len(), values.len()))
}

#[derive(Serialize)]
pub struct Sample {
    pub app: String,
    pub title: String,
    pub url: Option<String>,
}

#[derive(Serialize)]
pub struct TestResult {
    pub matches: i64,
    pub total_ms: i64,
    pub samples: Vec<Sample>,
}

/// "Thử quy tắc": đếm số hoạt động và thời gian khớp trong N ngày gần nhất, chưa lưu gì.
pub fn test_rule(sh: &Shared, input: RuleInput, days: i64) -> Result<TestResult, String> {
    let rule = classifier::compile_rule(
        &input.field,
        &input.mtype,
        &input.pattern,
        blank(&input.field2).as_deref(),
        blank(&input.mtype2).as_deref(),
        blank(&input.pattern2).as_deref(),
    )?;
    let conn = lock_db(sh);
    let to = db::now_ms();
    let segs = report::load_raw(&conn, to - days.clamp(1, 365) * DAY_MS, to, &sh.settings.ignore_apps);
    let (mut matches, mut total_ms) = (0, 0);
    let mut seen = HashSet::new();
    let mut samples = Vec::new();
    for s in &segs {
        if rule.matches(&Ctx::new(&s.app, &s.title, s.url.as_deref())) {
            matches += 1;
            total_ms += s.end - s.start;
            let key = format!("{}|{}|{:?}", s.app, s.title, s.url);
            if samples.len() < 5 && seen.insert(key) {
                samples.push(Sample { app: s.app.clone(), title: s.title.clone(), url: s.url.clone() });
            }
        }
    }
    Ok(TestResult { matches, total_ms, samples })
}

// ---------------------------------------------------------------- Danh mục

#[derive(Serialize)]
pub struct CategoryDto {
    pub id: String,
    pub name: String,
    pub color: String,
    pub kind: String,
    pub sort_order: i64,
    pub rule_count: i64,
}

#[derive(Deserialize)]
pub struct CategoryInput {
    pub id: Option<String>,
    pub name: String,
    pub color: String,
    pub kind: String,
    pub sort_order: Option<i64>,
}

pub fn list_categories(sh: &Shared) -> Vec<CategoryDto> {
    let conn = lock_db(sh);
    let mut out = Vec::new();
    let Ok(mut stmt) = conn.prepare(
        "SELECT c.id, c.name, COALESCE(c.color,'#9aa7a3'), c.kind, c.sort_order,
                (SELECT COUNT(*) FROM classification_rules r WHERE r.category_id=c.id AND r.deleted=0)
         FROM work_categories c WHERE c.deleted=0 ORDER BY c.sort_order, c.name",
    ) else {
        return out;
    };
    let rows = stmt.query_map([], |r| {
        Ok(CategoryDto { id: r.get(0)?, name: r.get(1)?, color: r.get(2)?, kind: r.get(3)?, sort_order: r.get(4)?, rule_count: r.get(5)? })
    });
    if let Ok(rows) = rows {
        out.extend(rows.flatten());
    }
    out
}

pub fn save_category(sh: &Shared, c: CategoryInput) -> Result<String, String> {
    let name = c.name.trim().to_string();
    if name.is_empty() {
        return Err("Tên nhóm không được để trống".into());
    }
    if !["valuable", "neutral", "distracting"].contains(&c.kind.as_str()) {
        return Err("Loại nhóm không hợp lệ".into());
    }
    let color_ok = c.color.len() == 7 && c.color.starts_with('#') && c.color[1..].chars().all(|x| x.is_ascii_hexdigit());
    if !color_ok {
        return Err("Màu phải có dạng #rrggbb".into());
    }
    let conn = lock_db(sh);
    let now = db::now_ms();
    match &c.id {
        Some(id) => {
            conn.execute(
                "UPDATE work_categories SET name=?1, color=?2, kind=?3, sort_order=COALESCE(?4,sort_order), updated_at=?5 WHERE id=?6 AND deleted=0",
                params![name, c.color, c.kind, c.sort_order, now, id],
            )
            .map_err(|e| e.to_string())?;
            Ok(id.clone())
        }
        None => {
            let id = uuid::Uuid::new_v4().to_string();
            let order = c.sort_order.unwrap_or_else(|| {
                conn.query_row("SELECT COALESCE(MAX(sort_order),0)+1 FROM work_categories", [], |r| r.get(0)).unwrap_or(99)
            });
            conn.execute(
                "INSERT INTO work_categories(id,device_id,name,color,kind,sort_order,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?7)",
                params![id, sh.device_id, name, c.color, c.kind, order, now],
            )
            .map_err(|e| e.to_string())?;
            Ok(id)
        }
    }
}

/// Xóa nhóm: chuyển quy tắc và các lần sửa tay sang `reassign_to`, hoặc xóa luôn chúng nếu không chọn.
pub fn delete_category(sh: &Shared, id: &str, reassign_to: Option<String>) -> Result<(), String> {
    let conn = lock_db(sh);
    let now = db::now_ms();
    if let Some(to) = &reassign_to {
        if to == id {
            return Err("Nhóm nhận không được trùng nhóm bị xóa".into());
        }
        let exists:bool=conn.query_row("SELECT EXISTS(SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0)",[to],|r|r.get(0)).map_err(|e|e.to_string())?;
        if !exists{return Err("Chủ đề nhận không tồn tại".into());}
        crate::planner::replace_project_topic(&conn,id,Some(to),now)?;
        conn.execute("UPDATE classification_rules SET category_id=?1, updated_at=?2 WHERE category_id=?3 AND deleted=0", params![to, now, id])
            .map_err(|e| e.to_string())?;
        conn.execute("UPDATE activity_classifications SET category_id=?1, updated_at=?2 WHERE category_id=?3", params![to, now, id])
            .map_err(|e| e.to_string())?;
    } else {
        crate::planner::replace_project_topic(&conn,id,None,now)?;
        conn.execute("UPDATE classification_rules SET deleted=1, updated_at=?1 WHERE category_id=?2", params![now, id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM activity_classifications WHERE category_id=?1", params![id])
            .map_err(|e| e.to_string())?;
    }
    conn.execute("UPDATE work_categories SET deleted=1, updated_at=?1 WHERE id=?2", params![now, id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

// ------------------------------------------------------- Xuất / nhập quy tắc

#[derive(Serialize, Deserialize)]
struct CatBundle {
    id: String,
    name: String,
    color: String,
    kind: String,
    sort_order: i64,
}

#[derive(Serialize, Deserialize)]
struct Bundle {
    version: i64,
    categories: Vec<CatBundle>,
    rules: Vec<RuleInput>,
}

pub fn export_rules(sh: &Shared) -> String {
    let cats: Vec<CatBundle> = list_categories(sh)
        .into_iter()
        .map(|c| CatBundle { id: c.id, name: c.name, color: c.color, kind: c.kind, sort_order: c.sort_order })
        .collect();
    let rules: Vec<RuleInput> = list_rules(sh)
        .into_iter()
        .map(|r| RuleInput {
            id: None,
            name: Some(r.name),
            priority: r.priority,
            field: r.field,
            mtype: r.mtype,
            pattern: r.pattern,
            field2: r.field2,
            mtype2: r.mtype2,
            pattern2: r.pattern2,
            category_id: r.category_id,
            project_name: r.project_name,
            enabled: Some(r.enabled),
        })
        .collect();
    serde_json::to_string_pretty(&Bundle { version: 1, categories: cats, rules }).unwrap_or_default()
}

/// Nhập: thêm nhóm chưa có (theo id), thêm quy tắc chưa có (trùng điều kiện + nhóm thì bỏ qua).
pub fn import_rules(sh: &Shared, json: &str) -> Result<String, String> {
    let b: Bundle = serde_json::from_str(json).map_err(|e| format!("JSON không hợp lệ: {e}"))?;
    let conn = lock_db(sh);
    let now = db::now_ms();
    let (mut ncat, mut nrule, mut skipped) = (0, 0, 0);
    for c in &b.categories {
        let n = conn
            .execute(
                "INSERT OR IGNORE INTO work_categories(id,device_id,name,color,kind,sort_order,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?7)",
                params![c.id, sh.device_id, c.name, c.color, c.kind, c.sort_order, now],
            )
            .map_err(|e| e.to_string())?;
        ncat += n;
    }
    for r in &b.rules {
        validate(&conn, r).map_err(|e| format!("Quy tắc \"{}\": {e}", r.pattern))?;
        if find_rule(&conn, &r.field, &r.mtype, &r.pattern, &r.field2, &r.mtype2, &r.pattern2).is_some() {
            skipped += 1;
            continue;
        }
        let name = blank(&r.name).unwrap_or_else(|| format!("{}: {}", r.field, r.pattern));
        conn.execute(
            "INSERT INTO classification_rules(id,device_id,name,priority,match_field,match_type,pattern,match_field2,match_type2,pattern2,category_id,source,enabled,created_at,updated_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,'user',?12,?13,?13)",
            params![uuid::Uuid::new_v4().to_string(), sh.device_id, name, r.priority, r.field, r.mtype, r.pattern, blank(&r.field2), blank(&r.mtype2), blank(&r.pattern2), r.category_id, r.enabled.unwrap_or(true) as i64, now],
        )
        .map_err(|e| e.to_string())?;
        nrule += 1;
    }
    Ok(format!("Đã nhập {nrule} quy tắc và {ncat} nhóm mới (bỏ qua {skipped} quy tắc trùng)"))
}

// ------------------------------------------------- Sửa phân loại (học từ phản hồi)

fn find_rule(
    conn: &Connection,
    f1: &str,
    t1: &str,
    p1: &str,
    f2: &Option<String>,
    t2: &Option<String>,
    p2: &Option<String>,
) -> Option<String> {
    conn.query_row(
        "SELECT id FROM classification_rules WHERE deleted=0 AND match_field=?1 AND match_type=?2 AND lower(pattern)=lower(?3)
         AND COALESCE(match_field2,'')=COALESCE(?4,'') AND COALESCE(match_type2,'')=COALESCE(?5,'')
         AND lower(COALESCE(pattern2,''))=lower(COALESCE(?6,''))",
        params![f1, t1, p1, blank(f2), blank(t2), blank(p2)],
        |r| r.get(0),
    )
    .optional()
    .ok()
    .flatten()
}

#[derive(Deserialize)]
pub struct FeedbackInput {
    pub ids: Vec<String>,
    pub app: String,
    pub title: String,
    pub url: Option<String>,
    pub category_id: String,
    /// "row" | "url" | "domain" | "app_title" | "app"
    pub scope: String,
    pub old_category_id: Option<String>,
}

/// Bỏ số thông báo ở đầu tiêu đề: "(3) Home / X" -> "Home / X".
fn strip_count(t: &str) -> String {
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

pub fn apply_feedback(sh: &Shared, f: FeedbackInput) -> Result<String, String> {
    let conn = lock_db(sh);
    let exists: Option<i64> = conn
        .query_row("SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0", [&f.category_id], |x| x.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if exists.is_none() {
        return Err("Nhóm công việc không tồn tại".into());
    }
    let now = db::now_ms();
    let device = &sh.device_id;

    let message = if f.scope == "row" {
        for id in &f.ids {
            conn.execute(
                "INSERT INTO activity_classifications(id,device_id,activity_id,category_id,source,confidence,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,'user',1.0,?5,?5)
                 ON CONFLICT(activity_id) DO UPDATE SET category_id=excluded.category_id, source='user', rule_id=NULL, updated_at=excluded.updated_at",
                params![uuid::Uuid::new_v4().to_string(), device, id, f.category_id, now],
            )
            .map_err(|e| e.to_string())?;
        }
        "Đã đổi nhóm cho lần ghi nhận này".to_string()
    } else {
        // (trường 1, kiểu 1, mẫu 1, trường 2, kiểu 2, mẫu 2, độ ưu tiên, mô tả)
        let (f1, t1, p1, f2, t2, p2, prio, label): (&str, &str, String, Option<&str>, Option<&str>, Option<String>, i64, String) =
            match f.scope.as_str() {
                "url" => {
                    let u = f.url.clone().ok_or("Hoạt động này không có URL")?;
                    ("url", "equals", u.clone(), None, None, None, 10, format!("URL {u}"))
                }
                "domain" => {
                    let d = f.url.as_deref().and_then(urlutil::domain_of).ok_or("Hoạt động này không có tên miền")?;
                    ("domain", "equals", d.clone(), None, None, None, 20, format!("website {d}"))
                }
                "app_title" => {
                    let t = strip_count(&f.title);
                    if t.is_empty() {
                        return Err("Cửa sổ không có tiêu đề".into());
                    }
                    ("app", "equals", f.app.clone(), Some("title"), Some("contains"), Some(t.clone()), 15, format!("{} + tiêu đề \"{t}\"", f.app))
                }
                "app" => ("app", "equals", f.app.clone(), None, None, None, 30, format!("ứng dụng {}", f.app)),
                other => return Err(format!("Phạm vi không hợp lệ: {other}")),
            };
        let (f2s, t2s, p2s) = (f2.map(String::from), t2.map(String::from), p2.clone());
        match find_rule(&conn, f1, t1, &p1, &f2s, &t2s, &p2s) {
            Some(rid) => {
                conn.execute(
                    "UPDATE classification_rules SET category_id=?1, enabled=1, updated_at=?2 WHERE id=?3",
                    params![f.category_id, now, rid],
                )
                .map_err(|e| e.to_string())?;
            }
            None => {
                conn.execute(
                    "INSERT INTO classification_rules(id,device_id,name,priority,match_field,match_type,pattern,match_field2,match_type2,pattern2,category_id,source,enabled,created_at,updated_at)
                     VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,'feedback',1,?12,?12)",
                    params![uuid::Uuid::new_v4().to_string(), device, format!("{f1}: {p1}"), prio, f1, t1, p1, f2s, t2s, p2s, f.category_id, now],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        // Các lần chọn tay cũ của những hoạt động này sẽ che quy tắc mới: bỏ đi.
        for id in &f.ids {
            conn.execute("DELETE FROM activity_classifications WHERE activity_id=?1 AND source='user'", params![id])
                .map_err(|e| e.to_string())?;
        }
        format!("Đã tạo quy tắc cho {label}")
    };

    if let Some(first) = f.ids.first() {
        let _ = conn.execute(
            "INSERT INTO classification_feedback(id,device_id,activity_id,old_category_id,new_category_id,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?6)",
            params![uuid::Uuid::new_v4().to_string(), device, first, f.old_category_id, f.category_id, now],
        );
    }
    Ok(message)
}

fn upsert_feedback_rule(
    conn: &Connection,
    device: &str,
    (f1, t1, p1): (&str, &str, &str),
    (f2, t2, p2): (Option<&str>, Option<&str>, Option<&str>),
    prio: i64,
    category_id: &str,
    name: &str,
) -> Result<(), String> {
    let now = db::now_ms();
    let (f2s, t2s, p2s) = (f2.map(String::from), t2.map(String::from), p2.map(String::from));
    match find_rule(conn, f1, t1, p1, &f2s, &t2s, &p2s) {
        Some(rid) => conn
            .execute(
                "UPDATE classification_rules SET category_id=?1, enabled=1, updated_at=?2 WHERE id=?3",
                params![category_id, now, rid],
            )
            .map(|_| ())
            .map_err(|e| e.to_string()),
        None => conn
            .execute(
                "INSERT INTO classification_rules(id,device_id,name,priority,match_field,match_type,pattern,match_field2,match_type2,pattern2,category_id,source,enabled,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,'feedback',1,?12,?12)",
                params![uuid::Uuid::new_v4().to_string(), device, name, prio, f1, t1, p1, f2s, t2s, p2s, category_id, now],
            )
            .map(|_| ())
            .map_err(|e| e.to_string()),
    }
}

#[derive(Deserialize)]
pub struct FeedbackItem {
    pub ids: Vec<String>,
    pub app: String,
    pub url: Option<String>,
    pub old_category_id: Option<String>,
}

#[derive(Deserialize)]
pub struct MultiFeedback {
    pub items: Vec<FeedbackItem>,
    pub category_id: String,
    /// "row" | "url" | "domain" | "app" (app chỉ áp dụng cho các dòng không có URL)
    pub scope: String,
}

/// Đổi nhóm cho nhiều dòng cùng lúc: tạo MỘT quy tắc chứa nhiều giá trị (hoặc chọn tay từng lần ghi nhận).
pub fn apply_feedback_multi(sh: &Shared, m: MultiFeedback) -> Result<String, String> {
    let conn = lock_db(sh);
    let exists: Option<i64> = conn
        .query_row("SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0", [&m.category_id], |x| x.get(0))
        .optional()
        .map_err(|e| e.to_string())?;
    if exists.is_none() {
        return Err("Nhóm công việc không tồn tại".into());
    }
    if m.items.is_empty() {
        return Err("Chưa chọn dòng nào".into());
    }
    let now = db::now_ms();
    let all_ids: Vec<&String> = m.items.iter().flat_map(|i| i.ids.iter()).collect();

    let message = if m.scope == "row" {
        for id in &all_ids {
            conn.execute(
                "INSERT INTO activity_classifications(id,device_id,activity_id,category_id,source,confidence,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,'user',1.0,?5,?5)
                 ON CONFLICT(activity_id) DO UPDATE SET category_id=excluded.category_id, source='user', rule_id=NULL, updated_at=excluded.updated_at",
                params![uuid::Uuid::new_v4().to_string(), sh.device_id, id, m.category_id, now],
            )
            .map_err(|e| e.to_string())?;
        }
        format!("Đã đổi nhóm cho {} lần ghi nhận", all_ids.len())
    } else {
        let (field, prio, noun) = match m.scope.as_str() {
            "url" => ("url", 10, "URL"),
            "domain" => ("domain", 20, "website"),
            "app" => ("app", 30, "ứng dụng"),
            other => return Err(format!("Phạm vi không hợp lệ: {other}")),
        };
        let mut values: Vec<String> = Vec::new();
        let mut skipped = 0;
        for it in &m.items {
            let v = match field {
                "url" => it.url.clone(),
                "domain" => it.url.as_deref().and_then(urlutil::domain_of),
                _ => if it.url.is_none() { Some(it.app.clone()) } else { None },
            };
            match v {
                Some(v) if !values.contains(&v) => values.push(v),
                Some(_) => {}
                None => skipped += 1,
            }
        }
        if values.is_empty() {
            return Err(format!("Không có dòng nào phù hợp với phạm vi “{noun}”"));
        }
        let pattern = values.join("\n");
        let name = if values.len() == 1 { format!("{field}: {}", values[0]) } else { format!("{field}: {} giá trị", values.len()) };
        upsert_feedback_rule(&conn, &sh.device_id, (field, "equals", &pattern), (None, None, None), prio, &m.category_id, &name)?;
        for id in &all_ids {
            conn.execute("DELETE FROM activity_classifications WHERE activity_id=?1 AND source='user'", params![id])
                .map_err(|e| e.to_string())?;
        }
        let mut msg = format!("Đã tạo 1 quy tắc cho {} {noun}", values.len());
        if skipped > 0 {
            msg.push_str(&format!(" (bỏ qua {skipped} dòng không áp dụng được)"));
        }
        msg
    };

    for it in &m.items {
        if let Some(first) = it.ids.first() {
            let _ = conn.execute(
                "INSERT INTO classification_feedback(id,device_id,activity_id,old_category_id,new_category_id,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?6)",
                params![uuid::Uuid::new_v4().to_string(), sh.device_id, first, it.old_category_id, m.category_id, now],
            );
        }
    }
    Ok(message)
}

// ---------------------------------------------------- Hàng chờ "Chưa phân loại"

#[derive(Serialize)]
pub struct AiSuggestion {
    pub category_id: String,
    pub category_name: String,
    pub color: String,
    pub confidence: f64,
}

#[derive(Serialize)]
pub struct Unclassified {
    pub suggestion: Option<AiSuggestion>,
    /// "domain" hoặc "app"
    pub kind: String,
    pub key: String,
    pub app: String,
    pub ms: i64,
    pub count: i64,
    pub sample_title: String,
    pub sample_url: Option<String>,
}

pub fn get_unclassified(sh: &Shared, days: i64) -> Vec<Unclassified> {
    let conn = lock_db(sh);
    let clf = Classifier::load(&conn);
    let to = db::now_ms();
    let segs = report::load_segments(&conn, to - days.clamp(1, 90) * DAY_MS, to, &sh.settings.ignore_apps, &clf);
    let mut map: HashMap<(String, String), Unclassified> = HashMap::new();
    for s in segs.iter().filter(|s| s.cat.is_none()) {
        let domain = s.url.as_deref().and_then(urlutil::domain_of);
        let (kind, key) = match domain {
            Some(d) => ("domain".to_string(), d),
            None => ("app".to_string(), s.app.clone()),
        };
        let e = map.entry((kind.clone(), key.clone())).or_insert_with(|| Unclassified {
            suggestion: None,
            kind,
            key,
            app: s.app.clone(),
            ms: 0,
            count: 0,
            sample_title: s.title.clone(),
            sample_url: s.url.clone(),
        });
        e.ms += s.end - s.start;
        e.count += 1;
    }
    // Ứng dụng iOS chưa có quy tắc dùng chung hàng chờ này (quy tắc "ứng dụng bằng ..." áp dụng cho cả hai nền tảng).
    for (name, ms, n) in crate::ios::unclassified_apps(&conn, &clf, days) {
        let e = map.entry(("app".to_string(), name.clone())).or_insert_with(|| Unclassified {
            suggestion: None,
            kind: "app".to_string(),
            key: name.clone(),
            app: name.clone(),
            ms: 0,
            count: 0,
            sample_title: "iOS".to_string(),
            sample_url: None,
        });
        e.ms += ms;
        e.count += n;
    }
    let mut v: Vec<Unclassified> = map.into_values().collect();
    v.sort_by(|a, b| b.ms.cmp(&a.ms).then_with(|| a.key.cmp(&b.key)));
    v.truncate(40);
    // Gắn gợi ý của AI (đang chờ duyệt) nếu có.
    let pending = crate::ai::pending(&conn);
    if !pending.is_empty() {
        let cats: HashMap<String, classifier::Category> =
            classifier::load_categories(&conn).into_iter().map(|c| (c.id.clone(), c)).collect();
        for it in v.iter_mut() {
            if let Some((cid, conf)) = pending.get(&format!("{}:{}", it.kind, it.key)) {
                if let Some(c) = cats.get(cid) {
                    it.suggestion = Some(AiSuggestion {
                        category_id: c.id.clone(),
                        category_name: c.name.clone(),
                        color: c.color.clone(),
                        confidence: *conf,
                    });
                }
            }
        }
    }
    v
}
