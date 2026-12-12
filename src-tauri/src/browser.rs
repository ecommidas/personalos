//! Đọc URL của tab trình duyệt Chromium (Chrome, Edge, Brave, GPM...) bằng Windows UI Automation,
//! không cần extension. Việc đọc chạy ở luồng riêng để agent không bao giờ bị treo.
use crate::{logger, urlutil};
use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicU64, Ordering},
        mpsc, Arc, Mutex,
    },
    thread,
};

pub type Key = (isize, String); // (hwnd, tiêu đề cửa sổ)

#[derive(Clone)]
pub struct Entry {
    pub url: Option<String>,
    /// Thời điểm (unix ms) đọc xong; agent bỏ qua kết quả cũ hơn lần chuyển cửa sổ hiện tại.
    pub read_ms: i64,
}

pub struct Req {
    pub key: Key,
    pub app: String,
    /// Ứng dụng nằm trong danh sách trình duyệt đã biết (settings.browser_apps).
    pub known: bool,
}

pub enum Outcome {
    Url(String),
    /// Ô địa chỉ đang được gõ: bỏ qua, giữ URL cũ.
    Typing,
    /// Không có ô địa chỉ (ví dụ ứng dụng Electron dùng chung lớp cửa sổ).
    NoOmnibox,
    Error(String),
}

pub struct UrlReader {
    tx: mpsc::Sender<Req>,
    results: Arc<Mutex<HashMap<Key, Entry>>>,
}

impl UrlReader {
    pub fn start(path_mode: bool, ok: Arc<AtomicU64>, fail: Arc<AtomicU64>) -> Self {
        let (tx, rx) = mpsc::channel::<Req>();
        let results: Arc<Mutex<HashMap<Key, Entry>>> = Arc::new(Mutex::new(HashMap::new()));
        let res2 = results.clone();
        let _ = thread::Builder::new()
            .name("url-reader".into())
            .spawn(move || worker(rx, res2, path_mode, ok, fail));
        UrlReader { tx, results }
    }

    pub fn request(&self, key: Key, app: &str, known: bool) {
        let _ = self.tx.send(Req { key, app: app.to_string(), known });
    }

    pub fn get(&self, key: &Key) -> Option<Entry> {
        self.results.lock().unwrap_or_else(|e| e.into_inner()).get(key).cloned()
    }
}

fn worker(
    rx: mpsc::Receiver<Req>,
    results: Arc<Mutex<HashMap<Key, Entry>>>,
    path_mode: bool,
    ok: Arc<AtomicU64>,
    fail: Arc<AtomicU64>,
) {
    let reader = imp::Reader::new();
    if let Err(e) = &reader {
        logger::error(&format!("Không khởi tạo được UI Automation: {e}"));
    }
    let mut none_count: HashMap<String, u32> = HashMap::new();
    let mut learned: HashSet<String> = HashSet::new();
    let mut last_log = std::time::Instant::now() - std::time::Duration::from_secs(3600);

    while let Ok(mut req) = rx.recv() {
        while let Ok(newer) = rx.try_recv() {
            req = newer; // chỉ xử lý yêu cầu mới nhất
        }
        let app = req.app.to_lowercase();
        let trusted = req.known || learned.contains(&app);
        if !trusted && none_count.get(&app).copied().unwrap_or(0) >= 3 {
            continue; // ứng dụng không phải trình duyệt: không thử nữa
        }

        let outcome = match &reader {
            Ok(r) => r.read(req.key.0),
            Err(e) => Outcome::Error(e.clone()),
        };

        match outcome {
            Outcome::Url(raw) => match urlutil::normalize(&raw, path_mode) {
                Some(url) => {
                    if !trusted {
                        learned.insert(app.clone());
                        logger::info(&format!("Nhận diện thêm trình duyệt: {app}"));
                    }
                    ok.fetch_add(1, Ordering::Relaxed);
                    let mut m = results.lock().unwrap_or_else(|e| e.into_inner());
                    if m.len() > 300 {
                        m.clear();
                    }
                    m.insert(req.key.clone(), Entry { url: Some(url), read_ms: chrono::Utc::now().timestamp_millis() });
                }
                None => {} // giá trị giống từ khóa đang gõ
            },
            Outcome::Typing => {}
            Outcome::NoOmnibox | Outcome::Error(_) => {
                if trusted {
                    fail.fetch_add(1, Ordering::Relaxed);
                    if last_log.elapsed().as_secs() >= 60 {
                        last_log = std::time::Instant::now();
                        let detail = match &outcome {
                            Outcome::Error(e) => e.clone(),
                            _ => "không thấy ô địa chỉ".to_string(),
                        };
                        logger::error(&format!(
                            "Đọc URL thất bại ({app}): {detail}. Thành công/thất bại: {}/{}",
                            ok.load(Ordering::Relaxed),
                            fail.load(Ordering::Relaxed)
                        ));
                    }
                } else {
                    *none_count.entry(app).or_insert(0) += 1;
                }
            }
        }
    }
}

#[cfg(windows)]
mod imp {
    use super::Outcome;
    use windows::core::{BSTR, VARIANT};
    use windows::Win32::Foundation::HWND;
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationCondition, IUIAutomationValuePattern, TreeScope_Descendants,
        UIA_ClassNamePropertyId, UIA_ControlTypePropertyId, UIA_EditControlTypeId, UIA_ValuePatternId,
    };

    pub struct Reader {
        auto: IUIAutomation,
        by_class: IUIAutomationCondition,
        by_edit: IUIAutomationCondition,
    }

    impl Reader {
        pub fn new() -> Result<Self, String> {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let auto: IUIAutomation =
                    CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
                let by_class = auto
                    .CreatePropertyCondition(UIA_ClassNamePropertyId, &VARIANT::from(BSTR::from("OmniboxViewViews")))
                    .map_err(|e| e.to_string())?;
                let by_edit = auto
                    .CreatePropertyCondition(UIA_ControlTypePropertyId, &VARIANT::from(UIA_EditControlTypeId.0))
                    .map_err(|e| e.to_string())?;
                Ok(Reader { auto, by_class, by_edit })
            }
        }

        pub fn read(&self, hwnd: isize) -> Outcome {
            unsafe {
                let root = match self.auto.ElementFromHandle(HWND(hwnd as _)) {
                    Ok(r) => r,
                    Err(e) => return Outcome::Error(e.to_string()),
                };
                // Ưu tiên tìm theo tên lớp (không phụ thuộc ngôn ngữ), dự phòng: ô Edit đầu tiên.
                let omni = match root.FindFirst(TreeScope_Descendants, &self.by_class) {
                    Ok(e) => e,
                    Err(_) => match root.FindFirst(TreeScope_Descendants, &self.by_edit) {
                        Ok(e) => e,
                        Err(_) => return Outcome::NoOmnibox,
                    },
                };
                if omni.CurrentHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false) {
                    return Outcome::Typing;
                }
                let pat: IUIAutomationValuePattern = match omni.GetCurrentPatternAs(UIA_ValuePatternId) {
                    Ok(p) => p,
                    Err(_) => return Outcome::NoOmnibox,
                };
                match pat.CurrentValue() {
                    Ok(v) => Outcome::Url(v.to_string()),
                    Err(e) => Outcome::Error(e.to_string()),
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::Outcome;
    pub struct Reader;
    impl Reader {
        pub fn new() -> Result<Self, String> {
            Ok(Reader)
        }
        pub fn read(&self, _hwnd: isize) -> Outcome {
            Outcome::NoOmnibox
        }
    }
}
