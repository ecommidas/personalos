-- Bản ghi đồng bộ (định dạng: xem docs/SYNC.md). Máy chủ không đọc `payload`:
-- hiện là JSON, sau này có thể là dữ liệu đã mã hóa (E2EE).
CREATE TABLE IF NOT EXISTS records (
  kind        TEXT    NOT NULL,            -- task | task_item | category | goal | setting | routine_template | routine_occurrence | daily_event | schedule_session
  id          TEXT    NOT NULL,
  updated_at  INTEGER NOT NULL,            -- ms, do máy khách đặt
  deleted     INTEGER NOT NULL DEFAULT 0,
  device_id   TEXT    NOT NULL,            -- máy sửa cuối (phân thắng bại khi updated_at bằng nhau)
  payload     TEXT    NOT NULL,
  rev         INTEGER NOT NULL,            -- số thứ tự do máy chủ gán, tăng dần
  PRIMARY KEY (kind, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_records_rev ON records(rev);

-- Giới hạn đoán mật khẩu theo địa chỉ IP.
CREATE TABLE IF NOT EXISTS auth_fail (
  ip       TEXT PRIMARY KEY,
  n        INTEGER NOT NULL,
  first_ts INTEGER NOT NULL
);

-- Nhắc việc bằng thông báo đẩy (Web Push) về iPhone.
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint   TEXT PRIMARY KEY,
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  label      TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Project Task reminders only; one reminder row per Project Task.
CREATE TABLE IF NOT EXISTS reminders (
  task_id    TEXT PRIMARY KEY,
  fire_at    INTEGER NOT NULL,            -- ms UTC
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  sent       INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(sent, fire_at);
