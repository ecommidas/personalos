import { useCallback, useEffect, useState } from "react";
import { api, errText, type SyncStatus } from "./api";

/** Đồng bộ Kế hoạch với máy chủ Cloudflare để xem và sửa từ iPhone. Dữ liệu theo dõi hoạt động không được gửi đi. */
export default function SyncSettings({ notify }: { notify: (m: string) => void }) {
  const [st, setSt] = useState<SyncStatus | null>(null);
  const [url, setUrl] = useState("");
  const [password, setPassword] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (fillForm: boolean) => {
    try {
      const s = await api.syncStatus();
      setSt(s);
      if (fillForm) { setUrl(s.url); setEnabled(s.enabled); }
    } catch (e) { notify(errText(e)); }
  }, [notify]);

  useEffect(() => {
    load(true);
    const t = setInterval(() => load(false), 5000);
    return () => clearInterval(t);
  }, [load]);

  const save = async () => {
    setBusy(true);
    try {
      await api.saveSyncConfig(url, password || null, enabled);
      setPassword("");
      notify("Đã lưu cấu hình đồng bộ");
      await load(true);
    } catch (e) { notify(errText(e)); } finally { setBusy(false); }
  };

  const syncNow = async () => {
    setBusy(true);
    try {
      const r = await api.syncNow();
      notify(`Đồng bộ xong: đẩy ${r.pushed}, kéo ${r.pulled}`);
    } catch (e) { notify(errText(e)); } finally { setBusy(false); await load(false); }
  };

  const last = st?.last_ok_ms ? new Date(st.last_ok_ms).toLocaleString("vi-VN") : "chưa lần nào";

  return (
    <>
      <h2 className="sec">Đồng bộ Kế hoạch (iPhone)</h2>
      <p className="hint">
        Đẩy việc, việc con, chủ đề, mục tiêu và cột Bảng lên máy chủ Cloudflare của bạn để xem và sửa trên iPhone;
        thay đổi từ hai phía được gộp theo nguyên tắc bản sửa sau cùng thắng. Dữ liệu theo dõi hoạt động (tên cửa sổ, URL…) không rời khỏi máy này.
        Nên bấm “Sao lưu ngay” trước khi bật lần đầu.
      </p>
      <div className="form">
        <label className="fld">Địa chỉ máy chủ
          <input value={url} placeholder="https://personalos-sync.<tên>.workers.dev" onChange={(e) => setUrl(e.target.value)} />
        </label>
        <label className="fld">Mật khẩu đồng bộ
          <input type="password" autoComplete="off" value={password}
            placeholder={st?.has_password ? "Đã lưu — để trống nếu giữ nguyên" : "Mật khẩu đã đặt trên máy chủ"}
            onChange={(e) => setPassword(e.target.value)} />
        </label>
        <label className="fld">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> Tự đồng bộ mỗi phút
        </label>
      </div>
      <div className="actions">
        <button className="primary" disabled={busy} onClick={save}>Lưu cấu hình</button>
        <button disabled={busy || !st?.has_password || !url} onClick={syncNow}>{busy || st?.syncing ? "Đang đồng bộ…" : "Đồng bộ ngay"}</button>
      </div>
      {st && (
        <p className="hint" role="status">
          Lần thành công gần nhất: {last} · Chờ đẩy: {st.pending} bản ghi
          {st.paused && " · Tạm dừng tự đồng bộ (sai mật khẩu): lưu lại cấu hình hoặc bấm “Đồng bộ ngay”"}
          {st.last_error && <span className="down"> · {st.last_error}</span>}
        </p>
      )}
    </>
  );
}
