//! Lớp truy cập Windows: cửa sổ foreground và thời gian idle.
//! Trên hệ điều hành khác trả về giá trị rỗng để vẫn biên dịch được khi phát triển.

#[derive(Clone, PartialEq, Eq)]
pub struct Foreground {
    pub exe_path: String,
    pub app_name: String,
    pub title: String,
    pub hwnd: isize,
    /// Cửa sổ thuộc họ Chromium (lớp Chrome_WidgetWin_1): Chrome, Edge, Brave, GPM, và cả ứng dụng Electron.
    pub chromium: bool,
}

fn app_name_from(exe_path: &str) -> String {
    std::path::Path::new(exe_path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string())
}

#[cfg(windows)]
pub fn foreground() -> Option<Foreground> {
    use windows::core::PWSTR;
    use windows::Win32::Foundation::{CloseHandle, HWND};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow, GetWindowTextW, GetWindowThreadProcessId};

    unsafe {
        let hwnd = GetForegroundWindow();
        if hwnd == HWND::default() {
            return None;
        }

        let mut tbuf = [0u16; 512];
        let n = GetWindowTextW(hwnd, &mut tbuf);
        let title = String::from_utf16_lossy(&tbuf[..n.max(0) as usize]);

        let mut cbuf = [0u16; 128];
        let cn = GetClassNameW(hwnd, &mut cbuf);
        let class = String::from_utf16_lossy(&cbuf[..cn.max(0) as usize]);

        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));

        let mut exe_path = String::new();
        if pid != 0 {
            if let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                let mut pbuf = [0u16; 1024];
                let mut len = pbuf.len() as u32;
                if QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(pbuf.as_mut_ptr()), &mut len).is_ok() {
                    exe_path = String::from_utf16_lossy(&pbuf[..len as usize]);
                }
                let _ = CloseHandle(h);
            }
        }

        if exe_path.is_empty() && title.is_empty() {
            return None;
        }
        Some(Foreground {
            app_name: app_name_from(&exe_path),
            exe_path,
            title,
            hwnd: hwnd.0 as isize,
            chromium: class == "Chrome_WidgetWin_1",
        })
    }
}

#[cfg(windows)]
pub fn idle_ms() -> u64 {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        let _ = GetLastInputInfo(&mut lii);
        if lii.dwTime == 0 {
            return 0;
        }
        GetTickCount().wrapping_sub(lii.dwTime) as u64
    }
}

#[cfg(not(windows))]
pub fn foreground() -> Option<Foreground> {
    None
}

#[cfg(not(windows))]
pub fn idle_ms() -> u64 {
    0
}
