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
    /// Ứng dụng không ghi nhận (so khớp tên tiến trình, không phân biệt hoa thường).
    pub ignore_apps: Vec<String>,
    /// Hai đoạn cùng ứng dụng + cùng nhóm cách nhau không quá số giây này thì gộp khi hiển thị.
    pub merge_gap_secs: u64,
    /// Đoạn ngắn hơn số giây này được coi là nhiễu khi chuyển cửa sổ và gộp vào đoạn trước.
    pub noise_secs: u64,
    /// "path" = tên miền + đường dẫn (bỏ query/fragment); "domain" = chỉ tên miền.
    pub url_mode: String,
    /// Tên tiến trình trình duyệt Chromium đã biết. Trình duyệt khác (ví dụ GPM) được tự nhận diện.
    pub browser_apps: Vec<String>,
    /// Chu kỳ đọc lại URL của tab đang mở (bắt trường hợp đổi URL mà tiêu đề không đổi).
    pub url_refresh_secs: u64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            idle_timeout_secs: 120,
            heartbeat_secs: 5,
            ignore_apps: vec!["personalos".to_string()],
            merge_gap_secs: 15,
            noise_secs: 3,
            url_mode: "path".to_string(),
            browser_apps: ["chrome", "msedge", "brave", "opera", "vivaldi", "chromium"]
                .iter()
                .map(|s| s.to_string())
                .collect(),
            url_refresh_secs: 5,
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
