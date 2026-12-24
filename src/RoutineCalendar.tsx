import { useEffect, useState } from "react";
import { api, errText, type Routine, type TaskCard } from "./api";

const DAYS: [number,string][] = [[1,"T2"],[2,"T3"],[3,"T4"],[4,"T5"],[5,"T6"],[6,"T7"],[7,"CN"]];
type Draft = { id?: string; title: string; start_time: string; duration_minutes: number; weekdays: number[]; project_task_id: string };
const fresh = (): Draft => ({ title: "", start_time: "07:00", duration_minutes: 30, weekdays: [1,2,3,4,5,6,7], project_task_id: "" });

export default function RoutineCalendar({ day, tasks, onChanged, notify }: {
  day: string; tasks: TaskCard[]; onChanged: () => void; notify: (message: string) => void;
}) {
  const [rows,setRows] = useState<Routine[]>([]);
  const [draft,setDraft] = useState<Draft | null>(null);
  const [editing,setEditing] = useState<string | null>(null);
  const [content,setContent] = useState<Record<string,{title:string;url:string;notes:string}>>({});
  const [expanded,setExpanded] = useState<string | null>(null);

  const load = async () => {
    try {
      const next = await api.routinesForDay(day);
      setRows(next);
      setContent(Object.fromEntries(next.map(r => [r.id,{title:r.content_title,url:r.content_url,notes:r.notes}])));
    } catch(e) { notify(errText(e)); }
  };
  useEffect(() => { load(); }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveTemplate = async () => {
    if (!draft) return;
    try {
      await api.saveRoutine({ id:draft.id ?? null, title:draft.title, start_time:draft.start_time,
        duration_minutes:draft.duration_minutes, weekdays:draft.weekdays, category_id:null,
        project_task_id:draft.project_task_id || null, enabled:true });
      setDraft(null); setEditing(null); await load(); onChanged(); notify("Đã lưu Routine");
    } catch(e) { notify(errText(e)); }
  };
  const saveDay = async (r: Routine) => {
    const c=content[r.id] ?? {title:"",url:"",notes:""};
    try {
      await api.saveRoutineOccurrence({routine_id:r.id,day,content_title:c.title,content_url:c.url,notes:c.notes,done:r.done});
      await load(); onChanged(); notify("Đã lưu nội dung ngày");
    } catch(e) { notify(errText(e)); }
  };
  const toggleDone = async (r: Routine, done: boolean) => {
    const c=content[r.id] ?? {title:"",url:"",notes:""};
    try {
      await api.saveRoutineOccurrence({routine_id:r.id,day,content_title:c.title,content_url:c.url,notes:c.notes,done});
      await load(); onChanged();
    } catch(e) { notify(errText(e)); }
  };
  const editTemplate = (r: Routine) => {
    setDraft({id:r.id,title:r.title,start_time:r.start_time,duration_minutes:r.duration_minutes,
      weekdays:[1,2,3,4,5,6,7],project_task_id:r.project_task_id ?? ""});
    setEditing(r.id);
  };

  return <section className="routine-calendar">
    <header className="routine-head">
      <div><h3>Routine</h3><small>Lịch lặp theo giờ · Nội dung riêng cho từng ngày</small></div>
      <button className="primary" onClick={()=>{setDraft(fresh());setEditing(null);}}>+ Thêm Routine</button>
    </header>
    {draft && <div className="routine-editor">
      <label>Tên hoạt động<input value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})} placeholder="Ví dụ: IELTS – Shadowing"/></label>
      <div className="routine-fields">
        <label>Giờ bắt đầu<input type="time" value={draft.start_time} onChange={e=>setDraft({...draft,start_time:e.target.value})}/></label>
        <label>Thời lượng (phút)<input type="number" min={1} max={1440} value={draft.duration_minutes} onChange={e=>setDraft({...draft,duration_minutes:Math.max(1,Number(e.target.value)||1)})}/></label>
        <label>Project Task<select value={draft.project_task_id} onChange={e=>setDraft({...draft,project_task_id:e.target.value})}>
          <option value="">Không liên kết</option>{tasks.map(t=><option key={t.id} value={t.id}>{t.section ? t.section+" · " : ""}{t.title}</option>)}
        </select></label>
      </div>
      <div className="routine-days">{DAYS.map(([n,label])=><button type="button" key={n} className={draft.weekdays.includes(n)?"chipbtn on":"chipbtn"}
        onClick={()=>setDraft({...draft,weekdays:draft.weekdays.includes(n)?draft.weekdays.filter(x=>x!==n):[...draft.weekdays,n]})}>{label}</button>)}</div>
      <div className="routine-actions"><button className="primary" disabled={!draft.title.trim()||draft.weekdays.length===0} onClick={saveTemplate}>Lưu lịch</button><button onClick={()=>{setDraft(null);setEditing(null);}}>Hủy</button></div>
    </div>}
    {rows.length===0 && !draft ? <p className="empty">Chưa có Routine vào ngày này. Thêm một Routine để tạo khung lịch lặp.</p> : null}
    <div className="routine-list">
      {rows.map(r=>{
        const c=content[r.id] ?? {title:"",url:"",notes:""};
        const isOpen=expanded===r.id;
        return <article className={r.done?"routine-row done":"routine-row"} key={r.id}>
          <div className="routine-time"><b>{r.start_time}</b><small>{r.duration_minutes} phút</small></div>
          <div className="routine-main">
            <div className="routine-title"><label><input type="checkbox" checked={r.done} onChange={e=>toggleDone(r,e.target.checked)}/><b>{r.title}</b></label>
              <button className="link" onClick={()=>setExpanded(isOpen?null:r.id)}>{isOpen?"Thu gọn":"Nội dung hôm nay"}</button>
            </div>
            {c.title && <div className="routine-content">{c.title}</div>}
            {c.url && <a href={c.url} target="_blank" rel="noreferrer">Mở tài liệu / audio</a>}
            {r.project_task_id && <small className="sub">Đóng góp cho: {tasks.find(t=>t.id===r.project_task_id)?.title ?? "Project Task"}</small>}
            {isOpen && <div className="routine-day-editor">
              <label>Nội dung bài hôm nay<input value={c.title} onChange={e=>setContent({...content,[r.id]:{...c,title:e.target.value}})} placeholder="Tên bài nghe, chương sách, chủ đề…"/></label>
              <label>Link audio / tài liệu<input value={c.url} onChange={e=>setContent({...content,[r.id]:{...c,url:e.target.value}})} placeholder="https://…"/></label>
              <label>Ghi chú<textarea rows={2} value={c.notes} onChange={e=>setContent({...content,[r.id]:{...c,notes:e.target.value}})}/></label>
              <button className="primary" onClick={()=>saveDay(r)}>Lưu nội dung ngày</button>
            </div>}
          </div>
          <div className="routine-tools"><button className="link" onClick={()=>editTemplate(r)}>Sửa lịch</button><button className="link danger" onClick={async()=>{if(!confirm("Xóa Routine này và các nội dung theo ngày?"))return;try{await api.deleteRoutine(r.id);await load();onChanged();}catch(e){notify(errText(e));}}}>Xóa</button></div>
        </article>;
      })}
    </div>
  </section>;
}
