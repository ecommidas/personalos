/**
 * Nhắc việc: chỉ Project Task (`task`) tạo một reminder theo `remind_time` + ngày hạn/lên lịch.
 * Daily Routine/Event không tạo reminder riêng; Cron mỗi phút gửi Web Push khi đến giờ. Có bản tóm tắt buổi sáng (tùy chọn).
 * Lưu ý: cần đọc được nội dung `task`, nên nếu sau này bật mã hóa đầu cuối thì phần nhắc việc phải đổi cách làm.
 */
import { localParts, validTimeZone, zonedToUtc } from "./tz";
import { sendPush, type Subscription, type VapidKeys } from "./webpush";

export interface RemEnv {
  DB: D1Database;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
}

export interface Settings { tz: string; digest_enabled: boolean; digest_time: string; last_digest: string; origin: string }
const DEFAULTS: Settings = { tz: "Asia/Ho_Chi_Minh", digest_enabled: false, digest_time: "08:00", last_digest: "", origin: "" };
const STALE_MS = 10 * 60_000; // nhắc trễ quá 10 phút khi vừa tạo thì bỏ qua (đã qua giờ)
const GIVE_UP_MS = 2 * 3_600_000; // nhắc không gửi được sau 2 giờ thì bỏ

export async function getSettings(db: D1Database): Promise<Settings> {
  const row = await db.prepare("SELECT value FROM settings WHERE key = 'reminders'").first<{ value: string }>();
  if (!row) return { ...DEFAULTS };
  try { return { ...DEFAULTS, ...(JSON.parse(row.value) as Partial<Settings>) }; } catch { return { ...DEFAULTS }; }
}

export async function putSettings(db: D1Database, s: Settings): Promise<void> {
  await db.prepare("INSERT INTO settings(key, value) VALUES('reminders', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(s)).run();
}

export function validTime(t: unknown): t is string {
  return typeof t === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
}

export function vapidOf(env: RemEnv, s: Settings): VapidKeys | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: s.origin || "https://personalos.invalid" };
}

interface Derived { fire_at: number; title: string; body: string; sent: number }
export function scheduleReminderFor(payloadJson:string,deleted:number,tz:string,now:number,title="Task Daily"):Derived|null{
  if(deleted)return null;let p:Record<string,unknown>;try{p=JSON.parse(payloadJson) as Record<string,unknown>}catch{return null;}
  if(p.done===1||p.done===true||typeof p.day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(p.day))return null;
  let fire:number|null=null;
  if(validTime(p.reminder_time))fire=zonedToUtc(p.day,p.reminder_time,tz);
  else if(typeof p.reminder_time==="string"){
    const relative=/^before:(\d{1,3})$/.exec(p.reminder_time);const minutes=relative?Number(relative[1]):0;
    if(minutes<1||minutes>720||!validTime(p.start_time))return null;
    const start=zonedToUtc(p.day,p.start_time,tz);if(start!==null)fire=start-minutes*60_000;
  }
  if(fire===null)return null;
  return {fire_at:fire,title,body:"Đến giờ làm việc trong Daily",sent:fire<now-STALE_MS?1:0};
}

/** Giờ nhắc của một việc, hoặc null nếu không cần nhắc (đã xong, đã xóa, không có giờ hoặc ngày). */
export function reminderFor(payloadJson: string, deleted: number, tz: string, now: number): Derived | null {
  if (deleted) return null;
  let p: Record<string, unknown>;
  try { p = JSON.parse(payloadJson) as Record<string, unknown>; } catch { return null; }
  if (p.done === 1 || p.done === true) return null;
  if (!validTime(p.remind_time)) return null;
  const date = (typeof p.due_date === "string" && p.due_date) || (typeof p.planned_date === "string" && p.planned_date) || "";
  if (!date) return null;
  const fire = zonedToUtc(date, p.remind_time, tz);
  if (fire === null) return null;
  const title = (typeof p.title === "string" && p.title.trim() ? p.title.trim() : "Việc cần làm").slice(0, 120);
  return { fire_at: fire, title, body: p.due_date ? "Đến hạn hôm nay" : "Lên lịch hôm nay", sent: fire < now - STALE_MS ? 1 : 0 };
}

function upsertSql(db: D1Database, taskId: string, d: Derived, now: number): D1PreparedStatement {
  return db.prepare(
    `INSERT INTO reminders(task_id, fire_at, title, body, sent, updated_at) VALUES(?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(task_id) DO UPDATE SET
       sent = CASE WHEN reminders.fire_at <> excluded.fire_at THEN excluded.sent ELSE reminders.sent END,
       fire_at = excluded.fire_at, title = excluded.title, body = excluded.body, updated_at = excluded.updated_at`,
  ).bind(taskId, d.fire_at, d.title, d.body, d.sent, now);
}

/** Cập nhật bảng nhắc việc cho các bản ghi `task` vừa được nhận. */
export async function applyReminders(env: RemEnv, recs: { id: string; deleted: number; payload: string }[]): Promise<void> {
  if (recs.length === 0) return;
  const { tz } = await getSettings(env.DB);
  const now = Date.now();
  const stmts = recs.map((r) => {
    const d = reminderFor(r.payload, r.deleted, tz, now);
    return d ? upsertSql(env.DB, r.id, d, now) : env.DB.prepare("DELETE FROM reminders WHERE task_id = ?1").bind(r.id);
  });
  await env.DB.batch(stmts);
}

/** Daily session reminders are per scheduled occurrence and use a separate key from the Project Task reminder. */
export async function applyScheduleReminders(env: RemEnv, recs: { id: string; deleted: number; payload: string }[]): Promise<void> {
  if (!recs.length) return;
  const { tz } = await getSettings(env.DB); const now = Date.now();
  const stmts: D1PreparedStatement[] = [];
  for (const r of recs) {
    let p:Record<string,unknown>={};try{p=JSON.parse(r.payload) as Record<string,unknown>}catch{}
    const derived=scheduleReminderFor(r.payload,r.deleted,tz,now);
    if(!derived){stmts.push(env.DB.prepare("DELETE FROM reminders WHERE task_id=?1").bind(`session:${r.id}`));continue;}
    const allocations=Array.isArray(p.allocations)?p.allocations as Record<string,unknown>[]:[];
    const taskId=typeof allocations[0]?.task_id==="string"?String(allocations[0].task_id):String(p.task_id??"");
    const task=taskId?await env.DB.prepare("SELECT payload FROM records WHERE kind='task' AND id=?1 AND deleted=0").bind(taskId).first<{payload:string}>():null;
    let title="Task Daily";try{const tp=JSON.parse(task?.payload??"{}") as Record<string,unknown>;if(typeof tp.title==="string"&&tp.title.trim())title=tp.title.trim().slice(0,120)}catch{}
    derived.title=title;stmts.push(upsertSql(env.DB,`session:${r.id}`,derived,now));
  }
  for(let i=0;i<stmts.length;i+=90)await env.DB.batch(stmts.slice(i,i+90));
}

/** Dựng lại toàn bộ bảng nhắc việc (khi đổi múi giờ). */
export async function rebuildReminders(env: RemEnv): Promise<void> {
  const { tz } = await getSettings(env.DB);
  const rows = await env.DB.prepare("SELECT id, payload, deleted FROM records WHERE kind = 'task' AND deleted = 0").all<{ id: string; payload: string; deleted: number }>();
  const now = Date.now();
  const stmts: D1PreparedStatement[] = [env.DB.prepare("DELETE FROM reminders")];
  for (const r of rows.results ?? []) {
    const d = reminderFor(r.payload, r.deleted, tz, now);
    if (d) stmts.push(upsertSql(env.DB, r.id, d, now));
  }
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
}



export interface NotifyResult { subs: number; delivered: number; failures: { status: number; detail: string }[] }

/** Gửi một thông báo tới mọi thiết bị đã đăng ký; tự xóa thiết bị không còn nhận. */
export async function notifyAll(env: RemEnv, payload: { title: string; body: string; tag?: string; url?: string }, settings?: Settings): Promise<NotifyResult> {
  const s = settings ?? (await getSettings(env.DB));
  const subs = (await env.DB.prepare("SELECT endpoint, p256dh, auth FROM push_subs").all<Subscription>()).results ?? [];
  const vapid = vapidOf(env, s);
  const out: NotifyResult = { subs: subs.length, delivered: 0, failures: [] };
  if (!vapid) {
    if (subs.length > 0) out.failures.push({ status: 0, detail: "Chưa cấu hình khóa VAPID trên máy chủ" });
    return out;
  }
  const results = await Promise.all(subs.map((sub) => sendPush(sub, { url: "/", ...payload }, vapid)));
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.ok) out.delivered++;
    else {
      out.failures.push({ status: r.status, detail: r.detail });
      if (r.gone) await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?1").bind(subs[i].endpoint).run();
    }
  }
  return out;
}

/** Chạy mỗi phút (Cron Trigger). */
export async function runScheduled(env: RemEnv, now = Date.now()): Promise<{ reminders: number; digest: boolean }> {
  const settings = await getSettings(env.DB);
  // Remove legacy Daily-generated reminders; current schedule reminders use the session: prefix.
  await env.DB.prepare("DELETE FROM reminders WHERE task_id LIKE 'daily:%'").run();
  let sentCount = 0;

  await env.DB.prepare("UPDATE reminders SET sent = 1 WHERE sent = 0 AND fire_at < ?1").bind(now - GIVE_UP_MS).run();
  const due = (await env.DB.prepare("SELECT task_id, title, body FROM reminders WHERE sent = 0 AND fire_at <= ?1 ORDER BY fire_at LIMIT 20").bind(now).all<{ task_id: string; title: string; body: string }>()).results ?? [];
  for (const r of due) {
    const res = await notifyAll(env, { title: r.title, body: r.body, tag: `task-${r.task_id}` }, settings);
    // Chưa có thiết bị nào đăng ký thì coi như đã xử lý; gửi lỗi tạm thời thì thử lại ở phút sau (tối đa 2 giờ).
    if (res.delivered > 0 || res.subs === 0 || res.failures.every((f) => f.status === 404 || f.status === 410 || f.status === 400)) {
      await env.DB.prepare("UPDATE reminders SET sent = 1 WHERE task_id = ?1").bind(r.task_id).run();
    }
    if (res.delivered > 0) sentCount++;
  }

  let digest = false;
  if (settings.digest_enabled && validTime(settings.digest_time)) {
    const local = localParts(now, settings.tz);
    const [h, m] = settings.digest_time.split(":").map(Number);
    const target = h * 60 + m;
    if (local.date !== settings.last_digest && local.minutes >= target && local.minutes < target + 120) {
      settings.last_digest = local.date;
      await putSettings(env.DB, settings);
      const rows = (await env.DB.prepare("SELECT payload FROM records WHERE kind = 'task' AND deleted = 0").all<{ payload: string }>()).results ?? [];
      const todays: string[] = [];
      let overdue = 0;
      for (const r of rows) {
        let p: Record<string, unknown>;
        try { p = JSON.parse(r.payload) as Record<string, unknown>; } catch { continue; }
        if (p.done === 1 || p.done === true) continue;
        const d = (typeof p.due_date === "string" && p.due_date) || (typeof p.planned_date === "string" && p.planned_date) || "";
        if (d === local.date) todays.push(String(p.title ?? ""));
        else if (d && d < local.date) overdue++;
      }
      if (todays.length > 0 || overdue > 0) {
        const head = todays.slice(0, 3).join(" · ");
        const body = [head ? head + (todays.length > 3 ? ` +${todays.length - 3}` : "") : "", overdue > 0 ? `${overdue} việc quá hạn` : ""].filter(Boolean).join(" — ");
        const res = await notifyAll(env, { title: todays.length > 0 ? `Hôm nay có ${todays.length} việc` : "Có việc quá hạn", body, tag: "digest" }, settings);
        digest = res.delivered > 0;
      }
    }
  }
  return { reminders: sentCount, digest };
}

export { validTimeZone };
