import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import PaletteSettings, { usePalette, type PaletteSource } from "../../../shared/PaletteSettings";
import Editor from "./Editor";
import Notify from "./Notify";
import { longDate } from "./fmt";
import { AuthError, type KV, Store, today } from "./store";
import { Icon, Sheet } from "./ui";
import { ListView, TodayView } from "./views";
import DailyCalendar from "./DailyCalendar";
import ProjectTimeline from "./ProjectTimeline";
import Availability from "./Availability";

const kv: KV = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* bỏ qua */ } },
  remove: (k) => { try { localStorage.removeItem(k); } catch { /* bỏ qua */ } },
};
const PW_KEY = "personalos.web.pw";
type Tab = "dashboard" | "daily" | "project" | "all";
const TABS: [Tab, string, string][] = [["dashboard", "Dashboard", "today"], ["daily", "Daily", "calendar"], ["project", "Project", "board"], ["all", "All", "list"]];

export default function App() {
  const [store, setStore] = useState<Store | null>(null);
  const [booting, setBooting] = useState(() => kv.get(PW_KEY) !== null);
  const [loginErr, setLoginErr] = useState("");

  const enter = async (pw: string, remember: boolean): Promise<boolean> => {
    const s = new Store("", pw, kv);
    try {
      await s.login();
    } catch (e) {
      setLoginErr(e instanceof AuthError ? "Sai mật khẩu" : e instanceof Error ? e.message : String(e));
      return false;
    }
    if (remember) kv.set(PW_KEY, pw);
    setLoginErr("");
    setStore(s);
    void s.pull().catch(() => undefined);
    return true;
  };

  useEffect(() => {
    const saved = kv.get(PW_KEY);
    if (saved === null) return;
    enter(saved, true).then((ok) => { if (!ok) kv.remove(PW_KEY); setBooting(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const logout = () => { store?.logout(); kv.remove(PW_KEY); setStore(null); };

  if (booting) return <p className="boot">Đang mở…</p>;
  if (!store) return <Login onSubmit={enter} err={loginErr} />;
  return <Main store={store} onLogout={logout} />;
}

function Login({ onSubmit, err }: { onSubmit: (pw: string, remember: boolean) => Promise<boolean>; err: string }) {
  const [pw, setPw] = useState("");
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  return (
    <main className="login">
      <div className="logo" aria-hidden="true">P</div>
      <h1>Kế hoạch</h1>
      <p>Nhập mật khẩu đồng bộ để xem và sửa kế hoạch của bạn.</p>
      <form onSubmit={async (e) => { e.preventDefault(); setBusy(true); await onSubmit(pw, remember); setBusy(false); }}>
        <input type="password" autoComplete="current-password" value={pw} placeholder="Mật khẩu đồng bộ" aria-label="Mật khẩu đồng bộ" onChange={(e) => setPw(e.target.value)} />
        <label className="chk"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Ghi nhớ trên thiết bị này</label>
        {err && <p className="err" role="alert">{err}</p>}
        <button className="primary" type="submit" disabled={busy || pw.length === 0}>{busy ? "Đang kiểm tra…" : "Đăng nhập"}</button>
      </form>
    </main>
  );
}

function Main({ store, onLogout }: { store: Store; onLogout: () => void }) {
  const [, tick] = useReducer((x: number) => x + 1, 0);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [editing, setEditing] = useState<{ id: string | null; section?: string } | null>(null);
  const [menu, setMenu] = useState(false);
  const [availabilityOpen, setAvailabilityOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteSource = useMemo<PaletteSource>(() => ({
    load: async () => store.colorPalette(),
    save: async p => { store.saveColorPalette(p); },
  }), [store]);
  usePalette(paletteSource);
  const busy = useRef(false);

  useEffect(() => store.subscribe(tick), [store]);
  useEffect(() => {
    const changed = () => tick();
    window.addEventListener("personalos-palette", changed);
    return () => window.removeEventListener("personalos-palette", changed);
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (busy.current || document.visibilityState !== "visible") return;
      busy.current = true;
      store.pull().catch((e) => { if (e instanceof AuthError) onLogout(); }).finally(() => { busy.current = false; });
    };
    const timer = setInterval(refresh, 45_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); window.removeEventListener("online", refresh); };
  }, [store, onLogout]);

  const open = (id: string) => setEditing({ id });
  const pending = store.pendingCount;
  const state =
    store.status === "syncing" ? "Đang đồng bộ…"
    : store.status === "error" ? store.error || "Lỗi đồng bộ"
    : pending > 0 ? `${pending} thay đổi chưa gửi`
    : "Đã đồng bộ";
  const titles: Record<Tab, string> = { dashboard: "Dashboard", daily: "Daily", project: "Project", all: "All" };

  return (
    <div className="app">
      <header className="top">
        <div className="top-t">
          <h1>{titles[tab]}</h1>
          {(tab === "dashboard" || tab === "daily") && <small>{longDate()}</small>}
        </div>
        <button className={`sync ${store.status}${pending > 0 ? " pend" : ""}`} onClick={() => setMenu(true)} aria-label={`${state}. Mở menu`}>
          <i /><span>{store.status === "idle" && pending === 0 ? "" : state}</span>
        </button>
        <button className="icon" onClick={() => setMenu(true)} aria-label="Menu"><Icon name="more" size={22} /></button>
      </header>
      <main>
        {tab === "dashboard" && <TodayView store={store} onOpen={open} />}
        {tab === "daily" && <DailyCalendar store={store} onOpen={open} />}
        {tab === "project" && <ProjectTimeline store={store} onOpen={open} onCreateTask={(section) => setEditing({ id: null, section })} />}
        {tab === "all" && <ListView store={store} onOpen={open} />}
      </main>
      <button className="fab" aria-label="Thêm việc" onClick={() => setEditing({ id: null })}><Icon name="plus" size={26} /></button>
      <nav className="tabs" aria-label="Màn hình">
        {TABS.map(([t, l, ic]) => (
          <button key={t} className={tab === t ? "on" : ""} aria-current={tab === t ? "page" : undefined} onClick={() => setTab(t)}><Icon name={ic} size={22} /><span>{l}</span></button>
        ))}
      </nav>
      {editing && <Editor store={store} id={editing.id} onClose={() => setEditing(null)} defaults={{ planned_date: tab === "daily" ? today() : "", status: "todo", section: editing.section }} />}
      {availabilityOpen && <Availability store={store} onClose={() => setAvailabilityOpen(false)} />}
      {paletteOpen && <Sheet title="Bảng màu" onClose={() => setPaletteOpen(false)}><PaletteSettings source={paletteSource} notify={() => undefined} /></Sheet>}
      {menu && (
        <Sheet title="Menu" onClose={() => setMenu(false)}>
          <p className="hint">{state}{store.lastOk ? ` · lần cuối ${new Date(store.lastOk).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}` : ""}</p>
          <Notify store={store} />
          <div className="opts">
            <button className="opt" onClick={() => { setMenu(false); setAvailabilityOpen(true); }}><span>Lịch sinh hoạt & thời gian khả dụng</span></button>
            <button className="opt" onClick={() => { setMenu(false); setPaletteOpen(true); }}><span>Cài đặt · Bảng màu</span></button>
          </div>
          <div className="opts">
            <button className="opt" onClick={() => { setMenu(false); void store.pull(); }}><span>Đồng bộ ngay</span></button>
            <button className="opt bad" onClick={() => { setMenu(false); onLogout(); }}><span>Thoát và xóa dữ liệu trên máy này</span></button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
