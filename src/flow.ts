import type { DragEvent } from "react";
import type { TaskCard, TaskStatus } from "./api";

/** Props chung cho các kiểu xem dạng luồng (Danh sách, Bảng). */
export type FlowProps = {
  cards: TaskCard[];
  today: string;
  onOpen: (id: string) => void;
  onToggle: (id: string, done: boolean) => void;
  /** Chạy một thao tác rồi tải lại dữ liệu; lỗi được báo ra ngoài. */
  run: (fn: () => Promise<unknown>) => Promise<void>;
  /** Mọi trạng thái đang dùng: Chưa làm, Đang làm, các cột tự thêm, Đã xong. */
  statuses: TaskStatus[];
};

export const STATUS_LABEL: Record<string, string> = { todo: "Chưa làm", doing: "Đang làm", done: "Đã xong" };
export const statusLabel = (s: string): string => STATUS_LABEL[s] ?? s;
export const isBuiltinStatus = (s: string): boolean => s in STATUS_LABEL;

const COLS_KEY = "personalos.board.columns";
/** Đọc danh sách cột từ bản cũ (trước khi chuyển vào DB). */
export function loadLegacyColumns(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(COLS_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && !isBuiltinStatus(x)) : [];
  } catch { return []; }
}
/** Danh sách cột nay lưu trong DB (đồng bộ được); localStorage chỉ còn để nhập một lần từ bản cũ. */
export function clearLegacyColumns() {
  try { localStorage.removeItem(COLS_KEY); } catch { /* bỏ qua */ }
}
/** Thứ tự cột: Chưa làm, Đang làm, các cột tự thêm (kể cả cột còn việc nhưng chưa lưu), Đã xong. */
export function allStatuses(custom: string[], cards: TaskCard[]): TaskStatus[] {
  const extra = [...custom];
  for (const c of cards) if (!isBuiltinStatus(c.status) && !extra.includes(c.status)) extra.push(c.status);
  return ["todo", "doing", ...extra, "done"];
}

export const dragId = (e: DragEvent): string => e.dataTransfer.getData("text/plain");

/** Chèn `id` vào danh sách ngay trước `beforeId` (null = cuối), bỏ bản cũ nếu đã có. */
export function insertBefore(ids: string[], id: string, beforeId: string | null): string[] {
  const rest = ids.filter((x) => x !== id);
  const i = beforeId ? rest.indexOf(beforeId) : -1;
  if (i < 0) return [...rest, id];
  rest.splice(i, 0, id);
  return rest;
}

/** Hạn của việc: ưu tiên hạn hoàn thành, nếu không có thì ngày lên lịch. */
export const deadlineOf = (t: TaskCard): string | null => t.due_date ?? t.planned_date;

export const isOverdue = (t: TaskCard, today: string): boolean => {
  const d = deadlineOf(t);
  return !t.done && !!d && d < today;
};

export const dropHighlight = {
  over: (e: DragEvent<HTMLElement>) => { e.preventDefault(); e.currentTarget.classList.add("dragover"); },
  leave: (e: DragEvent<HTMLElement>) => e.currentTarget.classList.remove("dragover"),
};

/** Khoảng ngày hiển thị trên thẻ: "03/01 – 16/01" (thêm năm nếu khác năm nay); rỗng nếu chưa có ngày. */
export function dateText(t: TaskCard): string {
  const start = t.start_date ?? "";
  const end = t.due_date ?? t.planned_date ?? "";
  const y = String(new Date().getFullYear());
  const f = (d: string) => (d.startsWith(y) ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`);
  if (start && end && start !== end) return `${f(start)} – ${f(end)}`;
  const one = end || start;
  return one ? f(one) : "";
}

const WD = ["", "T2", "T3", "T4", "T5", "T6", "T7", "CN"];
/** Mô tả ngắn luật lặp (JSON): "Hằng ngày", "Mỗi 2 tuần (T2, T4)", "Hằng tháng"; rỗng nếu không lặp. */
export function recurLabel(json: string | null): string {
  if (!json) return "";
  try {
    const r = JSON.parse(json) as { freq?: string; interval?: number; days?: number[] };
    const n = r.interval && r.interval > 1 ? r.interval : 1;
    if (r.freq === "daily") return n === 1 ? "Hằng ngày" : `Mỗi ${n} ngày`;
    if (r.freq === "weekly") {
      const d = r.days && r.days.length ? ` (${[...r.days].sort().map((x) => WD[x]).join(", ")})` : "";
      return (n === 1 ? "Hằng tuần" : `Mỗi ${n} tuần`) + d;
    }
    if (r.freq === "monthly") return n === 1 ? "Hằng tháng" : `Mỗi ${n} tháng`;
  } catch { /* luật hỏng: coi như không lặp */ }
  return "";
}
