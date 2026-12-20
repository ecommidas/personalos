import { useState } from "react";
import { type Store, statusLabel } from "./store";

/** Khung sửa việc (hiện từ dưới lên). `id = null` là tạo việc mới. */
export default function Editor({ store, id, defaults, onClose }: {
  store: Store; id: string | null; defaults: { planned_date: string; status: string }; onClose: () => void;
}) {
  const t = id ? store.task(id) : undefined;
  const [title, setTitle] = useState(t?.title ?? "");
  const [status, setStatus] = useState(t?.status ?? defaults.status);
  const [cat, setCat] = useState(t?.category_id ?? "");
  const [section, setSection] = useState(t?.section ?? "");
  const [planned, setPlanned] = useState(t?.planned_date ?? defaults.planned_date);
  const [start, setStart] = useState(t?.start_date ?? "");
  const [due, setDue] = useState(t?.due_date ?? "");
  const [est, setEst] = useState(String(t?.est_minutes ?? 30));
  const [notes, setNotes] = useState(t?.notes ?? "");
  const [err, setErr] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [newItem, setNewItem] = useState("");
  const statuses = store.statuses();
  const items = id ? store.items(id) : [];

  const save = () => {
    if (!title.trim()) return setErr("Cần nhập tên việc");
    if (start && due && start > due) return setErr("Ngày bắt đầu không được sau hạn hoàn thành");
    const minutes = Math.min(1440, Math.max(1, Math.round(Number(est) || 30)));
    const patch = {
      title, status, category_id: cat || null, section: section.trim().slice(0, 60), planned_date: planned, start_date: start,
      due_date: due, est_minutes: minutes, notes: notes.trim() === "" ? null : notes,
    };
    if (id) store.updateTask(id, patch); else store.createTask(patch);
    onClose();
  };

  const dateField = (label: string, v: string, set: (s: string) => void) => (
    <label className="fld">{label}
      <span className="dt">
        <input type="date" value={v} onChange={(e) => set(e.target.value)} />
        {v && <button type="button" className="x" aria-label={`Xóa ${label}`} onClick={() => set("")}>×</button>}
      </span>
    </label>
  );

  if (id && !t) return null; // việc đã bị xóa ở nơi khác

  return (
    <div className="sheet-bg" role="dialog" aria-modal="true" aria-label={id ? "Sửa việc" : "Việc mới"}>
      <div className="sheet">
        <header className="sheet-h">
          <button className="link" onClick={onClose}>Hủy</button>
          <b>{id ? "Sửa việc" : "Việc mới"}</b>
          <button className="primary" onClick={save}>Lưu</button>
        </header>
        <div className="sheet-b">
          <label className="fld">Tên việc
            <input value={title} maxLength={200} autoFocus={!id} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <div className="two">
            <label className="fld">Trạng thái
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                {(statuses.includes(status) ? statuses : [...statuses, status]).map((s) => <option key={s} value={s}>{statusLabel(s)}</option>)}
              </select>
            </label>
            <label className="fld">Chủ đề
              <select value={cat} onChange={(e) => setCat(e.target.value)}>
                <option value="">Không có</option>
                {store.categories().map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          </div>
          <label className="fld">Section
            <input list="sections" value={section} maxLength={60} placeholder="Không có" onChange={(e) => setSection(e.target.value)} />
            <datalist id="sections">{store.sections().map((s) => <option key={s} value={s} />)}</datalist>
          </label>
          <div className="two">
            {dateField("Lên lịch", planned, setPlanned)}
            {dateField("Hạn hoàn thành", due, setDue)}
          </div>
          <div className="two">
            {dateField("Bắt đầu", start, setStart)}
            <label className="fld">Ước lượng (phút)
              <input type="number" inputMode="numeric" min={1} max={1440} value={est} onChange={(e) => setEst(e.target.value)} />
            </label>
          </div>
          <label className="fld">Ghi chú
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>

          <div className="fld">Việc con
            {id ? (
              <>
                {items.map((i) => (
                  <div className="item" key={i.id}>
                    <input type="checkbox" checked={i.done} aria-label={i.title} onChange={() => store.toggleItem(i.id)} />
                    <span className={i.done ? "done" : ""}>{i.title}</span>
                    <button type="button" className="x" aria-label={`Xóa việc con ${i.title}`} onClick={() => store.deleteItem(i.id)}>×</button>
                  </div>
                ))}
                <input value={newItem} placeholder="+ Thêm việc con rồi Enter" maxLength={200} onChange={(e) => setNewItem(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && newItem.trim()) { store.addItem(id, newItem); setNewItem(""); } }} />
              </>
            ) : <small className="hint">Lưu việc trước, sau đó thêm việc con.</small>}
          </div>

          {err && <p className="err" role="alert">{err}</p>}
          {id && (
            <div className="danger">
              {confirmDel
                ? <><span>Xóa việc này?</span> <button className="del" onClick={() => { store.deleteTask(id); onClose(); }}>Xóa</button> <button onClick={() => setConfirmDel(false)}>Không</button></>
                : <button className="del" onClick={() => setConfirmDel(true)}>Xóa việc</button>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
