//! SQLite cục bộ. Schema đã chuẩn bị cho đồng bộ V2:
//! mọi bản ghi có id UUID (TEXT), device_id, created_at/updated_at (unix ms).
use rusqlite::{params, Connection, Result};
use std::{path::Path, time::Duration};

const SCHEMA_V1: &str = r#"
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE work_categories (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  name TEXT NOT NULL, color TEXT,
  kind TEXT NOT NULL DEFAULT 'neutral',      -- valuable | neutral | distracting
  sort_order INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE activity_groups (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES work_categories(id),
  name TEXT NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE tracking_sessions (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  started_at INTEGER NOT NULL, ended_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE activity_logs (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  session_id TEXT REFERENCES tracking_sessions(id),
  app_name TEXT NOT NULL, process_name TEXT NOT NULL, exe_path TEXT NOT NULL,
  window_title TEXT NOT NULL, url TEXT,
  start_ms INTEGER NOT NULL, end_ms INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX idx_activity_logs_start ON activity_logs(start_ms);

CREATE TABLE activity_classifications (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  activity_id TEXT NOT NULL UNIQUE REFERENCES activity_logs(id),
  category_id TEXT REFERENCES work_categories(id),
  group_id TEXT REFERENCES activity_groups(id),
  source TEXT NOT NULL,                      -- rule | ai | user
  rule_id TEXT, confidence REAL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE classification_rules (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  name TEXT NOT NULL, priority INTEGER NOT NULL DEFAULT 100,
  match_field TEXT NOT NULL,                 -- app | title | domain
  match_type TEXT NOT NULL,                  -- contains | equals | regex
  pattern TEXT NOT NULL,
  category_id TEXT REFERENCES work_categories(id),
  group_id TEXT REFERENCES activity_groups(id),
  source TEXT NOT NULL DEFAULT 'user',       -- user | feedback
  enabled INTEGER NOT NULL DEFAULT 1, deleted INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);

CREATE TABLE classification_feedback (
  id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
  activity_id TEXT NOT NULL REFERENCES activity_logs(id),
  old_category_id TEXT, new_category_id TEXT, rule_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
"#;

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

pub fn open(path: &Path) -> Result<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    // WAL: an toàn hơn khi tắt máy đột ngột, đọc/ghi không chặn nhau.
    conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;")?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> Result<()> {
    let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    if version < 1 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(SCHEMA_V1)?;
        tx.execute_batch("PRAGMA user_version = 1;")?;
        tx.commit()?;
    }
    if version < 2 {
        let tx = conn.unchecked_transaction()?;
        seed_defaults(&tx)?;
        tx.execute_batch("PRAGMA user_version = 2;")?;
        tx.commit()?;
    }
    if version < 3 {
        let tx = conn.unchecked_transaction()?;
        seed_domain_rules(&tx)?;
        tx.execute_batch("PRAGMA user_version = 3;")?;
        tx.commit()?;
    }
    if version < 4 {
        // Điều kiện thứ hai (VÀ) cho quy tắc.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "ALTER TABLE classification_rules ADD COLUMN match_field2 TEXT;
             ALTER TABLE classification_rules ADD COLUMN match_type2 TEXT;
             ALTER TABLE classification_rules ADD COLUMN pattern2 TEXT;
             PRAGMA user_version = 4;",
        )?;
        tx.commit()?;
    }
    if version < 5 {
        // Gợi ý của AI (cache): mỗi website/ứng dụng chỉ hỏi một lần.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE ai_suggestions (
               key TEXT PRIMARY KEY,               -- 'domain:northbound.cc' | 'app:GPMLogin'
               kind TEXT NOT NULL, category_id TEXT, confidence REAL, model TEXT,
               status TEXT NOT NULL,               -- pending | accepted | rejected | unsure
               sample TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             PRAGMA user_version = 5;",
        )?;
        tx.commit()?;
    }
    if version < 6 {
        // Kế hoạch (việc cần làm theo ngày) và mục tiêu thời gian theo nhóm.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE tasks (
               id TEXT PRIMARY KEY, device_id TEXT NOT NULL, title TEXT NOT NULL,
               category_id TEXT REFERENCES work_categories(id),
               est_minutes INTEGER NOT NULL DEFAULT 30,
               planned_date TEXT NOT NULL,                 -- YYYY-MM-DD theo giờ máy
               done INTEGER NOT NULL DEFAULT 0, done_at INTEGER,
               sort_order INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
               created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE INDEX idx_tasks_date ON tasks(planned_date);
             CREATE TABLE goals (
               id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
               category_id TEXT NOT NULL REFERENCES work_categories(id),
               period TEXT NOT NULL,                        -- day | week
               target_minutes INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0,
               created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE UNIQUE INDEX idx_goals_cat_period ON goals(category_id, period) WHERE deleted=0;
             PRAGMA user_version = 6;",
        )?;
        tx.commit()?;
    }
    if version < 7 {
        // iOS: thời gian dùng theo ngày + ứng dụng (nhập tay hoặc đọc từ ảnh Screen Time); mục tiêu có phạm vi windows/ios.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE ios_usage (
               id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
               day TEXT NOT NULL,                          -- YYYY-MM-DD
               app_name TEXT NOT NULL, minutes INTEGER NOT NULL,
               source TEXT NOT NULL DEFAULT 'manual',      -- manual | image
               deleted INTEGER NOT NULL DEFAULT 0,
               created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE UNIQUE INDEX idx_ios_day_app ON ios_usage(day, lower(app_name)) WHERE deleted=0;
             CREATE TABLE ios_days (
               day TEXT PRIMARY KEY, total_minutes INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             ALTER TABLE goals ADD COLUMN scope TEXT NOT NULL DEFAULT 'windows';
             DROP INDEX idx_goals_cat_period;
             CREATE UNIQUE INDEX idx_goals_cat_period ON goals(category_id, period, scope) WHERE deleted=0;",
        )?;
        seed_ios_rules(&tx)?;
        tx.execute_batch("PRAGMA user_version = 7;")?;
        tx.commit()?;
    }
    if version < 8 {
        // Kế hoạch dạng lịch: ghi chú cho việc, việc con (checklist trong thẻ). planned_date = '' nghĩa là "chưa lên lịch".
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "ALTER TABLE tasks ADD COLUMN notes TEXT;
             CREATE TABLE task_items (
               id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
               task_id TEXT NOT NULL REFERENCES tasks(id),
               title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0,
               sort_order INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
               created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE INDEX idx_task_items_task ON task_items(task_id);
             PRAGMA user_version = 8;",
        )?;
        tx.commit()?;
    }
    if version < 9 {
        // Mục tiêu tuần không còn nhập riêng: tự tính bằng mục tiêu ngày x 7.
        let tx = conn.unchecked_transaction()?;
        tx.execute("UPDATE goals SET deleted=1, updated_at=?1 WHERE period='week' AND deleted=0", params![now_ms()])?;
        tx.execute_batch("PRAGMA user_version = 9;")?;
        tx.commit()?;
    }
    if version < 10 {
        // Kế hoạch kiểu Asana (List/Board/Timeline/Calendar): trạng thái, section, ngày bắt đầu và hạn.
        // `done` vẫn được giữ đồng bộ với status = 'done' để các báo cáo cũ không bị ảnh hưởng.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "ALTER TABLE tasks ADD COLUMN status TEXT NOT NULL DEFAULT 'todo';
             ALTER TABLE tasks ADD COLUMN section TEXT NOT NULL DEFAULT '';
             ALTER TABLE tasks ADD COLUMN start_date TEXT NOT NULL DEFAULT '';
             ALTER TABLE tasks ADD COLUMN due_date TEXT NOT NULL DEFAULT '';
             UPDATE tasks SET status = 'done' WHERE done = 1;
             CREATE INDEX idx_tasks_status ON tasks(status);
             PRAGMA user_version = 10;",
        )?;
        tx.commit()?;
    }
    if version < 11 {
        // Chuẩn bị đồng bộ Kế hoạch: cấu hình dùng chung (cột Bảng...) và chỉ mục theo updated_at
        // để chỉ đẩy/kéo các bản ghi đã thay đổi. Dữ liệu theo dõi hoạt động không đồng bộ.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE synced_settings (
               key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE INDEX idx_tasks_updated ON tasks(updated_at);
             CREATE INDEX idx_task_items_updated ON task_items(updated_at);
             CREATE INDEX idx_goals_updated ON goals(updated_at);
             CREATE INDEX idx_categories_updated ON work_categories(updated_at);
             CREATE INDEX idx_synced_settings_updated ON synced_settings(updated_at);
             PRAGMA user_version = 11;",
        )?;
        tx.commit()?;
    }
    if version < 12 {
        // Phiên bản bản ghi đã biết trên máy chủ (đã đẩy hoặc đã kéo): chỉ đẩy lại khi dòng cục bộ được sửa sau đó.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE sync_meta (
               kind TEXT NOT NULL, id TEXT NOT NULL, updated_at INTEGER NOT NULL, device_id TEXT NOT NULL,
               PRIMARY KEY (kind, id)
             );
             PRAGMA user_version = 12;",
        )?;
        tx.commit()?;
    }
    if version < 13 {
        // Việc lặp lại và giờ nhắc: `recur` là luật lặp dạng JSON (NULL = không lặp), `series_id` nối các lần lặp
        // của cùng một việc, `remind_time` = "HH:MM" để iPhone nhắc vào ngày của việc.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "ALTER TABLE tasks ADD COLUMN recur TEXT;
             ALTER TABLE tasks ADD COLUMN series_id TEXT;
             ALTER TABLE tasks ADD COLUMN remind_time TEXT NOT NULL DEFAULT '';
             PRAGMA user_version = 13;",
        )?;
        tx.commit()?;
    }
    if version < 14 {
        // Routine template và nội dung/thực hiện riêng cho từng ngày.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE routine_templates (
               id TEXT PRIMARY KEY, device_id TEXT NOT NULL, title TEXT NOT NULL,
               start_time TEXT NOT NULL, duration_minutes INTEGER NOT NULL,
               weekdays TEXT NOT NULL DEFAULT '[1,2,3,4,5,6,7]',
               category_id TEXT REFERENCES work_categories(id),
               project_task_id TEXT REFERENCES tasks(id),
               active_from TEXT NOT NULL DEFAULT '', active_until TEXT NOT NULL DEFAULT '',
               enabled INTEGER NOT NULL DEFAULT 1, deleted INTEGER NOT NULL DEFAULT 0,
               sort_order INTEGER NOT NULL DEFAULT 0,
               created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE INDEX idx_routine_templates_updated ON routine_templates(updated_at);
             CREATE TABLE routine_occurrences (
               id TEXT PRIMARY KEY, device_id TEXT NOT NULL,
               routine_id TEXT NOT NULL REFERENCES routine_templates(id),
               day TEXT NOT NULL, content_title TEXT NOT NULL DEFAULT '',
               content_url TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '',
               done INTEGER NOT NULL DEFAULT 0, done_at INTEGER,
               deleted INTEGER NOT NULL DEFAULT 0,
               created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
               UNIQUE(routine_id, day)
             );
             CREATE INDEX idx_routine_occurrences_day ON routine_occurrences(day);
             CREATE INDEX idx_routine_occurrences_updated ON routine_occurrences(updated_at);
             PRAGMA user_version = 14;"
        )?;
        tx.commit()?;
    }
    if version < 15 {
        // Phân loại hoạt động Daily theo hệ 5 màu. Giá trị rỗng giữ nguyên Routine cũ chưa được phân loại.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "ALTER TABLE routine_templates ADD COLUMN color_key TEXT NOT NULL DEFAULT '';
             ALTER TABLE routine_occurrences ADD COLUMN color_override TEXT NOT NULL DEFAULT '';
             PRAGMA user_version = 15;"
        )?;
        tx.commit()?;
    }
    if version < 16 {
        // Hoạt động một lần trong Daily; tách biệt Routine và Project Task.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE daily_events (
               id TEXT PRIMARY KEY, device_id TEXT NOT NULL, day TEXT NOT NULL,
               start_time TEXT NOT NULL, end_time TEXT NOT NULL, title TEXT NOT NULL,
               details TEXT NOT NULL DEFAULT '', project_task_id TEXT REFERENCES tasks(id),
               color_key TEXT NOT NULL DEFAULT '', done INTEGER NOT NULL DEFAULT 0, done_at INTEGER,
               deleted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE INDEX idx_daily_events_day ON daily_events(day);
             CREATE INDEX idx_daily_events_updated ON daily_events(updated_at);
             PRAGMA user_version = 16;"
        )?;
        tx.commit()?;
    }
    if version < 17 {
        // Auto Scheduler metadata; additive migration keeps all existing task data intact.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "ALTER TABLE tasks ADD COLUMN scheduling_type TEXT NOT NULL DEFAULT 'flexible';
             ALTER TABLE tasks ADD COLUMN priority TEXT NOT NULL DEFAULT 'medium';
             ALTER TABLE tasks ADD COLUMN min_session_minutes INTEGER NOT NULL DEFAULT 25;
             CREATE INDEX idx_tasks_scheduler ON tasks(deleted, done, due_date, priority, scheduling_type);
             CREATE TABLE availability_templates (
               id TEXT PRIMARY KEY, device_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
               start_time TEXT NOT NULL, end_time TEXT NOT NULL,
               weekdays TEXT NOT NULL DEFAULT '[1,2,3,4,5,6,7]',
               availability_type TEXT NOT NULL, capacity_minutes INTEGER,
               allowed_task_types TEXT NOT NULL DEFAULT '[]', condition TEXT NOT NULL DEFAULT 'any',
               enabled INTEGER NOT NULL DEFAULT 1, deleted INTEGER NOT NULL DEFAULT 0,
               active_from TEXT NOT NULL DEFAULT '', active_until TEXT NOT NULL DEFAULT '',
               sort_order INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE INDEX idx_availability_templates_updated ON availability_templates(updated_at);
             CREATE TABLE availability_exceptions (
               id TEXT PRIMARY KEY, device_id TEXT NOT NULL, day TEXT NOT NULL, action TEXT NOT NULL,
               start_time TEXT NOT NULL DEFAULT '', end_time TEXT NOT NULL DEFAULT '',
               availability_type TEXT NOT NULL DEFAULT 'locked', capacity_minutes INTEGER,
               allowed_task_types TEXT NOT NULL DEFAULT '[]', condition TEXT NOT NULL DEFAULT 'any',
               note TEXT NOT NULL DEFAULT '', deleted INTEGER NOT NULL DEFAULT 0,
               created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE INDEX idx_availability_exceptions_day ON availability_exceptions(day);
             CREATE INDEX idx_availability_exceptions_updated ON availability_exceptions(updated_at);
             PRAGMA user_version = 17;"
        )?;
        tx.commit()?;
    }
    if version < 18 {
        // Execution Mode: separate automated/background work from user-scheduled tasks.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "ALTER TABLE tasks ADD COLUMN execution_mode TEXT NOT NULL DEFAULT 'scheduled';
             CREATE INDEX idx_tasks_execution_mode ON tasks(execution_mode, deleted, status);
             PRAGMA user_version = 18;"
        )?;
        tx.commit()?;
    }
    if version < 19 {
        // Generated/manual schedule sessions are separate from Project Tasks and Daily Events.
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE schedule_sessions (
                id TEXT PRIMARY KEY, task_id TEXT REFERENCES tasks(id),
                day TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT NOT NULL,
                duration_minutes INTEGER NOT NULL, source TEXT NOT NULL DEFAULT 'scheduler',
                locked INTEGER NOT NULL DEFAULT 0, deleted INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
             );
             CREATE INDEX idx_schedule_sessions_day ON schedule_sessions(day, deleted, start_time);
             CREATE INDEX idx_schedule_sessions_task ON schedule_sessions(task_id, deleted);
             CREATE TABLE schedule_session_tasks (
                session_id TEXT NOT NULL REFERENCES schedule_sessions(id),
                task_id TEXT NOT NULL REFERENCES tasks(id), minutes INTEGER NOT NULL,
                PRIMARY KEY(session_id, task_id)
             );
             CREATE TABLE schedule_runs (
                id TEXT PRIMARY KEY, day TEXT NOT NULL, context TEXT,
                algorithm_version INTEGER NOT NULL DEFAULT 1, applied_at INTEGER NOT NULL,
                deleted INTEGER NOT NULL DEFAULT 0
             );
             ALTER TABLE schedule_sessions ADD COLUMN run_id TEXT REFERENCES schedule_runs(id);
             PRAGMA user_version = 19;"
        )?;
        tx.commit()?;
    }
    if version < 20 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS schedule_session_tasks (
                session_id TEXT NOT NULL REFERENCES schedule_sessions(id),
                task_id TEXT NOT NULL REFERENCES tasks(id), minutes INTEGER NOT NULL,
                PRIMARY KEY(session_id, task_id)
             );
             PRAGMA user_version = 20;"
        )?;
        tx.commit()?;
    }
    if version < 21 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch("ALTER TABLE tasks ADD COLUMN max_session_minutes INTEGER NOT NULL DEFAULT 180;
            ALTER TABLE tasks ADD COLUMN max_sessions_per_day INTEGER NOT NULL DEFAULT 0;
            ALTER TABLE schedule_sessions ADD COLUMN done INTEGER NOT NULL DEFAULT 0;
            PRAGMA user_version = 21;")?;
        tx.commit()?;
    }
    if version < 22 {
        let tx=conn.unchecked_transaction()?;
        let raw:Option<String>=tx.query_row("SELECT value FROM synced_settings WHERE key='project_topics.v1'",[],|r|r.get(0)).ok();
        let links:std::collections::HashMap<String,String>=raw.and_then(|s|serde_json::from_str(&s).ok()).unwrap_or_default();
        for (project,topic) in links {
            tx.execute("UPDATE tasks SET category_id=?1,updated_at=?2 WHERE section=?3 AND deleted=0
                AND EXISTS(SELECT 1 FROM work_categories WHERE id=?1 AND deleted=0)",
                params![topic,now_ms(),project])?;
        }
        tx.execute_batch("PRAGMA user_version=22;")?;
        tx.commit()?;
    }
    if version < 23 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch("ALTER TABLE classification_rules ADD COLUMN project_name TEXT; PRAGMA user_version=23;")?;
        let raw: Option<String> = tx.query_row("SELECT value FROM synced_settings WHERE key='project_topics.v1'", [], |r| r.get(0)).ok();
        let links: std::collections::HashMap<String,String> = raw.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        let mut by_topic: std::collections::HashMap<String,Vec<String>> = std::collections::HashMap::new();
        for (project,topic) in links { by_topic.entry(topic).or_default().push(project); }
        for (topic,projects) in by_topic {
            if projects.len()==1 {
                tx.execute("UPDATE classification_rules SET project_name=?1 WHERE category_id=?2 AND project_name IS NULL",params![projects[0],topic])?;
            }
        }
        tx.commit()?;
    }
    if version < 24 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "ALTER TABLE tasks ADD COLUMN work_category TEXT NOT NULL DEFAULT 'reactive';
             UPDATE tasks SET work_category=CASE scheduling_type WHEN 'deep_work' THEN 'proactive' WHEN 'micro' THEN 'active' ELSE 'reactive' END;
             PRAGMA user_version=24;",
        )?;
        tx.commit()?;
    }
    if version < 25 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(
            "ALTER TABLE schedule_sessions ADD COLUMN outcome TEXT NOT NULL DEFAULT '';
             ALTER TABLE schedule_sessions ADD COLUMN notes TEXT NOT NULL DEFAULT '';
             ALTER TABLE schedule_sessions ADD COLUMN followup_task_id TEXT;
             PRAGMA user_version=25;",
        )?;
        tx.commit()?;
    }
    if version < 26 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch("ALTER TABLE schedule_sessions ADD COLUMN reminder_time TEXT NOT NULL DEFAULT ''; PRAGMA user_version=26;")?;
        tx.commit()?;
    }
    if version < 27 {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch("ALTER TABLE schedule_sessions ADD COLUMN repeat_time INTEGER NOT NULL DEFAULT 0;
             UPDATE schedule_sessions SET repeat_time=1 WHERE task_id IN (SELECT id FROM tasks WHERE recur IS NOT NULL AND recur<>'');
             PRAGMA user_version=27;")?;
        tx.commit()?;
    }
    Ok(())
}

// (tên miền, nhóm). Khớp tên miền chính xác hoặc tên miền con. Ưu tiên 45:
// sau các quy tắc từ khóa học tập (40) để "YouTube + IELTS" vẫn là Học tập.
const SEED_DOMAIN_RULES: [(&str, &str); 36] = [
    ("opensea.io", "cat-work"),
    ("magiceden.io", "cat-work"),
    ("blur.io", "cat-work"),
    ("tensor.trade", "cat-work"),
    ("etherscan.io", "cat-work"),
    ("dexscreener.com", "cat-work"),
    ("coingecko.com", "cat-work"),
    ("coinmarketcap.com", "cat-work"),
    ("tradingview.com", "cat-work"),
    ("github.com", "cat-work"),
    ("stackoverflow.com", "cat-work"),
    ("claude.ai", "cat-work"),
    ("chatgpt.com", "cat-work"),
    ("docs.google.com", "cat-work"),
    ("drive.google.com", "cat-work"),
    ("notion.so", "cat-work"),
    ("figma.com", "cat-work"),
    ("x.com", "cat-comm"),
    ("twitter.com", "cat-comm"),
    ("discord.com", "cat-comm"),
    ("web.telegram.org", "cat-comm"),
    ("t.me", "cat-comm"),
    ("mail.google.com", "cat-comm"),
    ("zalo.me", "cat-comm"),
    ("slack.com", "cat-comm"),
    ("coursera.org", "cat-learning"),
    ("udemy.com", "cat-learning"),
    ("duolingo.com", "cat-learning"),
    ("youtube.com", "cat-ent"),
    ("netflix.com", "cat-ent"),
    ("facebook.com", "cat-ent"),
    ("tiktok.com", "cat-ent"),
    ("instagram.com", "cat-ent"),
    ("reddit.com", "cat-ent"),
    ("twitch.tv", "cat-ent"),
    ("spotify.com", "cat-ent"),
];

fn seed_domain_rules(conn: &Connection) -> Result<()> {
    let now = now_ms();
    for (i, (domain, cat)) in SEED_DOMAIN_RULES.iter().enumerate() {
        conn.execute(
            "INSERT OR IGNORE INTO classification_rules(id,device_id,name,priority,match_field,match_type,pattern,category_id,source,created_at,updated_at)
             VALUES(?1,'seed',?2,45,'domain','equals',?3,?4,'user',?5,?5)",
            params![format!("rule-seed-d-{:03}", i + 1), format!("domain: {domain}"), domain, cat, now],
        )?;
    }
    Ok(())
}

// (id, tên, màu, loại, thứ tự)
const SEED_CATEGORIES: [(&str, &str, &str, &str, i64); 5] = [
    ("cat-work", "Công việc", "#4f8cff", "valuable", 1),
    ("cat-learning", "Học tập", "#5bc0f8", "valuable", 2),
    ("cat-comm", "Giao tiếp", "#4cc38a", "neutral", 3),
    ("cat-ent", "Giải trí", "#f5a04a", "distracting", 4),
    ("cat-personal", "Cá nhân", "#a67cf0", "neutral", 5),
];

// (trường, kiểu, mẫu, nhóm, độ ưu tiên - số nhỏ xét trước)
const SEED_RULES: [(&str, &str, &str, &str, i64); 40] = [
    ("title", "contains", "ielts", "cat-learning", 40),
    ("title", "contains", "english", "cat-learning", 40),
    ("title", "contains", "coursera", "cat-learning", 40),
    ("title", "contains", "udemy", "cat-learning", 40),
    ("title", "contains", "opensea", "cat-work", 50),
    ("title", "contains", "magic eden", "cat-work", 50),
    ("title", "contains", "tradingview", "cat-work", 50),
    ("title", "contains", "atlas3", "cat-work", 50),
    ("title", "contains", "luckygo", "cat-work", 50),
    ("title", "contains", "github", "cat-work", 50),
    ("title", "contains", "claude", "cat-work", 50),
    ("title", "contains", "chatgpt", "cat-work", 50),
    ("title", "contains", "stack overflow", "cat-work", 50),
    ("title", "contains", " / x", "cat-comm", 50),
    ("title", "contains", "twitter", "cat-comm", 50),
    ("title", "contains", "discord", "cat-comm", 50),
    ("title", "contains", "telegram", "cat-comm", 50),
    ("title", "contains", "youtube", "cat-ent", 60),
    ("title", "contains", "netflix", "cat-ent", 60),
    ("title", "contains", "facebook", "cat-ent", 60),
    ("title", "contains", "tiktok", "cat-ent", 60),
    ("app", "equals", "code", "cat-work", 100),
    ("app", "equals", "devenv", "cat-work", 100),
    ("app", "equals", "windowsterminal", "cat-work", 100),
    ("app", "equals", "powershell", "cat-work", 100),
    ("app", "equals", "cmd", "cat-work", 100),
    ("app", "equals", "excel", "cat-work", 100),
    ("app", "equals", "winword", "cat-work", 100),
    ("app", "equals", "powerpnt", "cat-work", 100),
    ("app", "equals", "discord", "cat-comm", 100),
    ("app", "equals", "telegram", "cat-comm", 100),
    ("app", "equals", "slack", "cat-comm", 100),
    ("app", "equals", "zalo", "cat-comm", 100),
    ("app", "equals", "ms-teams", "cat-comm", 100),
    ("app", "equals", "teams", "cat-comm", 100),
    ("app", "equals", "spotify", "cat-ent", 100),
    ("app", "equals", "vlc", "cat-ent", 100),
    ("app", "equals", "steam", "cat-ent", 100),
    ("app", "equals", "notepad", "cat-personal", 100),
    ("app", "equals", "mspaint", "cat-personal", 100),
];

// Quy tắc ứng dụng iOS mặc định (tên hiển thị trên iPhone, kể cả bản tiếng Việt). Khớp "bằng", ưu tiên 100.
const SEED_IOS_RULES: &[(&str, &str)] = &[
    ("tiktok", "cat-ent"), ("facebook", "cat-ent"), ("instagram", "cat-ent"), ("youtube", "cat-ent"),
    ("netflix", "cat-ent"), ("twitch", "cat-ent"), ("reddit", "cat-ent"), ("threads", "cat-ent"), ("snapchat", "cat-ent"),
    ("x", "cat-comm"), ("twitter", "cat-comm"), ("messenger", "cat-comm"), ("whatsapp", "cat-comm"), ("tin nhắn", "cat-comm"),
    ("messages", "cat-comm"), ("gmail", "cat-comm"), ("mail", "cat-comm"), ("thư", "cat-comm"), ("zoom", "cat-comm"), ("meet", "cat-comm"),
    ("notion", "cat-work"), ("onenote", "cat-work"), ("word", "cat-work"), ("powerpoint", "cat-work"), ("chatgpt", "cat-work"),
    ("claude", "cat-work"), ("gemini", "cat-work"), ("github", "cat-work"), ("trello", "cat-work"), ("asana", "cat-work"),
    ("duolingo", "cat-learning"), ("coursera", "cat-learning"), ("udemy", "cat-learning"), ("anki", "cat-learning"), ("elsa speak", "cat-learning"),
    ("cài đặt", "cat-personal"), ("settings", "cat-personal"), ("điện thoại", "cat-personal"), ("phone", "cat-personal"),
    ("ảnh", "cat-personal"), ("photos", "cat-personal"), ("camera", "cat-personal"), ("bản đồ", "cat-personal"), ("maps", "cat-personal"),
    ("đồng hồ", "cat-personal"), ("clock", "cat-personal"), ("ví", "cat-personal"), ("wallet", "cat-personal"), ("app store", "cat-personal"),
    ("ghi chú", "cat-personal"), ("notes", "cat-personal"), ("lịch", "cat-personal"), ("calendar", "cat-personal"),
];

fn seed_ios_rules(conn: &Connection) -> Result<()> {
    let now = now_ms();
    for (i, (app, cat)) in SEED_IOS_RULES.iter().enumerate() {
        conn.execute(
            "INSERT OR IGNORE INTO classification_rules(id,device_id,name,priority,match_field,match_type,pattern,category_id,source,created_at,updated_at)
             VALUES(?1,'seed',?2,100,'app','equals',?3,?4,'user',?5,?5)",
            params![format!("rule-seed-i-{:03}", i + 1), format!("app: {app}"), app, cat, now],
        )?;
    }
    Ok(())
}

fn seed_defaults(conn: &Connection) -> Result<()> {
    let now = now_ms();
    for (id, name, color, kind, order) in SEED_CATEGORIES {
        conn.execute(
            "INSERT OR IGNORE INTO work_categories(id,device_id,name,color,kind,sort_order,created_at,updated_at)
             VALUES(?1,'seed',?2,?3,?4,?5,?6,?6)",
            params![id, name, color, kind, order, now],
        )?;
    }
    for (i, (field, kind, pattern, cat, prio)) in SEED_RULES.iter().enumerate() {
        conn.execute(
            "INSERT OR IGNORE INTO classification_rules(id,device_id,name,priority,match_field,match_type,pattern,category_id,source,created_at,updated_at)
             VALUES(?1,'seed',?2,?3,?4,?5,?6,?7,'user',?8,?8)",
            params![format!("rule-seed-{:03}", i + 1), format!("{field}: {pattern}"), prio, field, kind, pattern, cat, now],
        )?;
    }
    Ok(())
}

pub fn device_id(conn: &Connection) -> Result<String> {
    let existing: Option<String> = conn
        .query_row("SELECT value FROM app_settings WHERE key='device_id'", [], |r| r.get(0))
        .ok();
    if let Some(id) = existing {
        return Ok(id);
    }
    let id = uuid::Uuid::new_v4().to_string();
    conn.execute(
        "INSERT INTO app_settings(key,value,updated_at) VALUES('device_id',?1,?2)",
        params![id, now_ms()],
    )?;
    Ok(id)
}

/// Phiên bị đóng đột ngột (crash/tắt máy): gán ended_at = mốc dữ liệu cuối cùng.
pub fn close_orphan_sessions(conn: &Connection) -> Result<usize> {
    conn.execute(
        "UPDATE tracking_sessions
         SET ended_at = COALESCE((SELECT MAX(end_ms) FROM activity_logs WHERE session_id = tracking_sessions.id), started_at),
             updated_at = ?1
         WHERE ended_at IS NULL",
        params![now_ms()],
    )
}
