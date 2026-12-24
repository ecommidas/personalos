// Kiểm tra đổi giờ theo múi giờ: npx tsx test/tz.test.mts
import { localParts, validTimeZone, zonedToUtc } from "../src/tz.ts";

let failed = 0;
const eq = (name: string, got: unknown, want: unknown) => { if (JSON.stringify(got) !== JSON.stringify(want)) { failed++; console.log("LỖI", name, "->", got, "mong đợi", want); } };
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

eq("Hà Nội 09:00", iso(zonedToUtc("2026-12-22", "09:00", "Asia/Ho_Chi_Minh")), "2026-12-22T02:00:00.000Z");
eq("Hà Nội 00:30 (sang ngày UTC trước)", iso(zonedToUtc("2026-12-22", "00:30", "Asia/Ho_Chi_Minh")), "2026-12-21T17:30:00.000Z");
eq("New York mùa đông 09:00", iso(zonedToUtc("2026-12-22", "09:00", "America/New_York")), "2026-12-22T14:00:00.000Z");
eq("New York mùa hè 09:00", iso(zonedToUtc("2026-07-04", "09:00", "America/New_York")), "2026-07-04T13:00:00.000Z");
eq("UTC", iso(zonedToUtc("2026-12-22", "23:59", "UTC")), "2026-12-22T23:59:00.000Z");
eq("Sydney mùa hè 08:00", iso(zonedToUtc("2026-12-22", "08:00", "Australia/Sydney")), "2026-12-21T21:00:00.000Z");
eq("giờ sai", zonedToUtc("2026-12-22", "24:00", "UTC"), null);
eq("ngày sai", zonedToUtc("22/12/2026", "09:00", "UTC"), null);
eq("localParts Hà Nội", localParts(Date.UTC(2026, 11, 22, 17, 30), "Asia/Ho_Chi_Minh"), { date: "2026-12-23", minutes: 30 });
eq("múi giờ hợp lệ", validTimeZone("Asia/Ho_Chi_Minh"), true);
eq("múi giờ sai", validTimeZone("Mars/Olympus"), false);
console.log(failed === 0 ? "OK các ca thử múi giờ" : `${failed} ca lỗi`);
process.exit(failed === 0 ? 0 : 1);
