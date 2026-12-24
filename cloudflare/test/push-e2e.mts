// Kiểm tra nhắc việc từ đầu đến cuối với một "dịch vụ push giả" tự giải mã thông báo theo RFC 8291 và kiểm tra chữ ký VAPID.
// Cần Worker chạy bằng: wrangler dev --local --test-scheduled, với .dev.vars có VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, ALLOW_LOCAL_PUSH=1.
//   npx tsx test/push-e2e.mts <URL> <MẬT_KHẨU> <VAPID_PUBLIC_KEY>
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

const [base, pw, vapidPub] = process.argv.slice(2);
let failed = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "OK  " : "LỖI"} ${name}${ok ? "" : " " + extra}`); if (!ok) failed++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ---- Thiết bị giả: khóa đăng ký ----
const ua = crypto.createECDH("prime256v1");
ua.generateKeys();
const uaPub = ua.getPublicKey();
const authSecret = crypto.randomBytes(16);

function decrypt(body: Buffer): string {
  const salt = body.subarray(0, 16);
  const rs = body.readUInt32BE(16);
  const idlen = body[20];
  const asPub = body.subarray(21, 21 + idlen);
  const cipher = body.subarray(21 + idlen);
  if (rs !== 4096 || idlen !== 65) throw new Error("tiêu đề aes128gcm sai");
  const ecdh = ua.computeSecret(asPub);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", ecdh, authSecret, Buffer.concat([Buffer.from("WebPush: info\0"), uaPub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const pt = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  let i = pt.length - 1;
  while (i >= 0 && pt[i] === 0) i--;
  if (pt[i] !== 2) throw new Error("thiếu dấu phân cách đệm");
  return pt.subarray(0, i).toString("utf8");
}

function verifyVapid(header: string, origin: string): string | null {
  const m = /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/.exec(header);
  if (!m) return "định dạng Authorization sai";
  if (m[4] !== vapidPub) return "khóa công khai k không khớp";
  const pub = Buffer.from(vapidPub, "base64url");
  const key = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33, 65).toString("base64url") }, format: "jwk" });
  const ok = crypto.verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(m[3], "base64url"));
  if (!ok) return "chữ ký JWT sai";
  const head = JSON.parse(Buffer.from(m[1], "base64url").toString());
  const claims = JSON.parse(Buffer.from(m[2], "base64url").toString());
  if (head.alg !== "ES256" || head.typ !== "JWT") return "tiêu đề JWT sai";
  if (claims.aud !== origin) return `aud sai: ${claims.aud}`;
  const now = Date.now() / 1000;
  if (!(claims.exp > now && claims.exp <= now + 24 * 3600)) return "exp ngoài khoảng cho phép";
  if (typeof claims.sub !== "string" || !/^(mailto:|https:)/.test(claims.sub)) return `sub sai: ${claims.sub}`;
  return null;
}

type Got = { path: string; payload: { title: string; body: string; tag?: string; url?: string } };
const got: Got[] = [];
const problems: string[] = [];
const server = http.createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const bad = verifyVapid(String(req.headers.authorization ?? ""), origin);
    if (bad) problems.push(bad);
    if (req.headers["content-encoding"] !== "aes128gcm") problems.push("thiếu Content-Encoding: aes128gcm");
    if (!/^\d+$/.test(String(req.headers.ttl ?? ""))) problems.push("thiếu TTL");
    if (req.url === "/push/gone") { res.statusCode = 410; res.end(); return; }
    try { got.push({ path: req.url ?? "", payload: JSON.parse(decrypt(Buffer.concat(chunks))) }); res.statusCode = 201; } catch (e) { problems.push(`giải mã lỗi: ${e}`); res.statusCode = 400; }
    res.end();
  });
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as AddressInfo).port;
const endpoint = `http://127.0.0.1:${port}/push/device1`;

const call = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, { method, headers: { authorization: `Bearer ${pw}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => null) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
};
const cron = async () => {
  for (const p of ["/cdn-cgi/handler/scheduled?cron=*+*+*+*+*", "/__scheduled?cron=*+*+*+*+*"]) {
    const r = await fetch(base + p);
    if (r.status === 200) { await sleep(700); return; }
  }
  throw new Error("không kích hoạt được cron (cần wrangler dev --test-scheduled)");
};

// Giờ Hà Nội cách đây `minAgo` phút (HH:MM) và ngày Hà Nội hôm nay
const TZ = "Asia/Ho_Chi_Minh";
const parts = (ms: number) => { const p: Record<string, string> = {}; for (const x of new Intl.DateTimeFormat("en-CA", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms))) p[x.type] = x.value; return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}`, minutes: Number(p.hour) * 60 + Number(p.minute) }; };
const nowP = () => parts(Date.now());
const agoHM = (min: number) => parts(Date.now() - min * 60_000).hm;
const aheadHM = (min: number) => parts(Date.now() + min * 60_000).hm;

let seq = 0;
const taskRec = (id: string, fields: Record<string, unknown>, deleted = 0, t = Date.now() + ++seq) => ({
  kind: "task", id, updated_at: t, deleted, device_id: "push-test",
  payload: JSON.stringify({ title: id, est_minutes: 30, planned_date: "", start_date: "", due_date: "", status: "todo", section: "", done: 0, ...fields }),
});
const pushRecs = async (...recs: unknown[]) => { const r = await call("POST", "/api/push", { records: recs }); return r.data?.results?.map((x: { status: string }) => x.status); };

// ---- Cấu hình và đăng ký ----
check("khóa công khai VAPID có trên máy chủ", (await call("GET", "/api/push/key")).data?.public_key === vapidPub);
check("đăng ký bị từ chối với địa chỉ ngoài danh sách push", (await call("POST", "/api/push/subscribe", { endpoint: "https://evil.example.com/x", keys: { p256dh: uaPub.toString("base64url"), auth: authSecret.toString("base64url") } })).status === 400);
check("đăng ký bị từ chối với khóa sai độ dài", (await call("POST", "/api/push/subscribe", { endpoint, keys: { p256dh: "abc", auth: "def" } })).status === 400);
const sub = await call("POST", "/api/push/subscribe", { endpoint, keys: { p256dh: uaPub.toString("base64url"), auth: authSecret.toString("base64url") }, tz: TZ, label: "iPhone thử" });
check("đăng ký thiết bị", sub.status === 200, JSON.stringify(sub));
const st = await call("GET", "/api/push/status");
check("trạng thái: đã cấu hình, 1 thiết bị", st.data?.configured === true && st.data?.subscriptions === 1, JSON.stringify(st.data));

// ---- Thông báo thử: kiểm tra mã hóa và chữ ký ----
const test = await call("POST", "/api/push/test");
check("gửi thử: 1 thiết bị nhận", test.data?.delivered === 1 && test.data?.failures?.length === 0, JSON.stringify(test.data));
check("nội dung giải mã đúng", got.at(-1)?.payload.title === "PersonalOS" && /Thông báo thử/.test(got.at(-1)?.payload.body ?? ""), JSON.stringify(got.at(-1)));
check("chữ ký VAPID, mã hóa aes128gcm và TTL đều hợp lệ", problems.length === 0, problems.join("; "));

// ---- Nhắc việc theo giờ ----
const today = nowP().date;
const r1 = await pushRecs(
  taskRec("nhac-den-gio", { title: "Họp với khách", due_date: today, remind_time: agoHM(2) }),
  taskRec("nhac-chua-den", { title: "Việc buổi tối", planned_date: today, remind_time: aheadHM(180) }),
  taskRec("nhac-da-xong", { title: "Đã xong rồi", due_date: today, remind_time: agoHM(2), done: 1, status: "done" }),
  taskRec("nhac-qua-cu", { title: "Quá giờ lâu", due_date: today, remind_time: agoHM(60) }),
  taskRec("nhac-khong-gio", { title: "Không có giờ nhắc", due_date: today }),
  taskRec("nhac-ngay-mai", { title: "Ngày mai", due_date: parts(Date.now() + 86_400_000).date, remind_time: agoHM(2) }),
);
check("đẩy 6 việc lên máy chủ", JSON.stringify(r1) === JSON.stringify(Array(6).fill("accepted")), JSON.stringify(r1));
const before = got.length;
await cron();
const fired = got.slice(before);
check("đến giờ: chỉ việc đến giờ được nhắc", fired.length === 1 && fired[0].payload.title === "Họp với khách" && fired[0].payload.body === "Đến hạn hôm nay" && fired[0].payload.tag === "task-nhac-den-gio", JSON.stringify(fired));
check("chữ ký VAPID vẫn hợp lệ ở lần gửi này", problems.length === 0, problems.join("; "));
await cron();
check("chạy lại cron không nhắc lặp", got.length === before + 1);

// Lên lịch (không có hạn) cho nội dung "Lên lịch hôm nay"; dời giờ → nhắc lại; xóa → không nhắc
await pushRecs(taskRec("nhac-den-gio", { title: "Họp với khách", due_date: today, remind_time: aheadHM(240) }));
await cron();
check("dời giờ nhắc sang sau: chưa nhắc lại", got.length === before + 1);
await pushRecs(taskRec("nhac-den-gio", { title: "Họp với khách (dời)", due_date: today, remind_time: agoHM(1) }));
await cron();
check("dời giờ nhắc về quá khứ gần: nhắc lại với tên mới", got.length === before + 2 && got.at(-1)?.payload.title === "Họp với khách (dời)");
await pushRecs(taskRec("nhac-xoa", { title: "Sẽ bị xóa", planned_date: today, remind_time: agoHM(1) }));
await pushRecs(taskRec("nhac-xoa", { title: "Sẽ bị xóa", planned_date: today, remind_time: agoHM(1) }, 1));
await cron();
check("việc bị xóa trước giờ nhắc: không nhắc", got.length === before + 2);
await pushRecs(taskRec("nhac-lich", { title: "Chỉ có ngày lên lịch", planned_date: today, remind_time: agoHM(1) }));
await cron();
check("việc chỉ có ngày lên lịch: nội dung 'Lên lịch hôm nay'", got.length === before + 3 && got.at(-1)?.payload.body === "Lên lịch hôm nay", JSON.stringify(got.at(-1)));

// ---- Bản tóm tắt buổi sáng ----
const np = nowP();
const target = Math.max(0, np.minutes - 5);
const digestTime = `${String(Math.floor(target / 60)).padStart(2, "0")}:${String(target % 60).padStart(2, "0")}`;
check("cài tóm tắt buổi sáng", (await call("PUT", "/api/settings", { digest_enabled: true, digest_time: digestTime })).status === 200);
check("cài đặt sai bị từ chối", (await call("PUT", "/api/settings", { digest_time: "25:99" })).status === 400 && (await call("PUT", "/api/settings", { tz: "Mars/Olympus" })).status === 400);
const b2 = got.length;
await cron();
const dg = got.slice(b2);
check("tóm tắt gửi đúng một lần với số việc hôm nay", dg.length === 1 && /^Hôm nay có \d+ việc$/.test(dg[0].payload.title) && dg[0].payload.tag === "digest", JSON.stringify(dg));
await cron();
check("tóm tắt không gửi lặp trong ngày", got.length === b2 + 1);

// ---- Thiết bị không còn nhận (410) bị xóa ----
await call("POST", "/api/push/subscribe", { endpoint: `http://127.0.0.1:${port}/push/gone`, keys: { p256dh: uaPub.toString("base64url"), auth: authSecret.toString("base64url") } });
const t2 = await call("POST", "/api/push/test");
check("thiết bị trả 410 bị xóa, thiết bị còn lại vẫn nhận", t2.data?.delivered === 1 && (await call("GET", "/api/push/status")).data?.subscriptions === 1, JSON.stringify(t2.data));

// ---- Hủy đăng ký ----
await call("POST", "/api/push/unsubscribe", { endpoint });
const t3 = await call("POST", "/api/push/test");
check("hủy đăng ký: không còn thiết bị nào", t3.data?.subs === 0 && t3.data?.delivered === 0, JSON.stringify(t3.data));

server.close();
console.log(failed === 0 ? "\nPhần nhắc việc đạt." : `\n${failed} kiểm tra lỗi.`);
process.exit(failed === 0 ? 0 : 1);
