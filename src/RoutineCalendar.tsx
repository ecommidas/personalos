import { useEffect, useMemo, useState } from "react";
import { api, errText, type ActivityColor, type Routine, type TaskCard, type DailyEvent, type ScheduleSession } from "./api";
import { type AvailabilityConfig } from "./availabilityDaily";
import { availabilityInputs, availabilityMeta, availabilityOptionLabel, groupAvailabilityEvents, isAvailabilityEvent } from "./availabilityEvents";
import { activityColors } from "./availabilityImport";

const DAYS: [number,string][] = [[1,"T2"],[2,"T3"],[3,"T4"],[4,"T5"],[5,"T6"],[6,"T7"],[7,"CN"]];
const COLORS = activityColors;
const colorInfo = (key: ActivityColor) => COLORS.find(c=>c.key===key);
const validClock=(value:string)=>/^([01]\d|2[0-3]):[0-5]\d$/.test(value);
function Time24({value,onChange,...rest}:{value:string;onChange:(value:string)=>void;"aria-label"?:string;className?:string;onBlur?:()=>void}){
  return <input type="text" inputMode="numeric" autoComplete="off" maxLength={5} placeholder="HH:MM" pattern="([01][0-9]|2[0-3]):[0-5][0-9]" value={value} onChange={e=>onChange(e.target.value)} {...rest}/>;
}
function ReminderInput({value,onChange,onCommit,compact=false}:{value:string;onChange:(value:string)=>void;onCommit?:(value:string)=>void;compact?:boolean}){
  const mode=value===""?"":value.startsWith("before:")?value:"at";
  return <span className={compact?"daily-reminder-control compact":"daily-reminder-control"}>
    <select aria-label="Loại nhắc trên iPhone" value={mode} onChange={e=>{const next=e.target.value==="at"?"":e.target.value;onChange(next);onCommit?.(next);}}>
      <option value="">Không nhắc</option><option value="at">Giờ cụ thể</option>
      <option value="before:60">1 giờ trước</option><option value="before:15">15 phút trước</option><option value="before:5">5 phút trước</option>
    </select>
    {mode==="at"&&<Time24 aria-label="Nhắc trên iPhone lúc (24 giờ)" value={value} onChange={onChange} onBlur={()=>onCommit?.(value)}/>}
  </span>;
}
type TimedBlock = { key:string; top:number; height:number };
function assignOverlapLanes<T extends TimedBlock>(items:T[]):(T & {lane:number;lanes:number})[]{
  const sorted=[...items].sort((a,b)=>a.top-b.top||a.key.localeCompare(b.key));
  const result=new Map<string,T & {lane:number;lanes:number}>();
  let cluster:T[]=[];let clusterEnd=-Infinity;
  const flush=()=>{
    if(!cluster.length)return;
    const ends:number[]=[];const assigned:{item:T;lane:number}[]=[];
    for(const item of cluster){let lane=ends.findIndex(end=>end<=item.top);if(lane<0)lane=ends.length;ends[lane]=item.top+Math.max(1,item.height);assigned.push({item,lane});}
    const lanes=Math.max(1,ends.length);
    for(const x of assigned)result.set(x.item.key,{...x.item,lane:x.lane,lanes});
    cluster=[];clusterEnd=-Infinity;
  };
  for(const item of sorted){if(cluster.length&&item.top>=clusterEnd)flush();cluster.push(item);clusterEnd=Math.max(clusterEnd,item.top+Math.max(1,item.height));}
  flush();return sorted.map(x=>result.get(x.key)!);
}
type Draft = { id?: string; title: string; start_time: string; duration_minutes: number; weekdays: number[]; project_task_id: string; color_key: ActivityColor };
const fresh = (): Draft => ({ title:"",start_time:"07:00",duration_minutes:30,weekdays:[1,2,3,4,5,6,7],project_task_id:"",color_key:"blue" });
export default function RoutineCalendar({ day, tasks, dayTasks, backlog, availabilityContext, onOpenTask, onToggleTask, onChanged, onAvailabilityChoiceChanged, notify }: {
  day:string; tasks:TaskCard[]; dayTasks:TaskCard[]; backlog:TaskCard[];
  availabilityContext:"home"|"outside"|"";
  onOpenTask:(id:string)=>void; onToggleTask:(id:string,done:boolean)=>void;
  onChanged:()=>void; notify:(message:string)=>void;
  onAvailabilityChoiceChanged?:()=>void;
}) {
  const [rows,setRows]=useState<Routine[]>([]);
  const [events,setEvents]=useState<DailyEvent[]>([]);
  const [scheduleSessions,setScheduleSessions]=useState<ScheduleSession[]>([]);
  const [reminderDrafts,setReminderDrafts]=useState<Record<string,string>>({});
  const [choices,setChoices]=useState<Record<string,string>>({});
  const [sessionDraft,setSessionDraft]=useState<{id:string;start_time:string;end_time:string}|null>(null);
  const [sessionNotesDraft,setSessionNotesDraft]=useState<{id:string;outcome:string;notes:string;followup_task_id:string|null}|null>(null);
  const [manualDraft,setManualDraft]=useState<{task_id:string;start_time:string;end_time:string;reminder_time:string;repeat_time:boolean}|null>(null);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [content,setContent]=useState<Record<string,{title:string;url:string;notes:string;color:ActivityColor}>>({});
  const [expanded,setExpanded]=useState<string|null>(null);
  const [importing,setImporting]=useState(false);
  const [eventDraft,setEventDraft]=useState<DailyEvent|null>(null);
  const load=async()=>{
    try{
      const [next,oneOff,scheduled]=await Promise.all([api.routinesForDay(day),api.dailyEventsForDay(day),api.scheduleSessions(day)]);setRows(next);setEvents(oneOff);setScheduleSessions(scheduled);setReminderDrafts(Object.fromEntries(scheduled.map(s=>[s.id,s.reminder_time])));
      setContent(Object.fromEntries(next.map(r=>[r.id,{title:r.content_title,url:r.content_url,notes:r.notes,color:r.color_override}])));
    }catch(e){notify(errText(e));}
  };
  useEffect(()=>{void load();},[day]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveTemplate=async()=>{
    if(!draft)return;
    try{
      await api.saveRoutine({id:draft.id??null,title:draft.title,start_time:draft.start_time,duration_minutes:draft.duration_minutes,
        weekdays:draft.weekdays,category_id:null,project_task_id:draft.project_task_id||null,color_key:draft.color_key,active_from:day,enabled:true});
      setDraft(null);await load();onChanged();notify("Đã lưu Routine");
    }catch(e){notify(errText(e));}
  };
  const saveDay=async(r:Routine,done=r.done)=>{
    const c=content[r.id]??{title:"",url:"",notes:"",color:""};
    await api.saveRoutineOccurrence({routine_id:r.id,day,content_title:c.title,content_url:c.url,notes:c.notes,done,color_override:c.color});
  };
  const toggleDone=async(r:Routine,done:boolean)=>{
    try{await saveDay(r,done);await load();onChanged();}catch(e){notify(errText(e));}
  };
  const editTemplate=(r:Routine)=>{
    setDraft({id:r.id,title:r.title,start_time:r.start_time,duration_minutes:r.duration_minutes,weekdays:r.weekdays,
      project_task_id:r.project_task_id??"",color_key:r.color_key});
  };
  const saveEvent=async()=>{
    if(!eventDraft)return;
    try{await api.importDailyEvents([{id:eventDraft.id,day:eventDraft.day,start_time:eventDraft.start_time,end_time:eventDraft.end_time,title:eventDraft.title,details:eventDraft.details,project_task_id:eventDraft.project_task_id,color_key:eventDraft.color_key,done:eventDraft.done}]);setEventDraft(null);await load();onChanged();notify("Đã cập nhật Daily Event");}
    catch(e){notify(errText(e));}
  };
  const doImport=async()=>{
    setImporting(true);try{
      const config=JSON.parse(await api.availabilityConfig()) as AvailabilityConfig;
      const inputs=await availabilityInputs(config,day);
      if(!inputs.length){notify("Chưa có lịch sinh hoạt áp dụng cho ngày này.");return;}
      const count=await api.syncAvailabilityDaily(day,inputs);
      await load();onChanged();notify("Đã cập nhật "+count+" khoảng lịch sinh hoạt vào Daily.");
    }catch(e){notify("Import thất bại: "+errText(e));}finally{setImporting(false);}
  };
  const startHour=0,endHour=24,pxPerMinute=1.6;
  const today=new Date();
  const isToday=day===today.getFullYear()+"-"+String(today.getMonth()+1).padStart(2,"0")+"-"+String(today.getDate()).padStart(2,"0");
  const nowTop=(today.getHours()*60+today.getMinutes()-startHour*60)*pxPerMinute;
  const ticks=useMemo(()=>Array.from({length:(endHour-startHour)*2+1},(_,i)=>({minute:i*30,label:String(startHour+Math.floor(i/2)).padStart(2,"0")+":"+(i%2?"30":"00")})),[]);
  const rawTimed=rows.map(r=>{
    const [h,m]=r.start_time.split(":").map(Number);
    const top=(h*60+m-startHour*60)*pxPerMinute;
    const color=content[r.id]?.color||r.color_key;
    return {...r,top,height:r.duration_minutes*pxPerMinute,color,key:"r:"+r.id,kind:"routine" as const};
  }).filter(r=>r.top+r.height>0&&r.top<(endHour-startHour)*60*pxPerMinute+120);
  const rawSchedules=scheduleSessions.map(session=>{
    const [h,m]=session.start_time.split(":").map(Number),[eh,em]=session.end_time.split(":").map(Number);
    const linked=session.tasks.map(t=>tasks.find(x=>x.id===t.task_id)).filter(Boolean);
    const color=({proactive:"#f5d6d6",reactive:"#fae2ce",active:"#f5edc9",preactive:"#d8eee2"} as const)[linked[0]?.work_category??"reactive"];
    return {...session,top:(h*60+m-startHour*60)*pxPerMinute,height:session.duration_minutes*pxPerMinute,color,key:"s:"+session.id,kind:"schedule" as const};
  }).filter(s=>s.top+s.height>0&&s.top<(endHour-startHour)*60*pxPerMinute+120);
  const groups=groupAvailabilityEvents(events);
  const groupKey=(e:DailyEvent)=>e.day+":"+e.start_time+":"+e.end_time;
  const alternatives=new Map<string,DailyEvent[]>();
  const visible=groups.map(group=>{
    if(group.length<2)return group[0];
    const key=groupKey(group[0]); const selected=choices[key]??localStorage.getItem("daily-choice:"+key);
    const current=group.find(e=>e.id===selected)??group.find(e=>availabilityMeta(e.details)?.condition===(availabilityContext||"home"))??group[0];
    alternatives.set(current.id,group);return current;
  });
  const selectAlternative=(e:DailyEvent,id:string)=>{
    const key=groupKey(e);localStorage.setItem("daily-choice:"+key,id);setChoices(c=>({...c,[key]:id}));onAvailabilityChoiceChanged?.();
  };
  const rawEvents=visible.map(ev=>{
    const [h,m]=ev.start_time.split(":").map(Number),[eh,em]=ev.end_time.split(":").map(Number);
    return {...ev,top:(h*60+m-startHour*60)*pxPerMinute,height:(eh*60+em-h*60-m)*pxPerMinute,key:"e:"+ev.id,kind:"event" as const};
  }).filter(e=>e.top+e.height>0&&e.top<(endHour-startHour)*60*pxPerMinute+120);
  const laneItems=assignOverlapLanes([...rawTimed,...rawEvents,...rawSchedules]);
  const laneByKey=new Map(laneItems.map(x=>[x.key,x]));
  const laneStyle=(key:string)=>{const x=laneByKey.get(key);if(!x)return {left:132,width:"calc(100% - 138px)"};return {left:"calc(132px + (100% - 138px) * "+(x.lane/x.lanes)+")",width:"calc((100% - 138px) / "+x.lanes+")"};};
  const categoryColumn=(color:ActivityColor)=>Math.max(1,COLORS.findIndex(x=>x.key===color)+1);
  const dayLabel=new Date(day+"T00:00:00").toLocaleDateString("vi-VN",{weekday:"long",day:"2-digit",month:"long",year:"numeric"});
  const projectOptions=tasks.filter(t=>t.section&&!t.done&&(!t.start_date||t.start_date<=day)&&(!t.due_date||t.due_date>=day));
  const addManualSession=async()=>{
    if(!manualDraft?.task_id)return;
    try{const id=await api.createManualScheduleSession(manualDraft.task_id,day,manualDraft.start_time,manualDraft.end_time,manualDraft.repeat_time);if(manualDraft.reminder_time)await api.setScheduleSessionReminder(id,manualDraft.reminder_time);setManualDraft(null);await load();onChanged();notify("Đã xếp task từ Project vào Daily");}
    catch(e){notify(errText(e));}
  };
  return <section className="daily-agenda">
    <header className="daily-agenda-head">
      <div><h3>{dayLabel}</h3><small>Daily · Lịch theo khung giờ</small></div>
      <div className="daily-actions">
        <button onClick={()=>setManualDraft(manualDraft?null:{task_id:"",start_time:"07:00",end_time:"07:30",reminder_time:"",repeat_time:false})}>＋ Task từ Project</button>
      </div>
    </header>
    {manualDraft&&<div className="routine-editor daily-manual-session">
      <b>Xếp task từ Project</b>
      <div className="daily-manual-fields"><label>Task<select value={manualDraft.task_id} onChange={e=>{const task=projectOptions.find(t=>t.id===e.target.value);setManualDraft({...manualDraft,task_id:e.target.value,reminder_time:task?.remind_time??"",repeat_time:false});}}><option value="">Chọn task còn mở…</option>{projectOptions.map(t=><option key={t.id} value={t.id}>{t.section} · {t.title}</option>)}</select></label><label>Bắt đầu<Time24 value={manualDraft.start_time} onChange={value=>setManualDraft({...manualDraft,start_time:value})}/></label><label>Kết thúc<Time24 value={manualDraft.end_time} onChange={value=>setManualDraft({...manualDraft,end_time:value})}/></label><label>Nhắc trên iPhone<ReminderInput value={manualDraft.reminder_time} onChange={value=>setManualDraft({...manualDraft,reminder_time:value})}/></label>{projectOptions.find(t=>t.id===manualDraft.task_id)?.recur&&<label className="daily-repeat-toggle"><span>Lặp giờ theo lịch Project</span><input type="checkbox" checked={manualDraft.repeat_time} onChange={e=>setManualDraft({...manualDraft,repeat_time:e.target.checked})}/></label>}</div>
      {projectOptions.length===0&&<small>Chưa có task Project còn mở để xếp.</small>}
      <div className="daily-event-links"><button className="primary" disabled={!manualDraft.task_id||!validClock(manualDraft.start_time)||!validClock(manualDraft.end_time)||manualDraft.start_time>=manualDraft.end_time||(manualDraft.reminder_time!==""&&!manualDraft.reminder_time.startsWith("before:")&&!validClock(manualDraft.reminder_time))} onClick={addManualSession}>Xếp vào Daily</button><button onClick={()=>setManualDraft(null)}>Hủy</button></div>
    </div>}
    <div className="daily-color-legend">{COLORS.map(c=><span key={c.key}><i style={{background:c.hex}}/>{c.label}</span>)}</div>
    <div className="daily-category-columns">{COLORS.map(c=><b key={c.key}>{c.label}</b>)}</div>
    {eventDraft&&<div className="routine-editor daily-event-editor">
      <b>Chỉnh sửa hoạt động</b>
      <div className="routine-fields">
        <label>Công việc<input value={eventDraft.title} onChange={e=>setEventDraft({...eventDraft,title:e.target.value})}/></label>
        <label>Bắt đầu<Time24 value={eventDraft.start_time} onChange={value=>setEventDraft({...eventDraft,start_time:value})}/></label>
        <label>Kết thúc<input type="text" inputMode="numeric" maxLength={5} placeholder="HH:MM" value={eventDraft.end_time} onChange={e=>setEventDraft({...eventDraft,end_time:e.target.value})}/></label>
      </div>
      {!isAvailabilityEvent(eventDraft)&&<label>Chi tiết<textarea rows={2} value={eventDraft.details} onChange={e=>setEventDraft({...eventDraft,details:e.target.value})}/></label>}
      <div className="routine-fields">
        <label>Nhóm màu<select value={eventDraft.color_key} onChange={e=>setEventDraft({...eventDraft,color_key:e.target.value as ActivityColor})}>{COLORS.map(x=><option key={x.key} value={x.key}>{x.label}</option>)}</select></label>
        <label>Project Task<select value={eventDraft.project_task_id??""} onChange={e=>setEventDraft({...eventDraft,project_task_id:e.target.value||null})}><option value="">Không liên kết</option>{tasks.map(t=><option key={t.id} value={t.id}>{t.section?t.section+" · ":""}{t.title}</option>)}</select></label>
      </div>
      <div className="routine-actions"><button className="primary" disabled={!eventDraft.title.trim()||eventDraft.start_time>=eventDraft.end_time} onClick={saveEvent}>Lưu thay đổi</button><button onClick={()=>setEventDraft(null)}>Hủy</button></div>
    </div>}
    {draft&&<div className="routine-editor">
      <small>Áp dụng từ ngày đang xem: <b>{day}</b>. Khi sửa Routine cũ, hệ thống tạo phiên bản mới từ ngày này và giữ nguyên lịch sử trước đó.</small>
      <label>Tên hoạt động<input value={draft.title} onChange={e=>setDraft({...draft,title:e.target.value})} placeholder="Ví dụ: IELTS – Shadowing"/></label>
      <div className="routine-fields">
        <label>Giờ bắt đầu<Time24 value={draft.start_time} onChange={value=>setDraft({...draft,start_time:value})}/></label>
        <label>Thời lượng (phút)<input type="number" min={1} max={1440} value={draft.duration_minutes} onChange={e=>setDraft({...draft,duration_minutes:Math.max(1,Number(e.target.value)||1)})}/></label>
        <label>Project Task<select value={draft.project_task_id} onChange={e=>setDraft({...draft,project_task_id:e.target.value})}><option value="">Không liên kết</option>
          {tasks.map(t=><option key={t.id} value={t.id}>{t.section?t.section+" · ":""}{t.title}</option>)}</select></label>
      </div>
      <div className="daily-color-picker"><b>Phân loại</b>{COLORS.map(c=><button type="button" key={c.key} className={draft.color_key===c.key?"selected":""} onClick={()=>setDraft({...draft,color_key:c.key})}><i style={{background:c.hex}}/>{c.label}</button>)}</div>
      <div className="routine-days">{DAYS.map(([n,l])=><button type="button" key={n} className={draft.weekdays.includes(n)?"chipbtn on":"chipbtn"} onClick={()=>setDraft({...draft,weekdays:draft.weekdays.includes(n)?draft.weekdays.filter(x=>x!==n):[...draft.weekdays,n]})}>{l}</button>)}</div>
      <div className="routine-actions"><button className="primary" disabled={!draft.title.trim()||!draft.weekdays.length} onClick={saveTemplate}>Lưu lịch</button><button onClick={()=>setDraft(null)}>Hủy</button></div>
    </div>}
    <div className="daily-timeline-scroll">
      <div className="daily-timeline" style={{height:(endHour-startHour)*60*pxPerMinute}}>
        <div className="daily-hour-labels">{ticks.map(t=><div key={t.minute} style={{top:t.minute*pxPerMinute}}>{t.label}</div>)}</div>
        <div className="daily-hour-grid">{ticks.map(t=><i key={t.minute} className={t.minute%60===0?"hour":"half"} style={{top:t.minute*pxPerMinute}}/>)}</div>
        <div className="daily-category-grid" aria-hidden="true"><i/><i/><i/><i/><i/></div>
        {isToday&&nowTop>=0&&nowTop<((endHour-startHour)*60*pxPerMinute)&&<div className="daily-now-line" style={{top:nowTop}}/>}
        {rawTimed.map(r=>{
          const info=colorInfo(r.color);
          return <article key={r.id} className={"daily-event daily-routine-card "+(r.done?"done":"")} style={{top:r.top,height:r.height,background:info?.hex??"#edf0ef",...laneStyle(r.key)}} onDoubleClick={()=>editTemplate(r)} title="Routine">
            <label className="daily-event-check"><input type="checkbox" checked={r.done} onChange={e=>toggleDone(r,e.target.checked)}/></label>
            <button className="daily-event-main" style={{gridColumnStart:categoryColumn(r.color)}} onClick={()=>setExpanded(expanded===r.id?null:r.id)}>
              <b>{r.content_title||r.title}</b>
            </button>
            <button className="daily-event-edit" onClick={()=>{editTemplate(r);setExpanded(r.id);}}>•••</button>
            {expanded===r.id&&<div className="daily-event-details">
              <label>Nội dung<input value={content[r.id]?.title??""} onChange={e=>setContent({...content,[r.id]:{...(content[r.id]??{title:"",url:"",notes:"",color:""}),title:e.target.value}})}/></label>
              <label>Audio / tài liệu<input value={content[r.id]?.url??""} onChange={e=>setContent({...content,[r.id]:{...(content[r.id]??{title:"",url:"",notes:"",color:""}),url:e.target.value}})}/></label>
              <label>Ghi chú<textarea rows={2} value={content[r.id]?.notes??""} onChange={e=>setContent({...content,[r.id]:{...(content[r.id]??{title:"",url:"",notes:"",color:""}),notes:e.target.value}})}/></label>
              <label>Đổi màu ngày<select value={content[r.id]?.color??""} onChange={e=>setContent({...content,[r.id]:{...(content[r.id]??{title:"",url:"",notes:"",color:""}),color:e.target.value as ActivityColor}})}><option value="">Theo Routine</option>{COLORS.map(c=><option value={c.key} key={c.key}>{c.label}</option>)}</select></label>
              <div className="daily-event-links"><button className="primary" onClick={async()=>{try{await saveDay(r);await load();onChanged();notify("Đã lưu nội dung ngày");}catch(e){notify(errText(e));}}}>Lưu ngày</button>
                <button onClick={()=>{editTemplate(r);}}>Sửa Routine</button>
                <button className="danger" onClick={async()=>{if(!confirm("Xóa Routine này và nội dung các ngày?"))return;try{await api.deleteRoutine(r.id);setExpanded(null);await load();onChanged();}catch(e){notify(errText(e));}}}>Xóa Routine</button>
                {content[r.id]?.url&&<a href={content[r.id].url} target="_blank" rel="noreferrer">Mở audio / tài liệu</a>}
              </div>
            </div>}
          </article>;
        })}
        {rawSchedules.map(session=><article key={session.id} className={"daily-event daily-schedule-card "+(sessionDraft?.id===session.id||sessionNotesDraft?.id===session.id?"editing":"")} style={{top:session.top,height:session.height,background:session.color,...laneStyle(session.key)}} title="Phiên công việc đã xếp">
          <label className="daily-event-check"><input type="checkbox" aria-label="Hoàn thành phiên" checked={session.done} onChange={async e=>{try{await api.setScheduleSessionDone(session.id,e.target.checked);await load();onChanged();}catch(err){notify(errText(err));}}}/></label>
          <div className="daily-event-main"><b>{session.tasks.map(t=>t.title).join(" · ")||session.title}</b><small>{session.tasks[0]?.section||"Project chưa chọn"} · {session.duration_minutes} phút</small>{session.outcome&&<small><b>Kết quả:</b> {session.outcome}</small>}{session.notes&&<small><b>Ghi chú:</b> {session.notes}</small>}{session.followup_task_id&&<button className="daily-session-followup" onClick={()=>onOpenTask(session.followup_task_id!)}>↗ Việc tiếp theo cùng Project</button>}</div>
          <div className="daily-session-actions"><ReminderInput compact value={reminderDrafts[session.id]??session.reminder_time} onChange={value=>setReminderDrafts(d=>({...d,[session.id]:value}))} onCommit={async value=>{if(value!==""&&!value.startsWith("before:")&&!validClock(value))return;try{await api.setScheduleSessionReminder(session.id,value);onChanged();}catch(err){notify(errText(err));}}}/>{session.task_id&&tasks.find(t=>t.id===session.task_id)?.recur&&<button aria-pressed={session.repeat_time} title="Lặp giờ này theo lịch lặp của Project" onClick={async()=>{try{await api.setScheduleSessionRepeatTime(session.id,!session.repeat_time);await load();onChanged();}catch(e){notify(errText(e));}}}>{session.repeat_time?"↻ Lặp giờ":"↻ Lặp giờ?"}</button>}<button onClick={()=>setSessionNotesDraft(sessionNotesDraft?.id===session.id?null:{id:session.id,outcome:session.outcome,notes:session.notes,followup_task_id:session.followup_task_id})}>Kết quả / ghi chú</button><button onClick={()=>setSessionDraft({id:session.id,start_time:session.start_time,end_time:session.end_time})}>Giờ</button><button onClick={async()=>{try{await api.setScheduleSessionLocked(session.id,!session.locked);await load();onChanged();notify(session.locked?"Đã mở khóa phiên":"Đã khóa phiên");}catch(e){notify(errText(e));}}}>{session.locked?"Mở khóa":"Khóa"}</button></div>
          {sessionNotesDraft?.id===session.id&&<div className="daily-event-details daily-session-details">
            <label>Kết quả mong muốn<textarea rows={2} value={sessionNotesDraft.outcome} onChange={e=>setSessionNotesDraft({...sessionNotesDraft,outcome:e.target.value})} placeholder="Ví dụ: Danh sách profile bị lỗi"/></label>
            <label>Ghi chú sau khi làm<textarea rows={2} value={sessionNotesDraft.notes} onChange={e=>setSessionNotesDraft({...sessionNotesDraft,notes:e.target.value})} placeholder="Ghi lại điều cần xử lý hoặc nhớ…"/></label>
            <label>Liên kết task tiếp theo<select value={sessionNotesDraft.followup_task_id??""} onChange={e=>setSessionNotesDraft({...sessionNotesDraft,followup_task_id:e.target.value||null})}><option value="">Không liên kết</option>{tasks.filter(t=>t.section&&t.section===session.tasks[0]?.section&&!session.tasks.some(st=>st.task_id===t.id)).map(t=><option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
            <div className="daily-event-links"><button className="primary" onClick={async()=>{try{await api.updateScheduleSessionNotes(session.id,sessionNotesDraft.outcome,sessionNotesDraft.notes,sessionNotesDraft.followup_task_id);setSessionNotesDraft(null);await load();onChanged();notify("Đã lưu kết quả và ghi chú");}catch(e){notify(errText(e));}}}>Lưu</button><button onClick={()=>setSessionNotesDraft(null)}>Hủy</button></div>
          </div>}
          {sessionDraft?.id===session.id&&<div className="daily-event-details">
            <div className="routine-fields">
              <label>Bắt đầu<Time24 value={sessionDraft.start_time} onChange={value=>setSessionDraft({...sessionDraft,start_time:value})}/></label>
              <label>Kết thúc<Time24 value={sessionDraft.end_time} onChange={value=>setSessionDraft({...sessionDraft,end_time:value})}/></label>
            </div>
            <small>Thay đổi thời gian sẽ chuyển phiên thành lịch thủ công và khóa khỏi lần tự sắp xếp tiếp theo. Hệ thống không cho phép trùng Routine, Daily Event hoặc phiên khác.</small>
            <div className="daily-event-links">
              <button className="primary" disabled={sessionDraft.start_time>=sessionDraft.end_time} onClick={async()=>{try{await api.updateScheduleSessionTime(session.id,sessionDraft.start_time,sessionDraft.end_time);setSessionDraft(null);await load();onChanged();notify("Đã cập nhật phiên lịch");}catch(e){notify(errText(e));}}}>Lưu thay đổi</button>
              <button className="danger" onClick={async()=>{if(!confirm("Xóa phiên lịch này khỏi Daily?"))return;try{await api.deleteScheduleSession(session.id);setSessionDraft(null);await load();onChanged();notify("Đã xóa phiên lịch");}catch(e){notify(errText(e));}}}>Xóa phiên</button>
              <button onClick={()=>setSessionDraft(null)}>Hủy</button>
            </div>
          </div>}
        </article>)}
        {rawEvents.map(ev=>{
          const info=colorInfo(ev.color_key);
          const meta=isAvailabilityEvent(ev)?availabilityMeta(ev.details):null;
          const options=alternatives.get(ev.id);
          return <article key={ev.id} className={"daily-event daily-oneoff-card "+(ev.done?"done":"")} style={{top:ev.top,height:ev.height,background:info?.hex??"#edf0ef",...laneStyle("e:"+ev.id)}} onDoubleClick={()=>setEventDraft(ev)} title="Daily Event">
            <label className="daily-event-check" onDoubleClick={e=>e.stopPropagation()}><input type="checkbox" checked={ev.done} onChange={async e=>{try{await api.setDailyEventDone(ev.id,e.target.checked);await load();onChanged();}catch(err){notify(errText(err));}}}/></label>
            <div className="daily-event-main" style={{gridColumnStart:categoryColumn(ev.color_key),...(meta?{gridColumnEnd:6}:{})}}>
              <b>{ev.title}</b>
              {!meta&&<><small>{ev.details}</small>{ev.details.match(/https?:\/\/[^\s]+/)&&<a href={ev.details.match(/https?:\/\/[^\s]+/)![0].replace(/[),.;]+$/,"")} target="_blank" rel="noreferrer">Mở tài liệu / audio ↗</a>}</>}
              {options&&<select aria-label="Chọn ngữ cảnh cho khung giờ" value={ev.id} onDoubleClick={e=>e.stopPropagation()} onChange={e=>selectAlternative(ev,e.target.value)}>
                {options.map(o=><option key={o.id} value={o.id}>{availabilityOptionLabel(availabilityMeta(o.details)!)}</option>)}
              </select>}
            </div>
            {ev.project_task_id&&<button className="daily-event-edit" onClick={()=>onOpenTask(ev.project_task_id!)}>Project ↗</button>}
            <button className="daily-event-edit" onClick={async()=>{if(!confirm("Xóa hoạt động này khỏi Daily?"))return;try{await api.deleteDailyEvent(ev.id);await load();onChanged();}catch(err){notify(errText(err));}}}>×</button>
          </article>;
        })}

      </div>
    </div>
    <section className="daily-unscheduled">
      <h4>Việc trong ngày chưa xếp giờ ({dayTasks.length})</h4>
      {dayTasks.length===0?<small>Chưa có Task lên lịch ngày này.</small>:dayTasks.map(t=><article key={t.id} className={`daily-task-card work-${t.work_category}`} onClick={()=>onOpenTask(t.id)}>
        <input type="checkbox" checked={t.done} onClick={e=>e.stopPropagation()} onChange={e=>onToggleTask(t.id,e.target.checked)}/>
        <span>{t.title}</span><small>{t.recur?"↻ Lặp":""}</small>
      </article>)}
      <h4>Backlog ({backlog.length})</h4>
      {backlog.slice(0,20).map(t=><article key={t.id} className={`daily-task-card work-${t.work_category}`} onClick={()=>onOpenTask(t.id)}><span>{t.title}</span><small>{t.recur?"↻ Lặp":""}</small></article>)}
    </section>
  </section>;
}
