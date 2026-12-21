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

/// Thống kê kết quả đọc từ lúc khởi động (hiện trong báo cáo chẩn đoán).
pub static STAT_OK: AtomicU64 = AtomicU64::new(0);
pub static STAT_TYPING: AtomicU64 = AtomicU64::new(0);
pub static STAT_NOBOX: AtomicU64 = AtomicU64::new(0);
pub static STAT_ERR: AtomicU64 = AtomicU64::new(0);
static LAST_ERR: Mutex<String> = Mutex::new(String::new());
/// Thời gian mỗi lần đọc (ms): số lần, tổng, lâu nhất, số lần > 1 giây; số lần đọc nhanh nhờ ô địa chỉ đã nhớ;
/// số đoạn dùng URL tạm từ lần xem trước của cùng tab (đếm ở agent).
pub static STAT_READ_N: AtomicU64 = AtomicU64::new(0);
pub static STAT_READ_SUM: AtomicU64 = AtomicU64::new(0);
pub static STAT_READ_MAX: AtomicU64 = AtomicU64::new(0);
pub static STAT_SLOW: AtomicU64 = AtomicU64::new(0);
pub static STAT_CACHED: AtomicU64 = AtomicU64::new(0);
pub static STAT_PROVISIONAL: AtomicU64 = AtomicU64::new(0);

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

        let t0 = std::time::Instant::now();
        let outcome = match &reader {
            Ok(r) => r.read(req.key.0),
            Err(e) => Outcome::Error(e.clone()),
        };
        let ms = t0.elapsed().as_millis() as u64;
        STAT_READ_N.fetch_add(1, Ordering::Relaxed);
        STAT_READ_SUM.fetch_add(ms, Ordering::Relaxed);
        STAT_READ_MAX.fetch_max(ms, Ordering::Relaxed);
        if ms > 1000 {
            STAT_SLOW.fetch_add(1, Ordering::Relaxed);
        }

        match &outcome {
            Outcome::Url(_) => STAT_OK.fetch_add(1, Ordering::Relaxed),
            Outcome::Typing => STAT_TYPING.fetch_add(1, Ordering::Relaxed),
            Outcome::NoOmnibox => STAT_NOBOX.fetch_add(1, Ordering::Relaxed),
            Outcome::Error(e) => {
                *LAST_ERR.lock().unwrap_or_else(|x| x.into_inner()) = e.clone();
                STAT_ERR.fetch_add(1, Ordering::Relaxed)
            }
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
    use super::{Outcome, STAT_CACHED};
    use crate::urlutil;
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::sync::atomic::Ordering;
    use std::time::{Duration, Instant};
    use windows::core::{BSTR, VARIANT};
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationCondition, IUIAutomationElement, IUIAutomationTreeWalker, IUIAutomationValuePattern,
        TreeScope_Descendants, UIA_ClassNamePropertyId, UIA_ControlTypePropertyId, UIA_EditControlTypeId, UIA_ValuePatternId,
    };
    use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetClassNameW, GetWindowTextW, IsWindowVisible};

    /// Quét cả cây giao diện của Chrome (kể cả nội dung trang nặng như OpenSea, Discord) có thể mất hàng giây.
    /// Vì vậy nhớ ô địa chỉ đã tìm được của từng cửa sổ và chỉ đọc lại giá trị của nó (vài mili giây);
    /// cứ sau ngần này thời gian thì quét lại một lần để chắc chắn vẫn đúng ô.
    const CACHE_TTL: Duration = Duration::from_secs(60);

    pub struct Reader {
        auto: IUIAutomation,
        by_class: IUIAutomationCondition,
        by_edit: IUIAutomationCondition,
        cache: RefCell<HashMap<isize, (IUIAutomationElement, Instant)>>,
    }

    fn value_of(el: &IUIAutomationElement) -> Result<String, String> {
        unsafe {
            let pat: IUIAutomationValuePattern = el.GetCurrentPatternAs(UIA_ValuePatternId).map_err(|e| e.to_string())?;
            pat.CurrentValue().map(|b| b.to_string()).map_err(|e| e.to_string())
        }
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
                Ok(Reader { auto, by_class, by_edit, cache: RefCell::new(HashMap::new()) })
            }
        }

        /// Đọc ô địa chỉ; nếu chưa thấy (cây giao diện của Chrome đôi khi chưa dựng xong) thử lại tối đa 3 lần.
        pub fn read(&self, hwnd: isize) -> Outcome {
            for attempt in 0..3 {
                match self.read_once(hwnd) {
                    Outcome::NoOmnibox | Outcome::Error(_) if attempt < 2 => std::thread::sleep(std::time::Duration::from_millis(300)),
                    o => return o,
                }
            }
            Outcome::NoOmnibox
        }

        /// Người dùng đang gõ trong ô địa chỉ khi phần tử đang giữ focus của hệ thống CHÍNH LÀ ô địa chỉ.
        /// (Không dùng cờ HasKeyboardFocus của riêng ô địa chỉ: với giao diện Chrome mới nó gần như luôn báo đúng.)
        fn is_typing(&self, el: &IUIAutomationElement) -> bool {
            unsafe {
                match self.auto.GetFocusedElement() {
                    Ok(f) => self.auto.CompareElements(&f, el).map(|b| b.as_bool()).unwrap_or(false),
                    Err(_) => false,
                }
            }
        }

        fn omnibox_outcome(&self, el: &IUIAutomationElement) -> Outcome {
            if self.is_typing(el) {
                return Outcome::Typing;
            }
            match value_of(el) {
                Ok(v) => Outcome::Url(v),
                Err(e) => Outcome::Error(format!("không đọc được giá trị ô địa chỉ: {e}")),
            }
        }

        fn remember(&self, hwnd: isize, el: &IUIAutomationElement) {
            let mut c = self.cache.borrow_mut();
            if c.len() > 32 {
                c.clear();
            }
            c.insert(hwnd, (el.clone(), Instant::now()));
        }

        fn read_once(&self, hwnd: isize) -> Outcome {
            // Đường nhanh: dùng lại ô địa chỉ đã tìm thấy ở lần đọc trước của cùng cửa sổ.
            let cached = self.cache.borrow().get(&hwnd).filter(|(_, at)| at.elapsed() < CACHE_TTL).map(|(el, _)| el.clone());
            if let Some(el) = cached {
                match self.omnibox_outcome(&el) {
                    Outcome::Error(_) => {
                        self.cache.borrow_mut().remove(&hwnd); // phần tử không còn hợp lệ: tìm lại bên dưới
                    }
                    o => {
                        STAT_CACHED.fetch_add(1, Ordering::Relaxed);
                        return o;
                    }
                }
            }
            unsafe {
                let root = match self.auto.ElementFromHandle(HWND(hwnd as _)) {
                    Ok(r) => r,
                    Err(e) => return Outcome::Error(format!("ElementFromHandle: {e}")),
                };
                // Cách 1: theo tên lớp (không phụ thuộc ngôn ngữ).
                if let Ok(el) = root.FindFirst(TreeScope_Descendants, &self.by_class) {
                    self.remember(hwnd, &el);
                    return self.omnibox_outcome(&el);
                }
                // Cách 2: trong các ô Edit, lấy ô có giá trị giống địa chỉ web.
                if let Ok(arr) = root.FindAll(TreeScope_Descendants, &self.by_edit) {
                    for i in 0..arr.Length().unwrap_or(0) {
                        if let Ok(el) = arr.GetElement(i) {
                            if let Ok(v) = value_of(&el) {
                                if urlutil::looks_like_address(&v) {
                                    self.remember(hwnd, &el);
                                    return self.omnibox_outcome(&el);
                                }
                            }
                        }
                    }
                }
                Outcome::NoOmnibox
            }
        }

        fn dump(&self, walker: &IUIAutomationTreeWalker, el: &IUIAutomationElement, depth: usize, budget: &mut usize, out: &mut String) {
            unsafe {
                if *budget == 0 {
                    return;
                }
                *budget -= 1;
                let ct = el.CurrentControlType().map(|c| c.0).unwrap_or(0);
                let class = el.CurrentClassName().map(|b| b.to_string()).unwrap_or_default();
                let name: String = el.CurrentName().map(|b| b.to_string()).unwrap_or_default().chars().take(40).collect();
                out.push_str(&format!("{}[{ct}] class={class:?} name={name:?}\n", "  ".repeat(depth)));
                // Không đi sâu vào nội dung trang web (Document = 50030).
                if depth >= 5 || ct == 50030 {
                    return;
                }
                let mut child = walker.GetFirstChildElement(el).ok();
                while let Some(c) = child {
                    self.dump(walker, &c, depth + 1, budget, out);
                    child = walker.GetNextSiblingElement(&c).ok();
                }
            }
        }

        pub fn diagnose_window(&self, hwnd: isize, out: &mut String) {
            unsafe {
                let root = match self.auto.ElementFromHandle(HWND(hwnd as _)) {
                    Ok(r) => r,
                    Err(e) => {
                        out.push_str(&format!("  ElementFromHandle lỗi: {e}\n"));
                        return;
                    }
                };
                match root.FindFirst(TreeScope_Descendants, &self.by_class) {
                    Ok(el) => {
                        out.push_str(&format!("  Cách 1 (lớp OmniboxViewViews): THẤY, đang gõ={}, giá trị: {:?}\n", self.is_typing(&el), value_of(&el)));
                    }
                    Err(e) => out.push_str(&format!("  Cách 1 (lớp OmniboxViewViews): không thấy ({e})\n")),
                }
                match root.FindAll(TreeScope_Descendants, &self.by_edit) {
                    Ok(arr) => {
                        let n = arr.Length().unwrap_or(0);
                        out.push_str(&format!("  Cách 2 (ô Edit): {n} ô\n"));
                        for i in 0..n.min(8) {
                            if let Ok(el) = arr.GetElement(i) {
                                let class = el.CurrentClassName().map(|b| b.to_string()).unwrap_or_default();
                                let aid = el.CurrentAutomationId().map(|b| b.to_string()).unwrap_or_default();
                                let name: String = el.CurrentName().map(|b| b.to_string()).unwrap_or_default().chars().take(30).collect();
                                let flag = el.CurrentHasKeyboardFocus().map(|b| b.as_bool()).unwrap_or(false);
                                let v = value_of(&el).map(|s| s.chars().take(80).collect::<String>());
                                out.push_str(&format!(
                                    "    #{i} class={class:?} id={aid:?} name={name:?} cờFocus={flag} đangGõ(so sánh)={} giá trị={v:?}\n",
                                    self.is_typing(&el)
                                ));
                            }
                        }
                    }
                    Err(e) => out.push_str(&format!("  Cách 2 (ô Edit): lỗi {e}\n")),
                }
                if let Ok(f) = self.auto.GetFocusedElement() {
                    let class = f.CurrentClassName().map(|b| b.to_string()).unwrap_or_default();
                    let name: String = f.CurrentName().map(|b| b.to_string()).unwrap_or_default().chars().take(30).collect();
                    out.push_str(&format!("  Phần tử đang giữ focus hệ thống: class={class:?} name={name:?}\n"));
                }
                out.push_str("  Cây giao diện (tối đa 5 cấp, 120 nút, không đi vào nội dung trang):\n");
                if let Ok(walker) = self.auto.ControlViewWalker() {
                    let mut budget = 120;
                    self.dump(&walker, &root, 2, &mut budget, out);
                }
            }
        }
    }

    unsafe extern "system" fn collect(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let list = &mut *(lparam.0 as *mut Vec<isize>);
        if IsWindowVisible(hwnd).as_bool() {
            let mut c = [0u16; 128];
            let n = GetClassNameW(hwnd, &mut c);
            if String::from_utf16_lossy(&c[..n.max(0) as usize]) == "Chrome_WidgetWin_1" {
                list.push(hwnd.0 as isize);
            }
        }
        BOOL(1)
    }

    /// Liệt kê các cửa sổ Chromium đang mở và thử đọc từng cửa sổ.
    pub fn diagnose() -> String {
        let mut out = String::new();
        let reader = match Reader::new() {
            Ok(r) => r,
            Err(e) => return format!("Không khởi tạo được UI Automation: {e}\n"),
        };
        let mut list: Vec<isize> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(collect), LPARAM(&mut list as *mut Vec<isize> as isize));
        }
        let mut shown = 0;
        for h in list {
            let mut t = [0u16; 256];
            let n = unsafe { GetWindowTextW(HWND(h as _), &mut t) };
            let title = String::from_utf16_lossy(&t[..n.max(0) as usize]);
            if title.trim().is_empty() {
                continue;
            }
            shown += 1;
            if shown > 4 {
                break;
            }
            out.push_str(&format!("Cửa sổ {shown}: {:?}\n", title.chars().take(70).collect::<String>()));
            reader.diagnose_window(h, &mut out);
            out.push('\n');
        }
        if shown == 0 {
            out.push_str("Không thấy cửa sổ Chrome/Edge/Brave nào đang mở (lớp Chrome_WidgetWin_1).\n");
        }
        out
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
    pub fn diagnose() -> String {
        "Chẩn đoán đọc URL chỉ có trên Windows.\n".to_string()
    }
}

/// Báo cáo chẩn đoán: thống kê đọc từ lúc khởi động + thử đọc trực tiếp các cửa sổ trình duyệt đang mở.
pub fn diagnose_report(ok_fail: (u64, u64)) -> String {
    let last = LAST_ERR.lock().unwrap_or_else(|x| x.into_inner()).clone();
    let mut s = format!(
        "PersonalOS {}\nThống kê đọc URL từ lúc khởi động: thành công {} · đang gõ/focus ô địa chỉ {} · không thấy ô địa chỉ {} · lỗi {}\n(đếm của giao diện: {}/{})\nThời gian mỗi lần đọc: trung bình {} ms · lâu nhất {} ms · quá 1 giây {} lần · đọc nhanh nhờ ô địa chỉ đã nhớ {} lần\nĐoạn dùng URL tạm từ lần xem trước của cùng tab: {}\nLỗi gần nhất: {}\n\n",
        env!("CARGO_PKG_VERSION"),
        STAT_OK.load(Ordering::Relaxed),
        STAT_TYPING.load(Ordering::Relaxed),
        STAT_NOBOX.load(Ordering::Relaxed),
        STAT_ERR.load(Ordering::Relaxed),
        ok_fail.0,
        ok_fail.1,
        STAT_READ_SUM.load(Ordering::Relaxed) / STAT_READ_N.load(Ordering::Relaxed).max(1),
        STAT_READ_MAX.load(Ordering::Relaxed),
        STAT_SLOW.load(Ordering::Relaxed),
        STAT_CACHED.load(Ordering::Relaxed),
        STAT_PROVISIONAL.load(Ordering::Relaxed),
        if last.is_empty() { "(chưa có)".to_string() } else { last },
    );
    s.push_str(&imp::diagnose());
    s
}
