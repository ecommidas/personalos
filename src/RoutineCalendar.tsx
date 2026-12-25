import { useEffect, useMemo, useState } from "react";
import { api, errText, type ActivityColor, type Routine, type TaskCard, type DailyEventInput, type DailyEvent, type ScheduleSession } from "./api";
import { availabilityForDay, availabilityClock, availabilityLabels, type AvailabilityConfig } from "./availabilityDaily";

const DAYS: [number,string][] = [[1,"T2"],[2,"T3"],[3,"T4"],[4,"T5"],[5,"T6"],[6,"T7"],[7,"CN"]];
const COLORS: {key: Exclude<ActivityColor,"">; label:string; hex:string}[] = [
  {key:"blue",label:"Học tập",hex:"#dcecff"},
  {key:"red",label:"Công việc",hex:"#f8dfe1"},
  {key:"green",label:"Đời sống",hex:"#dff1e4"},
  {key:"white",label:"Giá trị",hex:"#f2f3f4"},
  {key:"yellow",label:"Gia đình",hex:"#fff0c9"},
];
const colorInfo = (key: ActivityColor) => COLORS.find(c=>c.key===key);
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
type ImportRow = {start_time:string;end_time:string;title:string;details:string;line:number};
const parseClock=(s:string):string|null=>{const m=s.trim().match(/^(\d{1,2})(?::|h)(\d{1,2})?$/i);if(!m)return null;const h=Number(m[1]),n=Number(m[2]??0);if(h>23||n>59)return null;return String(h).padStart(2,"0")+":"+String(n).padStart(2,"0");};
const splitCsv=(line:string,sep:string)=>{const out:string[]=[];let cur="",q=false;for(let i=0;i<line.length;i++){const ch=line[i];if(ch==='"'&&line[i+1]==='"'&&q){cur+='"';i++;}else if(ch==='"'){q=!q;}else if(ch===sep&&!q){out.push(cur.trim());cur="";}else cur+=ch;}out.push(cur.trim());return out;};
const parseImport=(raw:string):ImportRow[]=>raw.split(/\r?\n/).map(x=>x.trim()).filter(Boolean).flatMap((line,i)=>{const cols=splitCsv(line,line.includes("\t")?"\t":",");if(i===0&&/^(thời gian|time)$/i.test(cols[0]??""))return [];const range=(cols[0]??"").match(/^(.+?)\s*-\s*(.+)$/);if(cols.length>=3&&range){const a=parseClock(range[1]),b=parseClock(range[2]);if(a&&b)return [{start_time:a,end_time:b,title:cols[1]??"",details:cols.slice(2).join(", "),line:i+1}];}const m=line.match(/^(\d{1,2}(?::|h)\d{0,2})\s*-\s*(\d{1,2}(?::|h)\d{0,2})\s*:\s*(.+?)\s*:\s*(.+)$/i);if(m){const a=parseClock(m[1]),b=parseClock(m[2]);if(a&&b)return [{start_time:a,end_time:b,title:m[3].trim(),details:m[4].trim(),line:i+1}];}return [];});
export default function RoutineCalendar({ day, tasks, dayTasks, backlog, availabilityContext, onOpenTask, onToggleTask, onChanged, notify }: {
  day:string; tasks:TaskCard[]; dayTasks:TaskCard[]; backlog:TaskCard[];
  availabilityContext:"home"|"outside"|"";
  onOpenTask:(id:string)=>void; onToggleTask:(id:string,done:boolean)=>void;
  onChanged:()=>void; notify:(message:string)=>void;
}) {
  const [rows,setRows]=useState<Routine[]>([]);
  const [events,setEvents]=useState<DailyEvent[]>([]);
  const [scheduleSessions,setScheduleSessions]=useState<ScheduleSession[]>([]);
  const [availability,setAvailability]=useState<AvailabilityConfig>({templates:[],exceptions:[]});
  const [sessionDraft,setSessionDraft]=useState<{id:string;start_time:string;end_time:string}|null>(null);
  const [importProject,setImportProject]=useState("");
  const [importColor,setImportColor]=useState<Exclude<ActivityColor,"">>("blue");
  const [draft,setDraft]=useState<Draft|null>(null);
  const [content,setContent]=useState<Record<string,{title:string;url:string;notes:string;color:ActivityColor}>>({});
  const [expanded,setExpanded]=useState<string|null>(null);
  const [importOpen,setImportOpen]=useState(false);
  const [importText,setImportText]=useState("");
  const [importing,setImporting]=useState(false);
  const [eventDraft,setEventDraft]=useState<DailyEvent|null>(null);
  const load=async()=>{
    try{
      const [next,oneOff,scheduled]=await Promise.all([api.routinesForDay(day),api.dailyEventsForDay(day),api.scheduleSessions(day)]);setRows(next);setEvents(oneOff);setScheduleSessions(scheduled);
      setContent(Object.fromEntries(next.map(r=>[r.id,{title:r.content_title,url:r.content_url,notes:r.notes,color:r.color_override}])));
    }catch(e){notify(errText(e));}
  };
  useEffect(()=>{void load();},[day]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>{
    let active=true;
    api.availabilityConfig().then(raw=>{
      const parsed=JSON.parse(raw) as AvailabilityConfig;
      if(active)setAvailability({templates:Array.isArray(parsed.templates)?parsed.templates:[],exceptions:Array.isArray(parsed.exceptions)?parsed.exceptions:[]});
    }).catch(e=>{if(active)notify(errText(e));});
    return ()=>{active=false;};
  },[day,notify]);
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
    const parsed=parseImport(importText);
    if(!parsed.length){notify("Không đọc được dòng nào. Dùng: Thời gian, Công việc, Chi tiết.");return;}
    const invalid=parsed.filter(x=>!x.title.trim()||x.start_time>=x.end_time);
    if(invalid.length){notify("Dòng không hợp lệ: "+invalid.map(x=>x.line).join(", "));return;}
    const payload:DailyEventInput[]=parsed.map(x=>({day,start_time:x.start_time,end_time:x.end_time,title:x.title,details:x.details,project_task_id:importProject||null,color_key:importColor,done:false}));
    setImporting(true);try{const count=await api.importDailyEvents(payload);setImportText("");setImportOpen(false);await load();onChanged();notify("Đã nhập "+count+" Daily Event");}
    catch(e){notify("Import thất bại; không lưu dở dữ liệu: "+errText(e));}finally{setImporting(false);}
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
    const color=linked[0]?.color||"#e8eaf6";
    return {...session,top:(h*60+m-startHour*60)*pxPerMinute,height:session.duration_minutes*pxPerMinute,color,key:"s:"+session.id,kind:"schedule" as const};
  }).filter(s=>s.top+s.height>0&&s.top<(endHour-startHour)*60*pxPerMinute+120);
  const rawAvailability=useMemo(()=>availabilityForDay(availability,day)
    .filter(a=>!availabilityContext||a.condition==="any"||a.condition===availabilityContext)
    .map(a=>({...a,top:a.start*pxPerMinute,height:(a.end-a.start)*pxPerMinute,kindType:a.kind})),
    [availability,day,availabilityContext]);
  const rawEvents=events.map(ev=>{
    const [h,m]=ev.start_time.split(":").map(Number),[eh,em]=ev.end_time.split(":").map(Number);
    return {...ev,top:(h*60+m-startHour*60)*pxPerMinute,height:(eh*60+em-h*60-m)*pxPerMinute,key:"e:"+ev.id,kind:"event" as const};
  }).filter(e=>e.top+e.height>0&&e.top<(endHour-startHour)*60*pxPerMinute+120);
  const laneItems=assignOverlapLanes([...rawTimed,...rawEvents,...rawSchedules,...rawAvailability]);
  const laneByKey=new Map(laneItems.map(x=>[x.key,x]));
  const laneStyle=(key:string)=>{const x=laneByKey.get(key);if(!x)return {left:132,width:"calc(100% - 138px)"};return {left:"calc(132px + (100% - 138px) * "+(x.lane/x.lanes)+")",width:"calc((100% - 138px) / "+x.lanes+")"};};
  const categoryColumn=(color:ActivityColor)=>Math.max(1,COLORS.findIndex(x=>x.key===color)+1);
  const dayLabel=new Date(day+"T00:00:00").toLocaleDateString("vi-VN",{weekday:"long",day:"2-digit",month:"long",year:"numeric"});
  return <section className="daily-agenda">
    <header className="daily-agenda-head">
      <div><h3>{dayLabel}</h3><small>Daily · Lịch theo khung giờ</small></div>
      <div className="daily-actions">
        <button onClick={()=>{setDraft(fresh());}}>+ Routine</button>
        <button onClick={()=>setImportOpen(v=>!v)}>⇧ Import Daily</button>
      </div>
    </header>
    {!!rawAvailability.length&&<p className="hint">Lịch sinh hoạt hiển thị từ Cài đặt → Lịch sinh hoạt. Các phiên công việc được hiển thị cùng lịch.</p>}
    <div className="daily-color-legend">{COLORS.map(c=><span key={c.key}><i style={{background:c.hex}}/>{c.label}</span>)}</div>
    <div className="daily-category-columns">{COLORS.map(c=><b key={c.key}>{c.label}</b>)}</div>
    {eventDraft&&<div className="routine-editor daily-event-editor">
      <b>Chỉnh sửa hoạt động</b>
      <div className="routine-fields">
        <label>Công việc<input value={eventDraft.title} onChange={e=>setEventDraft({...eventDraft,title:e.target.value})}/></label>
        <label>Bắt đầu<input type="time" value={eventDraft.start_time} onChange={e=>setEventDraft({...eventDraft,start_time:e.target.value})}/></label>
        <label>Kết thúc<input type="time" value={eventDraft.end_time} onChange={e=>setEventDraft({...eventDraft,end_time:e.target.value})}/></label>
      </div>
      <label>Chi tiết<textarea rows={2} value={eventDraft.details} onChange={e=>setEventDraft({...eventDraft,details:e.target.value})}/></label>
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
        <label>Giờ bắt đầu<input type="time" value={draft.start_time} onChange={e=>setDraft({...draft,start_time:e.target.value})}/></label>
        <label>Thời lượng (phút)<input type="number" min={1} max={1440} value={draft.duration_minutes} onChange={e=>setDraft({...draft,duration_minutes:Math.max(1,Number(e.target.value)||1)})}/></label>
        <label>Project Task<select value={draft.project_task_id} onChange={e=>setDraft({...draft,project_task_id:e.target.value})}><option value="">Không liên kết</option>
          {tasks.map(t=><option key={t.id} value={t.id}>{t.section?t.section+" · ":""}{t.title}</option>)}</select></label>
      </div>
      <div className="daily-color-picker"><b>Phân loại</b>{COLORS.map(c=><button type="button" key={c.key} className={draft.color_key===c.key?"selected":""} onClick={()=>setDraft({...draft,color_key:c.key})}><i style={{background:c.hex}}/>{c.label}</button>)}</div>
      <div className="routine-days">{DAYS.map(([n,l])=><button type="button" key={n} className={draft.weekdays.includes(n)?"chipbtn on":"chipbtn"} onClick={()=>setDraft({...draft,weekdays:draft.weekdays.includes(n)?draft.weekdays.filter(x=>x!==n):[...draft.weekdays,n]})}>{l}</button>)}</div>
      <div className="routine-actions"><button className="primary" disabled={!draft.title.trim()||!draft.weekdays.length} onClick={saveTemplate}>Lưu lịch</button><button onClick={()=>setDraft(null)}>Hủy</button></div>
    </div>}
    {importOpen&&<div className="daily-import">
      <b>Import Daily – lịch một lần cho ngày {day}</b>
      <small>CSV/TXT: Thời gian, Công việc, Chi tiết. Ví dụ: 07:20-08:00, Nghe IELTS, BBC 6 Minute English: https://...</small>
      <label className="daily-file-import">Chọn file CSV/TXT<input type="file" accept=".csv,.txt,text/csv,text/plain" onChange={async e=>{const file=e.target.files?.[0];if(file){try{setImportText(await file.text());}catch{notify("Không đọc được file");}}}}/></label>
      <textarea rows={6} value={importText} onChange={e=>setImportText(e.target.value)} placeholder={"Thời gian,Công việc,Chi tiết\n07:20-08:00,Nghe IELTS,BBC 6 Minute English: https://example.com/audio\n09:00-10:00,Story Factory,Viết chương 1"}/>
      <div className="routine-fields">
        <label>Nhóm màu<select value={importColor} onChange={e=>setImportColor(e.target.value as Exclude<ActivityColor,"">)}>{COLORS.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
        <label>Project Task (tùy chọn)<select value={importProject} onChange={e=>setImportProject(e.target.value)}><option value="">Không liên kết</option>{tasks.map(x=><option key={x.id} value={x.id}>{x.section?x.section+" · ":""}{x.title}</option>)}</select></label>
      </div>
      <div className="daily-import-preview"><b>Xem trước</b>{parseImport(importText).slice(0,10).map((x,i)=><div key={i}><span>{x.start_time}–{x.end_time}</span><strong>{x.title}</strong><span>{x.details}</span></div>)}</div>
      <div className="daily-import-actions"><span>{parseImport(importText).length} dòng · {day}</span><button disabled={importing||!importText.trim()} className="primary" onClick={doImport}>{importing?"Đang nhập…":"Xác nhận import"}</button><button onClick={()=>setImportOpen(false)}>Đóng</button></div>
    </div>}
    <div className="daily-timeline-scroll">
      <div className="daily-timeline" style={{height:(endHour-startHour)*60*pxPerMinute}}>
        <div className="daily-hour-labels">{ticks.map(t=><div key={t.minute} style={{top:t.minute*pxPerMinute}}>{t.label}</div>)}</div>
        <div className="daily-hour-grid">{ticks.map(t=><i key={t.minute} className={t.minute%60===0?"hour":"half"} style={{top:t.minute*pxPerMinute}}/>)}</div>
        <div className="daily-category-grid" aria-hidden="true"><i/><i/><i/><i/><i/></div>
        {isToday&&nowTop>=0&&nowTop<((endHour-startHour)*60*pxPerMinute)&&<div className="daily-now-line" style={{top:nowTop}}/>}
        {rawAvailability.map(a=><article key={a.key} className={"daily-availability "+a.kindType}
          style={{top:a.top,height:a.height,...laneStyle(a.key)}} title="Nguồn: Cài đặt → Lịch sinh hoạt">
          <b>{a.title}</b><small>{availabilityClock(a.start)}–{availabilityClock(a.end)} · {availabilityLabels[a.kindType]}
            {a.condition!=="any"?" · "+(a.condition==="home"?"Ở nhà":"Ở ngoài"):""}
            {a.capacity!==null?" · tối đa "+a.capacity+" phút":""}</small>
        </article>)}
        {rawTimed.map(r=>{
          const info=colorInfo(r.color);
          return <article key={r.id} className={"daily-event "+(r.done?"done":"")} style={{top:r.top,height:r.height,background:info?.hex??"#edf0ef",...laneStyle(r.key)}} onDoubleClick={()=>editTemplate(r)} title="Nhấp đúp để sửa Routine">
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
        {rawSchedules.map(session=><article key={session.id} className={"daily-event "+(sessionDraft?.id===session.id?"editing":"")} style={{top:session.top,height:session.height,background:session.color,...laneStyle(session.key)}} title="Auto Scheduler session">
          <div className="daily-event-main"><b>{session.tasks.length>1?"Micro Tasks":session.title}</b><small>{session.tasks.map(t=>t.title+" · "+t.minutes+"′").join(", ")}</small></div>
          {session.tasks.length===1&&<button className="daily-event-edit" onClick={()=>onOpenTask(session.tasks[0].task_id)}>Project ↗</button>}
          <button className="daily-event-edit" onClick={()=>setSessionDraft({id:session.id,start_time:session.start_time,end_time:session.end_time})}>Sửa giờ</button>
          <button className="daily-event-edit" onClick={async()=>{try{await api.setScheduleSessionLocked(session.id,!session.locked);await load();onChanged();notify(session.locked?"Đã mở khóa phiên":"Đã khóa phiên");}catch(e){notify(errText(e));}}}>{session.locked?"Mở khóa":"Khóa lịch"}</button>
          {sessionDraft?.id===session.id&&<div className="daily-event-details">
            <div className="routine-fields">
              <label>Bắt đầu<input type="time" value={sessionDraft.start_time} onChange={e=>setSessionDraft({...sessionDraft,start_time:e.target.value})}/></label>
              <label>Kết thúc<input type="time" value={sessionDraft.end_time} onChange={e=>setSessionDraft({...sessionDraft,end_time:e.target.value})}/></label>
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
          return <article key={ev.id} className={"daily-event "+(ev.done?"done":"")} style={{top:ev.top,height:ev.height,background:info?.hex??"#edf0ef",...laneStyle("e:"+ev.id)}} onDoubleClick={()=>setEventDraft(ev)} title="Nhấp đúp để sửa hoạt động">
            <label className="daily-event-check"><input type="checkbox" checked={ev.done} onChange={async e=>{try{await api.setDailyEventDone(ev.id,e.target.checked);await load();onChanged();}catch(err){notify(errText(err));}}}/></label>
            <div className="daily-event-main" style={{gridColumnStart:categoryColumn(ev.color_key)}}><b>{ev.title}</b><small>{ev.details}</small>{ev.details.match(/https?:\/\/[^\s]+/)&&<a href={ev.details.match(/https?:\/\/[^\s]+/)![0].replace(/[),.;]+$/,"")} target="_blank" rel="noreferrer">Mở tài liệu / audio ↗</a>}</div>
            {ev.project_task_id&&<button className="daily-event-edit" onClick={()=>onOpenTask(ev.project_task_id!)}>Project ↗</button>}
            <button className="daily-event-edit" onClick={async()=>{if(!confirm("Xóa hoạt động này khỏi Daily?"))return;try{await api.deleteDailyEvent(ev.id);await load();onChanged();}catch(err){notify(errText(err));}}}>×</button>
          </article>;
        })}

      </div>
    </div>
    <section className="daily-unscheduled">
      <h4>Việc trong ngày chưa xếp giờ ({dayTasks.length})</h4>
      {dayTasks.length===0?<small>Chưa có Task lên lịch ngày này.</small>:dayTasks.map(t=><article key={t.id} className="daily-task-card" onClick={()=>onOpenTask(t.id)}>
        <input type="checkbox" checked={t.done} onClick={e=>e.stopPropagation()} onChange={e=>onToggleTask(t.id,e.target.checked)}/>
        <span>{t.title}</span><small>{t.est_minutes} phút</small>
      </article>)}
      <h4>Backlog ({backlog.length})</h4>
      {backlog.slice(0,20).map(t=><article key={t.id} className="daily-task-card" onClick={()=>onOpenTask(t.id)}><span>{t.title}</span><small>{t.est_minutes} phút</small></article>)}
    </section>
  </section>;
}
