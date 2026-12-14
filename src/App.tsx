import { useCallback, useEffect, useState } from "react";
import { api, type Day, type Device, type IosDay, type Status } from "./api";
import { fmtLongDate, fmtTime, greeting } from "./format";
import Today from "./Today";
import Timeline from "./Timeline";
import RulesPage from "./RulesPage";
import SettingsPage from "./SettingsPage";
import PlannerPage from "./PlannerPage";
import GoalsPage from "./GoalsPage";
import ReportsPage from "./ReportsPage";
import IosToday from "./IosToday";
import IosImportPage from "./IosImportPage";
import IosReportsPage from "./IosReportsPage";

type Page = "today" | "timeline" | "planner" | "goals" | "reports" | "rules" | "settings" | "ios-import";

const NAV: Record<Device, { id: Page; label: string }[]> = {
  windows: [
    { id: "today", label: "Hôm nay" },
    { id: "timeline", label: "Dòng thời gian" },
    { id: "planner", label: "Kế hoạch" },
    { id: "goals", label: "Mục tiêu" },
    { id: "reports", label: "Báo cáo" },
    { id: "rules", label: "Quy tắc & Danh mục" },
    { id: "settings", label: "Cài đặt" },
  ],
  ios: [
    { id: "today", label: "Hôm nay" },
    { id: "ios-import", label: "Nhập dữ liệu" },
    { id: "planner", label: "Kế hoạch" },
    { id: "goals", label: "Mục tiêu" },
    { id: "reports", label: "Báo cáo" },
    { id: "rules", label: "Quy tắc & Danh mục" },
    { id: "settings", label: "Cài đặt" },
  ],
};

const TITLES: Partial<Record<Page, string>> = {
  rules: "Quy tắc & Danh mục",
  settings: "Cài đặt",
  timeline: "Dòng thời gian",
  planner: "Kế hoạch",
  goals: "Mục tiêu",
  reports: "Báo cáo",
  "ios-import": "Nhập dữ liệu iPhone",
};
const SUBTITLES: Partial<Record<Page, string>> = {
  rules: "Quy tắc dùng chung cho Windows và iPhone",
  settings: "Cấu hình theo dõi, URL và AI",
  reports: "So sánh hiệu quả giữa các ngày",
  "ios-import": "Nhập thời gian sử dụng từ ảnh chụp Screen Time",
};

const ymd = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const offsetOf = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date();
  const today = new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime();
  return Math.min(0, Math.round((new Date(y, m - 1, d).getTime() - today) / 86400000));
};

function loadDevice(): Device {
  try {
    return localStorage.getItem("pos.device") === "ios" ? "ios" : "windows";
  } catch {
    return "windows";
  }
}

export default function App() {
  const [device, setDeviceState] = useState<Device>(loadDevice);
  const [page, setPage] = useState<Page>("today");
  const [offset, setOffset] = useState(0);
  const [status, setStatus] = useState<Status | null>(null);
  const [day, setDay] = useState<Day | null>(null);
  const [iosDay, setIosDay] = useState<IosDay | null>(null);
  const [importDay, setImportDay] = useState(ymd(-1));
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const notify = useCallback((m: string) => { setToast(m); window.setTimeout(() => setToast((t) => (t === m ? null : t)), 5000); }, []);

  const setDevice = (d: Device) => {
    setDeviceState(d);
    try { localStorage.setItem("pos.device", d); } catch { /* bỏ qua */ }
    if (!NAV[d].some((n) => n.id === page)) setPage("today");
  };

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

  const refreshIos = useCallback(async () => {
    try {
      setIosDay(await api.iosDay(offset));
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

  useEffect(() => {
    if (device !== "ios") return;
    setIosDay(null);
    refreshIos();
    const t = setInterval(refreshIos, 5000);
    return () => clearInterval(t);
  }, [device, refreshIos]);

  const changed = useCallback(() => { refreshDay(); if (device === "ios") refreshIos(); }, [refreshDay, refreshIos, device]);

  const act = async (action: "pause" | "resume" | "stop") => {
    await api.setTracking(action);
    refreshStatus();
  };

  const state = status?.state ?? "running";
  const isToday = offset === 0;
  const dateMs = day?.day_start_ms ?? Date.now() + offset * 86400000;
  const ios = device === "ios";
  const showDayNav = page === "today" || page === "planner" || page === "goals" || (page === "timeline" && !ios);

  const title =
    page === "reports" ? (ios ? "Báo cáo iPhone" : "Báo cáo")
    : page === "today" ? (ios ? "Tổng quan iPhone" : isToday ? greeting() : "Tổng quan ngày")
    : TITLES[page] ?? "";
  const subtitle = SUBTITLES[page] ?? fmtLongDate(dateMs);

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
        <div className="devtoggle" role="tablist" aria-label="Thiết bị">
          <button role="tab" aria-selected={!ios} className={!ios ? "on" : ""} onClick={() => setDevice("windows")}>Windows</button>
          <button role="tab" aria-selected={ios} className={ios ? "on" : ""} onClick={() => setDevice("ios")}>iOS</button>
        </div>
        <nav>
          {NAV[device].map((n) => (
            <button key={n.id} className={n.id === page ? "nav active" : "nav"} onClick={() => setPage(n.id)}>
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
              <h1>{title}</h1>
              <p>{subtitle}</p>
            </div>
            <div className="controls">
              {showDayNav && (
                <div className="daynav">
                  <button aria-label="Ngày trước" onClick={() => setOffset((o) => o - 1)}>‹</button>
                  <button onClick={() => setOffset(0)} disabled={isToday}>Hôm nay</button>
                  <button aria-label="Ngày sau" onClick={() => setOffset((o) => Math.min(0, o + 1))} disabled={isToday}>›</button>
                </div>
              )}
              {!ios && (state === "running" ? (
                <button onClick={() => act("pause")}>Tạm dừng</button>
              ) : (
                <button className="primary" onClick={() => act("resume")}>Tiếp tục</button>
              ))}
              {!ios && <button onClick={() => act("stop")} disabled={state === "stopped"}>Dừng theo dõi</button>}
            </div>
          </header>

          {error && <div className="error">Không đọc được dữ liệu từ agent: {error}</div>}

          {page === "today" && !ios && <Today status={status} day={day} isToday={isToday} onChanged={refreshDay} goto={setPage} notify={notify} />}
          {page === "today" && ios && <IosToday day={iosDay} goImport={(d) => { setImportDay(d); setPage("ios-import"); }} />}
          {page === "ios-import" && (
            <IosImportPage
              key={importDay}
              initialDay={importDay}
              notify={notify}
              onSaved={(d) => { setOffset(offsetOf(d)); setImportDay(d); refreshIos(); }}
            />
          )}
          {page === "planner" && <PlannerPage day={day} offset={offset} onChanged={refreshDay} notify={notify} />}
          {page === "goals" && <GoalsPage key={device} day={ios ? iosDay : day} scope={device} onChanged={changed} notify={notify} />}
          {page === "reports" && (ios ? <IosReportsPage notify={notify} /> : <ReportsPage notify={notify} />)}
          {page === "timeline" && !ios && <Timeline day={day} onChanged={refreshDay} notify={notify} />}
          {page === "rules" && <RulesPage onChanged={changed} notify={notify} />}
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
