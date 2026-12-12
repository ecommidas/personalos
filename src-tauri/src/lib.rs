mod agent;
mod db;
mod logger;
mod paths;
mod platform;
mod settings;

use agent::{lock_db, Shared};
use serde::Serialize;
use std::sync::{atomic::Ordering, Arc, Mutex};
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, State, WindowEvent,
};

#[derive(Serialize)]
struct StatusDto {
    state: &'static str,
    idle: bool,
    current_app: Option<String>,
    current_title: Option<String>,
    started_at_ms: i64,
    today_active_ms: i64,
    device_id: String,
    data_dir: String,
}

#[derive(Serialize)]
struct ActivityDto {
    id: String,
    app_name: String,
    window_title: String,
    start_ms: i64,
    end_ms: i64,
}

fn today_start_ms() -> i64 {
    use chrono::{Local, NaiveTime};
    Local::now()
        .date_naive()
        .and_time(NaiveTime::MIN)
        .and_local_timezone(Local)
        .earliest()
        .map(|d| d.timestamp_millis())
        .unwrap_or(0)
}

#[tauri::command]
fn get_status(sh: State<'_, Arc<Shared>>) -> StatusDto {
    let live = sh.live.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let state = match sh.state.load(Ordering::SeqCst) {
        agent::RUNNING => "running",
        agent::PAUSED => "paused",
        _ => "stopped",
    };
    let today_active_ms: i64 = lock_db(&sh)
        .query_row(
            "SELECT COALESCE(SUM(end_ms - start_ms),0) FROM activity_logs WHERE start_ms >= ?1",
            [today_start_ms()],
            |r| r.get(0),
        )
        .unwrap_or(0);
    StatusDto {
        state,
        idle: live.idle,
        current_app: live.current_app,
        current_title: live.current_title,
        started_at_ms: sh.started_at_ms,
        today_active_ms,
        device_id: sh.device_id.clone(),
        data_dir: sh.data_dir.clone(),
    }
}

#[tauri::command]
fn get_recent(sh: State<'_, Arc<Shared>>, limit: i64) -> Vec<ActivityDto> {
    let db = lock_db(&sh);
    let mut stmt = match db.prepare(
        "SELECT id, app_name, window_title, start_ms, end_ms FROM activity_logs ORDER BY start_ms DESC LIMIT ?1",
    ) {
        Ok(s) => s,
        Err(_) => return vec![],
    };
    let rows = stmt.query_map([limit.clamp(1, 200)], |r| {
        Ok(ActivityDto {
            id: r.get(0)?,
            app_name: r.get(1)?,
            window_title: r.get(2)?,
            start_ms: r.get(3)?,
            end_ms: r.get(4)?,
        })
    });
    match rows {
        Ok(it) => it.filter_map(|r| r.ok()).collect(),
        Err(_) => vec![],
    }
}

#[tauri::command]
fn set_tracking(sh: State<'_, Arc<Shared>>, action: String) -> Result<(), String> {
    agent::apply(&sh, &action)
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn quit(app: &AppHandle) {
    let sh = app.state::<Arc<Shared>>();
    sh.shutdown.store(true, Ordering::SeqCst);
    let handle = sh.handle.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(h) = handle {
        let _ = h.join(); // agent đóng phiên đang mở trước khi thoát
    }
    app.exit(0);
}

pub fn run() {
    let paths = paths::resolve();
    logger::init(paths.logs.join("personalos.log"));
    logger::info(&format!("Khởi động PersonalOS, thư mục dữ liệu: {}", paths.root.display()));

    let settings = settings::load(&paths.config);
    let conn = db::open(&paths.data.join("personalos.db")).expect("Không mở được cơ sở dữ liệu SQLite");
    let device_id = db::device_id(&conn).expect("Không tạo được device_id");
    if let Ok(n) = db::close_orphan_sessions(&conn) {
        if n > 0 {
            logger::info(&format!("Đã đóng {n} phiên bị gián đoạn lần chạy trước"));
        }
    }

    let shared = Arc::new(Shared {
        state: std::sync::atomic::AtomicU8::new(agent::RUNNING),
        shutdown: std::sync::atomic::AtomicBool::new(false),
        live: Mutex::new(agent::Live::default()),
        db: Mutex::new(conn),
        device_id,
        started_at_ms: db::now_ms(),
        data_dir: paths.root.display().to_string(),
        handle: Mutex::new(None),
    });
    agent::spawn(shared.clone(), settings.idle_timeout_secs, settings.heartbeat_secs);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app); // chạy lần 2 thì mở Dashboard của bản đang chạy
        }))
        .manage(shared)
        .invoke_handler(tauri::generate_handler![get_status, get_recent, set_tracking])
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide(); // đóng Dashboard chỉ ẩn, không thoát
                api.prevent_close();
            }
        })
        .setup(|app| {
            let dashboard = MenuItem::with_id(app, "dashboard", "Dashboard", true, None::<&str>)?;
            let pause = MenuItem::with_id(app, "pause", "Pause Tracking", true, None::<&str>)?;
            let resume = MenuItem::with_id(app, "resume", "Resume Tracking", true, None::<&str>)?;
            let stop = MenuItem::with_id(app, "stop", "Stop Tracking", true, None::<&str>)?;
            let exit = MenuItem::with_id(app, "exit", "Exit", true, None::<&str>)?;
            let sep1 = PredefinedMenuItem::separator(app)?;
            let sep2 = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&dashboard, &sep1, &pause, &resume, &stop, &sep2, &exit])?;

            TrayIconBuilder::with_id("main")
                .icon(app.default_window_icon().expect("thiếu icon ứng dụng").clone())
                .tooltip("PersonalOS")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "dashboard" => show_main(app),
                    "pause" => {
                        let _ = agent::apply(&app.state::<Arc<Shared>>(), "pause");
                    }
                    "resume" => {
                        let _ = agent::apply(&app.state::<Arc<Shared>>(), "resume");
                    }
                    "stop" => {
                        let _ = agent::apply(&app.state::<Arc<Shared>>(), "stop");
                    }
                    "exit" => quit(app),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Lỗi khi chạy PersonalOS");
}
