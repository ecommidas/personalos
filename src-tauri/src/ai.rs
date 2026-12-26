//! AI phân loại (tùy chọn, tắt mặc định): chỉ hỏi cho các website/ứng dụng CHƯA khớp quy tắc nào,
//! mỗi mục hỏi một lần rồi lưu cache. Kết quả chỉ là gợi ý: người dùng duyệt rồi mới thành quy tắc.
//! Dữ liệu gửi đi tối thiểu: tên ứng dụng, tên miền và tối đa 3 tiêu đề đã được ẩn danh hóa.
use crate::{
    agent::{lock_db, Shared},
    classifier::{load_categories, Category, Classifier},
    db, report,
    settings::{self, Settings},
    urlutil,
};
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::OnceLock,
    time::Duration,
};

const DAY_MS: i64 = 86_400_000;
const MIN_MS: i64 = 10_000; // bỏ qua mục dùng dưới 10 giây tổng cộng
const BATCH: usize = 25;
const MAX_ITEMS_PER_RUN: usize = 100;

// ------------------------------------------------------------ Ẩn danh hóa tiêu đề

struct Res {
    url: Regex,
    email: Regex,
    hex: Regex,
    token: Regex,
    num: Regex,
    count: Regex,
    ws: Regex,
}

fn res() -> &'static Res {
    static R: OnceLock<Res> = OnceLock::new();
    R.get_or_init(|| Res {
        url: Regex::new(r"https?://\S+").unwrap(),
        email: Regex::new(r"[\w.+-]+@[\w-]+\.[\w.-]+").unwrap(),
        hex: Regex::new(r"0x[0-9a-fA-F]{6,}").unwrap(),
        token: Regex::new(r"[A-Za-z0-9_\-]{24,}").unwrap(),
        num: Regex::new(r"\d{5,}").unwrap(),
        count: Regex::new(r"^\(\d+\)\s*").unwrap(),
        ws: Regex::new(r"\s+").unwrap(),
    })
}

/// Bỏ URL, email, địa chỉ ví, mã dài, số dài và số thông báo; rút gọn còn 80 ký tự.
pub fn sanitize_title(t: &str) -> String {
    let r = res();
    let s = r.count.replace(t.trim(), "").to_string();
    let s = r.url.replace_all(&s, "<url>");
    let s = r.email.replace_all(&s, "<email>");
    let s = r.hex.replace_all(&s, "<addr>");
    let s = r.token.replace_all(&s, "<id>");
    let s = r.num.replace_all(&s, "<n>");
    let s = r.ws.replace_all(&s, " ");
    s.trim().chars().take(80).collect()
}

// ------------------------------------------------------------ Thu thập mục cần hỏi

#[derive(Serialize, Clone)]
pub struct AiItem {
    /// "domain:northbound.cc" hoặc "app:GPMLogin"
    pub key: String,
    pub kind: String,
    pub app: String,
    pub domain: Option<String>,
    pub titles: Vec<String>,
    pub ms: i64,
}

fn cfg_of(sh: &Shared) -> Settings {
    settings::load(Path::new(&sh.config_dir))
}

fn collect_items(conn: &Connection, sh: &Shared, days: i64) -> Vec<AiItem> {
    let clf = Classifier::load(conn);
    let to = db::now_ms();
    let segs = report::load_segments(conn, to - days.clamp(1, 30) * DAY_MS, to, &sh.settings.ignore_apps, &clf);
    let known: HashSet<String> = conn
        .prepare("SELECT key FROM ai_suggestions")
        .and_then(|mut s| s.query_map([], |r| r.get::<_, String>(0)).map(|rows| rows.flatten().collect()))
        .unwrap_or_default();

    let mut map: HashMap<String, AiItem> = HashMap::new();
    for s in segs.iter().filter(|s| s.cat.is_none()) {
        let domain = s.url.as_deref().and_then(urlutil::domain_of);
        let (kind, name) = match &domain {
            Some(d) => ("domain", d.clone()),
            None => ("app", s.app.clone()),
        };
        let key = format!("{kind}:{name}");
        if known.contains(&key) {
            continue;
        }
        let e = map.entry(key.clone()).or_insert_with(|| AiItem {
            key,
            kind: kind.to_string(),
            app: s.app.clone(),
            domain: domain.clone(),
            titles: Vec::new(),
            ms: 0,
        });
        e.ms += s.end - s.start;
        let t = sanitize_title(&s.title);
        if e.titles.len() < 3 && !t.is_empty() && !e.titles.contains(&t) {
            e.titles.push(t);
        }
    }
    // Ứng dụng iOS chưa có quy tắc cũng được gợi ý (tên ứng dụng, không có tiêu đề hay URL).
    for (name, ms, _) in crate::ios::unclassified_apps(conn, &clf, days) {
        let key = format!("app:{name}");
        if known.contains(&key) {
            continue;
        }
        let e = map.entry(key.clone()).or_insert_with(|| AiItem {
            key,
            kind: "app".to_string(),
            app: name.clone(),
            domain: None,
            titles: vec!["iPhone app".to_string()],
            ms: 0,
        });
        e.ms += ms;
    }
    let mut v: Vec<AiItem> = map.into_values().filter(|i| i.ms >= MIN_MS).collect();
    v.sort_by(|a, b| b.ms.cmp(&a.ms).then_with(|| a.key.cmp(&b.key)));
    v.truncate(MAX_ITEMS_PER_RUN);
    v
}

// ------------------------------------------------------------ Câu lệnh gửi AI

pub struct Prompt {
    pub system: String,
    pub user: String,
}

fn build_prompt(items: &[AiItem], cats: &[Category]) -> Prompt {
    let list: Vec<String> = cats.iter().map(|c| format!("- {} : {} ({})", c.id, c.name, c.kind)).collect();
    let system = format!(
        "You classify computer activity into work categories.\n\
         For each item choose exactly one category id from the list below, or null if you are not sure.\n\
         Each item has only an application name, an optional website domain and up to 3 anonymized window titles.\n\
         Categories (id : name (kind)):\n{}\n\
         Reply with ONLY a JSON object, no prose: {{\"results\":[{{\"key\":\"<item key>\",\"category_id\":\"<id or null>\",\"confidence\":<number 0 to 1>}}]}}\n\
         Never invent ids. Return one result per item, using the item's key unchanged.",
        list.join("\n")
    );
    let payload: Vec<Value> = items
        .iter()
        .map(|i| json!({"key": i.key, "app": i.app, "domain": i.domain, "titles": i.titles}))
        .collect();
    Prompt { system, user: serde_json::to_string_pretty(&payload).unwrap_or_default() }
}

#[derive(Serialize)]
pub struct Preview {
    pub enabled: bool,
    pub configured: bool,
    pub endpoint: String,
    pub model: String,
    pub items: Vec<AiItem>,
    pub requests_needed: usize,
    pub used_today: u64,
    pub daily_limit: u64,
    pub system: String,
    /// Nội dung gửi đi của yêu cầu đầu tiên (các yêu cầu sau có cùng dạng).
    pub user: String,
}

fn usage_key() -> String {
    format!("ai_usage:{}", chrono::Local::now().format("%Y-%m-%d"))
}

fn used_today(conn: &Connection) -> u64 {
    conn.query_row("SELECT value FROM app_settings WHERE key=?1", [usage_key()], |r| r.get::<_, String>(0))
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(0)
}

fn add_usage(conn: &Connection) {
    let n = used_today(conn) + 1;
    let _ = conn.execute(
        "INSERT INTO app_settings(key,value,updated_at) VALUES(?1,?2,?3)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        params![usage_key(), n.to_string(), db::now_ms()],
    );
}

pub fn preview(sh: &Shared, days: i64) -> Preview {
    let cfg = cfg_of(sh);
    let conn = lock_db(sh);
    let items = collect_items(&conn, sh, days);
    let cats = load_categories(&conn);
    let first: Vec<AiItem> = items.iter().take(BATCH).cloned().collect();
    let p = build_prompt(&first, &cats);
    Preview {
        enabled: cfg.ai_enabled,
        configured: !cfg.ai_base_url.trim().is_empty() && !cfg.ai_model.trim().is_empty(),
        endpoint: cfg.ai_base_url.clone(),
        model: cfg.ai_model.clone(),
        requests_needed: (items.len() + BATCH - 1) / BATCH,
        used_today: used_today(&conn),
        daily_limit: cfg.ai_daily_limit,
        items,
        system: p.system,
        user: p.user,
    }
}

// ------------------------------------------------------------ Gọi API (tương thích OpenAI)

fn call_api(cfg: &Settings, system: &str, user: &str) -> Result<String, String> {
    let body = json!({
        "model": cfg.ai_model.trim(),
        "temperature": 0,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user}
        ]
    });
    call_api_body(cfg, body)
}

fn call_api_body(cfg: &Settings, body: Value) -> Result<String, String> {
    let url = format!("{}/chat/completions", cfg.ai_base_url.trim().trim_end_matches('/'));
    let mut req = ureq::post(&url).timeout(Duration::from_secs(60));
    if !cfg.ai_api_key.trim().is_empty() {
        req = req.set("Authorization", &format!("Bearer {}", cfg.ai_api_key.trim()));
    }
    match req.send_json(body) {
        Ok(resp) => {
            let v: Value = resp.into_json().map_err(|e| format!("Phản hồi không đọc được: {e}"))?;
            v["choices"][0]["message"]["content"]
                .as_str()
                .map(String::from)
                .ok_or_else(|| "Phản hồi không có nội dung (choices[0].message.content)".to_string())
        }
        Err(ureq::Error::Status(code, r)) => {
            let text = r.into_string().unwrap_or_default();
            let short: String = text.chars().take(200).collect();
            Err(match code {
                401 | 403 => format!("Khóa API bị từ chối (HTTP {code}). {short}"),
                404 => format!("Không tìm thấy địa chỉ hoặc tên model (HTTP 404). {short}"),
                429 => format!("Chạm giới hạn của nhà cung cấp (HTTP 429), hãy thử lại sau. {short}"),
                _ => format!("HTTP {code}: {short}"),
            })
        }
        Err(e) => Err(format!("Không kết nối được: {e}")),
    }
}

fn parse_results(text: &str, valid: &HashSet<String>) -> Result<Vec<(String, Option<String>, f64)>, String> {
    let start = text.find('{').ok_or("AI không trả về JSON")?;
    let end = text.rfind('}').ok_or("AI không trả về JSON")?;
    let v: Value = serde_json::from_str(&text[start..=end]).map_err(|e| format!("JSON của AI không hợp lệ: {e}"))?;
    let arr = v["results"].as_array().ok_or("JSON của AI thiếu trường results")?;
    let mut out = Vec::new();
    for r in arr {
        let Some(key) = r["key"].as_str() else { continue };
        let cat = r["category_id"].as_str().filter(|c| valid.contains(*c)).map(String::from);
        let conf = r["confidence"].as_f64().unwrap_or(0.5).clamp(0.0, 1.0);
        out.push((key.to_string(), cat, conf));
    }
    Ok(out)
}

#[derive(Serialize)]
pub struct AiRun {
    pub asked: usize,
    pub suggested: usize,
    pub unsure: usize,
    pub requests: u64,
    pub message: String,
}

pub fn run(sh: &Shared, days: i64) -> Result<AiRun, String> {
    let cfg = cfg_of(sh);
    if !cfg.ai_enabled {
        return Err("AI đang tắt. Bật trong Cài đặt → AI phân loại.".into());
    }
    if cfg.ai_base_url.trim().is_empty() || cfg.ai_model.trim().is_empty() {
        return Err("Chưa nhập địa chỉ API và tên model trong Cài đặt.".into());
    }
    let (items, cats) = {
        let conn = lock_db(sh);
        (collect_items(&conn, sh, days), load_categories(&conn))
    };
    if items.is_empty() {
        return Ok(AiRun { asked: 0, suggested: 0, unsure: 0, requests: 0, message: "Không có mục mới nào cần hỏi AI.".into() });
    }
    let valid: HashSet<String> = cats.iter().map(|c| c.id.clone()).collect();
    let (mut asked, mut suggested, mut unsure, mut requests) = (0, 0, 0, 0u64);
    let mut stop: Option<String> = None;

    for chunk in items.chunks(BATCH) {
        if used_today(&lock_db(sh)) >= cfg.ai_daily_limit {
            stop = Some(format!("Đã đạt giới hạn {} yêu cầu/ngày (đổi trong Cài đặt).", cfg.ai_daily_limit));
            break;
        }
        let p = build_prompt(chunk, &cats);
        add_usage(&lock_db(sh)); // tính cả yêu cầu lỗi để không gọi dồn dập
        requests += 1;
        let text = match call_api(&cfg, &p.system, &p.user) {
            Ok(t) => t,
            Err(e) => {
                stop = Some(e);
                break;
            }
        };
        let results = match parse_results(&text, &valid) {
            Ok(r) => r,
            Err(e) => {
                stop = Some(e);
                break;
            }
        };
        let by_key: HashMap<String, (Option<String>, f64)> = results.into_iter().map(|(k, c, f)| (k, (c, f))).collect();
        let conn = lock_db(sh);
        let now = db::now_ms();
        for it in chunk {
            asked += 1;
            // AI không trả lời cho mục này: không lưu, lần sau sẽ hỏi lại.
            let Some((cat, conf)) = by_key.get(&it.key) else { continue };
            let status = if cat.is_some() { "pending" } else { "unsure" };
            if cat.is_some() {
                suggested += 1;
            } else {
                unsure += 1;
            }
            let _ = conn.execute(
                "INSERT INTO ai_suggestions(key,kind,category_id,confidence,model,status,sample,created_at,updated_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?8)
                 ON CONFLICT(key) DO UPDATE SET category_id=excluded.category_id, confidence=excluded.confidence,
                   model=excluded.model, status=excluded.status, sample=excluded.sample, updated_at=excluded.updated_at",
                params![it.key, it.kind, cat, conf, cfg.ai_model, status, it.titles.first(), now],
            );
        }
    }
    let message = match &stop {
        Some(e) if suggested + unsure == 0 => return Err(e.clone()),
        Some(e) => format!("Đã nhận {suggested} gợi ý, {unsure} mục AI chưa chắc. Dừng giữa chừng: {e}"),
        None => format!("Đã nhận {suggested} gợi ý, {unsure} mục AI chưa chắc."),
    };
    Ok(AiRun { asked, suggested, unsure, requests, message })
}

pub fn test_connection(sh: &Shared) -> Result<String, String> {
    let cfg = cfg_of(sh);
    if cfg.ai_base_url.trim().is_empty() || cfg.ai_model.trim().is_empty() {
        return Err("Chưa nhập địa chỉ API và tên model.".into());
    }
    let text = call_api(&cfg, "You are a connectivity test.", "Reply with the single word OK.")?;
    let short: String = text.trim().chars().take(40).collect();
    Ok(format!("Kết nối thành công với {} (phản hồi: {short})", cfg.ai_model.trim()))
}

// ------------------------------------------------------------ Đọc ảnh Screen Time (iPhone)

#[derive(Deserialize)]
pub struct ImageIn {
    /// image/jpeg | image/png | image/webp
    pub mime: String,
    /// Base64, không kèm tiền tố "data:..."
    pub data: String,
}

#[derive(Serialize)]
pub struct ScreenRead {
    /// YYYY-MM-DD nếu suy ra được từ nhãn trên màn hình, ngược lại để người dùng chọn.
    pub day: Option<String>,
    pub total_minutes: Option<i64>,
    pub apps: Vec<crate::ios::IosAppIn>,
}

fn minutes_of(v: &Value) -> Option<i64> {
    let n = v.as_i64().or_else(|| v.as_f64().map(|f| f.round() as i64)).or_else(|| v.as_str().and_then(|s| s.trim().parse::<i64>().ok()))?;
    (0..=1440).contains(&n).then_some(n)
}

const SCREEN_SYSTEM: &str = "You read screenshots of the iPhone Screen Time screen (the UI may be Vietnamese or English).\n\
All images belong to the SAME day. Extract:\n\
- the date label shown near the top (for example \"Hôm qua, 13 tháng 12\" or \"Today, 14 December\"): day number, month number, and relative = \"today\" or \"yesterday\" when the label says so\n\
- the total screen time of that day in minutes\n\
- every APP row of the \"most used\" list with its duration in minutes. Ignore Apple category rows (Entertainment, Social, Productivity...) and ignore rows that are cut off or unreadable.\n\
Duration formats: \"7g 39ph\" or \"7h 39m\" = 7 hours 39 minutes; \"35ph\" = 35 minutes; \"4gi\" or \"4s\" means 4 SECONDS (that is 0 minutes); \"1 giờ\" = 60 minutes.\n\
If the same app appears in several images, report it once. Do not invent apps or numbers; use null when unsure.\n\
Reply with ONLY this JSON: {\"day\":<number|null>,\"month\":<number|null>,\"relative\":<\"today\"|\"yesterday\"|null>,\"total_minutes\":<number|null>,\"apps\":[{\"name\":\"<app name as shown>\",\"minutes\":<number>}]}";

pub fn read_screen_time(sh: &Shared, images: Vec<ImageIn>) -> Result<ScreenRead, String> {
    let cfg = cfg_of(sh);
    if !cfg.ai_enabled {
        return Err("AI đang tắt. Bật trong Cài đặt → AI phân loại, hoặc nhập tay.".into());
    }
    if cfg.ai_base_url.trim().is_empty() || cfg.ai_model.trim().is_empty() {
        return Err("Chưa nhập địa chỉ API và tên model trong Cài đặt.".into());
    }
    if images.is_empty() || images.len() > 4 {
        return Err("Chọn từ 1 đến 4 ảnh".into());
    }
    let mut content = vec![json!({"type": "text", "text": "Extract the Screen Time data from these screenshots."})];
    for im in &images {
        if !["image/jpeg", "image/png", "image/webp"].contains(&im.mime.as_str()) {
            return Err("Chỉ hỗ trợ ảnh JPEG, PNG hoặc WebP".into());
        }
        if im.data.len() > 8_000_000 {
            return Err("Ảnh quá lớn (tối đa khoảng 6 MB mỗi ảnh)".into());
        }
        content.push(json!({"type": "image_url", "image_url": {"url": format!("data:{};base64,{}", im.mime, im.data)}}));
    }
    {
        let conn = lock_db(sh);
        if used_today(&conn) >= cfg.ai_daily_limit {
            return Err(format!("Đã đạt giới hạn {} yêu cầu/ngày (đổi trong Cài đặt).", cfg.ai_daily_limit));
        }
        add_usage(&conn);
    }
    let body = json!({
        "model": cfg.ai_model.trim(),
        "temperature": 0,
        "messages": [
            {"role": "system", "content": SCREEN_SYSTEM},
            {"role": "user", "content": content}
        ]
    });
    let text = call_api_body(&cfg, body)?;
    let start = text.find('{').ok_or("AI không trả về JSON")?;
    let end = text.rfind('}').ok_or("AI không trả về JSON")?;
    let v: Value = serde_json::from_str(&text[start..=end]).map_err(|e| format!("JSON của AI không hợp lệ: {e}"))?;

    let day = crate::ios::resolve_day(
        v["day"].as_u64().map(|x| x as u32),
        v["month"].as_u64().map(|x| x as u32),
        v["relative"].as_str(),
        chrono::Local::now().date_naive(),
    )
    .map(|d| d.format("%Y-%m-%d").to_string());

    let mut apps: Vec<crate::ios::IosAppIn> = Vec::new();
    for a in v["apps"].as_array().ok_or("JSON của AI thiếu danh sách ứng dụng")?.iter().take(60) {
        let name = a["name"].as_str().unwrap_or("").trim().to_string();
        let Some(minutes) = minutes_of(&a["minutes"]) else { continue };
        if name.is_empty() || minutes == 0 {
            continue;
        }
        match apps.iter_mut().find(|x| x.name.eq_ignore_ascii_case(&name)) {
            Some(x) => x.minutes = x.minutes.max(minutes),
            None => apps.push(crate::ios::IosAppIn { name, minutes }),
        }
    }
    apps.sort_by(|a, b| b.minutes.cmp(&a.minutes));
    Ok(ScreenRead { day, total_minutes: minutes_of(&v["total_minutes"]), apps })
}

// ------------------------------------------------------------ Duyệt gợi ý

#[derive(Deserialize)]
pub struct AcceptItem {
    pub key: String,
    pub category_id: String,
    #[serde(default)]
    pub project_name: Option<String>,
}

/// Chấp nhận gợi ý: tạo quy tắc thật (một quy tắc nhiều giá trị cho mỗi cặp loại + nhóm) rồi đánh dấu đã nhận.
pub fn accept(sh: &Shared, items: Vec<AcceptItem>) -> Result<String, String> {
    if items.is_empty() {
        return Err("Chưa chọn gợi ý nào".into());
    }
    let conn = lock_db(sh);
    let now = db::now_ms();
    let mut groups: HashMap<(String, String, Option<String>), Vec<String>> = HashMap::new();
    for it in &items {
        let (kind, name) = it.key.split_once(':').ok_or("Khóa gợi ý không hợp lệ")?;
        if kind != "domain" && kind != "app" {
            return Err("Loại gợi ý không hợp lệ".into());
        }
        let ok: Option<i64> = conn
            .query_row("SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0", [&it.category_id], |x| x.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if ok.is_none() {
            return Err("Nhóm công việc không tồn tại".into());
        }
        if let Some(project)=it.project_name.as_deref(){
            if !crate::planner::list_sections_conn(&conn)?.iter().any(|p|p==project){return Err("Project không tồn tại".into());}
        }
        groups.entry((kind.to_string(), it.category_id.clone(), it.project_name.clone())).or_default().push(name.to_string());
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let mut rules = 0;
    for ((kind, cat, project), names) in &groups {
        tx.execute(
            "INSERT INTO classification_rules(id,device_id,name,priority,match_field,match_type,pattern,category_id,project_name,source,enabled,created_at,updated_at)
             VALUES(?1,?2,?3,50,?4,'equals',?5,?6,?7,'ai',1,?8,?8)",
            params![uuid::Uuid::new_v4().to_string(), sh.device_id, format!("{kind}: {} giá trị (AI)", names.len()), kind, names.join("\n"), cat, project, now],
        )
        .map_err(|e| e.to_string())?;
        rules += 1;
    }
    for it in &items {
        tx.execute("UPDATE ai_suggestions SET status='accepted', category_id=?1, updated_at=?2 WHERE key=?3", params![it.category_id, now, it.key])
            .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(format!("Đã chấp nhận {} gợi ý, tạo {rules} quy tắc", items.len()))
}

pub fn reject(sh: &Shared, keys: Vec<String>) -> Result<String, String> {
    let conn = lock_db(sh);
    let now = db::now_ms();
    let mut n = 0;
    for k in &keys {
        n += conn
            .execute("UPDATE ai_suggestions SET status='rejected', updated_at=?1 WHERE key=?2", params![now, k])
            .map_err(|e| e.to_string())?;
    }
    Ok(format!("Đã bỏ qua {n} gợi ý"))
}

/// Gợi ý đang chờ duyệt, dùng cho tab "Chưa phân loại".
pub fn pending(conn: &Connection) -> HashMap<String, (String, f64)> {
    let mut out = HashMap::new();
    if let Ok(mut st) = conn.prepare("SELECT key, category_id, COALESCE(confidence,0) FROM ai_suggestions WHERE status='pending' AND category_id IS NOT NULL") {
        if let Ok(rows) = st.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, f64>(2)?))) {
            for (k, c, f) in rows.flatten() {
                out.insert(k, (c, f));
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_titles() {
        assert_eq!(sanitize_title("(3) Mint now https://x.com/a?token=abc123 for 0xAbCdEf1234567890"), "Mint now <url> for <addr>");
        assert_eq!(sanitize_title("Claim abcdefghijklmnopqrstuvwxyz0123 reward 1234567"), "Claim <id> reward <n>");
        assert_eq!(sanitize_title("me@mail.com   hello"), "<email> hello");
        assert_eq!(sanitize_title(&"a b ".repeat(100)).chars().count(), 80);
    }

    #[test]
    fn parses_noisy_json_and_rejects_unknown_ids() {
        let valid: HashSet<String> = ["cat-work".to_string()].into_iter().collect();
        let text = "Sure!\n```json\n{\"results\":[{\"key\":\"domain:a.com\",\"category_id\":\"cat-work\",\"confidence\":0.9},{\"key\":\"app:B\",\"category_id\":\"made-up\",\"confidence\":2},{\"key\":\"app:C\",\"category_id\":null}]}\n```";
        let r = parse_results(text, &valid).unwrap();
        assert_eq!(r.len(), 3);
        assert_eq!(r[0].1.as_deref(), Some("cat-work"));
        assert_eq!(r[1].1, None);
        assert_eq!(r[1].2, 1.0);
        assert_eq!(r[2].2, 0.5);
        assert!(parse_results("no json", &valid).is_err());
    }
}
