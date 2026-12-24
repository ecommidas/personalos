//! Luật lặp lại của việc: hằng ngày, hằng tuần (chọn thứ), hằng tháng.
//! Phải cho kết quả giống hệt `cloudflare/web/src/recur.ts`; hai bên cùng chạy bộ ca thử `docs/recurrence-cases.json`.
use chrono::{Datelike, Duration, NaiveDate};
use serde::Deserialize;

fn one() -> u32 {
    1
}

#[derive(Debug, Clone, Deserialize, PartialEq)]
pub struct Rule {
    /// "daily" | "weekly" | "monthly"
    pub freq: String,
    #[serde(default = "one")]
    pub interval: u32,
    /// Hằng tuần: các thứ trong tuần, 1 = Thứ Hai … 7 = Chủ nhật. Rỗng = cùng thứ với ngày gốc.
    #[serde(default)]
    pub days: Vec<u32>,
    /// Hằng tháng: ngày trong tháng (1–31); tháng ngắn hơn thì lấy ngày cuối tháng. Thiếu = ngày của ngày gốc.
    #[serde(default)]
    pub dom: Option<u32>,
}

/// Đọc và kiểm tra luật lặp từ chuỗi JSON; `None` nếu không hợp lệ.
pub fn parse(s: &str) -> Option<Rule> {
    let r: Rule = serde_json::from_str(s).ok()?;
    if !matches!(r.freq.as_str(), "daily" | "weekly" | "monthly") || r.interval < 1 || r.interval > 365 {
        return None;
    }
    if r.days.iter().any(|d| *d < 1 || *d > 7) || r.days.len() > 7 {
        return None;
    }
    if matches!(r.dom, Some(d) if d < 1 || d > 31) {
        return None;
    }
    Some(r)
}

fn days_in_month(y: i32, m: u32) -> u32 {
    let (ny, nm) = if m == 12 { (y + 1, 1) } else { (y, m + 1) };
    (NaiveDate::from_ymd_opt(ny, nm, 1).unwrap() - NaiveDate::from_ymd_opt(y, m, 1).unwrap()).num_days() as u32
}

fn monday(d: NaiveDate) -> NaiveDate {
    d - Duration::days(d.weekday().num_days_from_monday() as i64)
}

/// Lần lặp kế tiếp, sau hẳn ngày gốc.
pub fn next_after(rule: &Rule, anchor: NaiveDate) -> Option<NaiveDate> {
    let n = rule.interval as i64;
    match rule.freq.as_str() {
        "daily" => Some(anchor + Duration::days(n)),
        "weekly" => {
            let mut days: Vec<u32> = if rule.days.is_empty() { vec![anchor.weekday().number_from_monday()] } else { rule.days.clone() };
            days.sort_unstable();
            days.dedup();
            for off in 1..=(7 * n + 7) {
                let d = anchor + Duration::days(off);
                if days.contains(&d.weekday().number_from_monday()) && ((monday(d) - monday(anchor)).num_days() / 7) % n == 0 {
                    return Some(d);
                }
            }
            None
        }
        "monthly" => {
            let total = anchor.month0() as i64 + n;
            let y = anchor.year() + (total / 12) as i32;
            let m = (total % 12) as u32 + 1;
            let dom = rule.dom.unwrap_or_else(|| anchor.day());
            NaiveDate::from_ymd_opt(y, m, dom.min(days_in_month(y, m)))
        }
        _ => None,
    }
}

/// Lần lặp kế tiếp sau `anchor`; nếu đã qua `today` (hoàn thành trễ) thì nhảy tới lần đầu tiên không trước `today`,
/// để không sinh ra một loạt việc quá hạn.
pub fn next_on_or_after(rule: &Rule, anchor: NaiveDate, today: NaiveDate) -> Option<NaiveDate> {
    let mut next = next_after(rule, anchor)?;
    let mut guard = 0;
    while next < today && guard < 4000 {
        next = next_after(rule, next)?;
        guard += 1;
    }
    Some(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_cases() {
        let doc: serde_json::Value = serde_json::from_str(include_str!("../../docs/recurrence-cases.json")).unwrap();
        let cases = doc["cases"].as_array().unwrap();
        assert!(cases.len() >= 20);
        for c in cases {
            let rule = parse(&c["rule"].to_string()).expect("luật hợp lệ");
            let anchor: NaiveDate = c["anchor"].as_str().unwrap().parse().unwrap();
            let today: NaiveDate = c["today"].as_str().unwrap().parse().unwrap();
            let want: NaiveDate = c["expect"].as_str().unwrap().parse().unwrap();
            assert_eq!(next_on_or_after(&rule, anchor, today), Some(want), "luật {c}");
        }
    }

    #[test]
    fn rejects_bad_rules() {
        for bad in [r#"{"freq":"yearly"}"#, r#"{"freq":"daily","interval":0}"#, r#"{"freq":"weekly","days":[0]}"#, r#"{"freq":"weekly","days":[8]}"#, r#"{"freq":"monthly","dom":32}"#, "không phải json"] {
            assert!(parse(bad).is_none(), "{bad}");
        }
        assert!(parse(r#"{"freq":"daily"}"#).is_some());
    }
}
