//! Chuẩn hóa URL lấy từ ô địa chỉ: bỏ query/fragment/thông tin đăng nhập,
//! giữ tên miền + đường dẫn (hoặc chỉ tên miền).

/// Tab ẩn danh/InPrivate: không lưu URL.
pub fn is_private_title(title: &str) -> bool {
    let t = title.to_lowercase();
    t.contains("incognito") || t.contains("inprivate") || t.contains("ẩn danh") || t.contains("private browsing")
}

fn host_part(rest: &str) -> &str {
    let host = rest.split('/').next().unwrap_or("");
    host.rsplit('@').next().unwrap_or(host) // bỏ user:pass@
}

fn host_name(host: &str) -> String {
    let mut h = host.to_lowercase();
    if let Some(i) = h.rfind(':') {
        if h[i + 1..].chars().all(|c| c.is_ascii_digit()) && !h[i + 1..].is_empty() {
            h.truncate(i); // bỏ cổng
        }
    }
    h
}

fn looks_like_host(h: &str) -> bool {
    h == "localhost" || (h.contains('.') && !h.starts_with('.') && !h.ends_with('.'))
}

/// `path_mode = true`: tên miền + đường dẫn; `false`: chỉ tên miền.
/// Trả về None nếu giá trị không giống một địa chỉ (đang gõ từ khóa tìm kiếm, rỗng...).
pub fn normalize(raw: &str, path_mode: bool) -> Option<String> {
    let t = raw.trim();
    if t.is_empty() || t.chars().any(|c| c.is_whitespace()) {
        return None;
    }
    // Bỏ fragment, tách query ra riêng (mặc định bị loại vì hay chứa token).
    let t = t.split('#').next().unwrap_or(t);
    let (t, query) = match t.find('?') {
        Some(i) => (&t[..i], &t[i + 1..]),
        None => (t, ""),
    };

    let (scheme, rest) = match t.find("://") {
        Some(i) => (Some(t[..i].to_lowercase()), &t[i + 3..]),
        None => (None, t),
    };
    if let Some(s) = &scheme {
        if s != "http" && s != "https" {
            // Trang nội bộ như chrome://settings: giữ nguyên, không có tên miền.
            return Some(format!("{s}://{}", rest.trim_end_matches('/')));
        }
    }

    let host_raw = host_part(rest);
    if !looks_like_host(&host_name(host_raw)) {
        return None;
    }
    // Giữ cổng trong URL lưu (localhost:3000 khác localhost:5173), bỏ "www.".
    let host_full = host_raw.to_lowercase();
    let host = host_full.strip_prefix("www.").unwrap_or(&host_full).to_string();
    if !path_mode {
        return Some(host);
    }
    let path = rest.find('/').map(|i| &rest[i..]).unwrap_or("");
    let path = path.trim_end_matches('/');
    let mut out = format!("{host}{path}");
    // Ngoại lệ có chủ đích: mã video YouTube không nhạy cảm và là thứ phân biệt từng video.
    if host == "youtube.com" && path == "/watch" {
        if let Some(v) = query.split('&').find_map(|p| p.strip_prefix("v=")) {
            if !v.is_empty() && v.len() <= 20 && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
                out = format!("{out}?v={v}");
            }
        }
    }
    if out.len() > 300 {
        out = out.chars().take(300).collect();
    }
    Some(out)
}

/// Tên miền của URL đã chuẩn hóa (None cho trang nội bộ chrome://...).
pub fn domain_of(url: &str) -> Option<String> {
    if url.contains("://") {
        return None;
    }
    let host = host_name(host_part(url));
    let host = host.strip_prefix("www.").unwrap_or(&host).to_string();
    if looks_like_host(&host) {
        Some(host)
    } else {
        None
    }
}

/// Giá trị trong ô địa chỉ có giống một địa chỉ web không (dùng khi tìm ô địa chỉ không dựa vào tên lớp).
pub fn looks_like_address(v: &str) -> bool {
    normalize(v, true).is_some()
}

/// Một số trang đang tải hiện chính URL làm tiêu đề ("github.com/a/b - Google Chrome"): lấy URL từ đó
/// (chỉ khi có đường dẫn, để không nhầm với tiêu đề như "Node.js").
pub fn url_from_title(title: &str) -> Option<String> {
    let first = title.split(" - ").next()?.trim();
    if first.is_empty() || first.chars().any(|c| c.is_whitespace()) || !first.contains('/') {
        return None;
    }
    let url = normalize(first, true)?;
    let host = url.split('/').next()?;
    (host.contains('.') && url.contains('/')).then_some(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_query_and_scheme() {
        assert_eq!(
            normalize("https://opensea.io/collection/fidos-friends?tab=items&search[query]=rare", true).as_deref(),
            Some("opensea.io/collection/fidos-friends")
        );
        assert_eq!(normalize("opensea.io/collection/x/", true).as_deref(), Some("opensea.io/collection/x"));
        assert_eq!(normalize("https://www.youtube.com/watch?v=abc&t=10s", true).as_deref(), Some("youtube.com/watch?v=abc"));
        assert_eq!(normalize("https://www.youtube.com/results?search_query=x", true).as_deref(), Some("youtube.com/results"));
        assert_eq!(normalize("https://app.example.com/claim?token=eyJ", true).as_deref(), Some("app.example.com/claim"));
        assert_eq!(normalize("https://x.com/a/status/1#frag", false).as_deref(), Some("x.com"));
    }

    #[test]
    fn rejects_typing_and_keeps_internal() {
        assert_eq!(normalize("how to mint nft", true), None);
        assert_eq!(normalize("opensea", true), None);
        assert_eq!(normalize("", true), None);
        assert_eq!(normalize("chrome://settings/", true).as_deref(), Some("chrome://settings"));
        assert_eq!(normalize("http://localhost:3000/app?x=1", true).as_deref(), Some("localhost:3000/app"));
        assert_eq!(normalize("https://user:pw@site.io/p", true).as_deref(), Some("site.io/p"));
    }

    #[test]
    fn title_urls() {
        assert_eq!(url_from_title("github.com/ecommidas/personalos/actions/runs/1 - Google Chrome").as_deref(), Some("github.com/ecommidas/personalos/actions/runs/1"));
        assert_eq!(url_from_title("Node.js - Google Chrome"), None);
        assert_eq!(url_from_title("Mint · Pixelateids - Google Chrome"), None);
        assert_eq!(url_from_title("ecommidas/personalos - GitHub"), None);
        assert!(looks_like_address("opensea.io/collection/x"));
        assert!(!looks_like_address("tìm kiếm gì đó"));
    }

    #[test]
    fn domains() {
        assert_eq!(domain_of("opensea.io/collection/x").as_deref(), Some("opensea.io"));
        assert_eq!(domain_of("localhost:3000/app").as_deref(), Some("localhost"));
        assert_eq!(domain_of("chrome://settings"), None);
        assert!(is_private_title("New Tab - Google Chrome (Incognito)"));
        assert!(!is_private_title("Home / X - Google Chrome"));
    }
}
