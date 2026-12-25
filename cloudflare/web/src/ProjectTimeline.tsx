import { useMemo, useState } from "react";
import type { Store, Task } from "./store";

const DAY = 86_400_000;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const shift = (d: Date, n: number) => new Date(d.getTime()+n*DAY);
const rangeOf = (t: Task): [string,string] | null => {
  const s=t.start_date||t.due_date||t.planned_date;
  const e=t.due_date||t.start_date||t.planned_date;
  return s&&e?[s,e]:null;
};

export default function ProjectTimeline({store,onOpen}:{store:Store;onOpen:(id:string)=>void}) {
  const [zoom,setZoom]=useState<"day"|"week"|"month">("week");
  const tasks=store.tasks();
  const today=ymd(new Date());
  const px=zoom==="day"?42:zoom==="week"?18:7;
  const {origin,days,groups}=useMemo(()=>{
    const now=new Date(); let lo=shift(now,-14),hi=shift(now,60);
    for(const t of tasks){const r=rangeOf(t);if(!r)continue;const s=new Date(r[0]+"T12:00:00"),e=new Date(r[1]+"T12:00:00");if(s<lo)lo=s;if(e>hi)hi=e;}
    lo=new Date(lo.getFullYear(),lo.getMonth(),lo.getDate());lo=shift(lo,-lo.getDay());
    const origin=lo,days=Math.min(900,Math.max(56,Math.ceil((hi.getTime()-lo.getTime())/DAY)+14));
    const map=new Map<string,Task[]>();
    for(const t of tasks){const k=t.section||"Chưa phân nhóm";map.set(k,[...(map.get(k)||[]),t]);}
    return {origin,days,groups:[...map.entries()].sort(([a],[b])=>a.localeCompare(b,"vi"))};
  },[tasks]);
  const todayIndex=Math.round((new Date(today+"T12:00:00").getTime()-origin.getTime())/DAY);
  const months=useMemo(()=>Array.from({length:days},(_,i)=>{const d=shift(origin,i);return {i,label:d.getDate()===1||i===0?`T${d.getMonth()+1}/${String(d.getFullYear()).slice(-2)}`:"",date:d};}),[origin,days]);
  return <div className="web-project">
    <div className="web-project-tools">
      <div className="seg-btns">{(["day","week","month"] as const).map(z=><button key={z} className={zoom===z?"chipbtn on":"chipbtn"} onClick={()=>setZoom(z)}>{z==="day"?"Ngày":z==="week"?"Tuần":"Tháng"}</button>)}</div>
      <button className="chipbtn" onClick={()=>document.querySelector(".web-project-scroll")?.scrollTo({left:Math.max(0,todayIndex*px-180),behavior:"smooth"})}>Hôm nay</button>
      <small>{tasks.length} công việc · {tasks.filter(t=>!rangeOf(t)).length} chưa có ngày</small>
    </div>
    <div className="web-project-scroll"><div className="web-project-inner" style={{width:230+days*px}}>
      <div className="web-project-head"><b>Project / Task</b><div>{months.map(m=><span key={m.i} style={{width:px}}>{px>=18?(zoom==="day"?m.date.getDate():m.label):m.label}</span>)}</div></div>
      <div className="web-project-today" style={{left:230+todayIndex*px}}/>
      {groups.map(([name,list])=><section key={name} className="web-project-group"><h3>{name}</h3>{list.map(t=>{
        const r=rangeOf(t);const start=r?Math.round((new Date(r[0]+"T12:00:00").getTime()-origin.getTime())/DAY):0;const end=r?Math.round((new Date(r[1]+"T12:00:00").getTime()-origin.getTime())/DAY):0;
        return <div className="web-project-row" key={t.id}><button className="web-project-name" onClick={()=>onOpen(t.id)} title={t.title}>{t.done?"✓ ":""}{t.title}</button><div className="web-project-track">{r&&<button className={`web-project-bar${t.done?" done":""}`} style={{left:start*px,width:Math.max(px,(end-start+1)*px),background:t.category_id?undefined:"var(--accent)"}} onClick={()=>onOpen(t.id)} title={`${t.title}: ${r[0]} – ${r[1]}`}/>}</div></div>;
      })}</section>)}
    </div></div>
  </div>;
}
