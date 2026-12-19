import { useMemo, useState } from "react";
import { api, type TaskCard, type TaskStatus } from "./api";
import { dragId, dropHighlight, insertBefore, isOverdue, STATUS_LABEL, type FlowProps } from "./flow";
import { fmtDuration } from "./format";
import { CatChip } from "./widgets";

const NO_SECTION = "Chưa phân section";

/** Danh sách theo section (kiểu Asana): thu gọn, sửa nhanh tại chỗ, kéo thả đổi thứ tự hoặc đổi section. */
export default function ListView({ cards, today, onOpen, onToggle, run }: FlowProps) {
  const [extra, setExtra] = useState<string[]>([]); // section mới tạo, chưa có việc nào
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [newSection, setNewSection] = useState<string | null>(null);

  const groups = useMemo(() => {
    const by = new Map<string, TaskCard[]>([["", []]]);
    for (const c of cards) {
      const list = by.get(c.section);
      if (list) list.push(c); else by.set(c.section, [c]);
    }
    for (const s of extra) if (!by.has(s)) by.set(s, []);
    const names = [...by.keys()].filter((k) => k !== "").sort((a, b) => a.localeCompare(b, "vi"));
    return ["", ...names].map((name) => ({ name, items: by.get(name)! }));
  }, [cards, extra]);

  const toggle = (name: string) =>
    setCollapsed((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n; });

  const addSection = () => {
    const name = (newSection ?? "").trim().slice(0, 60);
    setNewSection(null);
    if (name) setExtra((x) => (x.includes(name) ? x : [...x, name]));
  };

  const moveInto = (name: string, items: TaskCard[], id: string, beforeId: string | null) =>
    run(() => api.reorderTasks(insertBefore(items.map((c) => c.id), id, beforeId), undefined, name));

  return (
    <div className="lview">
      {groups.map(({ name, items }) => {
        const open = !collapsed.has(name);
        const done = items.filter((c) => c.done).length;
        return (
          <section key={name || "_"} className="lgroup">
            <header
              className="lgroup-h"
              onDragOver={dropHighlight.over}
              onDragLeave={dropHighlight.leave}
              onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove("dragover"); const id = dragId(e); if (id) moveInto(name, items, id, null); }}
            >
              <button className="link" aria-expanded={open} onClick={() => toggle(name)}>{open ? "▾" : "▸"}</button>
              <b>{name || NO_SECTION}</b>
              <small>{done}/{items.length}</small>
            </header>
            {open && (
              <>
                {items.map((t) => (
                  <Row key={t.id} t={t} today={today} onOpen={onOpen} onToggle={onToggle} run={run}
                    onDropOn={(id) => moveInto(name, items, id, t.id)} />
                ))}
                <QuickAdd placeholder="+ Thêm việc rồi Enter" onAdd={(title) =>
                  run(async () => {
                    const id = await api.saveTask({ title, category_id: null, est_minutes: 30, planned_date: "", status: "todo", section: name });
                    await api.reorderTasks([...items.map((c) => c.id), id], undefined, name);
                  })} />
              </>
            )}
          </section>
        );
      })}
      <div className="lnewsec">
        {newSection === null
          ? <button onClick={() => setNewSection("")}>+ Thêm section</button>
          : <input autoFocus maxLength={60} value={newSection} placeholder="Tên section rồi Enter" aria-label="Tên section mới"
              onChange={(e) => setNewSection(e.target.value)} onBlur={addSection}
              onKeyDown={(e) => { if (e.key === "Enter") addSection(); if (e.key === "Escape") setNewSection(null); }} />}
      </div>
    </div>
  );
}

function Row({ t, today, onOpen, onToggle, run, onDropOn }: Pick<FlowProps, "today" | "onOpen" | "onToggle" | "run"> & { t: TaskCard; onDropOn: (id: string) => void }) {
  const overdue = isOverdue(t, today);
  return (
    <div
      className={`lrow${t.done ? " done" : ""}${overdue ? " overdue" : ""}`}
      style={{ borderLeftColor: t.color ?? "var(--line)" }}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }}
      onDragOver={dropHighlight.over}
      onDragLeave={dropHighlight.leave}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.remove("dragover"); const id = dragId(e); if (id && id !== t.id) onDropOn(id); }}
    >
      <input type="checkbox" checked={t.done} aria-label={`Hoàn thành: ${t.title}`} onChange={(e) => onToggle(t.id, e.target.checked)} />
      <button className="ltitle" onClick={() => onOpen(t.id)} title={t.title}>{t.title}</button>
      <span className="lcat">{t.category_name && <CatChip name={t.category_name} color={t.color ?? "#9aa7a3"} />}</span>
      <select value={t.status} aria-label="Trạng thái" onChange={(e) => run(() => api.setTaskStatus(t.id, e.target.value as TaskStatus))}>
        {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
      </select>
      <input type="date" value={t.due_date ?? ""} min={t.start_date ?? undefined} aria-label="Hạn hoàn thành"
        onChange={(e) => run(() => api.setTaskDates(t.id, t.start_date, e.target.value || null))} />
      <small className="lest">≈ {fmtDuration(t.est_minutes * 60000)}</small>
      <small className="lsub">{t.items_total > 0 ? `${t.items_done}/${t.items_total}` : ""}</small>
    </div>
  );
}

export function QuickAdd({ placeholder, onAdd }: { placeholder: string; onAdd: (title: string) => void }) {
  const [v, setV] = useState("");
  return (
    <input className="quickadd" value={v} maxLength={200} placeholder={placeholder} aria-label={placeholder}
      onChange={(e) => setV(e.target.value)}
      onKeyDown={(e) => { if (e.key === "Enter" && v.trim()) { onAdd(v.trim()); setV(""); } }} />
  );
}
