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

/// Nếu exe nằm ở Desktop/Downloads/Documents thì dùng thư mục con riêng cho dữ liệu,
/// và chuyển dữ liệu M1 (nếu có) vào đó.
fn crowded_dir(dir: &PathBuf) -> bool {
    let name = dir
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())
        .unwrap_or_default();
    ["desktop", "downloads", "documents"].contains(&name.as_str())
}

fn migrate_legacy(exe_dir: &PathBuf, target: &PathBuf) {
    for (dir, marker) in [("data", "personalos.db"), ("config", "settings.json"), ("logs", "personalos.log")] {
        let src = exe_dir.join(dir);
        let dst = target.join(dir);
        if src.join(marker).exists() && !dst.exists() {
            let _ = fs::create_dir_all(target);
            let _ = fs::rename(&src, &dst);
        }
    }
}

pub fn resolve() -> AppPaths {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."));

    let preferred = if crowded_dir(&exe_dir) {
        let target = exe_dir.join("PersonalOS_Data");
        migrate_legacy(&exe_dir, &target);
        target
    } else {
        exe_dir
    };

    let root = if writable(&preferred.join("data")) {
        preferred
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
