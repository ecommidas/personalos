import { useMemo, useState } from "react";
import { type Category, type Store, type Task, deadline, isOverdue, statusLabel, today, ymd } from "./store";

type Common = { store: Store; onOpen: (id: string) => void };

const fmtDate = (d: string): string => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}` : "");

export function TaskRow({ t, store, counts, cats, onOpen, day }: {
  t: Task; store: Store; counts: Map<string, { total: number; done: number }>; cats: Map<string, Category>; onOpen: (id: string) => void; day: string;
}) {
  const c = t.category_id ? cats.get(t.category_id) : undefined;
  const sub = counts.get(t.id);
  const d = deadline(t);
  const over = isOverdue(t, day);
  return (
    <div className={`row${t.done ? " done" : ""}`} style={{ borderLeftColor: c?.color ?? "var(--line)" }}>
      <input type="checkbox" checked={t.done} aria-label={`Hoàn thành: ${t.title}`} onChange={() => store.toggleDone(t.id)} />
      <button className="rbody" onClick={() => onOpen(t.id)}>
        <span className="rtitle">{t.title}</span>
        <span className="rmeta">
          {c && <span className="chip" style={{ background: c.color ?? "var(--line)" }}>{c.name}</span>}
          {d && <span className={over ? "over" : ""}>{t.due_date ? "hạn " : ""}{fmtDate(d)}</span>}
          {t.status !== "todo" && t.status !== "done" && <span className="badge">{statusLabel(t.status)}</span>}
          {sub && sub.total > 0 && <span>{sub.done}/{sub.total} việc con</span>}
        </span>
      </button>
    </div>
  );
}

function useLists(store: Store) {
  const tasks = store.tasks();
  const counts = store.itemCounts();
  const cats = new Map(store.categories().map((c) => [c.id, c]));
  return { tasks, counts, cats };
}

export function TodayView({ store, onOpen }: Common) {
  const { tasks, counts, cats } = useLists(store);
  const day = today();
  const week = ymd(new Date(Date.now() + 7 * 86_400_000));
  const open = tasks.filter((t) => !t.done);
  const overdue = open.filter((t) => isOverdue(t, day));
  const todays = tasks.filter((t) => t.planned_date === day || t.due_date === day);
  const upcoming = open.filter((t) => deadline(t) > day && deadline(t) <= week);
  const undated = open.filter((t) => !deadline(t));
  const doneToday = todays.filter((t) => t.done).length;
  const Section = ({ title, list, tone }: { title: string; list: Task[]; tone?: string }) =>
    list.length === 0 ? null : (
      <section className="group">
        <h2 className={tone}>{title} <small>{list.length}</small></h2>
        {list.map((t) => <TaskRow key={t.id} t={t} store={store} counts={counts} cats={cats} onOpen={onOpen} day={day} />)}
      </section>
    );
  return (
    <div className="view">
      <p className="summary">{todays.length === 0 ? "Hôm nay chưa có việc nào" : `Hôm nay: ${doneToday}/${todays.length} việc đã xong`}</p>
      <Section title="Quá hạn" list={overdue} tone="over" />
      <Section title="Hôm nay" list={todays} />
      <Section title="7 ngày tới" list={upcoming} />
      <Section title="Chưa có ngày" list={undated} />
      {tasks.length === 0 && <p className="empty">Chưa có việc nào. Bấm + để thêm.</p>}
    </div>
  );
}

export function ListView({ store, onOpen }: Common) {
  const { tasks, counts, cats } = useLists(store);
  const day = today();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("open");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const statuses = store.statuses();

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return tasks.filter((t) =>
      (filter === "all" || (filter === "open" ? !t.done : t.status === filter)) && (needle === "" || t.title.toLowerCase().includes(needle)),
    );
  }, [tasks, q, filter]);

  const groups = useMemo(() => {
    const by = new Map<string, Task[]>();
    for (const t of shown) by.set(t.section, [...(by.get(t.section) ?? []), t]);
    return [...by.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b, "vi")));
  }, [shown]);

  const toggle = (name: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n; });

  return (
    <div className="view">
      <div className="filters">
        <input type="search" value={q} placeholder="Tìm việc…" aria-label="Tìm việc" onChange={(e) => setQ(e.target.value)} />
        <select value={filter} aria-label="Lọc trạng thái" onChange={(e) => setFilter(e.target.value)}>
          <option value="open">Chưa xong</option>
          <option value="all">Tất cả</option>
          {statuses.map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
        </select>
      </div>
      {groups.map(([name, list]) => {
        const open = !collapsed.has(name);
        return (
          <section className="group" key={name || "_"}>
            <h2><button className="gh" aria-expanded={open} onClick={() => toggle(name)}>{open ? "▾" : "▸"} {name || "Chưa phân section"} <small>{list.length}</small></button></h2>
            {open && list.map((t) => <TaskRow key={t.id} t={t} store={store} counts={counts} cats={cats} onOpen={onOpen} day={day} />)}
          </section>
        );
      })}
      {shown.length === 0 && <p className="empty">Không có việc nào khớp.</p>}
    </div>
  );
}

export function BoardView({ store, onOpen }: Common) {
  const { tasks, counts, cats } = useLists(store);
  const day = today();
  const statuses = store.statuses();
  return (
    <div className="board">
      {statuses.map((s) => {
        let list = tasks.filter((t) => t.status === s);
        const total = list.length;
        if (s === "done") list = [...list].sort((a, b) => (b.done_at ?? 0) - (a.done_at ?? 0)).slice(0, 20);
        return (
          <section className="col" key={s}>
            <h2>{statusLabel(s)} <small>{total}</small></h2>
            {list.map((t) => (
              <div className="card" key={t.id}>
                <TaskRow t={t} store={store} counts={counts} cats={cats} onOpen={onOpen} day={day} />
                <select className="mv" value={t.status} aria-label={`Chuyển cột: ${t.title}`} onChange={(e) => store.updateTask(t.id, { status: e.target.value })}>
                  {statuses.map((x) => <option key={x} value={x}>{statusLabel(x)}</option>)}
                </select>
              </div>
            ))}
            {total > list.length && <p className="empty">và {total - list.length} việc đã xong trước đó</p>}
            {total === 0 && <p className="empty">Trống</p>}
          </section>
        );
      })}
    </div>
  );
}
