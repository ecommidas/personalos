/**
 * Nhắc việc: máy chủ tự suy ra giờ nhắc từ bản ghi `task` (remind_time + ngày hạn/lên lịch), lưu vào bảng `reminders`,
 * và một tác vụ định kỳ mỗi phút gửi thông báo đẩy khi đến giờ. Có thêm bản tóm tắt buổi sáng (tùy chọn).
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
  await rebuildDailyReminders(env);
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
  await rebuildDailyReminders(env);
}


type RecordRow = { kind:string; id:string; payload:string; deleted:number };
const parsePayload=(raw:string):Record<string,unknown>=>{try{return JSON.parse(raw) as Record<string,unknown>}catch{return {}}};
const addDays=(date:string,n:number)=>{const d=new Date(date+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10)};
function dailyDerived(title:string,date:string,start:string,minutes:number,tz:string,now:number):Derived|null{
  if(!validTime(start)||!Number.isInteger(minutes)||minutes<1||minutes>1440)return null;
  const [h,m]=start.split(":").map(Number);const total=h*60+m-minutes;
  const day=addDays(date,Math.floor(total/1440));const minute=((total%1440)+1440)%1440;
  const fire=zonedToUtc(day,String(Math.floor(minute/60)).padStart(2,"0")+":"+String(minute%60).padStart(2,"0"),tz);
  if(fire===null)return null;
  return {fire_at:fire,title:(title.trim()||"Hoạt động sắp bắt đầu").slice(0,120),body:"Bắt đầu lúc "+start+" · "+date,sent:fire<now-STALE_MS?1:0};
}
/** Đồng bộ nhắc cho các thẻ Daily có liên kết Project Task; Routine lặp được dựng cho 14 ngày tới. */
export async function rebuildDailyReminders(env:RemEnv,now=Date.now()):Promise<void>{
  const {tz}=await getSettings(env.DB);
  const rows=(await env.DB.prepare("SELECT kind,id,payload,deleted FROM records WHERE kind IN ('task','routine_template','daily_event','routine_occurrence') AND deleted=0").all<RecordRow>()).results??[];
  const tasks=new Map<string,Record<string,unknown>>();const routines:RecordRow[]=[];const events:RecordRow[]=[];const occurrences=new Map<string,Record<string,unknown>>();
  for(const r of rows){const p=parsePayload(r.payload);if(r.kind==="task")tasks.set(r.id,p);else if(r.kind==="routine_template")routines.push(r);else if(r.kind==="daily_event")events.push(r);else if(r.kind==="routine_occurrence")occurrences.set(String(p.routine_id??"")+":"+String(p.day??""),p);}
  const today=localParts(now,tz).date;const desired=new Map<string,Derived>();
  const add=(key:string,p:Record<string,unknown>,date:string,start:string)=>{const taskId=String(p.project_task_id??"");const task=tasks.get(taskId);const mins=Number(p.reminder_minutes_before??0);if(!taskId||!task||task.done===1||task.done===true||!Number.isInteger(mins)||mins<=0)return;const d=dailyDerived(String(p.title??task.title??"Hoạt động"),date,start,mins,tz,now);if(d)desired.set(key,d);};
  for(const r of events){const p=parsePayload(r.payload);if(p.done===1||p.done===true)continue;const date=String(p.day??"");if(date<today||date>addDays(today,14))continue;add("daily:event:"+r.id+":"+date,p,date,String(p.start_time??""));}
  for(const r of routines){const p=parsePayload(r.payload);if(!(p.enabled===1||p.enabled===true))continue;let weekdays:number[]=[];try{weekdays=Array.isArray(p.weekdays)?p.weekdays as number[]:JSON.parse(String(p.weekdays??"[]")) as number[]}catch{};const start=String(p.start_time??"");for(let i=0;i<=14;i++){const date=addDays(today,i);if((p.active_from&&date<String(p.active_from))||(p.active_until&&date>String(p.active_until)))continue;const weekday=((new Date(date+"T00:00:00Z").getUTCDay()+6)%7)+1;if(!weekdays.includes(weekday))continue;const occ=occurrences.get(r.id+":"+date);if(occ&&(occ.done===1||occ.done===true))continue;add("daily:routine:"+r.id+":"+date,p,date,start);}}
  const existing=(await env.DB.prepare("SELECT task_id FROM reminders WHERE task_id LIKE 'daily:%'").all<{task_id:string}>()).results??[];const stmts:D1PreparedStatement[]=[];
  for(const e of existing)if(!desired.has(e.task_id))stmts.push(env.DB.prepare("DELETE FROM reminders WHERE task_id=?1").bind(e.task_id));
  for(const [id,d] of desired)stmts.push(upsertSql(env.DB,id,d,now));
  for(let i=0;i<stmts.length;i+=90)await env.DB.batch(stmts.slice(i,i+90));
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
  await rebuildDailyReminders(env,now);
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
