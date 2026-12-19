import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText, type Category, type TaskCard, type TaskStatus } from "./api";
import { addDays, fmtDM, fmtLongDay, startOfWeek, toYmd, monthGrid } from "./dates";
import { fmtDuration } from "./format";
import { DayView, MonthView, WeekView, type Handlers } from "./PlannerViews";
import BoardView from "./BoardView";
import ListView from "./ListView";
import TaskDrawer from "./TaskDrawer";

type View = "day" | "week" | "month";
type Mode = "list" | "board" | "timeline" | "calendar";
type StatusFilter = "all" | TaskStatus;

const MODES: [Mode, string][] = [["list", "Danh sách"], ["board", "Bảng"], ["timeline", "Timeline"], ["calendar", "Lịch"]];
const MODE_KEY = "personalos.planner.mode";
const loadMode = (): Mode => {
  try {
    const v = localStorage.getItem(MODE_KEY);
    if (v === "list" || v === "board" || v === "timeline" || v === "calendar") return v;
  } catch { /* localStorage không dùng được: dùng mặc định */ }
  return "calendar";
};

/** Lịch: việc xuất hiện ở ngày lên lịch; việc chưa lên lịch nhưng có hạn thì xuất hiện ở ngày hạn. */
async function loadCalendar(r: { from: string; to: string; backlog: boolean }): Promise<TaskCard[]> {
  const rows = await api.queryTasks({ from: r.from, to: r.to, include_undated: r.backlog, sort: "manual" });
  return rows
    .map((c) => (c.planned_date || !c.due_date ? c : { ...c, planned_date: c.due_date }))
    .filter((c) => !c.planned_date || (c.planned_date >= r.from && c.planned_date <= r.to))
    .sort((a, b) => Number(a.done) - Number(b.done) || a.sort_order - b.sort_order);
}

export default function PlannerPage({ onChanged, notify }: { onChanged: () => void; notify: (m: string) => void }) {
  const [mode, setModeState] = useState<Mode>(loadMode);
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState<Date>(new Date());
  const [cards, setCards] = useState<TaskCard[]>([]);
  const [overdue, setOverdue] = useState<TaskCard[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [fCat, setFCat] = useState("");
  const [fStatus, setFStatus] = useState<StatusFilter>("all");
  const [fSection, setFSection] = useState("");
  const [sections, setSections] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [drawer, setDrawer] = useState<{ id: string | null } | null>(null);
  const today = toYmd(new Date());
  const isCal = mode === "calendar";
  const setMode = (m: Mode) => {
    setModeState(m);
    try { localStorage.setItem(MODE_KEY, m); } catch { /* bỏ qua */ }
  };

  const range = useMemo(() => {
    if (view === "day") return { from: toYmd(anchor), to: toYmd(anchor), backlog: true };
    if (view === "week") { const m = startOfWeek(anchor); return { from: toYmd(m), to: toYmd(addDays(m, 6)), backlog: true }; }
    const g = monthGrid(anchor);
    return { from: toYmd(g[0][0]), to: toYmd(g[g.length - 1][6]), backlog: false };
  }, [view, anchor]);

  const load = useCallback(async () => {
    try {
      const [c, o, sec] = await Promise.all([
        isCal ? loadCalendar(range) : api.queryTasks({ sort: "manual" }),
        api.overdueTasks(),
        api.taskSections(),
      ]);
      setCards(c);
      setOverdue(o);
      setSections(sec);
      setFSection((cur) => (cur && !sec.includes(cur) ? "" : cur));
    } catch (e) {
      notify(errText(e));
    }
  }, [isCal, range, notify]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.categories().then(setCats); }, []);

  const refresh = useCallback(() => { load(); onChanged(); }, [load, onChanged]);
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); refresh(); } catch (e) { notify(errText(e)); } };

  const shown = cards.filter(
    (c) =>
      (!fCat || c.category_id === fCat) &&
      (fStatus === "all" || c.status === fStatus) &&
      (!fSection || c.section === fSection) &&
      (!q || `${c.title} ${c.notes ?? ""}`.toLowerCase().includes(q.toLowerCase())),
  );
  const scheduled = shown.filter((c) => c.planned_date);
  const backlog = shown.filter((c) => !c.planned_date);

  const h: Handlers = {
    today,
    onToggle: (id, done) => run(() => api.setTaskDone(id, done)),
    onOpen: (id) => setDrawer({ id }),
    onMove: (id, date) => run(() => api.moveTask(id, date)),
    onQuickAdd: (title, date, est, cat) => run(() => api.saveTask({ title, category_id: cat || null, est_minutes: est, planned_date: date ?? "" })),
    onOpenDay: (date) => { setAnchor(new Date(date + "T00:00:00")); setView("day"); },
  };

  const step = (dir: number) => {
    if (view === "day") setAnchor(addDays(anchor, dir));
    else if (view === "week") setAnchor(addDays(anchor, 7 * dir));
    else setAnchor(new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1));
  };
  const label =
    view === "day" ? fmtLongDay(anchor)
    : view === "week" ? `Tuần ${fmtDM(startOfWeek(anchor))} – ${fmtDM(addDays(startOfWeek(anchor), 6))}/${addDays(startOfWeek(anchor), 6).getFullYear()}`
    : `Tháng ${anchor.getMonth() + 1}/${anchor.getFullYear()}`;

  const base = isCal ? scheduled : shown;
  const total = base.length;
  const done = base.filter((c) => c.done).length;
  const est = base.reduce((s, c) => s + c.est_minutes, 0);
  const estDone = base.filter((c) => c.done).reduce((s, c) => s + c.est_minutes, 0);
  const dayCards = scheduled.filter((c) => c.planned_date === toYmd(anchor));

  return (
    <section className="panel planner">
      <div className="ptoolbar modebar">
        <div className="seg-btns" role="tablist" aria-label="Kiểu hiển thị kế hoạch">
          {MODES.map(([m, l]) => (
            <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "chipbtn on" : "chipbtn"} onClick={() => setMode(m)}>{l}</button>
          ))}
        </div>
        <button className="primary" onClick={() => setDrawer({ id: null })}>+ Thêm việc</button>
      </div>

      {isCal && (
        <div className="ptoolbar">
          <div className="seg-btns" role="tablist" aria-label="Chế độ xem lịch">
            {([["day", "Ngày"], ["week", "Tuần"], ["month", "Tháng"]] as const).map(([v, l]) => (
              <button key={v} role="tab" aria-selected={view === v} className={view === v ? "chipbtn on" : "chipbtn"} onClick={() => setView(v)}>{l}</button>
            ))}
          </div>
          <div className="daynav">
            <button aria-label="Kỳ trước" onClick={() => step(-1)}>‹</button>
            <button onClick={() => setAnchor(new Date())}>Hôm nay</button>
            <button aria-label="Kỳ sau" onClick={() => step(1)}>›</button>
          </div>
          <h2 className="plabel">{label}</h2>
        </div>
      )}

      <div className="pfilters">
        <select value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Lọc theo chủ đề">
          <option value="">Mọi chủ đề</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="seg-btns">
          {([["all", "Tất cả"], ["todo", "Chưa làm"], ["doing", "Đang làm"], ["done", "Đã xong"]] as const).map(([v, l]) => (
            <button key={v} className={fStatus === v ? "chipbtn on" : "chipbtn"} onClick={() => setFStatus(v)}>{l}</button>
          ))}
        </div>
        {sections.length > 0 && (
          <select value={fSection} onChange={(e) => setFSection(e.target.value)} aria-label="Lọc theo section">
            <option value="">Mọi section</option>
            {sections.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
        <input className="search" placeholder="Tìm việc…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm việc" />
        <span className="psum">
          {total > 0 ? <><b>{done}/{total}</b> việc xong ({Math.round((done / total) * 100)}%) · ước lượng {fmtDuration(estDone * 60000)} / {fmtDuration(est * 60000)}</> : (isCal ? "Chưa có việc trong kỳ này" : "Không có việc nào khớp bộ lọc")}
        </span>
      </div>

      {overdue.length > 0 && (
        <div className="overdue-banner" role="alert">
          <span><b>{overdue.length}</b> việc quá hạn (chưa xong ở các ngày trước)</span>
          <button onClick={() => run(async () => notify(await api.moveOverdue(today)))}>Chuyển tất cả sang hôm nay</button>
        </div>
      )}

      {mode === "list" && <ListView cards={shown} today={today} onOpen={h.onOpen} onToggle={h.onToggle} run={run} />}
      {mode === "board" && <BoardView cards={shown} today={today} onOpen={h.onOpen} onToggle={h.onToggle} run={run} />}
      {mode === "timeline" && <ViewPlaceholder name="Timeline" count={shown.length} />}
      {isCal && view === "day" && <DayView date={toYmd(anchor)} cards={dayCards} backlog={backlog} cats={cats} h={h} />}
      {isCal && view === "week" && <WeekView anchor={anchor} cards={scheduled} backlog={backlog} h={h} />}
      {isCal && view === "month" && <MonthView anchor={anchor} cards={scheduled} h={h} />}

      {drawer && (
        <TaskDrawer
          key={drawer.id ?? "new"}
          id={drawer.id}
          defaultDate={isCal ? (view === "day" ? toYmd(anchor) : today) : ""}
          cats={cats}
          sections={sections}
          onClose={() => setDrawer(null)}
          onChanged={refresh}
          notify={notify}
        />
      )}
    </section>
  );
}

/** Chỗ giữ cho các kiểu xem sẽ làm ở các bước sau; dữ liệu và bộ lọc đã dùng chung. */
function ViewPlaceholder({ name, count }: { name: string; count: number }) {
  return (
    <div className="vplaceholder" role="status">
      <b>Kiểu xem “{name}” sẽ có ở bước tiếp theo.</b>
      <span>{count} việc khớp bộ lọc hiện tại. Hiện có thể dùng các tab “Danh sách”, “Bảng” và “Lịch”.</span>
    </div>
  );
}
