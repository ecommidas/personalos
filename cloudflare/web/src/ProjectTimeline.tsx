import { rankColor } from "../../../shared/palette";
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

export default function ProjectTimeline({store,onOpen,onCreateTask}:{store:Store;onOpen:(id:string)=>void;onCreateTask:(section:string)=>void}) {
  const [zoom,setZoom]=useState<"day"|"week"|"month">("week");
  const [view,setView]=useState<"overview"|"timeline">("overview");
  const [dragging,setDragging]=useState<string|null>(null);
  const tasks=store.tasks();
  const ranks=store.projectRanks();
  const projects=store.rankedSections().map(name=>({name,tasks:tasks.filter(t=>t.section===name)}));
  const unassigned=tasks.filter(t=>!t.section);
  const today=ymd(new Date());
  const px=zoom==="day"?42:zoom==="week"?18:7;
  const {origin,days}=useMemo(()=>{
    const now=new Date(); let lo=shift(now,-14),hi=shift(now,60);
    for(const t of tasks){const r=rangeOf(t);if(!r)continue;const s=new Date(r[0]+"T12:00:00"),e=new Date(r[1]+"T12:00:00");if(s<lo)lo=s;if(e>hi)hi=e;}
    lo=new Date(lo.getFullYear(),lo.getMonth(),lo.getDate());lo=shift(lo,-lo.getDay());
    return {origin:lo,days:Math.min(900,Math.max(56,Math.ceil((hi.getTime()-lo.getTime())/DAY)+14))};
  },[tasks]);
  const todayIndex=Math.round((new Date(today+"T12:00:00").getTime()-origin.getTime())/DAY);
  const months=useMemo(()=>Array.from({length:days},(_,i)=>{const d=shift(origin,i);return {i,label:d.getDate()===1||i===0?`T${d.getMonth()+1}/${String(d.getFullYear()).slice(-2)}`:"",date:d};}),[origin,days]);
  const rankControl=(name:string)=><label className="web-project-rank">Rank
    <select aria-label={`Rank Project ${name}`} value={ranks[name]??5} onChange={e=>store.setProjectRank(name,Number(e.target.value))}>
      {Array.from({length:10},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}
    </select>
  </label>;
  const taskList=(list:Task[])=>list.map((t,index)=><div key={t.id} className={`web-project-task${dragging===t.id?" dragging":""}`}
    draggable onDragStart={e=>{setDragging(t.id);e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",t.id);}}
    onDragEnd={()=>setDragging(null)} onDragOver={e=>e.preventDefault()}
    onDrop={e=>{e.preventDefault();const id=e.dataTransfer.getData("text/plain");if(id&&id!==t.id)store.reorderProjectTask(id,t.id);setDragging(null);}}>
    <span className="web-project-grip" aria-hidden="true">⋮⋮</span>
    <button className={`web-project-task-title${t.done?" done":""}`} onClick={()=>onOpen(t.id)}>{t.title}</button>
    <small>{t.est_minutes}′</small>
    <div className="web-project-order">
      <button aria-label={`Đưa ${t.title} lên`} disabled={index===0} onClick={()=>store.moveProjectTask(t.id,-1)}>↑</button>
      <button aria-label={`Đưa ${t.title} xuống`} disabled={index===list.length-1} onClick={()=>store.moveProjectTask(t.id,1)}>↓</button>
    </div>
  </div>);
  return <div className="web-project">
    <div className="web-project-tools">
      <div className="seg-btns" role="tablist" aria-label="Cách xem Project">
        <button role="tab" aria-selected={view==="overview"} className={view==="overview"?"chipbtn on":"chipbtn"} onClick={()=>setView("overview")}>Tổng quan</button>
        <button role="tab" aria-selected={view==="timeline"} className={view==="timeline"?"chipbtn on":"chipbtn"} onClick={()=>setView("timeline")}>Timeline</button>
      </div>
      <small>{projects.length} Project · {tasks.length} công việc</small>
    </div>
    {view==="overview" ? <div className="web-project-cards">
      <p className="web-project-rank-hint">Project có rank nhỏ hơn được ưu tiên cao hơn. Kéo task hoặc dùng nút ↑ ↓ để đổi thứ tự trong Project.</p>
      {projects.map(({name,tasks:list})=>{
        const done=list.filter(t=>t.done).length,total=list.length,remaining=list.filter(t=>!t.done).reduce((n,t)=>n+t.est_minutes,0);
        return <section key={name} className="web-project-card">
          <header><div className="web-project-card-heading"><span className="web-project-rank-badge" style={{background:"color-mix(in srgb, "+rankColor(ranks[name]??5)+" 18%, var(--panel))",border:"1px solid "+rankColor(ranks[name]??5),color:"var(--ink)"}}>#{ranks[name]??5}</span><h2>{name}</h2></div>{rankControl(name)}</header>
          <div className="web-project-summary"><b>{done}/{total} việc xong</b><span>{remaining} phút còn ước lượng</span></div>
          <div className="web-project-progress" role="progressbar" aria-label={`Tiến độ ${name}`} aria-valuemin={0} aria-valuemax={total||1} aria-valuenow={done}><i style={{width:`${total?Math.round(done/total*100):0}%`}}/></div>
          {list.length? <div className="web-project-tasks">{taskList(list)}</div>:<p className="web-project-empty">Chưa có task trong Project này.</p>}
          <button className="web-project-add-task" onClick={()=>onCreateTask(name)}>＋ Thêm task vào {name}</button>
        </section>;
      })}
      {unassigned.length>0&&<section className="web-project-card unassigned"><header><div className="web-project-card-heading"><span className="web-project-rank-badge">—</span><h2>Ngoài Project</h2></div></header><div className="web-project-summary"><b>{unassigned.filter(t=>t.done).length}/{unassigned.length} việc xong</b><span>{unassigned.filter(t=>!t.done).reduce((n,t)=>n+t.est_minutes,0)} phút còn ước lượng</span></div><div className="web-project-tasks">{taskList(unassigned)}</div></section>}
      {projects.length===0&&unassigned.length===0&&<div className="empty"><b>Chưa có Project hoặc task</b><p>Tạo task rồi gán vào Project trong phần chi tiết.</p></div>}
    </div> : <>
      <div className="web-project-tools web-project-timeline-tools">
        <div className="seg-btns">{(["day","week","month"] as const).map(z=><button key={z} className={zoom===z?"chipbtn on":"chipbtn"} onClick={()=>setZoom(z)}>{z==="day"?"Ngày":z==="week"?"Tuần":"Tháng"}</button>)}</div>
        <button className="chipbtn" onClick={()=>document.querySelector(".web-project-scroll")?.scrollTo({left:Math.max(0,todayIndex*px-180),behavior:"smooth"})}>Hôm nay</button>
        <small>{tasks.filter(t=>!rangeOf(t)).length} task chưa có ngày</small>
      </div>
      <div className="web-project-scroll"><div className="web-project-inner" style={{width:250+days*px}}>
        <div className="web-project-head"><b>Project / Task</b><div>{months.map(m=><span key={m.i} style={{width:px}}>{px>=18?(zoom==="day"?m.date.getDate():m.label):m.label}</span>)}</div></div>
        <div className="web-project-today" style={{left:250+todayIndex*px}}/>
        {projects.map(({name,tasks:list})=><section key={name} className="web-project-group"><h3><span className="web-project-rank-badge" style={{background:rankColor(ranks[name]??5),color:"#14201d"}}>#{ranks[name]??5}</span>{name}</h3>{list.map(t=>{
          const r=rangeOf(t);const start=r?Math.round((new Date(r[0]+"T12:00:00").getTime()-origin.getTime())/DAY):0;const end=r?Math.round((new Date(r[1]+"T12:00:00").getTime()-origin.getTime())/DAY):0;
          return <div className="web-project-row" key={t.id}><button className="web-project-name" onClick={()=>onOpen(t.id)} title={t.title}>{t.done?"✓ ":""}{t.title}</button><div className="web-project-track">{r&&<button className={`web-project-bar${t.done?" done":""}`} style={{left:start*px,width:Math.max(px,(end-start+1)*px)}} onClick={()=>onOpen(t.id)} title={`${t.title}: ${r[0]} – ${r[1]}`}/>}</div></div>;
        })}</section>)}
        {unassigned.length>0&&<section className="web-project-group"><h3>Ngoài Project</h3>{unassigned.map(t=><div className="web-project-row" key={t.id}><button className="web-project-name" onClick={()=>onOpen(t.id)} title={t.title}>{t.done?"✓ ":""}{t.title}</button><div className="web-project-track"/></div>)}</section>}
      </div></div>
    </>}
  </div>;
}
