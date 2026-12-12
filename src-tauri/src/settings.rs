//! config/settings.json - tạo file mặc định nếu chưa có.
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Serialize, Deserialize, Clone)]
#[serde(default)]
pub struct Settings {
    /// Số giây không thao tác thì coi là idle (mặc định 120).
    pub idle_timeout_secs: u64,
    /// Chu kỳ ghi "nhịp tim" của phiên đang mở, giới hạn dữ liệu mất khi crash.
    pub heartbeat_secs: u64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            idle_timeout_secs: 120,
            heartbeat_secs: 5,
        }
    }
}

pub fn load(config_dir: &Path) -> Settings {
    let path = config_dir.join("settings.json");
    if let Ok(text) = fs::read_to_string(&path) {
        if let Ok(s) = serde_json::from_str::<Settings>(&text) {
            return s;
        }
    }
    let s = Settings::default();
    if let Ok(text) = serde_json::to_string_pretty(&s) {
        let _ = fs::write(&path, text);
    }
    s
}
