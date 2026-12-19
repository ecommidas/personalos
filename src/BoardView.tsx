import { api, type TaskCard, type TaskStatus } from "./api";
import { dragId, dropHighlight, insertBefore, isOverdue, STATUS_LABEL, type FlowProps } from "./flow";
import { fmtDuration } from "./format";
import { QuickAdd } from "./ListView";
import { CatChip } from "./widgets";

const COLUMNS: TaskStatus[] = ["todo", "doing", "done"];

/** Bảng theo trạng thái (kiểu Kanban): kéo thẻ giữa các cột để đổi trạng thái, kéo trong cột để sắp xếp. */
export default function BoardView({ cards, today, onOpen, onToggle, run }: FlowProps) {
  const by = (s: TaskStatus) => cards.filter((c) => c.status === s);

  const moveInto = (status: TaskStatus, id: string, beforeId: string | null) =>
    run(() => api.reorderTasks(insertBefore(by(status).map((c) => c.id), id, beforeId), status));

  return (
    <div className="board">
      {COLUMNS.map((status) => {
        const items = by(status);
        const est = items.reduce((s, c) => s + c.est_minutes, 0);
        return (
          <section
            key={status}
            className="bcol"
            onDragOver={dropHighlight.over}
            onDragLeave={dropHighlight.leave}
            onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove("dragover"); const id = dragId(e); if (id) moveInto(status, id, null); }}
          >
            <header className="bcol-h">
              <b>{STATUS_LABEL[status]}</b>
              <small>{items.length} việc · ≈ {fmtDuration(est * 60000)}</small>
            </header>
            <QuickAdd placeholder="+ Thêm việc rồi Enter" onAdd={(title) =>
              run(async () => {
                const id = await api.saveTask({ title, category_id: null, est_minutes: 30, planned_date: "", status });
                await api.reorderTasks([...items.map((c) => c.id), id], status);
              })} />
            {items.map((t) => (
              <Card key={t.id} t={t} today={today} onOpen={onOpen} onToggle={onToggle}
                onDropOn={(id) => moveInto(status, id, t.id)} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

function Card({ t, today, onOpen, onToggle, onDropOn }: Pick<FlowProps, "today" | "onOpen" | "onToggle"> & { t: TaskCard; onDropOn: (id: string) => void }) {
  const overdue = isOverdue(t, today);
  return (
    <div
      className={`bcard${t.done ? " done" : ""}${overdue ? " overdue" : ""}`}
      style={{ borderLeftColor: t.color ?? "var(--line)" }}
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
      <input type="checkbox" checked={t.done} aria-label={`Hoàn thành: ${t.title}`} onClick={(e) => e.stopPropagation()} onChange={(e) => onToggle(t.id, e.target.checked)} />
      <div className="tc-body">
        <div className="tc-title">{t.title}</div>
        <div className="tc-meta">
          {t.category_name && <CatChip name={t.category_name} color={t.color ?? "#9aa7a3"} />}
          {t.section && <small>{t.section}</small>}
          <small>≈ {fmtDuration(t.est_minutes * 60000)}</small>
          {t.due_date && <small className={overdue ? "down" : ""}>hạn {t.due_date}</small>}
          {t.items_total > 0 && <small>việc con {t.items_done}/{t.items_total}</small>}
        </div>
      </div>
    </div>
  );
}
