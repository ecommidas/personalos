import { useCallback, useEffect, useMemo, useState } from "react";
import { api, errText, type Category, type TaskCard } from "./api";
import { addDays, fmtDM, fmtLongDay, startOfWeek, toYmd, monthGrid } from "./dates";
import { fmtDuration } from "./format";
import { DayView, MonthView, WeekView, type Handlers } from "./PlannerViews";
import TaskDrawer from "./TaskDrawer";

type View = "day" | "week" | "month";
type Status = "all" | "open" | "done";

export default function PlannerPage({ onChanged, notify }: { onChanged: () => void; notify: (m: string) => void }) {
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState<Date>(new Date());
  const [cards, setCards] = useState<TaskCard[]>([]);
  const [overdue, setOverdue] = useState<TaskCard[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [fCat, setFCat] = useState("");
  const [fStatus, setFStatus] = useState<Status>("all");
  const [q, setQ] = useState("");
  const [drawer, setDrawer] = useState<{ id: string | null } | null>(null);
  const today = toYmd(new Date());

  const range = useMemo(() => {
    if (view === "day") return { from: toYmd(anchor), to: toYmd(anchor), backlog: true };
    if (view === "week") { const m = startOfWeek(anchor); return { from: toYmd(m), to: toYmd(addDays(m, 6)), backlog: true }; }
    const g = monthGrid(anchor);
    return { from: toYmd(g[0][0]), to: toYmd(g[g.length - 1][6]), backlog: false };
  }, [view, anchor]);

  const load = useCallback(async () => {
    try {
      const [c, o] = await Promise.all([api.taskRange(range.from, range.to, range.backlog), api.overdueTasks()]);
      setCards(c);
      setOverdue(o);
    } catch (e) {
      notify(errText(e));
    }
  }, [range, notify]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api.categories().then(setCats); }, []);

  const refresh = useCallback(() => { load(); onChanged(); }, [load, onChanged]);
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); refresh(); } catch (e) { notify(errText(e)); } };

  const shown = cards.filter(
    (c) =>
      (!fCat || c.category_id === fCat) &&
      (fStatus === "all" || (fStatus === "done" ? c.done : !c.done)) &&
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

  const total = scheduled.length;
  const done = scheduled.filter((c) => c.done).length;
  const est = scheduled.reduce((s, c) => s + c.est_minutes, 0);
  const estDone = scheduled.filter((c) => c.done).reduce((s, c) => s + c.est_minutes, 0);
  const dayCards = scheduled.filter((c) => c.planned_date === toYmd(anchor));

  return (
    <section className="panel planner">
      <div className="ptoolbar">
        <div className="seg-btns" role="tablist" aria-label="Chế độ xem">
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
        <button className="primary" onClick={() => setDrawer({ id: null })}>+ Thêm việc</button>
      </div>

      <div className="pfilters">
        <select value={fCat} onChange={(e) => setFCat(e.target.value)} aria-label="Lọc theo chủ đề">
          <option value="">Mọi chủ đề</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="seg-btns">
          {([["all", "Tất cả"], ["open", "Chưa xong"], ["done", "Đã xong"]] as const).map(([v, l]) => (
            <button key={v} className={fStatus === v ? "chipbtn on" : "chipbtn"} onClick={() => setFStatus(v)}>{l}</button>
          ))}
        </div>
        <input className="search" placeholder="Tìm việc…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Tìm việc" />
        <span className="psum">
          {total > 0 ? <><b>{done}/{total}</b> việc xong ({Math.round((done / total) * 100)}%) · ước lượng {fmtDuration(estDone * 60000)} / {fmtDuration(est * 60000)}</> : "Chưa có việc trong kỳ này"}
        </span>
      </div>

      {overdue.length > 0 && (
        <div className="overdue-banner" role="alert">
          <span><b>{overdue.length}</b> việc quá hạn (chưa xong ở các ngày trước)</span>
          <button onClick={() => run(async () => notify(await api.moveOverdue(today)))}>Chuyển tất cả sang hôm nay</button>
        </div>
      )}

      {view === "day" && <DayView date={toYmd(anchor)} cards={dayCards} backlog={backlog} cats={cats} h={h} />}
      {view === "week" && <WeekView anchor={anchor} cards={scheduled} backlog={backlog} h={h} />}
      {view === "month" && <MonthView anchor={anchor} cards={scheduled} h={h} />}

      {drawer && (
        <TaskDrawer
          key={drawer.id ?? "new"}
          id={drawer.id}
          defaultDate={view === "day" ? toYmd(anchor) : today}
          cats={cats}
          onClose={() => setDrawer(null)}
          onChanged={refresh}
          notify={notify}
        />
      )}
    </section>
  );
}
