// Kiểm tra chéo: dữ liệu do ứng dụng PC đẩy lên → trang web đọc/sửa → ứng dụng PC kéo về.
// Chạy sau giai đoạn 1 của bộ thử Rust (xem README): npx tsx test/web-e2e.mts <URL> <MẬT_KHẨU> <ids.json>
import { readFileSync } from "node:fs";
import { Store, type KV } from "../web/src/store.ts";

const [base, pw, idsPath] = process.argv.slice(2);
const ids = JSON.parse(readFileSync(idsPath, "utf8")) as { t1: string; t2: string; t3: string; item1: string; cat: string; rec1: string; rec2: string; rec3: string };
let failed = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "OK  " : "LỖI"} ${name}${ok ? "" : " " + extra}`); if (!ok) failed++; };

const memKV = (): KV => { const m = new Map<string, string>(); return { get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v), remove: (k) => void m.delete(k) }; };

const web = new Store(base, pw, memKV());
await web.pull();
check("đăng nhập và kéo dữ liệu", web.status === "idle", web.error);

const t1 = web.task(ids.t1);
check("đọc việc từ PC: tên, trạng thái, section, hạn, ghi chú, ước lượng",
  t1?.title === "Việc PC 1" && t1.status === "doing" && t1.section === "Dự án X" && t1.due_date === "2026-12-25" && t1.notes === "ghi chú PC" && t1.est_minutes === 45 && t1.category_id === ids.cat, JSON.stringify(t1));
check("đọc việc con và chủ đề", web.items(ids.t1).length === 1 && web.categories().some((c) => c.id === ids.cat));
check("đọc cột Bảng tự thêm", web.statuses().join("|") === "todo|doing|Chờ duyệt|done", web.statuses().join("|"));
check("đọc việc thứ 3", !!web.task(ids.t3));

// Việc lặp lại: PC đã hoàn thành rec2 → iPhone thấy việc kế tiếp; iPhone hoàn thành rec1 và rec3 → tạo việc kế tiếp
const tmr = ((d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`)(new Date(Date.now() + 86_400_000));

// Schedule Session từ PC → Daily web; sửa giờ/khóa trên web → thiết bị khác nhận lại.
const sessionId = `web-session-${Math.random().toString(36).slice(2, 10)}`;
const sessionPayload = {
  origin_device: "pc-test", task_id: ids.t1, day: tmr, start_time: "10:00", end_time: "10:30",
  duration_minutes: 30, source: "scheduler", locked: 0, created_at: Date.now(),
  allocations: [{ task_id: ids.t1, minutes: 30 }],
};
const sessionPush = await fetch(base + "/api/push", {
  method: "POST", headers: { authorization: `Bearer ${pw}`, "content-type": "application/json" },
  body: JSON.stringify({ records: [{ kind: "schedule_session", id: sessionId, updated_at: Date.now(), deleted: 0, device_id: "pc-test", payload: JSON.stringify(sessionPayload) }] }),
});
const sessionPushJson = await sessionPush.json();
check("máy chủ nhận Schedule Session từ PC", sessionPushJson?.results?.[0]?.status === "accepted", JSON.stringify(sessionPushJson));
await web.pull();
check("Daily web hiển thị Schedule Session và liên kết Project Task",
  web.scheduleSessionsForDay(tmr).some(s => s.id === sessionId && s.allocations[0]?.task_id === ids.t1));
const minute = (v: string) => { const [h,m] = v.split(":").map(Number); return h*60+m; };
const occupied: [number,number][] = [
  ...web.scheduleSessionsForDay(tmr).filter(s => s.id !== sessionId).map(s => [minute(s.start_time), minute(s.end_time)] as [number,number]),
  ...web.routinesForDay(tmr).map(r => [minute(r.start_time), minute(r.start_time)+r.duration_minutes] as [number,number]),
  ...web.dailyEventsForDay(tmr).map(e => [minute(e.start_time), minute(e.end_time)] as [number,number]),
];
const weekday = ((new Date(tmr + "T00:00:00").getDay()+6)%7)+1;
for (const t of web.getAvailabilityConfig().templates) {
  if (t.enabled && t.availability_type === "locked" && t.weekdays.includes(weekday) && (!t.active_from || t.active_from <= tmr) && (!t.active_until || t.active_until >= tmr))
    occupied.push([minute(t.start_time),minute(t.end_time)]);
}
for (const e of web.getAvailabilityConfig().exceptions) {
  if (e.day === tmr && (e.action === "lock" || (e.action === "replace" && e.availability_type === "locked")))
    occupied.push([e.start_time ? minute(e.start_time) : 0,e.end_time ? minute(e.end_time) : 1440]);
}
const movedStart = Array.from({length:34},(_,i)=>6*60+i*30).find(a=>a+30<=23*60&&occupied.every(([x,y])=>a>=y||a+30<=x));
const hhmm = (v: number) => String(Math.floor(v/60)).padStart(2,"0")+":"+String(v%60).padStart(2,"0");
const moved = movedStart !== undefined && web.updateScheduleSessionTime(sessionId, hhmm(movedStart), hhmm(movedStart+30));
check("web đổi giờ phiên trong khung còn trống", moved);
if (moved) web.setScheduleSessionLocked(sessionId, true);
await web.flush();
const web2Session = new Store(base, pw, memKV());
await web2Session.pull();
const syncedSession = web2Session.scheduleSessionsForDay(tmr).find(s => s.id === sessionId);
check("sửa giờ/khóa trên web được đồng bộ sang thiết bị khác",
  !!moved && !!syncedSession && syncedSession.start_time === hhmm(movedStart!) && syncedSession.end_time === hhmm(movedStart!+30) && syncedSession.locked && syncedSession.source === "manual",
  JSON.stringify(syncedSession));

check("đọc việc lặp lại và giờ nhắc từ PC", web.task(ids.rec1)?.recur !== null && web.task(ids.rec1)?.remind_time === "08:15");
check("PC hoàn thành rec2 → iPhone thấy việc kế tiếp (chưa xong)", web.task(ids.rec2)?.done === true && web.task(`${ids.rec2}:${tmr}`)?.done === false && web.items(`${ids.rec2}:${tmr}`).length === 1);
web.toggleDone(ids.rec1);
web.toggleDone(ids.rec3);
check("iPhone hoàn thành rec1 → tạo việc kế tiếp có việc con và giờ nhắc",
  web.task(`${ids.rec1}:${tmr}`)?.done === false && web.items(`${ids.rec1}:${tmr}`).length === 1 && web.task(`${ids.rec1}:${tmr}`)?.remind_time === "08:15" && web.task(`${ids.rec1}:${tmr}`)?.planned_date === tmr);
web.toggleDone(ids.rec1); web.toggleDone(ids.rec1); // bỏ tick rồi tick lại
check("bỏ tick rồi tick lại không sinh thêm việc", web.tasks().filter((t) => t.series_id === ids.rec1).length === 2);

// Sửa trên "iPhone"
web.updateTask(ids.t1, { title: "Sửa trên iPhone", notes: "ghi chú iPhone" });
web.toggleDone(ids.t1);
web.updateTask(ids.t2, { status: "Chờ duyệt", due_date: "2026-12-30" });
web.deleteTask(ids.t3);
web.toggleItem(ids.item1);
web.addItem(ids.t1, "Việc con từ iPhone");
const newId = web.createTask({ title: "Việc từ iPhone", category_id: ids.cat, section: "Từ web", planned_date: "2026-12-23", est_minutes: 25 });
web.addItem(newId, "Việc con của việc mới");
await web.flush();
check("đã gửi hết thay đổi (không còn chờ)", web.pendingCount === 0, String(web.pendingCount));
check("đánh dấu xong đồng bộ trạng thái", web.task(ids.t1)?.done === true && web.task(ids.t1)?.status === "done");

// Một "iPhone" khác đăng nhập sau đó thấy cùng dữ liệu
const web2 = new Store(base, pw, memKV());
await web2.pull();
check("thiết bị web thứ hai thấy các thay đổi",
  web2.task(ids.t1)?.title === "Sửa trên iPhone" && web2.task(ids.t2)?.status === "Chờ duyệt" && !web2.task(ids.t3) && web2.tasks().some((t) => t.title === "Việc từ iPhone"));

// Xung đột: web2 sửa trước, web sửa sau → web thắng
web2.updateTask(ids.t2, { title: "Sửa bởi web2" });
await web2.flush();
await new Promise((r) => setTimeout(r, 20));
web.updateTask(ids.t2, { title: "Sửa bởi web (sau cùng)" });
await web.flush();
await web2.pull();
check("xung đột giữa hai thiết bị web: bản sau cùng thắng", web2.task(ids.t2)?.title === "Sửa bởi web (sau cùng)");

console.log(failed === 0 ? "\nPhần web đạt." : `\n${failed} kiểm tra lỗi.`);
process.exit(failed === 0 ? 0 : 1);
