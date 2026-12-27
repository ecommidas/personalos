import { useEffect, useMemo, useRef, useState } from "react";
import { api, errText, type TaskCard, type ProjectPeriodSummary, type ProjectMilestone } from "./api";
import { addDays, fromYmd, startOfWeek, toYmd } from "./dates";
import { isOverdue, type FlowProps } from "./flow";

const LEFT = 250; // độ rộng cột tên việc (px)
const DAY_MS = 86_400_000;
const ZOOMS = [["day", "Ngày", 40], ["week", "Tuần", 18], ["month", "Tháng", 7]] as const;
type Zoom = (typeof ZOOMS)[number][0];
type Mode = "move" | "start" | "end";
type Drag = { id: string; mode: Mode; x0: number; delta: number; moved: boolean };

const dayIdx = (origin: Date, ymd: string) => Math.round((fromYmd(ymd).getTime() - origin.getTime()) / DAY_MS);

/** Khoảng ngày của việc: bắt đầu → hạn; thiếu một đầu thì lấy đầu còn lại, rồi đến ngày lên lịch. */
function rangeOf(t: TaskCard): [string, string] | null {
  const s = t.start_date ?? t.due_date ?? t.planned_date;
  const e = t.due_date ?? t.start_date ?? t.planned_date;
  return s && e ? [s, e] : null;
}

function applyDrag(s: number, e: number, mode: Mode, d: number): [number, number] {
  if (mode === "move") return [s + d, e + d];
  if (mode === "start") return [Math.min(s + d, e), e];
  return [s, Math.max(e + d, s)];
}

/** Timeline (Gantt): thanh theo ngày bắt đầu → hạn; kéo thân thanh để dời, kéo hai đầu để đổi ngày bắt đầu/hạn. */
export default function TimelineView({ cards, allTasks, today, onOpen, onToggle, run, sections, onAddTask, notify }: FlowProps & {allTasks:TaskCard[];sections:string[];onAddTask:(project:string)=>void;notify:(message:string)=>void}) {
  const [zoom, setZoom] = useState<Zoom>("week");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [dragTask,setDragTask]=useState<string|null>(null);
  const [dropProject,setDropProject]=useState<string|null>(null);
  const [adding,setAdding]=useState(false);
  const [newName,setNewName]=useState("");
  const [deadlineHorizon,setDeadlineHorizon]=useState<7|30>(7);
  const [periodMode,setPeriodMode]=useState<"week"|"month">("week");
  const [periodAnchor,setPeriodAnchor]=useState(()=>fromYmd(today));
  const [periodSummary,setPeriodSummary]=useState<Record<string,ProjectPeriodSummary>>({});
  const [milestones,setMilestones]=useState<ProjectMilestone[]>([]);
  const [projectRanks,setProjectRanks]=useState<Record<string,number>>({});
  const [milestoneDraft,setMilestoneDraft]=useState<{id?:string;project:string;title:string;due_date:string;done?:boolean}|null>(null);
  const [milestoneBusy,setMilestoneBusy]=useState(false);
  const [renaming,setRenaming]=useState<{from:string;to:string}|null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const px = ZOOMS.find((z) => z[0] === zoom)![2];
  const periodFrom=periodMode==="week"?startOfWeek(periodAnchor):new Date(periodAnchor.getFullYear(),periodAnchor.getMonth(),1);
  const periodTo=periodMode==="week"?addDays(periodFrom,6):new Date(periodFrom.getFullYear(),periodFrom.getMonth()+1,0);

  const { origin, days, groups } = useMemo(() => {
    const t0 = fromYmd(today);
    let lo = addDays(t0, -14);
    let hi = addDays(t0, 60);
    for (const c of cards) {
      const r = rangeOf(c);
      if (!r) continue;
      const [a, b] = [fromYmd(r[0]), fromYmd(r[1])];
      if (a < lo) lo = a;
      if (b > hi) hi = b;
    }
    for(const milestone of milestones){
      if(!milestone.due_date)continue;
      const date=fromYmd(milestone.due_date);
      if(date<lo)lo=date;
      if(date>hi)hi=date;
    }
    const origin = startOfWeek(addDays(lo, -7));
    const days = Math.min(900, Math.max(56, Math.round((hi.getTime() - origin.getTime()) / DAY_MS) + 14));
    const start = (c: TaskCard) => { const r = rangeOf(c); return r ? dayIdx(origin, r[0]) : 1e9; };
    const by = new Map<string, TaskCard[]>();
    for (const c of cards) { const l = by.get(c.section); if (l) l.push(c); else by.set(c.section, [c]); }
    for(const name of sections)if(!by.has(name))by.set(name,[]);
    const names = [...by.keys()].sort((a, b) => {
      if (a === "") return -1;
      if (b === "") return 1;
      return (projectRanks[a] ?? 5) - (projectRanks[b] ?? 5) || a.localeCompare(b, "vi");
    });
    const groups = names.map((name) => ({ name, items: by.get(name)!.slice().sort((a, b) => a.sort_order - b.sort_order || start(a) - start(b)) }));
    return { origin, days, groups };
  }, [cards, today, sections,milestones,projectRanks]);
  useEffect(()=>{
    let current=true;
    api.projectPeriodSummary(toYmd(periodFrom),toYmd(periodTo)).then(rows=>{
      if(current)setPeriodSummary(Object.fromEntries(rows.map(r=>[r.project,r])));
    }).catch(()=>{if(current)setPeriodSummary({});});
    return()=>{current=false;};
  },[today,periodMode,periodAnchor]);
  const loadMilestones=async()=>{try{setMilestones(await api.projectMilestones());}catch{setMilestones([]);}};
  useEffect(()=>{void loadMilestones();},[]);
  useEffect(()=>{let live=true;api.projectRanks().then(r=>{if(live)setProjectRanks(r);}).catch(()=>{});return()=>{live=false;};},[sections]);
  const changeRank=(project:string,rank:number)=>{setProjectRanks(r=>({...r,[project]:rank}));void run(async()=>{await api.setProjectRank(project,rank);});};
  const saveMilestone=async()=>{
    if(!milestoneDraft||!milestoneDraft.title.trim())return;
    setMilestoneBusy(true);
    try{await api.saveProjectMilestone({id:milestoneDraft.id,project:milestoneDraft.project,title:milestoneDraft.title,due_date:milestoneDraft.due_date,done:milestoneDraft.done??false});
      setMilestoneDraft(null);await loadMilestones();
    }catch(e){notify(errText(e));}finally{setMilestoneBusy(false);}
  };
  const setMilestoneDone=async(m:ProjectMilestone,done:boolean)=>{
    try{await api.saveProjectMilestone({id:m.id,project:m.project,title:m.title,due_date:m.due_date,done});await loadMilestones();}
    catch(e){notify(errText(e));}
  };
  const deleteMilestone=async(id:string)=>{
    if(!confirm("Xóa milestone này?"))return;
    try{await api.deleteProjectMilestone(id);await loadMilestones();}catch(e){notify(errText(e));}
  };
  useEffect(()=>{setSelected(s=>new Set([...s].filter(n=>sections.includes(n))));},[sections]);
  const createProject=()=>{
    const name=newName.trim();if(!name)return;
    void run(async()=>{await api.manageProjects("create",[],name);setAdding(false);setNewName("");});
  };
  const renameProject=()=>{
    if(!renaming)return;
    const {from,to}=renaming;setRenaming(null);
    if(to.trim()&&to.trim()!==from)void run(()=>api.manageProjects("rename",[from],to.trim()));
  };
  const deleteProjects=()=>{
    const names=[...selected];
    if(!names.length||!confirm("Xóa toàn bộ Project đã chọn và các việc trong Project?\n"+names.join(", ")))return;
    void run(async()=>{await api.manageProjects("delete",names);setSelected(new Set());});
  };

  const todayIdx = dayIdx(origin, today);
  const scrollToToday = () => { if (scroller.current) scroller.current.scrollLeft = Math.max(0, todayIdx * px - 120); };
  useEffect(scrollToToday, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  const months = useMemo(() => {
    const out: { label: string; n: number }[] = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(origin, i);
      const label = `Tháng ${d.getMonth() + 1}/${d.getFullYear()}`;
      if (out.length && out[out.length - 1].label === label) out[out.length - 1].n++; else out.push({ label, n: 1 });
    }
    return out;
  }, [origin, days]);

  const commit = (t: TaskCard, mode: Mode, delta: number) => {
    const r = rangeOf(t);
    if (!r || delta === 0) return;
    const [s, e] = applyDrag(dayIdx(origin, r[0]), dayIdx(origin, r[1]), mode, delta);
    const [sY, eY] = [toYmd(addDays(origin, s)), toYmd(addDays(origin, e))];
    // Việc chỉ có ngày lên lịch: dời thân thanh = đổi ngày lên lịch, để Lịch và Timeline khớp nhau.
    if (mode === "move" && !t.start_date && !t.due_date) run(() => api.moveTask(t.id, sY));
    else run(() => api.setTaskDates(t.id, sY, eY));
  };

  const gridStep = px >= 40 ? px : px * 7;
  const trackW = days * px;
  const dated = cards.filter((c) => rangeOf(c)).length;
  const projectSummary=useMemo(()=>sections.map(name=>{
    const tasks=allTasks.filter(t=>t.section===name);
    const finished=tasks.filter(t=>t.done||t.status==="done").length;
    const estimated=tasks.reduce((n,t)=>n+Math.max(0,t.est_minutes),0);
    const completed=tasks.reduce((n,t)=>n+Math.max(0,t.completed_minutes??0),0);
    const remaining=tasks.filter(t=>!t.done&&t.status!=="done").reduce((n,t)=>n+Math.max(0,t.est_minutes-(t.completed_minutes??0)),0);
    const marks=milestones.filter(m=>m.project===name);
    const limit=toYmd(addDays(fromYmd(today),deadlineHorizon));
    const deadlines=tasks.filter(t=>!t.done&&t.status!=="done")
      .map(t=>({task:t,day:t.due_date??t.planned_date}))
      .filter((x):x is {task:TaskCard;day:string}=>!!x.day&&x.day>=today&&x.day<=limit)
      .sort((a,b)=>a.day.localeCompare(b.day)||a.task.title.localeCompare(b.task.title,"vi")).slice(0,3);
    const periodTasks=tasks.filter(t=>!t.done&&t.status!=="done").map(task=>({task,day:task.due_date??task.planned_date}))
      .filter((x):x is {task:TaskCard;day:string}=>!!x.day&&x.day>=toYmd(periodFrom)&&x.day<=toYmd(periodTo))
      .sort((a,b)=>a.day.localeCompare(b.day)||a.task.title.localeCompare(b.task.title,"vi"));
    const periodMarks=marks.filter(m=>!!m.due_date&&m.due_date>=toYmd(periodFrom)&&m.due_date<=toYmd(periodTo));
    return {name,tasks:tasks.length,finished,estimated,completed:Math.min(estimated,completed),remaining,deadlines,periodTasks,periodMarks,marks};
  }).sort((a,b)=>(projectRanks[a.name]??5)-(projectRanks[b.name]??5)||a.name.localeCompare(b.name,"vi")),[sections,allTasks,today,deadlineHorizon,milestones,periodFrom,periodTo,projectRanks]);

  const reorderWithinProject=(project:string,movingId:string,targetId:string,after:boolean)=>{
    const source=allTasks.find(t=>t.id===movingId);
    if(!source||source.section!==project||movingId===targetId)return;
    const ids=allTasks.filter(t=>t.section===project).slice().sort((a,b)=>a.sort_order-b.sort_order).map(t=>t.id).filter(id=>id!==movingId);
    const targetAt=ids.indexOf(targetId);
    const at=targetAt<0?-1:targetAt+(after?1:0);
    if(at<0)return;
    ids.splice(at,0,movingId);
    void run(()=>api.reorderTasks(ids,undefined,project));
  };

  return (
    <div className="tl-wrap">
      <div className="tl-bar-top">
        {adding?<form className="tl-project-add" onSubmit={e=>{e.preventDefault();createProject();}}>
          <input autoFocus maxLength={60} aria-label="Tên Project mới" placeholder="Tên Project" value={newName} onChange={e=>setNewName(e.target.value)}/>
          <button className="chipbtn" disabled={!newName.trim()}>Lưu</button><button type="button" className="chipbtn" onClick={()=>{setAdding(false);setNewName("");}}>Hủy</button>
        </form>:<button className="chipbtn" onClick={()=>setAdding(true)}>+ Thêm Project</button>}
        <button className="chipbtn" disabled={!selected.size} onClick={deleteProjects}>Xóa Project đã chọn ({selected.size})</button>
        <div className="seg-btns" role="tablist" aria-label="Thang thời gian">
          {ZOOMS.map(([z, l]) => (
            <button key={z} role="tab" aria-selected={zoom === z} className={zoom === z ? "chipbtn on" : "chipbtn"} onClick={() => setZoom(z)}>{l}</button>
          ))}
        </div>
        <button className="chipbtn" onClick={scrollToToday}>Hôm nay</button>
        <small>{dated}/{cards.length} việc có ngày. Việc chưa có ngày: bấm vào dòng thời gian để đặt lịch.</small>
      </div>

      <section className="project-overview" aria-label="Tổng quan tiến độ Project">
        <div className="project-overview-head">
          <div><b>Tổng quan Project</b><small>Tiến độ Task, milestone và thời lượng ghi nhận</small></div>
          <div className="project-period-controls">
            <div className="seg-btns" role="group" aria-label="Kỳ thống kê Project">
              <button className={periodMode==="week"?"chipbtn on":"chipbtn"} aria-pressed={periodMode==="week"} onClick={()=>setPeriodMode("week")}>Tuần</button>
              <button className={periodMode==="month"?"chipbtn on":"chipbtn"} aria-pressed={periodMode==="month"} onClick={()=>setPeriodMode("month")}>Tháng</button>
            </div>
            <button className="chipbtn" aria-label="Kỳ trước" onClick={()=>setPeriodAnchor(d=>periodMode==="week"?addDays(d,-7):new Date(d.getFullYear(),d.getMonth()-1,1))}>‹</button>
            <b>{periodMode==="week"?`${toYmd(startOfWeek(periodAnchor))} – ${toYmd(addDays(startOfWeek(periodAnchor),6))}`:`${periodAnchor.getFullYear()}-${String(periodAnchor.getMonth()+1).padStart(2,"0")}`}</b>
            <button className="chipbtn" aria-label="Kỳ sau" onClick={()=>setPeriodAnchor(d=>periodMode==="week"?addDays(d,7):new Date(d.getFullYear(),d.getMonth()+1,1))}>›</button>
            <button className="chipbtn" onClick={()=>setPeriodAnchor(fromYmd(today))}>Hiện tại</button>
            <span className="project-deadline-controls"><small>Hạn task:</small><button className={deadlineHorizon===7?"chipbtn on":"chipbtn"} onClick={()=>setDeadlineHorizon(7)}>7 ngày</button><button className={deadlineHorizon===30?"chipbtn on":"chipbtn"} onClick={()=>setDeadlineHorizon(30)}>30 ngày</button></span>
          </div>
        </div>
        {projectSummary.length===0?<p>Chưa có Project.</p>:<div className="project-overview-grid">
          {projectSummary.map(p=><article className="project-summary-card" key={p.name}>
            <div className="project-summary-title"><b>{p.name}</b><label>Rank <select aria-label={`Rank Project ${p.name}`} value={projectRanks[p.name]??5} onChange={e=>changeRank(p.name,Number(e.target.value))}>{Array.from({length:10},(_,i)=><option key={i+1} value={i+1}>{i+1}{i===0?" · cao nhất":""}</option>)}</select></label></div>
            <div className="project-summary-stats">
              <span><b>{p.finished}/{p.tasks}</b><small>Task xong</small></span>
              <span><b>{Math.round(p.completed/60)}′</b><small>Đã ghi nhận tổng</small></span>
              <span><b>{Math.round(p.remaining/60)}′</b><small>Ước tính còn lại</small></span>
              <span><b>{Math.round((periodSummary[p.name]?.completed_minutes??0)/60)}′</b><small>Ghi nhận {periodMode==="week"?"tuần":"tháng"} này</small></span>
            </div>
            <progress max={Math.max(1,p.tasks)} value={p.finished} aria-label={p.name+" · tiến độ Task"}/>
            <small>{p.estimated}′ ước lượng tổng · {Math.round(p.tasks?p.finished/p.tasks*100:0)}% Task hoàn thành</small>
            <div className="project-deadlines">
              <b>Kế hoạch kỳ này · {p.periodTasks.length+p.periodMarks.length}</b>
              {p.periodTasks.map(x=><button key={"task-"+x.task.id} onClick={()=>onOpen(x.task.id)}><time>{x.day.slice(5)}</time><span>{x.task.title}</span></button>)}
              {p.periodMarks.map(m=><div className="project-period-milestone" key={"period-"+m.id}><time>{m.due_date.slice(5)}</time><span>{m.title}</span>{m.done&&<small>Xong</small>}</div>)}
              {p.periodTasks.length+p.periodMarks.length===0&&<small>Chưa có Task hoặc milestone đến hạn trong kỳ.</small>}
              <small>{periodSummary[p.name]?.tasks_completed??0} Task hoàn thành {periodMode==="week"?"tuần":"tháng"} này</small>
              <b>Hạn trong {deadlineHorizon===7?"7":"30"} ngày</b>
              {p.deadlines.length===0?<small>Không có Task sắp đến hạn.</small>:p.deadlines.map(x=><button key={x.task.id} onClick={()=>onOpen(x.task.id)}><time>{x.day.slice(5)}</time><span>{x.task.title}</span></button>)}
            </div>
            <div className="project-milestones">
              <div><b>Milestone · {p.marks.filter(m=>m.done).length}/{p.marks.length}</b>
                <button className="link" onClick={()=>setMilestoneDraft({project:p.name,title:"",due_date:""})}>+ Thêm mốc</button>
              </div>
              {p.marks.map(m=><div className={"project-milestone"+(m.done?" done":"")} key={m.id}>
                <label><input type="checkbox" checked={m.done} onChange={e=>void setMilestoneDone(m,e.target.checked)}/><span>{m.title}</span></label>
                {m.due_date&&<time>{m.due_date.slice(5)}</time>}<button className="link" aria-label={"Sửa milestone "+m.title} onClick={()=>setMilestoneDraft({id:m.id,project:m.project,title:m.title,due_date:m.due_date,done:m.done})}>Sửa</button><button className="link danger" aria-label={"Xóa milestone "+m.title} onClick={()=>void deleteMilestone(m.id)}>×</button>
              </div>)}
              {p.marks.length===0&&<small>Chưa có milestone.</small>}
            </div>
          </article>)}
        </div>}
      </section>
      {milestoneDraft&&<div className="milestone-backdrop" role="presentation" onMouseDown={e=>{if(e.target===e.currentTarget)setMilestoneDraft(null);}}>
        <form className="milestone-dialog" onSubmit={e=>{e.preventDefault();void saveMilestone();}}>
          <b>{milestoneDraft.id?"Sửa milestone":"Thêm milestone"} · {milestoneDraft.project}</b>
          <label>Tên mốc<input autoFocus maxLength={120} value={milestoneDraft.title} onChange={e=>setMilestoneDraft({...milestoneDraft,title:e.target.value})} placeholder="Ví dụ: Hoàn thành 5 chương"/></label>
          <label>Hạn<input type="date" value={milestoneDraft.due_date} onChange={e=>setMilestoneDraft({...milestoneDraft,due_date:e.target.value})}/></label>
          <div><button type="submit" className="primary" disabled={milestoneBusy||!milestoneDraft.title.trim()}>{milestoneBusy?"Đang lưu…":"Lưu milestone"}</button><button type="button" onClick={()=>setMilestoneDraft(null)}>Hủy</button></div>
        </form>
      </div>}

      <div className="tl-scroll" ref={scroller}>
        <div className="tl-inner" style={{ width: LEFT + trackW }}>
          <div className="tl-head">
            <div className="tl-label tl-corner" />
            <div style={{ width: trackW }}>
              <div className="tl-months">
                {months.map((m, i) => <span key={i} style={{ width: m.n * px }}>{m.n * px > 70 ? m.label : ""}</span>)}
              </div>
              {px >= 18 && (
                <div className="tl-days">
                  {Array.from({ length: days }, (_, i) => {
                    const d = addDays(origin, i);
                    const show = px >= 40 || i % 7 === 0;
                    return <span key={i} style={{ width: px }} className={d.getDay() === 0 || d.getDay() === 6 ? "we" : ""}>{show ? d.getDate() : ""}</span>;
                  })}
                </div>
              )}
            </div>
          </div>

          {todayIdx >= 0 && todayIdx < days && <div className="tl-today" style={{ left: LEFT + todayIdx * px + px / 2 }} aria-hidden />}

          {groups.map(({ name, items }) => (
            <div key={name || "_"}>
              <div className="tl-sec tl-project-head"
                style={dropProject===name?{outline:"2px solid var(--accent)",outlineOffset:-2}:undefined}
                onDragOver={e=>{if(dragTask){e.preventDefault();e.dataTransfer.dropEffect="move";setDropProject(name);}}}
                onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropProject(null);}}
                onDrop={e=>{e.preventDefault();const id=dragTask;setDragTask(null);setDropProject(null);
                  if(id&&cards.find(t=>t.id===id)?.section!==name)void run(()=>api.setTaskSection(id,name));}}>
                {name&&<input type="checkbox" aria-label={"Chọn Project "+name} checked={selected.has(name)} onChange={e=>setSelected(s=>{const n=new Set(s);e.target.checked?n.add(name):n.delete(name);return n;})}/>}
                {name&&renaming?.from===name?<input autoFocus maxLength={60} aria-label="Đổi tên Project" value={renaming.to}
                  onChange={e=>setRenaming({from:name,to:e.target.value})} onBlur={renameProject}
                  onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();if(e.key==="Escape")setRenaming(null);}}/>:
                  <span title={name?"Nhấp đúp để đổi tên Project":undefined} onDoubleClick={name?()=>setRenaming({from:name,to:name}):undefined}>{name || "Chưa phân Project"}</span>}
                {name&&<small className="tl-project-rank">Rank {projectRanks[name]??5}</small>}
                <button className="chipbtn" onClick={()=>onAddTask(name)}>+ Thêm Task</button>
              </div>
              {milestones.filter(m=>m.project===name).map(m=>{
                const idx=m.due_date?dayIdx(origin,m.due_date):-1;
                return <div className={"tl-row tl-milestone-row"+(m.done?" done":"")} key={"milestone-"+m.id}>
                  <div className="tl-label"><span className="tl-milestone-title">◇ {m.title}</span>{m.done&&<small>Hoàn thành</small>}</div>
                  <div className="tl-track" style={{width:trackW,backgroundSize:`${gridStep}px 100%`}}>
                    {idx>=0&&idx<days&&<button className="tl-milestone-marker" style={{left:idx*px+px/2-6}} type="button" title={`${m.title} · ${m.due_date}`} aria-label={`${m.title}, hạn ${m.due_date}`} onClick={()=>setMilestoneDraft({id:m.id,project:m.project,title:m.title,due_date:m.due_date,done:m.done})}/>}
                  </div>
                </div>;
              })}
              {items.map((t) => {
                const r = rangeOf(t);
                let s = r ? dayIdx(origin, r[0]) : 0;
                let e = r ? dayIdx(origin, r[1]) : 0;
                if (r && drag?.id === t.id && drag.delta !== 0) [s, e] = applyDrag(s, e, drag.mode, drag.delta);
                const overdue = isOverdue(t, today);
                return (
                  <div key={t.id} className={`tl-row${t.done ? " done" : ""}`}
                    onDragOver={ev=>{if(dragTask&&cards.find(c=>c.id===dragTask)?.section===name){ev.preventDefault();ev.dataTransfer.dropEffect="move";}}}
                    onDrop={ev=>{ev.preventDefault();const id=dragTask;setDragTask(null);setDropProject(null);if(id){const box=ev.currentTarget.getBoundingClientRect();reorderWithinProject(name,id,t.id,ev.clientY>=box.top+box.height/2);}}}>
                    <div className="tl-label">
                      <input type="checkbox" checked={t.done} aria-label={`Hoàn thành: ${t.title}`} onChange={(e) => onToggle(t.id, e.target.checked)} />
                      <button className="ltitle" draggable
                        onDragStart={e=>{e.dataTransfer.setData("application/x-personalos-task",t.id);e.dataTransfer.effectAllowed="move";setDragTask(t.id);}}
                        onDragEnd={()=>{setDragTask(null);setDropProject(null);}}
                        onClick={() => onOpen(t.id)} title={t.title+" · Kéo để sắp xếp trong Project; kéo vào tên Project khác để di chuyển"}>{t.title}</button>
                    </div>
                    <div
                      className="tl-track"
                      style={{ width: trackW, backgroundSize: `${gridStep}px 100%` }}
                      onClick={r ? undefined : (ev) => {
                        const x = ev.clientX - ev.currentTarget.getBoundingClientRect().left;
                        const day = toYmd(addDays(origin, Math.floor(x / px)));
                        run(() => api.setTaskDates(t.id, day, day));
                      }}
                      title={r ? undefined : "Bấm để đặt ngày bắt đầu và hạn là ngày này"}
                    >
                      {r && (
                        <div
                          className={`tl-bar${overdue ? " overdue" : ""}`}
                          style={{ left: s * px, width: Math.max(px, (e - s + 1) * px), background: t.color ?? "var(--accent)" }}
                          role="button"
                          tabIndex={0}
                          title={`${t.title}: ${toYmd(addDays(origin, s))} → ${toYmd(addDays(origin, e))}`}
                          onKeyDown={(ev) => ev.key === "Enter" && onOpen(t.id)}
                          onPointerDown={(ev) => {
                            if (ev.button !== 0) return;
                            ev.currentTarget.setPointerCapture(ev.pointerId);
                            const h = (ev.target as HTMLElement).dataset.h as "start" | "end" | undefined;
                            setDrag({ id: t.id, mode: h ?? "move", x0: ev.clientX, delta: 0, moved: false });
                          }}
                          onPointerMove={(ev) => {
                            if (drag?.id !== t.id) return;
                            const dx = ev.clientX - drag.x0;
                            const delta = Math.round(dx / px);
                            if (delta !== drag.delta || (!drag.moved && Math.abs(dx) > 3)) setDrag({ ...drag, delta, moved: drag.moved || Math.abs(dx) > 3 });
                          }}
                          onPointerUp={() => {
                            if (drag?.id !== t.id) return;
                            const d = drag;
                            setDrag(null);
                            if (!d.moved) onOpen(t.id); else commit(t, d.mode, d.delta);
                          }}
                          onPointerCancel={() => setDrag(null)}
                        >
                          <i className="tl-h l" data-h="start" />
                          <i className="tl-h r" data-h="end" />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
          {cards.length === 0 && <p className="empty" style={{ padding: 16 }}>Không có việc nào khớp bộ lọc.</p>}
        </div>
      </div>
    </div>
  );
}
