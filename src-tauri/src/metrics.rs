//! Chỉ số hiệu quả tính từ các lần ghi nhận (khối) đã phân loại.
//!
//! - Focus Time: tổng thời gian trong các phiên "Có giá trị" liên tục đạt tối thiểu 30 phút.
//! - Deep Work: phần Focus Time nằm trong các phiên liên tục từ ngưỡng Deep Work trở lên. Một phiên gồm các lần ghi nhận
//!   "Có giá trị" nối tiếp nhau; chen ngang không có giá trị ngắn hơn `tolerance` được bỏ qua; khoảng trống
//!   (idle, rời máy) dài hơn `gap` thì kết thúc phiên.
//! - Distraction: tổng thời gian ở các nhóm loại "Xao nhãng".
//! - Context Switching: số lần đổi nhóm việc giữa hai lần ghi nhận liên tiếp (bỏ qua đoạn rất ngắn và mục
//!   chưa phân loại; khoảng trống dài hơn `switch_gap` không tính là một lần đổi).
use crate::report::Block;
use serde::Serialize;

pub struct Params {
    pub focus_min_ms: i64,
    pub deep_min_ms: i64,
    pub tolerance_ms: i64,
    pub gap_ms: i64,
    pub switch_gap_ms: i64,
    pub noise_ms: i64,
}

#[derive(Serialize, Clone, Default, Debug)]
pub struct Window {
    pub start_ms: i64,
    pub end_ms: i64,
    pub ms: i64,
}

/// Một khung giờ tập trung: đoạn liên tục ở nhóm loại "Có giá trị" đủ dài; `deep` = đủ dài để là Deep Work.
#[derive(Serialize, Clone, Default, Debug)]
pub struct FocusRun {
    pub start_ms: i64,
    pub end_ms: i64,
    pub ms: i64,
    pub deep: bool,
}

#[derive(Serialize, Clone, Default, Debug)]
pub struct Metrics {
    pub total_ms: i64,
    pub focus_ms: i64,
    pub deep_ms: i64,
    pub distraction_ms: i64,
    pub switches: i64,
    /// Chỉ có khi đã hoạt động ít nhất 10 phút (số liệu quá ít thì không có ý nghĩa).
    pub switches_per_hour: Option<f64>,
    pub deep_sessions: Vec<Window>,
    /// Mọi khung giờ tập trung trong ngày (theo thứ tự thời gian), gồm cả các phiên Deep Work.
    pub focus_runs: Vec<FocusRun>,
    /// Khung 2 giờ có nhiều thời gian "Có giá trị" nhất (nếu từ 15 phút trở lên).
    pub best_window: Option<Window>,
}

const HOUR: i64 = 3_600_000;

pub fn compute(blocks: &[Block], day_start: i64, p: &Params) -> Metrics {
    let mut m = Metrics::default();
    let mut hourly = [0i64; 24];

    for b in blocks {
        m.total_ms += b.active_ms;
        match b.kind.as_str() {
            "valuable" => {
                // Phân bổ thời gian theo từng giờ để tìm khung giờ tập trung tốt nhất.
                let span = (b.end_ms - b.start_ms).max(1);
                let ratio = (b.active_ms as f64 / span as f64).min(1.0);
                let mut t = b.start_ms;
                while t < b.end_ms {
                    let idx = (((t - day_start) / HOUR).clamp(0, 23)) as usize;
                    let next = day_start + (idx as i64 + 1) * HOUR;
                    let seg_end = b.end_ms.min(next.max(t + 1));
                    hourly[idx] += ((seg_end - t) as f64 * ratio) as i64;
                    t = seg_end;
                }
            }
            "distracting" => m.distraction_ms += b.active_ms,
            _ => {}
        }
    }

    // ---- Deep Work ----
    struct Run {
        start: i64,
        last_end: i64,
        valuable: i64,
    }
    let mut run: Option<Run> = None;
    let close = |r: Option<Run>, m: &mut Metrics| {
        if let Some(r) = r {
            let focus_min = p.focus_min_ms.max(30 * 60_000);
            let deep = r.valuable >= p.deep_min_ms.max(focus_min);
            if r.valuable >= focus_min {
                m.focus_ms += r.valuable;
                m.focus_runs.push(FocusRun { start_ms: r.start, end_ms: r.last_end, ms: r.valuable, deep });
            }
            if r.valuable >= focus_min && deep {
                m.deep_ms += r.valuable;
                m.deep_sessions.push(Window { start_ms: r.start, end_ms: r.last_end, ms: r.valuable });
            }
        }
    };
    for b in blocks {
        let valuable = b.kind == "valuable";
        match run.take() {
            Some(mut r) if b.start_ms - r.last_end <= p.gap_ms => {
                if valuable {
                    r.valuable += b.active_ms;
                    r.last_end = r.last_end.max(b.end_ms);
                    run = Some(r);
                } else if b.active_ms <= p.tolerance_ms {
                    r.last_end = r.last_end.max(b.end_ms); // chen ngang ngắn: bỏ qua
                    run = Some(r);
                } else {
                    close(Some(r), &mut m);
                }
            }
            other => {
                close(other, &mut m);
                if valuable {
                    run = Some(Run { start: b.start_ms, last_end: b.end_ms, valuable: b.active_ms });
                }
            }
        }
    }
    close(run, &mut m);

    // ---- Đổi nhóm việc ----
    let mut prev: Option<(&str, i64)> = None; // (nhóm, thời điểm kết thúc)
    for b in blocks {
        let Some(cat) = b.category_id.as_deref() else { continue };
        if b.active_ms < p.noise_ms {
            continue;
        }
        if let Some((pc, pend)) = prev {
            if b.start_ms - pend <= p.switch_gap_ms && pc != cat {
                m.switches += 1;
            }
        }
        prev = Some((cat, b.end_ms));
    }
    if m.total_ms >= 600_000 {
        m.switches_per_hour = Some(m.switches as f64 / (m.total_ms as f64 / HOUR as f64));
    }

    // ---- Khung giờ tập trung tốt nhất (2 giờ liên tiếp) ----
    let mut best: Option<(usize, i64)> = None;
    for h in 0..23 {
        let s = hourly[h] + hourly[h + 1];
        if best.map(|(_, v)| s > v).unwrap_or(s > 0) {
            best = Some((h, s));
        }
    }
    if let Some((mut h, _)) = best {
        // Khung bắt đầu từ giờ có hoạt động (tránh hiện "08:00 – 10:00" khi chỉ làm từ 09:00).
        while h < 22 && hourly[h] == 0 {
            h += 1;
        }
        let s = hourly[h] + hourly[h + 1];
        if s >= 900_000 {
            m.best_window = Some(Window { start_ms: day_start + h as i64 * HOUR, end_ms: day_start + (h as i64 + 2) * HOUR, ms: s });
        }
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    fn valuable_block(minutes: i64) -> Block {
        Block {
            start_ms: 0,
            end_ms: minutes * 60_000,
            active_ms: minutes * 60_000,
            app_name: "test".into(),
            title: "test".into(),
            url: None,
            domain: None,
            ids: vec![],
            category_id: Some("valuable".into()),
            category_name: "Có giá trị".into(),
            color: "#000000".into(),
            kind: "valuable".into(),
            project: None,
        }
    }

    #[test]
    fn focus_time_counts_only_valuable_runs_of_at_least_30_minutes() {
        let params = Params {
            focus_min_ms: 10 * 60_000,
            deep_min_ms: 25 * 60_000,
            tolerance_ms: 60_000,
            gap_ms: 120_000,
            switch_gap_ms: 600_000,
            noise_ms: 5_000,
        };

        let below = compute(&[valuable_block(29)], 0, &params);
        assert_eq!(below.focus_ms, 0);
        assert!(below.focus_runs.is_empty());
        assert_eq!(below.deep_ms, 0);

        let at_minimum = compute(&[valuable_block(30)], 0, &params);
        assert_eq!(at_minimum.focus_ms, 30 * 60_000);
        assert_eq!(at_minimum.focus_runs.len(), 1);
        assert_eq!(at_minimum.deep_ms, 30 * 60_000);
    }
}
