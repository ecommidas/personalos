import { type Task, today, ymd } from "./store";

const WD = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const addDays = (d: string, n: number) => ymd(new Date(new Date(`${d}T00:00:00`).getTime() + n * 86_400_000));

/** Ngày dễ đọc: "Hôm nay", "Ngày mai", "Hôm qua", "T4 24/12" (thêm năm nếu khác năm nay). */
export function dayLabel(d: string, now = today()): string {
  if (!d) return "";
  if (d === now) return "Hôm nay";
  if (d === addDays(now, 1)) return "Ngày mai";
  if (d === addDays(now, -1)) return "Hôm qua";
  const dt = new Date(`${d}T00:00:00`);
  const base = `${WD[dt.getDay()]} ${d.slice(8, 10)}/${d.slice(5, 7)}`;
  return d.slice(0, 4) === now.slice(0, 4) ? base : `${base}/${d.slice(0, 4)}`;
}

const short = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/** Ngày hiển thị trên thẻ việc: khoảng bắt đầu → hạn nếu có, ngược lại hạn hoặc ngày lên lịch. */
export function taskDate(t: Task, now = today()): string {
  const end = t.due_date || t.planned_date;
  if (t.start_date && t.due_date && t.start_date !== t.due_date) return `${short(t.start_date)} → ${short(t.due_date)}`;
  return end ? dayLabel(end, now) : "";
}

export const minutesText = (m: number): string => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, "0") : ""}` : `${m}p`);

export const longDate = (d = new Date()): string =>
  `${["Chủ nhật", "Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy"][d.getDay()]}, ${d.getDate()} tháng ${d.getMonth() + 1}`;

export { addDays };
