import { useState } from "react";
import type { Category, TaskCard } from "./api";
import { addDays, fmtDM, fromYmd, monthGrid, sameDay, startOfWeek, toYmd, WEEKDAYS } from "./dates";
import { fmtDuration } from "./format";
import { CatChip } from "./widgets";

export type Handlers = {
  today: string;
  onToggle: (id: string, done: boolean) => void;
  onOpen: (id: string) => void;
  onMove: (id: string, date: string | null) => void;
  onQuickAdd: (title: string, date: string | null, est: number, cat: string) => void;
  onOpenDay: (date: string) => void;
};

const stat = (cards: TaskCard[]) => ({
  total: cards.length,
  done: cards.filter((c) => c.done).length,
  est: cards.reduce((s, c) => s + c.est_minutes, 0),
  estDone: cards.filter((c) => c.done).reduce((s, c) => s + c.est_minutes, 0),
});

/** Thuộc tính cho vùng thả: kéo thẻ vào đây để đổi ngày (null = Chưa lên lịch). */
function dropProps(date: string | null, onMove: Handlers["onMove"]) {
  return {
    onDragOver: (e: React.DragEvent<HTMLElement>) => { e.preventDefault(); e.currentTarget.classList.add("dragover"); },
    onDragLeave: (e: React.DragEvent<HTMLElement>) => e.currentTarget.classList.remove("dragover"),
    onDrop: (e: React.DragEvent<HTMLElement>) => {
      e.preventDefault();
      e.currentTarget.classList.remove("dragover");
      const id = e.dataTransfer.getData("text/plain");
      if (id) onMove(id, date);
    },
  };
}

export function TaskCardView({ t, compact, h }: { t: TaskCard; compact?: boolean; h: Handlers }) {
  const overdue = !!t.planned_date && t.planned_date < h.today && !t.done;
  return (
    <div
      className={`tcard${t.done ? " done" : ""}${overdue ? " overdue" : ""}${compact ? " compact" : ""}`}
      style={{ borderLeftColor: t.color ?? "var(--line)" }}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }}
      onClick={() => h.onOpen(t.id)}
      onKeyDown={(e) => e.key === "Enter" && h.onOpen(t.id)}
      role="button"
      tabIndex={0}
      title={t.title}
    >
      <input type="checkbox" checked={t.done} aria-label={`Hoàn thành: ${t.title}`} onClick={(e) => e.stopPropagation()} onChange={(e) => h.onToggle(t.id, e.target.checked)} />
      <div className="tc-body">
        <div className="tc-title">{t.title}</div>
        {!compact && (
          <div className="tc-meta">
            {t.category_name && <CatChip name={t.category_name} color={t.color ?? "#9aa7a3"} />}
            <small>≈ {fmtDuration(t.est_minutes * 60000)}</small>
            {t.due_date && t.due_date !== t.planned_date && <small>hạn {t.due_date}</small>}
            {t.items_total > 0 && <small>việc con {t.items_done}/{t.items_total}</small>}
            {t.notes && <small>ghi chú</small>}
            {overdue && <small className="down">quá hạn {t.planned_date}</small>}
          </div>
        )}
      </div>
    </div>
  );
}

function QuickAdd({ date, h, placeholder }: { date: string | null; h: Handlers; placeholder?: string }) {
  const [v, setV] = useState("");
  return (
    <input
      className="quick"
      value={v}
      placeholder={placeholder ?? "+ Thêm việc, Enter"}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter" && v.trim()) { h.onQuickAdd(v.trim(), date, 30, ""); setV(""); } }}
      aria-label="Thêm việc nhanh"
    />
  );
}

// ------------------------------------------------------------------ Ngày

export function DayView({ date, cards, backlog, cats, h }: { date: string; cards: TaskCard[]; backlog: TaskCard[]; cats: Category[]; h: Handlers }) {
  const [title, setTitle] = useState("");
  const [est, setEst] = useState(30);
  const [cat, setCat] = useState("");
  const [later, setLater] = useState(false);
  const todo = cards.filter((c) => !c.done);
  const done = cards.filter((c) => c.done);
  const s = stat(cards);
  const add = () => { if (title.trim()) { h.onQuickAdd(title.trim(), later ? null : date, est, cat); setTitle(""); } };

  return (
    <div className="dayview">
      <div className="daymain" {...dropProps(date, h.onMove)}>
        <div className="form addtask">
          <div className="row-inline">
            <input className="grow" value={title} placeholder="Việc cần làm (Enter để thêm)" aria-label="Tên việc"
              onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
            <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Chủ đề">
              <option value="">Chủ đề…</option>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <label className="inl">Ước lượng <input type="number" min={1} max={1440} value={est} onChange={(e) => setEst(Math.max(1, Number(e.target.value) || 1))} /> phút</label>
            <button className="primary" disabled={!title.trim()} onClick={add}>Thêm</button>
          </div>
          <div className="presets">
            {[15, 30, 60, 90, 120].map((p) => <button key={p} className={est === p ? "chipbtn on" : "chipbtn"} onClick={() => setEst(p)}>{p >= 60 ? `${p / 60}h` : `${p}m`}</button>)}
            <label className="toggle"><input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} /> Chưa lên lịch</label>
          </div>
        </div>

        <h3 className="sub-h">Cần làm ({todo.length})</h3>
        {todo.length === 0 ? <p className="empty">{cards.length ? "Đã xong hết việc của ngày này." : "Chưa có việc nào. Thêm ở trên hoặc kéo thẻ từ “Chưa lên lịch” sang."}</p> : todo.map((t) => <TaskCardView key={t.id} t={t} h={h} />)}
        {done.length > 0 && <h3 className="sub-h">Đã xong ({done.length})</h3>}
        {done.map((t) => <TaskCardView key={t.id} t={t} h={h} />)}
      </div>

      <aside className="dayside">
        <div className="panel inner">
          <h3 className="sub-h">Tiến độ ngày</h3>
          <div className="big">{s.total ? `${s.done}/${s.total}` : "—"}</div>
          <span className="progress"><i style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} /></span>
          <small className="sub">Ước lượng đã xong {fmtDuration(s.estDone * 60000)} / {fmtDuration(s.est * 60000)}</small>
        </div>
        <div className="panel inner dropbox" {...dropProps(null, h.onMove)}>
          <h3 className="sub-h">Chưa lên lịch ({backlog.length})</h3>
          {backlog.length === 0 ? <p className="empty">Kéo thẻ vào đây để bỏ ngày.</p> : backlog.map((t) => (
            <div key={t.id} className="backrow">
              <TaskCardView t={t} compact h={h} />
              <button className="link" onClick={() => h.onMove(t.id, date)}>Đưa vào ngày này</button>
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}

// ------------------------------------------------------------------ Tuần

export function WeekView({ anchor, cards, backlog, h }: { anchor: Date; cards: TaskCard[]; backlog: TaskCard[]; h: Handlers }) {
  const monday = startOfWeek(anchor);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  return (
    <div className="weekview">
      {days.map((d, i) => {
        const ymd = toYmd(d);
        const list = cards.filter((c) => c.planned_date === ymd);
        const s = stat(list);
        return (
          <div key={ymd} className={`wcol${ymd === h.today ? " istoday" : ""}`} {...dropProps(ymd, h.onMove)}>
            <button className="whead" onClick={() => h.onOpenDay(ymd)} title="Mở chế độ Ngày">
              <b>{WEEKDAYS[i]} {fmtDM(d)}</b>
              <small>{s.total ? `${s.done}/${s.total} · ${fmtDuration(s.est * 60000)}` : "trống"}</small>
              <span className="progress"><i style={{ width: `${s.total ? (s.done / s.total) * 100 : 0}%` }} /></span>
            </button>
            <div className="wcards">{list.map((t) => <TaskCardView key={t.id} t={t} h={h} />)}</div>
            <QuickAdd date={ymd} h={h} />
          </div>
        );
      })}
      <div className="wcol backlogcol" {...dropProps(null, h.onMove)}>
        <div className="whead static"><b>Chưa lên lịch</b><small>{backlog.length} việc</small></div>
        <div className="wcards">{backlog.map((t) => <TaskCardView key={t.id} t={t} h={h} />)}</div>
        <QuickAdd date={null} h={h} />
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ Tháng

export function MonthView({ anchor, cards, h }: { anchor: Date; cards: TaskCard[]; h: Handlers }) {
  const weeks = monthGrid(anchor);
  return (
    <div className="monthview">
      <div className="mhead">{WEEKDAYS.map((w) => <div key={w}>{w}</div>)}</div>
      {weeks.map((wk, r) => (
        <div key={r} className="mrow">
          {wk.map((d) => {
            const ymd = toYmd(d);
            const list = cards.filter((c) => c.planned_date === ymd);
            const s = stat(list);
            const other = d.getMonth() !== anchor.getMonth();
            return (
              <div key={ymd} className={`mcell${other ? " other" : ""}${sameDay(d, fromYmd(h.today)) ? " istoday" : ""}`} {...dropProps(ymd, h.onMove)}>
                <button className="mnum" onClick={() => h.onOpenDay(ymd)} title="Mở chế độ Ngày">{d.getDate()}</button>
                {s.total > 0 && <small className="mprog">{s.done}/{s.total}</small>}
                {list.slice(0, 4).map((t) => <TaskCardView key={t.id} t={t} compact h={h} />)}
                {list.length > 4 && <button className="link more" onClick={() => h.onOpenDay(ymd)}>+{list.length - 4} nữa</button>}
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
