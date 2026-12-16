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
    /// Hai đoạn liên tiếp của cùng một URL (hoặc cùng ứng dụng + tiêu đề nếu không có URL)
    /// cách nhau không quá số giây này thì nối thành một lần ghi nhận.
    pub merge_gap_secs: u64,
    /// "path" = tên miền + đường dẫn (bỏ query/fragment); "domain" = chỉ tên miền.
    pub url_mode: String,
    /// Tên tiến trình trình duyệt Chromium đã biết. Trình duyệt khác (ví dụ GPM) được tự nhận diện.
    pub browser_apps: Vec<String>,
    /// Chu kỳ đọc lại URL của tab đang mở (bắt trường hợp đổi URL mà tiêu đề không đổi).
    pub url_refresh_secs: u64,
    /// AI phân loại (tắt mặc định). API tương thích OpenAI: Gemini, Groq, Ollama...
    pub ai_enabled: bool,
    pub ai_base_url: String,
    pub ai_api_key: String,
    pub ai_model: String,
    /// Số yêu cầu tối đa mỗi ngày (mỗi yêu cầu chứa tối đa 25 mục).
    pub ai_daily_limit: u64,
    /// Tự động hỏi AI nền mỗi ~30 phút cho các mục mới chưa khớp quy tắc.
    pub ai_auto_run: bool,
    /// Khung giờ tập trung: một đoạn liên tục ở chủ đề "Có giá trị" từ ngần này phút trở lên (nhỏ hơn Deep Work).
    pub focus_window_min_minutes: u64,
    /// Deep Work: một phiên liên tục có giá trị từ ngần này phút trở lên.
    pub deep_work_min_minutes: u64,
    /// Chen ngang không có giá trị ngắn hơn ngần này giây không làm đứt phiên Deep Work.
    pub deep_work_tolerance_secs: u64,
    /// Khoảng trống (idle, rời máy) dài hơn ngần này giây thì phiên Deep Work kết thúc.
    pub deep_work_gap_secs: u64,
    /// Đổi nhóm việc: khoảng trống dài hơn ngần này giây không tính là một lần đổi.
    pub switch_gap_secs: u64,
    /// Đổi nhóm việc: đoạn ngắn hơn ngần này giây (bấm nhầm khi chuyển cửa sổ) bị bỏ qua.
    pub switch_noise_secs: u64,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            idle_timeout_secs: 120,
            heartbeat_secs: 5,
            ignore_apps: vec!["personalos".to_string()],
            merge_gap_secs: 15,
            url_mode: "path".to_string(),
            browser_apps: ["chrome", "msedge", "brave", "opera", "vivaldi", "chromium"]
                .iter()
                .map(|s| s.to_string())
                .collect(),
            url_refresh_secs: 2,
            ai_enabled: false,
            ai_base_url: String::new(),
            ai_api_key: String::new(),
            ai_model: String::new(),
            ai_daily_limit: 20,
            ai_auto_run: false,
            focus_window_min_minutes: 10,
            deep_work_min_minutes: 25,
            deep_work_tolerance_secs: 60,
            deep_work_gap_secs: 120,
            switch_gap_secs: 600,
            switch_noise_secs: 5,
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

pub fn save(config_dir: &Path, s: &Settings) -> Result<(), String> {
    let text = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    fs::write(config_dir.join("settings.json"), text).map_err(|e| e.to_string())
}
