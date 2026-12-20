// Kiểm tra nhanh máy chủ đồng bộ: node test/smoke.mjs <URL> <MẬT_KHẨU>
// (hoặc đặt BASE_URL và SYNC_PASSWORD). Ghi vài bản ghi kind "setting" có id bắt đầu bằng "smoke-"
// rồi đánh dấu đã xóa; máy khách PC bỏ qua các khóa setting lạ.
const BASE = (process.argv[2] ?? process.env.BASE_URL ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const PASS = process.argv[3] ?? process.env.SYNC_PASSWORD ?? "";
let failed = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "OK  " : "LỖI"} ${name}${ok ? "" : " " + extra}`); if (!ok) failed++; };

const call = async (method, path, body, pass = PASS) => {
  const res = await fetch(BASE + path, {
    method,
    headers: { authorization: `Bearer ${pass}`, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
};
const rec = (id, updated_at, device_id, payload, deleted = 0) => ({ kind: "setting", id, updated_at, deleted, device_id, payload });

const id = `smoke-${Math.random().toString(36).slice(2, 10)}`;
const t = Date.now();

const ping = await call("GET", "/api/ping");
check("ping", ping.status === 200 && ping.data?.ok === true, JSON.stringify(ping));
const rev0 = ping.data?.rev ?? 0;

check("sai mật khẩu bị từ chối", (await call("GET", "/api/ping", null, "sai-mat-khau-xyz")).status === 401);

let r = await call("POST", "/api/push", { records: [rec(id, t, "dev-a", '{"v":1}')] });
check("đẩy bản ghi mới được nhận", r.data?.results?.[0]?.status === "accepted", JSON.stringify(r.data));

r = await call("POST", "/api/push", { records: [rec(id, t - 5000, "dev-b", '{"v":"cũ"}')] });
check("bản cũ hơn bị bỏ qua", r.data?.results?.[0]?.status === "ignored", JSON.stringify(r.data));

r = await call("POST", "/api/push", { records: [rec(id, t, "dev-a", '{"v":1}')] });
check("gửi lại y hệt không đổi gì", r.data?.results?.[0]?.status === "ignored", JSON.stringify(r.data));

r = await call("POST", "/api/push", { records: [rec(id, t, "dev-b", '{"v":"hòa"}')] });
check("cùng thời điểm: device_id lớn hơn thắng", r.data?.results?.[0]?.status === "accepted", JSON.stringify(r.data));

r = await call("POST", "/api/push", { records: [rec(id, t + 1000, "dev-a", '{"v":2}')] });
check("bản mới hơn thắng", r.data?.results?.[0]?.status === "accepted", JSON.stringify(r.data));

r = await call("POST", "/api/push", { records: [
  { kind: "khong-co", id: "x", updated_at: t, deleted: 0, device_id: "d", payload: "{}" },
  rec("smoke-future", t + 3_600_000, "dev-a", "{}"),
  rec("smoke-bad-deleted", t, "dev-a", "{}", 2),
] });
check("bản ghi sai/ở tương lai bị từ chối", r.data?.results?.every((x) => x.status === "invalid"), JSON.stringify(r.data));

let p = await call("GET", `/api/pull?since=${rev0}`);
const mine = (p.data?.records ?? []).filter((x) => x.id === id);
check("kéo về đúng 1 bản ghi, là bản thắng", mine.length === 1 && mine[0].payload === '{"v":2}' && mine[0].device_id === "dev-a", JSON.stringify(p.data));
check("kéo có rev tăng", (p.data?.rev ?? 0) > rev0);

p = await call("GET", `/api/pull?since=${rev0}&exclude_device=dev-a`);
check("exclude_device bỏ bản của chính máy", !(p.data?.records ?? []).some((x) => x.id === id), JSON.stringify(p.data));

for (let i = 0; i < 3; i++) await call("POST", "/api/push", { records: [rec(`smoke-page-${id}-${i}`, t + 10 + i, "dev-a", "{}")] });
p = await call("GET", `/api/pull?since=${rev0}&limit=2`);
check("phân trang: limit=2 có more=true", p.data?.records?.length === 2 && p.data?.more === true, JSON.stringify(p.data));

await call("POST", "/api/push", { records: [rec(id, t + 2000, "dev-a", "{}", 1)] });
p = await call("GET", `/api/pull?since=${rev0}&limit=200`);
const del = (p.data?.records ?? []).find((x) => x.id === id);
check("bản xóa (tombstone) được kéo về", del?.deleted === 1, JSON.stringify(del));
for (let i = 0; i < 3; i++) await call("POST", "/api/push", { records: [rec(`smoke-page-${id}-${i}`, t + 100 + i, "dev-a", "{}", 1)] });

console.log(failed === 0 ? "\nTất cả kiểm tra đạt." : `\n${failed} kiểm tra lỗi.`);
process.exit(failed === 0 ? 0 : 1);
