//! Xác định thư mục dữ liệu: ưu tiên cạnh file EXE (portable),
//! dự phòng %APPDATA%\PersonalOS nếu không có quyền ghi.
use std::{fs, path::PathBuf};

#[derive(Clone)]
pub struct AppPaths {
    pub root: PathBuf,
    pub data: PathBuf,
    pub config: PathBuf,
    pub logs: PathBuf,
}

fn writable(dir: &PathBuf) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let probe = dir.join(".write_test");
    let ok = fs::write(&probe, b"x").is_ok();
    let _ = fs::remove_file(&probe);
    ok
}

pub fn resolve() -> AppPaths {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."));

    let root = if writable(&exe_dir.join("data")) {
        exe_dir
    } else {
        std::env::var_os("APPDATA")
            .map(|a| PathBuf::from(a).join("PersonalOS"))
            .unwrap_or_else(|| std::env::temp_dir().join("PersonalOS"))
    };

    let paths = AppPaths {
        data: root.join("data"),
        config: root.join("config"),
        logs: root.join("logs"),
        root,
    };
    for d in [&paths.data, &paths.config, &paths.logs] {
        let _ = fs::create_dir_all(d);
    }
    paths
}
