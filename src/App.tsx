import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type Status = {
  state: "running" | "paused" | "stopped";
  idle: boolean;
  current_app: string | null;
  current_title: string | null;
  started_at_ms: number;
  today_active_ms: number;
  device_id: string;
  data_dir: string;
};

type Activity = {
  id: string;
  app_name: string;
  window_title: string;
  start_ms: number;
  end_ms: number;
};

const NAV = ["Hôm nay", "Dòng thời gian", "Kế hoạch", "Mục tiêu", "Báo cáo", "Quy tắc & Danh mục", "Cài đặt"];

function fmtDuration(ms: number) {
  const totalMin = Math.floor(ms / 60000);
  if (totalMin < 1) return `${Math.floor(ms / 1000)}s`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return h > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
}

const fmtTime = (ms: number) =>
  new Date(ms).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });

function greeting() {
  const h = new Date().getHours();
  if (h < 11) return "Chào buổi sáng!";
  if (h < 14) return "Chào buổi trưa!";
  if (h < 18) return "Chào buổi chiều!";
  return "Chào buổi tối!";
}

const STATE_LABEL = { running: "Đang theo dõi", paused: "Đã tạm dừng", stopped: "Đã dừng" } as const;

export default function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [recent, setRecent] = useState<Activity[]>([]);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await invoke<Status>("get_status"));
      setRecent(await invoke<Activity[]>("get_recent", { limit: 15 }));
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, 1000);
    return () => clearInterval(t);
  }, [refresh]);

  const act = async (action: "pause" | "resume" | "stop") => {
    await invoke("set_tracking", { action });
    refresh();
  };

  const state = status?.state ?? "running";

  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <span className="logo">P</span>
          <div>
            <strong>PersonalOS</strong>
            <small>Ghi nhận · Lập kế hoạch · Cải thiện</small>
          </div>
        </div>
        <nav>
          {NAV.map((n, i) => (
            <button key={n} className={i === 0 ? "nav active" : "nav"} disabled={i !== 0} title={i === 0 ? "" : "Sắp có"}>
              {n}
            </button>
          ))}
        </nav>
        <div className="chip">
          <span className={`dot ${state}`} />
          <div>
            <b>{state === "running" ? "Đang chạy nền" : STATE_LABEL[state]}</b>
            <small>{status ? `Từ ${fmtTime(status.started_at_ms)}` : "…"}</small>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="top">
          <div>
            <h1>{greeting()}</h1>
            <p>{new Date().toLocaleDateString("vi-VN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
          </div>
          <div className="controls">
            {state === "running" ? (
              <button onClick={() => act("pause")}>Tạm dừng</button>
            ) : (
              <button className="primary" onClick={() => act("resume")}>Tiếp tục</button>
            )}
            <button onClick={() => act("stop")} disabled={state === "stopped"}>Dừng theo dõi</button>
          </div>
        </header>

        {error && <div className="error">Không đọc được dữ liệu từ agent: {error}</div>}

        <section className="cards">
          <div className="card">
            <span className="label">Thời gian hoạt động</span>
            <span className="big">{status ? fmtDuration(status.today_active_ms) : "…"}</span>
            <span className="sub">Không tính thời gian idle</span>
          </div>
          <div className="card muted">
            <span className="label">Thời gian tập trung</span>
            <span className="big">—</span>
            <span className="sub">Có ở bước phân loại (M2–M5)</span>
          </div>
          <div className="card muted">
            <span className="label">Kế hoạch</span>
            <span className="big">—</span>
            <span className="sub">Có ở bước Kế hoạch</span>
          </div>
          <div className="card muted">
            <span className="label">Tiến độ mục tiêu</span>
            <span className="big">—</span>
            <span className="sub">Có ở bước Mục tiêu</span>
          </div>
        </section>

        <section className="panel now">
          <h2>Đang làm</h2>
          {state !== "running" ? (
            <p className="empty">{STATE_LABEL[state]}. Bấm “Tiếp tục” để ghi nhận lại.</p>
          ) : status?.idle ? (
            <p className="empty">Không thao tác trong ít nhất 120 giây. Thời gian này không được tính.</p>
          ) : (
            <>
              <div className="app">{status?.current_app ?? "—"}</div>
              <div className="title">{status?.current_title || "(không có tiêu đề cửa sổ)"}</div>
            </>
          )}
        </section>

        <section className="panel">
          <h2>Hoạt động gần đây</h2>
          {recent.length === 0 ? (
            <p className="empty">Chưa có hoạt động nào. Chuyển sang một ứng dụng khác để bắt đầu ghi nhận.</p>
          ) : (
            <table>
              <thead>
                <tr><th>Giờ</th><th>Ứng dụng</th><th>Tiêu đề cửa sổ</th><th className="r">Thời lượng</th></tr>
              </thead>
              <tbody>
                {recent.map((a) => (
                  <tr key={a.id}>
                    <td>{fmtTime(a.start_ms)}</td>
                    <td>{a.app_name}</td>
                    <td className="ellipsis">{a.window_title || "—"}</td>
                    <td className="r">{fmtDuration(a.end_ms - a.start_ms)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {status && <footer className="foot">Dữ liệu lưu tại: {status.data_dir}</footer>}
      </main>
    </div>
  );
}
