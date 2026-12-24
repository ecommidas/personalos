import { useState } from "react";
import { api, type TaskCard, type TaskStatus } from "./api";
import { dateText, recurLabel, dragId, dropHighlight, insertBefore, isBuiltinStatus, isOverdue, statusLabel, type FlowProps } from "./flow";
import { fmtDuration } from "./format";
import { QuickAdd } from "./ListView";
import { CheckCircle, Tag } from "./ui";

type BoardProps = FlowProps & {
  /** Trả về thông báo lỗi nếu tên cột không hợp lệ, null nếu đã thêm. */
  onAddColumn: (name: string) => string | null;
  onDeleteColumn: (name: string) => Promise<void>;
  /** Trả về thông báo lỗi nếu tên mới không hợp lệ, null nếu đã đổi. */
  onRenameColumn: (from: string, to: string) => string | null;
};

/** Bảng theo trạng thái (kiểu Asana/Kanban): kéo thẻ giữa các cột để đổi trạng thái, thêm/đổi tên/xóa cột tự đặt. */
export default function BoardView({ cards, today, onOpen, onToggle, run, statuses, onAddColumn, onRenameColumn, onDeleteColumn }: BoardProps) {
  const [adding, setAdding] = useState<string | null>(null);
  const [addErr, setAddErr] = useState("");
  const [addingTask, setAddingTask] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ from: string; to: string; err: string } | null>(null);
  const by = (s: TaskStatus) => cards.filter((c) => c.status === s);

  const moveInto = (status: TaskStatus, id: string, beforeId: string | null) =>
    run(() => api.reorderTasks(insertBefore(by(status).map((c) => c.id), id, beforeId), status));

  const submitColumn = () => {
    const err = onAddColumn(adding ?? "");
    if (err) { setAddErr(err); return; }
    setAdding(null);
    setAddErr("");
  };
  const submitRename = () => {
    if (!renaming) return;
    const err = onRenameColumn(renaming.from, renaming.to);
    if (err) setRenaming({ ...renaming, err }); else setRenaming(null);
  };

  return (
    <div className="board2">
      {statuses.map((status) => {
        const items = by(status);
        const est = items.reduce((s, c) => s + c.est_minutes, 0);
        const custom = !isBuiltinStatus(status);
        return (
          <section
            key={status}
            className="bcol2"
            onDragOver={dropHighlight.over}
            onDragLeave={dropHighlight.leave}
            onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove("dragover"); const id = dragId(e); if (id) moveInto(status, id, null); }}
          >
            <header className="bcol2-h" title={`Ước lượng ${fmtDuration(est * 60000)}`}>
              {renaming?.from === status ? (
                <span className="bcol-rename">
                  <input autoFocus maxLength={30} value={renaming.to} aria-label="Tên cột"
                    onChange={(e) => setRenaming({ from: status, to: e.target.value, err: "" })}
                    onBlur={submitRename}
                    onKeyDown={(e) => { if (e.key === "Enter") submitRename(); if (e.key === "Escape") setRenaming(null); }} />
                  {renaming.err && <small className="down">{renaming.err}</small>}
                </span>
              ) : (
                <b onDoubleClick={custom ? () => setRenaming({ from: status, to: status, err: "" }) : undefined}
                  title={custom ? "Bấm đúp để đổi tên cột" : undefined}>{statusLabel(status)}</b>
              )}
              <span className="cnt2">{items.length}</span>
              {custom && (
                <button className="bcol-x" aria-label={`Xóa cột ${status}`} title="Xóa cột" onClick={() => setConfirmDel(status)}>×</button>
              )}
            </header>
            <div className="bcol2-b">
              {confirmDel === status && (
                <div className="bcol-confirm" role="alertdialog">
                  <span>Xóa cột “{status}”? Việc trong cột sẽ chuyển về “Chưa làm”.</span>
                  <div>
                    <button className="primary" onClick={() => { setConfirmDel(null); onDeleteColumn(status); }}>Xóa cột</button>
                    <button onClick={() => setConfirmDel(null)}>Hủy</button>
                  </div>
                </div>
              )}
              {items.map((t) => (
                <Card key={t.id} t={t} today={today} onOpen={onOpen} onToggle={onToggle} onDropOn={(id) => moveInto(status, id, t.id)} />
              ))}
              {addingTask === status ? (
                <QuickAdd placeholder="Tên việc rồi Enter" autoFocus onCancel={() => setAddingTask(null)} onAdd={(title) =>
                  run(async () => {
                    const id = await api.saveTask({ title, category_id: null, est_minutes: 30, planned_date: "", status });
                    await api.reorderTasks([...items.map((c) => c.id), id], status);
                  })} />
              ) : (
                <button className="addtask" onClick={() => setAddingTask(status)}><span>+</span> Thêm việc</button>
              )}
            </div>
          </section>
        );
      })}

      <div className="bcol2-add">
        {adding === null ? (
          <button className="addtask wide" onClick={() => { setAdding(""); setAddErr(""); }}><span>+</span> Thêm cột</button>
        ) : (
          <div className="bcol-addform">
            <input autoFocus maxLength={30} value={adding} placeholder="Tên cột rồi Enter" aria-label="Tên cột mới"
              onChange={(e) => { setAdding(e.target.value); setAddErr(""); }}
              onKeyDown={(e) => { if (e.key === "Enter") submitColumn(); if (e.key === "Escape") { setAdding(null); setAddErr(""); } }} />
            {addErr && <small className="down">{addErr}</small>}
            <div>
              <button className="primary" onClick={submitColumn}>Thêm</button>
              <button onClick={() => { setAdding(null); setAddErr(""); }}>Hủy</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function Card({ t, today, onOpen, onToggle, onDropOn }: Pick<FlowProps, "today" | "onOpen" | "onToggle"> & { t: TaskCard; onDropOn: (id: string) => void }) {
  const overdue = isOverdue(t, today);
  const dates = dateText(t);
  return (
    <div
      className={`bcard2${t.done ? " done" : ""}${overdue ? " overdue" : ""}`}
      draggable
      role="button"
      tabIndex={0}
      onClick={() => onOpen(t.id)}
      onKeyDown={(e) => e.key === "Enter" && onOpen(t.id)}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }}
      onDragOver={dropHighlight.over}
      onDragLeave={dropHighlight.leave}
      onDrop={(e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.remove("dragover"); const id = dragId(e); if (id && id !== t.id) onDropOn(id); }}
    >
      <div className="bcard2-top">
        <CheckCircle checked={t.done} label={`Hoàn thành: ${t.title}`} onChange={(v) => onToggle(t.id, v)} />
        <span className="bcard2-title">{t.title}</span>
      </div>
      {t.category_name && <div className="bcard2-tags"><Tag name={t.category_name} color={t.color ?? "#9aa7a3"} /></div>}
      <div className="bcard2-meta">
        {dates && <span className={overdue ? "down" : ""}>{dates}</span>}
        {t.section && <span>{t.section}</span>}
        {t.items_total > 0 && <span>{t.items_done}/{t.items_total} việc con</span>}
        <span>≈ {fmtDuration(t.est_minutes * 60000)}</span>
        {t.recur && <span title="Việc lặp lại">↻ {recurLabel(t.recur)}</span>}
        {t.remind_time && <span title="Giờ nhắc trên iPhone">⏰ {t.remind_time}</span>}
      </div>
    </div>
  );
}
