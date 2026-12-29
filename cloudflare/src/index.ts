/**
 * Máy chủ đồng bộ Kế hoạch của PersonalOS (Cloudflare Worker + D1).
 * Định dạng bản ghi và luật xung đột: docs/SYNC.md. Máy chủ không đọc `payload`.
 *
 * Đăng nhập: gửi `Authorization: Bearer <SYNC_PASSWORD>`. Chỉ một người dùng.
 *   GET  /api/ping            -> { ok, server_time, rev }
 *   POST /api/push            -> đẩy tối đa 100 bản ghi; bản sửa sau cùng thắng
 *   GET  /api/pull?since=N    -> kéo bản ghi có rev > N (tối đa 200 mỗi lần)
 * Nhắc việc (Web Push):
 *   GET  /api/push/key | GET /api/push/status | POST /api/push/subscribe | POST /api/push/unsubscribe | POST /api/push/test
 *   GET/PUT /api/settings   (múi giờ, bản tóm tắt buổi sáng)
 * Cron mỗi phút: gửi thông báo cho việc đến giờ nhắc (xem reminders.ts).
 */

import { applyReminders, applyScheduleReminders, getSettings, notifyAll, putSettings, rebuildReminders, runScheduled, validTime, validTimeZone } from "./reminders";
import { b64u } from "./webpush";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SYNC_PASSWORD: string;
  /** Khóa VAPID (xem `npm run vapid`). Thiếu thì chỉ tắt tính năng nhắc việc, đồng bộ vẫn chạy. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** "1" chỉ để chạy thử trên máy: cho phép địa chỉ push là 127.0.0.1. */
  ALLOW_LOCAL_PUSH?: string;
}

const KINDS = new Set(["task", "task_item", "category", "goal", "routine_template", "routine_occurrence", "daily_event", "schedule_session", "setting"]);
const MAX_PUSH = 100;
const MAX_PULL = 200;
const MAX_BODY = 1_000_000; // byte
const MAX_PAYLOAD = 64_000; // ký tự
const FUTURE_SKEW_MS = 10 * 60_000; // từ chối updated_at ở tương lai quá xa (đồng hồ hỏng sẽ thắng mãi)
const FAIL_LIMIT = 10;
const FAIL_WINDOW_MS = 15 * 60_000;

type PushRecord = { kind: string; id: string; updated_at: number; deleted: number; device_id: string; payload: string };
type Status = "accepted" | "ignored" | "invalid";

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

const err = (status: number, message: string) => json({ error: message }, status);

async function passwordOk(req: Request, env: Env): Promise<boolean> {
  const m = /^Bearer (.+)$/.exec(req.headers.get("Authorization") ?? "");
  if (!m || !env.SYNC_PASSWORD) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(m[1])),
    crypto.subtle.digest("SHA-256", enc.encode(env.SYNC_PASSWORD)),
  ]);
  return crypto.subtle.timingSafeEqual(a, b);
}

/** Trả về Response nếu phải dừng (bị khóa hoặc sai mật khẩu), null nếu được phép. */
async function authenticate(req: Request, env: Env): Promise<Response | null> {
  const ip = req.headers.get("CF-Connecting-IP") ?? "unknown";
  const now = Date.now();
  const row = await env.DB.prepare("SELECT n, first_ts FROM auth_fail WHERE ip = ?1").bind(ip).first<{ n: number; first_ts: number }>();
  if (row && now - row.first_ts < FAIL_WINDOW_MS && row.n >= FAIL_LIMIT) {
    return err(429, "Quá nhiều lần đăng nhập sai. Thử lại sau 15 phút.");
  }
  if (await passwordOk(req, env)) {
    if (row) await env.DB.prepare("DELETE FROM auth_fail WHERE ip = ?1").bind(ip).run();
    return null;
  }
  await env.DB.prepare(
    `INSERT INTO auth_fail(ip, n, first_ts) VALUES(?1, 1, ?2)
     ON CONFLICT(ip) DO UPDATE SET
       n = CASE WHEN ?2 - first_ts >= ?3 THEN 1 ELSE n + 1 END,
       first_ts = CASE WHEN ?2 - first_ts >= ?3 THEN ?2 ELSE first_ts END`,
  ).bind(ip, now, FAIL_WINDOW_MS).run();
  return err(401, "Sai mật khẩu");
}

function validate(r: unknown, now: number): PushRecord | null {
  if (typeof r !== "object" || r === null) return null;
  const x = r as Record<string, unknown>;
  if (typeof x.kind !== "string" || !KINDS.has(x.kind)) return null;
  if (typeof x.id !== "string" || x.id.length === 0 || x.id.length > 64) return null;
  if (typeof x.device_id !== "string" || x.device_id.length === 0 || x.device_id.length > 64) return null;
  if (typeof x.payload !== "string" || x.payload.length > MAX_PAYLOAD) return null;
  if (!Number.isSafeInteger(x.updated_at) || (x.updated_at as number) <= 0 || (x.updated_at as number) > now + FUTURE_SKEW_MS) return null;
  if (x.deleted !== 0 && x.deleted !== 1) return null;
  return { kind: x.kind, id: x.id, updated_at: x.updated_at as number, deleted: x.deleted as number, device_id: x.device_id, payload: x.payload };
}

// Bản sửa sau cùng thắng; bằng nhau thì device_id lớn hơn thắng. Bản thua không đổi gì (changes = 0).
const UPSERT = `
INSERT INTO records(kind, id, updated_at, deleted, device_id, payload, rev)
VALUES(?1, ?2, ?3, ?4, ?5, ?6, (SELECT COALESCE(MAX(rev), 0) + 1 FROM records))
ON CONFLICT(kind, id) DO UPDATE SET
  updated_at = excluded.updated_at, deleted = excluded.deleted, device_id = excluded.device_id,
  payload = excluded.payload, rev = (SELECT COALESCE(MAX(rev), 0) + 1 FROM records)
WHERE excluded.updated_at > records.updated_at
   OR (excluded.updated_at = records.updated_at AND excluded.device_id > records.device_id)`;

async function currentRev(env: Env): Promise<number> {
  const r = await env.DB.prepare("SELECT COALESCE(MAX(rev), 0) AS rev FROM records").first<{ rev: number }>();
  return r?.rev ?? 0;
}

async function handlePush(req: Request, env: Env): Promise<Response> {
  const text = await req.text();
  if (text.length > MAX_BODY) return err(413, "Dữ liệu gửi lên quá lớn");
  let body: { records?: unknown };
  try { body = JSON.parse(text); } catch { return err(400, "JSON không hợp lệ"); }
  if (!Array.isArray(body.records)) return err(400, "Thiếu danh sách records");
  if (body.records.length > MAX_PUSH) return err(400, `Tối đa ${MAX_PUSH} bản ghi mỗi lần đẩy`);

  const now = Date.now();
  const valid: { index: number; rec: PushRecord }[] = [];
  const results: { kind: string; id: string; status: Status }[] = body.records.map((raw, index) => {
    const rec = validate(raw, now);
    if (rec) valid.push({ index, rec });
    const r = (raw ?? {}) as Record<string, unknown>;
    return { kind: String(r.kind ?? ""), id: String(r.id ?? ""), status: (rec ? "ignored" : "invalid") as Status };
  });

  if (valid.length > 0) {
    // Một lô duy nhất: chạy tuần tự trong một giao dịch nên mỗi bản ghi nhận rev kế tiếp.
    const out = await env.DB.batch(
      valid.map(({ rec }) => env.DB.prepare(UPSERT).bind(rec.kind, rec.id, rec.updated_at, rec.deleted, rec.device_id, rec.payload)),
    );
    out.forEach((o, i) => { if ((o.meta.changes ?? 0) > 0) results[valid[i].index].status = "accepted"; });
    // Cập nhật giờ nhắc cho các việc vừa nhận; lỗi ở đây không được làm hỏng việc đồng bộ.
    try {
      await applyReminders(env, valid.filter((v, i) => v.rec.kind === "task" && (out[i].meta.changes ?? 0) > 0).map((v) => ({ id: v.rec.id, deleted: v.rec.deleted, payload: v.rec.payload })));
      await applyScheduleReminders(env, valid.filter((v, i) => v.rec.kind === "schedule_session" && (out[i].meta.changes ?? 0) > 0).map((v) => ({ id: v.rec.id, deleted: v.rec.deleted, payload: v.rec.payload })));
    } catch (e) { console.error("applyReminders", e); }
  }
  return json({ results, rev: await currentRev(env), server_time: now });
}

async function handlePull(url: URL, env: Env): Promise<Response> {
  const since = Number(url.searchParams.get("since") ?? "0");
  if (!Number.isSafeInteger(since) || since < 0) return err(400, "since không hợp lệ");
  const limit = Math.min(MAX_PULL, Math.max(1, Number(url.searchParams.get("limit") ?? MAX_PULL) || MAX_PULL));
  const exclude = url.searchParams.get("exclude_device");

  // Chỉ lọc theo rev nên tận dụng chỉ mục; việc bỏ qua bản ghi của chính máy gọi làm ở bước dưới.
  const rows = await env.DB.prepare(
    "SELECT kind, id, updated_at, deleted, device_id, payload, rev FROM records WHERE rev > ?1 ORDER BY rev ASC LIMIT ?2",
  ).bind(since, limit + 1).all<PushRecord & { rev: number }>();

  const all = rows.results ?? [];
  const more = all.length > limit;
  const page = more ? all.slice(0, limit) : all;
  const nextRev = page.length > 0 ? page[page.length - 1].rev : since;
  const records = exclude ? page.filter((r) => r.device_id !== exclude) : page;
  return json({ records, rev: nextRev, more });
}

// ---------------------------------------------------------------- Nhắc việc

const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
function validEndpoint(ep: unknown, env: Env): ep is string {
  if (typeof ep !== "string" || ep.length > 600) return false;
  let u: URL;
  try { u = new URL(ep); } catch { return false; }
  if (env.ALLOW_LOCAL_PUSH === "1" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return true;
  return u.protocol === "https:" && PUSH_HOSTS.some((re) => re.test(u.hostname));
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  const text = await req.text();
  if (text.length > 20_000) return null;
  try { const v = JSON.parse(text); return v && typeof v === "object" ? (v as Record<string, unknown>) : null; } catch { return null; }
}

async function handleReminders(req: Request, url: URL, env: Env): Promise<Response | null> {
  const p = url.pathname;
  if (p === "/api/push/key" && req.method === "GET") return json({ public_key: env.VAPID_PUBLIC_KEY ?? null });

  if (p === "/api/push/status" && req.method === "GET") {
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subs").first<{ n: number }>();
    const s = await getSettings(env.DB);
    return json({ configured: !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY), subscriptions: n?.n ?? 0, settings: { tz: s.tz, digest_enabled: s.digest_enabled, digest_time: s.digest_time } });
  }

  if (p === "/api/settings") {
    if (req.method === "GET") {
      const s = await getSettings(env.DB);
      return json({ tz: s.tz, digest_enabled: s.digest_enabled, digest_time: s.digest_time });
    }
    if (req.method === "PUT") {
      const b = await readJson(req);
      if (!b) return err(400, "JSON không hợp lệ");
      const s = await getSettings(env.DB);
      const tzChanged = typeof b.tz === "string" && b.tz !== s.tz;
      if (b.tz !== undefined) { if (!validTimeZone(b.tz)) return err(400, "Múi giờ không hợp lệ"); s.tz = b.tz; }
      if (b.digest_enabled !== undefined) { if (typeof b.digest_enabled !== "boolean") return err(400, "digest_enabled phải là true/false"); s.digest_enabled = b.digest_enabled; }
      if (b.digest_time !== undefined) { if (!validTime(b.digest_time)) return err(400, "Giờ tóm tắt phải có dạng HH:MM"); s.digest_time = b.digest_time; }
      await putSettings(env.DB, s);
      if (tzChanged) await rebuildReminders(env);
      return json({ tz: s.tz, digest_enabled: s.digest_enabled, digest_time: s.digest_time });
    }
  }

  if (p === "/api/push/subscribe" && req.method === "POST") {
    const b = await readJson(req);
    const keys = (b?.keys ?? {}) as Record<string, unknown>;
    if (!b || !validEndpoint(b.endpoint, env)) return err(400, "Địa chỉ đăng ký thông báo không hợp lệ");
    if (typeof keys.p256dh !== "string" || typeof keys.auth !== "string") return err(400, "Thiếu khóa đăng ký");
    try {
      if (b64u.decode(keys.p256dh).length !== 65 || b64u.decode(keys.auth).length < 16) return err(400, "Khóa đăng ký không hợp lệ");
    } catch { return err(400, "Khóa đăng ký không hợp lệ"); }
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subs WHERE endpoint <> ?1").bind(b.endpoint).first<{ n: number }>();
    if ((count?.n ?? 0) >= 10) return err(400, "Đã có quá nhiều thiết bị đăng ký thông báo");
    await env.DB.prepare(
      "INSERT INTO push_subs(endpoint, p256dh, auth, label, created_at) VALUES(?1, ?2, ?3, ?4, ?5) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label",
    ).bind(b.endpoint, keys.p256dh, keys.auth, typeof b.label === "string" ? b.label.slice(0, 60) : null, Date.now()).run();
    // Ghi nhớ địa chỉ của chính máy chủ để làm "sub" trong VAPID, và múi giờ của thiết bị (nếu có).
    const s = await getSettings(env.DB);
    let changed = false;
    if (url.protocol === "https:" && s.origin !== url.origin) { s.origin = url.origin; changed = true; }
    const tzChanged = validTimeZone(b.tz) && b.tz !== s.tz;
    if (tzChanged) { s.tz = b.tz as string; changed = true; }
    if (changed) await putSettings(env.DB, s);
    if (tzChanged) await rebuildReminders(env);
    return json({ ok: true });
  }

  if (p === "/api/push/unsubscribe" && req.method === "POST") {
    const b = await readJson(req);
    if (!b || typeof b.endpoint !== "string") return err(400, "Thiếu endpoint");
    await env.DB.prepare("DELETE FROM push_subs WHERE endpoint = ?1").bind(b.endpoint).run();
    return json({ ok: true });
  }

  if (p === "/api/push/test" && req.method === "POST") {
    const res = await notifyAll(env, { title: "PersonalOS", body: "Thông báo thử: nếu bạn thấy dòng này thì nhắc việc đã hoạt động.", tag: "test" });
    return json(res);
  }
  return null;
}

export default {
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runScheduled(env).catch((e) => console.error("scheduled", e)));
  },

  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);

    try {
      const denied = await authenticate(req, env);
      if (denied) return denied;

      if (url.pathname === "/api/ping" && req.method === "GET") {
        return json({ ok: true, server_time: Date.now(), rev: await currentRev(env) });
      }
      if (url.pathname === "/api/push" && req.method === "POST") return await handlePush(req, env);
      if (url.pathname === "/api/pull" && req.method === "GET") return await handlePull(url, env);
      if (url.pathname.startsWith("/api/push/") || url.pathname === "/api/settings") {
        const r = await handleReminders(req, url, env);
        if (r) return r;
      }
      return err(404, "Không tìm thấy");
    } catch (e) {
      console.error(e);
      return err(500, "Lỗi máy chủ");
    }
  },
} satisfies ExportedHandler<Env>;
