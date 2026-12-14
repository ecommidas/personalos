export function fmtDuration(ms: number) {
  const totalSec = Math.floor(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

export const fmtTime = (ms: number) =>
  new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", hour12: false });

export const fmtLongDate = (ms: number) =>
  new Date(ms).toLocaleDateString("vi-VN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export function greeting() {
  const h = new Date().getHours();
  if (h < 11) return "Chào buổi sáng!";
  if (h < 14) return "Chào buổi trưa!";
  if (h < 18) return "Chào buổi chiều!";
  return "Chào buổi tối!";
}

export const fmtHours = (ms: number) => `${(ms / 3600000).toFixed(1)}h`;

/** "2026-12-12" -> "T7 12/12" (thứ + ngày/tháng). */
export function fmtShortDay(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("vi-VN", { weekday: "short", day: "2-digit", month: "2-digit" });
}

/** "1g 20ph", "1h20", "90", "1:20", "45 phút", "30 giây" -> số phút (làm tròn); null nếu không hiểu. */
export function parseDuration(text: string): number | null {
  const t = text.trim().toLowerCase().replace(",", ".");
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t));
  const clock = t.match(/^(\d+):(\d{1,2})$/);
  if (clock) return Number(clock[1]) * 60 + Number(clock[2]);
  // "1h20", "1g20": số phút đứng ngay sau đơn vị giờ
  const hm = t.match(/^(\d+)\s*(giờ|gio|g|h)\s*(\d{1,2})$/);
  if (hm) return Number(hm[1]) * 60 + Number(hm[3]);
  let minutes = 0;
  let found = false;
  const re = /(\d+(?:\.\d+)?)\s*(giờ|gio|giây|giay|gi|g|h|phút|phut|ph|m|s)(?![a-zà-ỹ])/g;
  for (const m of t.matchAll(re)) {
    const n = Number(m[1]);
    const u = m[2];
    found = true;
    if (u === "giây" || u === "giay" || u === "gi" || u === "s") minutes += n / 60;
    else if (u === "giờ" || u === "gio" || u === "g" || u === "h") minutes += n * 60;
    else minutes += n;
  }
  return found ? Math.round(minutes) : null;
}

/** Chuyển ảnh thành JPEG thu nhỏ (cạnh dài tối đa 1600px) để gửi AI nhanh hơn. */
export async function downscaleImage(file: File, maxSide = 1600): Promise<{ mime: string; data: string; url: string }> {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL("image/jpeg", 0.85);
  return { mime: "image/jpeg", data: url.split(",")[1], url };
}
