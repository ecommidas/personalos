import { useEffect, useState } from "react";
import { statusLabel } from "./flow";

const WEEKDAYS: [number, string][] = [[1, "T2"], [2, "T3"], [3, "T4"], [4, "T5"], [5, "T6"], [6, "T7"], [7, "CN"]];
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
  const [date, setDate] = useState(defaultDate);
  const [est, setEst] = useState(30);
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [section, setSection] = useState(defaultProject);
  const [start, setStart] = useState("");
  const [due, setDue] = useState("");
  const [freq, setFreq] = useState<"none" | "daily" | "weekly" | "monthly">("none");
  const [interval, setIntervalN] = useState(1);
  const [days, setDays] = useState<number[]>([]);
  const [remind, setRemind] = useState("");
  const [schedulingType, setSchedulingType] = useState<"deep_work" | "flexible" | "micro">("flexible");
  const [workCategory, setWorkCategory] = useState<WorkCategory>("reactive");
  const [priority, setPriority] = useState<"high" | "medium" | "low">("medium");
  const [minSession, setMinSession] = useState(25);
  const [maxSession,setMaxSession]=useState(60);
  const [maxPerDay,setMaxPerDay]=useState(1);
  const [autoSchedule,setAutoSchedule]=useState(!defaultDate);
  const [completed,setCompleted]=useState(0);
  const [executionMode, setExecutionMode] = useState<"scheduled" | "background">("scheduled");
  const [items, setItems] = useState<TaskItem[]>([]);
  const [pending, setPending] = useState<string[]>([]); // việc con thêm trước khi việc được lưu
  const [newItem, setNewItem] = useState("");
  const [confirmDel, setConfirmDel] = useState(false);

  const load = async (tid: string) => {
    const d = await api.taskDetail(tid);
    setTitle(d.card.title);
    setDate(d.card.planned_date ?? "");
    setAutoSchedule(!d.card.planned_date);
    setCompleted(d.card.completed_minutes??0);
    setEst(d.card.est_minutes);
    setNotes(d.card.notes ?? "");
    setStatus(d.card.status);
    setSection(d.card.section);
    setStart(d.card.start_date ?? "");
    setDue(d.card.due_date ?? "");
    setRemind(d.card.remind_time);
    setSchedulingType(d.card.scheduling_type ?? "flexible");
    setWorkCategory(d.card.work_category ?? "reactive");
    setPriority(d.card.priority ?? "medium");
    setMinSession(d.card.min_session_minutes ?? 25);
    setMaxSession(d.card.max_session_minutes ?? 180);
    setMaxPerDay(d.card.max_sessions_per_day ?? 0);
    setExecutionMode(d.card.execution_mode ?? "scheduled");
    try {
      const r = d.card.recur ? (JSON.parse(d.card.recur) as { freq: "daily" | "weekly" | "monthly"; interval?: number; days?: number[] }) : null;
      setFreq(r ? r.freq : "none");
      setIntervalN(r?.interval ?? 1);
      setDays(r?.days ?? []);
    } catch { setFreq("none"); }
    setItems(d.items);
  };
  useEffect(() => { if (id) load(id).catch((e) => notify(errText(e))); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { notify(errText(e)); } };

  const save = () =>
    run(async () => {
      if(maxSession<minSession) throw new Error("Phiên tối đa phải lớn hơn hoặc bằng phiên tối thiểu");
      const anchor = due || (autoSchedule ? "" : date);
      if (freq !== "none" && !anchor) throw new Error("Việc lặp lại cần có ngày lên lịch hoặc hạn hoàn thành");
      const recur = freq === "none" ? "" : JSON.stringify({
        freq, interval: Math.max(1, interval),
        ...(freq === "weekly" && days.length > 0 ? { days: [...days].sort() } : {}),
        ...(freq === "monthly" ? { dom: Number(anchor.slice(8, 10)) } : {}),
      });
      const tid = await api.saveTask({ id, title, category_id: null, est_minutes: est, planned_date: autoSchedule ? "" : date, notes, status, section, start_date: start, due_date: due, recur, remind_time: remind, scheduling_type: schedulingType, work_category:workCategory, priority, min_session_minutes: minSession, max_session_minutes:maxSession, max_sessions_per_day:maxPerDay, execution_mode: executionMode });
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
      {id&&<p className="hint">Đã hoàn thành {completed}/{est} phút theo các phiên đã đánh dấu.</p>}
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
        <label className="fld">Ước lượng tổng (phút)
          <input type="number" min={1} max={1440} value={est} onChange={(e) => setEst(Math.max(1, Number(e.target.value) || 1))} />
        </label>
        <label className="fld">Lặp lại
          <select value={freq} onChange={(e) => {setFreq(e.target.value as typeof freq);if(e.target.value!=="none")setAutoSchedule(false);}}><option value="none">Không lặp</option><option value="daily">Hằng ngày</option><option value="weekly">Hằng tuần</option><option value="monthly">Hằng tháng</option></select>
        </label>
      </div>
      <small className="hint">Ước lượng tổng thời gian cần để hoàn thành toàn bộ task, không phải thời lượng mỗi ngày. Auto Schedule sẽ chia tổng này thành các phiên theo giới hạn bên dưới.</small>
      {freq !== "none" && <div className="row-inline"><label className="fld">Lặp mỗi<input type="number" min={1} max={365} value={interval} onChange={(e) => setIntervalN(Math.max(1, Math.min(365, Number(e.target.value) || 1)))}/></label>
      {freq === "weekly" && <div className="seg-btns" role="group" aria-label="Các thứ trong tuần">{WEEKDAYS.map(([n,l])=><button key={n} type="button" className={days.includes(n)?"chipbtn on":"chipbtn"} aria-pressed={days.includes(n)} onClick={()=>setDays(d=>d.includes(n)?d.filter(x=>x!==n):[...d,n])}>{l}</button>)}</div>}</div>}
      <label className="fld">Nhắc trên iPhone lúc<input type="time" value={remind} onChange={e=>setRemind(e.target.value)}/></label>
      {freq !== "none" && <small className="hint">Khi hoàn thành, việc kế tiếp sẽ tự được tạo.</small>}
      <div className="row-inline">
        <label className="fld">Chế độ thực thi
          <select value={executionMode} onChange={(e) => setExecutionMode(e.target.value as typeof executionMode)}>
            <option value="scheduled">Scheduled – cần bố trí thời gian</option>
            <option value="background">Background – chạy tự động / không cần thời gian</option>
          </select>
        </label>
        <label className="fld">Phân loại công việc
          <select value={workCategory} onChange={e=>{const v=e.target.value as WorkCategory;setWorkCategory(v);const mode={proactive:"deep_work",preactive:"deep_work",reactive:"flexible",active:"micro"} as const;setSchedulingType(mode[v]);setMinSession(v==="proactive"?50:v==="active"?5:25);}}>
            <option value="proactive">Proactive — chủ động, cường độ cao, tác động cao</option><option value="reactive">Reactive — phản hồi, cường độ cao, tác động thấp</option><option value="active">Active — thực thi, cường độ thấp, tác động thấp</option><option value="preactive">Preactive — chuẩn bị, cường độ thấp, tác động cao</option>
          </select>
        </label>
        <small className="hint">Ví dụ: Proactive — giải quyết vấn đề, quyết định quan trọng; Reactive — họp, hỗ trợ; Active — thủ tục, email; Preactive — lập kế hoạch, nhìn lại, chốt việc dở.</small>
      </div>
      <div className="row-inline session-limits">
        <label className="fld">Min (phút)<input aria-label="Min (phút)" type="number" min={5} max={180} step={1} value={minSession} onChange={(e) => setMinSession(Math.max(5, Math.min(180, Number(e.target.value) || 5)))} /></label>
        <label className="fld">Max (phút)<input aria-label="Max (phút)" type="number" min={5} max={180} value={maxSession} onChange={e=>setMaxSession(Math.max(5,Math.min(180,Number(e.target.value)||5)))}/></label>
        <label className="fld">Phiên / ngày<input aria-label="Phiên / ngày" type="number" min={0} max={12} value={maxPerDay} onChange={e=>setMaxPerDay(Math.max(0,Math.min(12,Number(e.target.value)||0)))}/></label>
        <small className="hint">0 phiên/ngày = không giới hạn.</small>
      </div>
      <label className="auto-schedule-toggle">Tự phân bổ bằng Auto Schedule <input type="checkbox" checked={autoSchedule} disabled={freq!=="none"} onChange={e=>setAutoSchedule(e.target.checked)}/></label>
      {autoSchedule&&est>maxSession&&schedulingType!=="micro"&&<p className="hint">Ước lượng {est}′ với tối đa {maxSession}′/phiên cần ít nhất {Math.ceil(est/maxSession)} phiên. Auto Schedule sẽ phân các phiên vào những ngày có Availability phù hợp; ngày thiếu chỗ sẽ được báo trong Preview.</p>}
      <label className="fld">Ghi chú
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Chi tiết, đường dẫn, lưu ý…" />
      </label>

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
