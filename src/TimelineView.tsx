import { useEffect, useMemo, useRef, useState } from "react";
import { api, type TaskCard, type Category, type ProjectPeriodSummary } from "./api";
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
export default function TimelineView({ cards, allTasks, today, onOpen, onToggle, run, sections, topics, projectTopics, onAddTask }: FlowProps & {allTasks:TaskCard[];sections:string[];topics:Category[];projectTopics:Record<string,string>;onAddTask:(project:string)=>void}) {
  const [zoom, setZoom] = useState<Zoom>("week");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [dragTask,setDragTask]=useState<string|null>(null);
  const [dropProject,setDropProject]=useState<string|null>(null);
  const [adding,setAdding]=useState(false);
  const [newName,setNewName]=useState("");
  const [newTopic,setNewTopic]=useState("");
  const [editingTopic,setEditingTopic]=useState<string|null>(null);
  const [topicChoice,setTopicChoice]=useState("");
  const [deadlineHorizon,setDeadlineHorizon]=useState<7|30>(7);
  const [periodSummary,setPeriodSummary]=useState<Record<string,ProjectPeriodSummary>>({});
  const [renaming,setRenaming]=useState<{from:string;to:string}|null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const px = ZOOMS.find((z) => z[0] === zoom)![2];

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
    const origin = startOfWeek(addDays(lo, -7));
    const days = Math.min(900, Math.max(56, Math.round((hi.getTime() - origin.getTime()) / DAY_MS) + 14));
    const start = (c: TaskCard) => { const r = rangeOf(c); return r ? dayIdx(origin, r[0]) : 1e9; };
    const by = new Map<string, TaskCard[]>();
    for (const c of cards) { const l = by.get(c.section); if (l) l.push(c); else by.set(c.section, [c]); }
    for(const name of sections)if(!by.has(name))by.set(name,[]);
    const names = [...by.keys()].sort((a, b) => (a === "" ? -1 : b === "" ? 1 : a.localeCompare(b, "vi")));
    const groups = names.map((name) => ({ name, items: by.get(name)!.slice().sort((a, b) => start(a) - start(b) || a.sort_order - b.sort_order) }));
    return { origin, days, groups };
  }, [cards, today, sections]);
  useEffect(()=>{
    let current=true;
    const to=toYmd(addDays(fromYmd(today),deadlineHorizon));
    api.projectPeriodSummary(today,to).then(rows=>{
      if(current)setPeriodSummary(Object.fromEntries(rows.map(r=>[r.project,r])));
    }).catch(()=>{if(current)setPeriodSummary({});});
    return()=>{current=false;};
  },[today,deadlineHorizon]);
  useEffect(()=>{setSelected(s=>new Set([...s].filter(n=>sections.includes(n))));},[sections]);
  const createProject=()=>{
    const name=newName.trim();if(!name)return;
    void run(async()=>{await api.manageProjects("create",[],name,newTopic||null);setAdding(false);setNewName("");setNewTopic("");});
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
    const limit=toYmd(addDays(fromYmd(today),deadlineHorizon));
    const deadlines=tasks.filter(t=>!t.done&&t.status!=="done")
      .map(t=>({task:t,day:t.due_date??t.planned_date}))
      .filter((x):x is {task:TaskCard;day:string}=>!!x.day&&x.day>=today&&x.day<=limit)
      .sort((a,b)=>a.day.localeCompare(b.day)||a.task.title.localeCompare(b.task.title,"vi")).slice(0,3);
    return {name,tasks:tasks.length,finished,estimated,completed:Math.min(estimated,completed),remaining,deadlines};
  }).sort((a,b)=>a.name.localeCompare(b.name,"vi")),[sections,allTasks,today,deadlineHorizon]);

  return (
    <div className="tl-wrap">
      <div className="tl-bar-top">
        {adding?<form className="tl-project-add" onSubmit={e=>{e.preventDefault();createProject();}}>
          <input autoFocus maxLength={60} aria-label="Tên Project mới" placeholder="Tên Project" value={newName} onChange={e=>setNewName(e.target.value)}/>
          <label>Chủ đề <select value={newTopic} onChange={e=>setNewTopic(e.target.value)}>
            <option value="">Dùng hoặc tạo Chủ đề cùng tên</option>{topics.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
          </select></label>
          <button className="chipbtn" disabled={!newName.trim()}>Lưu</button><button type="button" className="chipbtn" onClick={()=>{setAdding(false);setNewName("");setNewTopic("");}}>Hủy</button>
        </form>:<button className="chipbtn" onClick={()=>setAdding(true)}>+ Thêm Project</button>}
        <button className="chipbtn" disabled={selected.size!==1} onClick={()=>{const name=[...selected][0];setEditingTopic(name);setTopicChoice(projectTopics[name]??"");}}>Đổi chủ đề</button>
        <button className="chipbtn" disabled={!selected.size} onClick={deleteProjects}>Xóa Project đã chọn ({selected.size})</button>
        {editingTopic&&<form className="tl-project-add" onSubmit={e=>{e.preventDefault();const name=editingTopic;void run(async()=>{await api.manageProjects("set_topic",[name],null,topicChoice||null);setEditingTopic(null);});}}>
          <label>Chủ đề của {editingTopic} <select value={topicChoice} onChange={e=>setTopicChoice(e.target.value)}>
            <option value="">Chưa liên kết</option>{topics.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
          </select></label><button className="chipbtn">Lưu</button><button type="button" className="chipbtn" onClick={()=>setEditingTopic(null)}>Hủy</button>
        </form>}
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
          <div><b>Tổng quan Project</b><small>Tiến độ Task và thời lượng ghi nhận</small></div>
          <div className="seg-btns" role="group" aria-label="Khoảng xem hạn Task">
            <button className={deadlineHorizon===7?"chipbtn on":"chipbtn"} aria-pressed={deadlineHorizon===7} onClick={()=>setDeadlineHorizon(7)}>Tuần tới</button>
            <button className={deadlineHorizon===30?"chipbtn on":"chipbtn"} aria-pressed={deadlineHorizon===30} onClick={()=>setDeadlineHorizon(30)}>Tháng tới</button>
          </div>
        </div>
        {projectSummary.length===0?<p>Chưa có Project.</p>:<div className="project-overview-grid">
          {projectSummary.map(p=><article className="project-summary-card" key={p.name}>
            <div className="project-summary-title"><b>{p.name}</b><small>{topics.find(t=>t.id===projectTopics[p.name])?.name??"Chưa liên kết chủ đề"}</small></div>
            <div className="project-summary-stats">
              <span><b>{p.finished}/{p.tasks}</b><small>Task xong</small></span>
              <span><b>{Math.round(p.completed/60)}′</b><small>Đã ghi nhận tổng</small></span>
              <span><b>{Math.round(p.remaining/60)}′</b><small>Ước tính còn lại</small></span>
              <span><b>{Math.round((periodSummary[p.name]?.completed_minutes??0)/60)}′</b><small>Ghi nhận kỳ này</small></span>
            </div>
            <progress max={Math.max(1,p.tasks)} value={p.finished} aria-label={p.name+" · tiến độ Task"}/>
            <small>{p.estimated}′ ước lượng tổng · {Math.round(p.tasks?p.finished/p.tasks*100:0)}% Task hoàn thành</small>
            <div className="project-deadlines">
              <small>{periodSummary[p.name]?.tasks_completed??0} Task hoàn thành kỳ này</small>
              <b>Hạn trong {deadlineHorizon===7?"7":"30"} ngày</b>
              {p.deadlines.length===0?<small>Không có Task sắp đến hạn.</small>:p.deadlines.map(x=><button key={x.task.id} onClick={()=>onOpen(x.task.id)}><time>{x.day.slice(5)}</time><span>{x.task.title}</span></button>)}
            </div>
          </article>)}
        </div>}
      </section>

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
                {name&&<small> · {topics.find(t=>t.id===projectTopics[name])?.name??"Chưa liên kết"}</small>}
                <button className="chipbtn" onClick={()=>onAddTask(name)}>+ Thêm Task</button>
              </div>
              {items.map((t) => {
                const r = rangeOf(t);
                let s = r ? dayIdx(origin, r[0]) : 0;
                let e = r ? dayIdx(origin, r[1]) : 0;
                if (r && drag?.id === t.id && drag.delta !== 0) [s, e] = applyDrag(s, e, drag.mode, drag.delta);
                const overdue = isOverdue(t, today);
                return (
                  <div key={t.id} className={`tl-row${t.done ? " done" : ""}`}>
                    <div className="tl-label">
                      <input type="checkbox" checked={t.done} aria-label={`Hoàn thành: ${t.title}`} onChange={(e) => onToggle(t.id, e.target.checked)} />
                      <button className="ltitle" draggable
                        onDragStart={e=>{e.dataTransfer.setData("application/x-personalos-task",t.id);e.dataTransfer.effectAllowed="move";setDragTask(t.id);}}
                        onDragEnd={()=>{setDragTask(null);setDropProject(null);}}
                        onClick={() => onOpen(t.id)} title={t.title+" · Kéo vào tên Project để di chuyển"}>{t.title}</button>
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
