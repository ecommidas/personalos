import { useState } from "react";
import type { Store, ScheduleSession } from "./store";
import "./daily-agenda.css";

const localToday=()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;};
const shift=(day:string,delta:number)=>{const d=new Date(day+"T12:00:00");d.setDate(d.getDate()+delta);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;};
const validTime=(v:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const validReminder=(v:string)=>!v||validTime(v)||["before:60","before:15","before:5"].includes(v);

function Reminder({value,onChange}:{value:string;onChange:(v:string)=>void}){
  return <span className="web-agenda-reminder">
    <select aria-label="Nhắc trên iPhone" value={!value||value.startsWith("before:")?value:"at"} onChange={e=>onChange(e.target.value==="at"?"09:00":e.target.value)}>
      <option value="">Không nhắc</option><option value="at">Giờ cụ thể</option>
      <option value="before:60">1 giờ trước</option><option value="before:15">15 phút trước</option><option value="before:5">5 phút trước</option>
    </select>
    {value&&!value.startsWith("before:")&&<input aria-label="Giờ nhắc" type="text" inputMode="numeric" placeholder="HH:MM" value={value} onChange={e=>onChange(e.target.value)}/>}
  </span>;
}

type Edit={id:string;start:string;end:string;reminder:string;outcome:string;error?:string};
export default function DailyCalendar({store}:{store:Store;onOpen:(id:string)=>void}){
  const [day,setDay]=useState(localToday);
  const [edit,setEdit]=useState<Edit|null>(null);
  const [manual,setManual]=useState<{taskId:string;start:string;end:string;reminder:string;error?:string}|null>(null);
  const [,refresh]=useState(0);const touch=()=>refresh(v=>v+1);
  const sessions=store.scheduleSessionsForDay(day);
  const projectTasks=store.tasks().filter(t=>!t.done&&t.section.trim()&&(!t.start_date||t.start_date<=day)&&(!t.due_date||t.due_date>=day));
  const title=(s:ScheduleSession)=>s.allocations.map(a=>store.task(a.task_id)?.title??"Project Task").join(" · ")||"Project Task";
  const changeDay=(d:string)=>{setDay(d);setEdit(null);setManual(null);};
  const save=(s:ScheduleSession)=>{
    if(!edit||edit.id!==s.id)return;
    if(!validTime(edit.start)||!validTime(edit.end)||edit.start>=edit.end||!validReminder(edit.reminder)){setEdit({...edit,error:"Giờ không hợp lệ."});return;}
    if((edit.start!==s.start_time||edit.end!==s.end_time)&&!store.updateScheduleSessionTime(s.id,edit.start,edit.end)){setEdit({...edit,error:"Khung giờ không hợp lệ, đã bắt đầu hoặc bị trùng."});return;}
    if(edit.reminder!==s.reminder_time)store.setScheduleSessionReminder(s.id,edit.reminder);
    if(edit.outcome!==s.outcome&&!store.updateScheduleSessionNotes(s.id,edit.outcome,s.notes,s.followup_task_id)){setEdit({...edit,error:"Không lưu được kết quả."});return;}
    setEdit(null);touch();
  };
  return <div className="web-daily">
    <header className="web-daily-head">
      <div><b>{new Date(day+"T12:00:00").toLocaleDateString("vi-VN",{weekday:"long",day:"2-digit",month:"long",year:"numeric"})}</b><small>Daily · Lịch công việc từ Project</small></div>
      <div className="web-daily-nav"><button className="primary sm" onClick={()=>setManual({taskId:"",start:"07:00",end:"07:30",reminder:""})}>＋ Import Task</button><button aria-label="Ngày trước" onClick={()=>changeDay(shift(day,-1))}>‹</button><button onClick={()=>changeDay(localToday())}>Hôm nay</button><button aria-label="Ngày sau" onClick={()=>changeDay(shift(day,1))}>›</button></div>
    </header>
    <div className="web-agenda-list">
      {sessions.map(s=>{
        const category=store.task(s.allocations[0]?.task_id??"")?.work_category??"reactive";
        const opened=edit?.id===s.id;
        return <article key={s.id} className={`web-agenda-card work-${category}${s.done?" done":""}`}>
          <div className="web-agenda-row">
            <input type="checkbox" aria-label={`Hoàn thành: ${title(s)}`} checked={s.done} onChange={e=>{store.setScheduleSessionDone(s.id,e.target.checked);touch();}}/>
            <button className="web-agenda-toggle" aria-expanded={opened} onClick={()=>setEdit(opened?null:{id:s.id,start:s.start_time,end:s.end_time,reminder:s.reminder_time,outcome:s.outcome})}>
              <span className="web-agenda-time">{s.start_time}–{s.end_time}</span><b>{title(s)}</b><span aria-hidden>{opened?"⌃":"⌄"}</span>
            </button>
          </div>
          {opened&&edit&&<div className="web-agenda-detail">
            <div className="web-agenda-fields">
              <label>Bắt đầu<input type="text" inputMode="numeric" maxLength={5} value={edit.start} onChange={e=>setEdit({...edit,start:e.target.value,error:undefined})}/></label>
              <label>Kết thúc<input type="text" inputMode="numeric" maxLength={5} value={edit.end} onChange={e=>setEdit({...edit,end:e.target.value,error:undefined})}/></label>
              <label>Nhắc trên iPhone<Reminder value={edit.reminder} onChange={v=>setEdit({...edit,reminder:v,error:undefined})}/></label>
            </div>
            <label>Kết quả<textarea rows={3} value={edit.outcome} onChange={e=>setEdit({...edit,outcome:e.target.value})} placeholder="Nhập kết quả của phiên làm việc…"/></label>
            {edit.error&&<p className="err" role="alert">{edit.error}</p>}
            <div><button className="primary sm" onClick={()=>save(s)}>Lưu</button> <button onClick={()=>setEdit(null)}>Hủy</button></div>
          </div>}
        </article>;
      })}
    </div>
    {!sessions.length&&<p className="web-daily-empty">Chưa có hoạt động nào trong ngày này.</p>}
    {manual&&<div className="sheet-bg" role="dialog" aria-modal="true"><div className="sheet"><header className="sheet-h"><button className="link" onClick={()=>setManual(null)}>Hủy</button><b>Import Task</b><button className="primary sm" disabled={!manual.taskId||!validReminder(manual.reminder)} onClick={()=>{
      const error=store.createManualScheduleSession(manual.taskId,day,manual.start,manual.end,manual.reminder);
      if(error){setManual({...manual,error});return;}
      setManual(null);touch();
    }}>Xếp</button></header><div className="sheet-b">
      <label>Task<select value={manual.taskId} onChange={e=>setManual({...manual,taskId:e.target.value,error:undefined})}><option value="">Chọn task còn mở…</option>{projectTasks.map(t=><option key={t.id} value={t.id}>{t.section} · {t.title}</option>)}</select></label>
      <label>Bắt đầu<input type="text" value={manual.start} onChange={e=>setManual({...manual,start:e.target.value})}/></label>
      <label>Kết thúc<input type="text" value={manual.end} onChange={e=>setManual({...manual,end:e.target.value})}/></label>
      <label>Nhắc trên iPhone<Reminder value={manual.reminder} onChange={v=>setManual({...manual,reminder:v})}/></label>
      {manual.error&&<p className="err" role="alert">{manual.error}</p>}
    </div></div></div>}
  </div>;
}
