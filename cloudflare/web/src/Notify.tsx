import { useCallback, useEffect, useState } from "react";
import type { Store } from "./store";

type Status = { configured: boolean; subscriptions: number; settings: { tz: string; digest_enabled: boolean; digest_time: string } };

const supported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const standalone = () => (navigator as Navigator & { standalone?: boolean }).standalone === true || window.matchMedia("(display-mode: standalone)").matches;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

function keyBytes(b64u: string): Uint8Array {
  const p = b64u.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64u.length % 4)) % 4);
  const bin = atob(p);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Bật/tắt thông báo nhắc việc trên thiết bị này và cài bản tóm tắt buổi sáng. */
export default function Notify({ store }: { store: Store }) {
  const [st, setSt] = useState<Status | null>(null);
  const [mine, setMine] = useState(false); // thiết bị này đã đăng ký
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const perm = supported() ? Notification.permission : "denied";

  const load = useCallback(async () => {
    try {
      setSt(await store.request("GET", "/api/push/status"));
      if (supported()) {
        const reg = await navigator.serviceWorker.ready;
        setMine((await reg.pushManager.getSubscription()) !== null);
      }
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
  }, [store]);
  useEffect(() => { void load(); }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg("");
    try { await fn(); await load(); } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };

  const enable = () => run(async () => {
    const p = await Notification.requestPermission();
    if (p !== "granted") throw new Error("Bạn chưa cho phép thông báo. Vào Cài đặt iPhone → Thông báo → Kế hoạch để bật.");
    const { public_key } = await store.request("GET", "/api/push/key");
    if (!public_key) throw new Error("Máy chủ chưa cấu hình khóa VAPID (xem README, phần Nhắc việc).");
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(public_key).buffer as ArrayBuffer }));
    await store.request("POST", "/api/push/subscribe", { ...sub.toJSON(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, label: isIOS() ? "iPhone" : "Trình duyệt" });
    setMsg("Đã bật thông báo trên thiết bị này.");
  });

  const disable = () => run(async () => {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) { await store.request("POST", "/api/push/unsubscribe", { endpoint: sub.endpoint }); await sub.unsubscribe(); }
    setMsg("Đã tắt thông báo trên thiết bị này.");
  });

  const test = () => run(async () => {
    const r = await store.request("POST", "/api/push/test");
    setMsg(r.delivered > 0 ? "Đã gửi thông báo thử, kiểm tra màn hình khóa." : `Gửi không được: ${r.failures?.[0]?.detail || r.failures?.[0]?.status || "chưa có thiết bị nào đăng ký"}`);
  });

  const saveDigest = (patch: Partial<Status["settings"]>) => run(async () => {
    await store.request("PUT", "/api/settings", patch);
  });

  if (!supported() || (isIOS() && !standalone())) {
    return (
      <div className="notify">
        <b>Thông báo nhắc việc</b>
        <p className="hint">
          {isIOS() && !standalone()
            ? "Để nhận thông báo trên iPhone (iOS 16.4 trở lên): mở trang này bằng Safari, bấm Chia sẻ → Thêm vào Màn hình chính, mở ứng dụng từ biểu tượng vừa tạo rồi vào Menu → Thông báo."
            : "Trình duyệt này không hỗ trợ thông báo đẩy."}
        </p>
      </div>
    );
  }

  return (
    <div className="notify">
      <b>Thông báo nhắc việc</b>
      {st && !st.configured && <p className="err">Máy chủ chưa có khóa VAPID nên chưa gửi được thông báo (xem README, phần Nhắc việc).</p>}
      {perm === "denied" && <p className="hint">Thông báo đang bị chặn. Vào Cài đặt iPhone → Thông báo → Kế hoạch để cho phép.</p>}
      {st && <p className="hint">Thiết bị đã đăng ký trên máy chủ: {st.subscriptions}/10.</p>}
      <div className="row2">
        {mine ? <button className="opt bad" disabled={busy} onClick={disable}><span>Tắt trên thiết bị này</span></button>
              : <button className="opt on" disabled={busy || perm === "denied" || (st !== null && !st.configured)} onClick={enable}><span>Bật thông báo</span></button>}
        {mine && <button className="opt" disabled={busy} onClick={test}><span>Gửi thử</span></button>}
      </div>
      <p className="hint">Chỉ Project Task có “Nhắc lúc” mới gửi push notification vào ngày hạn (hoặc ngày lên lịch). Daily chỉ liên kết và không tạo thông báo riêng.</p>
      {st && (
        <div className="digest">
          <label className="chk">
            <input type="checkbox" checked={st.settings.digest_enabled} disabled={busy} onChange={(e) => saveDigest({ digest_enabled: e.target.checked })} />
            Tóm tắt việc hôm nay mỗi sáng
          </label>
          {st.settings.digest_enabled && (
            <label className="custom">lúc <input type="time" value={st.settings.digest_time} disabled={busy} aria-label="Giờ tóm tắt" onChange={(e) => e.target.value && saveDigest({ digest_time: e.target.value })} /></label>
          )}
          <small className="hint">Múi giờ: {st.settings.tz}</small>
        </div>
      )}
      {msg && <p className="hint" role="status">{msg}</p>}
    </div>
  );
}
