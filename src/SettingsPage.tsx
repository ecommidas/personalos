import { useEffect, useState } from "react";
import { api, errText, type Settings } from "./api";

const lines = (s: string) => s.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);

export default function SettingsPage({ notify }: { notify: (m: string) => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [ignore, setIgnore] = useState("");
  const [browsers, setBrowsers] = useState("");

  useEffect(() => {
    api.settings().then((v) => { setS(v); setIgnore(v.ignore_apps.join("\n")); setBrowsers(v.browser_apps.join("\n")); });
  }, []);

  if (!s) return <section className="panel"><p className="empty">…</p></section>;
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Math.max(1, Number(e.target.value) || 1) });

  const save = async () => {
    try {
      await api.saveSettings({ ...s, ignore_apps: lines(ignore), browser_apps: lines(browsers) });
      notify("Đã lưu cài đặt. Thoát PersonalOS (Exit ở khay) rồi mở lại để áp dụng.");
    } catch (e) {
      notify(errText(e));
    }
  };

  return (
    <section className="panel">
      <h2>Cài đặt</h2>
      <p className="hint">Các thay đổi áp dụng sau khi thoát (Exit ở khay hệ thống) và mở lại PersonalOS.</p>
      <div className="grid-form">
        <label>Thời gian không thao tác coi là idle (giây)
          <input type="number" min={10} value={s.idle_timeout_secs} onChange={num("idle_timeout_secs")} />
        </label>
        <label>Nối các đoạn liên tiếp của cùng một URL nếu cách nhau (giây)
          <input type="number" min={1} value={s.merge_gap_secs} onChange={num("merge_gap_secs")} />
        </label>
        <label>Chu kỳ đọc lại URL trình duyệt (giây)
          <input type="number" min={1} value={s.url_refresh_secs} onChange={num("url_refresh_secs")} />
        </label>
        <label>Cách lưu URL
          <select value={s.url_mode} onChange={(e) => setS({ ...s, url_mode: e.target.value })}>
            <option value="path">Tên miền + đường dẫn (bỏ phần sau ?)</option>
            <option value="domain">Chỉ tên miền</option>
          </select>
        </label>
        <label>Ứng dụng không ghi nhận (mỗi dòng một tên tiến trình)
          <textarea rows={4} value={ignore} onChange={(e) => setIgnore(e.target.value)} />
        </label>
        <label>Trình duyệt đã biết (mỗi dòng một tên tiến trình; trình duyệt khác được tự nhận diện)
          <textarea rows={4} value={browsers} onChange={(e) => setBrowsers(e.target.value)} />
        </label>
      </div>
      <div className="actions"><button className="primary" onClick={save}>Lưu cài đặt</button></div>
    </section>
  );
}
