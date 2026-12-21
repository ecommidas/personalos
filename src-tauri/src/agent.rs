//! Agent nền: lấy mẫu cửa sổ foreground mỗi giây, tạo/đóng "phiên hoạt động"
//! trong SQLite. Thời gian idle bị loại: phiên kết thúc tại lần thao tác cuối.
use crate::{browser, db, logger, platform, settings::Settings, urlutil};
use rusqlite::{params, Connection};
use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering},
        Arc, Mutex, MutexGuard,
    },
    thread::{self, JoinHandle},
    time::Duration,
};

pub const RUNNING: u8 = 0;
pub const PAUSED: u8 = 1;
pub const STOPPED: u8 = 2;

#[derive(Clone, Default, Serialize)]
pub struct Live {
    pub idle: bool,
    pub current_app: Option<String>,
    pub current_title: Option<String>,
    pub current_url: Option<String>,
}

pub struct Shared {
    pub state: AtomicU8,
    pub shutdown: AtomicBool,
    pub live: Mutex<Live>,
    pub db: Mutex<Connection>,
    pub device_id: String,
    pub settings: Settings,
    pub url_ok: Arc<AtomicU64>,
    pub url_fail: Arc<AtomicU64>,
    pub started_at_ms: i64,
    pub data_dir: String,
    pub config_dir: String,
    pub handle: Mutex<Option<JoinHandle<()>>>,
}

pub fn lock_db(sh: &Shared) -> MutexGuard<'_, Connection> {
    sh.db.lock().unwrap_or_else(|e| e.into_inner())
}

/// Dùng chung cho menu khay và lệnh từ giao diện: "pause" | "resume" | "stop".
pub fn apply(sh: &Shared, action: &str) -> Result<(), String> {
    let cur = sh.state.load(Ordering::SeqCst);
    let next = match action {
        "pause" if cur == RUNNING => PAUSED,
        "resume" => RUNNING,
        "stop" => STOPPED,
        "pause" => return Ok(()),
        _ => return Err(format!("Hành động không hợp lệ: {action}")),
    };
    sh.state.store(next, Ordering::SeqCst);
    logger::info(&format!("Trạng thái theo dõi: {action}"));
    Ok(())
}

struct Open {
    id: String,
    key: (String, String), // (exe_path, title)
    url: Option<String>,
    start_ms: i64,
    last_flush_ms: i64,
}

pub fn spawn(sh: std::sync::Arc<Shared>, idle_timeout_secs: u64, heartbeat_secs: u64) {
    let sh2 = sh.clone();
    let handle = thread::Builder::new()
        .name("agent".into())
        .spawn(move || run(sh2, idle_timeout_secs, heartbeat_secs))
        .expect("không tạo được luồng agent");
    *sh.handle.lock().unwrap_or_else(|e| e.into_inner()) = Some(handle);
}

fn run(sh: std::sync::Arc<Shared>, idle_timeout_secs: u64, heartbeat_secs: u64) {
    let idle_limit_ms = idle_timeout_secs * 1000;
    let heartbeat_ms = (heartbeat_secs * 1000) as i64;
    let mut session: Option<String> = None;
    let mut cur: Option<Open> = None;
    let reader = browser::UrlReader::start(sh.settings.url_mode != "domain", sh.url_ok.clone(), sh.url_fail.clone());
    let refresh_ms = (sh.settings.url_refresh_secs.max(1) * 1000) as i64;
    // Lịch đọc URL cho cửa sổ trình duyệt đang ở foreground.
    let mut fg_key: Option<browser::Key> = None;
    let mut fg_since: i64 = 0;
    let mut next_read: i64 = 0;
    let mut read_step: u8 = 0;
    let mut got_fresh = false; // đã có kết quả đọc mới cho tab đang xem
    logger::info("Agent bắt đầu");

    loop {
        let now = db::now_ms();

        if sh.shutdown.load(Ordering::SeqCst) {
            finish(&sh, cur.take(), now);
            end_session(&sh, session.take(), now);
            logger::info("Agent dừng");
            return;
        }

        let state = sh.state.load(Ordering::SeqCst);
        if state != RUNNING {
            finish(&sh, cur.take(), now);
            if state == STOPPED {
                end_session(&sh, session.take(), now);
            }
            set_live(&sh, false, None, None);
            thread::sleep(Duration::from_millis(500));
            continue;
        }

        if session.is_none() {
            session = start_session(&sh, now);
        }

        let idle_ms = platform::idle_ms();
        if idle_ms >= idle_limit_ms {
            // Kết thúc phiên tại lần thao tác cuối, không tính thời gian idle.
            if let Some(c) = cur.take() {
                let end = (now - idle_ms as i64).max(c.start_ms);
                finish_at(&sh, c, end);
            }
            set_live(&sh, true, None, None);
        } else if let Some(fg) = platform::foreground() {
            let ignored = sh.settings.ignore_apps.iter().any(|a| a.eq_ignore_ascii_case(&fg.app_name));
            let blank = fg.title.trim().is_empty();
            if ignored {
                // Chính PersonalOS (hoặc app trong danh sách bỏ qua): đóng đoạn hiện tại, không ghi.
                finish(&sh, cur.take(), now);
                fg_key = None;
            } else if blank && cur.is_none() {
                // Cửa sổ không tiêu đề (thanh taskbar, popup): bỏ qua.
            } else {
                // --- URL của tab trình duyệt (đọc ở luồng riêng, kết quả về sau) ---
                // Đọc sau khi đổi tab ~0.4s (để ô địa chỉ kịp cập nhật), đọc lại sau ~1.2s,
                // rồi đọc định kỳ để bắt trường hợp đổi trang mà tiêu đề chưa đổi.
                let mut url: Option<String> = None;
                let mut provisional = false;
                if fg.chromium && !blank && !urlutil::is_private_title(&fg.title) {
                    let k: browser::Key = (fg.hwnd, fg.title.clone());
                    if fg_key.as_ref() != Some(&k) {
                        fg_key = Some(k.clone());
                        fg_since = now;
                        read_step = 0;
                        got_fresh = false;
                        next_read = now + 400;
                    }
                    if now >= next_read {
                        let known = sh.settings.browser_apps.iter().any(|b| b.eq_ignore_ascii_case(&fg.app_name));
                        reader.request(k.clone(), &fg.app_name, known);
                        read_step = read_step.saturating_add(1);
                        // Chưa có URL của tab này thì thử dồn dập hơn (mỗi 0,8 giây, tối đa 8 lần) trước khi đọc định kỳ.
                        next_read = now + if read_step == 1 { 1200 } else if !got_fresh && read_step <= 8 { 800 } else { refresh_ms };
                    }
                    if let Some(e) = reader.get(&k) {
                        if e.read_ms >= fg_since {
                            url = e.url; // kết quả mới của lần xem này
                            got_fresh = url.is_some();
                        } else if e.url.is_some() && now - e.read_ms <= 20 * 60_000 {
                            // Chưa đọc kịp (tab chuyển nhanh, đọc chậm hoặc ô địa chỉ đang được gõ): tạm dùng URL của lần
                            // xem trước của đúng cửa sổ và tiêu đề này; khi có kết quả mới sẽ được hiệu chỉnh.
                            url = e.url;
                            provisional = true;
                        }
                    }
                    // Dự phòng: trang đang tải hiện chính URL làm tiêu đề.
                    if url.is_none() {
                        url = urlutil::url_from_title(&fg.title);
                    }
                } else if !blank {
                    fg_key = None;
                }

                let key = (fg.exe_path.clone(), fg.title.clone());
                // Cửa sổ không tiêu đề xen giữa không làm đứt đoạn đang ghi.
                let mut same = blank || matches!(&cur, Some(c) if c.key == key);
                if same && !blank {
                    if let (Some(u), Some(c)) = (url.as_ref(), cur.as_mut()) {
                        match &c.url {
                            None => {
                                update_url(&sh, &c.id, u);
                                c.url = Some(u.clone());
                            }
                            Some(old) if old != u => {
                                if now - c.start_ms < 3000 {
                                    // Vừa mở đoạn: coi là hiệu chỉnh URL (lần đọc đầu có thể còn của tab trước).
                                    update_url(&sh, &c.id, u);
                                    c.url = Some(u.clone());
                                } else {
                                    same = false; // cùng tiêu đề nhưng đổi trang
                                }
                            }
                            _ => {}
                        }
                    }
                }
                if same {
                    if let Some(c) = cur.as_mut() {
                        if now - c.last_flush_ms >= heartbeat_ms {
                            update_end(&sh, &c.id, now);
                            c.last_flush_ms = now;
                        }
                    }
                } else {
                    finish(&sh, cur.take(), now);
                    if provisional && url.is_some() {
                        browser::STAT_PROVISIONAL.fetch_add(1, Ordering::Relaxed);
                    }
                    cur = open_segment(&sh, session.as_deref(), &fg, url, now);
                }
                if !blank {
                    set_live(&sh, false, Some(&fg), url_for_live(&cur));
                }
            }
        }

        thread::sleep(Duration::from_millis(500));
    }
}

fn url_for_live(cur: &Option<Open>) -> Option<String> {
    cur.as_ref().and_then(|c| c.url.clone())
}

fn set_live(sh: &Shared, idle: bool, fg: Option<&platform::Foreground>, url: Option<String>) {
    let mut l = sh.live.lock().unwrap_or_else(|e| e.into_inner());
    l.idle = idle;
    l.current_app = fg.map(|f| f.app_name.clone());
    l.current_title = fg.map(|f| f.title.clone());
    l.current_url = url;
}

fn update_url(sh: &Shared, id: &str, url: &str) {
    if let Err(e) = lock_db(sh).execute(
        "UPDATE activity_logs SET url=?1, updated_at=?2 WHERE id=?3",
        params![url, db::now_ms(), id],
    ) {
        logger::error(&format!("update_url: {e}"));
    }
}

fn start_session(sh: &Shared, now: i64) -> Option<String> {
    let id = uuid::Uuid::new_v4().to_string();
    let r = lock_db(sh).execute(
        "INSERT INTO tracking_sessions(id,device_id,started_at,created_at,updated_at) VALUES(?1,?2,?3,?3,?3)",
        params![id, sh.device_id, now],
    );
    match r {
        Ok(_) => Some(id),
        Err(e) => {
            logger::error(&format!("start_session: {e}"));
            None
        }
    }
}

fn end_session(sh: &Shared, id: Option<String>, now: i64) {
    if let Some(id) = id {
        if let Err(e) = lock_db(sh).execute(
            "UPDATE tracking_sessions SET ended_at=?1, updated_at=?1 WHERE id=?2",
            params![now, id],
        ) {
            logger::error(&format!("end_session: {e}"));
        }
    }
}

fn open_segment(sh: &Shared, session: Option<&str>, fg: &platform::Foreground, url: Option<String>, now: i64) -> Option<Open> {
    let id = uuid::Uuid::new_v4().to_string();
    let r = lock_db(sh).execute(
        "INSERT INTO activity_logs(id,device_id,session_id,app_name,process_name,exe_path,window_title,url,start_ms,end_ms,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?9,?9,?9)",
        params![id, sh.device_id, session, fg.app_name, fg.app_name, fg.exe_path, fg.title, url, now],
    );
    match r {
        Ok(_) => Some(Open {
            id,
            key: (fg.exe_path.clone(), fg.title.clone()),
            url,
            start_ms: now,
            last_flush_ms: now,
        }),
        Err(e) => {
            logger::error(&format!("open_segment: {e}"));
            None
        }
    }
}

fn update_end(sh: &Shared, id: &str, end_ms: i64) {
    if let Err(e) = lock_db(sh).execute(
        "UPDATE activity_logs SET end_ms=?1, updated_at=?1 WHERE id=?2",
        params![end_ms, id],
    ) {
        logger::error(&format!("update_end: {e}"));
    }
}

fn finish(sh: &Shared, seg: Option<Open>, end_ms: i64) {
    if let Some(s) = seg {
        finish_at(sh, s, end_ms);
    }
}

fn finish_at(sh: &Shared, seg: Open, end_ms: i64) {
    update_end(sh, &seg.id, end_ms.max(seg.start_ms));
}
