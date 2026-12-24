/** Chuyển đổi giờ theo múi giờ IANA (ví dụ "Asia/Ho_Chi_Minh") bằng Intl, không cần thư viện. */

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function fmt(tz: string): Intl.DateTimeFormat {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    fmtCache.set(tz, f);
  }
  return f;
}

export function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0 || tz.length > 64) return false;
  try { fmt(tz); return true; } catch { return false; }
}

/** Ngày giờ địa phương của một thời điểm: { date: "YYYY-MM-DD", minutes: số phút từ 00:00 }. */
export function localParts(ts: number, tz: string): { date: string; minutes: number } {
  const p: Record<string, string> = {};
  for (const x of fmt(tz).formatToParts(new Date(ts))) p[x.type] = x.value;
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

/** Độ lệch (ms) của múi giờ so với UTC tại thời điểm `ts`. */
function offsetMs(ts: number, tz: string): number {
  const p: Record<string, string> = {};
  for (const x of fmt(tz).formatToParts(new Date(ts))) p[x.type] = x.value;
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/** Thời điểm UTC (ms) ứng với "ngày + giờ" theo giờ địa phương của múi giờ `tz`. null nếu đầu vào sai. */
export function zonedToUtc(date: string, time: string, tz: string): number | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const hh = Number(t[1]), mm = Number(t[2]);
  if (hh > 23 || mm > 59) return null;
  const guess = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), hh, mm);
  let utc = guess - offsetMs(guess, tz);
  utc = guess - offsetMs(utc, tz); // tính lại ở thời điểm đã hiệu chỉnh (qua mốc đổi giờ mùa hè)
  return utc;
}
