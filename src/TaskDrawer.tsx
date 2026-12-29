import { useEffect, useState } from "react";
import { statusLabel } from "./flow";

import { api, errText, type TaskItem, type TaskStatus, type WorkCategory } from "./api";
import { Modal } from "./widgets";

/** Khung chi tiết Task và Project. id = null: tạo mới. */
export default function TaskDrawer({
  id,
  defaultDate,
  sections = [],
  defaultProject = "",
  statuses = ["todo", "doing", "done"],
  onClose,
  onChanged,
  notify,
}: {
  id: string | null;
  defaultDate: string;
  sections?: string[];
  defaultProject?: string;
  statuses?: TaskStatus[];
  onClose: () => void;
  onChanged: () => void;
  notify: (m: string) => void;
}) {
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [section, setSection] = useState(defaultProject);
  const [start, setStart] = useState("");
  const [due, setDue] = useState("");
  const [workCategory, setWorkCategory] = useState<WorkCategory>("reactive");
  const [items, setItems] = useState<TaskItem[]>([]);
  const [comments, setComments] = useState<{id:string;comment:string;created_at:number}[]>([]);
  const [pending, setPending] = useState<string[]>([]); // việc con thêm trước khi việc được lưu
  const [newItem, setNewItem] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);

  const load = async (tid: string) => {
    const d = await api.taskDetail(tid);
    setTitle(d.card.title);
    setNotes(d.card.notes ?? "");
    setStatus(d.card.status);
    setSection(d.card.section);
    setStart(d.card.start_date ?? "");
    setDue(d.card.due_date ?? "");
    setWorkCategory(d.card.work_category ?? "reactive");
    setItems(d.items);
    setComments(d.comments);
  };
  useEffect(() => { if (id) load(id).catch((e) => notify(errText(e))); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { notify(errText(e)); } };

  const save = () =>
    run(async () => {
      const legacySchedulingType={proactive:"deep_work",preactive:"deep_work",reactive:"flexible",active:"micro"} as const;
      const tid = await api.saveTask({ id, title, category_id: null, est_minutes: 30, planned_date: "", notes, status, section, start_date: start, due_date: due, recur:"", remind_time:"", scheduling_type: legacySchedulingType[workCategory], work_category:workCategory, priority:"medium", min_session_minutes:25, max_session_minutes:180, max_sessions_per_day:0, execution_mode:"scheduled" });
      if (!id) for (const t of pending) await api.addItem(tid, t);
      notify(id ? "Đã lưu việc" : "Đã thêm việc");
      onChanged();
      onClose();
    });

  const addItem = () =>
    run(async () => {
      const t = newItem.trim();
      if (!t) return;
      if (id) { await api.addItem(id, t); await load(id); onChanged(); } else setPending((p) => [...p, t]);
      setNewItem("");
    });

  return (
    <Modal title={id ? "Chi tiết việc" : "Việc mới"} onClose={onClose}>
      <label className="fld">Tên việc
        <input value={title} autoFocus onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} />
      </label>
      <label className="fld">Project
        <select value={section} onChange={e=>setSection(e.target.value)}>
          <option value="">Ngoài Project</option>{[...new Set([...sections,...(section?[section]:[])])].filter(Boolean).map(x=><option key={x} value={x}>{x}</option>)}
        </select>
      </label>
      {section&&<small className="hint">Hoạt động này được ghi nhận trong Project {section}.</small>}
      <div className="row-inline">
        <label className="fld">Trạng thái
          <select value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
            {(statuses.includes(status) ? statuses : [...statuses, status]).map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
          </select>
        </label>
        <label className="fld">Bắt đầu<input type="date" value={start} max={due || undefined} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="fld">Hoàn thành trước<input type="date" value={due} min={start || undefined} onChange={(e) => setDue(e.target.value)} /></label>
      </div>
      <div className="row-inline">
        <label className={`fld work-${workCategory}`}>Phân loại công việc
          <select className={`work-${workCategory}`} value={workCategory} onChange={e=>setWorkCategory(e.target.value as WorkCategory)}>
            <option value="proactive">Proactive — chủ động, cường độ cao, tác động cao</option><option value="reactive">Reactive — phản hồi, cường độ cao, tác động thấp</option><option value="active">Active — thực thi, cường độ thấp, tác động thấp</option><option value="preactive">Preactive — chuẩn bị, cường độ thấp, tác động cao</option>
          </select>
        </label>
        <small className="hint">Ví dụ: Proactive — giải quyết vấn đề, quyết định quan trọng; Reactive — họp, hỗ trợ; Active — thủ tục, email; Preactive — lập kế hoạch, nhìn lại, chốt việc dở.</small>
      </div>
      <label className="fld">Ghi chú
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Chi tiết, đường dẫn, lưu ý…" />
      </label>
      {comments.length>0&&<div className="fld"><span>Kết quả đã lưu từ Daily</span><div className="task-comments">{comments.map(c=><article key={c.id}><small>{new Date(c.created_at).toLocaleString("vi-VN")}</small><p>{c.comment}</p></article>)}</div></div>}

      <div className="fld">
        <span>Việc con {id ? (items.length ? `(${items.filter((i) => i.done).length}/${items.length})` : "") : pending.length ? `(${pending.length})` : ""}</span>
        <ul className="subitems">
          {items.map((i) => (
            <li key={i.id} className={i.done ? "done" : ""}>
              <label>
                <input type="checkbox" checked={i.done} onChange={(e) => run(async () => { await api.setItemDone(i.id, e.target.checked); await load(id!); onChanged(); })} />
                <span>{i.title}</span>
              </label>
              <button className="link danger" onClick={() => run(async () => { await api.deleteItem(i.id); await load(id!); onChanged(); })}>Xóa</button>
            </li>
          ))}
          {pending.map((t, k) => (
            <li key={`p${k}`}>
              <label><input type="checkbox" disabled /><span>{t}</span></label>
              <button className="link danger" onClick={() => setPending((p) => p.filter((_, j) => j !== k))}>Xóa</button>
            </li>
          ))}
        </ul>
        <div className="row-inline">
          <input className="grow" value={newItem} placeholder="Thêm việc con rồi Enter" onChange={(e) => setNewItem(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addItem()} />
          <button onClick={addItem} disabled={!newItem.trim()}>Thêm</button>
        </div>
      </div>

      <div className="actions">
        <button className="primary" disabled={!title.trim()} onClick={save}>Lưu</button>
        <button onClick={onClose}>Đóng</button>
        {id && (confirmDel
          ? <button className="danger-solid" onClick={() => run(async () => { await api.deleteTask(id); notify("Đã xóa việc"); onChanged(); onClose(); })}>Bấm lần nữa để xóa</button>
          : <button className="danger-outline" onClick={() => setConfirmDel(true)}>Xóa việc</button>)}
      </div>
    </Modal>
  );
}
