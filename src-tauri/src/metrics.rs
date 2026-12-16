//! Chỉ số hiệu quả tính từ các lần ghi nhận (khối) đã phân loại.
//!
//! - Focus Time: tổng thời gian ở các nhóm loại "Có giá trị".
//! - Deep Work: phần Focus Time nằm trong các phiên liên tục từ `deep_min` trở lên. Một phiên gồm các lần ghi nhận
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

/// Một khung giờ tập trung: đoạn liên tục ở chủ đề "Có giá trị"; `deep` = đủ dài để là Deep Work.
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
                m.focus_ms += b.active_ms;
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
            let deep = r.valuable >= p.deep_min_ms;
            if r.valuable >= p.focus_min_ms.min(p.deep_min_ms) {
                m.focus_runs.push(FocusRun { start_ms: r.start, end_ms: r.last_end, ms: r.valuable, deep });
            }
            if deep {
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
