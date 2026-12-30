// End-to-end hai chiều thật: Worker -> Windows SQLite -> Worker.
// Yêu cầu: Node.js, Python 3, PersonalOS Windows đang chạy và đã cấu hình Sync.
// Chạy PowerShell:
//   $env:SYNC_PASSWORD = 'mật_khẩu_sync'
//   node test/schedule-session-pc-e2e.mjs http://127.0.0.1:8787 'C:\duong-dan\data\personalos.db'
// Mật khẩu chỉ lấy từ biến môi trường, không ghi vào file hay log.
import { spawnSync } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const BASE = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const DB = process.argv[3] ?? "";
const PASS = process.env.SYNC_PASSWORD ?? "";
const rl = createInterface({ input: stdin, output: stdout });
let failed = false;
const say = (name, ok, extra = "") => {
  console.log((ok ? "OK  " : "LỖI") + name + (ok ? "" : " — " + extra));
  if (!ok) failed = true;
};
const pause = async (message) => {
  await rl.question("\n" + message + "\nNhấn Enter sau khi đã bấm “Đồng bộ ngay” trong PersonalOS... ");
};
const py = (action, ...args) => {
  const code = String.raw`
import json, sqlite3, sys
db, action, *args = sys.argv[1:]
con = sqlite3.connect(db, timeout=10)
con.row_factory = sqlite3.Row
try:
    if action == "inspect":
        tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        required = {"tasks","schedule_sessions","schedule_session_tasks","sync_meta"}
        if not required.issubset(tables): raise RuntimeError("DB thiếu bảng: " + ", ".join(sorted(required-tables)))
        row = con.execute("SELECT id,title FROM tasks WHERE deleted=0 AND done=0 ORDER BY updated_at DESC LIMIT 1").fetchone()
        if not row: raise RuntimeError("Không có Project Task đang mở để làm task tham chiếu test")
        print(json.dumps(dict(row), ensure_ascii=False))
    elif action == "get":
        row = con.execute("SELECT id,day,start_time,end_time,duration_minutes,source,locked,deleted,updated_at FROM schedule_sessions WHERE id=?", (args[0],)).fetchone()
        print(json.dumps(dict(row) if row else None))
    elif action == "mutate":
        sid, stamp = args
        cur = con.execute("UPDATE schedule_sessions SET start_time='15:00',end_time='15:30',duration_minutes=30,source='manual',locked=1,updated_at=? WHERE id=? AND deleted=0", (int(stamp),sid))
        con.commit()
        if cur.rowcount != 1: raise RuntimeError("Không tìm thấy Schedule Session test để sửa")
        print("ok")
    else: raise RuntimeError("Unknown action")
finally:
    con.close()
`;
  let r = spawnSync("py", ["-3", "-c", code, DB, action, ...args], { encoding: "utf8", windowsHide: true });
  if (r.error || r.status !== 0) {
    r = spawnSync("python", ["-c", code, DB, action, ...args], { encoding: "utf8", windowsHide: true });
  }
  if (r.status !== 0) throw new Error((r.stderr || r.stdout || String(r.error)).trim());
  return JSON.parse(r.stdout.trim());
};
const call = async (method, path, body) => {
  const res = await fetch(BASE + path, {
    method, headers: { authorization: "Bearer " + PASS, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(method + " " + path + ": HTTP " + res.status + " " + JSON.stringify(data));
  return data;
};
const waitFor = async (label, predicate, sessionId, timeoutMs = 120_000) => {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const value = py("get", sessionId);
    if (predicate(value)) { say(label, true); return value; }
    await new Promise(r => setTimeout(r, 2000));
  }
  const last = py("get", sessionId);
  say(label, false, "hết thời gian; SQLite: " + JSON.stringify(last));
  throw new Error("Windows chưa nhận được dữ liệu đồng bộ");
};

const sessionId = "pc-e2e-" + Date.now() + "-" + Math.random().toString(36).slice(2,8);
try {
  if (!DB || !PASS) throw new Error("Thiếu đường dẫn SQLite hoặc biến môi trường SYNC_PASSWORD.");
  const ping = await call("GET", "/api/ping");
  say("Worker localhost truy cập được và xác thực thành công", ping.ok === true);
  const baseRev = ping.rev ?? 0;
  const task = py("inspect");
  say("SQLite đúng schema và có Project Task tham chiếu", !!task.id, task.title);
  console.log("\nTask dùng cho test: " + task.title + " (" + task.id + ")");
  const day = new Date(Date.now() + 86_400_000).toISOString().slice(0,10);
  const created = Date.now();
  const payload = {
    task_id: task.id, day, start_time: "09:00", end_time: "09:30", duration_minutes: 30,
    source: "scheduler", locked: 0, created_at: created,
    allocations: [{ task_id: task.id, minutes: 30 }],
  };
  let pushed = await call("POST", "/api/push", { records: [{
    kind: "schedule_session", id: sessionId, updated_at: created, deleted: 0,
    device_id: "mobile-e2e", payload: JSON.stringify(payload),
  }]});
  say("Worker nhận Schedule Session giả lập từ Mobile", pushed.results?.[0]?.status === "accepted", JSON.stringify(pushed));
  await pause("BƯỚC 1/4 — Windows kéo Schedule Session mới từ Worker.");
  await waitFor("Windows đã ghi Schedule Session vào SQLite", x =>
    x?.id === sessionId && x.start_time === "09:00" && x.deleted === 0, sessionId);

  const remoteStamp = Date.now() + 2000;
  payload.start_time = "10:00"; payload.end_time = "10:30";
  payload.source = "manual"; payload.locked = 1;
  pushed = await call("POST", "/api/push", { records: [{
    kind: "schedule_session", id: sessionId, updated_at: remoteStamp, deleted: 0,
    device_id: "mobile-e2e", payload: JSON.stringify(payload),
  }]});
  say("Worker nhận bản sửa giờ và khóa từ Mobile", pushed.results?.[0]?.status === "accepted", JSON.stringify(pushed));
  await pause("BƯỚC 2/4 — Windows kéo bản sửa giờ/locked từ Worker.");
  await waitFor("Windows SQLite nhận đúng giờ mới và locked=1", x =>
    x?.start_time === "10:00" && x?.end_time === "10:30" && x?.locked === 1, sessionId);

  const localStamp = Date.now() + 4000;
  py("mutate", sessionId, String(localStamp));
  await pause("BƯỚC 3/4 — Windows đẩy chỉnh sửa cục bộ (15:00–15:30) lên Worker.");
  const until = Date.now() + 120_000;
  let serverRecord;
  while (Date.now() < until) {
    const pulled = await call("GET", "/api/pull?since=" + baseRev + "&limit=200");
    serverRecord = pulled.records?.find(r => r.kind === "schedule_session" && r.id === sessionId);
    let p = null;
    try { p = JSON.parse(serverRecord?.payload ?? "null"); } catch {}
    if (serverRecord?.updated_at >= localStamp && p?.start_time === "15:00" && p?.locked === 1) break;
    await new Promise(r => setTimeout(r, 2000));
  }
  let sentPayload = null;
  try { sentPayload = JSON.parse(serverRecord?.payload ?? "null"); } catch {}
  say("Worker nhận chỉnh sửa từ SQLite Windows (15:00–15:30)",
    !!serverRecord && serverRecord.updated_at >= localStamp && sentPayload?.start_time === "15:00" &&
    sentPayload?.end_time === "15:30" && sentPayload?.locked === 1, JSON.stringify(serverRecord));

  const tombstoneStamp = Date.now() + 6000;
  await call("POST", "/api/push", { records: [{
    kind: "schedule_session", id: sessionId, updated_at: tombstoneStamp, deleted: 1,
    device_id: "mobile-e2e", payload: JSON.stringify(payload),
  }]});
  await pause("BƯỚC 4/4 — Windows kéo tombstone xóa Schedule Session test.");
  await waitFor("Windows áp dụng tombstone (deleted=1)", x => x?.deleted === 1, sessionId);
  console.log("\nHoàn tất. Test record ID: " + sessionId);
  console.log("Bản ghi test đã được đánh dấu xóa trên Worker và Windows.");
} catch (e) {
  say("Bài kiểm thử hai chiều", false, e?.message ?? String(e));
  console.error(e);
  console.log("ID test để xử lý thủ công nếu cần: " + sessionId);
} finally {
  rl.close();
}
if (failed) process.exitCode = 1;
