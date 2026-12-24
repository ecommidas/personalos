/**
 * Luật lặp lại của việc (hằng ngày / tuần / tháng). Phải cho kết quả giống hệt `src-tauri/src/recur.rs`;
 * hai bên cùng chạy bộ ca thử `docs/recurrence-cases.json`. Ngày là chuỗi "YYYY-MM-DD" (không có múi giờ).
 */
export interface Rule {
  freq: "daily" | "weekly" | "monthly";
  interval: number;
  /** Hằng tuần: 1 = Thứ Hai … 7 = Chủ nhật. Rỗng = cùng thứ với ngày gốc. */
  days?: number[];
  /** Hằng tháng: ngày trong tháng (1–31); tháng ngắn hơn thì lấy ngày cuối tháng. */
  dom?: number;
}

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const toTime = (s: string): number => { const [y, m, d] = s.split("-").map(Number); return Date.UTC(y, m - 1, d); };
const toStr = (t: number): string => { const d = new Date(t); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const isoWeekday = (t: number): number => ((new Date(t).getUTCDay() + 6) % 7) + 1;
const monday = (t: number): number => t - (isoWeekday(t) - 1) * DAY;
const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1–12

export function parseRule(s: string | null | undefined): Rule | null {
  if (!s) return null;
  let r: Partial<Rule>;
  try { r = JSON.parse(s); } catch { return null; }
  if (!r || typeof r !== "object") return null;
  if (r.freq !== "daily" && r.freq !== "weekly" && r.freq !== "monthly") return null;
  const interval = r.interval === undefined ? 1 : r.interval;
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) return null;
  const days = r.days ?? [];
  if (!Array.isArray(days) || days.length > 7 || days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return null;
  if (r.dom !== undefined && r.dom !== null && (!Number.isInteger(r.dom) || r.dom < 1 || r.dom > 31)) return null;
  return { freq: r.freq, interval, days, ...(r.dom ? { dom: r.dom } : {}) };
}

/** Lần lặp kế tiếp, sau hẳn ngày gốc. */
export function nextAfter(rule: Rule, anchor: string): string | null {
  const a = toTime(anchor);
  const n = rule.interval;
  if (rule.freq === "daily") return toStr(a + n * DAY);
  if (rule.freq === "weekly") {
    const days = [...new Set(rule.days && rule.days.length > 0 ? rule.days : [isoWeekday(a)])];
    for (let off = 1; off <= 7 * n + 7; off++) {
      const d = a + off * DAY;
      if (days.includes(isoWeekday(d)) && Math.round((monday(d) - monday(a)) / DAY / 7) % n === 0) return toStr(d);
    }
    return null;
  }
  const dt = new Date(a);
  const total = dt.getUTCMonth() + n;
  const y = dt.getUTCFullYear() + Math.floor(total / 12);
  const m = (total % 12) + 1;
  const dom = rule.dom ?? dt.getUTCDate();
  return toStr(Date.UTC(y, m - 1, Math.min(dom, daysInMonth(y, m))));
}

/** Lần lặp kế tiếp sau `anchor`; nếu đã qua `today` (hoàn thành trễ) thì nhảy tới lần đầu tiên không trước `today`. */
export function nextOnOrAfter(rule: Rule, anchor: string, today: string): string | null {
  let next = nextAfter(rule, anchor);
  for (let guard = 0; next !== null && next < today && guard < 4000; guard++) next = nextAfter(rule, next);
  return next;
}

/** Ngày dịch chuyển: cộng `days` ngày vào "YYYY-MM-DD"; chuỗi rỗng giữ nguyên. */
export function shiftDate(date: string, days: number): string {
  return date === "" ? "" : toStr(toTime(date) + days * DAY);
}
export function diffDays(a: string, b: string): number {
  return Math.round((toTime(a) - toTime(b)) / DAY);
}

const WD = ["", "T2", "T3", "T4", "T5", "T6", "T7", "CN"];
/** Mô tả ngắn cho giao diện: "Hằng ngày", "Mỗi 2 tuần (T2, T4)", "Hằng tháng". */
export function describeRule(rule: Rule): string {
  const n = rule.interval;
  if (rule.freq === "daily") return n === 1 ? "Hằng ngày" : `Mỗi ${n} ngày`;
  if (rule.freq === "weekly") {
    const d = rule.days && rule.days.length > 0 ? ` (${[...rule.days].sort().map((x) => WD[x]).join(", ")})` : "";
    return (n === 1 ? "Hằng tuần" : `Mỗi ${n} tuần`) + d;
  }
  return n === 1 ? "Hằng tháng" : `Mỗi ${n} tháng`;
}
