import { useEffect, useMemo, useRef, useState } from "react";
import { dayLabel, minutesText, taskDate } from "./fmt";
import { describeRule, parseRule } from "./recur";
import { type Category, type Store, type Task, deadline, isOverdue, statusLabel, today, ymd } from "./store";
import { CheckCircle, Icon, Progress, Sheet, Tag } from "./ui";

type Common = { store: Store; onOpen: (id: string) => void };
type Counts = Map<string, { total: number; done: number }>;

function useLists(store: Store) {
  const tasks = store.tasks();
  const counts: Counts = store.itemCounts();
  const cats = new Map(store.categories().map((c) => [c.id, c]));
  return { tasks, counts, cats };
}

/** Thẻ trạng thái: chạm để đổi cột nhanh. */
function StatusPill({ status, onClick, move = false }: { status: string; onClick: () => void; move?: boolean }) {
  const tone = move ? "move" : status === "doing" ? "doing" : status === "done" ? "done" : status === "todo" ? "todo" : "custom";
  return (
    <button type="button" className={`pill ${tone}`} onClick={(e) => { e.stopPropagation(); onClick(); }} aria-label={`Trạng thái: ${statusLabel(status)}. Chạm để đổi`}>
      {move ? "Chuyển ›" : statusLabel(status)}
    </button>
  );
}

/** Chọn trạng thái / cột cho một việc. */
function StatusSheet({ store, id, onClose }: { store: Store; id: string; onClose: () => void }) {
  const t = store.task(id);
  if (!t) return null;
  return (
    <Sheet title="Chuyển sang" onClose={onClose}>
      <div className="opts" role="radiogroup" aria-label="Trạng thái">
        {store.statuses().map((s) => (
          <button key={s} role="radio" aria-checked={t.status === s} className={`opt${t.status === s ? " on" : ""}`}
            onClick={() => { if (t.status !== s) store.updateTask(id, { status: s }); onClose(); }}>
            <span>{statusLabel(s)}</span>{t.status === s && <b>✓</b>}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function TaskRow({ t, store, counts, cats, onOpen, onStatus, day, card = false }: {
  t: Task; store: Store; counts: Counts; cats: Map<string, Category>; onOpen: (id: string) => void; onStatus: (id: string) => void; day: string; card?: boolean;
}) {
  const c = t.category_id ? cats.get(t.category_id) : undefined;
  const sub = counts.get(t.id);
  const date = taskDate(t, day);
  const over = isOverdue(t, day);
  const pill = card || (t.status !== "todo" && t.status !== "done");
  return (
    <div className={`task${t.done ? " done" : ""}${card ? " card" : ""}${over ? " overdue" : ""}`}>
      <CheckCircle checked={t.done} label={`Hoàn thành: ${t.title}`} onChange={() => store.toggleDone(t.id)} />
      <button className="tbody" onClick={() => onOpen(t.id)}>
        <span className="ttitle">{t.title}</span>
        <span className="tmeta">
          {c && <Tag name={c.name} color={c.color} />}
          {date && <span className={`m${over ? " over" : ""}`}><Icon name="calendar" />{date}</span>}
          {t.execution_mode === "background" && <span className="m"><Icon name="cpu" />Background</span>}
          {t.est_minutes > 0 && <span className="m"><Icon name="clock" />{minutesText(t.est_minutes)}</span>}
          {sub && sub.total > 0 && <span className="m"><Icon name="subtasks" />{sub.done}/{sub.total}</span>}
          {t.recur && parseRule(t.recur) && <span className="m"><Icon name="repeat" />{describeRule(parseRule(t.recur)!)}</span>}
          {t.remind_time && <span className="m"><Icon name="bell" />{t.remind_time}</span>}
          {t.notes && <span className="m" title="Có ghi chú"><Icon name="note" /></span>}
        </span>
      </button>
      {pill && <StatusPill status={t.status} move={card} onClick={() => onStatus(t.id)} />}
    </div>
  );
}

function GroupHead({ title, count, tone, done, total, open, onToggle }: {
  title: string; count?: number; tone?: string; done?: number; total?: number; open?: boolean; onToggle?: () => void;
}) {
  const inner = (
    <>
      {onToggle && <i className={`chev${open ? " open" : ""}`}><Icon name="chevron" size={12} /></i>}
      <span className="gt">{title}</span>
      {count !== undefined && <span className="gc">{count}</span>}
      {total !== undefined && total > 0 && done !== undefined && <><span className="gsp" /><span className="gp">{done}/{total}</span><Progress done={done} total={total} /></>}
    </>
  );
  return <h2 className={`ghead ${tone ?? ""}`}>{onToggle ? <button type="button" aria-expanded={open} onClick={onToggle}>{inner}</button> : <div>{inner}</div>}</h2>;
}

function Empty({ icon, title, text }: { icon: string; title: string; text?: string }) {
  return <div className="empty"><div className="eic" aria-hidden="true">{icon}</div><b>{title}</b>{text && <p>{text}</p>}</div>;
}

// ------------------------------------------------------------------ Hôm nay

function weekRange(day: string): [string, string] {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  const from = ymd(d);
  d.setDate(d.getDate() + 6);
  return [from, ymd(d)];
}

export function TodayView({ store, onOpen }: Common) {
  const { tasks, counts, cats } = useLists(store);
  const [statusFor, setStatusFor] = useState<string | null>(null);
  const [showUndated, setShowUndated] = useState(false);
  const day = today();
  const week7 = ymd(new Date(Date.now() + 7 * 86_400_000));
  const open = tasks.filter((t) => !t.done);
  const overdue = open.filter((t) => isOverdue(t, day));
  const todays = tasks.filter((t) => t.planned_date === day || t.due_date === day);
  const upcoming = open.filter((t) => deadline(t) > day && deadline(t) <= week7);
  const undated = open.filter((t) => !deadline(t));
  const doneToday = todays.filter((t) => t.done).length;
  const plannedMin = todays.reduce((s, t) => s + t.est_minutes, 0);
  const doneMin = todays.filter((t) => t.done).reduce((s, t) => s + t.est_minutes, 0);

  const [from, to] = weekRange(day);
  const week = tasks.filter((t) => [t.planned_date, t.due_date].some((x) => x !== "" && x >= from && x <= to));
  const wDone = week.filter((t) => t.done).length;
  const doing = tasks.filter((t) => t.status === "doing").length;

  const row = (t: Task) => <TaskRow key={t.id} t={t} store={store} counts={counts} cats={cats} onOpen={onOpen} onStatus={setStatusFor} day={day} />;

  // Thời gian dự kiến hôm nay theo chủ đề, so với mục tiêu theo ngày (nếu có).
  const goals = new Map(store.goals().filter((g) => g.period === "day" && g.scope === "windows").map((g) => [g.category_id, g.target_minutes]));
  const byCat = new Map<string, number>();
  for (const t of todays) byCat.set(t.category_id ?? "", (byCat.get(t.category_id ?? "") ?? 0) + t.est_minutes);
  const rows = [...new Set([...byCat.keys(), ...goals.keys()])]
    .map((id) => ({ id, name: cats.get(id)?.name ?? "Chưa có chủ đề", color: cats.get(id)?.color ?? "#9aa7a3", planned: byCat.get(id) ?? 0, target: goals.get(id) ?? 0 }))
    .filter((r) => r.planned > 0 || r.target > 0)
    .sort((a, b) => b.planned - a.planned)
    .slice(0, 6);

  return (
    <div className="view">
      <section className="hero" aria-label="Tiến độ hôm nay">
        <div className="hero-top">
          <div><b>{todays.length === 0 ? "Hôm nay chưa có việc" : `${doneToday}/${todays.length} việc hôm nay`}</b></div>
          {todays.length > 0 && <span className="ring">{Math.round((doneToday / todays.length) * 100)}%</span>}
        </div>
        {todays.length > 0 && <Progress done={doneToday} total={todays.length} tone="lg" />}
        {plannedMin > 0 && <small className="muted">Đã xong {minutesText(doneMin)} / dự kiến {minutesText(plannedMin)}</small>}
      </section>

      <div className="stats" role="list">
        <div className={`stat${overdue.length > 0 ? " bad" : ""}`} role="listitem"><b>{overdue.length}</b><span>Quá hạn</span></div>
        <div className="stat" role="listitem"><b>{doing}</b><span>Đang làm</span></div>
        <div className="stat" role="listitem"><b>{undated.length}</b><span>Chưa có ngày</span></div>
        <div className="stat wide" role="listitem">
          <b>{week.length > 0 ? `${Math.round((wDone / week.length) * 100)}%` : "–"}</b><span>Tuần này ({wDone}/{week.length})</span>
          {week.length > 0 && <Progress done={wDone} total={week.length} />}
        </div>
      </div>

      {overdue.length > 0 && <section><GroupHead title="Quá hạn" tone="bad" count={overdue.length} />{overdue.map(row)}</section>}
      {todays.length > 0 && <section><GroupHead title="Hôm nay" count={todays.length} done={doneToday} total={todays.length} />{todays.map(row)}</section>}
      {upcoming.length > 0 && <section><GroupHead title="7 ngày tới" count={upcoming.length} />{upcoming.map(row)}</section>}
      {undated.length > 0 && (
        <section>
          <GroupHead title="Chưa có ngày" count={undated.length} open={showUndated} onToggle={() => setShowUndated((v) => !v)} />
          {showUndated && undated.map(row)}
        </section>
      )}
      {tasks.length === 0 && <Empty icon="✓" title="Chưa có việc nào" text="Bấm nút + để thêm việc đầu tiên." />}

      {rows.length > 0 && (
        <details className="panel fold">
          <summary>Thời gian dự kiến theo chủ đề</summary>
          <ul className="planvs">
            {rows.map((r) => (
              <li key={r.id}>
                <span className="pv-name"><i style={{ background: r.color }} />{r.name}</span>
                <small>{minutesText(r.planned)}{r.target > 0 ? ` / mục tiêu ${minutesText(r.target)}` : ""}</small>
                <span className="bar" aria-hidden="true"><i style={{ width: `${Math.min(100, (r.planned / (r.target || r.planned || 1)) * 100)}%`, background: r.color }} /></span>
              </li>
            ))}
          </ul>
          <p className="hint">Thời gian thực tế theo dõi trên máy tính chỉ xem được trên PC.</p>
        </details>
      )}
      {statusFor && <StatusSheet store={store} id={statusFor} onClose={() => setStatusFor(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ Danh sách

export function ListView({ store, onOpen }: Common) {
  const { tasks, counts, cats } = useLists(store);
  const day = today();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("open");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [statusFor, setStatusFor] = useState<string | null>(null);
  const statuses = store.statuses();

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return tasks.filter((t) => (filter === "all" || (filter === "open" ? !t.done : t.status === filter)) && (needle === "" || t.title.toLowerCase().includes(needle)));
  }, [tasks, q, filter]);

  const groups = useMemo(() => {
    const by = new Map<string, Task[]>();
    for (const t of shown) by.set(t.section, [...(by.get(t.section) ?? []), t]);
    return [...by.entries()].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b, "vi")));
  }, [shown]);

  const toggle = (name: string) => setCollapsed((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n; });
  const chips: [string, string][] = [["open", "Chưa xong"], ["all", "Tất cả"], ...statuses.map((s): [string, string] => [s, statusLabel(s)])];

  return (
    <div className="view">
      <div className="searchbar">
        <Icon name="search" size={16} />
        <input type="search" value={q} placeholder="Tìm việc…" aria-label="Tìm việc" enterKeyHint="search" onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="chips" role="radiogroup" aria-label="Lọc trạng thái">
        {chips.map(([v, l]) => <button key={v} role="radio" aria-checked={filter === v} className={`chip${filter === v ? " on" : ""}`} onClick={() => setFilter(v)}>{l}</button>)}
      </div>
      {groups.map(([name, list]) => {
        const open = !collapsed.has(name);
        return (
          <section key={name || "_"}>
            <GroupHead title={name || "Chưa phân section"} count={list.length} done={list.filter((t) => t.done).length} total={list.length} open={open} onToggle={() => toggle(name)} />
            {open && list.map((t) => <TaskRow key={t.id} t={t} store={store} counts={counts} cats={cats} onOpen={onOpen} onStatus={setStatusFor} day={day} />)}
          </section>
        );
      })}
      {shown.length === 0 && <Empty icon="🔎" title="Không có việc nào khớp" text={q ? "Thử từ khóa khác." : "Đổi bộ lọc hoặc thêm việc mới."} />}
      {statusFor && <StatusSheet store={store} id={statusFor} onClose={() => setStatusFor(null)} />}
    </div>
  );
}

// ------------------------------------------------------------------ Bảng

export function BoardView({ store, onOpen }: Common) {
  const { tasks, counts, cats } = useLists(store);
  const day = today();
  const statuses = store.statuses();
  const [statusFor, setStatusFor] = useState<string | null>(null);
  const [active, setActive] = useState(statuses[0]);
  const scroller = useRef<HTMLDivElement>(null);
  const cols = useRef(new Map<string, HTMLElement>());

  // Đánh dấu cột đang nằm giữa màn hình để tô sáng tab tương ứng.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting && e.intersectionRatio > 0.6) setActive((e.target as HTMLElement).dataset.s ?? "");
    }, { root, threshold: [0.6] });
    cols.current.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [statuses.join("|")]);

  const go = (s: string) => { setActive(s); cols.current.get(s)?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" }); };

  return (
    <div className="view boardview">
      <div className="chips tabs2" role="tablist" aria-label="Cột">
        {statuses.map((s) => (
          <button key={s} role="tab" aria-selected={active === s} className={`chip${active === s ? " on" : ""}`} onClick={() => go(s)}>
            {statusLabel(s)} <b>{tasks.filter((t) => t.status === s).length}</b>
          </button>
        ))}
      </div>
      <div className="board" ref={scroller}>
        {statuses.map((s) => {
          let list = tasks.filter((t) => t.status === s);
          const total = list.length;
          const minutes = list.reduce((m, t) => m + t.est_minutes, 0);
          if (s === "done") list = [...list].sort((a, b) => (b.done_at ?? 0) - (a.done_at ?? 0)).slice(0, 20);
          return (
            <section className="col" key={s} data-s={s} ref={(el) => { if (el) cols.current.set(s, el); else cols.current.delete(s); }}>
              <h2 className="colh"><span>{statusLabel(s)}</span><span className="gc">{total}</span><span className="gsp" />{minutes > 0 && <small>≈ {minutesText(minutes)}</small>}</h2>
              {list.map((t) => <TaskRow key={t.id} t={t} store={store} counts={counts} cats={cats} onOpen={onOpen} onStatus={setStatusFor} day={day} card />)}
              {total > list.length && <p className="hint center">và {total - list.length} việc đã xong trước đó</p>}
              {total === 0 && <p className="hint center">Chưa có việc</p>}
            </section>
          );
        })}
      </div>
      {statusFor && <StatusSheet store={store} id={statusFor} onClose={() => setStatusFor(null)} />}
    </div>
  );
}

export { dayLabel };
