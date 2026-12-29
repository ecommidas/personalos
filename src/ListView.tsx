import { useMemo, useState } from "react";
import { api, type TaskCard, type TaskStatus, type TaskItem } from "./api";
import { dragId, dropHighlight, insertBefore, isOverdue, recurLabel, statusLabel, type FlowProps } from "./flow";
import { CheckCircle, Tag } from "./ui";

const NO_SECTION = "Chưa phân section";

/** Danh sách theo section (kiểu Asana): thu gọn, sửa nhanh tại chỗ, kéo thả đổi thứ tự hoặc đổi section. */
export default function ListView({ cards, today, onOpen, onToggle, run, statuses, sections=[] }: FlowProps & {sections?:string[]}) {
  const [extra, setExtra] = useState<string[]>([]); // section mới tạo, chưa có việc nào
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [newSection, setNewSection] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);

  /** Đổi tên section: áp dụng cho mọi việc thuộc section đó (kể cả việc đang bị bộ lọc ẩn). */
  const renameSection = () => {
    if (!renaming) return;
    const { from } = renaming;
    const to = renaming.to.trim().slice(0, 60);
    setRenaming(null);
    if (!to || to === from) return;
    void run(async () => {
      await api.manageProjects("rename",[from],to);
      setExtra((x) => x.map((s) => (s === from ? to : s)));
      setCollapsed((s) => { if (!s.has(from)) return s; const n = new Set(s); n.delete(from); n.add(to); return n; });
    });
  };

  const groups = useMemo(() => {
    const by = new Map<string, TaskCard[]>([["", []]]);
    for (const c of cards) {
      const list = by.get(c.section);
      if (list) list.push(c); else by.set(c.section, [c]);
    }
    for (const s of [...sections,...extra]) if (!by.has(s)) by.set(s, []);
    const names = [...by.keys()].filter((k) => k !== "").sort((a, b) => a.localeCompare(b, "vi"));
    return ["", ...names].map((name) => ({ name, items: by.get(name)! }));
  }, [cards, extra, sections]);

  const toggle = (name: string) =>
    setCollapsed((s) => { const n = new Set(s); if (n.has(name)) n.delete(name); else n.add(name); return n; });

  const addSection = () => {
    const name = (newSection ?? "").trim().slice(0, 60);
    setNewSection(null);
    if (name) void run(async()=>{await api.manageProjects("create",[],name);setExtra(x=>x.includes(name)?x:[...x,name]);});
  };

  const moveInto = (name: string, items: TaskCard[], id: string, beforeId: string | null) =>
    run(() => api.reorderTasks(insertBefore(items.map((c) => c.id), id, beforeId), undefined, name));

  return (
    <div className="lview">
      <div className="lhead" aria-hidden="true">
        <span /><span>Tên việc</span><span>Chủ đề</span><span>Trạng thái</span><span>Hạn</span><span className="r">Ước lượng</span><span />
      </div>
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
              {renaming?.from === name && name !== "" ? (
                <input className="secname" autoFocus maxLength={60} value={renaming.to} aria-label="Tên section"
                  onChange={(e) => setRenaming({ from: name, to: e.target.value })} onBlur={renameSection}
                  onKeyDown={(e) => { if (e.key === "Enter") renameSection(); if (e.key === "Escape") setRenaming(null); }} />
              ) : (
                <b onDoubleClick={name ? () => setRenaming({ from: name, to: name }) : undefined}
                  title={name ? "Bấm đúp để đổi tên section" : undefined} className={name ? "secname-label" : undefined}>{name || NO_SECTION}</b>
              )}
              <small>{done}/{items.length}</small>
            </header>
            {open && (
              <>
                {items.map((t) => (
                  <Row key={t.id} t={t} today={today} onOpen={onOpen} onToggle={onToggle} run={run} statuses={statuses}
                    onDropOn={(id) => moveInto(name, items, id, t.id)} />
                ))}
                <QuickAdd placeholder="+ Thêm việc" onAdd={(title) =>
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

function Row({ t, today, onOpen, onToggle, run, statuses, onDropOn }: Pick<FlowProps, "today" | "onOpen" | "onToggle" | "run" | "statuses"> & { t: TaskCard; onDropOn: (id: string) => void }) {
  const overdue = isOverdue(t, today);
  const [expanded,setExpanded]=useState(false);const [items,setItems]=useState<TaskItem[]>([]);
  const toggleChildren=async()=>{if(!expanded){try{setItems((await api.taskDetail(t.id)).items);}catch{return;}}setExpanded(!expanded);};
  return (
    <div
      className={`lrow work-${t.work_category}${t.done ? " done" : ""}${overdue ? " overdue" : ""}`}
      style={{ borderLeftColor: ({proactive:"#d64545",reactive:"#ee8b2d",active:"#e6bb29",preactive:"#2fa879"} as const)[t.work_category] }}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }}
      onDragOver={dropHighlight.over}
      onDragLeave={dropHighlight.leave}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.remove("dragover"); const id = dragId(e); if (id && id !== t.id) onDropOn(id); }}
    >
      <CheckCircle checked={t.done} label={`Hoàn thành: ${t.title}`} onChange={(v) => onToggle(t.id, v)} />
      <button className="ltitle" onClick={() => onOpen(t.id)} title={t.title}>{t.title}{t.recur && <i className="rec" title={`Lặp lại: ${recurLabel(t.recur)}`}> ↻</i>}</button>
      <span className="lcat">{t.category_name && <Tag name={t.category_name} color={t.color ?? "#9aa7a3"} />}</span>
      <select value={t.status} aria-label="Trạng thái" onChange={(e) => run(() => api.setTaskStatus(t.id, e.target.value as TaskStatus))}>
        {(statuses.includes(t.status) ? statuses : [...statuses, t.status]).map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
      </select>
      <input type="date" value={t.due_date ?? ""} min={t.start_date ?? undefined} aria-label="Hạn hoàn thành"
        onChange={(e) => run(() => api.setTaskDates(t.id, t.start_date, e.target.value || null))} />
      {t.items_total>0&&<button className="lsub task-child-toggle" aria-expanded={expanded} onClick={toggleChildren}>{expanded?"⌄":"›"} {t.items_done}/{t.items_total}</button>}
      {expanded&&<div className="task-child-list">{items.map(i=><label key={i.id}><input type="checkbox" checked={i.done} onChange={async()=>{await api.setItemDone(i.id,!i.done);setItems(await api.taskDetail(t.id).then(x=>x.items));}}/><button onClick={()=>onOpen(t.id)} title="Mở việc mẹ">{i.title} ↗</button></label>)}</div>}
    </div>
  );
}

export function QuickAdd({ placeholder, onAdd, autoFocus = false, onCancel }: {
  placeholder: string; onAdd: (title: string) => void; autoFocus?: boolean; onCancel?: () => void;
}) {
  const [v, setV] = useState("");
  return (
    <input className="quickadd" value={v} maxLength={200} placeholder={placeholder} aria-label={placeholder} autoFocus={autoFocus}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => { if (!v.trim()) onCancel?.(); }}
      onKeyDown={(e) => {
        if (e.key === "Enter" && v.trim()) { onAdd(v.trim()); setV(""); }
        if (e.key === "Escape") { setV(""); onCancel?.(); }
      }} />
  );
}
