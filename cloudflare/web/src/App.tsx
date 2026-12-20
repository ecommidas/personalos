import { useEffect, useReducer, useRef, useState } from "react";
import Editor from "./Editor";
import { AuthError, type KV, Store, today } from "./store";
import { BoardView, ListView, TodayView } from "./views";

const kv: KV = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* bỏ qua */ } },
  remove: (k) => { try { localStorage.removeItem(k); } catch { /* bỏ qua */ } },
};
const PW_KEY = "personalos.web.pw";
type Tab = "today" | "list" | "board";
const TABS: [Tab, string][] = [["today", "Hôm nay"], ["list", "Danh sách"], ["board", "Bảng"]];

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
      <h1>Kế hoạch</h1>
      <p>Nhập mật khẩu đồng bộ để xem và sửa kế hoạch.</p>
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
  const [tab, setTab] = useState<Tab>("today");
  const [editing, setEditing] = useState<{ id: string | null } | null>(null);
  const busy = useRef(false);

  useEffect(() => store.subscribe(tick), [store]);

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
  const state = store.status === "syncing" ? "Đang đồng bộ…" : store.status === "error" ? store.error || "Lỗi đồng bộ" : store.pendingCount > 0 ? `${store.pendingCount} thay đổi chưa gửi` : "Đã đồng bộ";

  return (
    <div className="app">
      <header className="top">
        <h1>{TABS.find(([t]) => t === tab)![1]}</h1>
        <button className={`sync ${store.status}`} onClick={() => void store.pull()} aria-label="Đồng bộ ngay">
          <i /> <span>{state}</span>
        </button>
        <button className="link" onClick={onLogout}>Thoát</button>
      </header>
      <main>
        {tab === "today" && <TodayView store={store} onOpen={open} />}
        {tab === "list" && <ListView store={store} onOpen={open} />}
        {tab === "board" && <BoardView store={store} onOpen={open} />}
      </main>
      <button className="fab" aria-label="Thêm việc" onClick={() => setEditing({ id: null })}>+</button>
      <nav className="tabs" aria-label="Màn hình">
        {TABS.map(([t, l]) => <button key={t} className={tab === t ? "on" : ""} aria-current={tab === t} onClick={() => setTab(t)}>{l}</button>)}
      </nav>
      {editing && (
        <Editor store={store} id={editing.id} onClose={() => setEditing(null)}
          defaults={{ planned_date: tab === "today" ? today() : "", status: "todo" }} />
      )}
    </div>
  );
}
