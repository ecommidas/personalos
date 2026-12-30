import SyncSettings from "./SyncSettings";
import AvailabilityPage from "./AvailabilityPage";
import PaletteSettings from "../shared/PaletteSettings";
import { desktopPaletteSource } from "./paletteSource";
import { useEffect, useState } from "react";
import { api, errText, type Settings } from "./api";

type Tab = "general" | "ai" | "availability" | "colors";
const lines = (s: string) => s.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);

export default function SettingsPage({ notify }: { notify: (m: string) => void }) {
  const [s, setS] = useState<Settings | null>(null);
  const [ignore, setIgnore] = useState("");
  const [browsers, setBrowsers] = useState("");
  const [tab, setTab] = useState<Tab>("general");
  const [diag, setDiag] = useState<string | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);

  useEffect(() => {
    api.settings().then((v) => { setS(v); setIgnore(v.ignore_apps.join("\n")); setBrowsers(v.browser_apps.join("\n")); });
  }, []);

  if (!s) return <section className="panel"><p className="empty">…</p></section>;
  const num = (k: keyof Settings) => (e: React.ChangeEvent<HTMLInputElement>) => setS({ ...s, [k]: Math.max(1, Number(e.target.value) || 1) });

  const save = async (silent = false) => {
    try {
      await api.saveSettings({ ...s, ignore_apps: lines(ignore), browser_apps: lines(browsers) });
      if (!silent) notify("Đã lưu. Phần AI áp dụng ngay; các mục khác cần thoát (Exit ở khay) và mở lại PersonalOS.");
      return true;
    } catch (e) {
      notify(errText(e));
      return false;
    }
  };

  const test = async () => {
    if (!(await save(true))) return;
    try {
      notify(await api.aiTest());
    } catch (e) {
      notify(errText(e));
    }
  };

  const preset = (base: string, model: string, key = s.ai_api_key) => setS({ ...s, ai_base_url: base, ai_model: model, ai_api_key: key });

  return (
    <section className="panel">
      <h2>Cài đặt</h2>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "general"} className={tab === "general" ? "tab on" : "tab"} onClick={() => setTab("general")}>Chung</button>
        <button role="tab" aria-selected={tab === "ai"} className={tab === "ai" ? "tab on" : "tab"} onClick={() => setTab("ai")}>
          AI phân loại{s.ai_enabled ? " (đang bật)" : ""}
        </button>
        <button role="tab" aria-selected={tab === "availability"} className={tab === "availability" ? "tab on" : "tab"} onClick={() => setTab("availability")}>Lịch sinh hoạt</button>
        <button role="tab" aria-selected={tab === "colors"} className={tab === "colors" ? "tab on" : "tab"} onClick={() => setTab("colors")}>Bảng màu</button>
      </div>
      {tab === "general" && (<>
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
      <div className="actions"><button className="primary" onClick={() => save()}>Lưu cài đặt</button></div>

      <h2 className="sec">Chẩn đoán đọc URL trình duyệt</h2>
      <p className="hint">
        Mở Chrome (hoặc Edge/Brave) với vài trang bất kỳ rồi bấm nút. PersonalOS thử đọc ô địa chỉ của từng cửa sổ trình duyệt đang mở và báo cáo chi tiết;
        nếu URL không hiện trong LOG, hãy sao chép báo cáo này gửi lại để xác định nguyên nhân. Báo cáo có thể chứa tiêu đề và địa chỉ các trang bạn đang mở.
      </p>
      <div className="actions">
        <button disabled={diagBusy} onClick={async () => {
          setDiagBusy(true);
          try { setDiag(await api.diagnoseUrls()); } catch (e) { notify(errText(e)); } finally { setDiagBusy(false); }
        }}>{diagBusy ? "Đang kiểm tra…" : "Chẩn đoán đọc URL"}</button>
        {diag && <button onClick={() => navigator.clipboard.writeText(diag).then(() => notify("Đã sao chép báo cáo"))}>Sao chép báo cáo</button>}
      </div>
      {diag && <pre className="raw">{diag}</pre>}

      <h2 className="sec">Sao lưu dữ liệu</h2>
      <p className="hint">
        Tạo một bản sao toàn bộ dữ liệu (kế hoạch, theo dõi, quy tắc) trong thư mục <code>backups</code> cạnh dữ liệu của PersonalOS; giữ 10 bản mới nhất.
        Nên sao lưu trước khi bật đồng bộ hoặc cập nhật phiên bản.
      </p>
      <div className="actions">
        <button onClick={async () => {
          try { notify(`Đã sao lưu: ${await api.backupDatabase()}`); } catch (e) { notify(errText(e)); }
        }}>Sao lưu ngay</button>
      </div>

      <SyncSettings notify={notify} />
      </>)}

      {tab === "availability" && <AvailabilityPage notify={notify} />}
      {tab === "colors" && <PaletteSettings source={desktopPaletteSource} notify={notify} />}

      {tab === "ai" && (<>
      <h2 className="sec">AI phân loại (tùy chọn)</h2>
      <p className="hint">
        Quy tắc luôn chạy trước. Chỉ các website/ứng dụng <b>chưa khớp quy tắc nào</b> mới có thể được hỏi AI, mỗi mục hỏi một lần rồi lưu lại.
        Kết quả chỉ là <b>gợi ý</b>: bạn duyệt ở tab “Chưa phân loại” rồi mới thành quy tắc. Chỉ gửi tên ứng dụng, tên miền và tối đa 3 tiêu đề đã ẩn danh hóa
        (bỏ URL, email, địa chỉ ví, mã dài, số dài); không gửi đường dẫn hay query. Có thể xem trước chính xác nội dung trước khi gửi.
      </p>
      <label className="check">
        <input type="checkbox" checked={s.ai_enabled} onChange={(e) => setS({ ...s, ai_enabled: e.target.checked })} />
        Cho phép gửi dữ liệu tối thiểu nói trên tới nhà cung cấp AI bên dưới
      </label>
      <div className="presets">
        Mẫu nhanh:
        <button onClick={() => preset("https://generativelanguage.googleapis.com/v1beta/openai", "gemini-2.5-flash-lite")}>Google Gemini</button>
        <button onClick={() => preset("https://api.groq.com/openai/v1", "llama-3.1-8b-instant")}>Groq</button>
        <button onClick={() => preset("http://localhost:11434/v1", "qwen2.5:3b", "")}>Ollama (máy bạn)</button>
      </div>
      <div className="grid-form">
        <label>Địa chỉ API (tương thích OpenAI)
          <input value={s.ai_base_url} placeholder="https://…/v1" onChange={(e) => setS({ ...s, ai_base_url: e.target.value })} />
        </label>
        <label>Tên model
          <input value={s.ai_model} placeholder="ví dụ gemini-2.5-flash-lite" onChange={(e) => setS({ ...s, ai_model: e.target.value })} />
        </label>
        <label>Khóa API (để trống với Ollama)
          <input type="password" autoComplete="off" value={s.ai_api_key} onChange={(e) => setS({ ...s, ai_api_key: e.target.value })} />
        </label>
        <label>Số yêu cầu tối đa mỗi ngày (mỗi yêu cầu gồm tối đa 25 mục)
          <input type="number" min={1} value={s.ai_daily_limit} onChange={num("ai_daily_limit")} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={s.ai_auto_run} onChange={(e) => setS({ ...s, ai_auto_run: e.target.checked })} />
        Tự động hỏi AI nền mỗi khoảng 30 phút cho các mục mới (không bật thì chỉ hỏi khi bạn bấm nút)
      </label>
      <p className="hint">Khóa API được lưu dạng chữ thường trong <code>config/settings.json</code> trên máy bạn. Tên model đổi theo thời gian: xem tên hiện hành trong trang của nhà cung cấp (ví dụ Google AI Studio).</p>
      <div className="actions">
        <button className="primary" onClick={() => save()}>Lưu</button>
        <button onClick={test}>Lưu và kiểm tra kết nối</button>
      </div>
      </>)}
    </section>
  );
}
