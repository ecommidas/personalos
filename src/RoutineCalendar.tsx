import { useEffect, useMemo, useState } from "react";
import { api, errText, type ActivityColor, type Routine, type TaskCard } from "./api";

const DAYS: [number,string][] = [[1,"T2"],[2,"T3"],[3,"T4"],[4,"T5"],[5,"T6"],[6,"T7"],[7,"CN"]];
const COLORS: {key: Exclude<ActivityColor,"">; label:string; hex:string}[] = [
  {key:"blue",label:"Học tập",hex:"#dcecff"},
  {key:"red",label:"Công việc",hex:"#f8dfe1"},
  {key:"green",label:"Life",hex:"#dff1e4"},
  {key:"white",label:"Giá trị",hex:"#f2f3f4"},
  {key:"yellow",label:"Tình yêu",hex:"#fff0c9"},
];
const colorInfo = (key: ActivityColor) => COLORS.find(c=>c.key===key);
type Draft = { id?: string; title: string; start_time: string; duration_minutes: number; weekdays: number[]; project_task_id: string; color_key: ActivityColor };
const fresh = (): Draft => ({ title:"",start_time:"07:00",duration_minutes:30,weekdays:[1,2,3,4,5,6,7],project_task_id:"",color_key:"blue" });
type ImportRow = {day:string;routine:string;title:string;url:string;notes:string;line:number};
const parseImport = (raw:string): ImportRow[] => {
  const lines=raw.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
  return lines.map((line,i)=>{
    const sep=line.includes("\t")?"\t":",";
    const cols=line.split(sep).map(x=>x.trim().replace(/^["']|["']$/g,""));
    if(i===0 && /^(date|day|ngày)$/i.test(cols[0])) return null;
    return {day:cols[0]??"",routine:cols[1]??"",title:cols[2]??"",url:cols[3]??"",notes:cols.slice(4).join(sep),line:i+1};
  }).filter((x):x is ImportRow=>!!x);
};
const ymdValid=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&!Number.isNaN(new Date(s+"T00:00:00").getTime());

export default function RoutineCalendar({ day, tasks, dayTasks, backlog, onOpenTask, onToggleTask, onChanged, notify }: {
  day:string; tasks:TaskCard[]; dayTasks:TaskCard[]; backlog:TaskCard[];
  onOpenTask:(id:string)=>void; onToggleTask:(id:string,done:boolean)=>void;
  onChanged:()=>void; notify:(message:string)=>void;
}) {
  const [rows,setRows]=useState<Routine[]>([]);
  const [draft,setDraft]=useState<Draft|null>(null);
  const [content,setContent]=useState<Record<string,{title:string;url:string;notes:string;color:ActivityColor}>>({});
  const [expanded,setExpanded]=useState<string|null>(null);
  const [importOpen,setImportOpen]=useState(false);
  const [importText,setImportText]=useState("");
  const [importing,setImporting]=useState(false);
  const load=async()=>{
    try{
      const next=await api.routinesForDay(day);setRows(next);
      setContent(Object.fromEntries(next.map(r=>[r.id,{title:r.content_title,url:r.content_url,notes:r.notes,color:r.color_override}])));
    }catch(e){notify(errText(e));}
  };
  useEffect(()=>{void load();},[day]); // eslint-disable-line react-hooks/exhaustive-deps
  const saveTemplate=async()=>{
    if(!draft)return;
    try{
      await api.saveRoutine({id:draft.id??null,title:draft.title,start_time:draft.start_time,duration_minutes:draft.duration_minutes,
        weekdays:draft.weekdays,category_id:null,project_task_id:draft.project_task_id||null,color_key:draft.color_key,enabled:true});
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
  const doImport=async()=>{
    const parsed=parseImport(importText);
    if(!parsed.length){notify("Chưa có dòng dữ liệu để nhập");return;}
    const invalid=parsed.filter(x=>!ymdValid(x.day)||!x.routine||!x.title);
    if(invalid.length){notify("Có dòng thiếu ngày YYYY-MM-DD, tên Routine hoặc nội dung. Hãy sửa trước khi nhập.");return;}
    setImporting(true);
    try{
      const byDate=new Map<string,Routine[]>();
      await Promise.all([...new Set(parsed.map(x=>x.day))].map(async d=>byDate.set(d,await api.routinesForDay(d))));
      const resolved=parsed.map(x=>({row:x,routine:byDate.get(x.day)?.find(r=>r.title.trim().toLocaleLowerCase()===x.routine.toLocaleLowerCase())}));
      const missing=resolved.filter(x=>!x.routine);
      if(missing.length){notify("Không tìm thấy Routine đúng lịch trong các ngày: "+[...new Set(missing.map(x=>x.row.day+" · "+x.row.routine))].join("; "));return;}
      for(const item of resolved){
        const x=item.row,routine=item.routine!;
        await api.saveRoutineOccurrence({routine_id:routine.id,day:x.day,content_title:x.title,content_url:x.url,notes:x.notes,done:false,color_override:""});
      }
      setImportText("");setImportOpen(false);await load();onChanged();notify("Đã nhập "+parsed.length+" Daily Occurrence");
    }catch(e){notify("Import dừng giữa chừng: "+errText(e)+". Các dòng đã lưu trước lỗi vẫn được giữ.");}
    finally{setImporting(false);}
  };
  const startHour=6,endHour=23,pxPerMinute=1.15;
  const today=new Date();
  const isToday=day===today.getFullYear()+"-"+String(today.getMonth()+1).padStart(2,"0")+"-"+String(today.getDate()).padStart(2,"0");
  const nowTop=(today.getHours()*60+today.getMinutes()-startHour*60)*pxPerMinute;
  const hours=useMemo(()=>Array.from({length:endHour-startHour+1},(_,i)=>startHour+i),[]);
  const rawTimed=rows.map(r=>{
    const [h,m]=r.start_time.split(":").map(Number);
    const top=(h*60+m-startHour*60)*pxPerMinute;
    const color=content[r.id]?.color||r.color_key;
    return {...r,top,height:Math.max(48,r.duration_minutes*pxPerMinute),color};
  }).filter(r=>r.top+r.height>0&&r.top<(endHour-startHour)*60*pxPerMinute+120).sort((a,b)=>a.top-b.top);
  const timed:{id:string;title:string;start_time:string;duration_minutes:number;done:boolean;content_title:string;content_url:string;notes:string;project_task_id:string|null;color_key:ActivityColor;color_override:ActivityColor;weekdays:number[];top:number;height:number;color:ActivityColor;lane:number;lanes:number}[]=[];
  for(let i=0;i<rawTimed.length;){
    let j=i+1,clusterEnd=rawTimed[i].top+rawTimed[i].height;
    while(j<rawTimed.length&&rawTimed[j].top<clusterEnd){clusterEnd=Math.max(clusterEnd,rawTimed[j].top+rawTimed[j].height);j++;}
    const laneEnds:number[]=[];
    const cluster=rawTimed.slice(i,j).map(item=>{
      let lane=laneEnds.findIndex(end=>end<=item.top);
      if(lane<0)lane=laneEnds.length;
      laneEnds[lane]=item.top+item.height;
      return {...item,lane};
    });
    cluster.forEach(item=>timed.push({...item,lanes:laneEnds.length}));
    i=j;
  }
  const dayLabel=new Date(day+"T00:00:00").toLocaleDateString("vi-VN",{weekday:"long",day:"2-digit",month:"long",year:"numeric"});
  return <section className="daily-agenda">
    <header className="daily-agenda-head">
      <div><h3>{dayLabel}</h3><small>Daily · Lịch theo khung giờ</small></div>
      <div className="daily-actions">
        <button onClick={()=>{setDraft(fresh());}}>+ Routine</button>
        <button onClick={()=>setImportOpen(v=>!v)}>⇧ Import Daily</button>
      </div>
    </header>
    <div className="daily-color-legend">{COLORS.map(c=><span key={c.key}><i style={{background:c.hex}}/>{c.label}</span>)}</div>
    {draft&&<div className="routine-editor">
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
      <b>Import Daily (mỗi dòng một nội dung)</b>
      <small>Thứ tự cột: YYYY-MM-DD, Tên Routine, Nội dung, Link, Ghi chú. Có thể dán từ Excel (tab-separated) hoặc CSV.</small>
      <textarea rows={6} value={importText} onChange={e=>setImportText(e.target.value)} placeholder={"2026-12-28, IELTS – Shadowing, Bài nghe A, https://..., Ghi chú\n2026-12-29, IELTS – Shadowing, Bài nghe B, https://..., Ghi chú"}/>
      <div className="daily-import-preview"><b>Xem trước</b>{parseImport(importText).slice(0,8).map((x,i)=><div key={i}><span>{x.day}</span><span>{x.routine}</span><strong>{x.title}</strong></div>)}{parseImport(importText).length>8&&<small>… và {parseImport(importText).length-8} dòng nữa</small>}</div>
      <div className="daily-import-actions"><span>{parseImport(importText).length} dòng dữ liệu</span><button disabled={importing||!importText.trim()} className="primary" onClick={doImport}>{importing?"Đang nhập…":"Xác nhận import"}</button><button onClick={()=>setImportOpen(false)}>Đóng</button></div>
    </div>}
    <div className="daily-timeline-scroll">
      <div className="daily-timeline" style={{height:(endHour-startHour)*60*pxPerMinute}}>
        <div className="daily-hour-labels">{hours.map(h=><div key={h} style={{top:(h-startHour)*60*pxPerMinute}}>{String(h).padStart(2,"0")}:00</div>)}</div>
        <div className="daily-hour-grid">{hours.map(h=><i key={h} style={{top:(h-startHour)*60*pxPerMinute}}/>)}</div>
        {isToday&&nowTop>=0&&nowTop<((endHour-startHour)*60*pxPerMinute)&&<div className="daily-now-line" style={{top:nowTop}}/>}
        {timed.map(r=>{
          const info=colorInfo(r.color);
          return <article key={r.id} className={"daily-event "+(r.done?"done":"")} style={{top:r.top,height:r.height,background:info?.hex??"#edf0ef",left:`calc(132px + ${r.lane/r.lanes*100}% - ${r.lane/r.lanes*140}px)`,width:`calc(${100/r.lanes}% - ${140/r.lanes+6}px)`}}>
            <label className="daily-event-check"><input type="checkbox" checked={r.done} onChange={e=>toggleDone(r,e.target.checked)}/></label>
            <button className="daily-event-main" onClick={()=>setExpanded(expanded===r.id?null:r.id)}>
              <b>{r.content_title||r.title}</b><small>{r.start_time} · {r.duration_minutes} phút{r.content_title?" · "+r.title:""}</small>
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
