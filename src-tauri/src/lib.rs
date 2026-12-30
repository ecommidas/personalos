mod agent;
mod ai;
mod browser;
mod classifier;
mod cloudsync;
mod recur;
mod ios;
mod db;
mod logger;
mod metrics;
mod planner;
mod scheduler;
mod paths;
mod platform;
mod report;
mod routines;
mod daily_events;
mod rules;
mod settings;
mod urlutil;

use agent::Shared;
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
    current_category: Option<String>,
    version: &'static str,
    current_url: Option<String>,
    url_ok: u64,
    url_fail: u64,
    started_at_ms: i64,
    device_id: String,
    data_dir: String,
}

#[tauri::command]
fn get_status(sh: State<'_, Arc<Shared>>) -> StatusDto {
    let live = sh.live.lock().unwrap_or_else(|e| e.into_inner()).clone();
    let state = match sh.state.load(Ordering::SeqCst) {
        agent::RUNNING => "running",
        agent::PAUSED => "paused",
        _ => "stopped",
    };
    let current_category = match (&live.current_app, &live.current_title) {
        (Some(a), Some(t)) if state == "running" && !live.idle => report::current_category_name(&sh, a, t, live.current_url.as_deref()),
        _ => None,
    };
    StatusDto {
        state,
        idle: live.idle,
        current_app: live.current_app,
        current_title: live.current_title,
        current_category,
        version: env!("CARGO_PKG_VERSION"),
        current_url: live.current_url,
        url_ok: sh.url_ok.load(Ordering::Relaxed),
        url_fail: sh.url_fail.load(Ordering::Relaxed),
        started_at_ms: sh.started_at_ms,
        device_id: sh.device_id.clone(),
        data_dir: sh.data_dir.clone(),
    }
}

#[tauri::command]
fn get_day(sh: State<'_, Arc<Shared>>, day_offset: i32) -> report::Day {
    report::build_day(&sh, day_offset.clamp(-3650, 0))
}

#[tauri::command]
fn list_rules(sh: State<'_, Arc<Shared>>) -> Vec<rules::RuleDto> {
    rules::list_rules(&sh)
}
#[tauri::command]
fn save_rule(sh: State<'_, Arc<Shared>>, rule: rules::RuleInput) -> Result<String, String> {
    rules::save_rule(&sh, rule)
}
#[tauri::command]
fn delete_rule(sh: State<'_, Arc<Shared>>, id: String) -> Result<(), String> {
    rules::delete_rule(&sh, &id)
}
#[tauri::command]
fn set_rule_enabled(sh: State<'_, Arc<Shared>>, id: String, enabled: bool) -> Result<(), String> {
    rules::set_rule_enabled(&sh, &id, enabled)
}
#[tauri::command]
fn bulk_update_rules(sh: State<'_, Arc<Shared>>, bulk: rules::BulkInput) -> Result<String, String> {
    rules::bulk_update_rules(&sh, bulk)
}
#[tauri::command]
fn merge_rules(sh: State<'_, Arc<Shared>>, ids: Vec<String>, category_id: Option<String>) -> Result<String, String> {
    rules::merge_rules(&sh, ids, category_id)
}
#[tauri::command]
fn test_rule(sh: State<'_, Arc<Shared>>, rule: rules::RuleInput, days: i64) -> Result<rules::TestResult, String> {
    rules::test_rule(&sh, rule, days)
}
#[tauri::command]
fn export_rules(sh: State<'_, Arc<Shared>>) -> String {
    rules::export_rules(&sh)
}
#[tauri::command]
fn import_rules(sh: State<'_, Arc<Shared>>, json: String) -> Result<String, String> {
    rules::import_rules(&sh, &json)
}
#[tauri::command]
fn list_categories(sh: State<'_, Arc<Shared>>) -> Vec<rules::CategoryDto> {
    rules::list_categories(&sh)
}
#[tauri::command]
fn save_category(sh: State<'_, Arc<Shared>>, category: rules::CategoryInput) -> Result<String, String> {
    rules::save_category(&sh, category)
}
#[tauri::command]
fn delete_category(sh: State<'_, Arc<Shared>>, id: String, reassign_to: Option<String>) -> Result<(), String> {
    rules::delete_category(&sh, &id, reassign_to)
}
#[tauri::command]
fn apply_feedback(sh: State<'_, Arc<Shared>>, feedback: rules::FeedbackInput) -> Result<String, String> {
    rules::apply_feedback(&sh, feedback)
}
#[tauri::command]
fn apply_feedback_multi(sh: State<'_, Arc<Shared>>, feedback: rules::MultiFeedback) -> Result<String, String> {
    rules::apply_feedback_multi(&sh, feedback)
}
#[tauri::command]
fn get_unclassified(sh: State<'_, Arc<Shared>>, days: i64) -> Vec<rules::Unclassified> {
    rules::get_unclassified(&sh, days)
}
#[tauri::command]
fn ai_preview(sh: State<'_, Arc<Shared>>, days: i64) -> ai::Preview {
    ai::preview(&sh, days)
}
#[tauri::command]
async fn ai_classify(sh: State<'_, Arc<Shared>>, days: i64) -> Result<ai::AiRun, String> {
    let sh = sh.inner().clone();
    tauri::async_runtime::spawn_blocking(move || ai::run(&sh, days))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn ai_read_screentime(sh: State<'_, Arc<Shared>>, images: Vec<ai::ImageIn>) -> Result<ai::ScreenRead, String> {
    let sh = sh.inner().clone();
    tauri::async_runtime::spawn_blocking(move || ai::read_screen_time(&sh, images))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
async fn diagnose_urls(sh: State<'_, Arc<Shared>>) -> Result<String, String> {
    let counts = (sh.url_ok.load(Ordering::Relaxed), sh.url_fail.load(Ordering::Relaxed));
    tauri::async_runtime::spawn_blocking(move || browser::diagnose_report(counts))
        .await
        .map_err(|e| e.to_string())
}
#[tauri::command]
async fn ai_test(sh: State<'_, Arc<Shared>>) -> Result<String, String> {
    let sh = sh.inner().clone();
    tauri::async_runtime::spawn_blocking(move || ai::test_connection(&sh))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
fn ai_accept(sh: State<'_, Arc<Shared>>, items: Vec<ai::AcceptItem>) -> Result<String, String> {
    ai::accept(&sh, items)
}
#[tauri::command]
fn ai_reject(sh: State<'_, Arc<Shared>>, keys: Vec<String>) -> Result<String, String> {
    ai::reject(&sh, keys)
}
#[tauri::command]
fn get_report(sh: State<'_, Arc<Shared>>, days: i32) -> Vec<report::ReportDay> {
    report::build_report(&sh, days)
}
#[tauri::command]
fn get_project_period_summary(sh:State<'_,Arc<Shared>>,from:String,to:String)->Result<Vec<planner::ProjectPeriodSummary>,String>{
    planner::project_period_summary(&sh,&from,&to)
}
#[tauri::command]
fn get_project_milestones(sh:State<'_,Arc<Shared>>)->Result<Vec<planner::ProjectMilestone>,String>{
    planner::list_project_milestones(&sh)
}
#[tauri::command]
fn save_project_milestone(sh:State<'_,Arc<Shared>>,input:planner::ProjectMilestoneInput)->Result<String,String>{
    planner::save_project_milestone(&sh,input)
}
#[tauri::command]
fn delete_project_milestone(sh:State<'_,Arc<Shared>>,id:String)->Result<(),String>{
    planner::delete_project_milestone(&sh,&id)
}
#[tauri::command]
fn save_task(sh: State<'_, Arc<Shared>>, task: planner::TaskInput) -> Result<String, String> {
    planner::save_task(&sh, task)
}
#[tauri::command]
fn set_task_done(sh: State<'_, Arc<Shared>>, id: String, done: bool) -> Result<(), String> {
    planner::set_task_done(&sh, &id, done)
}
#[tauri::command]
fn delete_task(sh: State<'_, Arc<Shared>>, id: String) -> Result<(), String> {
    planner::delete_task(&sh, &id)
}
#[tauri::command]
fn carry_over_tasks(sh: State<'_, Arc<Shared>>, to_offset: i32) -> Result<String, String> {
    planner::carry_over(&sh, to_offset)
}
#[tauri::command]
fn get_goals(sh: State<'_, Arc<Shared>>, scope: String) -> Vec<planner::GoalRow> {
    planner::list_goals(&sh, &scope)
}
#[tauri::command]
fn get_task_range(sh: State<'_, Arc<Shared>>, from: String, to: String, backlog: bool) -> Result<Vec<planner::TaskCard>, String> {
    planner::range_cards(&sh, &from, &to, backlog)
}
#[tauri::command]
fn get_overdue_tasks(sh: State<'_, Arc<Shared>>) -> Vec<planner::TaskCard> {
    planner::overdue_cards(&sh)
}
#[tauri::command]
fn get_task_detail(sh: State<'_, Arc<Shared>>, id: String) -> Result<planner::TaskDetail, String> {
    planner::task_detail(&sh, &id)
}
#[tauri::command]
fn move_task(sh: State<'_, Arc<Shared>>, id: String, date: Option<String>) -> Result<(), String> {
    planner::move_task(&sh, &id, date)
}
#[tauri::command]
fn move_overdue_tasks(sh: State<'_, Arc<Shared>>, to: String) -> Result<String, String> {
    planner::move_overdue(&sh, &to)
}
#[tauri::command]
fn add_task_item(sh: State<'_, Arc<Shared>>, task_id: String, title: String) -> Result<String, String> {
    planner::add_item(&sh, &task_id, &title)
}
#[tauri::command]
fn set_task_item_done(sh: State<'_, Arc<Shared>>, id: String, done: bool) -> Result<(), String> {
    planner::set_item_done(&sh, &id, done)
}
#[tauri::command]
fn delete_task_item(sh: State<'_, Arc<Shared>>, id: String) -> Result<(), String> {
    planner::delete_item(&sh, &id)
}
#[tauri::command]
fn query_tasks(sh: State<'_, Arc<Shared>>, query: planner::TaskQuery) -> Result<Vec<planner::TaskCard>, String> {
    planner::query_tasks(&sh, query)
}
#[tauri::command]
fn set_task_status(sh: State<'_, Arc<Shared>>, id: String, status: String) -> Result<(), String> {
    planner::set_task_status(&sh, &id, &status)
}
#[tauri::command]
fn set_task_dates(sh: State<'_, Arc<Shared>>, id: String, start: Option<String>, due: Option<String>) -> Result<(), String> {
    planner::set_task_dates(&sh, &id, start, due)
}
#[tauri::command]
fn set_task_section(sh: State<'_, Arc<Shared>>, id: String, section: String) -> Result<(), String> {
    planner::set_task_section(&sh, &id, &section)
}
#[tauri::command]
fn reorder_tasks(sh: State<'_, Arc<Shared>>, ids: Vec<String>, status: Option<String>, section: Option<String>) -> Result<(), String> {
    planner::reorder_tasks(&sh, ids, status, section)
}
#[tauri::command]
fn get_task_sections(sh: State<'_, Arc<Shared>>) -> Vec<String> {
    planner::list_sections(&sh)
}
#[tauri::command]
fn manage_projects(sh: State<'_, Arc<Shared>>, action:String, names:Vec<String>, new_name:Option<String>, topic:Option<String>) -> Result<(),String> {
    planner::manage_projects(&sh,&action,names,new_name,topic)
}
#[tauri::command]
fn get_project_topics(sh: State<'_, Arc<Shared>>) -> Result<std::collections::HashMap<String,String>,String> {
    planner::project_topics(&agent::lock_db(&sh))
}
#[tauri::command]
fn get_project_ranks(sh: State<'_, Arc<Shared>>) -> Result<std::collections::HashMap<String,i64>,String> { planner::get_project_ranks(&sh) }
#[tauri::command]
fn set_project_rank(sh: State<'_, Arc<Shared>>, project:String, rank:i64) -> Result<(),String> { planner::set_project_rank(&sh,&project,rank) }
#[tauri::command]
fn get_daily_events(sh: State<'_, Arc<Shared>>, day: String) -> Result<Vec<daily_events::DailyEventDto>, String> {
    daily_events::list_day(&sh, &day)
}
#[tauri::command]
fn import_daily_events(sh: State<'_, Arc<Shared>>, events: Vec<daily_events::DailyEventInput>) -> Result<usize, String> {
    daily_events::save_many(&sh, events)
}
#[tauri::command]
fn sync_availability_daily(sh: State<'_, Arc<Shared>>, day: String, events: Vec<daily_events::DailyEventInput>) -> Result<usize, String> {
    daily_events::sync_availability(&sh, &day, events)
}
#[tauri::command]
fn set_daily_event_done(sh: State<'_, Arc<Shared>>, id: String, done: bool) -> Result<(), String> {
    daily_events::set_done(&sh, &id, done)
}
#[tauri::command]
fn delete_daily_event(sh: State<'_, Arc<Shared>>, id: String) -> Result<(), String> {
    daily_events::delete(&sh, &id)
}
#[tauri::command]
fn get_routines_for_day(sh: State<'_, Arc<Shared>>, day: String) -> Result<Vec<routines::RoutineDto>, String> {
    // Generate missing Daily Occurrences from the canonical Routine Templates.
    // INSERT OR IGNORE keeps this idempotent and preserves every existing user edit.
    routines::ensure_day_occurrences(&sh, &day)?;
    routines::list_day(&sh, &day)
}
#[tauri::command]
fn save_routine(sh: State<'_, Arc<Shared>>, routine: routines::RoutineInput) -> Result<String, String> {
    routines::save_template(&sh, routine)
}
#[tauri::command]
fn save_routine_occurrence(sh: State<'_, Arc<Shared>>, occurrence: routines::OccurrenceInput) -> Result<(), String> {
    routines::save_occurrence(&sh, occurrence)
}
#[tauri::command]
fn delete_routine(sh: State<'_, Arc<Shared>>, id: String) -> Result<(), String> {
    routines::delete_template(&sh, &id)
}
#[tauri::command]
fn preview_auto_schedule(sh: State<'_, Arc<Shared>>, input: scheduler::PreviewInput) -> Result<scheduler::PreviewResult, String> {
    scheduler::preview(&sh, input)
}
#[tauri::command]
fn apply_auto_schedule(sh: State<'_, Arc<Shared>>, input: scheduler::ApplyInput) -> Result<scheduler::AppliedResult, String> {
    scheduler::apply(&sh, input)
}
#[tauri::command]
fn preview_schedule_horizon(sh: State<'_, Arc<Shared>>, input: scheduler::HorizonInput) -> Result<scheduler::HorizonResult, String> {
    scheduler::preview_horizon(&sh, input)
}
#[tauri::command]
fn apply_schedule_horizon(sh: State<'_, Arc<Shared>>, input: scheduler::HorizonInput) -> Result<scheduler::AppliedResult, String> {
    scheduler::apply_horizon(&sh, input)
}
#[tauri::command]
fn set_schedule_session_locked(sh: State<'_, Arc<Shared>>, id: String, locked: bool) -> Result<(), String> {
    scheduler::set_session_locked(&sh, &id, locked)
}
#[tauri::command]
fn set_schedule_session_done(sh: State<'_, Arc<Shared>>, id:String, done:bool) -> Result<(),String> {
    scheduler::set_session_done(&sh,&id,done)
}
#[tauri::command]
fn set_schedule_session_reminder(sh: State<'_, Arc<Shared>>, id:String, time:String) -> Result<(),String> {
    scheduler::set_session_reminder(&sh,&id,&time)
}
#[tauri::command]
fn create_manual_schedule_session(sh: State<'_, Arc<Shared>>, task_id:String, day:String, start_time:String, end_time:String, repeat:String) -> Result<Vec<String>,String> {
    scheduler::create_manual_session(&sh,&task_id,&day,&start_time,&end_time,&repeat)
}
#[tauri::command]
fn update_schedule_session_notes(sh: State<'_, Arc<Shared>>, id:String, outcome:String, notes:String, followup_task_id:Option<String>) -> Result<(),String> {
    scheduler::update_session_notes(&sh,&id,&outcome,&notes,followup_task_id.as_deref())
}
#[tauri::command]
fn get_schedule_sessions(sh: State<'_, Arc<Shared>>, day: String) -> Result<Vec<scheduler::StoredSession>, String> {
    scheduler::list_sessions(&sh, &day)
}
#[tauri::command]
fn update_schedule_session_time(sh: State<'_, Arc<Shared>>, id: String, start_time: String, end_time: String) -> Result<(), String> {
    scheduler::update_session_time(&sh, &id, &start_time, &end_time)
}
#[tauri::command]
fn delete_schedule_session(sh: State<'_, Arc<Shared>>, id: String) -> Result<(), String> {
    scheduler::delete_session(&sh, &id)
}
#[tauri::command]
fn get_color_palette(sh: State<'_, Arc<Shared>>) -> Option<String> {
    let conn = agent::lock_db(sh.inner());
    conn.query_row("SELECT value FROM synced_settings WHERE key='color_palette.v1'", [], |r| r.get(0)).ok()
}

#[tauri::command]
fn save_color_palette(sh: State<'_, Arc<Shared>>, palette_json: String) -> Result<(), String> {
    let value: serde_json::Value = serde_json::from_str(&palette_json).map_err(|e| e.to_string())?;
    if !value.get("colors").map_or(false, |v| v.is_object()) || palette_json.len() > 16000 {
        return Err("Bảng màu không hợp lệ".into());
    }
    let conn = agent::lock_db(&sh);
    conn.execute(
        "INSERT INTO synced_settings(key,value,updated_at) VALUES('color_palette.v1',?1,?2)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        rusqlite::params![palette_json, db::now_ms()],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn get_availability_config(sh: State<'_, Arc<Shared>>) -> String {
    let conn = agent::lock_db(sh.inner());
    conn.query_row("SELECT value FROM synced_settings WHERE key='availability.v1'", [], |r| r.get::<_, String>(0))
        .unwrap_or_else(|_| r#"{"templates":[],"exceptions":[]}"#.to_string())
}

#[tauri::command]
fn save_availability_config(sh: State<'_, Arc<Shared>>, config_json: String) -> Result<(), String> {
    let value: serde_json::Value = serde_json::from_str(&config_json).map_err(|e| format!("JSON lịch sinh hoạt không hợp lệ: {e}"))?;
    if !value.is_object() || !value.get("templates").map_or(false, |v| v.is_array())
        || !value.get("exceptions").map_or(false, |v| v.is_array()) {
        return Err("Cấu hình phải có templates và exceptions dạng danh sách".into());
    }
    if config_json.len() > 256_000 {
        return Err("Cấu hình lịch sinh hoạt vượt quá giới hạn 256 KB".into());
    }
    let conn = agent::lock_db(&sh);
    conn.execute(
        "INSERT INTO synced_settings(key,value,updated_at) VALUES('availability.v1',?1,?2)
         ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at",
        rusqlite::params![config_json, db::now_ms()],
    ).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn get_sync_status(sh: State<'_, Arc<Shared>>) -> cloudsync::SyncStatus {
    cloudsync::status(&sh)
}
#[tauri::command]
fn save_sync_config(sh: State<'_, Arc<Shared>>, url: String, password: Option<String>, enabled: bool) -> Result<(), String> {
    cloudsync::save_config(&sh, &url, password, enabled)
}
/// Đồng bộ ngay: chạy trên luồng riêng để không treo giao diện khi chờ mạng.
#[tauri::command]
async fn sync_now(sh: State<'_, Arc<Shared>>) -> Result<cloudsync::SyncSummary, String> {
    let sh = sh.inner().clone();
    tauri::async_runtime::spawn_blocking(move || cloudsync::sync_now(&sh)).await.map_err(|e| e.to_string())?
}
#[tauri::command]
fn get_board_columns(sh: State<'_, Arc<Shared>>) -> Vec<String> {
    planner::get_board_columns(&sh)
}
#[tauri::command]
fn set_board_columns(sh: State<'_, Arc<Shared>>, cols: Vec<String>) -> Result<(), String> {
    planner::set_board_columns(&sh, cols)
}
#[tauri::command]
fn backup_database(sh: State<'_, Arc<Shared>>) -> Result<String, String> {
    planner::backup_database(&sh)
}
#[tauri::command]
fn set_goal(sh: State<'_, Arc<Shared>>, goal: planner::GoalInput) -> Result<String, String> {
    planner::set_goal(&sh, goal)
}
#[tauri::command]
fn get_ios_day(sh: State<'_, Arc<Shared>>, day_offset: i32) -> ios::IosDay {
    ios::build_day(&sh, day_offset.clamp(-3650, 0))
}
#[tauri::command]
fn get_ios_saved(sh: State<'_, Arc<Shared>>, day: String) -> Result<ios::IosSaved, String> {
    ios::get_saved(&sh, &day)
}
#[tauri::command]
fn save_ios_day(sh: State<'_, Arc<Shared>>, input: ios::IosDayInput) -> Result<String, String> {
    ios::save_day(&sh, input)
}
#[tauri::command]
fn delete_ios_day(sh: State<'_, Arc<Shared>>, day: String) -> Result<(), String> {
    ios::delete_day(&sh, &day)
}
#[tauri::command]
fn get_ios_report(sh: State<'_, Arc<Shared>>, days: i32) -> Vec<ios::IosReportDay> {
    ios::build_report(&sh, days)
}
#[tauri::command]
fn get_settings(sh: State<'_, Arc<Shared>>) -> settings::Settings {
    settings::load(std::path::Path::new(&sh.config_dir))
}
#[tauri::command]
fn save_settings(sh: State<'_, Arc<Shared>>, settings: settings::Settings) -> Result<(), String> {
    settings::save(std::path::Path::new(&sh.config_dir), &settings)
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
        settings: settings.clone(),
        url_ok: Arc::new(std::sync::atomic::AtomicU64::new(0)),
        url_fail: Arc::new(std::sync::atomic::AtomicU64::new(0)),
        started_at_ms: db::now_ms(),
        data_dir: paths.root.display().to_string(),
        config_dir: paths.config.display().to_string(),
        handle: Mutex::new(None),
    });
    agent::spawn(shared.clone(), settings.idle_timeout_secs, settings.heartbeat_secs);
    cloudsync::spawn(shared.clone());

    // AI chạy nền (nếu bật "tự động"): mỗi ~30 phút hỏi các mục mới chưa khớp quy tắc.
    {
        let sh = shared.clone();
        std::thread::Builder::new()
            .name("ai-auto".into())
            .spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(30 * 60));
                if sh.shutdown.load(Ordering::SeqCst) {
                    return;
                }
                let cfg = settings::load(std::path::Path::new(&sh.config_dir));
                if cfg.ai_enabled && cfg.ai_auto_run {
                    match ai::run(&sh, 1) {
                        Ok(r) => logger::info(&format!("AI tự chạy: {}", r.message)),
                        Err(e) => logger::error(&format!("AI tự chạy lỗi: {e}")),
                    }
                }
            })
            .ok();
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app); // chạy lần 2 thì mở Dashboard của bản đang chạy
        }))
        .manage(shared)
        .invoke_handler(tauri::generate_handler![
            get_status, get_day, set_tracking, list_rules, save_rule, delete_rule, set_rule_enabled, bulk_update_rules, merge_rules, test_rule,
            export_rules, import_rules, list_categories, save_category, delete_category, apply_feedback, apply_feedback_multi,
            get_unclassified, get_settings, save_settings, ai_preview, ai_classify, ai_test, ai_accept, ai_reject, ai_read_screentime, diagnose_urls,
            get_report, get_project_period_summary, get_project_milestones, save_project_milestone, delete_project_milestone, get_ios_day, get_ios_saved, save_ios_day, delete_ios_day, get_ios_report, save_task, set_task_done, delete_task, carry_over_tasks, set_goal, get_goals,
            get_task_range, get_overdue_tasks, get_task_detail, move_task, move_overdue_tasks, add_task_item, set_task_item_done, delete_task_item,
            query_tasks, set_task_status, set_task_dates, set_task_section, reorder_tasks, get_task_sections, manage_projects, get_project_topics, get_project_ranks, set_project_rank,
            get_board_columns, set_board_columns, backup_database,
            get_routines_for_day, save_routine, save_routine_occurrence, delete_routine,
            get_daily_events, import_daily_events, sync_availability_daily, set_daily_event_done, delete_daily_event,
            preview_auto_schedule, apply_auto_schedule, preview_schedule_horizon, apply_schedule_horizon, get_schedule_sessions, set_schedule_session_locked, set_schedule_session_done, set_schedule_session_reminder, create_manual_schedule_session, update_schedule_session_notes, update_schedule_session_time, delete_schedule_session, get_sync_status, save_sync_config, sync_now, get_availability_config, save_availability_config, get_color_palette, save_color_palette
        ])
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
