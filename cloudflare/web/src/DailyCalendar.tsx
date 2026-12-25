import { useMemo, useState } from "react";
import type { ActivityColor, DailyEvent, Store } from "./store";
import { Icon } from "./ui";

const COLORS: {key:Exclude<ActivityColor,"">;label:string;hex:string}[]=[
  {key:"blue",label:"Học tập",hex:"#dcecff"},
  {key:"red",label:"Công việc",hex:"#f8dfe1"},
  {key:"green",label:"Đời sống",hex:"#dff1e4"},
  {key:"white",label:"Giá trị",hex:"#f2f3f4"},
  {key:"yellow",label:"Gia đình",hex:"#fff0c9"},
];
const colorOf=(key:ActivityColor)=>COLORS.find(x=>x.key===key)?.hex??"#edf0ef";
const clock=(n:number)=>String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
const shift=(day:string,delta:number)=>{const d=new Date(day+"T12:00:00");d.setDate(d.getDate()+delta);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;};

export default function DailyCalendar({store,onOpen}:{store:Store;onOpen:(id:string)=>void}){
  const [day,setDay]=useState(()=>{const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;});
  const [edit,setEdit]=useState<DailyEvent|null>(null);
  const [sessionEdit,setSessionEdit]=useState<{id:string;start_time:string;end_time:string;error?:string}|null>(null);
  const [expanded,setExpanded]=useState<string|null>(null);
  const routines=store.routinesForDay(day), events=store.dailyEventsForDay(day), sessions=store.scheduleSessionsForDay(day);
  const tasks=store.tasks();
  const px=1.6,start=6,end=23,height=(end-start)*60*px;
  const ticks=useMemo(()=>Array.from({length:(end-start)*2+1},(_,i)=>({minute:i*30,label:clock(start*60+i*30)})),[]);
  const blocks=[
    ...routines.map(r=>({id:"r:"+r.id,title:r.occurrence?.content_title||r.title,top:(Number(r.start_time.slice(0,2))*60+Number(r.start_time.slice(3,5))-start*60)*px,height:r.duration_minutes*px,color:r.occurrence?.color_override||r.color_key,done:r.occurrence?.done??false,kind:"routine" as const,detail:r.occurrence?.notes??"",url:r.occurrence?.content_url??"",taskId:r.project_task_id,reminder_minutes_before:r.reminder_minutes_before,source:r})),
    ...events.map(e=>({id:"e:"+e.id,title:e.title,top:(Number(e.start_time.slice(0,2))*60+Number(e.start_time.slice(3,5))-start*60)*px,height:(Number(e.end_time.slice(0,2))*60+Number(e.end_time.slice(3,5))-Number(e.start_time.slice(0,2))*60-Number(e.start_time.slice(3,5)))*px,color:e.color_key,done:e.done,kind:"event" as const,detail:e.details,url:"",taskId:e.project_task_id,reminder_minutes_before:e.reminder_minutes_before,source:e})),
    ...sessions.map(s=>{const first=s.allocations[0];const task=first?store.task(first.task_id):undefined;const category=task?.category_id?store.categories().find(x=>x.id===task.category_id):undefined;const k=(category?.kind??"").toLowerCase();const color:ActivityColor=/learn|study|education/.test(k)?"blue":/work|business/.test(k)?"red":/life|health|personal/.test(k)?"green":/value|contribution/.test(k)?"white":/family|love|relationship/.test(k)?"yellow":"blue";const names=s.allocations.map(a=>store.task(a.task_id)?.title??"Project Task");return {id:"s:"+s.id,title:names.length>1?`Micro Tasks (${names.length})`:names[0]??"Project Task",top:(Number(s.start_time.slice(0,2))*60+Number(s.start_time.slice(3,5))-start*60)*px,height:s.duration_minutes*px,color,done:false,kind:"session" as const,detail:names.join(" · "),url:"",taskId:first?.task_id??null,reminder_minutes_before:0,source:s};}),
  ].filter(x=>x.top+x.height>0&&x.top<height).sort((a,b)=>a.top-b.top||a.id.localeCompare(b.id));
  const dayTitle=new Date(day+"T12:00:00").toLocaleDateString("vi-VN",{weekday:"long",day:"2-digit",month:"long",year:"numeric"});
  const saveEvent=()=>{if(!edit||!edit.title.trim()||edit.start_time>=edit.end_time)return;store.saveDailyEvent({...edit,id:edit.id||undefined});setEdit(null);};
  return <div className="web-daily">
    <header className="web-daily-head">
      <div><b>{dayTitle}</b><small>Daily · Lịch theo khung giờ</small></div>
      <div className="web-daily-nav"><button onClick={()=>setEdit({id:"",day,start_time:"07:00",end_time:"07:30",title:"",details:"",project_task_id:null,color_key:"blue",done:false,reminder_minutes_before:0})}>+ Hoạt động</button><button aria-label="Ngày trước" onClick={()=>setDay(shift(day,-1))}>‹</button><button onClick={()=>{const d=new Date();setDay(`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`);}}>Hôm nay</button><button aria-label="Ngày sau" onClick={()=>setDay(shift(day,1))}>›</button></div>
    </header>
    <div className="web-daily-legend">{COLORS.map(c=><span key={c.key}><i style={{background:c.hex}}/>{c.label}</span>)}</div>
    <div className="web-daily-scroll"><div className="web-daily-timeline" style={{height}}>
      <div className="web-daily-labels">{ticks.map(t=><div key={t.minute} style={{top:t.minute*px}}>{t.label}</div>)}</div>
      <div className="web-daily-grid">{ticks.map(t=><i key={t.minute} className={t.minute%60===0?"hour":"half"} style={{top:t.minute*px}}/>)}</div>
      {blocks.map(b=><article key={b.id} className={`web-daily-card${b.done?" done":""}${b.kind==="session"?" schedule-session":""}`} style={{top:b.top,height:Math.max(24,b.height),background:colorOf(b.color),left:66,width:"calc(100% - 72px)"}} onDoubleClick={()=>{if(b.kind==="event")setEdit(b.source as DailyEvent);else setExpanded(b.id);}}>
        {b.kind==="session"?<span className="web-daily-session-lock" title={b.source.locked?"Đã khóa":"Phiên tự động"}>{b.source.locked?"🔒":"◷"}</span>:<label><input type="checkbox" checked={b.done} onChange={e=>{if(b.kind==="event")store.setDailyEventDone(b.source.id,e.target.checked);else if(b.kind==="routine")store.saveRoutineOccurrence({routine_id:b.source.id,day,content_title:b.source.occurrence?.content_title??"",content_url:b.source.occurrence?.content_url??"",notes:b.source.occurrence?.notes??"",done:e.target.checked,color_override:b.source.occurrence?.color_override??""});}}/></label>}
        <button className="web-daily-title" onClick={()=>setExpanded(expanded===b.id?null:b.id)}>{b.title}</button>
        {b.taskId&&<button className="web-daily-project" onClick={()=>onOpen(b.taskId!)}>Project ↗</button>}
        {expanded===b.id&&<div className="web-daily-detail">{b.detail&&<p>{b.detail}</p>}{b.kind==="session"&&<><p>{b.source.allocations.map(a=><span key={a.task_id} className="web-daily-session-task">{store.task(a.task_id)?.title??"Project Task"} · {a.minutes} phút <button onClick={()=>onOpen(a.task_id)}>Mở Task ↗</button></span>)}</p><button onClick={()=>store.setScheduleSessionLocked(b.source.id,!b.source.locked)}>{b.source.locked?"Mở khóa phiên":"Khóa phiên"}</button><button onClick={()=>setSessionEdit({id:b.source.id,start_time:b.source.start_time,end_time:b.source.end_time})}>Đổi khung giờ</button></>}{b.kind!=="session"&&b.taskId&&<label className="web-daily-reminder">Nhắc trên iPhone lúc<select value={b.reminder_minutes_before} onChange={e=>{const n=Number(e.target.value);if(b.kind==="event")store.saveDailyEvent({...b.source as DailyEvent,reminder_minutes_before:n});else store.updateRoutineReminder(b.source.id,n);}}><option value={0}>Tắt</option><option value={5}>5 phút trước</option><option value={10}>10 phút trước</option><option value={15}>15 phút trước</option><option value={30}>30 phút trước</option></select></label>}{b.url&&<a href={b.url} target="_blank" rel="noreferrer">Mở audio / tài liệu ↗</a>}{b.kind==="event"&&<button onClick={()=>setEdit(b.source as DailyEvent)}>Chỉnh sửa</button>}</div>}
      </article>)}
    </div></div>
    {blocks.length===0&&<p className="web-daily-empty">Chưa có hoạt động nào trong ngày này.</p>}
    <section className="web-daily-backlog"><b>Việc chưa xếp giờ</b>{tasks.filter(t=>!t.done&&t.planned_date===day).map(t=><button key={t.id} onClick={()=>onOpen(t.id)}>{t.title}<small>{t.est_minutes} phút</small></button>)}</section>
    {sessionEdit&&<div className="sheet-bg" role="dialog" aria-modal="true"><div className="sheet"><header className="sheet-h"><button className="link" onClick={()=>setSessionEdit(null)}>Hủy</button><b>Đổi khung giờ</b><button className="primary sm" onClick={()=>{if(store.updateScheduleSessionTime(sessionEdit.id,sessionEdit.start_time,sessionEdit.end_time))setSessionEdit(null);else setSessionEdit({...sessionEdit,error:"Khung giờ không hợp lệ, đã bắt đầu, hoặc bị trùng với lịch cố định/phiên khác."});}}>Lưu</button></header><div className="sheet-b"><label>Bắt đầu<input type="time" value={sessionEdit.start_time} onChange={e=>setSessionEdit({...sessionEdit,start_time:e.target.value,error:undefined})}/></label><label>Kết thúc<input type="time" value={sessionEdit.end_time} onChange={e=>setSessionEdit({...sessionEdit,end_time:e.target.value,error:undefined})}/></label><p>Thay đổi giờ sẽ chuyển phiên thành thủ công và khóa khỏi lần tự sắp xếp tiếp theo.</p>{sessionEdit.error&&<p className="err" role="alert">{sessionEdit.error}</p>}</div></div></div>}
    {edit&&<div className="sheet-bg" role="dialog" aria-modal="true"><div className="sheet"><header className="sheet-h"><button className="link" onClick={()=>setEdit(null)}>Hủy</button><b>Sửa hoạt động</b><button className="primary sm" onClick={saveEvent}>Lưu</button></header><div className="sheet-b">
      <label>Tên hoạt động<input value={edit.title} onChange={e=>setEdit({...edit,title:e.target.value})}/></label>
      <label>Bắt đầu<input type="time" value={edit.start_time} onChange={e=>setEdit({...edit,start_time:e.target.value})}/></label>
      <label>Kết thúc<input type="time" value={edit.end_time} onChange={e=>setEdit({...edit,end_time:e.target.value})}/></label>
      <label>Chi tiết<textarea rows={3} value={edit.details} onChange={e=>setEdit({...edit,details:e.target.value})}/></label>
      <label>Nhóm màu<select value={edit.color_key} onChange={e=>setEdit({...edit,color_key:e.target.value as ActivityColor})}>{COLORS.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
      <label>Project Task<select value={edit.project_task_id??""} onChange={e=>setEdit({...edit,project_task_id:e.target.value||null})}><option value="">Không liên kết</option>{tasks.map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
      {edit.project_task_id&&<label>Nhắc trên iPhone lúc<select value={edit.reminder_minutes_before} onChange={e=>setEdit({...edit,reminder_minutes_before:Number(e.target.value)})}><option value={0}>Tắt</option><option value={5}>5 phút trước</option><option value={10}>10 phút trước</option><option value={15}>15 phút trước</option><option value={30}>30 phút trước</option></select></label>}
    </div></div></div>}
  </div>;
}
