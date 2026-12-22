import { useState } from "react";
import { addDays, minutesText } from "./fmt";
import { type Store, statusLabel, today } from "./store";
import { Icon, Progress } from "./ui";

const EST = [15, 30, 45, 60, 90, 120];

/** Khung sửa việc (hiện từ dưới lên). `id = null` là tạo việc mới. */
export default function Editor({ store, id, defaults, onClose }: {
  store: Store; id: string | null; defaults: { planned_date: string; status: string }; onClose: () => void;
}) {
  const t = id ? store.task(id) : undefined;
  const init = {
    title: t?.title ?? "", status: t?.status ?? defaults.status, cat: t?.category_id ?? "", section: t?.section ?? "",
    planned: t?.planned_date ?? defaults.planned_date, start: t?.start_date ?? "", due: t?.due_date ?? "",
    est: String(t?.est_minutes ?? 30), notes: t?.notes ?? "",
  };
  const [f, setF] = useState(init);
  const set = <K extends keyof typeof init>(k: K, v: (typeof init)[K]) => setF((x) => ({ ...x, [k]: v }));
  const [err, setErr] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [newItem, setNewItem] = useState("");
  const statuses = store.statuses();
  const cats = store.categories();
  const items = id ? store.items(id) : [];
  const dirty = JSON.stringify(f) !== JSON.stringify(init);
  const day = today();

  const close = () => { if (dirty && !confirmDiscard) setConfirmDiscard(true); else onClose(); };

  const save = () => {
    if (!f.title.trim()) return setErr("Cần nhập tên việc");
    if (f.start && f.due && f.start > f.due) return setErr("Ngày bắt đầu không được sau hạn hoàn thành");
    const minutes = Math.min(1440, Math.max(1, Math.round(Number(f.est) || 30)));
    const patch = {
      title: f.title, status: f.status, category_id: f.cat || null, section: f.section.trim().slice(0, 60), planned_date: f.planned,
      start_date: f.start, due_date: f.due, est_minutes: minutes, notes: f.notes.trim() === "" ? null : f.notes,
    };
    if (id) store.updateTask(id, patch); else store.createTask(patch);
    onClose();
  };

  if (id && !t) return null; // việc đã bị xóa ở nơi khác

  const quick = (k: "planned" | "due") => (
    <div className="chips tight" aria-label="Chọn nhanh">
      {([["Hôm nay", 0], ["Ngày mai", 1], ["+7 ngày", 7]] as const).map(([l, n]) => (
        <button type="button" key={l} className={`chip sm${f[k] === addDays(day, n) ? " on" : ""}`} onClick={() => set(k, addDays(day, n))}>{l}</button>
      ))}
    </div>
  );
  const date = (label: string, k: "planned" | "start" | "due") => (
    <div className="drow">
      <span className="dl">{label}</span>
      <span className="dt">
        <input type="date" value={f[k]} aria-label={label} onChange={(e) => set(k, e.target.value)} />
        {f[k] && <button type="button" className="x" aria-label={`Xóa ${label}`} onClick={() => set(k, "")}><Icon name="close" size={14} /></button>}
      </span>
    </div>
  );

  return (
    <div className="sheet-bg" role="dialog" aria-modal="true" aria-label={id ? "Sửa việc" : "Việc mới"}>
      <div className="sheet">
        <header className="sheet-h">
          <button className="link" onClick={close}>Hủy</button>
          <b>{id ? "Chi tiết việc" : "Việc mới"}</b>
          <button className="primary sm" onClick={save}>Lưu</button>
        </header>
        <div className="sheet-b">
          {confirmDiscard && (
            <div className="banner" role="alert">
              <span>Bỏ các thay đổi chưa lưu?</span>
              <span><button className="del sm" onClick={onClose}>Bỏ</button> <button className="sm" onClick={() => setConfirmDiscard(false)}>Tiếp tục sửa</button></span>
            </div>
          )}
          <textarea className="etitle" rows={2} value={f.title} maxLength={200} placeholder="Tên việc" aria-label="Tên việc" autoFocus={!id} onChange={(e) => set("title", e.target.value)} />

          <div className="fgroup">
            <div className="flabel">Trạng thái</div>
            <div className="chips wrap" role="radiogroup" aria-label="Trạng thái">
              {(statuses.includes(f.status) ? statuses : [...statuses, f.status]).map((s) => (
                <button type="button" key={s} role="radio" aria-checked={f.status === s} className={`chip${f.status === s ? " on" : ""}`} onClick={() => set("status", s)}>{statusLabel(s)}</button>
              ))}
            </div>
          </div>

          <div className="fgroup">
            <div className="flabel">Chủ đề</div>
            <div className="chips wrap" role="radiogroup" aria-label="Chủ đề">
              <button type="button" role="radio" aria-checked={f.cat === ""} className={`chip${f.cat === "" ? " on" : ""}`} onClick={() => set("cat", "")}>Không có</button>
              {cats.map((c) => (
                <button type="button" key={c.id} role="radio" aria-checked={f.cat === c.id} className={`chip${f.cat === c.id ? " on" : ""}`} onClick={() => set("cat", c.id)}>
                  <i className="dot" style={{ background: c.color ?? "#9aa7a3" }} />{c.name}
                </button>
              ))}
            </div>
          </div>

          <div className="fgroup">
            <div className="flabel">Ngày</div>
            <div className="dates">
              {date("Lên lịch làm", "planned")}
              {quick("planned")}
              {date("Hạn hoàn thành", "due")}
              {quick("due")}
              {date("Bắt đầu", "start")}
            </div>
          </div>

          <div className="fgroup">
            <div className="flabel">Ước lượng thời gian</div>
            <div className="chips wrap">
              {EST.map((m) => <button type="button" key={m} className={`chip${Number(f.est) === m ? " on" : ""}`} onClick={() => set("est", String(m))}>{minutesText(m)}</button>)}
              <label className="custom">khác <input type="number" inputMode="numeric" min={1} max={1440} value={f.est} aria-label="Ước lượng (phút)" onChange={(e) => set("est", e.target.value)} /> phút</label>
            </div>
          </div>

          <div className="fgroup">
            <div className="flabel">Section</div>
            <input value={f.section} maxLength={60} placeholder="Không có" aria-label="Section" onChange={(e) => set("section", e.target.value)} />
            {store.sections().length > 0 && (
              <div className="chips tight">
                {store.sections().map((s) => <button type="button" key={s} className={`chip sm${f.section === s ? " on" : ""}`} onClick={() => set("section", f.section === s ? "" : s)}>{s}</button>)}
              </div>
            )}
          </div>

          <div className="fgroup">
            <div className="flabel">Ghi chú</div>
            <textarea rows={3} value={f.notes} placeholder="Thêm ghi chú…" aria-label="Ghi chú" onChange={(e) => set("notes", e.target.value)} />
          </div>

          <div className="fgroup">
            <div className="flabel">Việc con {items.length > 0 && <small>{items.filter((i) => i.done).length}/{items.length}</small>}</div>
            {id ? (
              <>
                {items.length > 0 && <Progress done={items.filter((i) => i.done).length} total={items.length} />}
                {items.map((i) => (
                  <div className="item" key={i.id}>
                    <input type="checkbox" checked={i.done} aria-label={i.title} onChange={() => store.toggleItem(i.id)} />
                    <span className={i.done ? "done" : ""}>{i.title}</span>
                    <button type="button" className="x" aria-label={`Xóa việc con ${i.title}`} onClick={() => store.deleteItem(i.id)}><Icon name="close" size={14} /></button>
                  </div>
                ))}
                <input value={newItem} placeholder="+ Thêm việc con rồi Enter" maxLength={200} enterKeyHint="done" aria-label="Thêm việc con" onChange={(e) => setNewItem(e.target.value)}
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
