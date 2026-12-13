import { useCallback, useEffect, useState } from "react";
import { api, type Day, type Status } from "./api";
import { fmtLongDate, fmtTime, greeting } from "./format";
import Today from "./Today";
import Timeline from "./Timeline";
import RulesPage from "./RulesPage";
import SettingsPage from "./SettingsPage";

type Page = "today" | "timeline" | "rules" | "settings";

const NAV: { id: Page | null; label: string }[] = [
  { id: "today", label: "Hôm nay" },
  { id: "timeline", label: "Dòng thời gian" },
  { id: null, label: "Kế hoạch" },
  { id: null, label: "Mục tiêu" },
  { id: null, label: "Báo cáo" },
  { id: "rules", label: "Quy tắc & Danh mục" },
  { id: "settings", label: "Cài đặt" },
];

export default function App() {
  const [page, setPage] = useState<Page>("today");
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState<Status | null>(null);
  const [day, setDay] = useState<Day | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const notify = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast((t) => (t === m ? null : t)), 5000); }, []);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api.status());
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  }, []);

  const refreshDay = useCallback(async () => {
    try {
      setDay(await api.day(offset));
    } catch (e) {
      setError(String(e));
    }
  }, [offset]);

  useEffect(() => {
    refreshStatus();
    const t = setInterval(refreshStatus, 1000);
    return () => clearInterval(t);
  }, [refreshStatus]);

  useEffect(() => {
    setDay(null);
    refreshDay();
    const t = setInterval(refreshDay, 5000);
    return () => clearInterval(t);
  }, [refreshDay]);

  const act = async (action: "pause" | "resume" | "stop") => {
    await api.setTracking(action);
    refreshStatus();
  };

  const state = status?.state ?? "running";
  const isToday = offset === 0;
  const dateMs = day?.day_start_ms ?? Date.now() + offset * 86400000;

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
          {NAV.map((n) => (
            <button
              key={n.label}
              className={n.id === page ? "nav active" : "nav"}
              disabled={n.id === null}
              title={n.id === null ? "Sắp có" : ""}
              onClick={() => n.id && setPage(n.id)}
            >
              {n.label}
            </button>
          ))}
        </nav>
        <div className="chip">
          <span className={`dot ${state}`} />
          <div>
            <b>{state === "running" ? "Đang chạy nền" : state === "paused" ? "Đã tạm dừng" : "Đã dừng"}</b>
            <small>{status ? `Từ ${fmtTime(status.started_at_ms)} · v${status.version}` : "…"}</small>
          </div>
        </div>
      </aside>

      <main className="main">
        <div className="content">
          <header className="top">
            <div>
              <h1>{page === "rules" ? "Quy tắc & Danh mục" : page === "settings" ? "Cài đặt" : isToday ? greeting() : page === "today" ? "Tổng quan ngày" : "Dòng thời gian"}</h1>
              <p>{page === "rules" || page === "settings" ? "Phân loại hoạt động tự động theo quy tắc của bạn" : fmtLongDate(dateMs)}</p>
            </div>
            <div className="controls">
              {(page === "today" || page === "timeline") && (
              <div className="daynav">
                <button aria-label="Ngày trước" onClick={() => setOffset((o) => o - 1)}>‹</button>
                <button onClick={() => setOffset(0)} disabled={isToday}>Hôm nay</button>
                <button aria-label="Ngày sau" onClick={() => setOffset((o) => Math.min(0, o + 1))} disabled={isToday}>›</button>
              </div>
              )}
              {state === "running" ? (
                <button onClick={() => act("pause")}>Tạm dừng</button>
              ) : (
                <button className="primary" onClick={() => act("resume")}>Tiếp tục</button>
              )}
              <button onClick={() => act("stop")} disabled={state === "stopped"}>Dừng theo dõi</button>
            </div>
          </header>

          {error && <div className="error">Không đọc được dữ liệu từ agent: {error}</div>}

          {page === "today" && <Today status={status} day={day} isToday={isToday} />}
          {page === "timeline" && <Timeline day={day} onChanged={refreshDay} notify={notify} />}
          {page === "rules" && <RulesPage onChanged={refreshDay} notify={notify} />}
          {page === "settings" && <SettingsPage notify={notify} />}

          {status && (
            <footer className="foot">
              Dữ liệu lưu tại: {status.data_dir}
              {status.url_ok + status.url_fail > 0 &&
                ` · Đọc URL trình duyệt: ${Math.round((status.url_ok / (status.url_ok + status.url_fail)) * 100)}% (${status.url_ok}/${status.url_ok + status.url_fail})`}
            </footer>
          )}
        </div>
      </main>
      {toast && <div className="toast" role="status" onClick={() => setToast(null)}>{toast}</div>}
    </div>
  );
}
