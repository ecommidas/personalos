import { useEffect, useState } from "react";
import { api, errText, type Category, type Day, type Task } from "./api";
import { fmtDuration } from "./format";
import { CatChip } from "./widgets";

const PRESETS = [15, 30, 60, 90, 120];

export default function PlannerPage({ day, offset, onChanged, notify }: { day: Day | null; offset: number; onChanged: () => void; notify: (m: string) => void }) {
  const [cats, setCats] = useState<Category[]>([]);
  const [title, setTitle] = useState("");
  const [est, setEst] = useState(30);
  const [cat, setCat] = useState("");
  const [editing, setEditing] = useState<Task | null>(null);
  useEffect(() => { api.categories().then(setCats); }, []);

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); onChanged(); } catch (e) { notify(errText(e)); } };
  const date = day?.date;
  const tasks = day?.tasks ?? [];
  const done = tasks.filter((t) => t.done);

  const add = () => {
    if (!date) return;
    run(async () => {
      await api.saveTask({ title, category_id: cat || null, est_minutes: est, planned_date: date });
      setTitle("");
    });
  };

  return (
    <section className="panel">
      <h2>Kế hoạch trong ngày</h2>
      <p className="hint">Lên danh sách việc cần làm kèm thời gian ước lượng. Thời gian thực tế được so sánh ở trang Hôm nay (Kế hoạch so với thực tế).</p>

      <div className="form addtask">
        <div className="row-inline">
          <input
            className="grow"
            placeholder="Việc cần làm (ví dụ: Hoàn thành báo cáo)"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
            aria-label="Tên việc"
          />
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Nhóm">
            <option value="">Không chọn nhóm</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <label className="inl">Ước lượng
            <input type="number" min={1} max={1440} value={est} onChange={(e) => setEst(Math.max(1, Number(e.target.value) || 1))} /> phút
          </label>
          <button className="primary" disabled={!title.trim() || !date} onClick={add}>Thêm</button>
        </div>
        <div className="presets">
          {PRESETS.map((p) => <button key={p} className={est === p ? "chipbtn on" : "chipbtn"} onClick={() => setEst(p)}>{p >= 60 ? `${p / 60}h` : `${p}m`}</button>)}
          <button className="link" onClick={() => run(async () => notify(await api.carryOver(offset)))}>Chuyển việc chưa xong từ ngày trước</button>
        </div>
      </div>

      {tasks.length === 0 ? (
        <p className="empty">Chưa có việc nào cho ngày này.</p>
      ) : (
        <ul className="tasklist big">
          {tasks.map((t) => (
            <li key={t.id} className={t.done ? "done" : ""}>
              {editing?.id === t.id ? (
                <div className="row-inline grow">
                  <input className="grow" value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} aria-label="Sửa tên việc" />
                  <select value={editing.category_id ?? ""} onChange={(e) => setEditing({ ...editing, category_id: e.target.value || null })}>
                    <option value="">Không chọn nhóm</option>
                    {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                  <input type="number" min={1} max={1440} value={editing.est_minutes} onChange={(e) => setEditing({ ...editing, est_minutes: Math.max(1, Number(e.target.value) || 1) })} aria-label="Phút" />
                  <button className="primary" onClick={() => run(async () => { await api.saveTask({ id: t.id, title: editing.title, category_id: editing.category_id, est_minutes: editing.est_minutes, planned_date: t.planned_date }); setEditing(null); })}>Lưu</button>
                  <button onClick={() => setEditing(null)}>Hủy</button>
                </div>
              ) : (
                <>
                  <label>
                    <input type="checkbox" checked={t.done} onChange={(e) => run(() => api.setTaskDone(t.id, e.target.checked))} aria-label={`Hoàn thành: ${t.title}`} />
                    <span className="ttl">{t.title}</span>
                  </label>
                  {t.category_name && <CatChip name={t.category_name} color={t.color ?? "#9aa7a3"} />}
                  <small>≈ {fmtDuration(t.est_minutes * 60000)}</small>
                  <span className="acts">
                    <button className="link" onClick={() => setEditing(t)}>Sửa</button>
                    <button className="link danger" onClick={() => run(() => api.deleteTask(t.id))}>Xóa</button>
                  </span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {tasks.length > 0 && (
        <p className="hint">
          Tổng kế hoạch <b>{fmtDuration((day?.planned_ms ?? 0))}</b> · đã xong <b>{done.length}/{tasks.length}</b> việc (≈ {fmtDuration(done.reduce((s, t) => s + t.est_minutes, 0) * 60000)}).
        </p>
      )}
    </section>
  );
}
