import type { Day } from "./api";
import { fmtDuration, fmtTime } from "./format";

export type Insight = { tone: "good" | "warn" | "info"; text: string };

/** Nhận xét tự động tính bằng quy tắc từ số liệu trong ngày (không dùng AI). */
export function dailyInsights(day: Day, isToday: boolean): { items: Insight[]; suggestion: string | null } {
  const m = day.metrics;
  const items: Insight[] = [];
  if (day.total_ms < 5 * 60000) {
    return { items: [{ tone: "info", text: "Chưa đủ dữ liệu trong ngày này để đưa ra nhận xét." }], suggestion: null };
  }

  if (m.focus_runs.length > 0) {
    const top = [...m.focus_runs].sort((a, b) => b.ms - a.ms).slice(0, 3).sort((a, b) => a.start_ms - b.start_ms);
    const list = top.map((r) => `${fmtTime(r.start_ms)} – ${fmtTime(r.end_ms)} (${fmtDuration(r.ms)})`).join(", ");
    items.push({ tone: "good", text: `${m.focus_runs.length} khung giờ tập trung trong ngày${m.focus_runs.length > 3 ? ", dài nhất: " : ": "}${list}.` });
  } else if (m.best_window) {
    items.push({ tone: "good", text: `Khung giờ tập trung tốt nhất: ${fmtTime(m.best_window.start_ms)} – ${fmtTime(m.best_window.end_ms)} (${fmtDuration(m.best_window.ms)} có giá trị).` });
  }

  if (m.focus_runs.length === 0) {
    items.push({ tone: "info", text: "Chưa có phiên tập trung liên tục nào đạt tối thiểu 30 phút ở các nhóm có giá trị." });
  }

  if (m.deep_ms > 0) {
    const longest = Math.max(...m.deep_sessions.map((s) => s.ms));
    items.push({ tone: "good", text: `Deep Work ${fmtDuration(m.deep_ms)} trong ${m.deep_sessions.length} phiên, phiên dài nhất ${fmtDuration(longest)}.` });
  }

  const over = day.goals.filter((g) => g.period === "day" && g.limit && g.actual_ms > g.target_ms);
  for (const g of over.slice(0, 2)) {
    items.push({ tone: "warn", text: `${g.name} vượt giới hạn ${fmtDuration(g.actual_ms - g.target_ms)} (${fmtDuration(g.actual_ms)}/${fmtDuration(g.target_ms)}).` });
  }
  if (over.length === 0 && m.distraction_ms >= 15 * 60000) {
    const top = day.by_category.find((c) => c.kind === "distracting");
    items.push({ tone: "warn", text: `Thời gian xao nhãng ${fmtDuration(m.distraction_ms)}${top ? `, nhiều nhất là ${top.name}` : ""}.` });
  }

  if (m.switches_per_hour !== null) {
    const prev = day.prev_metrics.switches_per_hour;
    if (m.switches_per_hour > 6) {
      items.push({ tone: "warn", text: `Đổi nhóm việc ${m.switches} lần (${m.switches_per_hour.toFixed(1)} lần/giờ): khá nhiều, khó vào trạng thái tập trung sâu.` });
    } else if (prev !== null && prev > 0 && m.switches_per_hour > prev * 1.3) {
      items.push({ tone: "warn", text: `Đổi nhóm việc ${m.switches_per_hour.toFixed(1)} lần/giờ, nhiều hơn ngày trước (${prev.toFixed(1)}).` });
    }
  }

  const day_goals = day.goals.filter((g) => g.period === "day" && !g.limit && g.target_ms > 0);
  const short = day_goals.filter((g) => g.actual_ms < g.target_ms);
  if (day_goals.length > 0 && short.length === 0) {
    items.push({ tone: "good", text: "Bạn đã đạt mọi mục tiêu thời gian của ngày." });
  } else if (isToday) {
    for (const g of short.slice(0, 2)) items.push({ tone: "info", text: `Còn thiếu ${fmtDuration(g.target_ms - g.actual_ms)} để đạt mục tiêu ${g.name} hôm nay.` });
  }

  const open = day.tasks.filter((t) => !t.done);
  if (open.length > 0) {
    items.push({ tone: "info", text: `Còn ${open.length} việc chưa xong trong kế hoạch (ước lượng ${fmtDuration(open.reduce((s, t) => s + t.est_minutes, 0) * 60000)}).` });
  }

  const suggestion = m.best_window
    ? `Bảo vệ khung ${fmtTime(m.best_window.start_ms)} – ${fmtTime(m.best_window.end_ms)} cho việc quan trọng nhất của ngày tiếp theo.`
    : day.goals.length === 0
      ? "Đặt mục tiêu giờ cho từng nhóm (mục Mục tiêu) để có nhận xét bám sát mục tiêu."
      : null;
  return { items: items.slice(0, 6), suggestion };
}
