/**
 * Máy chủ đồng bộ Kế hoạch của PersonalOS (Cloudflare Worker + D1).
 * Định dạng bản ghi và luật xung đột: docs/SYNC.md. Máy chủ không đọc `payload`.
 *
 * Đăng nhập: gửi `Authorization: Bearer <SYNC_PASSWORD>`. Chỉ một người dùng.
 *   GET  /api/ping            -> { ok, server_time, rev }
 *   POST /api/push            -> đẩy tối đa 100 bản ghi; bản sửa sau cùng thắng
 *   GET  /api/pull?since=N    -> kéo bản ghi có rev > N (tối đa 200 mỗi lần)
 */

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  SYNC_PASSWORD: string;
}

const KINDS = new Set(["task", "task_item", "category", "goal", "setting"]);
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

export default {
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
      return err(404, "Không tìm thấy");
    } catch (e) {
      console.error(e);
      return err(500, "Lỗi máy chủ");
    }
  },
} satisfies ExportedHandler<Env>;
